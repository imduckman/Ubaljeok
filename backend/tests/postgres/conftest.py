"""실제 PostgreSQL + PostGIS로 돌리는 테스트 (test-api 워크플로).

POSTGRES_TESTS=1 과 DATABASE_URL이 있을 때만 실행하고, 평소 pytest에서는 건너뛴다.
DB에는 마이그레이션과 행정동 경계 적재가 먼저 되어 있어야 한다.
각 테스트 전에 사용자 데이터를 비운다(경계 데이터는 유지).
"""

import os
from collections.abc import Callable, Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.core.db import get_sessionmaker
from app.main import app
from app.scripts.demo_reset import wipe
from app.services.storage import get_media_root

ENABLED = os.getenv("POSTGRES_TESTS") == "1" and bool(os.getenv("DATABASE_URL"))

PASSWORD = "password1234"

# 실제 수원 좌표 (위도, 경도)
GPS_INGYE = (37.2636, 127.0286)  # 수원시청 → 인계동
GPS_HAENGGUNG = (37.2819, 127.0137)  # 화성행궁 → 행궁동
GPS_BUSAN = (35.1796, 129.0756)
INGYE = "4111573000"
HAENGGUNG = "4111574000"


@pytest.fixture(autouse=True)
def clean_db(tmp_path: Path) -> Iterator[None]:
    # 다른 연결의 API 요청이 비워진 DB를 보도록 여기서 트랜잭션을 완료한다.
    with get_sessionmaker().begin() as db:
        wipe(db)
    app.dependency_overrides[get_media_root] = lambda: tmp_path
    try:
        yield
    finally:
        app.dependency_overrides.clear()


@pytest.fixture()
def user_client() -> Iterator[Callable[..., TestClient]]:
    """로그인된 TestClient를 만든다: user_client("seungmin")"""
    clients: list[TestClient] = []

    def factory(login_id: str) -> TestClient:
        client = TestClient(app)
        clients.append(client)
        res = client.post(
            "/auth/signup",
            json={"loginId": login_id, "password": PASSWORD, "nickname": login_id},
        )
        assert res.status_code == 201, res.text
        res = client.post("/auth/login", json={"loginId": login_id, "password": PASSWORD})
        assert res.status_code == 200, res.text
        return client

    yield factory
    for client in clients:
        client.close()
