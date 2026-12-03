"""사진 업로드 → 동네 판정 → 방문 기록, 정제 사진 내려받기."""

import logging
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import CurrentUser, DbSession, ensure_group_member
from app.core.config import settings
from app.core.errors import AppError
from app.models import Photo, Region, Visit
from app.schemas.photo import PhotoOut, PhotoUploadResponse, SettlementOut, UploadVisitOut
from app.services import storage
from app.services.game_lock import lock_game_write
from app.services.photo_processing import KST, UnsupportedImageError, process_upload
from app.services.regions import RegionLookup, get_region_lookup
from app.services.wallet import Settlement, settle_visit_reward, wallet_balance

router = APIRouter(prefix="/photos", tags=["photos"])
logger = logging.getLogger(__name__)

REWARD_WINDOW = timedelta(days=30)  # 업로드 시점 기준 최근 30일 사진만 보상 대상
FUTURE_TOLERANCE = timedelta(minutes=10)  # 휴대폰 시계 오차 허용

MediaRoot = Annotated[Path, Depends(storage.get_media_root)]
Lookup = Annotated[RegionLookup, Depends(get_region_lookup)]


def _duplicate() -> AppError:
    return AppError(409, "DUPLICATE_PHOTO", "이미 이 그룹에 올린 사진이에요.")


def _read_limited(file: UploadFile) -> bytes:
    limit = settings.max_upload_mb * 1024 * 1024
    raw = file.file.read(limit + 1)
    if len(raw) > limit:
        raise AppError(
            413, "FILE_TOO_LARGE", f"사진이 너무 커요. {settings.max_upload_mb}MB 이하로 올려 주세요."
        )
    return raw


def _resolve_region(
    db: Session,
    lookup: RegionLookup,
    lat: float | None,
    lon: float | None,
    region_code: str | None,
) -> tuple[Region, str, str | None]:
    """(동네, 위치 출처, 보상 제외 사유). GPS로 한 동네가 정해지면 그 동네가 우선이다.

    - GPS 후보 1개: 그 동네 (입력한 regionCode는 무시)
    - GPS 후보 0개(수원 밖): 422 OUT_OF_SUPPORTED_AREA
    - GPS 없음·후보 2개 이상: 직접 고른 동네로 기록, 보상 없음
    """
    if lat is not None and lon is not None:
        candidates = lookup(db, lat, lon)
        if len(candidates) == 1:
            region = db.get(Region, candidates[0])
            if region is not None:
                return region, "exif", None
        if not candidates:
            # 유효한 GPS가 수원시 밖: 직접 고른 동네가 있어도 저장·방문·보상 없이 거절한다
            raise AppError(
                422,
                "OUT_OF_SUPPORTED_AREA",
                "수원시 밖에서 찍은 사진은 올릴 수 없어요.",
            )
        reason = "ambiguous_location"
    else:
        reason = "no_gps"

    if not region_code:
        raise AppError(
            422,
            "REGION_REQUIRED",
            "사진 위치로 동네를 찾지 못했어요. 동네를 직접 골라 주세요.",
        )
    region = db.scalar(select(Region).where(Region.region_code == region_code))
    if region is None:
        raise AppError(422, "UNKNOWN_REGION", "지원하지 않는 동네예요. 목록에서 다시 골라 주세요.")
    return region, "manual", reason


def _reward_block_reason(taken_at: datetime | None, now: datetime) -> str | None:
    if taken_at is None:
        return "no_taken_at"
    if taken_at > now + FUTURE_TOLERANCE:
        return "future_date"
    if now - taken_at > REWARD_WINDOW:
        return "older_than_30_days"
    return None


def _get_or_create_visit(
    db: Session, group_id: int, region_id: int, visit_date: date
) -> tuple[Visit, bool]:
    query = select(Visit).where(
        Visit.group_id == group_id, Visit.region_id == region_id, Visit.visit_date == visit_date
    )
    visit = db.scalar(query)
    if visit is not None:
        return visit, False
    try:
        with db.begin_nested():
            visit = Visit(group_id=group_id, region_id=region_id, visit_date=visit_date)
            db.add(visit)
        return visit, True
    except IntegrityError:
        # 같은 방문을 동시에 만든 경우: UNIQUE 제약이 하나만 남기므로 다시 읽는다
        existing = db.scalar(query)
        if existing is None:
            raise
        return existing, False


