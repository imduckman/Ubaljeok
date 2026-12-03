# 요청·업로드 오류 처리

관련 수정 PR #55·#56·#57·#58·#59의 통합 참고입니다. 기준 develop에 아직 병합되지 않은 설정을 현재 운영 설정으로 간주하지 않습니다.

## Origin

상태 변경 메서드 POST·PUT·PATCH·DELETE는 브라우저의 Origin을 검사합니다.
일치하지 않거나 `null`이면 `403 ORIGIN_NOT_ALLOWED`를 공통 JSON 오류로 반환합니다.
Origin이 없는 CLI·worker는 기존 인증·그룹 권한 검사를 거칩니다. Origin 없이
`Sec-Fetch-Site: cross-site`인 브라우저 요청은 거부합니다. GET 조회의 기존 동작은 유지합니다.

기본 비교 대상은 Host(포트 포함)와 요청 프로토콜입니다. Secure 쿠키 배포에서는 HTTPS를
기준으로 비교합니다. Nginx는 `$http_host`로 공개 포트를 보존합니다.
Vite 개발 프록시도 `changeOrigin: false`로 원본 Host를 유지합니다.
공개 배포나 프록시 구성에서는 `.env`의 `APP_ORIGIN=https://실제도메인`으로 정확한 Origin을
고정하는 것을 권장합니다. 여러 Origin이나 와일드카드는 받지 않습니다.

## 사진 크기

- `.env`의 `MAX_UPLOAD_MB`는 1–1024 사이 정수이며 기본값은 15입니다. 단위는 MiB입니다.
- Compose는 같은 값을 API와 Nginx에 전달합니다. Nginx는 multipart 오버헤드 1 MiB를 더한
  상한을 적용하고 실제 파일 크기는 API가 검사합니다.
- Nginx 프론트엔드 빌드에도 같은 값을 넘깁니다. 값을 변경하면 `docker compose up --build -d`로
  프론트엔드 이미지와 API를 함께 갱신합니다. Vite 개발 서버는 `VITE_MAX_UPLOAD_MB`를 같은 값으로 설정합니다.
- Nginx가 먼저 차단해도 `413 FILE_TOO_LARGE` JSON을 반환합니다. 프론트엔드는 중간 프록시가
  HTML 413을 반환하는 경우에도 크기 초과로 분류합니다.
- Nginx 시작 스크립트는 envsubst 전에 상한을 계산합니다. Dockerfile에서 Windows 줄바꿈도 정규화합니다.

## 오류·입력 계약

- 404는 `NOT_FOUND`, 405는 `METHOD_NOT_ALLOWED`인 공통 `{error:{code,message}}` JSON입니다.
  405의 `Allow` 헤더는 유지합니다.
- 닉네임·그룹 이름·초대 코드는 문자열 공백을 정리한 뒤 길이를 검증합니다.
  공백뿐인 초대 코드는 400 입력 오류이며 그룹 조회로 진행하지 않습니다.
- 사진 응답은 권한 확인 후 `Cache-Control: private, no-store`로 제공합니다.
- EXIF 오프셋 끝의 NUL을 제거하고 Pillow의 손상 입력 구문·값·EOF 오류를 처리합니다.
  복구 가능한 JPEG는 메타데이터를 제거해 저장하고 위치를 읽지 못하면 기존 수동 선택 계약을 따릅니다.
- 멱등성 키는 사용자·그룹·동작 범위입니다. API.md의 재시도 규칙을 따르며 다른 DB 오류를 일괄 409로 바꾸지 않습니다.

## 연결된 후속 PR

PR #48의 HTTPS Nginx 템플릿은 아직 develop에 없습니다. 통합 시 이 브랜치의
업로드 상한 변수·413 JSON·Host 전달 설정을 HTTPS 템플릿에도 적용하고,
APP_ORIGIN·Secure 쿠키와 함께 재검증해야 합니다. 실제 외부 배포는 별도 작업입니다.
