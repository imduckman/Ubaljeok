"""시연용 초기화: 사용자·그룹·사진·방문·지갑·소유권을 모두 지우고 시연 데이터를 넣는다.

행정동 경계(regions)와 마이그레이션 기록은 남긴다. 되돌릴 수 없으니 개발·시연 DB에서만 쓴다.

실행 (마이그레이션·경계 적재 다음, API·worker 중지 상태에서):
    docker compose run --rm --no-deps api python -m app.scripts.demo_reset --yes

만드는 데이터 (비밀번호는 모두 demo1234)
- 우발적: demo1(그룹장), demo2, demo3
    인계동 4일(랜드마크), 행궁동 2일(건물), 매탄1동 1일, 파장동 1일
- 과동기: demo4(그룹장), demo5
    영통1동 2일(건물), 율천동 1일, 인계동 1일(우발적 랜드마크라 통행료 30)
"""

import argparse
import shutil
import sys
import uuid
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.db import get_sessionmaker
from app.core.security import hash_password, new_invite_code
from app.models import CoinTransaction, Group, GroupMember, Property, Region, User, Visit
from app.services.game_lock import lock_game_write
from app.services.photo_processing import KST
from app.services.wallet import lock_wallet, settle_visit_reward

DEMO_PASSWORD = "demo1234"

USERS = [
    ("demo1", "승민"),
    ("demo2", "희재"),
    ("demo3", "승아"),
    ("demo4", "강민"),
    ("demo5", "윤하"),
]

# (그룹 이름, 그룹장, 멤버들)
GROUPS = [
    ("우발적", "demo1", ["demo2", "demo3"]),
    ("과동기", "demo4", ["demo5"]),
]

# (그룹, 동네 이름, 며칠 전) — 순서대로 정산한다
VISITS_BEFORE_PURCHASE = [
    ("우발적", "인계동", 12),
    ("우발적", "인계동", 9),
    ("우발적", "인계동", 5),
    ("우발적", "인계동", 2),
    ("우발적", "행궁동", 10),
    ("우발적", "행궁동", 3),
    ("우발적", "매탄1동", 7),
    ("우발적", "파장동", 4),
    ("과동기", "영통1동", 8),
    ("과동기", "영통1동", 1),
    ("과동기", "율천동", 6),
]

# (그룹, 동네 이름, 레벨)
PROPERTIES = [
    ("우발적", "인계동", "landmark"),
    ("우발적", "행궁동", "building"),
    ("과동기", "영통1동", "building"),
]

# 소유권이 생긴 뒤의 방문 (통행료 확인용)
VISITS_AFTER_PURCHASE = [("과동기", "인계동", 1)]

PRICES = {"purchase": 100, "upgrade": 80}

_TABLES = (
    "request_keys",
    "coin_transactions",
    "properties",
    "wallets",
    "photos",
    "visits",
    "group_members",
    "group_deletions",
    "sessions",
    "groups",
    "users",
)


def wipe(db: Session) -> None:
    """호출자의 트랜잭션 안에서만 지운다. 시드 생성 실패 시 함께 롤백된다."""
    db.execute(text(f"TRUNCATE {', '.join(_TABLES)} RESTART IDENTITY CASCADE"))


def _region(db: Session, name: str) -> Region:
    region = db.scalar(select(Region).where(Region.name == name))
    if region is None:
        raise SystemExit(
            f"동네 '{name}'이(가) 없어요. 먼저 python -m app.scripts.load_regions 를 실행하세요."
        )
    return region


def _visit(db: Session, group_id: int, region: Region, days_ago: int) -> Visit:
    visit_date: date = datetime.now(KST).date() - timedelta(days=days_ago)
    visit = Visit(
        group_id=group_id,
        region_id=region.id,
        visit_date=visit_date,
        reward_eligible=True,
        eligible_at=datetime.now(UTC) - timedelta(days=days_ago),
    )
    db.add(visit)
    db.flush()
    settle_visit_reward(db, visit)
    return visit


def _spend(db: Session, group_id: int, region_id: int, tx_type: str) -> None:
    wallet = lock_wallet(db, group_id)
    amount = PRICES[tx_type]
    if wallet.balance < amount:
        raise SystemExit(f"시연 데이터 코인이 모자라요: {tx_type}")
    wallet.balance -= amount
    db.add(
        CoinTransaction(
            group_id=group_id,
            tx_type=tx_type,
            amount=-amount,
            region_id=region_id,
            idempotency_key=f"{tx_type}:{uuid.uuid4()}",
        )
    )


