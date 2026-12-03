"""RQ 작업: DB를 상태 원장으로 사용하고 생성 제출의 불확실성을 보존한다."""
import os
import shutil
import tempfile
import time
from datetime import UTC, datetime
from pathlib import Path
from sqlalchemy import select, text
from app.core.db import get_sessionmaker
from app.models import Group, Photo
from app.models.video import VideoJob
from app.services import storage
from app.services.game_lock import lock_game_write
from app.services.video_config import get_video_settings
from app.services.video_edit import edit_diary
from app.services.video_input import input_url
from app.services.video_provider import MonoRouterProvider, OpenRouterProvider, HiggsfieldProvider, VideoError, retry_read


def run_video_job(job_id: int, *, session_factory=None, media_root: Path | None = None,
                  provider=None, sleep=time.sleep):
    factory = session_factory or get_sessionmaker()
    root = media_root or storage.get_media_root()
    config = get_video_settings()
    # 전체 worker 수가 늘어도 하나만 생성한다. DB advisory lock은 프로세스 사망 시 해제된다.
    guard = factory()
    locked = False
    if guard.bind.dialect.name == "postgresql":
        locked = bool(guard.scalar(text("SELECT pg_try_advisory_lock(88412002)")))
        if not locked:
            guard.close()
            raise RuntimeError("video worker busy; recover queued job later")
    try:
        with tempfile.TemporaryDirectory(prefix="ubaljeok-video-") as temporary:
            directory = Path(temporary)
            with factory() as db:
                lock_game_write(db)
                job = db.get(VideoJob, job_id)
                if job is None or job.status not in ("queued", "generating", "editing"):
                    return
                photos = {p.id: p for p in db.scalars(select(Photo).where(
                    Photo.id.in_(job.photo_ids), Photo.group_id == job.group_id))}
                if len(photos) != len(job.photo_ids):
                    raise VideoError("INVALID_VIDEO_INPUT")
                ordered = []
                for index, photo_id in enumerate(job.photo_ids):
                    target = directory / f"photo-{index}.jpg"
                    shutil.copyfile(storage.resolve(root, photos[photo_id].file_path), target)
                    ordered.append(target)
                representative = job.photo_ids.index(job.representative_photo_id)
                all_references = job.all_photo_references
                style, prompt, caption, music = job.style, job.prompt, job.caption, job.music
                group_id, mode = job.group_id, job.mode
                provider_id = job.provider_job_id
                provider_request_key = job.provider_request_key
                submitting = job.submission_started_at is not None
                model, provider_name = job.model, job.provider
                started_at = job.submission_started_at
                job.status, job.error_code = "generating", None
                db.commit()
            ai_clip = None
            if mode == "real":
                if not config.real_available or config.model != model or config.provider != provider_name:
                    raise VideoError("VIDEO_UNAVAILABLE")
                if provider is None:
                    if provider_name == "monorouter":
                        provider = MonoRouterProvider(config, "", provider_request_key)
                    elif provider_name == "openrouter":
                        provider = OpenRouterProvider(config)
                    else:
                        provider = HiggsfieldProvider(config)
                if not provider_id:
                    if submitting:
                        raise VideoError("PROVIDER_SUBMIT_UNKNOWN")
                    with factory() as db:
                        lock_game_write(db)
                        job = db.get(VideoJob, job_id)
                        if job is None:
                            return
                        started_at = datetime.now(UTC)
                        job.submission_started_at = started_at
                        db.commit()
                    if isinstance(provider, MonoRouterProvider):
                        provider.photo_url = input_url(config, job_id, started_at)
                    if all_references:
                        provider_id = provider.submit_story(ordered, style, prompt)
                    else:
                        provider_id = provider.submit(ordered[representative], style, prompt, job_id)
                    with factory() as db:
                        job = db.get(VideoJob, job_id)
                        if job is None:
                            return
                        job.provider_job_id = provider_id
                        db.commit()
                deadline = time.monotonic() + config.deadline_seconds
                while time.monotonic() < deadline:
                    with factory() as db:
                        if db.get(VideoJob, job_id) is None:
                            return
                    state = retry_read(lambda: provider.get_status(provider_id), sleep=sleep)
                    if state.get("status") == "completed":
                        ai_clip = directory / "provider.mp4"
                        try:
                            url = state["video"]["url"]
                        except (KeyError, TypeError):
                            raise VideoError("DOWNLOAD_FAILED") from None
                        try:
                            retry_read(lambda: provider.download_result(url, ai_clip), sleep=sleep)
                        except VideoError:
                            raise VideoError("DOWNLOAD_FAILED") from None
                        break
                    if state.get("status") in ("failed", "nsfw", "canceled"):
                        raise VideoError("PROVIDER_REJECTED")
                    sleep(config.poll_seconds)
                if ai_clip is None:
                    raise VideoError("PROVIDER_TIMEOUT")
            with factory() as db:
                job = db.get(VideoJob, job_id)
                if job is None:
                    return
                job.status = "editing"
                db.commit()
            result = edit_diary(
                ordered, representative, ai_clip, caption, music, directory,
                style=style, whole_story=all_references,
            )
            with factory() as db:
                # 그룹 삭제와 최종 publish를 직렬화. 삭제된 그룹의 파일을 재생성하지 않는다.
                lock_game_write(db)
                job = db.get(VideoJob, job_id)
                if job is None or db.get(Group, group_id) is None:
                    return
                relative = f"videos/{group_id}/{job_id}.mp4"
                target = storage.resolve(root, relative)
                target.parent.mkdir(parents=True, exist_ok=True)
                staging = target.with_suffix(".tmp")
                shutil.copyfile(result, staging)
                os.replace(staging, target)
                job.result_path, job.status, job.error_code = relative, "completed", None
                db.commit()
    except Exception as exc:
        # RQ traceback에는 원문 HTTP 오류·서명 URL·비밀키를 내보내지 않는다.
        code = exc.code if isinstance(exc, VideoError) else "EDIT_FAILED"
        with factory() as db:
            job = db.get(VideoJob, job_id)
            if job is not None:
                if job.mode == "real" and job.submission_started_at and not job.provider_job_id and code not in ("PROVIDER_UPLOAD_FAILED", "PROVIDER_REJECTED"):
                    code = "PROVIDER_SUBMIT_UNKNOWN"
                job.status, job.error_code = "failed", code
                db.commit()
    finally:
        if locked:
            guard.execute(text("SELECT pg_advisory_unlock(88412002)"))
        guard.close()
