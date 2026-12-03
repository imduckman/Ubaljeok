# develop 리뷰 보완 우선순위

검토일: 2026-12-03. 기준: `origin/develop`의 `942ce2c`.
외부 정적 리뷰를 실제 코드와 대조했으며 문서의 모든 주장을 결함으로 확정하지 않았습니다.
수정은 아래 목적별 독립 PR로 분리했습니다. 아래 로컬 검증은 통합 검증본의 기록이며 개별 PR의 최신 CI와 병합 상태는 PR에서 확인합니다.

| PR | 수정 범위 |
| --- | --- |
| [#49](https://github.com/imduckman/Ubaljeok/pull/49) | 세션 만료·계정별 요청·캐시 |
| [#50](https://github.com/imduckman/Ubaljeok/pull/50) | HTTP 구매 UUID |
| [#51](https://github.com/imduckman/Ubaljeok/pull/51) | 사진 잠금·DB·파일 복구 |
| [#52](https://github.com/imduckman/Ubaljeok/pull/52) | 업로드 보상 큐·그룹 갱신 |
| [#53](https://github.com/imduckman/Ubaljeok/pull/53) | 그룹 조회 경쟁 |
| [#54](https://github.com/imduckman/Ubaljeok/pull/54) | Mock 계약 |
| [#55](https://github.com/imduckman/Ubaljeok/pull/55) | Origin·개발 프록시 |
| [#56](https://github.com/imduckman/Ubaljeok/pull/56) | 업로드 상한·413 |
| [#57](https://github.com/imduckman/Ubaljeok/pull/57) | 입력·오류·사진 캐시 |
| [#58](https://github.com/imduckman/Ubaljeok/pull/58) | EXIF |
| [#59](https://github.com/imduckman/Ubaljeok/pull/59) | 멱등성 충돌 |
| [#60](https://github.com/imduckman/Ubaljeok/pull/60) | 지갑 재시도 |
| [#61](https://github.com/imduckman/Ubaljeok/pull/61) | 지도 탐색·재시도 |
| [#62](https://github.com/imduckman/Ubaljeok/pull/62) | Docker 로컬 미디어 제외 |
| [#63](https://github.com/imduckman/Ubaljeok/pull/63) | 시트·입력 접근성 |

## 1순위 — 이번 수정

| 문제 | 변경과 이유 | 회귀 검사 |
| --- | --- | --- |
| 사용 중 401을 받아도 로그인 상태 유지 | 보호 API 401에서 인증 해제. 요청의 세션 번호로 이전 계정의 늦은 401 무시. 로그인 실패 401은 입력 오류로 유지 | 인증 상태·401 이벤트·늦은 요청 검사 |
| 소유권 모듈 캐시가 계정 변경 뒤 남음 | 세션 번호가 바뀌면 캐시 무효화. 동네별 조회의 Promise 공유는 유지 | 동시 44개 조회는 1회, 계정 변경 뒤 재조회 |
| 여러 장 업로드 중 보상 시트 이동·덮어쓰기 | 장별 잔액·Toast 갱신과 카드 표시를 분리. 묶음 완료 후 카드를 순서대로 표시 | 두 번째 응답을 지연시켜 카드가 먼저 뜨지 않고 두 보상이 유지되는지 검사 |
| 이미지 처리 동안 전역 게임 잠금 | 잠금 없이 권한 확인 후 읽기 트랜잭션 종료. 이미지 처리 후 기존 전역→그룹 잠금 순서로 권한 재검사·쓰기 | 실제 PG에서 다른 그룹 구매와 처리 중 탈퇴 검사 |
| DB 오류 후 사진 파일 정리 누락·오류 오분류 | 롤백 후 DB 참조가 없는 파일만 삭제. DB 상태를 확인할 수 없으면 파일을 보존하고 기록. 실제 중복이 확인된 IntegrityError만 중복 응답으로 변환 | 커밋 전 실패·커밋 응답 유실·비중복 IntegrityError·부분 파일 쓰기 검사 |
| HTTP IP 접속에서 구매 버튼 실패 | randomUUID가 없는 경우 getRandomValues로 UUID v4 생성 | 지원 API가 없는 환경의 형식·중복 검사 |
| 로컬 사진이 API 이미지에 포함될 가능성 | Docker 빌드에서 backend/media 제외 | 합성 canary를 넣은 이미지 빌드 후 미포함 검사 |

## 2순위 — 이번 추가 수정

| 작업 | 수정 내용 |
| --- | --- |
| Nginx 업로드 상한·HTML 413 | 프론트·서버·프록시 크기 정책을 맞추고 크기 초과를 공통 JSON 오류로 전달 |
| Origin 검증 | 쿠키 인증의 상태 변경 요청에 배포 주소·프록시 구성을 고려한 검증 추가 |
| 공백 정규화·공통 오류 | 문자열 정규화 후 길이 검증, 404·405 공통 오류 포맷. API·Mock·호출부 함께 검사 |
| EXIF 예외·시간 오프셋 | NUL 포함 오프셋과 실제 손상 JPEG 재현 후 입력 파싱 경계에서 처리. 모든 프로그래밍 오류를 415로 숨기지 않기 |
| 멱등성 예외 경로 | REQUEST_IN_PROGRESS 응답의 실제 도달 조건과 DB 실패를 구분. 임의의 무결성 오류를 일괄 409로 숨기지 않기 |
| Mock 계약 | 행정동 코드·사진 정산·그룹 삭제 시 소유권 정리·오류 코드 일치 |
| 그룹 조회 경쟁 | 그룹 변경 이후 이전 목록 응답이 덮어쓰지 않도록 취소·버전 관리. 방문 수 갱신·로그아웃 실패 안내 |
| 지도·지갑 상태 | 재시도 중 기존 데이터 유지, 중복 오류 UI 정리, 지도 재시도·팝업 닫기, 미방문 동네 소유 정보 조회 |
| 사진 응답 캐시 | 권한 있는 사진에 private/no-store 등 적합한 헤더 적용 |
| 별도 출시 작업 | Redis AOF 전환·영상 작업 복구, 최소 5개와 팀 목표 7개 Workflow, 실제 HTTPS 배포는 기존 후속 범위 |

Worker 미연결은 PR #47, 영상 화면은 #28, 백업·HTTPS 준비·E2E는 #48의 기존 범위입니다.
같은 기능을 중복 구현하지 않고 해당 PR의 병합·통합 검증으로 처리합니다.

## 3순위 — 기능 안정화 뒤 작은 변경으로 처리

- ERD의 구현 표기·request_keys·group_deletions 및 오래된 README·가이드·주석은 이 문서 정합성 PR에서 보완합니다.
- BottomSheet 포커스 이동·복원·스크롤 잠금, 오류 알림, 터치 영역은 PR #63에서 보완했습니다. 스타일 전면 정리는 별도이며 해당 PR의 CI·병합을 확인합니다.
- N+1 조회 개선, 만료 세션 정리, 초대 코드 충돌 재시도, 응답 보안·정적 캐시 정책.
- 실제 PG의 경계·시간·권한·동시성 및 모바일 Safari/Chrome 인수 검사 확대.

## 결함으로 채택하지 않은 주장

- WalletProvider 계정 상태 잔존: 사용자별 key가 있는 GroupSession의 하위라 계정 변경 시 함께 초기화됩니다. 모듈 캐시는 별도이며 이번에 보완합니다.
- 지도 HTTP 44회: 같은 그룹의 Promise를 공유합니다. 함수 호출 수와 네트워크 요청 수를 구분합니다.
- 느린 수신 내내 잠금: FastAPI는 multipart를 엔드포인트 전에 읽습니다. 실제 긴 잠금 구간은 그 이후 이미지 처리입니다.
- 상시 서비스 5개와 Compose 6개 불일치: migrate는 일회성 작업으로 기획과 일치합니다.
- 조건부 렌더 중 setState 자체가 오류: React가 허용하는 패턴입니다. 실제 루프·부작용이 있어야 결함으로 판단합니다.

## 이번 수정의 검증 결과

- 프론트엔드 전체 27개 파일·122개 테스트 통과. lint·TypeScript·Vite 빌드 통과.
- 백엔드 전체 86개 통과·PostGIS 모듈 1개 건너뜀. 커밋 복구의 최종 보완 후 관련 오류 검사 4개 재통과.
- 실제 PostgreSQL/PostGIS 검사 13개 통과. 기존 중복 보상·구매·통행료와 신규 잠금·탈퇴·커밋 오류 검사를 포함합니다.
- backend/media에 합성 canary를 넣고 API 이미지를 빌드해 파일이 포함되지 않음을 확인했습니다. canary는 제거했습니다.
- 기존 지도 번들 크기 경고와 Starlette 테스트 의존성 폐기 예정 경고는 남아 있습니다.
- 실제 DB 검사는 전용 Compose 프로젝트를 사용했습니다. 운영 데이터와 유료 AI는 사용하지 않았습니다.

정적 분석만으로 손상 입력 재현·보안 침해·데이터 유출을 확정하지 않습니다.

## 2순위 추가 검증 결과

- 프론트엔드 전체 127개와 추가 지도 회귀 검사 2개 통과. lint·타입·빌드 통과.
- 백엔드 전체 98개 통과·PostGIS 모듈 1개 건너뜀. 실제 PostgreSQL/PostGIS 13개 통과.
- 실제 HTTP에서 정상 Origin의 회원가입·로그인, 외부 Origin 차단, API 1 MiB 및 Nginx 2 MiB 상한의 JSON 413, 공통 JSON 404·405를 확인했습니다.
- Vite 개발 프록시를 실제 기동해 원본 Host 보존 후 정상 출처의 요청이 인증 검사까지 도달하는지 확인했습니다.
- 손상 EXIF 두 샘플은 입력 오류로 거부되거나 메타데이터 없는 JPEG로 정제됐고 500은 발생하지 않았습니다.
- Mock의 첫 방문·재방문·중복 보상 방지·수동 방문 자격 전환, 지갑 원장·방문 수, 그룹 삭제 후 소유권·방문 정리를 검사했습니다.
- 그룹 생성·탈퇴 뒤 늦은 조회 결과 폐기, 지갑 재시도 실패 시 영수증 유지, 지도 재시도·중복 팝업 방지를 검사했습니다.
- PR #48의 HTTPS 템플릿은 아직 develop에 없어 병합 시 동일 설정을 반영하고 재검증해야 합니다. [연동 주의사항](REQUEST-SAFETY.md)을 따릅니다.
