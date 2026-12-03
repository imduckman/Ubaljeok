"""Windows/Linux/macOS에서 Docker Compose DB·미디어 공동 백업·복원. Python 표준 라이브러리만 사용."""

import argparse
import hashlib
import json
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WRITERS = ("nginx", "api", "worker")
DATA_FILES = ("db.dump", "media.tar.gz")


def sha256(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


class Compose:
    def __init__(self, project: str, env_file: Path, compose_files: list[Path] | None = None):
        self.command = ["docker", "compose", "--project-directory", str(ROOT),
                        "--env-file", str(env_file.resolve()), "-f", str(ROOT / "compose.yaml")]
        for path in compose_files or []:
            self.command.extend(["-f", str(path.resolve())])
        self.command.extend(["-p", project])

    def run(self, *args: str, stdin=None, stdout=None) -> bytes:
        result = subprocess.run([*self.command, *args], cwd=ROOT, stdin=stdin,
                                stdout=stdout if stdout is not None else subprocess.PIPE,
                                stderr=subprocess.PIPE, check=True)
        return result.stdout or b""

    def running(self) -> list[str]:
        return self.run("ps", "--services", "--filter", "status=running").decode().split()

    def media(self, action: str, **streams) -> bytes:
        return self.run("run", "--rm", "--no-deps", "-T", "--entrypoint", "python", "api",
                        "-m", "app.scripts.backup_media", action, **streams)

    def inventory(self) -> dict:
        return json.loads(self.media("inventory"))


def backup(compose: Compose, project: str, output: Path) -> Path:
    if "db" not in compose.running():
        raise RuntimeError("백업할 DB 서비스가 실행 중이어야 합니다.")
    output.mkdir(parents=True, exist_ok=True, mode=0o700)
    destination = output / (datetime.now(UTC).strftime("%Y%m%dT%H%M%S.%fZ") + "-" + project)
    destination.mkdir(mode=0o700)
    running = [name for name in WRITERS if name in compose.running()]
    try:
        if running:
            compose.run("stop", "--timeout", "60", *running)
        snapshot = compose.inventory()
        with (destination / "db.dump").open("wb") as stream:
            compose.run("exec", "-T", "db", "sh", "-ec",
                        'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner --no-acl',
                        stdout=stream)
        with (destination / "media.tar.gz").open("wb") as stream:
            compose.media("archive", stdout=stream)
        if compose.inventory() != snapshot:
            raise RuntimeError("백업 중 데이터가 변경됐습니다. 수동 쓰기 작업을 중단한 뒤 다시 실행하세요.")
        manifest = {"format": 1, "sourceProject": project,
                    "createdAt": datetime.now(UTC).isoformat(), "snapshot": snapshot,
                    "sha256": {name: sha256(destination / name) for name in DATA_FILES}}
        (destination / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
        for path in destination.iterdir():
            path.chmod(0o600)
    finally:
        if running:
            compose.run("start", "--wait", "--wait-timeout", "60", *running)
    return destination


def read_backup(directory: Path) -> dict:
    manifest = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
    if manifest.get("format") != 1:
        raise RuntimeError("지원하지 않는 백업 형식입니다.")
    for name in DATA_FILES:
        if sha256(directory / name) != manifest["sha256"][name]:
            raise RuntimeError(f"백업 파일 무결성 검사 실패: {name}")
    return manifest


def verify(compose: Compose, manifest: dict) -> None:
    if compose.inventory() != manifest["snapshot"]:
        raise RuntimeError("복원된 DB 행 또는 미디어 파일이 백업과 일치하지 않습니다.")
    print("검증 통과: 모든 DB 테이블의 행·해시, 미디어 파일 해시·DB 참조가 일치합니다.")


def restore(compose: Compose, project: str, directory: Path, manifest: dict) -> None:
    if project == manifest["sourceProject"]:
        raise RuntimeError("원본과 다른 Compose 프로젝트 이름을 사용하세요.")
    if any(name in compose.running() for name in WRITERS):
        raise RuntimeError("복원 대상 nginx·api·worker를 먼저 중지하세요.")
    compose.run("up", "-d", "--wait", "--wait-timeout", "60", "db", "redis")
    current = compose.inventory()
    if current["tables"] or current["media"] or current["mediaDirectories"]:
        raise RuntimeError("복원 대상 DB·미디어가 비어 있지 않습니다. 덮어쓰지 않습니다.")
    with (directory / "db.dump").open("rb") as stream:
        compose.run("exec", "-T", "db", "sh", "-ec",
                    'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --single-transaction --exit-on-error --no-owner --no-acl',
                    stdin=stream)
    with (directory / "media.tar.gz").open("rb") as stream:
        compose.media("restore", stdin=stream)
    verify(compose, manifest)
    print("복원 완료. 검증 후 서비스를 직접 시작하세요. Redis의 기존 작업 큐는 복사하지 않습니다.")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("backup", "restore", "verify"))
    parser.add_argument("--project", required=True, help="대상 Compose 프로젝트 이름")
    parser.add_argument("--env-file", type=Path, default=ROOT / ".env")
    parser.add_argument("--compose-file", type=Path, action="append", help="기본 compose.yaml에 겹칠 추가 파일 (반복 가능)")
    parser.add_argument("--output", type=Path, default=ROOT / "backups")
    parser.add_argument("--backup", type=Path, help="manifest.json이 있는 백업 디렉터리")
    args = parser.parse_args()
    compose = Compose(args.project, args.env_file, args.compose_file)
    if args.action == "backup":
        print(f"백업 완료: {backup(compose, args.project, args.output.resolve())}")
    else:
        if args.backup is None:
            parser.error("restore/verify에는 --backup이 필요합니다.")
        directory = args.backup.resolve()
        manifest = read_backup(directory)
        if args.action == "restore":
            restore(compose, args.project, directory, manifest)
        else:
            verify(compose, manifest)


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as error:
        print(error.stderr.decode(errors="replace") if error.stderr else str(error), file=sys.stderr)
        raise SystemExit(1) from None
    except (RuntimeError, OSError, ValueError, KeyError) as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(1) from None
