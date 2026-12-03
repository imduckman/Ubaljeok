/**
 * AI 영상 일기 규칙과 서버 응답 모양.
 * 기준 문서: API.md "영상 일기"(PR #47), docs/MVP-IMPLEMENTATION.md 5장, docs/UI-STATES.md 4장
 */

export const MIN_DIARY_PHOTOS = 3
export const MAX_DIARY_PHOTOS = 5
export const PROMPT_MAX_LENGTH = 200
/** 영상 제목 (서버 필드는 caption. trim 후 0–80자) */
export const CAPTION_MAX_LENGTH = 80

/** 서버가 받는 스타일. natural은 예전 작업과의 호환용이라 새로 고를 수는 없다 */
export type DiaryStyle = 'drama' | 'animation' | 'cinematic' | 'funny' | 'natural'
/** 배경 음악. 기본은 끄기 (off/default) */
export type DiaryMusic = 'off' | 'default'

export const MUSIC_OPTIONS: { value: DiaryMusic; label: string; description: string }[] = [
  { value: 'off', label: '음악 없이', description: '사진과 영상만 담아요' },
  { value: 'default', label: '기본 음악', description: '간단한 배경음을 깔아요' },
]
export type DiaryJobStatus = 'queued' | 'generating' | 'editing' | 'completed' | 'failed'
export type DiaryMode = 'mock' | 'real'

/** 고를 수 있는 스타일 4개 (PR #47 서버의 스타일별 프롬프트·편집과 짝) */
export const STYLE_OPTIONS: { value: Exclude<DiaryStyle, 'natural'>; label: string; description: string }[] = [
  { value: 'drama', label: '드라마처럼', description: '감정이 쌓이는 느린 장면' },
  { value: 'animation', label: '애니처럼', description: '손그림 느낌과 통통 튀는 움직임' },
  { value: 'cinematic', label: '영화처럼', description: '풍경을 담는 카메라 무빙과 색감' },
  { value: 'funny', label: '웃기게', description: '말도 안 되는 사건과 갑작스러운 줌' },
]

/** 스타일 이름 (예전 natural 작업도 목록에 보여야 해서 따로 둔다) */
export function styleLabel(style: DiaryStyle): string {
  if (style === 'natural') return '자연스럽게'
  return STYLE_OPTIONS.find((option) => option.value === style)?.label ?? style
}

/** 스타일마다 "어떤 장면을 만들까요?" 예시 */
export const PROMPT_EXAMPLES: Record<Exclude<DiaryStyle, 'natural'>, string> = {
  drama: '비 오는 골목에서 우산을 나눠 쓰는 장면',
  animation: '친구들이 손그림 지도 위를 뛰어다니는 장면',
  cinematic: '노을이 지는 골목에서 뒤돌아보는 장면',
  funny: '커피잔에서 작은 오리들이 행진하는 장면',
}

/** 서버 설정 (GET /api/diary/config). 실제 AI 모드면 외부 전송 동의가 필요하다 */
export interface DiaryConfig {
  mode: DiaryMode
  available: boolean
  externalShareRequired: boolean
  providerLabel?: string
}

/** 영상에 고를 수 있는 그룹 사진 (GET /api/photos?groupId=) */
export interface GroupPhoto {
  id: number
  takenAt: string | null
  visitDate: string
  regionCode: string
  regionName: string
  fileUrl: string
}

export interface DiaryJob {
  id: number
  groupId: number
  status: DiaryJobStatus
  mode: DiaryMode
  style: DiaryStyle
  createdAt: string
  updatedAt: string
  errorCode: string | null
  /** true면 "이어서 확인하기"(POST /jobs/{id}/resume)로 기존 작업을 다시 이어갈 수 있다 */
  retryable: boolean
  retryAfterSeconds: number | null
  resultUrl: string | null
  /** 아래는 PR #47 응답에 함께 오는 입력값. 화면에서는 caption을 영상 제목으로 쓴다 */
  photoIds?: number[]
  representativePhotoId?: number
  prompt?: string
  caption?: string
  music?: DiaryMusic
}

export interface CreateDiaryJobRequest {
  groupId: number
  photoIds: number[]
  representativePhotoId: number
  style: DiaryStyle
  prompt?: string
  /** 영상 제목 */
  caption?: string
  music?: DiaryMusic
  /** 실제 AI 모드에서 선택한 사진 전체와 장면 설명의 외부 전송 동의 */
  externalShareAccepted?: boolean
  externalShareScope?: 'all_photos'
}

