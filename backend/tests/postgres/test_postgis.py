"""실제 PostGIS·동시 요청 검증 (docs/MVP-IMPLEMENTATION.md AT-03).

동시 요청은 스레드 여러 개가 같은 순간에 API를 부르게 해서, DB 잠금과 UNIQUE 제약이
실제 PostgreSQL에서 중복 지급·중복 소유를 막는지 본다.
"""

import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
from collections.abc import Callable
from datetime import timedelta

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.core.db import get_sessionmaker
from app.models import CoinTransaction, Photo, Property, Region, Visit, Wallet
from app.scripts.demo_reset import seed
from app.services.regions import postgis_region_lookup
from tests.postgres.conftest import (
    ENABLED,
    GPS_BUSAN,
    GPS_HAENGGUNG,
    GPS_INGYE,
    HAENGGUNG,
    INGYE,
)
from tests.test_photos import make_jpeg, recent, upload
import app.api.photos as photos_api
import app.api.groups as groups_api

if not ENABLED:
    pytest.skip("POSTGRES_TESTS=1 과 DATABASE_URL이 있을 때만 실행", allow_module_level=True)

ClientFactory = Callable[..., TestClient]
_colors = iter((i % 256, (i * 7) % 256, (i * 13) % 256) for i in range(1, 5000))


def _photo(gps: tuple[float, float] | None, days_ago: int = 0) -> bytes:
    return make_jpeg(gps, recent() - timedelta(days=days_ago), color=next(_colors))


def _group(client: TestClient, name: str) -> int:
    return client.post("/groups", json={"name": name}).json()["group"]["id"]


def test_image_processing_does_not_block_other_groups_purchase(user_client: ClientFactory, monkeypatch) -> None:
    slow_user, buyer = user_client("slowupload"), user_client("buyer")
    slow_group, buyer_group = _group(slow_user, "업로드"), _group(buyer, "구매")
    assert upload(buyer, buyer_group, _photo(GPS_INGYE)).status_code == 201
    payload = _photo(GPS_HAENGGUNG)
    processing, release = threading.Event(), threading.Event()
    process_upload = photos_api.process_upload

    def paused(raw):
        if raw == payload:
            processing.set()
            assert release.wait(30)
        return process_upload(raw)

    monkeypatch.setattr(photos_api, "process_upload", paused)
    with ThreadPoolExecutor(max_workers=2) as pool:
        pending = pool.submit(upload, slow_user, slow_group, payload)
        try:
            assert processing.wait(10)
            purchase = pool.submit(buyer.post, "/game/buildings/purchase", json={"groupId": buyer_group, "regionCode": INGYE})
            assert purchase.result(timeout=10).status_code == 201
        finally:
            release.set()
        assert pending.result(timeout=10).status_code == 201
    _assert_ledger_consistent()


def test_upload_rechecks_membership_after_processing(user_client: ClientFactory, monkeypatch) -> None:
    owner = user_client("leavingowner")
    group_id = _group(owner, "탈퇴 검증")
    payload = _photo(GPS_INGYE)
    processing, release = threading.Event(), threading.Event()
    process_upload = photos_api.process_upload

    def paused(raw):
        processing.set()
        assert release.wait(30)
        return process_upload(raw)

    monkeypatch.setattr(photos_api, "process_upload", paused)
    with ThreadPoolExecutor(max_workers=2) as pool:
        pending = pool.submit(upload, owner, group_id, payload)
        try:
            assert processing.wait(10)
            leave = pool.submit(owner.delete, f"/groups/{group_id}/members/me")
            assert leave.result(timeout=10).status_code == 204
        finally:
            release.set()
        response = pending.result(timeout=10)
        assert response.status_code == 404, response.text
    with get_sessionmaker()() as db:
        assert db.scalar(select(func.count()).select_from(Visit)) == 0


@pytest.mark.parametrize("committed", [False, True])
def test_postgres_photo_commit_failure_keeps_db_and_files_consistent(user_client: ClientFactory, monkeypatch, tmp_path, committed) -> None:
    owner = user_client("commitfailure")
    group_id = _group(owner, "커밋 검증")
    real_commit = Session.commit

    def failed_commit(db):
        if any(isinstance(obj, Photo) for obj in db.new):
            if committed:
                real_commit(db)
            raise OperationalError("COMMIT", {}, RuntimeError("injected commit failure"))
        real_commit(db)

    monkeypatch.setattr(Session, "commit", failed_commit)
    with pytest.raises(OperationalError):
        upload(owner, group_id, _photo(GPS_INGYE))
    assert len(list(tmp_path.rglob("*.jpg"))) == int(committed)
    assert owner.get(f"/groups/{group_id}/wallet").json()["balance"] == (100 if committed else 0)
    with get_sessionmaker()() as db:
        assert db.scalar(select(func.count()).select_from(Photo)) == int(committed)
    _assert_ledger_consistent()


