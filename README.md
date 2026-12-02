# 우발적 (偶發的)

6명이 6주 동안 개발하는 위치 기반 사진 공유 + 그룹 땅따먹기 서비스의 초기 Monorepo입니다.

## 1주 차 목표
- 공통 폴더 구조 확정
- 프론트/백엔드 최소 실행 코드 제공
- Docker Compose 5개 서비스 기본 연결
- 협업 문서 및 PR/CI 기본 틀 마련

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
- 협업 규칙: [`RULES.md`](./RULES.md)
- 팀원·AI 작업 가이드: [`Guide.md`](./Guide.md)
- 현재 API 계약: [`API.md`](./API.md)
- MVP 개발·검수 가이드: [`docs/MVP-IMPLEMENTATION.md`](./docs/MVP-IMPLEMENTATION.md)

## 영상 일기

사진 3–5장 선택부터 비동기 편집·그룹 재생까지 로컬 구현했다. 기본 모드는 유료 호출 없는 Mock이다. 제공자 키·비용·공개 HTTPS 설정 없이 실제 AI를 호출하지 않는다. [설정·담당자 인수 안내](./docs/AI-VIDEO.md)를 따른다. Apple Silicon에서는 `docker compose -f compose.yaml -f compose.arm64.yaml up --build`를 사용한다.
