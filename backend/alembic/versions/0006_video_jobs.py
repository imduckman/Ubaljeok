"""비동기 영상 작업 및 삭제와 독립된 누적 비용 예약."""
from alembic import op
import sqlalchemy as sa
revision = "0006_video_jobs"
down_revision = "0005_properties"
branch_labels = None
depends_on = None

def upgrade():
    op.create_table("video_jobs",
        sa.Column("id", sa.BigInteger(), primary_key=True),
        sa.Column("group_id", sa.BigInteger(), sa.ForeignKey("groups.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.BigInteger(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("request_key", sa.String(36), nullable=False),
        sa.Column("request_hash", sa.String(64), nullable=False),
        sa.Column("photo_ids", sa.JSON(), nullable=False),
        sa.Column("representative_photo_id", sa.BigInteger(), nullable=False),
        sa.Column("style", sa.String(20), nullable=False),
        sa.Column("prompt", sa.String(200), nullable=False),
        sa.Column("caption", sa.String(80), nullable=False),
        sa.Column("music", sa.String(10), nullable=False),
        sa.Column("mode", sa.String(10), nullable=False),
        sa.Column("provider", sa.String(20), nullable=False),
        sa.Column("model", sa.String(100), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("provider_request_key", sa.String(36), nullable=False),
        sa.Column("provider_job_id", sa.String(100)),
        sa.Column("submission_started_at", sa.DateTime(timezone=True)),
        sa.Column("result_path", sa.String(255)),
        sa.Column("error_code", sa.String(40)),
        sa.Column("recovery_count", sa.Integer(), nullable=False),
        sa.Column("cost_ceiling_krw", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("group_id", "user_id", "request_key", name="uq_video_jobs_group_id"),
        sa.CheckConstraint("status IN ('queued','generating','editing','completed','failed')", name="ck_video_jobs_video_status"),
        sa.CheckConstraint("mode IN ('mock','real')", name="ck_video_jobs_video_mode"))
    op.create_index("ix_video_jobs_group_id", "video_jobs", ["group_id"])
    op.create_index("ix_video_jobs_status", "video_jobs", ["status"])
    op.create_table("video_budget", sa.Column("id", sa.Integer(), primary_key=True, autoincrement=False),
                    sa.Column("committed_krw", sa.Integer(), nullable=False))
    op.execute("INSERT INTO video_budget (id, committed_krw) VALUES (1, 0)")

def downgrade():
    op.drop_table("video_budget")
    op.drop_table("video_jobs")
