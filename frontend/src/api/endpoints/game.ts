import { request, USE_MOCK_API } from '../client'
import { mockServer } from '../mock/mockServer'
import type { Property, PropertyChangeResult } from '../../features/game/domain/Property'
import { sessionRevision } from '../session'

/** 소유 정보를 바꾼 뒤 지도·동네 카드가 다시 불러오도록 알리는 이벤트 이름 */
export const PROPERTIES_CHANGED_EVENT = 'ubaljeok:properties-changed'

/** 같은 그룹의 소유 정보는 잠깐 동안 한 번만 불러온다 (지도 건물 아이콘이 동네마다 묻기 때문). */
const CACHE_MS = 3000
const cache = new Map<number, { at: number; promise: Promise<Property[]> }>()
let cacheRevision = sessionRevision()

/**
 * 모든 그룹이 함께 쓰는 지도판의 소유 정보 (MVP-IMPLEMENTATION.md 4장 `GET /api/game/properties`).
 * 조회 실패는 빈 소유권 목록으로 바꾸지 않고 화면에 전달한다.
 */
export function listProperties(groupId: number, signal?: AbortSignal): Promise<Property[]> {
  // 취소 가능한 화면 요청은 독립 소유해 다른 소비자의 요청까지 취소하지 않는다.
  const fetchProperties = async () => {
    signal?.throwIfAborted()
    const url = `/game/properties?groupId=${groupId}`
    const result = USE_MOCK_API ? await mockServer.listProperties(groupId, signal)
      : (signal ? await request<{ properties: Property[] }>(url, { signal }) : await request<{ properties: Property[] }>(url)).properties
    signal?.throwIfAborted()
    return result
  }
  if (signal) return fetchProperties()
  if (cacheRevision !== sessionRevision()) {
    cache.clear()
    cacheRevision = sessionRevision()
  }
  const cached = cache.get(groupId)
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.promise

  const promise = fetchProperties()
  cache.set(groupId, { at: Date.now(), promise })
  promise.catch(() => {
    if (cache.get(groupId)?.promise === promise) cache.delete(groupId)
  })
  return promise
}

/** 구매·업그레이드 뒤: 캐시를 비우고 지도와 동네 카드에 알린다. */
export function invalidateProperties(groupId: number) {
  cache.clear()
  window.dispatchEvent(new CustomEvent(PROPERTIES_CHANGED_EVENT, { detail: { groupId } }))
}

/** 건물 구매 (그룹장만, 100코인). 같은 요청을 두 번 보내도 한 번만 처리되도록 Idempotency-Key를 붙인다. */
export async function purchaseBuilding(groupId: number, regionCode: string, idempotencyKey: string): Promise<PropertyChangeResult> {
  const result = USE_MOCK_API
    ? await mockServer.purchaseBuilding(groupId, regionCode)
    : await request<PropertyChangeResult>('/game/buildings/purchase', {
        method: 'POST',
        body: JSON.stringify({ groupId, regionCode }),
        headers: { 'Idempotency-Key': idempotencyKey },
      })
  invalidateProperties(groupId)
  return result
}

/** 랜드마크 구매 (우리 그룹 건물, 그룹장만, 80코인) */
export async function upgradeBuilding(groupId: number, regionCode: string, idempotencyKey: string): Promise<PropertyChangeResult> {
  const result = USE_MOCK_API
    ? await mockServer.upgradeBuilding(groupId, regionCode)
    : await request<PropertyChangeResult>('/game/buildings/upgrade', {
        method: 'POST',
        body: JSON.stringify({ groupId, regionCode }),
        headers: { 'Idempotency-Key': idempotencyKey },
      })
  invalidateProperties(groupId)
  return result
}
