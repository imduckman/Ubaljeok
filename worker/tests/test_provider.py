"""공식 REST 계약·인증 격리·제출 불명 오류를 HTTP mock으로 확인."""
from pathlib import Path
import httpx
import pytest
import app.services.video_provider as module
from app.services.video_config import VideoSettings
from app.services.video_provider import HiggsfieldProvider, VideoError

REQUEST_ID = 'd7e6c0f3-6699-4f6c-bb45-2ad7fd9158ff'

def test_upload_auth_model_and_status(monkeypatch, tmp_path):
    calls = []
    def handler(request):
        calls.append(request)
        if request.url.path == '/files/generate-upload-url':
            return httpx.Response(200, json={'upload_url':'https://storage.example/upload', 'public_url':'https://cdn.example/photo.jpg', 'upload_headers':{'Content-Type':'image/jpeg','x-test':'temporary'}})
        if request.method == 'PUT': return httpx.Response(200)
        if request.method == 'POST':
            import json
            data = json.loads(request.content)
            assert data['duration'] == 5 and data['generate_audio'] is False
            assert data['image_url'] == 'https://cdn.example/photo.jpg'
            assert data['prompt'].endswith('hello')
            assert 'bytedance/seedance-2.0/image-to-video' in request.url.path
            return httpx.Response(200, json={'request_id': REQUEST_ID})
        return httpx.Response(200, json={'status':'completed','video':{'url':'https://cdn.example/result.mp4'}})
    real_client = httpx.Client
    monkeypatch.setattr(module, 'safe_media_url', lambda url: url)
    monkeypatch.setattr(module.httpx, 'Client', lambda **kw: real_client(transport=httpx.MockTransport(handler), **kw))
    photo = tmp_path/'photo.jpg'; photo.write_bytes(b'clean-jpeg')
    provider = HiggsfieldProvider(VideoSettings(key='test-secret'))
    request_id = provider.submit(photo,'natural','hello',1)
    assert request_id == REQUEST_ID
    assert provider.get_status(request_id)['status'] == 'completed'
    assert all(r.headers.get('authorization') == 'Key test-secret' for r in calls if r.url.host == 'api.higgsfield.ai')
    upload = next(r for r in calls if r.method == 'PUT')
    assert 'authorization' not in upload.headers and upload.headers['x-test'] == 'temporary'


def test_generation_response_loss_is_not_retried(monkeypatch, tmp_path):
    provider = HiggsfieldProvider(VideoSettings(key='test-secret'))
    photo=tmp_path/'a.jpg'; photo.write_bytes(b'jpeg')
    post_calls=[]
    def api(method,path,**kwargs):
        if path.startswith('/files'):
            return httpx.Response(200,json={'upload_url':'https://storage.example/a','public_url':'https://cdn.example/a'})
        post_calls.append(path)
        raise httpx.ReadTimeout('test-secret must never leak')
    monkeypatch.setattr(provider,'_api',api)
    monkeypatch.setattr(module,'safe_media_url',lambda url:url)
    real_client=httpx.Client
    monkeypatch.setattr(module.httpx,'Client',lambda **kw:real_client(transport=httpx.MockTransport(lambda r:httpx.Response(200)),**kw))
    with pytest.raises(VideoError,match='PROVIDER_SUBMIT_UNKNOWN') as exc:
        provider.submit(photo,'cinematic','',1)
    assert len(post_calls)==1 and 'secret' not in str(exc.value)


def test_monorouter_contract_idempotency_and_download_isolation(monkeypatch, tmp_path):
    import json
    from app.services.video_provider import MonoRouterProvider
    from app.services.video_config import MONOROUTER_MODEL
    calls = []
    def handler(request):
        calls.append(request)
        if request.method == 'POST':
            assert request.url.host == 'monogpt.kr'
            assert request.headers['authorization'] == 'Bearer mono-test-key'
            assert request.headers['idempotency-key'] == 'ubaljeok-video-' + REQUEST_ID
            data = json.loads(request.content)
            assert data['model'] == MONOROUTER_MODEL
            assert data['duration'] == 5 and data['resolution'] == '720p'
            assert data['generate_audio'] is False
            assert data['content'][1] == {'type':'image_url','image_url':{'url':'https://app.example/input'},'role':'first_frame'}
            assert 'caption' not in data
            return httpx.Response(200, json={'id':'mr-sd-test-123'})
        if request.url.host == 'monogpt.kr':
            return httpx.Response(200, json={'status':'succeeded','content':{'video_url':'https://cdn.example/output.mp4'}})
        assert 'authorization' not in request.headers
        assert 'idempotency-key' not in request.headers
        return httpx.Response(200, content=b'video-bytes')
    real_client = httpx.Client
    monkeypatch.setattr(module, 'safe_media_url', lambda url:url)
    monkeypatch.setattr(module.httpx, 'Client', lambda **kw:real_client(transport=httpx.MockTransport(handler), **kw))
    provider = MonoRouterProvider(VideoSettings(provider='monorouter', key='mono-test-key', model=MONOROUTER_MODEL), 'https://app.example/input', REQUEST_ID)
    task_id = provider.submit(tmp_path/'unused.jpg','funny','happy memory',1)
    assert task_id == 'mr-sd-test-123'
    state = provider.get_status(task_id)
    assert state['status'] == 'completed'
    provider.download_result(state['video']['url'], tmp_path/'result.mp4')
    assert (tmp_path/'result.mp4').read_bytes() == b'video-bytes'
    assert len(calls) == 3


