"""인증된 그룹의 영상 작업 요청·상태·파일·안전한 재개."""
import hashlib
import json
from datetime import UTC
from collections.abc import Callable
from pathlib import Path
from typing import Annotated
from uuid import UUID
from fastapi import APIRouter, Depends, Header, Response
from fastapi.responses import FileResponse
from sqlalchemy import select
from app.api.deps import CurrentUser, DbSession, ensure_group_member
from app.core.errors import AppError
from app.models import Photo
from app.models.video import ACTIVE_VIDEO_STATES, VideoBudget, VideoJob
from app.schemas.video import VideoCreate
from app.services import storage
from app.services.video_config import VideoSettings, get_video_settings
from app.services.video_queue import get_video_enqueue
from app.services.video_input import INPUT_TTL_SECONDS, valid_input_signature

router = APIRouter(prefix="/diary", tags=["diary"])
MediaRoot = Annotated[Path, Depends(storage.get_media_root)]
Config = Annotated[VideoSettings, Depends(get_video_settings)]
Enqueue = Annotated[Callable[[int], None], Depends(get_video_enqueue)]
RECOVERABLE = {"PROVIDER_TIMEOUT", "DOWNLOAD_FAILED", "EDIT_FAILED", "QUEUE_UNAVAILABLE"}


def job_out(job: VideoJob) -> dict:
    return {"id": job.id, "groupId": job.group_id, "status": job.status, "mode": job.mode,
            "style": job.style, "photoIds": job.photo_ids,
            "representativePhotoId": job.representative_photo_id,
            "prompt": job.prompt, "caption": job.caption, "music": job.music,
            "createdAt": job.created_at.isoformat(), "updatedAt": job.updated_at.isoformat(),
            "errorCode": job.error_code,
            "retryable": job.error_code in RECOVERABLE and job.recovery_count < 3,
            "retryAfterSeconds": 5 if job.status in ACTIVE_VIDEO_STATES else None,
            "resultUrl": f"/api/diary/jobs/{job.id}/file" if job.status == "completed" else None}


def _job(db, job_id, user_id, *, lock=False):
    job = db.get(VideoJob, job_id)
    if job is None:
        raise AppError(404, "NOT_FOUND", "영상을 찾을 수 없어요.")
    ensure_group_member(db, job.group_id, user_id, for_update=lock)
    if lock:
        # 그룹 잠금을 기다리는 동안 상태가 바뀌거나 작업이 삭제될 수 있다.
        # identity map의 이전 상태를 버리고 최신 행을 잠근 뒤 검사한다.
        job = db.scalar(select(VideoJob).where(VideoJob.id == job_id)
                        .with_for_update().execution_options(populate_existing=True))
        if job is None:
            raise AppError(404, "NOT_FOUND", "영상을 찾을 수 없어요.")
    return job


def _queue(db, job, enqueue):
    try:
        enqueue(job.id)
    except Exception:
        # 브로커 응답이 유실돼도 worker가 시작했을 수 있다. 이미 진행된 상태를 덮지 않는다.
        db.refresh(job)
        if job.status == "queued":
            job.error_code = "QUEUE_UNAVAILABLE"
            db.commit()


@router.get("/config")
def video_config(user: CurrentUser, config: Config):
    return {"mode": "mock" if config.provider == "mock" else "real",
            "available": config.provider == "mock" or (config.provider == "openrouter" and config.real_available),
            "externalShareRequired": config.provider != "mock", "providerLabel": config.provider_label}


