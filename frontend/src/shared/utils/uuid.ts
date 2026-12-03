/**
 * UUID v4 만들기.
 * crypto.randomUUID는 HTTPS·localhost(보안 컨텍스트)에서만 있다.
 * 휴대폰으로 HTTP LAN 주소에 접속하면 getRandomValues로 직접 만든다.
 */
export function createUuid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40 // 버전 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80 // RFC 4122 변형
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

// 구매 요청과 영상 작업이 동일한 구현을 사용하도록 기존 이름을 유지한다.
export { createUuid as createRequestId }
