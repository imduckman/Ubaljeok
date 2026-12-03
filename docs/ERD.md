# ERD와 마이그레이션 현황

> ★는 현재 마이그레이션에 반영된 테이블이다. 지갑·게임·영상의 후속 규칙은 [MVP 개발 가이드](./MVP-IMPLEMENTATION.md)를 따른다.

2026-12-03 `develop`의 `942ce2c` 기준입니다. `video_jobs`·`video_job_photos`는 후속 설계이며 영상 PR 병합 전에는 구현된 테이블로 세지 않습니다.

## 전체 관계도

```mermaid
erDiagram
    users ||--o{ sessions : "로그인"
    users ||--o{ group_members : "가입"
    groups ||--o{ group_members : "멤버"
    users ||--o{ groups : "그룹장"
    groups ||--o{ visits : "방문"
    regions ||--o{ visits : "동네"
    visits ||--o{ photos : "사진 묶음"
    users ||--o{ photos : "업로드"
    groups ||--|| wallets : "공동 지갑"
    groups ||--o{ coin_transactions : "거래"
    regions ||--o| properties : "소유권"
    groups ||--o{ properties : "소유"
    users ||--o{ request_keys : "요청 키"
    groups ||--o{ request_keys : "멱등 응답"
    groups ||--o{ video_jobs : "영상 요청"
    video_jobs ||--o{ video_job_photos : "사용 사진"
    photos ||--o{ video_job_photos : "선택됨"

    users {
        bigint id PK
        varchar login_id UK
        text password_hash
        varchar nickname
        timestamptz created_at
    }
    sessions {
        bigint id PK
        bigint user_id FK
        varchar token_hash UK
        timestamptz created_at
        timestamptz expires_at
    }
    groups {
        bigint id PK
        varchar name
        varchar invite_code UK
        bigint owner_id FK
        timestamptz created_at
    }
    group_members {
        bigint group_id PK, FK
        bigint user_id PK, FK
        varchar role
        timestamptz joined_at
    }
    regions {
        bigint id PK
        varchar region_code UK
        varchar adm_cd
        varchar name
        varchar sigungu_name
        geometry boundary
        varchar data_version
    }
    visits {
        bigint id PK
        bigint group_id FK
        bigint region_id FK
        date visit_date
        boolean reward_eligible
        timestamptz eligible_at
        timestamptz created_at
    }
    photos {
        bigint id PK
        bigint group_id FK
        bigint visit_id FK
        bigint uploader_id FK
        varchar file_path
        varchar original_sha256
        timestamptz taken_at
        varchar location_source
        boolean reward_eligible
        varchar ineligible_reason
        timestamptz created_at
    }
    wallets {
        bigint group_id PK, FK
        int balance
        timestamptz updated_at
    }
    coin_transactions {
        bigint id PK
        bigint group_id FK
        int amount
        varchar tx_type
        bigint visit_id FK
        bigint region_id FK
        bigint counterparty_group_id FK
        varchar idempotency_key UK
        varchar transfer_id
        timestamptz created_at
    }
    properties {
        bigint region_id PK, FK
        bigint owner_group_id FK
        varchar level
        timestamptz purchased_at
        timestamptz upgraded_at
    }
    request_keys {
        bigint id PK
        bigint user_id FK
        bigint group_id FK
        varchar action
        varchar key
        varchar request_hash
        int status_code
        json response
        timestamptz created_at
    }
    group_deletions {
        bigint group_id PK
        bigint requested_by
        json file_paths
    }
    video_jobs {
        bigint id PK
        bigint group_id FK
        bigint requested_by FK
        varchar style
        text prompt
        varchar provider
        varchar provider_job_id
        varchar status
        varchar result_path
        text error_message
        timestamptz created_at
        timestamptz updated_at
    }
    video_job_photos {
        bigint job_id PK, FK
        bigint photo_id PK, FK
        smallint order_no
        boolean is_representative
    }
```

## 테이블별 설명과 제약조건

[0001_auth_groups](../backend/alembic/versions/0001_auth_groups.py)는 users, sessions, groups, group_members를 생성한다. [0002_regions_visits_photos](../backend/alembic/versions/0002_regions_visits_photos.py)는 regions, visits, photos를 생성한다. 조회 API는 GeoJSON 경계 파일을 읽고 방문 판정은 같은 버전의 PostGIS 원본 경계를 사용한다.

