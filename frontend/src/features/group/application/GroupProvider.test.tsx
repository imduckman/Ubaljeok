import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { AuthContext, type AuthContextValue } from '../../auth/application/authContext'
import { GroupProvider } from './GroupProvider'
import { useGroups } from './useGroups'
import * as api from '../../../api/endpoints/groups'
import type { Group } from '../domain/Group'

vi.mock('../../../api/endpoints/groups', () => ({ listMyGroups: vi.fn(), createGroup: vi.fn(), leaveGroup: vi.fn() }))
const group: Group = { groupId: 501, name: '새 그룹', inviteCode: 'TEST01', members: [] }
const auth: AuthContextValue = { user: { userId: 1, loginId: 'test', nickname: '검증' }, isCheckingSession: false, login: vi.fn(), signup: vi.fn(), logout: vi.fn() }

function Probe() {
  const state = useGroups()
  return <><p>{state.groups.map(item => item.name).join(',') || '그룹 없음'}</p><button onClick={() => void state.createGroup({ name: '새 그룹' })}>생성</button><button onClick={() => void state.refreshGroups()}>조회</button><button onClick={() => void state.leaveGroup(501)}>탈퇴</button></>
}
const renderGroups = () => render(<AuthContext.Provider value={auth}><GroupProvider><Probe /></GroupProvider></AuthContext.Provider>)
afterEach(() => vi.resetAllMocks())

it('생성 전 시작한 조회가 나중에 끝나도 생성 결과를 지우지 않는다', async () => {
  let finish!: (groups: Group[]) => void
  vi.mocked(api.listMyGroups).mockReturnValue(new Promise(done => { finish = done }))
  vi.mocked(api.createGroup).mockResolvedValue(group)
  renderGroups()
  fireEvent.click(screen.getByRole('button', { name: '생성' }))
  await screen.findByText('새 그룹')
  await act(async () => finish([]))
  expect(screen.getByText('새 그룹')).toBeTruthy()
  expect(vi.mocked(api.listMyGroups).mock.calls[0][0]?.aborted).toBe(true)
})

it('탈퇴 후 늦은 목록 응답이 그룹을 되살리지 않는다', async () => {
  let finish!: (groups: Group[]) => void
  vi.mocked(api.listMyGroups).mockResolvedValueOnce([group]).mockReturnValueOnce(new Promise(done => { finish = done }))
  vi.mocked(api.leaveGroup).mockResolvedValue()
  renderGroups()
  await screen.findByText('새 그룹')
  fireEvent.click(screen.getByRole('button', { name: '조회' }))
  await waitFor(() => expect(api.listMyGroups).toHaveBeenCalledTimes(2))
  fireEvent.click(screen.getByRole('button', { name: '탈퇴' }))
  await screen.findByText('그룹 없음')
  await act(async () => finish([group]))
  expect(screen.getByText('그룹 없음')).toBeTruthy()
})
