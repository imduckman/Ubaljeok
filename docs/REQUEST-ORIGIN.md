# 상태 변경 요청 Origin 검증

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
