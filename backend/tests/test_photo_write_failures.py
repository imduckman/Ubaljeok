from pathlib import Path

import pytest
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session

from app.models import Photo
from app.services import storage
from tests.sample_regions import GPS_PAJANG, PAJANG
from tests.test_photos import make_jpeg, recent, upload


@pytest.mark.parametrize("error_type", [OperationalError, IntegrityError])
def test_failed_commit_cleans_unreferenced_photo_and_preserves_error(client, login, tmp_path, monkeypatch, error_type):
    login(client, "failuretest")
    group_id = client.post("/groups", json={"name": "검증"}).json()["group"]["id"]
    real_commit = Session.commit

    def fail_photo_commit(db):
        if any(isinstance(obj, Photo) for obj in db.new):
            raise error_type("COMMIT", {}, RuntimeError("injected database failure"))
        real_commit(db)

    monkeypatch.setattr(Session, "commit", fail_photo_commit)
    with pytest.raises(error_type):
        upload(client, group_id, make_jpeg(GPS_PAJANG, recent()))
    assert not list(tmp_path.rglob("*.jpg"))
    assert client.get(f"/groups/{group_id}/wallet").json()["balance"] == 0
    assert client.get("/visits/map", params={"groupId": group_id}).json()["regions"] == []


def test_lost_commit_acknowledgement_keeps_referenced_file(client, login, tmp_path, monkeypatch):
    login(client, "committedtest")
    group_id = client.post("/groups", json={"name": "검증"}).json()["group"]["id"]
    real_commit = Session.commit

    def commit_then_disconnect(db):
        photo_write = any(isinstance(obj, Photo) for obj in db.new)
        real_commit(db)
        if photo_write:
            raise OperationalError("COMMIT", {}, RuntimeError("acknowledgement lost"))

    monkeypatch.setattr(Session, "commit", commit_then_disconnect)
    with pytest.raises(OperationalError):
        upload(client, group_id, make_jpeg(GPS_PAJANG, recent()))
    assert len(list(tmp_path.rglob("*.jpg"))) == 1
    assert client.get(f"/groups/{group_id}/wallet").json()["balance"] == 100
    detail = client.get(f"/visits/regions/{PAJANG}", params={"groupId": group_id}).json()
    photo_id = detail["visits"][0]["photos"][0]["id"]
    assert client.get(f"/photos/{photo_id}/file").status_code == 200


def test_partial_file_write_is_removed(tmp_path, monkeypatch):
    write_bytes = Path.write_bytes

    def partial_write(path, data):
        write_bytes(path, data[:2])
        raise OSError("disk write interrupted")

    monkeypatch.setattr(Path, "write_bytes", partial_write)
    with pytest.raises(OSError):
        storage.save_photo(tmp_path, 1, b"synthetic photo")
    assert not list(tmp_path.rglob("*.jpg"))
