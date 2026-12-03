import { waitFor } from '@testing-library/react'
import type { Map as MapLibreMap } from 'maplibre-gl'
import type { FeatureCollection } from 'geojson'
import { mountBuildingMarkers } from './mapBuildingMarkers'
import { listProperties } from '../api/endpoints/game'

const markers = vi.hoisted(() => [] as { element: HTMLElement; remove: ReturnType<typeof vi.fn> }[])
vi.mock('maplibre-gl', () => ({ Marker: class {
  constructor({ element }: { element: HTMLElement }) { markers.push({ element, remove: this.remove }) }
  remove = vi.fn()
  setLngLat() { return this }
  addTo() { return this }
} }))
vi.mock('../api/endpoints/game', () => ({ listProperties: vi.fn(), PROPERTIES_CHANGED_EVENT: 'test:properties-changed' }))

const boundaries: FeatureCollection = { type: 'FeatureCollection', features: [
  { type: 'Feature', properties: { regionCode: '4111574000', adm_nm: '수원시 팔달구 행궁동' }, geometry: { type: 'Polygon', coordinates: [[[0,0],[2,0],[2,2],[0,2],[0,0]]] } },
  { type: 'Feature', properties: { regionCode: '4111156000', adm_nm: '수원시 장안구 파장동' }, geometry: { type: 'Polygon', coordinates: [[[2,0],[4,0],[4,2],[2,2],[2,0]]] } },
] }

it('목록을 한 번 조회해 소유 마커를 만들고 흰 건물·소유색 창문을 표시한다', async () => {
  markers.length = 0
  vi.mocked(listProperties).mockResolvedValue([{ regionCode: '4111574000', ownerGroupId: 1, ownerGroupName: '우리', level: 'building' }])
  const controller = new AbortController()
  const selected = vi.fn()
  mountBuildingMarkers({} as MapLibreMap, boundaries, 1, controller.signal, selected, vi.fn())
  await waitFor(() => expect(markers).toHaveLength(1))
  expect(listProperties).toHaveBeenCalledTimes(1)
  expect(markers[0].element.innerHTML).toContain('fill="var(--paper)"')
  expect(markers[0].element.innerHTML).toContain('stroke="currentColor"')
  markers[0].element.click()
  expect(selected).toHaveBeenCalledWith(expect.objectContaining({ regionCode: '4111574000' }))
  controller.abort()
  expect(markers[0].remove).toHaveBeenCalledOnce()
})
