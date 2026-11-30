"""그룹 공동 지갑 조회: 잔액과 거래 내역(최신순 커서 페이지)."""

from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Query
from sqlalchemy import func, select, true
from sqlalchemy.orm import aliased

from app.api.deps import DbSession, GroupMembership
from app.core.errors import AppError
from app.models import CoinTransaction, Region, Wallet
from app.schemas.wallet import WalletResponse, WalletTransactionOut
from app.services.photo_processing import KST

router = APIRouter(prefix="/groups", tags=["wallet"])

DEFAULT_LIMIT = 20
MAX_LIMIT = 50


def _kst(value: datetime) -> datetime:
    if value.tzinfo is None:  # SQLite는 시간대를 버리므로 UTC로 간주
        value = value.replace(tzinfo=UTC)
    return value.astimezone(KST)


@router.get("/{group_id}/wallet", response_model=WalletResponse)
def get_wallet(
    group_id: int,
    _membership: GroupMembership,
    db: DbSession,
    cursor: Annotated[str | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=MAX_LIMIT)] = DEFAULT_LIMIT,
) -> WalletResponse:
    query = (
        select(CoinTransaction, Region.region_code)
        .outerjoin(Region, Region.id == CoinTransaction.region_id)
        .where(CoinTransaction.group_id == group_id)
        .order_by(CoinTransaction.id.desc())
        .limit(limit + 1)
    )
    if cursor is not None:
        # 응답에서 발급한 양의 BIGINT ID만 받는다. isdigit()은 '²'도 허용한다.
        if (
            not cursor.isascii()
            or not cursor.isdecimal()
            or len(cursor) > 19
            or not 0 < int(cursor) <= 2**63 - 1
        ):
            raise AppError(400, "VALIDATION_ERROR", "입력한 내용을 다시 확인하세요.")
        query = query.where(CoinTransaction.id < int(cursor))

    # 하나의 SQL로 잔액과 원장을 읽어 동시 정산 중에도 같은 스냅샷을 사용한다.
    # 잔액 한 행을 기준으로 OUTER JOIN하여 거래가 없어도 잔액을 반환한다.
    ledger = query.subquery()
    transaction = aliased(CoinTransaction, ledger)
    wallet = select(
        func.coalesce(
            select(Wallet.balance).where(Wallet.group_id == group_id).scalar_subquery(), 0
        ).label("balance")
    ).subquery()
    snapshot = db.execute(
        select(wallet.c.balance, transaction, ledger.c.region_code)
        .select_from(wallet)
        .outerjoin(ledger, true())
        .order_by(transaction.id.desc())
    ).all()
    balance = snapshot[0][0]
    rows = [(tx, code) for _, tx, code in snapshot if tx is not None]
    page = rows[:limit]
    return WalletResponse(
        balance=balance,
        transactions=[
            WalletTransactionOut(
                id=tx.id,
                type=tx.tx_type,
                amount=tx.amount,
                region_code=code,
                created_at=_kst(tx.created_at),
            )
            for tx, code in page
        ],
        next_cursor=str(page[-1][0].id) if len(rows) > limit else None,
    )
