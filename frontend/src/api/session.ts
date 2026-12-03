/** 계정 변경 전에 시작한 요청의 401이 새 로그인까지 취소하지 않게 한다. */
export const AUTH_REQUIRED_EVENT = 'ubaljeok:auth-required'
let revision = 0

export const sessionRevision = () => revision
export const advanceSession = () => ++revision

export function reportUnauthorized(requestRevision: number) {
  if (requestRevision !== revision) return
  advanceSession()
  window.dispatchEvent(new Event(AUTH_REQUIRED_EVENT))
}
