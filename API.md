# API 계약 초안

> 인증·그룹·동네·사진·방문의 현재 응답은 이 문서에 정리한다. 데이터 제약은 [ERD](./docs/ERD.md), 후속 계약은 [MVP 개발 가이드](./docs/MVP-IMPLEMENTATION.md)를 따른다.

## 공통

### 기본 규칙
- Base URL: `/api` (nginx가 `/api/`를 떼고 api 서비스로 전달)
- 요청·응답 형식: `application/json` (사진 업로드만 `multipart/form-data`)
- 삭제 성공의 `204` 응답에는 본문이 없다.
- **필드 이름은 camelCase** (예: `loginId`, `inviteCode`, `myRole`)
- 시각: ISO 8601, 한국 시간 오프셋 포함 (예: `2026-11-14T20:30:00+09:00`)
- 날짜: `YYYY-MM-DD` (KST 기준)

### 인증
- **서버 세션 + HttpOnly 쿠키** (JWT 사용 안 함)
- 로그인 성공 시 `Set-Cookie: session=<토큰>; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800`(7일) 발급
- 프론트는 토큰을 따로 저장하지 않고, 같은 도메인으로 요청하면 쿠키가 자동 전송됨
- Docker의 Nginx 이미지는 실제 API 모드로 빌드합니다. Vite 개발 서버에서는 `VITE_USE_MOCK=false`로 실행하면 `/api`를 기본 `http://localhost`의 Nginx로 프록시합니다. Nginx 주소가 다르면 `UBALJEOK_API_PROXY_TARGET`으로 지정합니다.
- 🔒 표시 API는 로그인 필요. 쿠키가 없거나 만료되면 `401 UNAUTHORIZED`
- 상태 변경 요청의 Origin이 공개 주소와 다르거나 `null`이면 `403 ORIGIN_NOT_ALLOWED`. Origin 없는 CLI는 기존 인증을 따른다. 공개 주소와 업로드 상한 설정은 [요청 안전 설정](./docs/REQUEST-ORIGIN.md)을 참고한다.

### 그룹 권한
- 그룹 데이터를 다루는 API는 서버가 **요청자가 그 그룹 멤버인지** 확인
- 멤버가 아니면 `403 NOT_GROUP_MEMBER` (다른 그룹의 사진·방문·지갑 접근 차단)

### 에러 응답 형식
```json
{
  "error": {
    "code": "NOT_GROUP_MEMBER",
    "message": "이 그룹의 멤버만 볼 수 있어요."
  }
}
```
- 화면 분기는 `code`로 한다. `message`는 해요체 안내 문구라 그대로 보여 줘도 된다.

| 상태 코드 | 의미 | code |
| --- | --- | --- |
| 400 | 입력값 오류 | `VALIDATION_ERROR` |
| 401 | 로그인 필요 / 로그인 실패 | `UNAUTHORIZED`, `INVALID_CREDENTIALS` |
| 403 | 권한 없음 | `NOT_GROUP_MEMBER`, `NOT_GROUP_OWNER`, `ORIGIN_NOT_ALLOWED` |
| 404 | 대상 없음 | `NOT_FOUND`, `INVITE_NOT_FOUND` |
| 405 | 지원하지 않는 메서드 (`Allow` 헤더 유지) | `METHOD_NOT_ALLOWED` |
| 409 | 중복·충돌 | `LOGIN_ID_TAKEN`, `ALREADY_MEMBER`, `GROUP_FULL`, `DUPLICATE_PHOTO` |
| 413 | 파일이 너무 큼 | `FILE_TOO_LARGE` |
| 415 | 지원하지 않는 형식 | `UNSUPPORTED_FORMAT` |
| 422 | 처리할 수 없는 내용 | `REGION_REQUIRED`, `UNKNOWN_REGION`, `OUT_OF_SUPPORTED_AREA` |
| 503 | 그룹 파일 정리 재시도 필요 | `GROUP_DELETE_INCOMPLETE` |

---

## Health Check

### `GET /api/health`
**Response 200**
```json
{ "status": "ok" }
```

---

