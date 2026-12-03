"""Higgsfield REST: 정제 사진만 업로드, 제출 POST 자동 재시도 금지."""
import base64
import io
import ipaddress
import socket
import time
from pathlib import Path
from urllib.parse import urlparse
from uuid import UUID
import httpx
from PIL import Image, ImageOps
from app.services.video_config import VideoSettings

BASE = "https://api.higgsfield.ai"
STYLE_PROMPTS = {
    "drama": (
        "Turn this opening frame into a Korean drama scene. Start quietly, then build toward a small "
        "emotional reveal with a slow push-in, a held reaction and soft backlight. Keep the setting "
        "and people consistent. No dialogue, titles or subtitles."
    ),
    "animation": (
        "Transform the opening image into an original hand-drawn 2D animation: clean outlines, "
        "cel shading, cheerful colors and expressive eased motion. Let the background and subject "
        "move on separate layers. Preserve the recognisable composition. No titles."
    ),
    "cinematic": (
        "Create a polished feature-film establishing shot. Use steady tracking, foreground parallax, "
        "shallow focus and warm highlights with cool shadows. Develop the space around the subjects, "
        "with smooth continuous camera motion. No titles."
    ),
    "funny": (
        "Make an absurd visual gag, with clearly impossible cartoon physics. Start from this frame, "
        "then stage a surprising visual escalation and a punchline: for example a cup opens a tiny "
        "portal and paper ducks march out. Use the user's gag when provided. Use a sudden snap zoom, "
        "reaction framing and a freeze on the punchline. No injuries, dialogue or titles."
    ),
    "natural": "Preserve the original photograph and identities, with subtle lifelike movement.",
}

STORY_STYLE_PROMPTS = {
    "drama": "Build an emotional arc with slow close-ups, held reactions and soft backlight.",
    "animation": "Render an original hand-drawn 2D animated story with cel shading and expressive motion.",
    "cinematic": "Create a short cinematic sequence with smooth camera moves, parallax and film lighting.",
    "funny": "Build an absurd visual gag through escalation, reaction shots, and a clear final punchline.",
    "natural": "Use lifelike movement and preserve the people, places, and mood of the photos.",
}


class VideoError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def safe_media_url(url: str) -> str:
    if not isinstance(url, str):
        raise VideoError("DOWNLOAD_FAILED")
    try:
        parsed = urlparse(url)
        port = parsed.port
    except ValueError:
        raise VideoError("DOWNLOAD_FAILED") from None
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password or port not in (None, 443):
        raise VideoError("DOWNLOAD_FAILED")
    try:
        addresses = socket.getaddrinfo(parsed.hostname, 443, type=socket.SOCK_STREAM)
        if not addresses or any(not ipaddress.ip_address(row[4][0]).is_global for row in addresses):
            raise VideoError("DOWNLOAD_FAILED")
    except (OSError, ValueError):
        raise VideoError("DOWNLOAD_FAILED") from None
    return url


class HiggsfieldProvider:
    def __init__(self, config: VideoSettings):
        self.config = config

    def _api(self, method: str, path: str, **kwargs):
        # Key는 고정된 API 호스트에만 전달. SDK/공급자 원문 오류에 키가 섞여도 로그에 남기지 않는다.
        with httpx.Client(timeout=40, follow_redirects=False) as client:
            return client.request(method, BASE + path,
                headers={"Authorization": "Key " + self.config.key}, **kwargs)

    def submit(self, photo: Path, style: str, prompt: str, job_id: int) -> str:
        try:
            upload = self._api("POST", "/files/generate-upload-url", json={"content_type": "image/jpeg"})
            if upload.status_code != 200:
                raise VideoError("PROVIDER_REJECTED")
            payload = upload.json()
            upload_url = safe_media_url(payload["upload_url"])
            public_url = safe_media_url(payload["public_url"])
            with httpx.Client(timeout=60, follow_redirects=False) as client:
                response = client.put(upload_url, content=photo.read_bytes(),
                                      headers=payload.get("upload_headers", {"Content-Type": "image/jpeg"}))
                response.raise_for_status()
        except VideoError:
            raise
        except (httpx.HTTPError, KeyError, ValueError, TypeError):
            raise VideoError("PROVIDER_UPLOAD_FAILED") from None
        # 이 지점 이후 응답 유실은 과금 가능성이 있으므로 재제출 금지.
        try:
            response = self._api("POST", "/" + self.config.model,
                json={"image_url": public_url, "prompt": STYLE_PROMPTS[style] + " " + prompt,
                      "duration": 5, "resolution": "720p", "generate_audio": False},
            )
            if 400 <= response.status_code < 500:
                raise VideoError("PROVIDER_REJECTED")
            response.raise_for_status()
            request_id = str(UUID(response.json()["request_id"]))
            return request_id
        except VideoError:
            raise
        except (httpx.HTTPError, KeyError, ValueError, TypeError):
            raise VideoError("PROVIDER_SUBMIT_UNKNOWN") from None

    def get_status(self, request_id: str) -> dict:
        try:
            response = self._api("GET", f"/requests/{UUID(request_id)}/status")
            response.raise_for_status()
            payload = response.json()
            if not isinstance(payload, dict):
                raise ValueError()
            return payload
        except (httpx.HTTPError, ValueError):
            raise VideoError("PROVIDER_TIMEOUT") from None

    def download_result(self, url: str, target: Path):
        try:
            # 각 리다이렉트의 목적지도 검증하고, API Authorization 헤더는 전달하지 않는다.
            with httpx.Client(timeout=60, follow_redirects=False) as client:
                for _ in range(4):
                    safe_media_url(url)
                    with client.stream("GET", url) as response:
                        if response.is_redirect:
                            from urllib.parse import urljoin
                            url = urljoin(url, response.headers["location"])
                            continue
                        response.raise_for_status()
                        size = 0
                        with target.open("wb") as output:
                            for chunk in response.iter_bytes():
                                size += len(chunk)
                                if size > 100 * 1024 * 1024:
                                    raise VideoError("DOWNLOAD_FAILED")
                                output.write(chunk)
                        return
        except (httpx.HTTPError, KeyError, ValueError):
            raise VideoError("DOWNLOAD_FAILED") from None
        raise VideoError("DOWNLOAD_FAILED")


