import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DiaryWorkspace } from './DiaryPage'
import { diaryInputValid, nextSelection, type DiaryJob } from './types'
import * as api from '../../api/endpoints/diary'
vi.mock('../../api/endpoints/diary', () => ({ diaryConfig: vi.fn(), diaryPhotos: vi.fn(), diaryJobs: vi.fn(), createDiary: vi.fn(), getDiary: vi.fn(), resumeDiary: vi.fn(), deleteDiary: vi.fn() }))
const queued: DiaryJob = { id: 1, groupId: 10, status: 'queued', mode: 'mock', style: 'cinematic', photoIds: [1,2,3], representativePhotoId: 1, prompt: '', caption: '', music: 'off', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), errorCode: null, retryable: false, retryAfterSeconds: 5, resultUrl: null }
beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(api.diaryConfig).mockResolvedValue({ mode: 'mock', available: true, externalShareRequired: false })
  vi.mocked(api.diaryPhotos).mockResolvedValue({ photos: [1,2,3,4,5,6].map(id => ({ id, takenAt: null, visitDate: '2026-12-02', regionName: '망원', regionCode: '1', fileUrl: `/api/photos/${id}/file` })), nextCursor: null })
  vi.mocked(api.diaryJobs).mockResolvedValue({ jobs: [], nextCursor: null })
  vi.mocked(api.createDiary).mockResolvedValue(queued)
})
function show() { return render(<MemoryRouter><DiaryWorkspace groupId={10} groupName="친구들" /></MemoryRouter>) }
async function selectThree() {
  await screen.findByRole('button', { name: /사진 1$/ })
  for (const id of [1,2,3]) fireEvent.click(screen.getByRole('button', { name: new RegExp(`사진 ${id}$`) }))
}
describe('영상 일기', () => {
  it('3–5장·대표사진과 선택 순서를 검증한다', () => {
    expect(diaryInputValid([1,2],1)).toBe(false)
    expect(diaryInputValid([1,2,2],1)).toBe(false)
    expect(diaryInputValid([1,2,3],4)).toBe(false)
    expect(diaryInputValid([3,1,2],3)).toBe(true)
    expect(nextSelection([3,1,2],1)).toEqual([3,2])
    expect(nextSelection([1,2,3,4,5],6)).toEqual([1,2,3,4,5])
  })
  it('순서·스타일·프롬프트와 중복 방지 키로 요청하고 대기를 표시한다', async () => {
    show(); await selectThree()
    fireEvent.click(screen.getByRole('button', { name: /웃기게/ }))
    fireEvent.change(screen.getByLabelText('어떤 장면을 만들까요?'), { target: { value: '우리의 웃긴 하루' } })
    fireEvent.click(screen.getByRole('button', { name: '영상 일기 만들기' }))
    await waitFor(() => expect(api.createDiary).toHaveBeenCalledTimes(1))
    expect(api.createDiary).toHaveBeenCalledWith(expect.objectContaining({ groupId: 10, photoIds: [1,2,3], representativePhotoId: 1, style: 'funny', prompt: '우리의 웃긴 하루' }), expect.any(String))
    expect(await screen.findByRole('progressbar')).toHaveAccessibleName('차례를 기다리는 중이에요')
    expect(screen.getByText('테스트 영상')).toBeTruthy()
  })
  it('실제 모드는 대표사진·프롬프트 전송 동의를 받아야 요청할 수 있다', async () => {
    vi.mocked(api.diaryConfig).mockResolvedValue({ mode: 'real', available: true, externalShareRequired: true })
    show(); await selectThree()
    const button = screen.getByRole('button', { name: '영상 일기 만들기' })
    expect(button).toBeDisabled()
    expect(screen.getByAltText('외부로 전송할 대표 사진')).toHaveAttribute('src','/api/photos/1/file')
    fireEvent.click(screen.getByRole('checkbox', { name: '대표 사진과 프롬프트의 외부 전송에 동의해요' }))
    expect(button).not.toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: /애니처럼/ }))
    expect(button).toBeDisabled()
  })
  it('결과 불명확한 작업은 신규 생성 버튼을 막는다', async () => {
    vi.mocked(api.diaryJobs).mockResolvedValue({ jobs: [{ ...queued, status:'failed', errorCode:'PROVIDER_SUBMIT_UNKNOWN' }], nextCursor:null })
    show(); await selectThree()
    expect(screen.getByRole('button', { name: '영상 일기 만들기' })).toBeDisabled()
    expect(screen.getByText(/중복 결제를 막기/)).toBeTruthy()
  })
  it('마운트 해제 뒤 진행 중 작업을 더 조회하지 않는다', async () => {
    vi.mocked(api.diaryJobs).mockResolvedValue({ jobs: [queued], nextCursor:null })
    const view=show(); await screen.findByRole('progressbar')
    vi.useFakeTimers(); view.unmount()
    await act(async () => { await vi.advanceTimersByTimeAsync(10000) })
    expect(api.getDiary).not.toHaveBeenCalled()
    vi.useRealTimers()
  })
})