## 인증 ✅

### ★ `POST /api/auth/signup`
회원가입

**Request**
```json
{
  "loginId": "seungmin",
  "password": "password1234",
  "nickname": "승민"
}
```
| 필드 | 규칙 |
| --- | --- |
| `loginId` | 영문 소문자·숫자 4–30자 |
| `password` | 8–128자 |
| `nickname` | 1–30자 (앞뒤 공백 제거) |

**Response 201**
```json
{
  "user": { "id": 1, "loginId": "seungmin", "nickname": "승민" }
}
```
**Errors**: `400 VALIDATION_ERROR`, `409 LOGIN_ID_TAKEN`

### ★ `POST /api/auth/login`
로그인 (성공 시 세션 쿠키 발급)

**Request**
```json
{ "loginId": "seungmin", "password": "password1234" }
```
**Response 200** + `Set-Cookie: session=...`
```json
{
  "user": { "id": 1, "loginId": "seungmin", "nickname": "승민" }
}
```
**Errors**: `401 INVALID_CREDENTIALS` (아이디가 없는지 비밀번호가 틀린지 구분하지 않음)

### ★ 🔒 `POST /api/auth/logout`
로그아웃 (서버 세션 삭제, 쿠키 만료)

**Response 204** (본문 없음)

### ★ 🔒 `GET /api/auth/me`
현재 로그인한 사용자 확인 (앱 시작 시 로그인 상태 확인용)

**Response 200**
```json
{
  "user": { "id": 1, "loginId": "seungmin", "nickname": "승민" }
}
```
**Errors**: `401 UNAUTHORIZED`

---

## 그룹 ✅

### 그룹 객체 (모든 그룹 API 공통)
그룹 생성·참여·목록·상세는 모두 아래 모양으로 응답한다.
```json
{
  "id": 10,
  "name": "우발적",
  "inviteCode": "K7Q2M9",
  "myRole": "owner",
  "memberCount": 2,
  "members": [
    { "userId": 1, "nickname": "승민", "role": "owner" },
    { "userId": 2, "nickname": "희재", "role": "member" }
  ],
  "visitedRegionCount": 3,
  "walletBalance": 110
}
```
- `myRole`, `role`: `owner`(그룹장) / `member`
- `members`: 참여 순서대로 (그룹장이 첫 번째)
- 초대 코드: **6자리 영문 대문자·숫자** (헷갈리는 `0 O 1 I` 제외), 유효 기간 없음
- 그룹 최대 인원: **6명**
- `visitedRegionCount`: 그룹이 한 번이라도 방문한 동네 수
- `walletBalance`: 그룹 공동 지갑 잔액

### ★ 🔒 `POST /api/groups`
그룹 생성 (만든 사람이 그룹장)

**Request**
```json
{ "name": "우발적" }
```
- `name`: 1–30자
- 초대 코드 생성은 UNIQUE 충돌 시 새 코드로 재시도합니다. 재시도 한도 초과는
  `503 INVITE_CODE_FAILED`이며 잠시 후 그룹 생성을 다시 요청할 수 있습니다.

**Response 201**
```json
{ "group": { ...그룹 객체, "myRole": "owner", "memberCount": 1 } }
```

### ★ 🔒 `POST /api/groups/join`
초대 코드로 그룹 참여

**Request**
```json
{ "inviteCode": "K7Q2M9" }
```
- 소문자·앞뒤 공백이 섞여도 참여됨

**Response 200**
```json
{ "group": { ...그룹 객체, "myRole": "member" } }
```
**Errors**

| 상황 | 응답 |
| --- | --- |
| 맞는 그룹이 없음 | `404 INVITE_NOT_FOUND` |
| 이미 참여함 (그룹장 포함) | `409 ALREADY_MEMBER` |
| 이미 6명 | `409 GROUP_FULL` |

### ★ 🔒 `GET /api/groups`
내가 속한 그룹 목록 (그룹 카드·그룹 전환 화면용). 참여한 순서대로.

**Response 200**
```json
{ "groups": [ 그룹 객체, 그룹 객체 ] }
```

