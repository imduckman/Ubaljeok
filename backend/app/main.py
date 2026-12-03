from fastapi import FastAPI
from app.core import video_log  # noqa: F401 — opaque provider input URLs must not enter access logs

from app.api import auth, diary, game, groups, photos, visits, wallet
from app.core.errors import register_error_handlers
from app.core.origin import register_origin_check
from app.regions import router as regions_router

app = FastAPI(title="Ubaljeok API", version="0.1.0")

register_error_handlers(app)
register_origin_check(app)

# nginx가 /api/ 를 떼고 전달하므로 여기서는 /api 없이 등록한다.
# 예) 브라우저 /api/auth/login → api 서비스 /auth/login
app.include_router(auth.router)
app.include_router(groups.router)
app.include_router(regions_router)
app.include_router(photos.router)
app.include_router(visits.router)
app.include_router(wallet.router)
app.include_router(game.router)
app.include_router(diary.router)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