[0003_group_deletions](../backend/alembic/versions/0003_group_deletions.py)는 파일 정리 재시도용
`group_deletions`를 생성한다. `group_id`는 PK이며 삭제할 그룹을 참조하는 FK는 두지 않는다.
`requested_by`는 최초 요청자 ID, `file_paths`는 정리할 상대 경로 JSON 목록이다.
그룹 데이터 삭제와 같은 트랜잭션에서 기록하고 파일 정리 완료 시 삭제한다.

[0004_wallets](../backend/alembic/versions/0004_wallets.py)는 wallets·coin_transactions를,
[0005_properties](../backend/alembic/versions/0005_properties.py)는 properties·request_keys와
거래 원장의 통행료 연결 컬럼을 생성한다.

### ★ users (구현) — 계정
| 컬럼 | 타입 | 제약 | 설명 |
| --- | --- | --- | --- |
| id | BIGSERIAL | PK | |
| login_id | VARCHAR(30) | UNIQUE, NOT NULL | 로그인 아이디 |
| password_hash | TEXT | NOT NULL | 비밀번호 원문은 저장하지 않음 |
| nickname | VARCHAR(30) | NOT NULL | 화면 표시 이름 |
| created_at | TIMESTAMPTZ | NOT NULL, DEFAULT now() | |

### ★ sessions (구현) — 로그인 상태 (서버 세션 + HttpOnly 쿠키)
| 컬럼 | 타입 | 제약 | 설명 |
| --- | --- | --- | --- |
| id | BIGSERIAL | PK | |
| user_id | BIGINT | FK → users, NOT NULL, ON DELETE CASCADE | |
| token_hash | VARCHAR(64) | UNIQUE, NOT NULL | 쿠키 토큰의 해시만 저장 |
| created_at | TIMESTAMPTZ | NOT NULL | |
| expires_at | TIMESTAMPTZ | NOT NULL | 기본 만료 기간 7일. SESSION_TTL_DAYS로 설정 |

### ★ groups (구현) — 친구 그룹
| 컬럼 | 타입 | 제약 | 설명 |
| --- | --- | --- | --- |
| id | BIGSERIAL | PK | |
| name | VARCHAR(30) | NOT NULL | |
| invite_code | VARCHAR(12) | UNIQUE, NOT NULL | 초대 코드 |
| owner_id | BIGINT | FK → users, NOT NULL | 그룹장 (구매·업그레이드 권한) |
| created_at | TIMESTAMPTZ | NOT NULL | |

### ★ group_members (구현) — 그룹 소속
| 컬럼 | 타입 | 제약 | 설명 |
| --- | --- | --- | --- |
| group_id | BIGINT | PK, FK → groups | |
| user_id | BIGINT | PK, FK → users | |
| role | VARCHAR(10) | CHECK (role IN ('owner','member')) | |
| joined_at | TIMESTAMPTZ | NOT NULL | |

- 복합 PK (group_id, user_id) → **같은 그룹 중복 가입 방지**
- 모든 그룹 데이터 API는 "요청자가 이 그룹의 멤버인가"를 이 테이블로 확인 → **타 그룹 접근 차단**

### ★ regions — 행정동 (수원시 1차)
| 컬럼 | 타입 | 제약 | 설명 |
| --- | --- | --- | --- |
| id | BIGSERIAL | PK | |
| region_code | VARCHAR(10) | UNIQUE, NOT NULL | 행정안전부 `adm_cd2` 10자리 문자열. 공개 API 필드는 `regionCode` |
| adm_cd | VARCHAR(8) | NOT NULL | 통계청 코드. 원본 자료 대조에 사용 |
| name | VARCHAR(30) | NOT NULL | 예: 영통1동 |
| sigungu_name | VARCHAR(30) | NOT NULL | 예: 수원시 영통구 |
| boundary | geometry(MultiPolygon, 4326) | NOT NULL, GIST 인덱스 | 위치 판정용 원본 경계 |
| data_version | VARCHAR(20) | NOT NULL | 경계 데이터 버전 (화면용 경계와 일치시킴) |

- 서버 PostGIS의 `ST_Covers`로 경계선을 포함해 판정한다. 후보 하나면 확정하고 후보가 둘 이상이면 수동 기록을 허용한다. 유효 GPS의 후보 0개는 후속 계약에서 `OUT_OF_SUPPORTED_AREA`로 처리한다.

