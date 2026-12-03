"""요청 커밋 후 큐 등록. 장애 시 DB의 동일 작업을 다시 등록한다."""
from collections.abc import Callable
from redis import Redis
from rq import Queue
from rq.job import Job
from rq.exceptions import NoSuchJobError
from app.services.video_config import get_video_settings


def enqueue_video(job_id: int) -> None:
    connection = Redis.from_url(get_video_settings().redis_url, socket_connect_timeout=3, socket_timeout=3)
    rq_id = f"diary-{job_id}"
    try:
        existing = Job.fetch(rq_id, connection=connection)
        status = existing.get_status(refresh=True)
        if status in ("queued", "started", "deferred", "scheduled"):
            return
        existing.delete()
    except NoSuchJobError:
        pass
    Queue("default", connection=connection).enqueue(
        "app.services.video_tasks.run_video_job", job_id, job_id=rq_id,
        job_timeout=1500, result_ttl=86400, failure_ttl=604800,
    )


def get_video_enqueue() -> Callable[[int], None]:
    return enqueue_video
