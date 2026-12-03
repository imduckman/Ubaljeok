import os
from dataclasses import dataclass, field
from urllib.parse import urlparse

HIGGSFIELD_MODEL = "bytedance/seedance-2.0/image-to-video"
OPENROUTER_MODEL = "bytedance/seedance-2.0-fast"
MONOROUTER_MODEL = "dreamina-seedance-2-0-fast-260128"

@dataclass(frozen=True)
class VideoSettings:
    provider: str = "mock"
    enabled: bool = False
    key: str = field(default="", repr=False)
    model: str = HIGGSFIELD_MODEL
    public_base_url: str = ""
    input_signing_key: str = field(default="", repr=False)
    budget_krw: int = 0
    request_cost_krw: int = 0
    redis_url: str = "redis://redis:6379/0"
    poll_seconds: float = 5
    deadline_seconds: int = 1200

    @property
    def real_available(self) -> bool:
        configured = self.provider == "higgsfield" and self.model == HIGGSFIELD_MODEL
        if self.provider == "openrouter":
            configured = self.model == OPENROUTER_MODEL
        if self.provider == "monorouter":
            base = urlparse(self.public_base_url)
            configured = (self.model == MONOROUTER_MODEL and base.scheme == "https"
                          and bool(base.hostname) and base.hostname not in ("localhost", "127.0.0.1", "::1")
                          and not base.username and not base.password and not base.query and not base.fragment
                          and base.path in ("", "/") and base.port in (None, 443)
                          and len(self.input_signing_key) >= 32)
        return (configured and self.enabled and bool(self.key)
                and 0 < self.request_cost_krw <= self.budget_krw < 10000)

    @property
    def provider_label(self) -> str:
        return {"mock": "테스트 편집", "higgsfield": "Higgsfield", "monorouter": "MonoGPT·MonoRouter(Seedance)", "openrouter": "OpenRouter·Seedance"}.get(self.provider, "영상 제공자")


def get_video_settings() -> VideoSettings:
    provider = os.getenv("VIDEO_PROVIDER", "mock")
    key = os.getenv("HF_API_KEY", "").strip()
    model = os.getenv("HF_VIDEO_MODEL", HIGGSFIELD_MODEL)
    if provider == "monorouter":
        key = os.getenv("MONOROUTER_API_KEY", "").strip()
        model = os.getenv("MONOROUTER_VIDEO_MODEL", MONOROUTER_MODEL)
    elif provider == "openrouter":
        key = os.getenv("OPENROUTER_API_KEY", "").strip()
        model = OPENROUTER_MODEL
    elif not key and os.getenv("HF_API_KEY_ID") and os.getenv("HF_API_KEY_SECRET"):
        key = os.environ["HF_API_KEY_ID"] + ":" + os.environ["HF_API_KEY_SECRET"]
    return VideoSettings(
        provider=provider,
        enabled=os.getenv("VIDEO_REAL_ENABLED", "false").lower() == "true",
        key=key, model=model,
        poll_seconds=30 if provider == "openrouter" else 5,
        public_base_url=os.getenv("VIDEO_PUBLIC_BASE_URL", "").rstrip("/"),
        input_signing_key=os.getenv("VIDEO_INPUT_SIGNING_KEY", ""),
        budget_krw=int(os.getenv("VIDEO_BUDGET_KRW", "0")),
        request_cost_krw=int(os.getenv("VIDEO_REQUEST_COST_KRW", "0")),
        redis_url=os.getenv("REDIS_URL", "redis://redis:6379/0"),
    )
