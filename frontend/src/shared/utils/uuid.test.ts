import { createRequestId } from './uuid'

it('randomUUID가 없는 HTTP 환경에서도 RFC v4 형식의 서로 다른 키를 만든다', () => {
  vi.stubGlobal('crypto', { getRandomValues: globalThis.crypto.getRandomValues.bind(globalThis.crypto) })
  try {
    const ids = Array.from({ length: 20 }, () => createRequestId())
    expect(ids.every(id => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id))).toBe(true)
    expect(new Set(ids).size).toBe(ids.length)
  } finally {
    vi.unstubAllGlobals()
  }
})
