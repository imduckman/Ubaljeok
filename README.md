# 우발적 (偶發的)

6명이 6주 동안 개발하는 위치 기반 사진 공유 + 그룹 땅따먹기 모바일 웹입니다.

## 구현 현황

2026-12-03, `develop`의 `942ce2c` 기준입니다. 열린 PR의 코드를 병합 완료로 표시하지 않습니다.

- 회원가입·로그인·그룹 생성·참여·전환·탈퇴·삭제 API와 화면이 연결되어 있습니다.
- JPEG 정제·수원 행정동 판정·방문 집계·지도·사진 조회가 구현되어 있습니다.
- 공동 지갑·방문 보상·건물·랜드마크·통행료와 원장 조회가 구현되어 있습니다.
- Compose는 상시 nginx·api·db·redis·worker 5개와 일회성 migrate로 구성됩니다.
- 기준 develop의 Workflow는 4개이며 이 인프라 통합 브랜치의 E2E를 포함하면 5개입니다. 팀 목표 7개는 후속 확장 계획입니다.
- 영상 통합(#47·#28)과 백엔드·프론트엔드·인프라 리뷰 통합 PR은 병합·출시 검증이 남아 있습니다.
- 실제 서버·도메인·HTTPS 배포와 최종 모바일 인수 검사는 완료되지 않았습니다.

## 프로젝트 구조
```text
ubaljeok/
├── frontend/                  # React + Vite + TypeScript
├── backend/                   # FastAPI + SQLAlchemy + Alembic
│   ├── app/
│   │   ├── api/
│   │   ├── models/
│   │   ├── schemas/
│   │   ├── services/
│   │   └── core/
│   ├── alembic/
│   └── tests/
├── worker/                    # Redis/RQ 비동기 작업 워커
├── infra/
│   └── nginx/                 # Nginx 정적 서빙 + API 프록시
├── .github/
│   ├── workflows/             # 테스트·빌드 및 품질 검사
│   └── PULL_REQUEST_TEMPLATE.md
├── API.md                     # API 계약 초안
├── RULES.md                   # Git 협업 규칙
├── Guide.md                   # 팀원·AI 작업 절차 및 실행 안내
├── compose.yaml               # 개발용 통합 실행
├── .env.example
└── README.md
```

## 기술 스택 (Week 1 반영)
- Frontend: React, Vite, TypeScript, Vitest
- Backend: FastAPI, SQLAlchemy, Alembic, pytest
- Infra: Docker, Docker Compose, Nginx
- Data/Queue: PostgreSQL(PostGIS), Redis, RQ
- Video: Redis/RQ + FFmpeg, Mock 편집 / Higgsfield 또는 MonoRouter(Seedance) 어댑터. 실제 유료 호출은 미검증

## 빠른 시작
### 1) 환경 변수 준비
```bash
cp .env.example .env
```

### 2) 프론트엔드 로컬 실행
```bash
cd frontend
npm install
npm run dev
```

### 3) 백엔드 로컬 실행
```bash
cd backend
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload
```
- Health check: `http://localhost:8000/health`

### 4) Docker Compose 통합 실행
```bash
docker compose -f compose.yaml up --build
```
- 공개 포트: nginx만 외부 공개 (`http://localhost:${NGINX_PORT:-80}`)
- 내부 연결: `nginx -> api`, `api/worker -> db/redis`
- 일회성 `migrate`가 DB 준비 후 Alembic 마이그레이션과 수원시 행정동 적재를 실행합니다. 성공하면 API가 시작됩니다. `docker compose ps -a migrate`에서 종료 코드 0을 확인할 수 있습니다.
- 실패 원인은 `docker compose logs migrate`로 확인합니다. 원인을 해결한 뒤 `docker compose up --build`를 다시 실행합니다. 마이그레이션과 경계 적재는 재실행할 수 있습니다.
- 시연용 초기화: 사용자·그룹·사진·방문·지갑·소유권을 모두 지우고 시연 데이터를 넣습니다(되돌릴 수 없음, 경계 데이터는 유지).
  ```bash
  # DB·Redis 및 마이그레이션 준비 후 실행합니다. 초기화 중 새 요청·작업이 들어오지 않게 중지합니다.
  docker compose stop nginx api worker
  docker compose run --rm --no-deps api python -m app.scripts.demo_reset --yes
  docker compose up -d api worker nginx
  ```
  필수 동네를 먼저 확인하며 DB 삭제·시드 생성은 같은 트랜잭션으로 처리합니다. 사진 폴더는 임시 보관 후 성공 시 삭제하고, 생성 실패 시 복원합니다. 성공 후 파일 정리만 실패하면 보관 위치를 출력하므로 해당 폴더를 따로 정리합니다. 초기화 명령이 실패하면 원인을 확인한 뒤 서비스를 다시 시작하세요.
  계정 `demo1`~`demo5`, 비밀번호 `demo1234`. 그룹 `우발적`(인계동 랜드마크·행궁동 건물)과 `과동기`(영통1동 건물)가 만들어집니다.

## 기본 검증 명령
```bash
# frontend
cd frontend
npm run lint
npm run test -- --run
npm run build

# backend
cd backend
pytest
```

## 문서
- DB·미디어 공동 백업·복원: [`docs/BACKUP-RESTORE.md`](./docs/BACKUP-RESTORE.md)
- HTTPS 배포 준비: [`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md)
- 실제 API E2E: [`docs/E2E.md`](./docs/E2E.md)
- 재시작·장애 복구 검사: [`docs/RECOVERY-CHECK.md`](./docs/RECOVERY-CHECK.md)
- 발표용 검증 기록: [`docs/INFRA-VALIDATION.md`](./docs/INFRA-VALIDATION.md)
- 리뷰 보완 PR·검증·남은 작업: [`docs/REVIEW-FOLLOWUP.md`](./docs/REVIEW-FOLLOWUP.md)
- 요청·업로드 설정 통합 참고: [`docs/REQUEST-SAFETY.md`](./docs/REQUEST-SAFETY.md)
- 협업 규칙: [`RULES.md`](./RULES.md)
- 팀원·AI 작업 가이드: [`Guide.md`](./Guide.md)
- 릴리스 준비·병합: [`docs/RELEASE.md`](./docs/RELEASE.md)
- 현재 API 계약: [`API.md`](./API.md)
- MVP 개발·검수 가이드: [`docs/MVP-IMPLEMENTATION.md`](./docs/MVP-IMPLEMENTATION.md)

## 영상 일기

사진 3–5장 선택부터 비동기 편집·그룹 재생까지 로컬 구현했다. 기본 모드는 유료 호출 없는 Mock이다. 제공자 키·비용·공개 HTTPS 설정 없이 실제 AI를 호출하지 않는다. [설정·담당자 인수 안내](./docs/AI-VIDEO.md)를 따른다. Apple Silicon에서는 `docker compose -f compose.yaml -f compose.arm64.yaml up --build`를 사용한다.