@router.post("/jobs", status_code=202)
def create_job(body: VideoCreate, user: CurrentUser, db: DbSession, config: Config,
               enqueue: Enqueue, idempotency_key: Annotated[UUID, Header(alias="Idempotency-Key")]):
    ensure_group_member(db, body.group_id, user.id, for_update=True)
    fingerprint = hashlib.sha256(json.dumps(body.model_dump(exclude_none=True), sort_keys=True).encode()).hexdigest()
    old = db.scalar(select(VideoJob).where(VideoJob.group_id == body.group_id,
                    VideoJob.user_id == user.id, VideoJob.request_key == str(idempotency_key)))
    if old:
        if old.request_hash != fingerprint:
            raise AppError(409, "IDEMPOTENCY_CONFLICT", "같은 요청 키로 다른 내용을 보낼 수 없어요.")
        return {"job": job_out(old)}
    if db.scalar(select(VideoJob.id).where(VideoJob.group_id == body.group_id,
                                        VideoJob.error_code == "PROVIDER_SUBMIT_UNKNOWN")):
        raise AppError(409, "VIDEO_SUBMIT_UNRESOLVED", "이전 생성의 접수·과금 상태를 먼저 확인해 주세요.")
    if db.scalar(select(VideoJob.id).where(VideoJob.group_id == body.group_id,
                                        VideoJob.status.in_(ACTIVE_VIDEO_STATES))):
        raise AppError(409, "VIDEO_JOB_ACTIVE", "이 그룹의 영상이 이미 생성 중이에요.")
    photos = list(db.scalars(select(Photo).where(Photo.id.in_(body.photo_ids), Photo.group_id == body.group_id)))
    if len(photos) != len(body.photo_ids):
        raise AppError(422, "INVALID_VIDEO_INPUT", "현재 그룹에 저장된 사진을 선택해 주세요.")
    real = config.provider != "mock"
    if real:
        if config.provider != "openrouter" or not config.real_available:
            raise AppError(503, "VIDEO_UNAVAILABLE", "영상 제공자와 비용 설정이 준비되지 않았어요.")
        if not body.external_share_accepted or body.external_share_scope != "all_photos":
            raise AppError(422, "VIDEO_CONSENT_REQUIRED", "선택한 사진 전체와 장면 설명의 외부 전송에 동의해 주세요.")
        budget = db.get(VideoBudget, 1)
        if budget is None:
            budget = VideoBudget(id=1, committed_krw=0)
            db.add(budget)
        if budget.committed_krw + config.request_cost_krw > config.budget_krw:
            raise AppError(429, "VIDEO_BUDGET_LIMIT", "영상 생성 예산 한도에 도달했어요.")
        budget.committed_krw += config.request_cost_krw
    job = VideoJob(group_id=body.group_id, user_id=user.id, request_key=str(idempotency_key),
                   request_hash=fingerprint, photo_ids=body.photo_ids,
                   representative_photo_id=body.representative_photo_id, all_photo_references=real, style=body.style,
                   prompt=body.prompt, caption=body.caption, music=body.music,
                   mode="real" if real else "mock", provider=config.provider, model=config.model if real else "mock",
                   cost_ceiling_krw=config.request_cost_krw if real else 0, status="queued")
    db.add(job)
    db.commit()
    _queue(db, job, enqueue)
    return {"job": job_out(job)}


@router.get("/jobs")
def list_jobs(groupId: int, user: CurrentUser, db: DbSession, cursor: int | None = None, limit: int = 20):
    ensure_group_member(db, groupId, user.id)
    if not 1 <= limit <= 50 or (cursor is not None and cursor <= 0):
        raise AppError(400, "VALIDATION_ERROR", "페이지 범위를 확인해 주세요.")
    query = select(VideoJob).where(VideoJob.group_id == groupId)
    if cursor:
        query = query.where(VideoJob.id < cursor)
    rows = list(db.scalars(query.order_by(VideoJob.id.desc()).limit(limit + 1)))
    return {"jobs": [job_out(j) for j in rows[:limit]],
            "nextCursor": rows[limit - 1].id if len(rows) > limit else None}


@router.get("/jobs/{job_id}")
def get_job(job_id: int, user: CurrentUser, db: DbSession):
    return {"job": job_out(_job(db, job_id, user.id))}


