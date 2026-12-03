# 사진·AI 영상 담당 인수 안내

현재 작업은 `develop` 기반 `feature/photo-ai/video-pipeline`의 로컬 변경이다. GitHub Push·PR·배포·실제 유료 생성은 실행하지 않았다. 영상 API 키가 없으며 실제 생성 1건당 비용도 미확정이다.

## 구현 범위

- 기존 서버의 JPEG 업로드·EXIF 추출·GPS 제거 저장을 재사용한다. 별도 원본 사진 저장소를 추가하지 않았다.
- `/diary`: 그룹 사진 3–5장 선택, 순서·대표 사진·스타일·프롬프트·영상 제목·배경음, 동의, 작업 상태, 재개, 그룹 내 영상 재생·삭제.
- DB 작업 원장 → Redis/RQ → 제공자 상태 조회 → FFmpeg → 공유 볼륨에 MP4 저장. DB 마이그레이션 `0006_video_jobs`.
- Mock은 정지 사진 편집 영상이며 UI에 **테스트 영상**으로 표시한다. AI가 만든 영상이라고 표시하지 않는다. API 키 없이 실제 MP4·배경음·재생까지 점검할 수 있다.
- 새 실제 작업은 OpenRouter·Seedance로 선택 사진 전체를 순서대로 참고하는 세로 15초 영상 한 편을 요청한다. 기존 작업은 당시 적용한 전송 범위를 보존한다.
- 출력: 720×1280 / 30fps / H.264 / yuv420p / MP4 faststart, 배경음 선택 시 AAC. 제공자 음성은 사용하지 않는다. 기본 배경음은 직접 합성한 단순 테스트 음이다. 상업 음원은 포함하지 않는다.

## 기본 실행: 비용 없는 테스트

```bash
cp .env.example .env
# 필요 시 NGINX_PORT=18880으로 변경
# VIDEO_PROVIDER=mock, VIDEO_REAL_ENABLED=false 유지
# 일반 Linux/Intel
docker compose up -d --build
# Apple Silicon: postgis 이미지에 ARM64 배포본이 없어 해당 서비스만 에뮬레이션
docker compose -f compose.yaml -f compose.arm64.yaml up -d --build
```

두 명령 중 환경에 맞는 하나만 실행한다. 브라우저 로그인 → 그룹 만들기 → 서로 다른 JPEG 3–5장 올리기 → `영상 일기` 탭에서 생성한다. 촬영 위치가 없는 테스트 사진은 동네를 직접 고르면 된다. 그룹 사진이 없으면 선택 화면도 비어 있다. Vite 단독 실행은 기본 브라우저 Mock이라 실제 영상 요청이 비활성화된다. Compose의 Nginx 빌드는 실제 API 연결이다.

API와 worker는 같은 `media_data` 볼륨, 같은 DB·Redis·영상 설정을 사용한다. DB·Redis·사진·영상은 컨테이너 재시작 후에도 유지된다. `down -v`는 데이터를 지우므로 평소에는 사용하지 않는다.

## 기존 작업 호환용 MonoRouter 연결

2026-12-02 공식 MonoRouter 로그인 화면 Docs에서 확인했다. MonoGPT 웹 스튜디오와 API를 구분한다. MonoRouter API 사용량은 MonoGPT 크레딧으로 관리된다. 계정별 API 모델 허용·플랜·차감 단가는 실제 발급 화면과 사용 통계에서 확인해야 한다. 보유 크레딧을 원화로 간주하거나 생성 가능 편수를 추산하지 않는다.

| 항목 | 구현 값 / 필요한 설정 |
| --- | --- |
| 제공자 | `VIDEO_PROVIDER=monorouter` |
| 키 | `MONOROUTER_API_KEY`, Universal 키. 영상에 쓸 모델만 허용 권장 |
| 고정 모델 | `MONOROUTER_VIDEO_MODEL=dreamina-seedance-2-0-fast-260128` |
| API | `https://monogpt.kr/api/monorouter/seedance/api/v3/contents/generations/tasks` |
| 인증 | `Authorization: Bearer …` (백엔드·worker 전용) |
| 요청 | text + HTTPS image / 5초 / 720p / 9:16 / 무음 |
| 중복 방지 | 작업마다 DB에 별도 UUID 저장 → `Idempotency-Key`로 전달 |
| 조회 | 생성 응답의 `mr-sd-…` ID로 GET, 5초 이상 간격 |
| 성공 | BytePlus 호환 `status=succeeded`, `content.video_url` 다운로드 |
| 공개 주소 | `VIDEO_PUBLIC_BASE_URL=https://실제-서비스-도메인` (경로 없이 HTTPS 원점) |
| 입력 URL 서명 | `VIDEO_INPUT_SIGNING_KEY` 별도 임의 문자열 32자 이상. api·worker 동일 |
| 활성화 | 예산 확인 후에만 `VIDEO_REAL_ENABLED=true` |