def _run_together(*calls: Callable[[], httpx.Response]) -> list[httpx.Response]:
    """여러 요청을 같은 순간에 출발시킨다."""
    barrier = threading.Barrier(len(calls))
    results: list[httpx.Response | None] = [None] * len(calls)

    def worker(i: int, call: Callable[[], httpx.Response]) -> None:
        barrier.wait()
        results[i] = call()

    threads = [threading.Thread(target=worker, args=(i, c)) for i, c in enumerate(calls)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=60)
    assert all(r is not None for r in results)
    return results  # type: ignore[return-value]


def _assert_ledger_consistent() -> None:
    """모든 지갑: 잔액 = 원장 합계, 음수 없음. 통행료는 낸 쪽과 받은 쪽이 같은 금액."""
    with get_sessionmaker()() as db:
        for wallet in db.scalars(select(Wallet)):
            total = db.scalar(
                select(func.coalesce(func.sum(CoinTransaction.amount), 0)).where(
                    CoinTransaction.group_id == wallet.group_id
                )
            )
            assert wallet.balance == total, f"group {wallet.group_id}"
            assert wallet.balance >= 0
        rows = db.execute(
            text(
                "SELECT transfer_id, SUM(amount), COUNT(*) FROM coin_transactions "
                "WHERE transfer_id IS NOT NULL GROUP BY transfer_id"
            )
        ).all()
        for transfer_id, total, count in rows:
            assert (total, count) == (0, 2), transfer_id


def test_migrations_and_regions_are_loaded() -> None:
    with get_sessionmaker()() as db:
        assert db.scalar(text("SELECT version_num FROM alembic_version")) is not None
        assert db.scalar(select(func.count()).select_from(Region)) == 44


def test_concurrent_invite_code_collision_is_retried(user_client: ClientFactory, monkeypatch) -> None:
    first, second = user_client("inviteone"), user_client("invitetwo")
    barrier = threading.Barrier(2)
    local = threading.local()
    original = groups_api._unused_invite_code

    def same_candidate(db):
        if not getattr(local, "called", False):
            local.called = True
            barrier.wait(timeout=10)
            return "SAME22"
        return original(db)

    monkeypatch.setattr(groups_api, "_unused_invite_code", same_candidate)
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda c: c.post("/groups", json={"name": "동시 생성"}), [first, second]))
    assert [r.status_code for r in responses] == [201, 201]
    assert len({r.json()["group"]["inviteCode"] for r in responses}) == 2


def test_concurrent_join_never_exceeds_six_members(user_client: ClientFactory) -> None:
    owner = user_client("slotowner")
    group = owner.post("/groups", json={"name": "마지막 자리"}).json()["group"]
    clients = [user_client(f"slotuser{i}") for i in range(6)]
    for client in clients[:4]:
        assert client.post("/groups/join", json={"inviteCode": group["inviteCode"]}).status_code == 200
    barrier = threading.Barrier(2)

    def join(client):
        barrier.wait(timeout=10)
        return client.post("/groups/join", json={"inviteCode": group["inviteCode"]})

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(join, clients[4:]))
    assert sorted(r.status_code for r in responses) == [200, 409]
    assert next(r for r in responses if r.status_code == 409).json()["error"]["code"] == "GROUP_FULL"
    assert owner.get(f'/groups/{group["id"]}').json()["group"]["memberCount"] == 6


def test_postgis_lookup_finds_real_dongs() -> None:
    with get_sessionmaker()() as db:
        def code(lat: float, lon: float) -> list[str]:
            ids = postgis_region_lookup(db, lat, lon)
            return [db.get(Region, i).region_code for i in ids]  # type: ignore[union-attr]

        assert code(*GPS_INGYE) == [INGYE]
        assert code(*GPS_HAENGGUNG) == [HAENGGUNG]
        assert code(*GPS_BUSAN) == []


def test_upload_uses_real_dong(user_client: ClientFactory) -> None:
    client = user_client("seungmin")
    group_id = _group(client, "우발적")

    body = upload(client, group_id, _photo(GPS_INGYE)).json()
    assert body["visit"]["regionCode"] == INGYE
    assert body["settlement"]["reward"] == 100


def test_concurrent_uploads_pay_one_reward(user_client: ClientFactory) -> None:
    clients = [user_client(f"member{i}") for i in range(4)]
    owner = clients[0]
    group_id = _group(owner, "우발적")
    code = owner.get(f"/groups/{group_id}").json()["group"]["inviteCode"]
    for c in clients[1:]:
        assert c.post("/groups/join", json={"inviteCode": code}).status_code == 200

    photos = [_photo(GPS_INGYE) for _ in clients]  # 같은 날·같은 동네, 서로 다른 사진
    results = _run_together(
        *[(lambda c=c, p=p: upload(c, group_id, p)) for c, p in zip(clients, photos)]
    )
    assert [r.status_code for r in results] == [201] * 4
    assert sorted(r.json()["settlement"]["reward"] for r in results) == [0, 0, 0, 100]

    with get_sessionmaker()() as db:
        assert db.scalar(select(func.count()).select_from(Visit)) == 1
    assert owner.get(f"/groups/{group_id}/wallet").json()["balance"] == 100
    _assert_ledger_consistent()


