"""python -m app.scripts.recover_video_jobs: 외부 생성 재제출 없이 큐 복구."""
from sqlalchemy import select
from app.core.db import get_sessionmaker
from app.models.video import ACTIVE_VIDEO_STATES, VideoJob
from app.services.video_queue import enqueue_video

def main():
    with get_sessionmaker()() as db:
        ids = list(db.scalars(select(VideoJob.id).where(VideoJob.status.in_(ACTIVE_VIDEO_STATES))))
    for job_id in ids:
        enqueue_video(job_id)
        print(f"queued diary-{job_id}")

if __name__ == "__main__":
    main()
