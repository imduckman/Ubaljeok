# 인프라 검증 기록 — 2026-12-02

기준 develop: `942ce2cf1e5937465648288e67d6005e92fdf6e3`.
이 문서의 신규 도구·설정은 `feature/infra/backup-restore`의 로컬 변경으로 검사했습니다.
GitHub 반영·운영 배포·CI 실행 완료를 뜻하지 않습니다.

## 로컬 검증

환경: Windows, Docker Compose 5.0.1, 컨테이너 Python 3.12,
PostgreSQL 16/PostGIS 3.5, Redis 7.4, Node.js 24.22.3, Playwright 1.62.1과 설치된 Edge.
CI는 저장소 기준인 Node.js 22와 Linux Chromium으로 설정했으며 실행 결과는 PR에서 확인해야 합니다.
원본·복원 프로젝트는 별도 DB·미디어·Redis 볼륨을 사용했습니다. 개인 사진이나 유료 AI는 쓰지 않았습니다.

| 항목 | 실제 확인 결과 |
| --- | --- |
| 백업·복원 | 원본 nginx·api·worker 중지 → DB·미디어 공동 백업 → 원래 서비스 재시작 → 새 프로젝트 복원 통과 |
| 운영 구성 백업 | HTTPS Compose 파일을 겹친 환경의 공동 백업과 세 번째 빈 프로젝트 복원 통과 |
| 데이터 대조 | public 애플리케이션 테이블 13개의 행 수·해시, 사진 2개와 디렉터리·파일 해시 일치 |
| 복원 후 API | 로그인·그룹 조회·사진 다운로드·방문 2건·잔액 20코인·거래 4건·랜드마크 조회 통과 |
| 실패 방지 | 호스트 단위 검사 4개: 백업 실패 후 재시작, 원본 대상 거부, 비어 있지 않은 대상 거부, 파일 손상 감지 |
| 실제 덮어쓰기 방지 | 복원된 프로젝트에 재복원 요청을 거부하고, 기존 DB·미디어 해시가 유지됨을 재검증 |
| 미디어 | 단위 검사 5개: 정상 복원, 상대·절대 경로 이탈과 링크 거부, 기존 미디어 보존 |
| HTTPS | 로컬 전용 인증서 신뢰 검증, HTTP 308 이동, `/api/health`, `/map` 새로고침, Secure·HttpOnly 쿠키 통과 |
| 포트 | 게시된 포트는 Nginx의 HTTP·HTTPS뿐. API·DB·Redis는 컨테이너 내부 포트만 표시 |
| E2E | 회원가입 → 로그아웃·로그인 → 그룹 → 사진 업로드 → 지도·100코인 → 건물 구매 → 새로고침 후 0코인·건물 유지 통과 |
| 일반 재시작 | DB 행·미디어 해시, 저장된 Redis 테스트 키 유지 |
| 강제 종료 | 전용 DB·Redis SIGKILL 후 DB 행·미디어 해시 및 사전 SAVE한 Redis 키 복구 |

PostGIS 이미지가 기본 생성하는 `tiger` 스키마와 복원 덤프의 중복을 발견해,
빈 대상 검증 후 `pg_restore --clean --if-exists --single-transaction`을 사용하도록 수정했습니다.
Redis는 RDB `save 60 1`, `appendonly=no`입니다. 마지막 저장 이후 변경의 보존까지 검증한 것은 아닙니다.
검사 후 이번에 만든 테스트 컨테이너는 중지하고, 백업·검증 볼륨은 로컬에 보존했습니다.

## GitHub에 남아 있는 근거

- [PR #39](https://github.com/imduckman/Ubaljeok/pull/39): 그룹 지갑·방문 보상.
- [PR #40](https://github.com/imduckman/Ubaljeok/pull/40): 건물·랜드마크·통행료.
- [PR #42](https://github.com/imduckman/Ubaljeok/pull/42): 소유권 지도 표시.
- [PR #43](https://github.com/imduckman/Ubaljeok/pull/43): 지갑 거래 표시.
- [PR #44](https://github.com/imduckman/Ubaljeok/pull/44): 업로드 정산 UI 연결.
- [PR #45](https://github.com/imduckman/Ubaljeok/pull/45): 시연 초기화.
- [PR #46](https://github.com/imduckman/Ubaljeok/pull/46): 실제 PostGIS·동시성 검사 Workflow.

기준 develop 커밋의 성공 기록:
[CI](https://github.com/imduckman/Ubaljeok/actions/runs/46862808959),
[Quality](https://github.com/imduckman/Ubaljeok/actions/runs/46862809011),
[Compose smoke](https://github.com/imduckman/Ubaljeok/actions/runs/46862808946),
[Test API](https://github.com/imduckman/Ubaljeok/actions/runs/46862809132).
신규 `e2e.yml`의 GitHub 실행 결과는 아직 없습니다. 기존 성공 기록을 신규 변경의 CI 결과로 사용하지 않습니다.

## 발표 전 남은 확인

### 2026-12-03 리뷰 통합 재검증

기존 #48과 인프라 리뷰 수정을 `feature/infra/review-integration`으로 통합했습니다.
아래는 새 로컬 검사이며 GitHub CI·외부 운영 배포 완료 기록과 구분합니다.

- 독립 인프라 Compose: 상시 5개 기동·migrate 종료 코드 0, Nginx 설정 검사 통과.
- 독립 인프라와 세 범주 통합본에서 각각 Chrome 실제 API E2E 통과: 로그인→그룹→사진→지도·지갑→구매·새로고침.
- 자체 서명 로컬 HTTPS: SPA·API·보안 헤더·Secure 세션 쿠키·변경한 업로드 상한의 JSON 413 통과.
- HTML no-cache, 해시 자산 immutable·JavaScript MIME 확인.
- 별도 Redis 볼륨에서 기존 RDB 키를 AOF로 전환한 후 유지 확인. 새 AOF 키도 재시작 후 보존.
- 백업 도구 실패 방지 검사 4개 통과. 합성 데이터 공동 백업을 별도 빈 프로젝트에 복원해 DB·미디어 해시 일치 확인.
- 세 범주 통합본 백엔드 109개 통과(백업 미디어 검사 5개 포함). 실제 PG 15개는 백엔드 통합 브랜치에서 별도 통과.

영상 작업 DB 상태·제공자 ID 복구는 #47 통합 이후 검사합니다. 서버·도메인은 아직 미정입니다.

1. 서버·도메인·DNS·정식 인증서·갱신 방법 결정 후 외부 HTTPS 배포 및 실제 방화벽 접근 검사.
2. 이번 변경 PR의 리뷰·CI 링크와 E2E 결과 아티팩트 추가.
3. 영상 기능 병합 후 영상 파일의 백업·재생과 작업 복구를 추가 검증.
4. 최종 시연 버전 확정 후 release 브랜치·main 병합·버전 태그와 배포 커밋 기록.
