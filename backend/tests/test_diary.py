"""권한·중복·예산·실제 MP4 편집·Range 재생. 외부 유료 호출 없음."""
from dataclasses import replace
from uuid import uuid4
import shutil
import pytest
from app.core.db import get_db
from app.main import app
from app.models.video import VideoBudget, VideoJob
from app.services.storage import get_media_root
from app.services.video_config import OPENROUTER_MODEL, VideoSettings, get_video_settings
from app.services.video_queue import get_video_enqueue
from app.services.video_tasks import run_video_job
from app.services.video_edit import probe
from app.services.video_provider import VideoError, safe_media_url
from tests.test_photos import make_jpeg
from tests.sample_regions import PAJANG

@pytest.fixture()
def diary(client, login):
    login(client, 'diaryuser')
    group = client.post('/groups', json={'name': '영상친구들'}).json()['group']['id']
    ids = []
    for index in range(5):
        res = client.post('/photos', data={'groupId': group, 'regionCode': PAJANG}, files={
            'file': ('test.jpg', make_jpeg(color=(40*index, 60, 100)), 'image/jpeg')})
        assert res.status_code == 201
        ids.append(res.json()['photo']['id'])
    queued = []
    app.dependency_overrides[get_video_enqueue] = lambda: queued.append
    return client, group, ids, queued

def body(group, ids, **extra):
    return {'groupId': group, 'photoIds': ids[:3], 'representativePhotoId': ids[0], 'style': 'cinematic', **extra}

def create(client, data, key=None):
    return client.post('/diary/jobs', json=data, headers={'Idempotency-Key': key or str(uuid4())})

def with_db(fn):
    gen = app.dependency_overrides[get_db]()
    db = next(gen)
    try: return fn(db)
    finally: gen.close()


def test_delete_rechecks_status_after_group_lock(diary, monkeypatch):
    from sqlalchemy import update
    import app.api.diary as api
    client, group, ids, _ = diary
    job_id = create(client, body(group, ids)).json()['job']['id']
    def fail(db):
        job = db.get(VideoJob, job_id)
        job.status, job.error_code = 'failed', 'EDIT_FAILED'
        db.commit()
    with_db(fail)
    original = api.ensure_group_member
    def status_changed_while_waiting(db, group_id, user_id, *, for_update=False):
        if for_update:
            # DB만 바꿔 identity map에는 잠금 전 failed 상태를 남긴다.
            db.execute(update(VideoJob).where(VideoJob.id == job_id)
                       .values(status='generating', error_code=None)
                       .execution_options(synchronize_session=False))
        return original(db, group_id, user_id, for_update=for_update)
    monkeypatch.setattr(api, 'ensure_group_member', status_changed_while_waiting)
    response = client.delete(f'/diary/jobs/{job_id}')
    assert response.status_code == 409
    assert response.json()['error']['code'] == 'VIDEO_JOB_ACTIVE'
    assert client.get(f'/diary/jobs/{job_id}').status_code == 200


def test_resume_handles_job_deleted_before_group_lock(diary, monkeypatch):
    from sqlalchemy import delete
    import app.api.diary as api
    client, group, ids, _ = diary
    job_id = create(client, body(group, ids)).json()['job']['id']
    original = api.ensure_group_member
    def deleted_while_waiting(db, group_id, user_id, *, for_update=False):
        if for_update:
            db.execute(delete(VideoJob).where(VideoJob.id == job_id)
                       .execution_options(synchronize_session=False))
        return original(db, group_id, user_id, for_update=for_update)
    monkeypatch.setattr(api, 'ensure_group_member', deleted_while_waiting)
    response = client.post(f'/diary/jobs/{job_id}/resume')
    assert response.status_code == 404
    assert response.json()['error']['code'] == 'NOT_FOUND'

def test_idempotency_and_active_guard(diary):
    client, group, ids, queued = diary
    key = str(uuid4())
    first = create(client, body(group, ids), key)
    assert first.status_code == 202, first.text
    job = first.json()['job']
    assert job['mode'] == 'mock' and job['status'] == 'queued'
    assert create(client, body(group, ids), key).json()['job']['id'] == job['id']
    assert queued == [job['id']]
    assert create(client, body(group, ids, style='funny'), key).status_code == 409
    assert create(client, body(group, ids)).json()['error']['code'] == 'VIDEO_JOB_ACTIVE'
    assert client.get(f'/diary/jobs/{job["id"]}').json()['job']['groupId'] == group
    assert client.get(f'/diary/jobs?groupId={group}').json()['jobs'][0]['id'] == job['id']
    assert client.get(f'/diary/jobs/{job["id"]}/file').status_code == 409
    assert client.delete(f'/diary/jobs/{job["id"]}').status_code == 409

@pytest.mark.parametrize('change', [{'photoIds': [1, 1, 1]}, {'photoIds': []}, {'representativePhotoId': 999999}, {'prompt': 'x'*201}, {'caption': 'x'*81}, {'style':'unknown'}, {'music':'unknown'}, {'photoIds':[True,2,3]}])
def test_invalid_inputs(diary, change):
    client, group, ids, _ = diary
    assert create(client, body(group, ids, **change)).status_code == 422