### 🔒 `GET /api/groups/{groupId}`
그룹 상세

**Response 200**
```json
{ "group": 그룹 객체 }
```
**Errors**: `403 NOT_GROUP_MEMBER`, `404 NOT_FOUND`

---

## 그룹 탈퇴와 삭제

### 🔒 `DELETE /api/groups/{groupId}/members/me`

요청한 멤버가 탈퇴한다. 본문 없이 호출하며 성공하면 본문 없는 `204`를 반환한다.
그룹장이 탈퇴하면 남은 멤버 중 가입 시각이 가장 빠른 사람에게 그룹장을 자동 이전한다.
가입 시각이 같으면 사용자 ID가 작은 멤버가 우선한다. 마지막 멤버가 탈퇴하면 그룹을 삭제한다.
남은 멤버가 있는 경우 기존 사진·방문은 그룹에 유지한다.

### 🔒 `DELETE /api/groups/{groupId}`

그룹장만 그룹을 삭제한다. 본문 없이 호출하며 성공하면 본문 없는 `204`를 반환한다.
그룹과 멤버십·사진·방문 및 저장 파일을 모두 삭제한다. 사용자 계정과 공용 행정동은 유지한다.
향후 지갑·코인·거래·건물·랜드마크·영상·작업을 구현할 때 같은 그룹 삭제에 포함한다.
이는 개별 사진 삭제의 방문·거래 보존 정책과 별도로 적용한다.

두 API 모두 `401 UNAUTHORIZED`, `403 NOT_GROUP_MEMBER`, `404 NOT_FOUND`를 사용한다.
그룹 삭제 권한이 없는 멤버에게는 `403 NOT_GROUP_OWNER`를 반환한다.
가입·사진 업로드·탈퇴·삭제는 동일한 그룹 행 잠금으로 조율한다.
권한 이전과 탈퇴 또는 그룹 DB 삭제는 트랜잭션으로 처리한다.

파일 정리 실패 시 `503 GROUP_DELETE_INCOMPLETE`를 반환한다. 이미 그룹 데이터에 대한
접근은 차단되며, 파일 정리 완료까지 임시 삭제 대기 기록을 유지한다. 최초 요청자가 동일한
DELETE를 재시도하면 남은 파일 정리를 이어서 수행한다. `204`는 파일 정리까지 완료됐음을 뜻한다.

## 동네(행정동) ✅

