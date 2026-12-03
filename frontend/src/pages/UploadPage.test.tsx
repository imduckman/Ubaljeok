import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { GroupContext, type GroupContextValue } from '../features/group/application/groupContext'
import { WalletContext } from '../features/wallet/application/walletContext'
import { ToastProvider } from '../shared/components/toast/ToastProvider'
import { UploadPage } from './UploadPage'
import { mockServer } from '../api/mock/mockServer'

const group = { groupId: 101, name: '밥친구들', inviteCode: 'WK7Q2M', members: [] }

function renderPage() {
  const value: GroupContextValue = {
    groups: [group],
    currentGroup: group,
    isLoading: false,
    loadErrorMessage: null,
    refreshGroups: async () => {},
    selectGroup: () => {},
    createGroup: async () => group,
    joinGroup: async () => group,
    leaveGroup: async () => {},
    deleteGroup: async () => {},
    groupNotice: null,
    clearGroupNotice: () => {},
  }
  const wallet = {
    balances: {},
    loadStates: {},
    recentChanges: {},
    loadWallet: async () => ({ status: 'ready' as const, wallet: { balance: 0, transactions: [], nextCursor: null } }),
    announceSettlement,
    applyBalance: vi.fn(),
  }
  return render(
    <MemoryRouter>
      <GroupContext.Provider value={value}>
        <ToastProvider>
          <WalletContext.Provider value={wallet}>
            <UploadPage />
          </WalletContext.Provider>
        </ToastProvider>
      </GroupContext.Provider>
    </MemoryRouter>,
  )
}

const announceSettlement = vi.fn()

const jpeg = (name: string) => new File([new Uint8Array(2048)], name, { type: 'image/jpeg' })

beforeEach(async () => { await mockServer.login({ loginId: 'demo', password: 'demo1234' }) })

beforeAll(() => {
  URL.createObjectURL = vi.fn(() => 'blob:preview')
  URL.revokeObjectURL = vi.fn()
})

describe('UploadPage', () => {
  it('처음에는 사진 고르기 안내를 보여준다', () => {
    renderPage()
    expect(screen.getByText('오늘 함께 걸은 사진을 골라주세요')).toBeTruthy()
    expect(screen.getByRole('link', { name: '밥친구들에 올려요, 그룹 바꾸기' }).getAttribute('href')).toBe('/groups')
  })

  it('PNG와 WebP를 업로드 대기열에 추가한다', () => {
    const { container } = renderPage()
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [
      new File(['png'], 'a.png', { type: 'image/png' }),
      new File(['webp'], 'b.webp', { type: 'image/webp' }),
    ] } })
    expect(screen.getByRole('button', { name: '2장 올리기' })).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('지원하지 않는 사진은 빼고 올릴 장수를 센다', () => {
    const { container } = renderPage()
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [jpeg('a.jpg'), new File(['x'], 'b.heic', { type: 'image/heic' })] } })

    expect(screen.getByRole('button', { name: '1장 올리기' })).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('1장은 지원하지 않는 형식이거나')
  })

  it('올리면 동네 결과를 보여주고, 위치 없는 사진은 동네를 고르게 한다', async () => {
    const { container } = renderPage()
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [jpeg('walk.jpg'), jpeg('nogps.jpg')] } })
    fireEvent.click(screen.getByRole('button', { name: '2장 올리기' }))

    expect(await screen.findByText(/2장 중 1장을/, undefined, { timeout: 4000 })).toBeTruthy()
    expect(screen.getByText('코인 대상')).toBeTruthy()
    expect(screen.getByText('동네를 골라주세요')).toBeTruthy()

    // 묶음이 끝나면 성공·확인 필요 Toast를 띄우고, 올린 사진은 지갑 정산 알림으로 넘긴다
    // 코인 정산이 있으면 WalletProvider가 알리므로 일반 성공 Toast를 중복 표시하지 않는다.
    expect(screen.queryByText('사진 1장을 올렸어요')).toBeNull()
    expect(screen.getByText('1장은 확인이 필요해요')).toBeTruthy()
    expect(announceSettlement).toHaveBeenCalledWith(expect.objectContaining({ groupId: 101, groupName: '밥친구들', settlement: expect.objectContaining({ reward: expect.any(Number) }) }))

    fireEvent.click(screen.getByRole('button', { name: '동네 고르기' }))
    const sheet = await screen.findByRole('dialog', { name: '어느 동네에서 찍었나요?' })
    const regionButton = await within(sheet).findAllByRole('button', { name: /동/ }, { timeout: 4000 })
    fireEvent.click(regionButton[1])

    // 한 장만 따로 올린 결과도 Toast로 알린다 (Toast는 3초 뒤 사라지므로 먼저 확인)
    const toast = await screen.findByText(/에 기록했어요$/, undefined, { timeout: 4000 })
    expect(toast.textContent).toMatch(/에 기록했어요/)
    // 같은 사유 문구가 결과 목록과 Toast 설명에 함께 보인다
    expect(screen.getAllByText('위치 정보가 없어 직접 고른 동네로 기록했어요').length).toBeGreaterThan(0)
    await waitFor(() => expect(screen.queryByText('동네를 골라주세요')).toBeNull())
  }, 15_000)
})