이 설정 조합과 API 요청 형식은 HTTP Mock으로 검증했다. 실제 키 발급·모델 접근권한·과금·실제 영상 품질은 아직 검증하지 않았다. 다른 Seedance 모델은 가격·입력 계약 확인 없이 이름만 바꾸지 않도록 현재 허용 모델을 제한했다.

**사진 전달 방식:** 기존 `/photos/{id}/file`은 세션 인증을 유지한다. MonoRouter에는 생성 작업의 대표 사진만 읽을 수 있는 임시 서명 URL을 보낸다. 1시간 한도이며 생성 중에만 열리고 완료·실패·그룹 삭제 시 차단된다. 원본 EXIF/GPS는 제거된 JPEG만 제공한다. URL은 일반 API 응답에 노출하지 않고 Nginx·Uvicorn 접근 로그에서 제외한다. 이 URL 자체가 단기 읽기 권한이므로 외부 프록시·CDN·APM 로그에서도 보관하지 않아야 한다. 로컬 HTTP 주소만으로는 제공자가 사진을 읽을 수 없다. 공개 배포 및 TLS 연결은 인프라 담당 범위에서 별도 적용한다.

사진·스타일·프롬프트는 MonoGPT와 그 하위 영상 제공자로 전송된다. 화면에서 대표 사진과 프롬프트를 확인하고 동의해야 생성한다. 개인 사진 대신 권리가 확보된 비개인 샘플로 첫 호출을 진행한다. 이 변경 자체가 사진의 외부 전송을 실행하지는 않는다.

## Higgsfield 경로

`VIDEO_PROVIDER=higgsfield`, `HF_API_KEY`(전체 키), `HF_VIDEO_MODEL=bytedance/seedance-2.0/image-to-video`. 업로드 URL 발급 → 정제 JPEG PUT → 모델 POST → request_id 저장 → 상태 조회. Higgsfield 키는 고정 API 호스트에만 보내고 업로드/결과 다운로드에 재사용하지 않는다. MonoRouter와는 키·인증·요금 체계가 다르다. 힉스필드 웹 구독 크레딧의 API 사용 가능 여부는 별도 확인 사항이다.

## 비용·오류 운영

- 기본 `VIDEO_BUDGET_KRW=0`, `VIDEO_REQUEST_COST_KRW=0`이면 실제 호출이 차단된다. 실제 활성화에는 `0 < 1건 최대 예상액 <= 총예산 < 10000`이 필요하다. 기존 프로젝트의 1만원 미만 기준을 유지한다.
- MonoGPT도 크레딧 결제의 원화 환산·세금 등을 확인한 뒤 **보수적인 1건 최대 예상액**을 설정해야 한다. 시스템은 제공자 청구서를 자동 검증하지 않으므로, 잘못 설정한 상한까지 보장하지 않는다. 제공자 키 한도도 가능하면 함께 설정한다.
- 요청 시 `video_budget`에 보수적 누적 예약액을 기록한다. 실패·삭제 시 자동 환불 처리하지 않는다. 정산 API가 구현되지 않은 상태에서 예산을 과대 복원하지 않기 위한 선택이다. 제공자 사용 기록과 대조한 후 운영자가 별도로 조정해야 한다.
- 그룹당 활성 작업 1개. 전역 PostgreSQL session advisory lock으로 실제 처리 1개. 워커 수를 늘려도 중복 실행하지 않으며, 잠금 획득 실패 작업은 이후 복구 명령으로 재등록한다.
- 생성 POST는 자동 재시도하지 않는다. 응답 유실은 `PROVIDER_SUBMIT_UNKNOWN`으로 기록하고 동일 그룹의 신규 생성·삭제·재개를 막는다. MonoRouter 자체의 중복 방지 키도 보내지만 이 상황에서 새 키로 생성하지 않는다. 제공자 콘솔 확인 후에만 운영자가 해당 작업을 정리한다. 이 관리자 정리 UI는 미구현이다.
- 접수 ID가 있으면 재개 버튼은 그 ID를 이어 조회한다. 상태 조회·다운로드만 5/15/30초 재시도한다. 제공자 대기 약 20분, 전체 FFmpeg 편집 최대 3분. 재개는 작업당 최대 3회.
- API가 DB 커밋 후 Redis 등록에 실패해도 작업을 남기고 `QUEUE_UNAVAILABLE`로 표시한다. 다음 명령은 활성 작업을 **같은 RQ ID**로 다시 등록한다.

```bash
docker compose exec api python -m app.scripts.recover_video_jobs
```

실행 중인 RQ 작업은 다시 제출하지 않는다. 갑자기 종료된 worker의 RQ 작업이 아직 started 상태면 RQ의 abandoned-job 정리 후 다시 실행한다. 제공자 접수 결과가 불명확한 작업에 대해 제공자 생성 POST를 강제로 재실행하면 안 된다.

## 검사