/** 실패·오류 코드 → 화면 문구 (API.md 영상 일기 오류 표, worker errorCode) */
export const VIDEO_ERROR_TEXT: Record<string, string> = {
  QUEUE_UNAVAILABLE: '요청은 저장됐어요. 대기열 연결을 다시 시도해 주세요.',
  PROVIDER_UPLOAD_FAILED: '대표 사진을 영상 서비스에 보내지 못했어요.',
  PROVIDER_SUBMIT_UNKNOWN: '영상 서비스가 요청을 받았는지 확인하는 중이에요. 중복 비용을 막기 위해 새로 만들지 않아요.',
  PROVIDER_REJECTED: '영상 서비스가 이 사진으로는 만들 수 없다고 했어요.',
  PROVIDER_TIMEOUT: '영상 서비스 응답이 늦어지고 있어요.',
  DOWNLOAD_FAILED: '완성된 영상을 가져오는 중에 끊겼어요.',
  EDIT_FAILED: '사진을 이어 붙이는 중에 문제가 생겼어요.',
  VIDEO_UNAVAILABLE: '영상 서비스 설정이 아직 끝나지 않았어요.',
  INVALID_VIDEO_INPUT: '고른 사진이나 입력을 다시 확인해 주세요.',
}

/** 만들기·이어서·삭제 요청이 실패했을 때 화면 문구 (서버 원문 대신) */
export const REQUEST_ERROR_TEXT: Record<string, string> = {
  VIDEO_CONSENT_REQUIRED: '외부 전송에 동의해야 실제 AI로 만들 수 있어요.',
  VIDEO_JOB_ACTIVE: '이 그룹에서 만들고 있는 영상이 있어요.',
  VIDEO_SUBMIT_UNRESOLVED: '접수 여부를 확인 중인 영상이 있어서 지금은 새로 만들 수 없어요.',
  IDEMPOTENCY_CONFLICT: '방금 보낸 내용과 달라졌어요. 다시 눌러 주세요.',
  VIDEO_UNAVAILABLE: '영상 만들기가 아직 준비되지 않았어요.',
  VIDEO_BUDGET_LIMIT: '이번 달 영상 만들기 예산을 다 썼어요.',
  VIDEO_NOT_RECOVERABLE: '이 영상은 더 이어서 확인할 수 없어요. 사진을 다시 골라 새로 만들어 주세요.',
  VIDEO_NOT_READY: '아직 영상이 완성되지 않았어요.',
  NOT_VIDEO_OWNER: '만든 사람이나 그룹장만 지울 수 있어요.',
  NOT_FOUND: '이미 지워졌거나 찾을 수 없는 영상이에요.',
}

/** 고른 사진이 영상을 만들 수 있는 상태인지. 문제가 없으면 null */
export function validateSelection(photoIds: number[], representativePhotoId: number | null): string | null {
  if (photoIds.length < MIN_DIARY_PHOTOS) return `사진을 ${MIN_DIARY_PHOTOS - photoIds.length}장 더 골라주세요`
  if (photoIds.length > MAX_DIARY_PHOTOS) return `사진은 ${MAX_DIARY_PHOTOS}장까지 고를 수 있어요`
  if (representativePhotoId === null || !photoIds.includes(representativePhotoId)) return '대표 사진을 골라주세요'
  return null
}

/** 진행 막대 단계(1–3). 완료·실패는 막대를 숨긴다 */
export function stepOf(status: DiaryJobStatus): number | null {
  if (status === 'queued') return 1
  if (status === 'generating') return 2
  if (status === 'editing') return 3
  return null
}

const STATUS_TEXT: Record<DiaryJobStatus, string> = {
  queued: '차례를 기다리는 중이에요',
  generating: '대표 사진을 영상으로 만드는 중이에요',
  editing: '사진을 이어 붙이는 중이에요',
  completed: '영상이 완성됐어요',
  failed: '영상을 만들지 못했어요',
}

export function statusText(status: DiaryJobStatus): string {
  return STATUS_TEXT[status]
}

export function isFinished(status: DiaryJobStatus): boolean {
  return status === 'completed' || status === 'failed'
}

/** 결과 파일 없이 '완료'로 온 작업은 볼 수 있는 영상이 없으므로 실패로 다룬다 (PR #28 리뷰) */
export const RESULT_MISSING = 'RESULT_MISSING'

export function normalizeJob(job: DiaryJob): DiaryJob {
  if (job.status === 'completed' && !job.resultUrl) {
    return { ...job, status: 'failed', errorCode: RESULT_MISSING, retryable: false }
  }
  return job
}

/** 같은 그룹에서 아직 끝나지 않은 작업 (가장 최근 것) */
export function findActiveJob(jobs: DiaryJob[]): DiaryJob | null {
  return jobs.filter((job) => !isFinished(job.status)).sort((a, b) => b.id - a.id)[0] ?? null
}

/** 상태 조회 간격: 처음 1분은 3초, 그 뒤로는 10초 (MVP-IMPLEMENTATION 5장) */
export function pollDelayMs(elapsedMs: number): number {
  return elapsedMs < 60_000 ? 3_000 : 10_000
}