def seed(db: Session) -> dict[str, int]:
    users = {}
    for login_id, nickname in USERS:
        user = User(
            login_id=login_id, password_hash=hash_password(DEMO_PASSWORD), nickname=nickname
        )
        db.add(user)
        users[login_id] = user
    db.flush()

    groups = {}
    for name, owner, members in GROUPS:
        group = Group(name=name, invite_code=new_invite_code(), owner_id=users[owner].id)
        group.members.append(GroupMember(user_id=users[owner].id, role="owner"))
        for member in members:
            group.members.append(GroupMember(user_id=users[member].id, role="member"))
        db.add(group)
        db.flush()
        lock_wallet(db, group.id)
        groups[name] = group.id

    for group_name, region_name, days_ago in VISITS_BEFORE_PURCHASE:
        _visit(db, groups[group_name], _region(db, region_name), days_ago)

    for group_name, region_name, level in PROPERTIES:
        group_id = groups[group_name]
        region = _region(db, region_name)
        _spend(db, group_id, region.id, "purchase")
        prop = Property(region_id=region.id, owner_group_id=group_id, level="building")
        db.add(prop)
        if level == "landmark":
            _spend(db, group_id, region.id, "upgrade")
            prop.level = "landmark"
            prop.upgraded_at = datetime.now(UTC)
        db.flush()

    for group_name, region_name, days_ago in VISITS_AFTER_PURCHASE:
        _visit(db, groups[group_name], _region(db, region_name), days_ago)

    return groups


def reset_demo(db: Session, media_root: Path) -> dict[str, int]:
    """사전 검사 → 사진 보관 → DB 교체 → 성공 후 파일 정리. 실패하면 DB·사진을 복원한다."""
    root = media_root.resolve()
    photos = root / "photos"
    backup: Path | None = None
    try:
        with db.begin():
            # 초기화 명령끼리도 직렬화한다. API·worker는 실행 전에 중지해야 한다.
            lock_game_write(db)
            names = {
                name
                for _, name, _ in VISITS_BEFORE_PURCHASE + PROPERTIES + VISITS_AFTER_PURCHASE
            }
            for name in sorted(names):
                _region(db, name)
            if photos.is_symlink():
                raise SystemExit("사진 폴더가 심볼릭 링크예요. 실제 저장 위치를 확인하세요.")
            if photos.exists():
                target = root / f".demo-reset-{uuid.uuid4().hex}"
                photos.rename(target)
                backup = target
            wipe(db)
            groups = seed(db)
    except BaseException:
        # seed의 SystemExit와 커밋 실패도 복원 대상이다.
        if backup is not None:
            try:
                backup.rename(photos)
            except OSError as error:
                raise RuntimeError(f"사진 폴더 복원에 실패했어요. 보관 위치: {backup}") from error
        raise

    if backup is not None:
        try:
            shutil.rmtree(backup)
        except OSError:
            # DB는 이미 정상 교체됐다. 파일은 남겨 수동 정리가 가능하게 한다.
            print(f"DB 초기화는 완료됐지만 이전 사진 정리가 필요해요: {backup}", file=sys.stderr)
    return groups


def main() -> None:
    parser = argparse.ArgumentParser(description="시연용 DB 초기화")
    parser.add_argument("--yes", action="store_true", help="모든 사용자 데이터를 지우는 데 동의")
    args = parser.parse_args()
    if not args.yes:
        raise SystemExit(
            "모든 사용자·그룹·사진·방문·지갑 데이터가 지워져요. 계속하려면 --yes를 붙이세요."
        )

    with get_sessionmaker()() as db:
        groups = reset_demo(db, Path(settings.media_root))
        for name, group_id in groups.items():
            balance = db.scalar(
                text("SELECT balance FROM wallets WHERE group_id = :g"), {"g": group_id}
            )
            code = db.scalar(select(Group.invite_code).where(Group.id == group_id))
            print(f"{name}: 그룹 ID {group_id}, 초대 코드 {code}, 지갑 {balance}코인")
    print(f"시연 계정: {', '.join(u for u, _ in USERS)} (비밀번호 {DEMO_PASSWORD})")


if __name__ == "__main__":
    main()
