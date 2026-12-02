"""외부 영상 제공자에 전달할 단기 HTTPS 서명 URL. 일반 사진 URL은 여전히 그룹 인증 필수."""
import hashlib
import hmac
import time
from app.services.video_config import VideoSettings

INPUT_TTL_SECONDS = 3600


def input_signature(config: VideoSettings, job_id: int, expires: int) -> str:
    return hmac.new(config.input_signing_key.encode(),
                    f"video-input:{job_id}:{expires}".encode(), hashlib.sha256).hexdigest()


def input_url(config: VideoSettings, job_id: int, started_at) -> str:
    expires = int(started_at.timestamp()) + INPUT_TTL_SECONDS
    signature = input_signature(config, job_id, expires)
    return f"{config.public_base_url}/api/diary/provider-input/{job_id}/{expires}/{signature}"


def valid_input_signature(config: VideoSettings, job_id: int, expires: int, signature: str) -> bool:
    now = int(time.time())
    return (len(config.input_signing_key) >= 32 and now <= expires <= now + INPUT_TTL_SECONDS
            and hmac.compare_digest(input_signature(config, job_id, expires), signature))
