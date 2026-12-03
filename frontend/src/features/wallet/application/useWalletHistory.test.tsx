import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { WalletContext, type WalletContextValue, type WalletLoadResult } from './walletContext'
import { useWalletHistory } from './useWalletHistory'

vi.mock('../../../api/endpoints/regions', () => ({ listRegions: vi.fn().mockResolvedValue([]) }))

it('재조회와 실패 중에도 기존 영수증 데이터를 유지한다', async () => {
  let finish!: (result: WalletLoadResult) => void
  const loadWallet = vi.fn().mockResolvedValueOnce({ status: 'ready', wallet: { balance: 100, transactions: [{ id: 1, type: 'first_visit', amount: 100, regionCode: '4111574000', createdAt: '2026-12-02T12:00:00+09:00' }], nextCursor: null } }).mockReturnValueOnce(new Promise(done => { finish = done }))
  const value: WalletContextValue = { balances: {}, loadStates: {}, recentChanges: {}, loadWallet, announceSettlement: vi.fn(), applyBalance: vi.fn() }
  const { result } = renderHook(() => useWalletHistory(1, true), { wrapper: ({ children }: { children: ReactNode }) => <WalletContext.Provider value={value}>{children}</WalletContext.Provider> })
  await waitFor(() => expect(result.current.state.status).toBe('ready'))
  act(() => result.current.retry())
  expect(result.current.state).toMatchObject({ status: 'ready', refreshing: true, transactions: [{ id: 1 }] })
  await waitFor(() => expect(loadWallet).toHaveBeenCalledTimes(2))
  await act(async () => finish({ status: 'error' }))
  expect(result.current.state).toMatchObject({ status: 'ready', refreshing: false, transactions: [{ id: 1 }], errorMessage: expect.any(String) })
})