@router.post("/jobs/{job_id}/resume", status_code=202)
def resume_job(job_id: int, user: CurrentUser, db: DbSession, enqueue: Enqueue):
    job = _job(db, job_id, user.id, lock=True)
    if job.status == "completed" or (job.error_code not in RECOVERABLE and job.status == "failed"):
        raise AppError(409, "VIDEO_NOT_RECOVERABLE", "이 작업은 자동 재개할 수 없어요.")
    if job.recovery_count >= 3:
        raise AppError(409, "VIDEO_NOT_RECOVERABLE", "재개 횟수를 초과했어요.")
    # 기존 제공자 ID가 있는 작업만 이어서 조회한다. 불명확한 제출은 재생성하지 않는다.
    if job.error_code == "PROVIDER_SUBMIT_UNKNOWN":
        raise AppError(409, "VIDEO_NOT_RECOVERABLE", "제공자 작업·과금 상태를 먼저 확인해야 해요.")
    active = db.scalar(select(VideoJob.id).where(VideoJob.group_id == job.group_id,
                         VideoJob.id != job.id, VideoJob.status.in_(ACTIVE_VIDEO_STATES)))
    if active:
        raise AppError(409, "VIDEO_JOB_ACTIVE", "다른 영상 작업이 진행 중이에요.")
    if job.status == "failed":
        job.status = "generating" if job.provider_job_id else "queued"
        job.recovery_count += 1
    job.error_code = None
    db.commit()
    _queue(db, job, enqueue)
    return {"job": job_out(job)}


@router.get("/jobs/{job_id}/file", response_class=FileResponse)
def video_file(job_id: int, user: CurrentUser, db: DbSession, media_root: MediaRoot):
    job = _job(db, job_id, user.id)
    if job.status != "completed" or not job.result_path:
        raise AppError(409, "VIDEO_NOT_READY", "아직 완성되지 않은 영상이에요.")
    path = storage.resolve(media_root, job.result_path)
    if not path.is_file():
        raise AppError(404, "NOT_FOUND", "영상 파일을 찾을 수 없어요.")
    return FileResponse(path, media_type="video/mp4", filename=f"ubaljeok-{job.id}.mp4", content_disposition_type="inline", headers={"Cache-Control": "private, no-store"})


@router.delete("/jobs/{job_id}", status_code=204)
def delete_job(job_id: int, user: CurrentUser, db: DbSession, media_root: MediaRoot):
    job = _job(db, job_id, user.id, lock=True)
    member = ensure_group_member(db, job.group_id, user.id)
    if job.user_id != user.id and member.role != "owner":
        raise AppError(403, "NOT_VIDEO_OWNER", "요청자나 그룹장만 영상을 삭제할 수 있어요.")
    if job.status in ACTIVE_VIDEO_STATES or job.error_code == "PROVIDER_SUBMIT_UNKNOWN":
        raise AppError(409, "VIDEO_JOB_ACTIVE", "진행 중이거나 접수 확인 중인 영상은 삭제할 수 없어요.")
    if job.result_path:
        storage.resolve(media_root, job.result_path).unlink(missing_ok=True)
    db.delete(job)
    db.commit()
    return Response(status_code=204)


@router.get("/provider-input/{job_id}/{expires}/{signature}", response_class=FileResponse)
def provider_input(job_id: int, expires: int, signature: str, db: DbSession,
                   config: Config, media_root: MediaRoot):
    # 소유권 없는 공개 갤러리가 아니라, 동의한 작업의 대표 사진 한 장만 잠깐 읽는 URL.
    # 서명은 일반 API 응답에 포함하지 않으며 완료·실패·그룹 삭제 즉시 무효화된다.
    if not valid_input_signature(config, job_id, expires, signature):
        raise AppError(404, "NOT_FOUND", "사진을 찾을 수 없어요.")
    job = db.get(VideoJob, job_id)
    if (job is None or job.mode != "real" or job.provider != "monorouter"
            or job.status != "generating" or job.submission_started_at is None
            or expires != int(job.submission_started_at.replace(tzinfo=UTC).timestamp()) + INPUT_TTL_SECONDS):
        raise AppError(404, "NOT_FOUND", "사진을 찾을 수 없어요.")
    photo = db.get(Photo, job.representative_photo_id)
    if photo is None or photo.group_id != job.group_id:
        raise AppError(404, "NOT_FOUND", "사진을 찾을 수 없어요.")
    path = storage.resolve(media_root, photo.file_path)
    if not path.is_file():
        raise AppError(404, "NOT_FOUND", "사진을 찾을 수 없어요.")
    return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})
