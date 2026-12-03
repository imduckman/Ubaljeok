# 업로드 크기 설정

## 사진 크기

- `.env`의 `MAX_UPLOAD_MB`는 1–1024 사이 정수이며 기본값은 15입니다. 단위는 MiB입니다.
- Compose는 같은 값을 API와 Nginx에 전달합니다. Nginx는 multipart 오버헤드 1 MiB를 더한
  상한을 적용하고 실제 파일 크기는 API가 검사합니다.
- Nginx 프론트엔드 빌드에도 같은 값을 넘깁니다. 값을 변경하면 `docker compose up --build -d`로
  프론트엔드 이미지와 API를 함께 갱신합니다. Vite 개발 서버는 `VITE_MAX_UPLOAD_MB`를 같은 값으로 설정합니다.
- Nginx가 먼저 차단해도 `413 FILE_TOO_LARGE` JSON을 반환합니다. 프론트엔드는 중간 프록시가
  HTML 413을 반환하는 경우에도 크기 초과로 분류합니다.
- Nginx 시작 스크립트는 envsubst 전에 상한을 계산합니다. Dockerfile에서 Windows 줄바꿈도 정규화합니다.