def test_same_photo_uploaded_twice_at_once(user_client: ClientFactory) -> None:
    a, b = user_client("seungmin"), user_client("heejae")
    group_id = _group(a, "우발적")
    code = a.get(f"/groups/{group_id}").json()["group"]["inviteCode"]
    b.post("/groups/join", json={"inviteCode": code})

    data = _photo(GPS_INGYE)
    results = _run_together(lambda: upload(a, group_id, data), lambda: upload(b, group_id, data))
    assert sorted(r.status_code for r in results) == [201, 409]
    _assert_ledger_consistent()


def test_concurrent_purchase_has_one_owner(user_client: ClientFactory) -> None:
    a, b = user_client("seungmin"), user_client("heejae")
    group_a, group_b = _group(a, "우발적"), _group(b, "과동기")
    upload(a, group_a, _photo(GPS_INGYE))
    upload(b, group_b, _photo(GPS_INGYE))

    def buy(client: TestClient, group_id: int) -> httpx.Response:
        return client.post(
            "/game/buildings/purchase", json={"groupId": group_id, "regionCode": INGYE}
        )

    results = _run_together(lambda: buy(a, group_a), lambda: buy(b, group_b))
    assert sorted(r.status_code for r in results) == [201, 409]
    loser = next(r for r in results if r.status_code == 409)
    assert loser.json()["error"]["code"] == "REGION_ALREADY_OWNED"

    with get_sessionmaker()() as db:
        assert db.scalar(select(func.count()).select_from(Property)) == 1
    balances = sorted(
        c.get(f"/groups/{g}/wallet").json()["balance"] for c, g in ((a, group_a), (b, group_b))
    )
    assert balances == [0, 100]  # 진 쪽은 코인이 빠지지 않음
    _assert_ledger_consistent()


def test_same_idempotency_key_at_once_charges_once(user_client: ClientFactory) -> None:
    a = user_client("seungmin")
    group_id = _group(a, "우발적")
    upload(a, group_id, _photo(GPS_INGYE))
    upload(a, group_id, _photo(GPS_HAENGGUNG))
    key = str(uuid.uuid4())

    def buy() -> httpx.Response:
        return a.post(
            "/game/buildings/purchase",
            json={"groupId": group_id, "regionCode": INGYE},
            headers={"Idempotency-Key": key},
        )

    results = _run_together(buy, buy, buy)
    assert [r.status_code for r in results] == [201, 201, 201]
    assert len({r.json()["transactionId"] for r in results}) == 1
    assert a.get(f"/groups/{group_id}/wallet").json()["balance"] == 100
    _assert_ledger_consistent()


def test_concurrent_tolls_stay_balanced(user_client: ClientFactory) -> None:
    a, b = user_client("seungmin"), user_client("heejae")
    group_a, group_b = _group(a, "우발적"), _group(b, "과동기")
    upload(a, group_a, _photo(GPS_INGYE))
    upload(a, group_a, _photo(GPS_HAENGGUNG))
    a.post("/game/buildings/purchase", json={"groupId": group_a, "regionCode": INGYE})
    res = a.post("/game/buildings/upgrade", json={"groupId": group_a, "regionCode": INGYE})
    assert res.status_code == 200, res.text

    # B가 서로 다른 날의 인계동 사진 3장을 동시에 올림 → 방문 3개, 통행료 3번
    photos = [_photo(GPS_INGYE, days_ago=d) for d in (1, 2, 3)]
    results = _run_together(*[(lambda p=p: upload(b, group_b, p)) for p in photos])
    assert [r.status_code for r in results] == [201] * 3
    tolls = sum(r.json()["settlement"]["tollPaid"] for r in results)
    assert tolls == 90

    assert a.get(f"/groups/{group_a}/wallet").json()["balance"] == 20 + 90
    _assert_ledger_consistent()


def test_demo_reset_seeds_expected_state() -> None:
    with get_sessionmaker().begin() as db:
        groups = seed(db)
    # seed는 호출자가 커밋한다. 새 연결에서도 보이는 실제 저장 결과를 검증한다.
    with get_sessionmaker()() as db:
        balances = {
            name: db.scalar(select(Wallet.balance).where(Wallet.group_id == gid))
            for name, gid in groups.items()
        }
        owners = db.execute(
            select(Region.name, Property.level).join(Property, Property.region_id == Region.id)
        ).all()
    assert balances == {"우발적": 190, "과동기": 180}
    assert sorted(owners) == [("영통1동", "building"), ("인계동", "landmark"), ("행궁동", "building")]
    _assert_ledger_consistent()
