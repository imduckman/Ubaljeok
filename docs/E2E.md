# 실제 API 브라우저 검사

Playwright는 `e2e/` 패키지로 분리하고 버전과 잠금 파일을 고정합니다.
기존 프론트엔드 빌드 의존성에는 추가하지 않습니다. Node.js 22와 Docker Compose를 사용합니다.
검사는 실제 DB를 변경하므로 운영 서버 대신 전용 Compose 프로젝트에서 실행합니다.

## 로컬 실행

저장소 루트에서 `.env.example`을 `.env`로 준비한 뒤 실행합니다.
아래는 PowerShell 예시입니다. `generated.json`은 매번 새로 만들고 Git에 올리지 않습니다.

```powershell
$env:NGINX_PORT = '18080'
docker compose -p ubaljeok-e2e up --build -d --wait --wait-timeout 120
New-Item -ItemType Directory -Force e2e/fixtures | Out-Null
Get-Content -Raw e2e/create_fixture.py | docker compose -p ubaljeok-e2e exec -T api python - | Set-Content -Encoding utf8 e2e/fixtures/generated.json
cd e2e
npm ci
npx playwright install chromium
$env:E2E_BASE_URL = 'http://localhost:18080'
npm test
```

설치된 Edge를 사용하려면 `E2E_BROWSER_PATH`에 실행 파일의 절대 경로를 지정합니다.
테스트 전용 인증서가 필요한 HTTPS 환경에서는 신뢰 저장소를 구성합니다. 운영 인증서 오류를
무시하는 옵션을 기본값으로 사용하지 않습니다.

## 확인 범위

- 화면에서 회원가입·로그아웃·로그인·그룹 생성·EXIF JPEG 업로드·건물 구매를 수행합니다.
- 행정동 내부 지점과 최근 촬영일을 가진 합성 사진을 만듭니다. 개인 사진과 유료 AI는 사용하지 않습니다.
- 실제 API의 업로드 `201`, 보상 100코인, 방문 1회와 건물 구매 후 잔액 0을 대조합니다.
- 지도 canvas, 지갑 표시, 새로고침 후 건물 아이콘과 잔액을 확인합니다.
- Playwright HTML 결과와 실패 시 화면·trace를 남깁니다. 생성 계정·그룹은 전용 볼륨에 남습니다.
  다시 실행하기 전 fixture를 새로 생성하면 소유되지 않은 다른 동네를 선택합니다.
- `.github/workflows/e2e.yml`은 같은 흐름을 Linux Chromium과 새 Compose 볼륨에서 실행합니다.
  로컬 통과와 GitHub Actions 통과는 구분해 기록합니다.

테스트가 끝난 전용 프로젝트만 정리할 때 저장소 루트에서
`docker compose -p ubaljeok-e2e down --volumes`를 실행합니다.
이 명령은 해당 프로젝트의 테스트 데이터도 삭제합니다.
