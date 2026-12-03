"""영상 작업과 비용 한도. 원본 위치/외부 URL/비밀키는 저장하지 않는다."""
from datetime import datetime
from uuid import uuid4
from sqlalchemy import JSON, BigInteger, Boolean, CheckConstraint, DateTime, ForeignKey, Integer, String, UniqueConstraint, false, func
from sqlalchemy.orm import Mapped, mapped_column
from app.core.db import Base
from app.models.types import BigIntPK

ACTIVE_VIDEO_STATES = ("queued", "generating", "editing")

class VideoJob(Base):
    __tablename__ = "video_jobs"
    __table_args__ = (
        UniqueConstraint("group_id", "user_id", "request_key"),
        CheckConstraint("status IN ('queued','generating','editing','completed','failed')", name="video_status"),
        CheckConstraint("mode IN ('mock','real')", name="video_mode"),
    )
    id: Mapped[int] = mapped_column(BigIntPK, primary_key=True)
    group_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("groups.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("users.id"))
    request_key: Mapped[str] = mapped_column(String(36))
    request_hash: Mapped[str] = mapped_column(String(64))
    photo_ids: Mapped[list[int]] = mapped_column(JSON)
    all_photo_references: Mapped[bool] = mapped_column(Boolean, server_default=false())
    representative_photo_id: Mapped[int] = mapped_column(BigInteger)
    style: Mapped[str] = mapped_column(String(20))
    prompt: Mapped[str] = mapped_column(String(200), default="")
    caption: Mapped[str] = mapped_column(String(80), default="")
    music: Mapped[str] = mapped_column(String(10), default="off")
    mode: Mapped[str] = mapped_column(String(10))
    provider: Mapped[str] = mapped_column(String(20), default="mock")
    model: Mapped[str] = mapped_column(String(100), default="mock")
    status: Mapped[str] = mapped_column(String(20), default="queued", index=True)
    provider_request_key: Mapped[str] = mapped_column(String(36), default=lambda: str(uuid4()))
    provider_job_id: Mapped[str | None] = mapped_column(String(100))
    submission_started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    result_path: Mapped[str | None] = mapped_column(String(255))
    error_code: Mapped[str | None] = mapped_column(String(40))
    recovery_count: Mapped[int] = mapped_column(Integer, default=0)
    cost_ceiling_krw: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

class VideoBudget(Base):
    """보수적으로 예약한 누적 금액은 그룹/작업을 삭제해도 줄어들지 않는다."""
    __tablename__ = "video_budget"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    committed_krw: Mapped[int] = mapped_column(Integer, default=0)