def test_cross_group_and_anonymous(diary, make_client, login):
    client, group, ids, _ = diary
    job = create(client, body(group, ids)).json()['job']
    other = make_client()
    assert other.get(f'/diary/jobs/{job["id"]}').status_code == 401
    login(other, 'outsider')
    for path in [f'/diary/jobs/{job["id"]}', f'/diary/jobs/{job["id"]}/file', f'/diary/jobs?groupId={group}', f'/photos?groupId={group}']:
        assert other.get(path).status_code == 403
    other_group = other.post('/groups', json={'name': '별도 그룹'}).json()['group']['id']
    assert create(other, body(other_group, ids)).status_code == 422

def test_consent_and_persistent_budget(diary):
    client, group, ids, _ = diary
    config = VideoSettings(provider='openrouter', model=OPENROUTER_MODEL, enabled=True, key='test-not-real', budget_krw=2000, request_cost_krw=1500)
    app.dependency_overrides[get_video_settings] = lambda: replace(config, key='')
    assert create(client, body(group, ids)).status_code == 503
    app.dependency_overrides[get_video_settings] = lambda: config
    assert create(client, body(group, ids)).json()['error']['code'] == 'VIDEO_CONSENT_REQUIRED'
    assert create(client, body(group, ids, externalShareAccepted=True)).json()['error']['code'] == 'VIDEO_CONSENT_REQUIRED'
    response = create(client, body(group, ids, externalShareAccepted=True, externalShareScope='all_photos'))
    assert response.status_code == 202
    job_id = response.json()['job']['id']
    assert with_db(lambda db: db.get(VideoJob, job_id).all_photo_references)
    def fail(db):
        job = db.get(VideoJob, job_id); job.status = 'failed'; job.error_code = 'PROVIDER_REJECTED'; db.commit()
    with_db(fail)
    assert client.delete(f'/diary/jobs/{job_id}').status_code == 204
    assert create(client, body(group, ids, externalShareAccepted=True, externalShareScope='all_photos')).status_code == 429
    assert with_db(lambda db: db.get(VideoBudget, 1).committed_krw) == 1500

def test_queue_failure_is_persisted(diary):
    client, group, ids, queued = diary
    def broken(_): raise ConnectionError('secret must not leak')
    app.dependency_overrides[get_video_enqueue] = lambda: broken
    response = create(client, body(group, ids))
    assert response.status_code == 202
    job = response.json()['job']
    assert job['errorCode'] == 'QUEUE_UNAVAILABLE' and 'secret' not in response.text
    app.dependency_overrides[get_video_enqueue] = lambda: queued.append
    assert client.post(f'/diary/jobs/{job["id"]}/resume').status_code == 202
    assert queued == [job['id']]

def test_ambiguous_submit_never_resubmits(diary):
    client, group, ids, _ = diary
    job_id = create(client, body(group, ids)).json()['job']['id']
    def fail(db):
        job = db.get(VideoJob, job_id); job.status = 'failed'; job.error_code = 'PROVIDER_SUBMIT_UNKNOWN'; db.commit()
    with_db(fail)
    assert client.post(f'/diary/jobs/{job_id}/resume').status_code == 409

def test_photo_pagination(diary):
    client, group, ids, _ = diary
    page = client.get(f'/photos?groupId={group}&limit=3').json()
    assert [p['id'] for p in page['photos']] == ids[::-1][:3]
    rest = client.get(f'/photos?groupId={group}&limit=3&cursor={page["nextCursor"]}').json()
    assert [p['id'] for p in rest['photos']] == ids[::-1][3:]
    assert rest['nextCursor'] is None
    assert client.get(f'/photos?groupId={group}&limit=100').status_code == 400

@pytest.mark.skipif(not shutil.which('ffmpeg'), reason='ffmpeg required')
def test_mock_worker_mp4_range_group_cleanup(diary):
    client, group, ids, _ = diary
    response = create(client, body(group, ids, caption='우리들의 추억 % : 테스트', music='default'))
    job_id = response.json()['job']['id']
    def factory():
        from sqlalchemy.orm import Session
        gen = app.dependency_overrides[get_db]()
        db = next(gen); engine = db.get_bind(); gen.close()
        return Session(engine, expire_on_commit=False)
    root = app.dependency_overrides[get_media_root]()
    run_video_job(job_id, session_factory=factory, media_root=root)
    job = client.get(f'/diary/jobs/{job_id}').json()['job']
    assert job['status'] == 'completed', job
    assert job['caption'] == '우리들의 추억 % : 테스트'
    result = root / f'videos/{group}/{job_id}.mp4'
    metadata = probe(result)
    video = next(s for s in metadata['streams'] if s['codec_type'] == 'video')
    assert (video['width'], video['height']) == (720, 1280)
    assert any(s['codec_type'] == 'audio' for s in metadata['streams'])
    response = client.get(f'/diary/jobs/{job_id}/file', headers={'Range': 'bytes=0-63'})
    assert response.status_code == 206 and len(response.content) == 64
    assert client.get(f'/diary/jobs/{job_id}/file', headers={'Range': 'bytes=999999999-'}).status_code == 416
    assert client.delete(f'/groups/{group}').status_code == 204
    assert not result.exists()
    assert client.get(f'/diary/jobs/{job_id}').status_code == 404

