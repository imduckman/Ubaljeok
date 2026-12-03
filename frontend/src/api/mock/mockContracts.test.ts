import { mockServer } from './mockServer'
import { getMockVisitMap } from './mockVisits'
import { getMockProperty } from './mockProperties'

it('새 그룹 업로드 정산·중복·수동 자격 전환·그룹 삭제를 같은 상태에 반영한다', async () => {
  localStorage.clear()
  await mockServer.login({ loginId: 'demo', password: 'demo1234' })
  const group = await mockServer.createGroup({ name: '계약 검증' })
  const id = group.groupId
  const photo = (id: number) => ({ id, takenAt: null, fileUrl: 'data:image/jpeg;base64,test' })
  const first = mockServer.recordPhotoVisit(id, '4111760000', '2026-12-02', true, photo(1))
  expect(first.settlement).toEqual({ reward: 100, tollPaid: 0, balance: 100 })
  expect(mockServer.recordPhotoVisit(id, '4111760000', '2026-12-02', true, photo(2)).settlement.reward).toBe(0)
  expect(mockServer.recordPhotoVisit(id, '4111760000', '2026-12-03', true, photo(3)).settlement.reward).toBe(10)
  expect(mockServer.recordPhotoVisit(id, '4111757000', '2026-12-03', false, photo(4)).settlement.reward).toBe(0)
  expect(mockServer.recordPhotoVisit(id, '4111757000', '2026-12-03', true, photo(5)).settlement.reward).toBe(100)
  expect((await mockServer.listMyGroups()).find(item => item.groupId === id)?.visitedRegionCount).toBe(2)
  const wallet = await mockServer.getWallet(id)
  expect(wallet.balance).toBe(210)
  expect(wallet.transactions.map(row => row.amount)).toEqual([100, 10, 100])
  await mockServer.purchaseBuilding(id, '4111760000')
  expect(getMockProperty('4111760000')?.ownerGroupId).toBe(id)
  await mockServer.deleteGroup(id)
  expect(getMockProperty('4111760000')).toBeUndefined()
  expect(getMockVisitMap(id).regions).toEqual([])
  await expect(mockServer.getWallet(id)).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' })
}, 10_000)