```bash
# Python 3.12, ffmpeg/ffprobe, Linux의 fonts-noto-cjk 필요
pip install -r backend/requirements-dev.txt
PYTHONPATH=backend python -m pytest -q backend/tests worker/tests
cd frontend
npm ci
npm run lint
npm test -- --run
npm run build
```

새 `test-worker.yml`은 유료 API 없이 HTTP Mock과 실제 FFmpeg 편집을 검사한다. 기존 API·UI 검사도 유지한다. Mock API 통과와 실제 제공자 호출 성공을 구분해 보고한다.

## 출처

- [MonoRouter 시작: MonoGPT 크레딧 사용](https://monogpt.kr/support/kr/articles/monorouter-start)
- [MonoRouter 키 발급·모델 제한](https://monogpt.kr/support/kr/articles/monorouter-api-key)
- [로그인 후 Docs: Seedance (Idempotency-Key)](https://monogpt.kr/apps/mono-router)
- [BytePlus 생성 요청: content.image_url / content.role](https://docs.byteplus.com/en/docs/modelark/create-video-generation-task-api)
- [BytePlus 상태·영상 결과](https://docs.byteplus.com/en/docs/modelark/get-video-generation-task-api)
- [Higgsfield 업로드](https://docs.higgsfield.ai/docs/concepts/file-uploads)
- [Higgsfield 모델 계약](https://open.higgsfield.ai/models/bytedance/seedance-2.0/image-to-video/api-reference)

[이번 로컬 검증 기록](./AI-VIDEO-VERIFICATION.md)에서 실제 실행 결과와 미검증 항목을 확인한다.

## 모노GPT 크레딧으로 한도 있는 OpenRouter 키 연결

개인 MonoRouter 키의 발급 화면에는 크레딧 한도 입력란이 없다. 같은 콘솔의 OpenRouter 발급 탭에서는 맞춤 금액 $15를 입력하면 잔액 30,000크레딧 차감과 $15 한도의 별도 키를 미리 보여 준다. 실제 발급은 별도 승인 후 진행한다.

로컬 .env에 VIDEO_PROVIDER=openrouter와 OPENROUTER_API_KEY를 설정한다. 키는 개인 로컬 비밀 설정에만 둔다. OpenRouter에만 정제 JPEG 3–5장을 `input_references`로 직접 첨부한다. 화면에서 사진 전체와 연출 문구의 전송 동의를 확인한다. 이 경로는 공개 HTTPS 주소가 필요 없다. 생성 직전에 OpenRouter의 키 조회 API로 $15 이하 한도와 한도 자동 갱신 비활성화를 확인한다. 키 조회 실패나 한도 불일치 시 생성 요청을 보내지 않는다. 모델은 Seedance 2.0 Fast, 참고 사진 3–5장, 720p, 15초 무음으로 고정한다. 결과 조회와 인증 다운로드는 OpenRouter 고정 주소만 사용한다. 로컬 예산 보호 설정도 적용된다.

- [영상 API](https://openrouter.ai/docs/guides/overview/multimodal/video-generation)
- [키 한도 조회 API](https://openrouter.ai/docs/api/api-reference/api-keys/get-current-key)

화면에서 드라마, 애니, 영화, 웃긴 편집을 선택할 수 있다. 생성 시 스타일별 연출 지시를 사용하고, 결과 편집에는 각각 느린 페이드, 선명한 색과 빠른 컷, 영화풍 비네트, 갑자기 확대되는 짧은 컷을 적용한다. 기존 자연스러운 영상은 목록에서 재생할 수 있다.

## 15초 스토리 영상 생성 도구

시연에서 별도로 검증한 방식은 여러 사진을 레퍼런스로 보내 하나의 15초 영상과 음향을 함께 생성한다. 앱의 영상 일기 화면과는 독립된 명령이다. 백엔드 의존성을 설치한 뒤, 루트의 로컬 `.env`에 OpenRouter 설정을 두고 실행한다. 사용 권한이 있는 사진과 별도의 연출 문구 파일을 준비한다.

```bash
PYTHONPATH=backend python scripts/generate_story_video.py ./story.mp4 \
  --prompt-file ./story.txt --reference ./photo-1.jpg --reference ./photo-2.jpg --submit
```

`--submit`은 유료 요청 한 건을 제출한다. 제공자 측 한도가 $15 이하이며 재설정되지 않는 키만 허용한다. 중단 후에는 출력된 작업 ID를 `--resume JOB_ID`에 전달하여 기존 영상만 조회한다.

멀티 레퍼런스 요청은 15초 720p 단가를 기준으로 `VIDEO_REQUEST_COST_KRW`를 다시 확인한 후 실제 모드를 켠다. 키 한도 검사는 유지된다.

`caption`은 영상 일기 제목의 기존 API 필드 이름이다. 앱에서 제목을 저장·조회하며 FFmpeg는 영상 픽셀에 그리지 않는다.
