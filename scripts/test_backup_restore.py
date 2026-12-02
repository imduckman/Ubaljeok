"""호스트 도구의 실패·덮어쓰기 방지 검사. python -m unittest discover -s scripts"""

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock

from backup_restore import backup, read_backup, restore, sha256


class BackupRestoreTests(unittest.TestCase):
    def test_failed_backup_restarts_only_originally_running_writers(self):
        compose = Mock()
        compose.running.return_value = ["db", "redis", "api"]
        compose.inventory.side_effect = RuntimeError("missing photo")
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaisesRegex(RuntimeError, "missing photo"):
                backup(compose, "source", Path(directory))
            self.assertFalse(list(Path(directory).rglob("manifest.json")))
        self.assertEqual(compose.run.call_args_list[0].args, ("stop", "--timeout", "60", "api"))
        self.assertEqual(compose.run.call_args_list[-1].args, ("start", "--wait", "--wait-timeout", "60", "api"))

    def test_restore_refuses_source_project_before_mutation(self):
        compose = Mock()
        with self.assertRaisesRegex(RuntimeError, "원본"):
            restore(compose, "source", Path("unused"), {"sourceProject": "source"})
        compose.run.assert_not_called()

    def test_restore_refuses_nonempty_target_before_pg_restore(self):
        compose = Mock()
        compose.running.return_value = ["db", "redis"]
        compose.inventory.return_value = {"tables": {"users": {}}, "media": {}, "mediaDirectories": []}
        with self.assertRaisesRegex(RuntimeError, "비어"):
            restore(compose, "target", Path("unused"), {"sourceProject": "source"})
        self.assertEqual(len(compose.run.call_args_list), 1)
        self.assertEqual(compose.run.call_args.args[0], "up")

    def test_archive_checksum_detects_corruption(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in ("db.dump", "media.tar.gz"):
                (root / name).write_bytes(b"backup")
            manifest = {"format": 1, "sha256": {name: sha256(root / name) for name in ("db.dump", "media.tar.gz")}}
            (root / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
            self.assertEqual(read_backup(root), manifest)
            (root / "media.tar.gz").write_bytes(b"corrupted")
            with self.assertRaisesRegex(RuntimeError, "무결성"):
                read_backup(root)


if __name__ == "__main__":
    unittest.main()
