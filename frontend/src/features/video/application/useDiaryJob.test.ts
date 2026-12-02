import { act, renderHook, waitFor } from '@testing-library/react'
import { ApiError } from '../../../shared/types/api'
import type { CreateDiaryJobRequest, DiaryJob } from '../domain/Video'
import { useDiaryJob } from './useDiaryJob'

const api = vi.hoisted(() => ({
  createDiaryJob: vi.fn(),
  getDiaryJob: vi.fn(),
  listDiaryJobs: vi.fn(),
  resumeDiaryJob: vi.fn(),
  deleteDiaryJob: vi.fn(),
}))
vi.mock('../../../api/endpoints/diary', () => api)

const body: CreateDiaryJobRequest = { groupId: 7, photoIds: [1, 2, 3], representativePhotoId: 1, style: 'drama' }

function makeJob(overrides: Partial<DiaryJob> = {}): DiaryJob {
  return {
    id: 50,
    groupId: 7,
    status: 'queued',
    mode: 'real',
    style: 'drama',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    errorCode: null,
    retryable: false,
    retryAfterSeconds: null,
    resultUrl: null,
    ...overrides,
  }
}

async function renderReady() {
  const hook = renderHook(() => useDiaryJob(7))
  await waitFor(() => expect(hook.result.current.isRestoring).toBe(false))
  return hook
}

beforeEach(() => {
  vi.clearAllMocks()
  api.listDiaryJobs.mockResolvedValue([])
})

describe('useDiaryJob 만들기 재시도 키', () => {
  it('응답이 끊긴 뒤 같은 내용으로 다시 만들면 같은 Idempotency-Key를 쓴다', async () => {
    api.createDiaryJob.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(makeJob())
    const { result } = await renderReady()

    await act(() => result.current.start(body))
    await act(() => result.current.start(body))

    const [first, second] = api.createDiaryJob.mock.calls.map((call) => call[1])
    expect(first).toBe(second)
  })

  it('서버가 확실히 거절했거나 내용이 바뀌면 새 키를 쓴다', async () => {
    api.createDiaryJob
      .mockRejectedValueOnce(new ApiError(422, 'INVALID_VIDEO_INPUT', '고른 사진을 다시 확인해 주세요.'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const { result } = await renderReady()

    await act(() => result.current.start(body))
    await act(() => result.current.start(body))
    await act(() => result.current.start({ ...body, style: 'funny' }))

    const keys = api.createDiaryJob.mock.calls.map((call) => call[1])
    expect(keys[0]).not.toBe(keys[1])
    expect(keys[1]).not.toBe(keys[2])
  })
})

describe('useDiaryJob 상태 조회', () => {
  afterEach(() => vi.useRealTimers())

  it.each([
    [401, true],
    [403, false],
    [404, false],
  ])('%i 오류면 조회를 멈추고 안내한다', async (status, needsLogin) => {
    api.createDiaryJob.mockResolvedValue(makeJob())
    api.getDiaryJob.mockRejectedValue(new ApiError(status, 'X', 'x'))
    const { result } = await renderReady()
    vi.useFakeTimers()

    await act(() => result.current.start(body))
    await act(() => vi.advanceTimersByTimeAsync(3_000))
    expect(api.getDiaryJob).toHaveBeenCalledTimes(1)
    expect(result.current.errorMessage).toBeTruthy()
    expect(result.current.needsLogin).toBe(needsLogin)

    await act(() => vi.advanceTimersByTimeAsync(60_000))
    expect(api.getDiaryJob).toHaveBeenCalledTimes(1)
  })

  it('네트워크 오류는 계속 다시 묻는다', async () => {
    api.createDiaryJob.mockResolvedValue(makeJob())
    api.getDiaryJob.mockRejectedValue(new TypeError('Failed to fetch'))
    const { result } = await renderReady()
    vi.useFakeTimers()

    await act(() => result.current.start(body))
    await act(() => vi.advanceTimersByTimeAsync(9_500))
    expect(api.getDiaryJob).toHaveBeenCalledTimes(3)
    expect(result.current.errorMessage).toBeNull()
  })
})

describe('useDiaryJob 지난 영상 · 이어서 확인 · 지우기', () => {
  it('들어오면 지난 영상 목록을 불러오고, 끝난 작업만 있으면 고르기 화면으로 둔다', async () => {
    api.listDiaryJobs.mockResolvedValue([makeJob({ id: 2, status: 'completed', resultUrl: 'blob:a', caption: '행궁동 산책' })])
    const { result } = await renderReady()
    expect(result.current.history.map((job) => job.id)).toEqual([2])
    expect(result.current.job).toBeNull()
  })

  it('이어서 확인하기는 같은 작업을 다시 진행시킨다', async () => {
    const failed = makeJob({ id: 3, status: 'failed', errorCode: 'DOWNLOAD_FAILED', retryable: true })
    api.listDiaryJobs.mockResolvedValue([failed])
    api.resumeDiaryJob.mockResolvedValue({ ...failed, status: 'editing', errorCode: null, retryable: false })
    const { result } = await renderReady()

    act(() => result.current.open(failed))
    await act(() => result.current.resume(3))
    expect(api.resumeDiaryJob).toHaveBeenCalledWith(3)
    expect(api.createDiaryJob).not.toHaveBeenCalled()
    expect(result.current.job?.status).toBe('editing')
  })

  it('더 이어갈 수 없으면 서버 원문 대신 안내 문구를 보여준다', async () => {
    api.resumeDiaryJob.mockRejectedValue(new ApiError(409, 'VIDEO_NOT_RECOVERABLE', 'not recoverable'))
    const { result } = await renderReady()
    await act(() => result.current.resume(3))
    expect(result.current.errorMessage).toBe('이 영상은 더 이어서 확인할 수 없어요. 사진을 다시 골라 새로 만들어 주세요.')
  })

  it('지우면 목록과 보고 있던 화면에서 함께 빠진다', async () => {
    const done = makeJob({ id: 4, status: 'completed', resultUrl: 'blob:b' })
    api.listDiaryJobs.mockResolvedValue([done])
    api.deleteDiaryJob.mockResolvedValue(undefined)
    const { result } = await renderReady()

    act(() => result.current.open(done))
    await act(async () => {
      await result.current.remove(4)
    })
    expect(result.current.history).toEqual([])
    expect(result.current.job).toBeNull()
  })

  it('지울 권한이 없으면 그대로 두고 이유를 알려준다', async () => {
    const done = makeJob({ id: 5, status: 'completed', resultUrl: 'blob:c' })
    api.listDiaryJobs.mockResolvedValue([done])
    api.deleteDiaryJob.mockRejectedValue(new ApiError(403, 'NOT_VIDEO_OWNER', 'forbidden'))
    const { result } = await renderReady()

    await act(async () => {
      await result.current.remove(5)
    })
    expect(result.current.history).toHaveLength(1)
    expect(result.current.errorMessage).toBe('만든 사람이나 그룹장만 지울 수 있어요.')
  })
})
