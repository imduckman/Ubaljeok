import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { uploadPhoto } from '../api/endpoints/photos'
import type { UploadPhotoResponse } from '../features/photo/domain/Photo'
import { GroupContext, type GroupContextValue } from '../features/group/application/groupContext'
import { WalletProvider } from '../features/wallet/application/WalletProvider'
import { ToastProvider } from '../shared/components/toast/ToastProvider'
import { UploadPage } from './UploadPage'

vi.mock('../api/endpoints/photos', () => ({ uploadPhoto: vi.fn() }))

const result = (id: number): UploadPhotoResponse => ({
  photo: { id, takenAt: null, locationSource: 'exif', rewardEligible: true, ineligibleReason: null },
  visit: { id, regionCode: `411157${id}000`, regionName: `${id}동`, visitDate: '2026-12-02', rewardEligible: true, isNewVisit: true },
  settlement: { reward: 100, tollPaid: 0, balance: id * 100 },
})

it('두 번째 업로드가 끝나기 전에는 보상 이동을 막고 완료 후 카드를 순서대로 표시한다', async () => {
  URL.createObjectURL = vi.fn(() => 'blob:preview')
  URL.revokeObjectURL = vi.fn()
  let finishSecond!: (value: UploadPhotoResponse) => void
  vi.mocked(uploadPhoto).mockResolvedValueOnce(result(1)).mockReturnValueOnce(new Promise(done => { finishSecond = done }))
  const group = { groupId: 1, name: '검증', inviteCode: 'TEST01', members: [] }
  const groups: GroupContextValue = { groups: [group], currentGroup: group, isLoading: false, loadErrorMessage: null, groupNotice: null, refreshGroups: async () => {}, selectGroup: vi.fn(), createGroup: async () => group, joinGroup: async () => group, leaveGroup: async () => {}, deleteGroup: async () => {}, clearGroupNotice: vi.fn() }
  const { container } = render(<MemoryRouter initialEntries={['/upload']}><GroupContext.Provider value={groups}><ToastProvider><WalletProvider><Routes><Route path="/upload" element={<UploadPage />} /><Route path="/map" element={<p>지도 이동 완료</p>} /></Routes></WalletProvider></ToastProvider></GroupContext.Provider></MemoryRouter>)
  const photos = ['a.jpg', 'b.jpg'].map(name => new File(['photo'], name, { type: 'image/jpeg' }))
  fireEvent.change(container.querySelector('input[type=file]')!, { target: { files: photos } })
  fireEvent.click(screen.getByRole('button', { name: '2장 올리기' }))
  await waitFor(() => expect(uploadPhoto).toHaveBeenCalledTimes(2))
  expect(screen.queryByRole('dialog', { name: '새 동네 발견' })).toBeNull()
  await act(async () => finishSecond(result(2)))
  expect(screen.getByRole('dialog', { name: '새 동네 발견' }).textContent).toContain('1동 첫 방문')
  fireEvent.click(screen.getByRole('button', { name: '나중에' }))
  expect(screen.getByRole('dialog', { name: '새 동네 발견' }).textContent).toContain('2동 첫 방문')
  expect(vi.mocked(uploadPhoto).mock.calls[1][1]?.aborted).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: '건물 구매하러 가기' }))
  expect(screen.getByText('지도 이동 완료')).toBeTruthy()
})
