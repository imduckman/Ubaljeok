import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { RegionBoundaryMap } from './RegionBoundaryMap'
import { suwonRegion } from './mapRegions'

const mapState = vi.hoisted(() => ({ click: null as null | ((event: unknown) => void), addPopup: vi.fn() }))
vi.mock('maplibre-gl', () => ({
  setWorkerUrl: vi.fn(),
  Map: class {
    on(...args: unknown[]) { if (args[0] === 'click') mapState.click = args[2] as (event: unknown) => void; return this }
    once(_event: string, callback: () => void) { callback(); return this }
    remove() {}
  },
  Popup: class {
    setLngLat() { return this }
    setText() { return this }
    addTo() { mapState.addPopup(); return this }
    remove() {}
  },
}))
vi.mock('../api/endpoints/visits', () => ({ getVisitMap: vi.fn().mockResolvedValue({ groupId: 1, regions: [] }) }))
vi.mock('./mapBuildingMarkers', () => ({ mountBuildingMarkers: vi.fn() }))
const boundaries = { type: 'FeatureCollection' as const, features: [] }

it('경계 조회 실패 후 사용자가 재시도할 수 있다', async () => {
  const loadBoundaries = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(boundaries)
  render(<RegionBoundaryMap groupId={1} region={{ ...suwonRegion, loadBoundaries }} />)
  await screen.findByText('동네 경계를 불러오지 못했어요.')
  fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }))
  await waitFor(() => expect(loadBoundaries).toHaveBeenCalledTimes(2))
  await waitFor(() => expect(screen.queryByText('동네 경계를 불러오지 못했어요.')).toBeNull())
})

it('동네 카드를 사용하는 지도는 닫을 수 없는 별도 팝업을 남기지 않는다', async () => {
  mapState.addPopup.mockClear()
  mapState.click = null
  const selected = vi.fn()
  render(<RegionBoundaryMap groupId={1} region={{ ...suwonRegion, loadBoundaries: vi.fn().mockResolvedValue(boundaries) }} onSelectRegion={selected} />)
  await waitFor(() => expect(mapState.click).not.toBeNull())
  act(() => mapState.click?.({ features: [{ properties: { adm_nm: '수원시 팔달구 행궁동', regionCode: '4111574000' } }], lngLat: [127, 37] }))
  expect(selected).toHaveBeenCalledWith({ regionCode: '4111574000', name: '행궁동' })
  expect(mapState.addPopup).not.toHaveBeenCalled()
})
