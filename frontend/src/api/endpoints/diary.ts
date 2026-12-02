import { request, USE_MOCK_API } from '../client'
import { ApiError } from '../../shared/types/api'
import type { CreateDiary, DiaryConfig, DiaryJob, DiaryPhoto } from '../../features/diary/types'
import { getMockDiaryPhotos } from '../mock/mockVisits'

export async function diaryConfig(signal?: AbortSignal): Promise<DiaryConfig> {
  if (USE_MOCK_API) return { mode: 'mock', available: false, externalShareRequired: false }
  return request('/diary/config', { signal })
}
export async function diaryPhotos(groupId: number, cursor?: number, signal?: AbortSignal): Promise<{ photos: DiaryPhoto[]; nextCursor: number | null }> {
  if (USE_MOCK_API) return { photos: getMockDiaryPhotos(groupId), nextCursor: null }
  return request(`/photos?groupId=${groupId}&limit=50${cursor ? `&cursor=${cursor}` : ''}`, { signal })
}
export async function diaryJobs(groupId: number, signal?: AbortSignal, cursor?: number): Promise<{ jobs: DiaryJob[]; nextCursor: number | null }> {
  if (USE_MOCK_API) return { jobs: [], nextCursor: null }
  return request(`/diary/jobs?groupId=${groupId}${cursor ? `&cursor=${cursor}` : ''}`, { signal })
}
export async function createDiary(body: CreateDiary, key: string): Promise<DiaryJob> {
  if (USE_MOCK_API) throw new ApiError(503, 'VIDEO_UNAVAILABLE', '영상 생성은 실제 서버에 연결한 뒤 사용할 수 있어요.')
  const response = await request<{ job: DiaryJob }>('/diary/jobs', {
    method: 'POST', body: JSON.stringify(body), headers: { 'Idempotency-Key': key },
  })
  return response.job
}
export async function getDiary(id: number, signal?: AbortSignal): Promise<DiaryJob> {
  return (await request<{ job: DiaryJob }>(`/diary/jobs/${id}`, { signal })).job
}
export async function resumeDiary(id: number): Promise<DiaryJob> {
  return (await request<{ job: DiaryJob }>(`/diary/jobs/${id}/resume`, { method: 'POST' })).job
}
export async function deleteDiary(id: number): Promise<void> {
  return request(`/diary/jobs/${id}`, { method: 'DELETE' })
}
