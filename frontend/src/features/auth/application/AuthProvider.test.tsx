import { act, fireEvent, render, screen } from '@testing-library/react'
import { AuthProvider } from './AuthProvider'
import { useAuth } from './useAuth'
import { reportUnauthorized, sessionRevision } from '../../../api/session'
import * as authApi from '../../../api/endpoints/auth'

vi.mock('../../../api/endpoints/auth', () => ({ getMe: vi.fn(), login: vi.fn(), signup: vi.fn(), logout: vi.fn() }))

function State() {
  const auth = useAuth()
  return <><p>{auth.isCheckingSession ? '확인 중' : auth.user?.nickname ?? '로그인 필요'}</p><button onClick={() => void auth.login({ loginId: 'test', password: 'password1234' })}>로그인</button></>
}

it('세션 만료 후 사용자 상태를 비우고 재로그인할 수 있다', async () => {
  vi.mocked(authApi.getMe).mockResolvedValue({ userId: 1, nickname: '첫 계정', loginId: 'first' })
  vi.mocked(authApi.login).mockResolvedValue({ userId: 2, nickname: '새 계정', loginId: 'second' })
  render(<AuthProvider><State /></AuthProvider>)
  await screen.findByText('첫 계정')
  act(() => reportUnauthorized(sessionRevision()))
  expect(screen.getByText('로그인 필요')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '로그인' }))
  await screen.findByText('새 계정')
})
