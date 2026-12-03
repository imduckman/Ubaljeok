"""Compose 백업 도구의 컨테이너 내부 작업. 직접 실행보다 scripts/backup_restore.py를 사용한다."""

import hashlib
import json
import shutil
import sys
import tarfile
import tempfile
from pathlib import Path, PurePosixPath

from sqlalchemy import inspect, text

from app.core.config import settings
from app.core.db import get_engine


def media_files(root: Path) -> dict[str, str]:
    files = {}
    if not root.exists():
        return files
    for path in sorted(root.rglob("*")):
        if path.is_symlink() or not (path.is_file() or path.is_dir()):
            raise RuntimeError("미디어에 일반 파일·폴더가 아닌 항목이 있습니다.")
        if path.is_file():
            with path.open("rb") as stream:
                files[path.relative_to(root).as_posix()] = hashlib.file_digest(stream, "sha256").hexdigest()
    return files


def inventory(root: Path) -> dict:
    files = media_files(root)
    engine = get_engine()
    tables = {}
    with engine.connect() as connection:
        connection.execute(text("SET TIME ZONE 'UTC'"))
        # 검증 범위 밖의 사용자 스키마가 있는 DB를 빈 대상으로 오인하지 않는다.
        outside_public = connection.execute(text("""
            SELECT n.nspname, c.relname FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname NOT IN ('public', 'information_schema')
              AND n.nspname NOT LIKE 'pg_%'
              AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
              AND NOT EXISTS (
                  SELECT 1 FROM pg_depend d
                  WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e'
              ) LIMIT 1
        """)).first()
        if outside_public:
            raise RuntimeError("public 밖의 사용자 테이블·뷰는 지원하지 않습니다. 별도 검증이 필요합니다.")
        names = sorted(set(inspect(connection).get_table_names(schema="public")) - {"spatial_ref_sys"})
        quote = engine.dialect.identifier_preparer.quote
        for name in names:
            digest = hashlib.sha256()
            count = 0
            query = f"SELECT to_jsonb(t)::text FROM public.{quote(name)} t ORDER BY to_jsonb(t)::text"
            for row in connection.execute(text(query)):
                digest.update(row[0].encode("utf-8") + b"\n")
                count += 1
            tables[name] = {"rows": count, "sha256": digest.hexdigest()}
        references = []
        if "photos" in names:
            references.extend(connection.scalars(text("SELECT file_path FROM photos")))
        if "video_jobs" in names:
            references.extend(connection.scalars(text("SELECT result_path FROM video_jobs WHERE result_path IS NOT NULL")))
        if any(relative not in files for relative in references):
            raise RuntimeError("DB가 참조하는 미디어 파일이 누락되어 있습니다.")
    directories = sorted(path.relative_to(root).as_posix() for path in root.rglob("*") if path.is_dir())
    return {"tables": tables, "media": files, "mediaDirectories": directories}


def archive(root: Path) -> None:
    media_files(root)  # 심볼릭 링크 등을 먼저 검사한다.
    with tarfile.open(fileobj=sys.stdout.buffer, mode="w|gz", dereference=True) as output:
        for path in sorted(root.rglob("*")):
            output.add(path, arcname=path.relative_to(root).as_posix(), recursive=False)


def restore(root: Path) -> None:
    root.mkdir(parents=True, exist_ok=True)
    if any(root.iterdir()):
        raise RuntimeError("미디어 복원 대상은 비어 있어야 합니다.")
    stage = Path(tempfile.mkdtemp(prefix=".restore-", dir=root))
    try:
        with tarfile.open(fileobj=sys.stdin.buffer, mode="r|gz") as source:
            for member in source:
                name = PurePosixPath(member.name)
                if (name.is_absolute() or ".." in name.parts or "\\" in member.name
                        or not (member.isfile() or member.isdir())):
                    raise RuntimeError("미디어 백업에 허용하지 않는 경로나 파일 형식이 있습니다.")
                source.extract(member, path=stage, filter="data")
        for child in stage.iterdir():
            child.rename(root / child.name)
    finally:
        # 이 호출에서 만든 임시 폴더만 정리한다.
        if stage.resolve().parent != root.resolve() or not stage.name.startswith(".restore-"):
            raise RuntimeError("임시 경로가 미디어 루트 밖입니다.")
        shutil.rmtree(stage)


def main() -> None:
    root = Path(settings.media_root).resolve()
    action = sys.argv[1]
    if action == "inventory":
        print(json.dumps(inventory(root), ensure_ascii=False, sort_keys=True))
    elif action == "archive":
        archive(root)
    elif action == "restore":
        restore(root)
    else:
        raise SystemExit("알 수 없는 미디어 작업입니다.")


if __name__ == "__main__":
    main()