### ★ visits — 방문 (그룹·날짜·동네 단위)
| 컬럼 | 타입 | 제약 | 설명 |
| --- | --- | --- | --- |
| id | BIGSERIAL | PK | |
| group_id | BIGINT | FK → groups, NOT NULL | |
| region_id | BIGINT | FK → regions, NOT NULL | |
| visit_date | DATE | NOT NULL | KST 기준 촬영일 |
| reward_eligible | BOOLEAN | NOT NULL, DEFAULT false | 보상 대상 방문 여부 |
| eligible_at | TIMESTAMPTZ | NULL | 보상 대상으로 처음 인정된 시각 (첫 방문 판정 순서) |
| created_at | TIMESTAMPTZ | NOT NULL | |

- **UNIQUE (group_id, visit_date, region_id)** → 같은 그룹·같은 날·같은 동네는 사진이 여러 장이어도 방문 1회
- 수동 방문은 reward_eligible = false로 시작, 유효 사진이 추가되면 **한 번만** true로 전환
- 방문 농도(1 / 2 / 3–4 / 5–9 / 10+)는 그룹·동네별 COUNT로 계산

### ★ photos — 정제된 사진
| 컬럼 | 타입 | 제약 | 설명 |
| --- | --- | --- | --- |
| id | BIGSERIAL | PK | |
| group_id | BIGINT | FK → groups, NOT NULL | |
| visit_id | BIGINT | FK → visits, NOT NULL | |
| uploader_id | BIGINT | FK → users, NOT NULL | |
| file_path | VARCHAR(255) | NOT NULL | media_data 볼륨 내 정제본 경로 (GPS 제거됨) |
| original_sha256 | VARCHAR(64) | NOT NULL | 원본 해시 (원본 파일은 폐기) |
| taken_at | TIMESTAMPTZ | NULL | EXIF 촬영 시각, 없으면 NULL |
| location_source | VARCHAR(10) | CHECK IN ('exif','manual') | |
| reward_eligible | BOOLEAN | NOT NULL | 이 사진이 보상 근거가 되는지 |
| ineligible_reason | VARCHAR(30) | NULL | 예: `no_gps`, `ambiguous_location`, `no_taken_at`, `future_date`, `older_than_30_days`. 기존 수원 밖 수동 기록은 `out_of_area`를 보존 |
| created_at | TIMESTAMPTZ | NOT NULL | |

- **UNIQUE (group_id, original_sha256)** → 같은 사진 재업로드로 중복 집계 방지

### ★ wallets (구현) — 그룹 공동 지갑
| 컬럼 | 타입 | 제약 | 설명 |
| --- | --- | --- | --- |
| group_id | BIGINT | PK, FK → groups | 그룹당 지갑 1개 |
| balance | INT | NOT NULL, DEFAULT 0, **CHECK (balance >= 0)** | 잔액 음수 금지 |
| updated_at | TIMESTAMPTZ | NOT NULL | |

### ★ coin_transactions (구현) — 거래 원장
| 컬럼 | 타입 | 제약 | 설명 |
| --- | --- | --- | --- |
| id | BIGSERIAL | PK | |
| group_id | BIGINT | FK → groups, NOT NULL | 이 거래의 지갑 주인 |
| amount | INT | NOT NULL, CHECK (amount <> 0) | +입금 / −출금 |
| tx_type | VARCHAR(20) | CHECK IN ('first_visit','revisit','purchase','upgrade','toll_paid','toll_received') | |
| visit_id | BIGINT | FK → visits, NULL | 방문 보상·통행료 근거 |
| region_id | BIGINT | FK → regions, NULL | 구매·업그레이드·통행료 대상 동네 |
| counterparty_group_id | BIGINT | FK → groups, NULL | 통행료 상대 그룹 |
| idempotency_key | VARCHAR(80) | UNIQUE, NOT NULL | 예: `reward:visit:123` → 중복 보상 방지 |
| transfer_id | VARCHAR(36) | NULL | UUID 문자열로 통행료 입금·출금 거래를 같은 키로 연결 |
| created_at | TIMESTAMPTZ | NOT NULL | |

- 통행료 입출금·잔액·방문 자격 전환은 하나의 트랜잭션에서 갱신한다. 방문별 보상과 통행료 방향을 키로 중복을 방지한다. 통행료 출금액과 입금액은 동일하다.
- 그룹이 유지되는 동안 거래를 임의로 고치지 않는다. 그룹 삭제 시 해당 그룹의 원장은 CASCADE로 삭제하며, 다른 그룹의 거래에 있는 상대 그룹 참조는 SET NULL로 남긴다.

