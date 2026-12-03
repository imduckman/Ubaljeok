/**
 * 영상 일기용 가짜 서버 (브라우저만으로 화면을 확인할 때). 계약은 API.md "영상 일기"(PR #47)와 같다.
 * - 사진 목록: 이 그룹이 업로드 화면에서 올린 사진이 먼저 오고, 그 뒤에 그림으로 만든 테스트 사진 8장
 * - 작업: 시간이 지나면 queued → generating → editing → completed 로 넘어간다
 * - 결과: 브라우저에서 고른 사진을 이어 붙인 짧은 테스트 영상(WebM)을 만든다 (영상 제목·음악은 넣지 않는다)
 * - "어떤 장면을 만들까요?"에 "실패"를 넣으면 영상을 받아오다 끊긴 것처럼 실패한다 → "이어서 확인하기"로 이어 갈 수 있다
 * - 녹화를 지원하지 않는 환경이면 결과 파일이 없으므로 EDIT_FAILED로 실패한다
 * - 작업은 모듈 메모리에 남아서, 앱 안에서 화면을 나갔다 돌아와도 이어서 찾을 수 있다 (새로고침하면 사라진다)
 */
import { ApiError } from '../../shared/types/api'
import type { CreateDiaryJobRequest, DiaryConfig, DiaryJob, GroupPhoto } from '../../features/video/domain/Video'
import { loadMockRegions } from './mockRegions'
import { getMockDiaryPhotos } from './mockVisits'
import { createTestVideo } from './testVideo'

const STAGE_MS = { queued: 2_500, generating: 6_000 }
const NETWORK_DELAY_MS = 300
const MAX_RESUMES = 3

const SAMPLE_PLACES = [
  { regionCode: '4111560000', regionName: '행궁동', hue: 12 },
  { regionCode: '4111759000', regionName: '영통1동', hue: 205 },
  { regionCode: '4111761000', regionName: '광교1동', hue: 150 },
  { regionCode: '4111156000', regionName: '파장동', hue: 280 },
  { regionCode: '4111560000', regionName: '행궁동', hue: 35 },
  { regionCode: '4111759000', regionName: '영통1동', hue: 330 },
  { regionCode: '4111761000', regionName: '광교1동', hue: 95 },
  { regionCode: '4111156000', regionName: '파장동', hue: 240 },
]

