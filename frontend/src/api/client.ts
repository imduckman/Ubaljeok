import { ApiError } from '../shared/types/api'
import { reportUnauthorized, sessionRevision } from './session'

const API_BASE_URL = '/api'

/** true면 백엔드 없이 브라우저 안의 가짜 API(api/mock)를 사용한다. .env에서 VITE_USE_MOCK=false로 끈다. */
export const USE_MOCK_API = import.meta.env.VITE_USE_MOCK !== 'false'

interface ErrorBody {
  error?: { code?: string; message?: string } | null
  detail?: string
}

/**
 * 모든 실제 API 호출은 이 함수를 거친다.
 * 인증은 서버 세션 + HttpOnly 쿠키 방식이라 credentials: 'include'로 쿠키를 함께 보낸다.
 */
export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const revision = sessionRevision()
  // 사진처럼 FormData를 보낼 때는 브라우저가 multipart 경계값을 직접 붙이도록 Content-Type을 비워 둔다.
  const isFormData = typeof FormData !== 'undefined' && init.body instanceof FormData
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    credentials: 'include',
    headers: isFormData ? init.headers : { 'Content-Type': 'application/json', ...init.headers },
  })

  if (!response.ok) {
    if (response.status === 401 && path !== '/auth/login' && path !== '/auth/signup') {
      reportUnauthorized(revision)
    }
    const body = (await response.json().catch(() => ({}))) as ErrorBody
    const fallbackCode = response.status === 413 ? 'FILE_TOO_LARGE' : 'UNKNOWN'
    const fallbackMessage = response.status === 413 ? '사진 크기가 허용 범위를 넘었어요.' : '요청을 처리하지 못했어요.'
    const message = typeof body.error?.message === 'string' ? body.error.message : typeof body.detail === 'string' ? body.detail : fallbackMessage
    throw new ApiError(response.status, body.error?.code ?? fallbackCode, message)
  }

  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}