def retry_read(call, *, sleep=time.sleep):
    for delay in (0, 5, 15, 30):
        if delay:
            sleep(delay)
        try:
            return call()
        except VideoError as exc:
            if exc.code not in ("DOWNLOAD_FAILED", "PROVIDER_TIMEOUT"):
                raise
    raise VideoError("PROVIDER_TIMEOUT")


class MonoRouterProvider(HiggsfieldProvider):
    """MonoRouter Docs의 Seedance Idempotency-Key 모드, BytePlus content 계약."""
    def __init__(self, config: VideoSettings, photo_url: str, request_key: str):
        super().__init__(config)
        self.photo_url = photo_url
        self.request_key = str(UUID(request_key))

    def _api(self, method: str, path: str, **kwargs):
        extra_headers = kwargs.pop("headers", {})
        with httpx.Client(timeout=40, follow_redirects=False) as client:
            return client.request(method, "https://monogpt.kr/api/monorouter/seedance/api/v3" + path,
                headers={"Authorization": "Bearer " + self.config.key, **extra_headers}, **kwargs)

    @staticmethod
    def _task_id(value) -> str:
        import re
        if not isinstance(value, str) or not re.fullmatch(r"mr-sd-[A-Za-z0-9_-]{1,90}", value):
            raise ValueError("invalid task id")
        return value

    def submit(self, photo: Path, style: str, prompt: str, job_id: int) -> str:
        safe_media_url(self.photo_url)
        try:
            response = self._api("POST", "/contents/generations/tasks",
                headers={"Idempotency-Key": "ubaljeok-video-" + self.request_key},
                json={"model": self.config.model,
                      "content": [{"type": "text", "text": STYLE_PROMPTS[style] + " " + prompt},
                                  {"type": "image_url", "image_url": {"url": self.photo_url}, "role": "first_frame"}],
                      "duration": 5, "resolution": "720p", "ratio": "9:16", "generate_audio": False})
            # 409 may mean a pending reservation; avoid silently creating another paid job.
            if response.status_code == 409:
                raise VideoError("PROVIDER_SUBMIT_UNKNOWN")
            if 400 <= response.status_code < 500:
                raise VideoError("PROVIDER_REJECTED")
            response.raise_for_status()
            return self._task_id(response.json()["id"])
        except VideoError:
            raise
        except (httpx.HTTPError, ValueError, KeyError, TypeError):
            raise VideoError("PROVIDER_SUBMIT_UNKNOWN") from None

    def get_status(self, request_id: str) -> dict:
        try:
            response = self._api("GET", "/contents/generations/tasks/" + self._task_id(request_id))
            response.raise_for_status()
            payload = response.json()
            state = payload["status"]
            if state == "succeeded":
                return {"status": "completed", "video": {"url": payload["content"]["video_url"]}}
            if state in ("failed", "expired", "cancelled"):
                return {"status": "failed"}
            return {"status": state}
        except (httpx.HTTPError, ValueError, KeyError, TypeError):
            raise VideoError("PROVIDER_TIMEOUT") from None