/** 사진 대신 쓰는 풍경 그림 (SVG). 외부 파일 없이 바로 보인다 */
function sampleImage(hue: number): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="480"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},72%,74%)"/><stop offset="1" stop-color="hsl(${hue + 35},58%,50%)"/></linearGradient></defs><rect width="480" height="480" fill="url(#g)"/><circle cx="340" cy="140" r="52" fill="#ffffff" fill-opacity=".55"/><path d="M0 370 L140 240 L270 350 L370 270 L480 360 L480 480 L0 480Z" fill="#000" fill-opacity=".2"/></svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

interface StoredJob {
  job: DiaryJob
  startedAt: number
  photos: GroupPhoto[]
  shouldFail: boolean
  resumes: number
  rendering: Promise<string | null> | null
}

const jobs = new Map<number, StoredJob>()
let nextJobId = 900

/** 테스트에서 실제 AI 모드(동의 필요)를 흉내 낼 때 바꾼다 */
export const mockDiaryConfig: DiaryConfig = { mode: 'mock', available: true, externalShareRequired: false, providerLabel: '테스트 편집' }

function delay(ms = NETWORK_DELAY_MS) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function photosOf(groupId: number): Promise<GroupPhoto[]> {
  const regions = await loadMockRegions()
  const uploaded = getMockDiaryPhotos(groupId).map((photo) => ({
    ...photo,
    regionName: regions.find((region) => region.regionCode === photo.regionCode)?.name ?? photo.regionName,
  }))
  const samples = SAMPLE_PLACES.map((place, index) => ({
    id: groupId * 100 + index + 1,
    takenAt: null,
    visitDate: `2026-11-${String(14 - index).padStart(2, '0')}`,
    regionCode: place.regionCode,
    regionName: place.regionName,
    fileUrl: sampleImage(place.hue),
  }))
  return [...[...uploaded].reverse(), ...samples]
}

function isActive(job: DiaryJob) {
  return job.status !== 'completed' && job.status !== 'failed'
}

function renderResult(stored: StoredJob) {
  stored.rendering = createTestVideo(stored.photos.map((photo) => ({ imageUrl: photo.fileUrl, title: photo.regionName, date: photo.visitDate }))).then(
    (url) => {
      // 녹화를 못 하는 브라우저면 결과 파일이 없다. 완료로 두지 않고 실패로 알린다
      stored.job = url
        ? { ...stored.job, status: 'completed', resultUrl: url, errorCode: null, retryable: false, updatedAt: new Date().toISOString() }
        : { ...stored.job, status: 'failed', errorCode: 'EDIT_FAILED', retryable: false, updatedAt: new Date().toISOString() }
      return url
    },
    () => {
      stored.job = { ...stored.job, status: 'failed', errorCode: 'EDIT_FAILED', retryable: stored.resumes < MAX_RESUMES, updatedAt: new Date().toISOString() }
      return null
    },
  )
}

function advance(stored: StoredJob): DiaryJob {
  const { job } = stored
  if (!isActive(job)) return job
  const elapsed = Date.now() - stored.startedAt
  const now = new Date().toISOString()

  if (elapsed < STAGE_MS.queued) return job
  // 실패 흉내: 생성 단계를 한 번 보여준 다음 조회에서 "받아오다 끊김"으로 실패한다 (이어서 확인 가능)
  if (stored.shouldFail && job.status === 'generating') {
    stored.job = { ...job, status: 'failed', errorCode: 'DOWNLOAD_FAILED', retryable: stored.resumes < MAX_RESUMES, updatedAt: now }
    return stored.job
  }
  if (elapsed < STAGE_MS.generating || job.status === 'queued') {
    if (job.status !== 'generating') stored.job = { ...job, status: 'generating', updatedAt: now }
    return stored.job
  }
  // 편집 단계: 테스트 영상을 한 번만 만든다. 다 만들어지면 완료.
  if (!stored.rendering) {
    stored.job = { ...job, status: 'editing', updatedAt: now }
    renderResult(stored)
  }
  return stored.job
}

function find(jobId: number): StoredJob {
  const stored = jobs.get(jobId)
  if (!stored) throw new ApiError(404, 'NOT_FOUND', '영상 작업을 찾을 수 없어요.')
  return stored
}

export const mockDiaryServer = {
  async getConfig(): Promise<DiaryConfig> {
    await delay(100)
    return { ...mockDiaryConfig }
  },

  async listGroupPhotos(groupId: number): Promise<GroupPhoto[]> {
    await delay()
    return photosOf(groupId)
  },

  async createJob(body: CreateDiaryJobRequest): Promise<DiaryJob> {
    await delay()
    const { groupId, photoIds, representativePhotoId, style, prompt, caption, music, externalShareAccepted, externalShareScope } = body
    if (mockDiaryConfig.externalShareRequired && (!externalShareAccepted || externalShareScope !== 'all_photos')) {
      throw new ApiError(422, 'VIDEO_CONSENT_REQUIRED', '외부 전송 동의가 필요해요.')
    }
    if ([...jobs.values()].some(({ job }) => job.groupId === groupId && isActive(job))) {
      throw new ApiError(409, 'VIDEO_JOB_ACTIVE', '이 그룹에서 만들고 있는 영상이 있어요.')
    }

    const all = await photosOf(groupId)
    const ordered = photoIds.map((id) => all.find((photo) => photo.id === id)).filter((photo): photo is GroupPhoto => Boolean(photo))
    if (ordered.length !== photoIds.length || !photoIds.includes(representativePhotoId)) {
      throw new ApiError(422, 'INVALID_VIDEO_INPUT', '고른 사진을 다시 확인해 주세요.')
    }

    const now = new Date().toISOString()
    const job: DiaryJob = {
      id: nextJobId++,
      groupId,
      status: 'queued',
      mode: 'mock',
      style,
      createdAt: now,
      updatedAt: now,
      errorCode: null,
      retryable: false,
      retryAfterSeconds: 5,
      resultUrl: null,
      photoIds,
      representativePhotoId,
      prompt: prompt?.trim() ?? '',
      caption: caption?.trim() ?? '',
      music: music ?? 'off',
    }
    jobs.set(job.id, { job, startedAt: Date.now(), photos: ordered, shouldFail: Boolean(prompt?.includes('실패')), resumes: 0, rendering: null })
    return job
  },

  async listJobs(groupId: number): Promise<DiaryJob[]> {
    await delay(150)
    return [...jobs.values()]
      .filter(({ job }) => job.groupId === groupId)
      .map((stored) => advance(stored))
      .sort((a, b) => b.id - a.id)
  },

  async getJob(jobId: number): Promise<DiaryJob> {
    await delay(150)
    return advance(find(jobId))
  },

  async resumeJob(jobId: number): Promise<DiaryJob> {
    await delay()
    const stored = find(jobId)
    if (stored.job.status !== 'failed' || !stored.job.retryable || stored.resumes >= MAX_RESUMES) {
      throw new ApiError(409, 'VIDEO_NOT_RECOVERABLE', '이 작업은 이어서 확인할 수 없어요.')
    }
    // 이어서 확인: 생성은 끝난 걸로 보고 받아오기·편집부터 다시 한다
    stored.resumes += 1
    stored.shouldFail = false
    stored.startedAt = Date.now() - STAGE_MS.generating
    stored.rendering = null
    stored.job = { ...stored.job, status: 'editing', errorCode: null, retryable: false, updatedAt: new Date().toISOString() }
    return stored.job
  },

  async deleteJob(jobId: number): Promise<void> {
    await delay()
    const stored = find(jobId)
    if (isActive(stored.job)) throw new ApiError(409, 'VIDEO_JOB_ACTIVE', '만드는 중인 영상은 지울 수 없어요.')
    jobs.delete(jobId)
  },
}
