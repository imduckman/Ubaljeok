# 단일 서버 배포

현재 서버·도메인은 미정입니다. 아래는 배포 준비 설정이며 외부 배포 완료 기록이 아닙니다.
운영에는 Docker와 Compose 2.24.4 이상을 사용할 수 있는 Linux 서버가 필요합니다.

## 서버가 정해진 뒤 준비

1. 서버 주소·접속 방법과 도메인을 결정하고 DNS를 서버로 연결합니다.
2. 서버 방화벽은 HTTP 80·HTTPS 443과 관리용 SSH만 허용합니다. SSH 허용 범위는 관리자가 정합니다.
3. 배포할 검증된 커밋을 가져옵니다. `.env.example`을 `.env`로 복사하고 DB 비밀번호를
   임의의 충분히 긴 값으로 교체합니다. `DATABASE_URL`의 비밀번호도 동일하게 설정합니다.
   URL 특수문자는 인코딩해야 합니다. `.env`와 키 파일은 운영 계정만 읽게 보관합니다.
4. `.env`에 `APP_DOMAIN=실제도메인`, `APP_ORIGIN=https://실제도메인`을 추가합니다.
   `COOKIE_SECURE=true`도 명시합니다. 비표준 HTTPS 포트라면 APP_ORIGIN에 포트도 포함합니다.
5. 해당 도메인의 유효한 인증서를 발급받아 `secrets/tls/fullchain.pem`,
   `secrets/tls/privkey.pem`에 둡니다. 인증서 발급·갱신 방식은 서버 결정 후 정합니다.
   자체 서명 인증서는 로컬 검증에만 사용합니다.

## 시작과 확인

```bash
docker compose -f compose.yaml -f compose.production.yaml config --quiet
docker compose -f compose.yaml -f compose.production.yaml up --build -d --wait --wait-timeout 120
docker compose -f compose.yaml -f compose.production.yaml exec -T nginx nginx -t
```

- 기본 개발 구성을 유지하고 운영 파일을 겹쳐 HTTPS와 Secure 세션 쿠키를 적용합니다.
- 호스트에 포트를 게시하는 서비스는 Nginx뿐입니다. API·DB·Redis·worker는 내부 네트워크로 통신합니다.
- `docker compose ... ps`와 서버 방화벽을 확인하고 외부 장치에서 DB 5432·Redis 6379·API 8000에
  접근할 수 없는지 검사합니다. 방화벽 설정만으로 Docker 포트 공개를 제어한다고 가정하지 않습니다.
- HTTP가 HTTPS로 이동하고 HTTPS `/api/health`, `/login`, `/map` 새로고침이 정상인지 확인합니다.
- 실제 계정의 로그인·그룹·사진 업로드·지도·지갑·건물 구매를 확인합니다.
- 인증서 갱신 후 `docker compose ... exec -T nginx nginx -t`가 통과하면 같은 명령의
  `nginx -s reload`로 반영합니다. 만료 전 갱신 점검을 운영 일정에 포함합니다.

## 업데이트와 복구

배포 직전 [공동 백업](BACKUP-RESTORE.md)을 실행합니다. 운영 파일을 쓰는 백업 명령에는
`--compose-file compose.production.yaml`을 추가하고 동일한 `.env`·프로젝트 이름을 사용합니다.
실패 시 컨테이너 로그와 마이그레이션 상태를 확인합니다. 스키마가 바뀐 경우 이미지 버전만
되돌려서 복구됐다고 판단하지 않습니다. 백업을 별도 프로젝트에 복원·검증한 뒤 전환합니다.
`down --volumes`는 운영 데이터 삭제 명령이므로 배포·재시작 절차에 포함하지 않습니다.

영상 기능 병합 후 영상 제공자 환경변수·FFmpeg·복구 절차도 배포 검증에 추가합니다.