class OpenRouterProvider(HiggsfieldProvider):
    """OpenRouter Seedance, charged only on a verified non-resetting key capped at $15."""

    origin = "https://openrouter.ai"

    def _client(self):
        return httpx.Client(timeout=40, follow_redirects=False, trust_env=False,
                            headers={"Authorization": "Bearer " + self.config.key})

    @staticmethod
    def _task_id(value: str) -> str:
        import re
        if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", value):
            raise ValueError("invalid job id")
        return value

    def _check_key(self, client: httpx.Client) -> None:
        try:
            response = client.get(self.origin + "/api/v1/key")
            response.raise_for_status()
            details = response.json()["data"]
            limit = details["limit"]
            if (type(limit) not in (int, float) or not 0 < limit <= 15
                    or details["limit_reset"] is not None):
                raise ValueError("key limit")
        except (httpx.HTTPError, ValueError, KeyError, TypeError):
            raise VideoError("PROVIDER_REJECTED") from None

    @staticmethod
    def image_reference(path: Path) -> dict:
        # 재인코딩하여 메타데이터를 제거하고 여러 장의 요청 크기를 제한한다.
        with Image.open(path) as source:
            image = ImageOps.exif_transpose(source).convert("RGB")
            image.thumbnail((1200, 1200))
            clean = Image.new("RGB", image.size)
            clean.paste(image)
            buffer = io.BytesIO()
            clean.save(buffer, format="JPEG", quality=90)
        encoded = base64.b64encode(buffer.getvalue()).decode("ascii")
        return {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{encoded}"}}

    def submit_story(self, photos: list[Path], style: str, prompt: str) -> str:
        try:
            references = [self.image_reference(photo) for photo in photos]
        except OSError:
            raise VideoError("PROVIDER_UPLOAD_FAILED") from None
        shots = ", ".join(f"@Image{index}" for index in range(1, len(references) + 1))
        direction = (
            "Create one continuous fifteen-second vertical story. "
            f"Use all reference photos as successive story beats in this order: {shots}. "
            "Animate and connect each beat with motivated camera or scene transitions. "
            "Keep recurring people, objects and locations visually consistent. "
            "Use the references as visual guidance for moving scenes."
        )
        return self._submit({
            "model": self.config.model,
            "prompt": " ".join((direction, STORY_STYLE_PROMPTS[style], prompt)),
            "input_references": references,
            "duration": 15, "resolution": "720p", "aspect_ratio": "9:16", "generate_audio": False,
        })

    def submit(self, photo: Path, style: str, prompt: str, job_id: int) -> str:
        try:
            encoded = base64.b64encode(photo.read_bytes()).decode("ascii")
        except OSError:
            raise VideoError("PROVIDER_UPLOAD_FAILED") from None
        return self._submit({
            "model": self.config.model,
            "prompt": STYLE_PROMPTS[style] + " " + prompt,
            "frame_images": [{"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + encoded},
                              "frame_type": "first_frame"}],
            "duration": 4, "resolution": "480p", "aspect_ratio": "9:16", "generate_audio": False,
        })

    def _submit(self, payload: dict) -> str:
        with self._client() as client:
            self._check_key(client)
            try:
                response = client.post(self.origin + "/api/v1/videos", json=payload)
                if 400 <= response.status_code < 500 and response.status_code not in (408, 409):
                    raise VideoError("PROVIDER_REJECTED")
                response.raise_for_status()
                return self._task_id(response.json()["id"])
            except (httpx.HTTPError, ValueError, KeyError, TypeError):
                raise VideoError("PROVIDER_SUBMIT_UNKNOWN") from None

    def get_status(self, request_id: str) -> dict:
        try:
            path = f"/api/v1/videos/{self._task_id(request_id)}"
            with self._client() as client:
                response = client.get(self.origin + path)
                response.raise_for_status()
            state = response.json()["status"]
            if state == "completed":
                return {"status": state, "video": {"url": self.origin + path + "/content"}}
            return {"status": "failed" if state in ("cancelled", "expired") else state}
        except (httpx.HTTPError, ValueError, KeyError, TypeError):
            raise VideoError("PROVIDER_TIMEOUT") from None

    def download_result(self, url: str, target: Path):
        import re
        if not re.fullmatch(re.escape(self.origin) + r"/api/v1/videos/[A-Za-z0-9_-]{1,100}/content", url):
            raise VideoError("DOWNLOAD_FAILED")
        try:
            with self._client() as client, client.stream("GET", url) as response:
                response.raise_for_status()
                size = 0
                with target.open("wb") as output:
                    for chunk in response.iter_bytes():
                        size += len(chunk)
                        if size > 100 * 1024 * 1024:
                            raise VideoError("DOWNLOAD_FAILED")
                        output.write(chunk)
        except httpx.HTTPError:
            raise VideoError("DOWNLOAD_FAILED") from None
