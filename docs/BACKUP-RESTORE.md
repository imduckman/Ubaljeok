# DB·미디어 공동 백업·복원

Python 3.11 이상과 Docker Compose를 사용합니다. 호스트 Python에 패키지를 설치하지 않습니다.
명령은 저장소 루트에서 실행합니다. Windows는 `python`, 환경에 따라 `python3`을 사용하세요.

## 백업

기존 `.env`를 사용하고 실행 중인 Compose 프로젝트 이름을 확인합니다.

```bash
docker compose ls
python scripts/backup_restore.py backup --project ubaljeok
```

- 실행 중인 nginx·api·worker만 잠시 중지하고 DB 덤프와 미디어 전체를 함께 보관합니다.
- 수동 DB 수정·초기화·업로드를 병행하지 않습니다. 백업 전후 행·파일 해시가 달라지면 실패합니다.
- 영상 기능을 사용할 때는 진행 중인 생성·편집을 먼저 마친 뒤 실행합니다.
- 성공·실패와 관계없이 원래 실행 중이던 서비스의 재시작을 시도합니다.
- `backups/<UTC시각>-<프로젝트>/`에 `db.dump`, `media.tar.gz`, `manifest.json`을 만듭니다.
- `manifest.json`이 없는 디렉터리는 완료된 백업이 아닙니다.
- 계정·그룹·사진·방문·지갑·원장·소유권·세션·마이그레이션 이력과 미디어를 포함합니다.
  영상 테이블·파일이 추가되어도 전체 테이블·미디어를 포함하므로 함께 백업됩니다.
- 검증 대상은 `public`의 애플리케이션 테이블입니다. 다른 스키마의 사용자 테이블·뷰는
  별도 검증이 필요하므로 거부합니다. PostGIS 확장이 소유하는 기본 객체는 허용합니다.
- `.env`나 외부 API 키는 복사하지 않습니다. 복원 환경의 비밀값은 별도로 준비합니다.
- 백업에는 사용자 데이터가 있으므로 공유 저장소·PR에 첨부하지 않습니다.
  `backups/`는 Git과 Docker 빌드에서 제외합니다. 서버 장애 대비용 사본은 별도 저장소에 보관합니다.
  Windows에서는 파일 모드만으로 접근이 제한되지 않으므로 저장 폴더의 계정 접근 권한도 확인합니다.
- 복원에 사용할 배포 커밋과 이미지 버전을 별도 운영 기록에 함께 남깁니다.

코드와 DB 스키마가 맞는 이미지가 필요합니다. 이 도구를 처음 적용할 때 먼저 빌드합니다.

```bash
docker compose build api
```

운영 Compose 파일을 겹쳐 쓰는 경우 `--compose-file compose.production.yaml`을 추가합니다.
같은 옵션과 `.env`를 복원·검증에도 적용합니다.

## 비어 있는 별도 프로젝트에 복원

원본과 다른 프로젝트 이름을 사용합니다. 운영 프로젝트를 대상으로 실습하지 않습니다.
복원 대상에는 migrate나 API를 먼저 실행하지 않습니다. DB 스키마가 이미 있으면 거부합니다.
PostGIS 자체의 기본 `spatial_ref_sys` 테이블만 예외입니다.
빈 대상 확인 후 `pg_restore --clean --if-exists --single-transaction`으로 PostGIS 이미지가
미리 만든 확장·스키마와의 중복을 해소합니다. 기존 서비스의 데이터 복원에는 사용하지 않습니다.

```bash
docker compose -p ubaljeok-restore build api
python scripts/backup_restore.py restore --project ubaljeok-restore --backup backups/<백업디렉터리>
```

도구가 대상 DB·Redis를 기동하고, 백업 파일 해시와 대상이 비어 있는지 확인한 다음 복원합니다.
기존 테이블이나 미디어가 있으면 덮어쓰지 않습니다. 실패한 복원은 서비스를 시작하지 않고 원인을
확인한 후 새 빈 프로젝트에서 재시도합니다. 원본 백업은 수정하지 않습니다.

복원 후 모든 DB 행의 해시·개수, 미디어 파일 해시, DB가 참조하는 파일의 존재를 자동 대조합니다.
별도로 대조를 반복하려면 다음 명령을 사용합니다. 데이터 변경 전에 실행해야 합니다.

```bash
python scripts/backup_restore.py verify --project ubaljeok-restore --backup backups/<백업디렉터리>
```

## 서비스 재개와 사용자 확인

먼저 원본과 다른 Nginx 포트로 기동합니다. Windows PowerShell 예시는 다음과 같습니다.

```powershell
$env:NGINX_PORT = '18061'
docker compose -p ubaljeok-restore up --build -d
```

계정 로그인 → 그룹·멤버 → 지도 방문 수 → 사진 다운로드 → 지갑·거래 내역·소유권을 확인합니다.
영상 기능 병합 후에는 영상 재생도 확인합니다. 복원 직후 `verify`가 통과한 사실과 실제 화면·API
확인 결과를 함께 기록합니다.

Redis 큐는 백업하지 않습니다. 복원된 DB를 작업 상태의 기준으로 사용합니다. 영상 기능이 병합되면
외부 제공자 ID·접수 상태를 확인하고 `recover_video_jobs` 절차에 따라 기존 작업만 재등록합니다.
새로운 유료 생성으로 복구하지 않습니다. DB 백업 이후 발생한 변경은 복원되지 않습니다.