경계 데이터: [vuski/admdongkor](https://github.com/vuski/admdongkor) `ver20261001`의 수원시 행정동 **44개**
(원자료 통계청 SGIS, 공공누리 제1유형 / 가공 데이터 CC BY 4.0). 출처·버전 규칙은 `backend/app/data/README.md`.
`regionCode`는 **행정안전부 10자리 행정동 코드**(`adm_cd2`)를 문자열로 쓴다 (RULES.md 공통 API 규칙).
구현: `backend/app/regions.py` (#9)

### ★ 🔒 `GET /api/regions`
지원 지역의 행정동 목록 (위치 없는 사진의 **수동 동네 선택**용)

**Response 200**
```json
{
  "dataVersion": "ver20261001",
  "regions": [
    { "name": "파장동", "regionCode": "4111156000", "sigunguName": "수원시장안구" }
  ]
}
```
- 지도 경계는 아래 GeoJSON API에서 제공하며 목록과 같은 `dataVersion`을 사용합니다.

### 🔒 `GET /api/regions/geojson`

MapLibre에서 쓰는 수원시 행정동 경계입니다. 응답은 `application/geo+json`의 `FeatureCollection`이며, 각 `properties.regionCode`는 목록의 공통 코드와 일치합니다. 최상위 `dataVersion`과 `dataset`에 경계 버전 및 출처·라이선스 정보를 제공합니다. 두 조회 모두 로그인 세션이 없으면 `401 UNAUTHORIZED`를 반환합니다.

### 서버 위치 판정용 경계 적재
- 같은 GeoJSON 파일을 `python -m app.scripts.load_regions`로 PostGIS `regions` 테이블에 적재한다 (재실행 안전)
- 사진 업로드의 동네 판정은 이 DB 경계로 한다 (`ST_Covers`)

---

## 사진 ✅

### ★ 🔒 `POST /api/photos`
사진 업로드 → 서버가 EXIF를 다시 읽고 동네 판정 → 방문 기록

**Request** (`multipart/form-data`)

| 필드 | 필수 | 설명 |
| --- | --- | --- |
| `groupId` | O | 기록할 그룹 |
| `file` | O | JPEG(`.jpg`·`.jpeg`)·PNG·WebP 정지 사진 |
| `regionCode` | △ | 현재 동네를 자동으로 정할 수 없을 때 직접 고른 동네. GPS로 동네가 하나로 판정되면 무시 |

파일명·MIME만 신뢰하지 않고 서버에서 실제 형식을 확인합니다. HEIC·HEIF·GIF는 지원하지 않습니다.
PNG·WebP도 촬영 정보 추출 후 메타데이터 없는 JPEG로 저장하며, 투명 영역은 흰색으로 합성합니다.
GPS·촬영 정보가 없는 파일은 기존 수동 기록·보상 제외 규칙을 따릅니다.
파일 중복은 기존 원본 바이트 해시로 판정합니다. 형식 변환으로 바이트가 달라져도 같은 그룹·촬영일·동네의 방문과 보상은 중복 생성하지 않습니다.

**수원 밖 사진** — 수원 밖으로 판정된 유효 GPS는 `regionCode`가 있어도 `422 OUT_OF_SUPPORTED_AREA`를 반환하고 저장·방문·보상을 하지 않는다. GPS 없음·경계 후보 중복은 수동 기록을 유지한다. [MVP 개발 명세](./docs/MVP-IMPLEMENTATION.md#3-사진지도)

**처리 순서 (서버)**
1. 그룹 멤버 확인 → 실제 JPEG·PNG·WebP 형식·용량 확인 (움직이는 PNG·WebP는 거부)
2. 원본에서 촬영 시각·GPS 읽기 → PostGIS로 동네 판정
3. 회전 반영·재인코딩, **GPS를 제거한 정제본만 저장**, 원본 폐기
4. (그룹, 촬영일, 동네) 방문에 연결. 없으면 새 방문 생성
5. 보상 대상 여부 판정 (GPS·촬영 시각 유효, 지원 동네 하나, 접수 시각 기준 30일 전부터 +10분까지)

**Response 201**
```json
{
  "photo": {
    "id": 501,
    "takenAt": "2026-11-14T15:20:00+09:00",
    "locationSource": "exif",
    "rewardEligible": true,
    "ineligibleReason": null
  },
  "visit": {
    "id": 77,
    "regionCode": "4111759000",
    "regionName": "영통1동",
    "visitDate": "2026-11-14",
    "rewardEligible": true,
    "isNewVisit": true
  },
  "settlement": { "reward": 100, "tollPaid": 0, "balance": 110 }
}
```
- `locationSource`: `exif`(사진 GPS로 판정) / `manual`(직접 선택)
- `ineligibleReason`: `null` 또는 아래 값

| 값 | 뜻 |
| --- | --- |
| `no_gps` | 사진에 위치 정보가 없음 (직접 고른 동네로 기록) |
| `ambiguous_location` | 동네 경계선 위라 동네를 하나로 정하지 못함 |
| `no_taken_at` | 촬영 시각이 없음 |
| `future_date` | 촬영 시각이 서버 접수 시각보다 10분 넘게 미래 |
| `older_than_30_days` | 업로드 시점 기준 30일보다 오래된 사진 |

- 방문 날짜(`visitDate`): 촬영 시각의 **KST 날짜**. 촬영 시각이 없으면 업로드한 날
- 촬영 시각에 시간대(OffsetTimeOriginal)가 없으면 KST로 처리. +10분은 기기 시계 오차 허용 범위이며 양쪽 시간 경계를 포함한다.
- 같은 (그룹, 날짜, 동네)에 이미 방문이 있으면 그 방문에 사진만 추가 (`isNewVisit: false`)
- 보상 대상이 아닌 방문(수동 등)에 보상 대상 사진이 추가되면 그때 **한 번만** `rewardEligible: true`로 바뀜
- GPS 좌표는 응답으로 돌려주지 않음
- `settlement`: 이번 업로드의 코인 정산. `reward`는 첫 방문 100 / 다른 날 재방문 10 / 그 외 0, `tollPaid`는 다른 그룹 랜드마크에서 낸 통행료(없으면 0), `balance`는 정산 뒤 잔액 (지갑·땅따먹기 절 참고)

**Errors**

| 상황 | 응답 |
| --- | --- |
| 그룹 멤버 아님 | `403 NOT_GROUP_MEMBER` |
| 지원하지 않는 형식·움직이는 이미지·손상된 이미지 | `415 UNSUPPORTED_FORMAT` |
| 15 MiB 초과 (`MAX_UPLOAD_MB`) | `413 FILE_TOO_LARGE` |
| 유효한 GPS가 수원시 밖 (`regionCode`가 있어도 거절, 저장 안 함) | `422 OUT_OF_SUPPORTED_AREA` |
| GPS 없음·경계선 위인데 `regionCode`도 없음 | `422 REGION_REQUIRED` |
| `regionCode`가 지원하는 동네가 아님 | `422 UNKNOWN_REGION` |
| 같은 그룹에 같은 사진 재업로드 | `409 DUPLICATE_PHOTO` |

### 🔒 `GET /api/photos/{photoId}/file`
정제된 사진 파일 받기 (그룹 권한 확인 후 `image/jpeg` 반환. 공개 정적 경로 없음)

**Errors**: `403 NOT_GROUP_MEMBER`, `404 NOT_FOUND`

---

## 방문·지도 ✅

### ★ 🔒 `GET /api/visits/map?groupId={groupId}`
그룹의 동네별 방문 농도 (지도 색칠용)

**Response 200**
```json
{
  "groupId": 10,
  "dataVersion": "ver20261001",
  "regions": [
    { "regionCode": "4111759000", "visitCount": 3, "level": 3 },
    { "regionCode": "4111760000", "visitCount": 1, "level": 1 }
  ]
}
```
- 방문 기록이 있는 동네만 포함
- `visitCount`: 방문 횟수 (같은 날 같은 동네는 1회)
- `level`: 1회 → 1 / 2회 → 2 / 3–4회 → 3 / 5–9회 → 4 / 10회 이상 → 5 (`docs/UI-STYLEGUIDE.md`의 `--visit-1`~`--visit-5`)

### 🔒 `GET /api/visits/regions/{regionCode}?groupId={groupId}`
동네 상세: 그 동네 방문 날짜별 사진 목록

**Response 200**
```json
{
  "region": { "regionCode": "4111759000", "name": "영통1동" },
  "visitCount": 3,
  "visits": [
    {
      "id": 77,
      "visitDate": "2026-11-14",
      "rewardEligible": true,
      "photos": [
        { "id": 501, "takenAt": "2026-11-14T15:20:00+09:00", "fileUrl": "/api/photos/501/file" }
      ]
    }
  ]
}
```
- 방문은 최신 날짜부터
- **Errors**: `403 NOT_GROUP_MEMBER`, `404 NOT_FOUND`(그룹 또는 동네 없음)

---

## 지갑 ✅

### 🔒 `GET /api/groups/{groupId}/wallet?cursor=&limit=`
그룹 공동 지갑 잔액과 거래 내역 (최신순)

**Response 200**
```json
{
  "balance": 110,
  "transactions": [
    { "id": 2, "type": "revisit", "amount": 10, "regionCode": "4111156000", "createdAt": "2026-11-28T23:40:00+09:00" },
    { "id": 1, "type": "first_visit", "amount": 100, "regionCode": "4111156000", "createdAt": "2026-11-27T15:20:00+09:00" }
  ],
  "nextCursor": null
}
```
- `type`: `first_visit` / `revisit` / `purchase` / `upgrade` / `toll_paid` / `toll_received`
- `amount`: 들어오면 양수, 나가면 음수
- 페이지: `limit` 기본 20, 최대 50. 다음 페이지는 `cursor=nextCursor`, 마지막은 `nextCursor: null`
- **Errors**: `400 VALIDATION_ERROR`(잘못된 cursor·limit), `403 NOT_GROUP_MEMBER`, `404 NOT_FOUND`

### 보상 규칙
- 지갑은 0에서 시작 (그룹 생성 시 자동 생성)
- 같은 그룹·동네에서 처음 보상 대상이 된 방문 **+100**, 이후 다른 날의 보상 대상 방문 **+10**
- 방문이 보상 대상이 되는 순간 **한 번만** 정산 (수동 방문에 유효 사진이 추가될 때 포함). 같은 방문에 사진을 더 올리면 0
- 잔액 변경과 거래 기록은 사진 저장과 같은 트랜잭션. 방문당 보상 1회는 원장 키(`reward:visit:{visitId}`) UNIQUE로 보장
- 마이그레이션 `0004_wallets`가 기존 보상 대상 방문을 그룹·동네별 `eligible_at` 순으로 한 번 정산 (재실행해도 추가 지급 없음, 통행료 소급 없음)

## 땅따먹기 ✅

### 🔒 `GET /api/game/properties?groupId=`
모든 그룹의 동네 소유권 (지도의 건물·랜드마크 아이콘은 전역 소유자를 표시). `groupId` 그룹의 멤버여야 조회 가능.
```json
{
  "properties": [
    { "regionCode": "4111156000", "ownerGroupId": 10, "ownerGroupName": "우발적", "level": "landmark" }
  ]
}
```

### 🔒 `POST /api/game/buildings/purchase` → 201
### 🔒 `POST /api/game/buildings/upgrade` → 200
**Request** (선택 헤더 `Idempotency-Key: <UUID>`)
```json
{ "groupId": 10, "regionCode": "4111156000" }
```
**Response**
```json
{
  "property": { "regionCode": "4111156000", "ownerGroupId": 10, "ownerGroupName": "우발적", "level": "building" },
  "walletBalance": 20,
  "transactionId": 15
}
```
- 구매: **그룹장**만, 그 동네에 **보상 대상 방문**이 있어야 함, **100코인**. 동네당 소유 그룹 하나
- 업그레이드: 소유 그룹의 **그룹장**만, 건물 → 랜드마크 한 번, **80코인**
- `Idempotency-Key`: 사용자·그룹·동작별로 구분한다. 같은 범위의 같은 키·같은 본문이면 처음 응답을 그대로 다시 준다(코인은 한 번만 차감). 같은 범위의 같은 키에 다른 본문이면 409 `IDEMPOTENCY_CONFLICT`. 키 UNIQUE 충돌 뒤 성공 응답을 아직 조회할 수 없으면 409 `REQUEST_IN_PROGRESS`이며 같은 키로 다시 시도한다. 다른 DB 무결성 오류를 이 코드로 숨기지 않는다.

| 상황 | 응답 |
| --- | --- |
| 그룹장이 아님 | `403 NOT_GROUP_OWNER` |
| 그룹 멤버가 아님 | `403 NOT_GROUP_MEMBER` |
| 지원하지 않는 동네 | `422 UNKNOWN_REGION` |
| 보상 대상 방문 없음 | `422 VISIT_REQUIRED` |
| 이미 주인이 있음 (구매) | `409 REGION_ALREADY_OWNED` |
| 우리 건물이 아님 / 이미 랜드마크 (업그레이드) | `409 BUILDING_NOT_OWNED` / `409 ALREADY_LANDMARK` |
| 코인 부족 | `409 INSUFFICIENT_COINS` |
| 같은 키에 다른 본문 | `409 IDEMPOTENCY_CONFLICT` |
| 키가 UUID가 아님 | `400 VALIDATION_ERROR` |

### 통행료
- 게임 쓰기는 공통 PostgreSQL 트랜잭션 advisory lock을 먼저 획득한 뒤 그룹·소유권·지갑을
  잠근다. 업로드·구매·업그레이드와 그룹 삭제·탈퇴가 같은 잠금을 사용하며, 커밋·롤백 시
  해제한다. 단일 게임판 MVP에서는 서로 다른 그룹의 쓰기도 순차 처리하고 조회는 병렬로 처리한다.
- 다른 그룹의 **랜드마크** 동네에서 방문이 보상 대상이 될 때, 방금 받은 보상을 포함한 잔액에서 `min(잔액, 30)`을 소유 그룹으로 옮김
- 자기 땅·일반 건물·수동 방문·같은 방문 재등록은 0. 지난 방문에는 소급하지 않음
- 원장에 `toll_paid`(−)·`toll_received`(+) 두 줄이 같은 `transfer_id`로 남음
- 소유 그룹이 삭제되면 그 동네는 주인 없음으로 돌아감

## 후속 계약

[MVP 개발 가이드](./docs/MVP-IMPLEMENTATION.md)에 사진 목록·삭제와 영상 일기 요청·상태·저장·재생의 후속 계약을 정리한다. 방문 정산·지갑·구매·업그레이드·통행료는 위 현재 API 절을 따른다. 후속 기능은 구현과 함께 이 문서의 예시 및 테스트를 갱신한다.

## 결정된 사항
- 인증: JWT 대신 **세션 + HttpOnly 쿠키** (기획안 기준)
- 필드 표기: **camelCase**
- 초대 코드: **6자리**, 유효 기간 없음 / 그룹 최대 **6명**
- 행정동 코드: 행정안전부 **10자리**(`adm_cd2`) 문자열
- 사진 용량 상한: **15 MiB** (`MAX_UPLOAD_MB`로 변경 가능)
- 사진의 GPS 좌표는 **DB에도 저장하지 않음** (동네 판정에만 쓰고 버림. 판정 결과인 동네만 저장)

- 기존 사진·방문 API의 `groupId` 전송 위치를 유지한다. 업로드는 multipart body, 방문 조회는 query를 사용한다.

## 영상 일기 (로컬 구현)

실행·비용·제공자 설정은 [사진·AI 영상 인수 안내](./docs/AI-VIDEO.md)를 참고한다. 모든 일반 경로는 세션 인증 및 그룹 멤버 권한을 검사한다.

| 메서드 / 경로 | 요청 | 응답 / 권한 |
| --- | --- | --- |
| GET `/api/photos?groupId=10&limit=20&cursor=50` | limit 1–50, cursor 선택 | 200 `{photos:[{id,takenAt,visitDate,regionCode,regionName,fileUrl}],nextCursor}` |
| GET `/api/diary/config` | 없음 | 200 `{mode:"mock",available:true,externalShareRequired:false,providerLabel:"테스트 편집"}`, 로그인 필요. 키는 반환하지 않음 |
| POST `/api/diary/jobs` | 아래 본문, 필수 `Idempotency-Key: UUID` | 202 `{job}`, 요청자·그룹·키가 같고 본문 동일하면 기존 작업. 다른 본문이면 409 |
| GET `/api/diary/jobs?groupId=10&limit=20&cursor=50` | limit 1–50, cursor 선택 | 200 `{jobs:[job],nextCursor}` |
| GET `/api/diary/jobs/{id}` | 없음 | 200 `{job}` |
| POST `/api/diary/jobs/{id}/resume` | 본문 없음 | 202 `{job}`, 조회·다운로드·편집·큐 실패를 기존 작업으로 재개, 최대 3회 |
| GET `/api/diary/jobs/{id}/file` | Range 선택 | 200 또는 206 `video/mp4`, 잘못된 범위 416. 그룹 멤버만 |
| DELETE `/api/diary/jobs/{id}` | 없음 | 204 본문 없음. 요청자 또는 그룹장만. 진행 중/접수 불명 작업 삭제 불가 |

```json
{
  "groupId":10,"photoIds":[1,2,3],"representativePhotoId":2,
  "style":"cinematic","prompt":"노을 속 청춘 영화처럼",
  "caption":"우리의 하루","music":"off","externalShareAccepted":false
}
```

사진 3–5장, 중복 없음, 대표 사진은 선택 사진 중 하나, 모두 같은 그룹. style은 `drama/animation/cinematic/funny` (기존 `natural`도 호환). prompt·caption은 공백 정리 후 각각 0–200자·0–80자, 생략 시 빈 문자열. music은 `off/default`, 기본 off. 실제 모드는 OpenRouter·Seedance를 사용한다. `externalShareAccepted: true`와 `externalShareScope: "all_photos"`가 모두 있어야 하며, 선택한 사진 전체를 순서대로 참고 이미지로 전송한다. 대표 사진 ID는 화면 표시용이다. 생성된 세로 영상에 선택한 배경음을 적용한다. `caption`은 완성 화면과 영상 목록의 제목으로 사용한다. MP4에는 제목을 합성하지 않는다.

```json
{"job":{"id":1,"groupId":10,"status":"queued","mode":"mock","style":"cinematic","photoIds":[1,2,3],"representativePhotoId":2,"prompt":"노을 속 청춘 영화처럼","caption":"우리의 하루","music":"off","createdAt":"2026-12-02T00:00:00+00:00","updatedAt":"2026-12-02T00:00:00+00:00","errorCode":null,"retryable":false,"retryAfterSeconds":5,"resultUrl":null}}
```

상태 `queued/generating/editing/completed/failed`. 완료 시 resultUrl은 인증을 요구하는 `/api/diary/jobs/{id}/file`. 제공자 ID·비밀키·임시 사진 URL·서명 URL은 반환하지 않는다. Mock 영상은 테스트 배지를 붙인다.

| 상황 | 응답 / 오류 코드 |
| --- | --- |
| 입력 오류 / UUID 헤더 누락·형식 오류 | 422 `INVALID_VIDEO_INPUT` / 400 `VALIDATION_ERROR` |
| 외부 전송 동의 없음 | 422 `VIDEO_CONSENT_REQUIRED` |
| 진행 작업 있음 / 접수 불명 작업 있음 | 409 `VIDEO_JOB_ACTIVE` / `VIDEO_SUBMIT_UNRESOLVED` |
| 같은 키의 본문 충돌 | 409 `IDEMPOTENCY_CONFLICT` |
| 제공자·비용·공개 사진 전달 설정 미완료 | 503 `VIDEO_UNAVAILABLE` |
| 누적 예산 초과 | 429 `VIDEO_BUDGET_LIMIT` |
| 재개 불가 / 아직 미완료 / 삭제 권한 없음 | 409 `VIDEO_NOT_RECOVERABLE` / 409 `VIDEO_NOT_READY` / 403 `NOT_VIDEO_OWNER` |
| 미인증 / 비멤버 / 없는 작업 | 401 `UNAUTHORIZED` / 403 `NOT_GROUP_MEMBER` / 404 `NOT_FOUND` |

worker 오류는 job.errorCode로 기록한다: `QUEUE_UNAVAILABLE`, `PROVIDER_UPLOAD_FAILED`, `PROVIDER_SUBMIT_UNKNOWN`, `PROVIDER_REJECTED`, `PROVIDER_TIMEOUT`, `DOWNLOAD_FAILED`, `EDIT_FAILED`, `VIDEO_UNAVAILABLE`, `INVALID_VIDEO_INPUT`. 공급자 원문·키를 오류 응답이나 로그에 노출하지 않는다.

### 기존 MonoRouter 작업 호환용 임시 입력 경로

`GET /api/diary/provider-input/{jobId}/{expires}/{signature}` → `200 image/jpeg`. 유효한 HMAC 서명·1시간 이내 만료·실제 MonoRouter 작업·generating 상태·접수시각과 만료시각 일치를 모두 검사한다. 세션 쿠키 대신 임시 읽기 권한을 사용하며 **대표 정제 사진 한 장만** 반환한다. 잘못되거나 만료·완료·삭제된 요청은 404. `Cache-Control: no-store`. API 응답이나 접근 로그에 URL을 남기지 않는다. 공개 HTTPS 원점과 서명키가 없으면 실제 MonoRouter 모드를 활성화할 수 없다.