@pytest.mark.parametrize('url', ['http://example.com/a', 'https://127.0.0.1/a', 'https://[::1]/a', 'https://user:pass@example.com/a', 'https://localhost/a'])
def test_provider_rejects_private_urls(url):
    with pytest.raises(VideoError): safe_media_url(url)


def test_monorouter_requires_public_url_and_signing_key():
    from app.services.video_config import MONOROUTER_MODEL
    config = VideoSettings(provider='monorouter', enabled=True, key='test', model=MONOROUTER_MODEL,
                           budget_krw=2000, request_cost_krw=1000)
    assert not config.real_available
    config = replace(config, public_base_url='https://app.example', input_signing_key='a'*32)
    assert config.real_available
    assert not replace(config, public_base_url='http://localhost:18880').real_available
    assert not replace(config, model='unverified-model').real_available


def test_short_lived_representative_input_route(diary, make_client):
    import io
    import time
    from datetime import UTC, datetime, timedelta
    from PIL import Image
    from app.services.video_config import MONOROUTER_MODEL
    from app.services.video_input import input_url, input_signature
    client, group, ids, _ = diary
    config = VideoSettings(provider='monorouter', enabled=True, key='not-real', model=MONOROUTER_MODEL,
                           public_base_url='https://app.example', input_signing_key='a'*32,
                           budget_krw=2000, request_cost_krw=1000)
    response = create(client, body(group, ids))
    app.dependency_overrides[get_video_settings] = lambda:config
    assert response.status_code == 202, response.text
    assert 'signature' not in response.text and 'provider-input' not in response.text
    job_id = response.json()['job']['id']
    started = datetime.now(UTC)
    def set_started(db):
        job=db.get(VideoJob,job_id); job.mode='real'; job.provider='monorouter'; job.status='generating'; job.submission_started_at=started; db.commit()
    with_db(set_started)
    # Deliberately no session: only the signed, unexpired representative input is accessible.
    other=make_client()
    url=input_url(config,job_id,started).replace(config.public_base_url+'/api','')
    result=other.get(url)
    assert result.status_code == 200 and result.headers['cache-control'] == 'no-store'
    assert not Image.open(io.BytesIO(result.content)).getexif()
    assert other.get(url[:-1] + ('a' if url[-1]!='a' else 'b')).status_code == 404
    expires=int(time.time())-1
    assert other.get(f'/diary/provider-input/{job_id}/{expires}/{input_signature(config,job_id,expires)}').status_code == 404
    other_expiry=int((started+timedelta(seconds=7200)).timestamp())
    assert other.get(f'/diary/provider-input/{job_id}/{other_expiry}/{input_signature(config,job_id,other_expiry)}').status_code == 404
    def complete(db):
        job=db.get(VideoJob,job_id); job.status='completed'; db.commit()
    with_db(complete)
    assert other.get(url).status_code == 404
    assert other.get(f'/photos/{ids[0]}/file').status_code == 401


def test_worker_preserves_uncertain_submit_after_recovery(diary, monkeypatch):
    import app.services.video_tasks as tasks
    from sqlalchemy.orm import Session
    client, group, ids, _ = diary
    config = VideoSettings(provider='openrouter',model=OPENROUTER_MODEL,enabled=True,key='test',budget_krw=2000,request_cost_krw=1000)
    app.dependency_overrides[get_video_settings] = lambda:config
    monkeypatch.setattr(tasks,'get_video_settings',lambda:config)
    job_id=create(client,body(group,ids,photoIds=ids,externalShareAccepted=True,externalShareScope='all_photos')).json()['job']['id']
    calls=[]
    class LostResponse:
        def submit_story(self,photos,style,prompt):
            assert [photo.name for photo in photos] == [f'photo-{i}.jpg' for i in range(5)]
            calls.append('submit')
            raise VideoError('PROVIDER_SUBMIT_UNKNOWN')
    def factory():
        gen=app.dependency_overrides[get_db](); db=next(gen);engine=db.get_bind();gen.close()
        return Session(engine,expire_on_commit=False)
    root=app.dependency_overrides[get_media_root]()
    tasks.run_video_job(job_id,session_factory=factory,media_root=root,provider=LostResponse())
    assert client.get(f'/diary/jobs/{job_id}').json()['job']['errorCode']=='PROVIDER_SUBMIT_UNKNOWN'
    def mark_queued(db):
        job=db.get(VideoJob,job_id);job.status='queued';db.commit()
    with_db(mark_queued)
    tasks.run_video_job(job_id,session_factory=factory,media_root=root,provider=LostResponse())
    assert calls==['submit']
    assert client.get(f'/diary/jobs/{job_id}').json()['job']['errorCode']=='PROVIDER_SUBMIT_UNKNOWN'
