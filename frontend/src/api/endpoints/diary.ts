import { request, USE_MOCK_API } from '../client'
import { mockDiaryServer } from '../mock/mockDiary'
import type { CreateDiaryJobRequest, DiaryConfig, DiaryJob, GroupPhoto } from '../../features/video/domain/Video'

/** 영상 일기 API. 계약은 API.md "영상 일기"(PR #47)를 따른다. */

/** 영상 서비스 설정: 테스트/실제 모드, 사용 가능 여부, 외부 전송 동의 필요 여부 */
export async function getDiaryConfig(): Promise<DiaryConfig> {
  if (USE_MOCK_API) return mockDiaryServer.getConfig()
  return request<DiaryConfig>('/diary/config')
}

/** 영상에 고를 수 있는 그룹 사진 (최신순 첫 페이지, 최대 50장) */
export async function listGroupPhotos(groupId: number): Promise<GroupPhoto[]> {
  if (USE_MOCK_API) return mockDiaryServer.listGroupPhotos(groupId)
  const { photos } = await request<{ photos: GroupPhoto[]; nextCursor: number | null }>(`/photos?groupId=${groupId}&limit=50`)
  return photos
}

/**
 * 영상 작업 만들기. 같은 요청을 다시 보낼 때(응답이 끊긴 뒤 재시도 등)는 같은 idempotencyKey를 넘겨야
 * 서버가 첫 작업을 돌려주고 새 작업(과금)을 만들지 않는다.
 */
export async function createDiaryJob(body: CreateDiaryJobRequest, idempotencyKey: string): Promise<DiaryJob> {
  if (USE_MOCK_API) return mockDiaryServer.createJob(body)
  const { job } = await request<{ job: DiaryJob }>('/diary/jobs', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Idempotency-Key': idempotencyKey },
  })
  return job
}

/** 그룹의 영상 작업 목록 (최신순 첫 페이지). 진행 중 작업 이어 보기와 지난 영상 목록에 쓴다 */
export async function listDiaryJobs(groupId: number): Promise<DiaryJob[]> {
  if (USE_MOCK_API) return mockDiaryServer.listJobs(groupId)
  const { jobs } = await request<{ jobs: DiaryJob[]; nextCursor: number | null }>(`/diary/jobs?groupId=${groupId}`)
  return jobs
}

export async function getDiaryJob(jobId: number): Promise<DiaryJob> {
  if (USE_MOCK_API) return mockDiaryServer.getJob(jobId)
  const { job } = await request<{ job: DiaryJob }>(`/diary/jobs/${jobId}`)
  return job
}

/** 실패한 작업을 처음부터 다시 만들지 않고 이어서 진행한다 (retryable일 때만) */
export async function resumeDiaryJob(jobId: number): Promise<DiaryJob> {
  if (USE_MOCK_API) return mockDiaryServer.resumeJob(jobId)
  const { job } = await request<{ job: DiaryJob }>(`/diary/jobs/${jobId}/resume`, { method: 'POST' })
  return job
}

/** 영상 지우기 (요청자 또는 그룹장, 진행 중이면 409) */
export async function deleteDiaryJob(jobId: number): Promise<void> {
  if (USE_MOCK_API) return mockDiaryServer.deleteJob(jobId)
  await request<void>(`/diary/jobs/${jobId}`, { method: 'DELETE' })
}
