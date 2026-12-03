import { request } from './client'
import { AUTH_REQUIRED_EVENT, advanceSession } from './session'

afterEach(() => vi.unstubAllGlobals())


it('보호 API의 401은 인증 해제를 알리고 원래 오류도 전달한다', async () => {
  const expired = vi.fn()
  window.addEventListener(AUTH_REQUIRED_EVENT, expired)
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: '로그인 필요' } }), { status: 401 })))
  try {
    await expect(request('/groups')).rejects.toMatchObject({ status: 401, code: 'UNAUTHORIZED' })
    expect(expired).toHaveBeenCalledTimes(1)
    await expect(request('/auth/login')).rejects.toMatchObject({ status: 401 })
    expect(expired).toHaveBeenCalledTimes(1)
  } finally {
    window.removeEventListener(AUTH_REQUIRED_EVENT, expired)
  }
})

it('이전 세션에서 시작한 요청의 401은 새 로그인을 해제하지 않는다', async () => {
  let resolve!: (response: Response) => void
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(done => { resolve = done })))
  const expired = vi.fn()
  window.addEventListener(AUTH_REQUIRED_EVENT, expired)
  try {
    const pending = request('/groups')
    advanceSession()
    resolve(new Response('{}', { status: 401 }))
    await expect(pending).rejects.toMatchObject({ status: 401 })
    expect(expired).not.toHaveBeenCalled()
  } finally {
    window.removeEventListener(AUTH_REQUIRED_EVENT, expired)
  }
})