### ★ properties (구현) — 동네 소유권
| 컬럼 | 타입 | 제약 | 설명 |
| --- | --- | --- | --- |
| region_id | BIGINT | PK, FK → regions | PK라서 **동네당 소유 그룹은 하나** |
| owner_group_id | BIGINT | FK → groups, NOT NULL | |
| level | VARCHAR(10) | CHECK IN ('building','landmark') | 건물 100 → 랜드마크 업그레이드 80 |
| purchased_at | TIMESTAMPTZ | NOT NULL | |
| upgraded_at | TIMESTAMPTZ | NULL | |

- 동시 구매 시 PK 충돌로 한 그룹만 성공

### ★ request_keys (구현) — 멱등 요청 응답

| 컬럼 | 타입 | 제약 | 설명 |
| --- | --- | --- | --- |
| id | BIGSERIAL | PK | |
| user_id | BIGINT | FK → users, NOT NULL, ON DELETE CASCADE | 요청자 |
| group_id | BIGINT | FK → groups, NOT NULL, ON DELETE CASCADE | 그룹 |
| action | VARCHAR(30) | NOT NULL | 구매·업그레이드 구분 |
| key | VARCHAR(36) | NOT NULL | 요청 UUID 문자열 |
| request_hash | VARCHAR(64) | NOT NULL | 요청 본문 해시 |
| status_code | INT | NOT NULL | 최초 성공 상태 코드 |
| response | JSON | NOT NULL | 최초 성공 응답 |
| created_at | TIMESTAMPTZ | NOT NULL, DEFAULT now() | |

UNIQUE(user_id, group_id, action, key). 같은 범위·키·본문은 저장한 응답을 재사용한다.

### ★ group_deletions (구현) — 파일 삭제 재시도

| 컬럼 | 타입 | 제약 | 설명 |
| --- | --- | --- | --- |
| group_id | BIGINT | PK, FK 없음 | 삭제된 그룹의 식별자 |
| requested_by | BIGINT | NOT NULL, FK 없음 | 최초 삭제 요청자 |
| file_paths | JSON | NOT NULL | 정리할 미디어 상대 경로 목록 |

그룹 행을 삭제한 뒤에도 재시도 기록이 남아야 하므로 그룹 FK를 두지 않는다.

### video_jobs — 영상 생성 작업
| 컬럼 | 타입 | 제약 | 설명 |
| --- | --- | --- | --- |
| id | BIGSERIAL | PK | |
| group_id | BIGINT | FK → groups, NOT NULL | |
| requested_by | BIGINT | FK → users, NOT NULL | |
| style | VARCHAR(10) | CHECK IN ('cinematic','animation','natural','funny') | 영화처럼/애니처럼/자연스럽게/웃기게 |
| prompt | TEXT | NULL | |
| provider | VARCHAR(20) | NOT NULL | 실제 제공자 또는 'mock' |
| provider_job_id | VARCHAR(100) | NULL | 제출 직후 저장 → 재시작 시 조회 우선, 중복 과금 방지 |
| status | VARCHAR(12) | CHECK IN ('queued','generating','editing','completed','failed') | |
| result_path | VARCHAR(255) | NULL | 완성 영상 경로 |
| error_message | TEXT | NULL | |
| created_at / updated_at | TIMESTAMPTZ | NOT NULL | |

### video_job_photos — 영상에 쓰인 사진
| 컬럼 | 타입 | 제약 | 설명 |
| --- | --- | --- | --- |
| job_id | BIGINT | PK, FK → video_jobs | |
| photo_id | BIGINT | PK, FK → photos | |
| order_no | SMALLINT | NOT NULL, CHECK (order_no BETWEEN 1 AND 5) | |
| is_representative | BOOLEAN | NOT NULL | AI 클립을 만들 대표 사진 |

- UNIQUE (job_id, order_no)
- 대표 사진은 작업당 1장: `CREATE UNIQUE INDEX ... ON video_job_photos (job_id) WHERE is_representative`

## 후속 마이그레이션 제약

- GPS 좌표는 위치 판정에만 사용한다. 사진 정제본·DB·로그에 좌표를 남기지 않는다.
- 사진과 영상은 `deleted_at`으로 파일 노출을 차단한 뒤 바이트를 정리한다. 원본 해시·방문·거래·소유권·이미 저장한 독립 영상은 보존한다.
- 사진과 방문의 그룹, 영상 작업과 선택 사진의 그룹 일치를 DB 제약으로 보장한다. 작업 생성 트랜잭션에서 유효한 사진 3–5장과 대표 1장을 검증한다.
- 영상 작업에는 `mode`, `caption`, `music`, `error_code`, `retryable`, `retry_after_seconds`와 제공자 상태 복구에 필요한 정보를 저장한다. 그룹당 활성 작업 1개를 보장한다.
