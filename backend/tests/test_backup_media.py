import io
import tarfile
from types import SimpleNamespace

import pytest

from app.scripts.backup_media import media_files, restore


def tar_bytes(name, data=b"photo", link=None):
    output = io.BytesIO()
    with tarfile.open(fileobj=output, mode="w:gz") as archive:
        info = tarfile.TarInfo(name)
        if link:
            info.type = tarfile.SYMTYPE
            info.linkname = link
        else:
            info.size = len(data)
        archive.addfile(info, None if link else io.BytesIO(data))
    return output.getvalue()


def test_restore_preserves_file_bytes(tmp_path, monkeypatch):
    import app.scripts.backup_media as helper
    monkeypatch.setattr(helper.sys, "stdin", SimpleNamespace(buffer=io.BytesIO(tar_bytes("photos/1/test.jpg"))))
    restore(tmp_path)
    assert (tmp_path / "photos/1/test.jpg").read_bytes() == b"photo"
    assert list(media_files(tmp_path)) == ["photos/1/test.jpg"]


@pytest.mark.parametrize("name,link", [("../escape.jpg", None), ("/escape.jpg", None), ("photo.jpg", "/etc/passwd")])
def test_restore_rejects_escaping_paths_and_links(tmp_path, monkeypatch, name, link):
    import app.scripts.backup_media as helper
    monkeypatch.setattr(helper.sys, "stdin", SimpleNamespace(buffer=io.BytesIO(tar_bytes(name, link=link))))
    with pytest.raises(RuntimeError):
        restore(tmp_path)
    assert list(tmp_path.iterdir()) == []


def test_restore_refuses_existing_media(tmp_path):
    existing = tmp_path / "existing.jpg"
    existing.write_bytes(b"keep")
    with pytest.raises(RuntimeError, match="비어"):
        restore(tmp_path)
    assert existing.read_bytes() == b"keep"
