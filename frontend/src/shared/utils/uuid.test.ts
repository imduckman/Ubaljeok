import { createRequestId, createUuid } from './uuid'

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

for (const [name, create] of [['createUuid', createUuid], ['createRequestId', createRequestId]] as const) {
  describe(name, () => {
    it('UUID v4 형식을 만든다', () => {
      expect(create()).toMatch(UUID_V4)
    })

    it('randomUUID가 없는 HTTP 환경에서도 서로 다른 UUID v4를 만든다', () => {
      vi.stubGlobal('crypto', { getRandomValues: globalThis.crypto.getRandomValues.bind(globalThis.crypto) })
      try {
        const ids = Array.from({ length: 20 }, () => create())
        expect(ids.every(id => UUID_V4.test(id))).toBe(true)
        expect(new Set(ids).size).toBe(ids.length)
      } finally {
        vi.unstubAllGlobals()
      }
    })
  })
}
