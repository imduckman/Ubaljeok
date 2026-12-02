"""단일 게임판의 쓰기 트랜잭션을 직렬화한다.

그룹/소유권/지갑 행이나 외래 키 잠금을 잡기 전에 호출한다. 서로의 랜드마크 방문과
소유 그룹 삭제가 교차해도 잠금 순환이 생기지 않도록 모든 게임 쓰기가 같은 키를 쓴다.
현재 MVP는 그룹 간 쓰기도 순차 처리한다. 조회는 이 잠금을 사용하지 않는다.
PostgreSQL은 COMMIT/ROLLBACK 시 자동 해제하므로 프로세스 간에도 동작한다.
https://www.postgresql.org/docs/16/explicit-locking.html#ADVISORY-LOCKS
"""

from sqlalchemy import text
from sqlalchemy.orm import Session

GAME_WRITE_LOCK_KEY = 0x5542414C  # UBAL; 이 DB의 게임판에 예약한 advisory lock 키


def lock_game_write(db: Session) -> None:
    # SQLite 단위 테스트는 행 잠금/동시성을 검증하지 않는다. 실제 DB 검증을 별도로 한다.
    if db.get_bind().dialect.name == "postgresql":
        db.execute(
            text("SELECT pg_advisory_xact_lock(:key)"), {"key": GAME_WRITE_LOCK_KEY}
        )
