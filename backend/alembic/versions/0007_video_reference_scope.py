"""Record consent to send all selected photos for a new AI video."""
import sqlalchemy as sa
from alembic import op

revision = "0007_video_reference_scope"
down_revision = "0006_video_jobs"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "video_jobs",
        sa.Column("all_photo_references", sa.Boolean(), server_default=sa.false(), nullable=False),
    )


def downgrade():
    op.drop_column("video_jobs", "all_photo_references")
