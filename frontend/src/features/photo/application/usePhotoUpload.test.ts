import { act, renderHook } from '@testing-library/react'
import { uploadPhoto } from '../../../api/endpoints/photos'
import { ApiError } from '../../../shared/types/api'
import { usePhotoUpload } from './usePhotoUpload'
import type { UploadPhotoResponse } from '../domain/Photo'

vi.mock('../../../api/endpoints/photos')
const upload = vi.mocked(uploadPhoto)
const jpeg = (name: string) => new File(['photo'], name, { type: 'image/jpeg' })

beforeEach(() => {
  upload.mockReset()
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = vi.fn(() => 'blob:photo')
    static revokeObjectURL = vi.fn()
  })
})

afterEach(() => vi.unstubAllGlobals())

const response = (balance: number): UploadPhotoResponse => ({
  photo: { id: balance, takenAt: null, locationSource: 'exif', rewardEligible: true, ineligibleReason: null },
  visit: { id: balance, regionCode: '4111573000', regionName: '동네', visitDate: '2026-11-30', rewardEligible: true, isNewVisit: true },
  settlement: { reward: 100, tollPaid: 0, balance },
})

it('여러 사진 재시도와 연속 클릭을 직렬 처리하고 정산 후 다음 요청을 보낸다', async () => {
  const balances: number[] = []
  let finish!: (value: UploadPhotoResponse) => void
  upload.mockRejectedValue(new Error('temporary'))
  const { result } = renderHook(() => usePhotoUpload(101, {
    onItemFinished: (outcome) => { if (outcome.ok) balances.push(outcome.result.settlement!.balance) },
  }))
  act(() => result.current.addFiles([jpeg('first.jpg'), jpeg('second.jpg')]))
  await act(() => result.current.startUpload())
  const [first, second] = result.current.items
  upload.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    .mockImplementationOnce(async () => {
      expect(balances).toEqual([100])
      return response(200)
    })
  await act(async () => {
    result.current.retryItem(first.id)
    result.current.retryItem(first.id)
    result.current.retryItem(second.id)
  })
  expect(upload).toHaveBeenCalledTimes(3)
  expect(result.current.items.map((item) => item.status)).toEqual(['uploading', 'uploading'])
  await act(async () => finish(response(100)))
  expect(upload).toHaveBeenCalledTimes(4)
  expect(balances).toEqual([100, 200])
  expect(result.current.items.every((item) => item.status === 'done')).toBe(true)
})

it('수동 동네 선택과 재시도도 같은 대기열을 사용하며 앞 요청 실패 후 계속한다', async () => {
  let fail!: (error: Error) => void
  upload.mockRejectedValueOnce(new ApiError(422, 'REGION_REQUIRED', '동네 선택'))
    .mockRejectedValueOnce(new Error('temporary'))
  const { result } = renderHook(() => usePhotoUpload(101))
  act(() => result.current.addFiles([jpeg('manual.jpg'), jpeg('retry.jpg')]))
  await act(() => result.current.startUpload())
  const [manual, retry] = result.current.items
  upload.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject }))
    .mockResolvedValueOnce(response(100))
  await act(async () => {
    result.current.assignRegion(manual.id, '4111573000')
    result.current.retryItem(retry.id)
  })
  expect(upload).toHaveBeenCalledTimes(3)
  expect(upload.mock.calls[2][0].regionCode).toBe('4111573000')
  await act(async () => fail(new Error('temporary')))
  expect(upload).toHaveBeenCalledTimes(4)
  expect(result.current.items.map((item) => item.status)).toEqual(['failed', 'done'])
})

it('초기화하면 대기 중 재시도를 취소하고 늦은 정산을 무시한다', async () => {
  let finish!: (value: UploadPhotoResponse) => void
  const onItemFinished = vi.fn()
  upload.mockRejectedValue(new Error('temporary'))
  const { result } = renderHook(() => usePhotoUpload(101, { onItemFinished }))
  act(() => result.current.addFiles([jpeg('first.jpg'), jpeg('second.jpg')]))
  await act(() => result.current.startUpload())
  const [first, second] = result.current.items
  onItemFinished.mockClear()
  upload.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
  await act(async () => {
    result.current.retryItem(first.id)
    result.current.retryItem(second.id)
  })
  const signal = upload.mock.calls[2][1]
  act(() => result.current.reset())
  expect(signal?.aborted).toBe(true)
  await act(async () => finish(response(100)))
  expect(upload).toHaveBeenCalledTimes(3)
  expect(onItemFinished).not.toHaveBeenCalled()
  expect(result.current.items).toEqual([])
  upload.mockResolvedValueOnce(response(200))
  act(() => result.current.addFiles([jpeg('new.jpg')]))
  await act(() => result.current.startUpload())
  expect(result.current.items[0].status).toBe('done')
})

it('화면을 떠나면 진행 중 요청을 취소하고 다음 사진을 보내지 않는다', async () => {
  let finish!: (reason: Error) => void
  upload.mockImplementationOnce(() => new Promise((_resolve, reject) => { finish = reject }))
  const { result, unmount } = renderHook(() => usePhotoUpload(101))
  act(() => result.current.addFiles([jpeg('first.jpg'), jpeg('second.jpg')]))

  let pending!: Promise<void>
  await act(async () => { pending = result.current.startUpload() })
  const signal = upload.mock.calls[0][1]
  unmount()
  expect(signal?.aborted).toBe(true)

  finish(new Error('late response'))
  await pending
  expect(upload).toHaveBeenCalledTimes(1)
})

it('일시 오류 뒤 다시 올릴 때 직접 고른 동네 코드를 유지한다', async () => {
  upload
    .mockRejectedValueOnce(new ApiError(422, 'REGION_REQUIRED', '동네를 골라주세요'))
    .mockRejectedValueOnce(new ApiError(500, 'UNKNOWN', '다시 시도해 주세요'))
    .mockRejectedValueOnce(new ApiError(500, 'UNKNOWN', '다시 시도해 주세요'))
  const { result } = renderHook(() => usePhotoUpload(101))
  act(() => result.current.addFiles([jpeg('manual.jpg')]))
  await act(() => result.current.startUpload())
  const id = result.current.items[0].id
  await act(async () => result.current.assignRegion(id, '4111573000'))
  await act(async () => result.current.retryItem(id))

  expect(upload).toHaveBeenCalledTimes(3)
  expect(upload.mock.calls[2][0].regionCode).toBe('4111573000')
})

it('수원 밖 사진은 동네 선택 없이 실패로 끝나고 다시 올리기를 제시하지 않는다', async () => {
  upload.mockRejectedValueOnce(new ApiError(422, 'OUT_OF_SUPPORTED_AREA', '수원시 밖이에요'))
  const { result } = renderHook(() => usePhotoUpload(101))
  act(() => result.current.addFiles([jpeg('busan.jpg')]))
  await act(() => result.current.startUpload())

  expect(result.current.items[0]).toMatchObject({
    status: 'failed',
    message: '수원시 밖에서 찍은 사진은 올릴 수 없어요',
    retryable: false,
  })
})
