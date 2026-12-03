# 로컬 영상 구현 검증 기록

- 기준: develop `bbba080` / 기능 브랜치 `feature/photo-ai/video-pipeline`
- 날짜: 2026-12-02
- 상태: 로컬 변경. 커밋·Push·PR·배포 없음. 실제 공급자 키 발급·유료 호출 없음.

| 검사 | 결과 |
| --- | --- |
| Python 3.12: 전체 backend + worker pytest | 114 passed. AnyIO 기존 폐기 예정 API 경고 1개 |
| Frontend lint | 통과 |
| Frontend Vitest | 23 files / 113 tests passed |
| Frontend production build | 통과. 기존 지도 포함 번들 500kB 경고 유지 |
| Compose 5개 상시 서비스 + 일회성 migrate | Nginx·API·PostGIS·Redis·worker 기동, migrate 종료 0 |
| 실제 PostgreSQL migration | 0006 적용, 영상 모델·테이블 비교 차이 없음 |
| 전체 Alembic autogenerate check | 기존 PostGIS 확장 자동 테이블·ORM 미정의 regions.boundary 때문에 차이 보고. 이 작업에서 확장 테이블 제거·스키마 변경하지 않음 |
| 컨테이너 Mock 왕복 | 회원가입 → 사진 3장 → DB·RQ → FFmpeg → 9초 MP4 완료 |
| 재생·권한 | Range 206 / 64 bytes, 익명 접근 401. 브라우저 720×1280·9초 재생, readyState 4, error 없음 |
| 중복 요청 | 같은 요청 키가 같은 작업 ID 반환 |
| 재시작 유지 | API·worker·Redis 재시작 후 기존 작업·MP4 Range 재생 유지 |
| HTTP Mock | Higgsfield / MonoRouter 요청·인증·중복 방지·상태·결과 다운로드. 키가 결과 CDN으로 전달되지 않음 |
| 입력 공개 범위 | 서명 위조·만료·다른 만료시각·완료 후 접근 차단, JPEG EXIF 없음 |
| 장애 복구 | 생성 POST 결과 불명 상태를 worker 재시작 후 재제출하지 않음 |
| 공백 검사 | git diff --check 통과 |

실제 제공자 검증 결과는 OpenRouter 단독 테스트와 앱 전체 테스트를 구분한다. MonoRouter 직접 연동과 공개 HTTPS 경로에서의 실제 공급자 접근은 미검증이다. 테스트 MP4는 정지 사진을 편집한 Mock이며 AI 결과가 아니다.

로컬 컨테이너는 `ubaljeok-ai-work` 프로젝트명, 포트 18880, 별도 볼륨을 사용한다. 다른 개발 환경과 섞이지 않는다. 종료하려면 동일 Compose 파일·프로젝트명으로 `down`(볼륨 삭제 옵션 없이)을 사용한다.

OpenRouter 추가 검증에서 $15 비갱신 키만 제출하고 무제한·한도 초과·갱신형 키는 API 요청 전에 차단하는 동작과, 외부 영상 URL에 인증 헤더를 보내지 않는 동작도 확인했다.

OpenRouter 실제 확인 결과: 공개 URL 없이 합성 JPEG를 직접 첨부해 Seedance 2.0 Fast에서 4초 영상을 받았다. 제공자 보고 비용은 $0.2273264였다. 로컬 Compose의 인증된 설정 응답에서 실제 모드와 OpenRouter 표시를 확인했다. 앱에서 다시 생성하면 추가 과금이 발생하므로 같은 검증에서 두 번째 생성은 요청하지 않았다.

네 스타일의 편집도 동일한 합성 JPEG와 기존 4초 클립을 입력으로 주어 확인했다. 드라마 9.43초, 애니 6.97초, 영화 8.03초, 코미디 5.20초이며 모두 720×1280 MP4로 인코딩됐다. 이 검사는 스타일별 생성 지시를 Seedance에 다시 제출하지 않았다.