@pytest.mark.parametrize('code', [409, 500])
def test_monorouter_uncertain_response_never_resubmits(monkeypatch, tmp_path, code):
    from app.services.video_provider import MonoRouterProvider
    provider = MonoRouterProvider(VideoSettings(key='mono-test-key'), 'https://app.example/input', REQUEST_ID)
    calls = []
    monkeypatch.setattr(module, 'safe_media_url', lambda url:url)
    def api(*args, **kwargs):
        calls.append(args)
        return httpx.Response(code, request=httpx.Request('POST','https://monogpt.kr/test'), json={'error': 'not exposed'})
    monkeypatch.setattr(provider, '_api', api)
    with pytest.raises(VideoError, match='PROVIDER_SUBMIT_UNKNOWN'):
        provider.submit(tmp_path/'unused.jpg', 'natural', '', 1)
    assert len(calls) == 1


@pytest.mark.parametrize("limit, reset, allowed", [
    (15, None, True), (15.01, None, False), (None, None, False), (15, "monthly", False),
])
def test_openrouter_checks_hard_key_limit_before_submission(monkeypatch, tmp_path, limit, reset, allowed):
    import json
    from app.services.video_config import OPENROUTER_MODEL
    from app.services.video_provider import OpenRouterProvider

    paths = []

    def handle(request):
        assert request.url.host == "openrouter.ai"
        assert request.headers["Authorization"] == "Bearer test-only"
        paths.append(request.url.path)
        if request.url.path == "/api/v1/key":
            return httpx.Response(200, json={"data": {"limit": limit, "limit_reset": reset}})
        if request.method == "POST":
            data = json.loads(request.content)
            assert data["model"] == OPENROUTER_MODEL
            assert data["frame_images"][0]["frame_type"] == "first_frame"
            assert data["frame_images"][0]["image_url"]["url"] == "data:image/jpeg;base64,c2FtcGxl"
            return httpx.Response(202, json={"id": "job-123", "polling_url": "https://other.invalid/"})
        if request.url.path.endswith("/content"):
            return httpx.Response(200, content=b"video")
        return httpx.Response(200, json={"status": "completed"})

    monkeypatch.setattr(module, "safe_media_url", lambda url: url)
    photo = tmp_path / "photo.jpg"
    photo.write_bytes(b"sample")
    provider = OpenRouterProvider(VideoSettings(key="test-only", model=OPENROUTER_MODEL))
    monkeypatch.setattr(provider, "_client", lambda: httpx.Client(
        headers={"Authorization": "Bearer test-only"}, transport=httpx.MockTransport(handle)))
    if not allowed:
        with pytest.raises(VideoError, match="PROVIDER_REJECTED"):
            provider.submit(photo, "natural", "", 1)
        assert paths == ["/api/v1/key"]
        return
    task = provider.submit(photo, "natural", "", 1)
    target = tmp_path / "clip.mp4"
    provider.download_result(provider.get_status(task)["video"]["url"], target)
    assert target.read_bytes() == b"video"
    with pytest.raises(VideoError, match="DOWNLOAD_FAILED"):
        provider.download_result("https://other.invalid/clip.mp4", target)
    assert paths == ["/api/v1/key", "/api/v1/videos", "/api/v1/videos/job-123", "/api/v1/videos/job-123/content"]


def test_openrouter_story_submits_every_photo_in_one_request(tmp_path, monkeypatch):
    import base64
    import io
    import json

    from PIL import Image

    from app.services.video_config import OPENROUTER_MODEL
    from app.services.video_provider import OpenRouterProvider

    provider = OpenRouterProvider(VideoSettings(model=OPENROUTER_MODEL))
    photos = []
    for index in range(5):
        photo = tmp_path / f"{index}.jpg"
        exif = Image.Exif()
        exif[0x010F] = "camera metadata"
        Image.new("RGB", (32 + index, 32)).save(photo, exif=exif)
        photos.append(photo)
    payloads = []

    def handle(request):
        if request.url.path == "/api/v1/key":
            return httpx.Response(200, json={"data": {"limit": 15, "limit_reset": None}})
        payloads.append(json.loads(request.content))
        return httpx.Response(202, json={"id": "story-1"})

    monkeypatch.setattr(provider, "_client", lambda: httpx.Client(transport=httpx.MockTransport(handle)))
    assert provider.submit_story(photos, "funny", "A dancing duck") == "story-1"
    assert len(payloads) == 1
    payload = payloads[0]
    assert payload["duration"] == 15
    assert "@Image5" in payload["prompt"] and "A dancing duck" in payload["prompt"]
    assert "frame_images" not in payload
    assert len(payload["input_references"]) == 5
    for index, ref in enumerate(payload["input_references"]):
        with Image.open(io.BytesIO(base64.b64decode(ref["image_url"]["url"].split(",", 1)[1]))) as image:
            assert image.width == 32 + index
            assert not image.getexif()