@router.post("", status_code=201, response_model=PhotoUploadResponse)
def upload_photo(
    user: CurrentUser,
    db: DbSession,
    media_root: MediaRoot,
    lookup: Lookup,
    group_id: Annotated[int, Form(alias="groupId")],
    file: Annotated[UploadFile, File()],
    region_code: Annotated[str | None, Form(alias="regionCode")] = None,
) -> PhotoUploadResponse:
    # 무권한 요청은 먼저 거절하되 이미지 디코딩 중에는 게임 쓰기를 막지 않는다.
    ensure_group_member(db, group_id, user.id)
    db.rollback()  # 읽기 트랜잭션·DB 연결을 반환하고 기존 멤버십 캐시도 만료한다.

    raw = _read_limited(file)
    try:
        processed = process_upload(raw)
    except UnsupportedImageError:
        raise AppError(415, "UNSUPPORTED_FORMAT", "JPEG·PNG·WebP 정지 사진만 올릴 수 있어요.") from None

    # 이미지 처리 중 탈퇴·삭제됐을 수 있으므로 쓰기 잠금 아래서 권한을 다시 확인한다.
    ensure_group_member(db, group_id, user.id, for_update=True)
    duplicate = select(Photo.id).where(
        Photo.group_id == group_id, Photo.original_sha256 == processed.original_sha256
    )
    if db.scalar(duplicate) is not None:
        raise _duplicate()

    region, source, reason = _resolve_region(
        db, lookup, processed.latitude, processed.longitude, region_code
    )
    now = datetime.now(UTC)
    if reason is None:
        reason = _reward_block_reason(processed.taken_at, now)
    eligible = reason is None

    # 방문 날짜는 KST 촬영일. 촬영 시각이 없으면 업로드한 날로 기록한다
    visit_date = (processed.taken_at or now).astimezone(KST).date()
    visit, is_new_visit = _get_or_create_visit(db, group_id, region.id, visit_date)
    if eligible and not visit.reward_eligible:
        # 방문이 보상 대상이 되는 순간 한 번만 정산한다 (수동 → 자격 전환 포함)
        visit.reward_eligible = True
        visit.eligible_at = now
        db.flush()
        settlement = settle_visit_reward(db, visit)
    else:
        settlement = Settlement(reward=0, toll_paid=0, balance=wallet_balance(db, group_id))

    relative = storage.save_photo(media_root, group_id, processed.jpeg_bytes)
    photo = Photo(
        group_id=group_id,
        visit=visit,
        uploader_id=user.id,
        file_path=relative,
        original_sha256=processed.original_sha256,
        taken_at=processed.taken_at,
        location_source=source,
        reward_eligible=eligible,
        ineligible_reason=reason,
    )
    try:
        db.add(photo)
        db.commit()
    except Exception as error:
        duplicate_found = False
        try:
            db.rollback()
            # 이전 연결의 COMMIT이 아직 끝나지 않았다면 같은 잠금의 해제를 기다린다.
            lock_game_write(db)
            # 커밋 응답만 유실됐을 수 있다. 새 조회로 미참조가 확인된 파일만 삭제한다.
            persisted = db.scalar(select(Photo.id).where(Photo.file_path == relative))
            if persisted is None:
                storage.remove_file(media_root, relative)
            if isinstance(error, IntegrityError):
                duplicate_found = db.scalar(duplicate) is not None
        except Exception:
            # DB 상태를 확인할 수 없으면 정상 파일을 지우지 않는다. 원래 오류를 보존한다.
            logger.exception("사진 저장 실패 후 파일 참조 확인·정리를 완료하지 못했습니다: %s", relative)
        if duplicate_found:
            raise _duplicate() from None
        raise

    return PhotoUploadResponse(
        photo=PhotoOut(
            id=photo.id,
            taken_at=processed.taken_at.astimezone(KST) if processed.taken_at else None,
            location_source=source,
            reward_eligible=eligible,
            ineligible_reason=reason,
        ),
        visit=UploadVisitOut(
            id=visit.id,
            region_code=region.region_code,
            region_name=region.name,
            visit_date=visit.visit_date,
            reward_eligible=visit.reward_eligible,
            is_new_visit=is_new_visit,
        ),
        settlement=SettlementOut(
            reward=settlement.reward,
            toll_paid=settlement.toll_paid,
            balance=settlement.balance,
        ),
    )


@router.get("")
def list_photos(groupId: int, user: CurrentUser, db: DbSession, cursor: int | None = None, limit: int = 20):
    ensure_group_member(db, groupId, user.id)
    if not 1 <= limit <= 50 or (cursor is not None and cursor <= 0):
        raise AppError(400, "VALIDATION_ERROR", "페이지 범위를 확인해 주세요.")
    query = select(Photo).where(Photo.group_id == groupId)
    if cursor:
        query = query.where(Photo.id < cursor)
    rows = list(db.scalars(query.order_by(Photo.id.desc()).limit(limit + 1)))
    return {"photos": [{"id": p.id, "takenAt": p.taken_at, "visitDate": p.visit.visit_date,
                        "regionCode": p.visit.region.region_code, "regionName": p.visit.region.name,
                        "fileUrl": f"/api/photos/{p.id}/file"} for p in rows[:limit]],
            "nextCursor": rows[limit-1].id if len(rows) > limit else None}


@router.get("/{photo_id}/file", response_class=FileResponse)
def download_photo(
    photo_id: int, user: CurrentUser, db: DbSession, media_root: MediaRoot
) -> FileResponse:
    photo = db.get(Photo, photo_id)
    if photo is None:
        raise AppError(404, "NOT_FOUND", "사진을 찾을 수 없어요.")
    ensure_group_member(db, photo.group_id, user.id)
    try:
        path = storage.resolve(media_root, photo.file_path)
    except ValueError:
        raise AppError(404, "NOT_FOUND", "사진을 찾을 수 없어요.") from None
    if not path.is_file():
        raise AppError(404, "NOT_FOUND", "사진을 찾을 수 없어요.")
    return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": "private, no-store"})
