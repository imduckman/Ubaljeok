import { afterEach, expect, it, vi } from 'vitest'
import { listProperties, purchaseBuilding, upgradeBuilding } from './game'

vi.mock('../client', () => ({
  USE_MOCK_API: false,
  request: vi.fn(),
}))

import { request } from '../client'
import { ApiError } from '../../shared/types/api'
import { advanceSession } from '../session'

const http = vi.mocked(request)
const property = { regionCode: '4111759000', ownerGroupId: 101, ownerGroupName: '밥친구들', level: 'building' as const }

afterEach(() => http.mockReset())

it('동네별 동시 조회는 한 요청을 공유하고 계정 변경 후에는 다시 조회한다', async () => {
  http.mockResolvedValue({ properties: [property] })
  await Promise.all(Array.from({ length: 44 }, () => listProperties(999)))
  expect(http).toHaveBeenCalledTimes(1)
  advanceSession()
  await listProperties(999)
  expect(http).toHaveBeenCalledTimes(2)
})

it('reads the shared property board for a group', async () => {
  http.mockResolvedValueOnce({ properties: [property] })
  await expect(listProperties(201)).resolves.toEqual([property])
  expect(http).toHaveBeenCalledWith('/game/properties?groupId=201')
})

it('propagates a missing properties API instead of claiming the board is unowned', async () => {
  http.mockRejectedValueOnce(new ApiError(404, 'NOT_FOUND', '없음'))
  await expect(listProperties(202)).rejects.toMatchObject({ status: 404 })
})

it('sends purchase and upgrade with an idempotency key', async () => {
  const result = { property, walletBalance: 240, transactionId: 9 }
  http.mockResolvedValue(result)
  await expect(purchaseBuilding(101, '4111759000', 'key-1')).resolves.toEqual(result)
  expect(http).toHaveBeenCalledWith('/game/buildings/purchase', {
    method: 'POST',
    body: JSON.stringify({ groupId: 101, regionCode: '4111759000' }),
    headers: { 'Idempotency-Key': 'key-1' },
  })
  await upgradeBuilding(101, '4111759000', 'key-2')
  expect(http).toHaveBeenLastCalledWith('/game/buildings/upgrade', {
    method: 'POST',
    body: JSON.stringify({ groupId: 101, regionCode: '4111759000' }),
    headers: { 'Idempotency-Key': 'key-2' },
  })
})
