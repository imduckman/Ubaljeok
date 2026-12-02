export type DiaryStyle = 'drama' | 'animation' | 'cinematic' | 'funny' | 'natural'
export const DIARY_STYLES: { value: DiaryStyle; label: string; description: string }[] = [
  { value: 'drama', label: '드라마처럼', description: '감정이 쌓이는 느린 장면' },
  { value: 'animation', label: '애니처럼', description: '손그림 느낌과 통통 튀는 움직임' },
  { value: 'cinematic', label: '영화처럼', description: '풍경을 담는 카메라 무빙과 색감' },
  { value: 'funny', label: '웃기게', description: '말도 안 되는 사건과 갑작스러운 줌' },
]
export interface DiaryPhoto {
  id: number; takenAt: string | null; visitDate: string; regionCode: string; regionName: string; fileUrl: string
}
export interface DiaryJob {
  id: number; groupId: number; status: 'queued' | 'generating' | 'editing' | 'completed' | 'failed'
  mode: 'mock' | 'real'; style: DiaryStyle; photoIds: number[]; representativePhotoId: number
  prompt: string; caption: string; music: 'off' | 'default'; createdAt: string; updatedAt: string
  errorCode: string | null; retryable: boolean; retryAfterSeconds: number | null; resultUrl: string | null
}
export interface CreateDiary {
  groupId: number; photoIds: number[]; representativePhotoId: number; style: DiaryStyle
  prompt: string; caption: string; music: 'off' | 'default'; externalShareAccepted: boolean
}
export interface DiaryConfig { mode: 'mock' | 'real'; available: boolean; externalShareRequired: boolean; providerLabel?: string }
export const isActiveJob = (job: DiaryJob) => ['queued', 'generating', 'editing'].includes(job.status)
export function diaryInputValid(ids: number[], representative: number | null) {
  return ids.length >= 3 && ids.length <= 5 && new Set(ids).size === ids.length && representative !== null && ids.includes(representative)
}
export function nextSelection(current: number[], id: number): number[] {
  return current.includes(id) ? current.filter(value => value !== id) : current.length < 5 ? [...current, id] : current
}
export const VIDEO_ERRORS: Record<string, string> = {
  QUEUE_UNAVAILABLE: '요청은 저장됐어요. 대기열 연결을 다시 시도해 주세요.',
  PROVIDER_SUBMIT_UNKNOWN: '제공자의 접수 여부를 확인 중이에요. 중복 결제를 막기 위해 다시 생성하지 않아요.',
  PROVIDER_REJECTED: '제공자가 생성을 완료하지 못했어요. 사진과 요청 내용을 확인해 주세요.',
  PROVIDER_TIMEOUT: '생성 상태 확인이 늦어지고 있어요. 기존 작업을 이어서 확인해 주세요.',
  DOWNLOAD_FAILED: '완성된 영상을 가져오지 못했어요. 기존 결과를 다시 가져올 수 있어요.',
  EDIT_FAILED: '영상을 편집하지 못했어요. 기존 작업을 다시 이어갈 수 있어요.',
  VIDEO_UNAVAILABLE: '영상 제공자 설정을 확인해 주세요.',
}
