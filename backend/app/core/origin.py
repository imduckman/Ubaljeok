"""브라우저의 상태 변경 요청은 같은 공개 Origin에서만 허용한다."""
import os
from urllib.parse import urlsplit

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from app.core.config import settings
from app.core.errors import error_body


def origin_key(value: str):
    try:
        parts = urlsplit(value)
        if (parts.scheme not in ("http", "https") or not parts.hostname or parts.username
                or parts.password or parts.path not in ("", "/") or parts.query or parts.fragment):
            return None
        return parts.scheme, parts.hostname.lower(), parts.port or (443 if parts.scheme == "https" else 80)
    except ValueError:
        return None


def register_origin_check(app: FastAPI) -> None:
    @app.middleware("http")
    async def check_origin(request: Request, call_next):
        if request.method in {"POST", "PUT", "PATCH", "DELETE"}:
            origin = request.headers.get("origin")
            # Nginx가 원본 Host(포트 포함)를 보존한다. HTTPS 공개는 Secure 쿠키 설정을 따른다.
            scheme = "https" if settings.cookie_secure else request.url.scheme
            expected = os.getenv("APP_ORIGIN") or f"{scheme}://{request.headers.get('host', '')}"
            if ((origin is not None and (origin_key(origin) is None or origin_key(origin) != origin_key(expected)))
                    or (origin is None and request.headers.get("sec-fetch-site") == "cross-site")):
                return JSONResponse(status_code=403, content=error_body("ORIGIN_NOT_ALLOWED", "이 주소에서 보낸 요청은 허용되지 않아요."))
        # CLI·worker처럼 Origin이 없는 비브라우저 요청은 기존 인증·권한 검사를 거친다.
        return await call_next(request)
