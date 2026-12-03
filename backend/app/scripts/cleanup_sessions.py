"""만료 세션을 작은 트랜잭션으로 정리한다. python -m app.scripts.cleanup_sessions"""
import argparse
from datetime import UTC, datetime

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.db import get_sessionmaker
from app.models import UserSession


def cleanup_expired_sessions(db: Session, *, batch_size: int = 1000, cutoff: datetime | None = None) -> int:
    if not 1 <= batch_size <= 10000:
        raise ValueError("batch_size must be between 1 and 10000")
    cutoff = cutoff or datetime.now(UTC)
    total = 0
    while True:
        ids = list(db.scalars(select(UserSession.id).where(UserSession.expires_at <= cutoff)
                              .order_by(UserSession.id).limit(batch_size)))
        if not ids:
            return total
        result = db.execute(delete(UserSession).where(UserSession.id.in_(ids), UserSession.expires_at <= cutoff))
        db.commit()
        total += result.rowcount


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--batch-size", type=int, default=1000)
    args = parser.parse_args()
    with get_sessionmaker()() as session:
        print(f"expired sessions removed: {cleanup_expired_sessions(session, batch_size=args.batch_size)}")
