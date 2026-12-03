import { useCallback, useEffect, useRef, useState } from 'react'
import { uploadPhoto } from '../../../api/endpoints/photos'
import { ApiError, getErrorMessage } from '../../../shared/types/api'
import { MAX_PHOTOS_PER_UPLOAD, UNSUPPORTED_PHOTO_MESSAGE, validatePhotoFile, type UploadPhotoResponse } from '../domain/Photo'

/**
 * ready: 올릴 준비됨 / invalid: 올리기 전에 걸러짐(지원하지 않는 형식 등) / uploading: 올리는 중
 * done: 올림 / needsRegion: 위치가 없어 동네를 골라야 함 / failed: 실패
 */
export type UploadItemStatus = 'ready' | 'invalid' | 'uploading' | 'done' | 'needsRegion' | 'failed'

export interface UploadItem {
  id: string
  file: File
  previewUrl: string
  status: UploadItemStatus
  /** invalid·failed·needsRegion일 때 보여줄 문구 */
  message?: string
  /** failed일 때 다시 올리기를 보여줄지 */
  retryable?: boolean
  regionCode?: string
  result?: UploadPhotoResponse
}

export type UploadPhase = 'selecting' | 'uploading' | 'finished'

/** 사진 한 장을 올린 결과. 화면은 이걸 보고 Toast·코인 알림을 띄운다 */
export type UploadOutcome =
  | { ok: true; item: UploadItem; result: UploadPhotoResponse }
  | { ok: false; item: UploadItem; state: Pick<UploadItem, 'status' | 'message' | 'retryable'> }

export interface PhotoUploadCallbacks {
  /** 한 장이 끝날 때마다. single은 다시 올리기·동네 고르기처럼 한 장만 따로 올린 경우 */
  onItemFinished?: (outcome: UploadOutcome, source: 'batch' | 'single') => void
  /** "N장 올리기"로 시작한 묶음이 모두 끝났을 때 */
  onBatchFinished?: (outcomes: UploadOutcome[]) => void
}

let itemSequence = 0

/** 서버 오류를 사진 한 장의 상태로 바꾼다 (API.md `POST /api/photos` Errors) */
function toFailedState(error: unknown): Pick<UploadItem, 'status' | 'message' | 'retryable'> {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'REGION_REQUIRED':
        return { status: 'needsRegion', message: '위치 정보가 없어요. 동네를 골라주면 지도에 남아요.' }
      case 'DUPLICATE_PHOTO':
        return { status: 'failed', message: '이미 이 그룹에 올린 사진이에요', retryable: false }
      case 'UNSUPPORTED_FORMAT':
        return { status: 'failed', message: UNSUPPORTED_PHOTO_MESSAGE, retryable: false }
      case 'FILE_TOO_LARGE':
        return { status: 'failed', message: '사진 용량이 너무 커요', retryable: false }
      case 'NOT_GROUP_MEMBER':
        return { status: 'failed', message: '이 그룹에 사진을 올릴 수 없어요', retryable: false }
      case 'OUT_OF_SUPPORTED_AREA':
        return { status: 'failed', message: '수원시 밖에서 찍은 사진은 올릴 수 없어요', retryable: false }
      case 'UNKNOWN_REGION':
        return { status: 'needsRegion', message: '지원하지 않는 동네예요. 다른 동네를 골라주세요.' }
    }
  }
  return { status: 'failed', message: getErrorMessage(error, '사진을 올리지 못했어요. 다시 시도해 주세요.'), retryable: true }
}

export function usePhotoUpload(groupId: number | null, callbacks: PhotoUploadCallbacks = {}) {
  // 화면이 매번 새 함수를 넘겨도 업로드 흐름이 다시 만들어지지 않게 최신 함수만 기억한다
  const callbacksRef = useRef(callbacks)
  useEffect(() => {
    callbacksRef.current = callbacks
  })
  const [items, setItems] = useState<UploadItem[]>([])
  const [phase, setPhase] = useState<UploadPhase>('selecting')
  const [notice, setNotice] = useState<string | null>(null)
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  // 버튼을 눌렀을 때 최신 목록을 읽기 위한 사본. 화면을 그린 뒤에 맞춰 둔다.
  const itemsRef = useRef(items)
  useEffect(() => {
    itemsRef.current = items
  }, [items])

  const requestsRef = useRef<AbortController | null>(null)
  const uploadQueueRef = useRef<Promise<void>>(Promise.resolve())
  const pendingItemIds = useRef(new Set<string>())
  useEffect(() => {
    requestsRef.current = new AbortController()
    return () => {
      requestsRef.current?.abort()
      itemsRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl))
    }
  }, [])

  const patch = useCallback((id: string, changes: Partial<UploadItem>) => {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, ...changes } : item)))
  }, [])

  const addFiles = useCallback((files: FileList | File[]) => {
    const incoming = Array.from(files)
    const room = MAX_PHOTOS_PER_UPLOAD - itemsRef.current.length
    const accepted = incoming.slice(0, Math.max(room, 0))
    setNotice(
      incoming.length > accepted.length ? `한 번에 ${MAX_PHOTOS_PER_UPLOAD}장까지 올릴 수 있어요. 나머지는 다음에 올려주세요.` : null,
    )
    const created = accepted.map<UploadItem>((file) => {
      const problem = validatePhotoFile(file)
      return {
        id: `photo-${++itemSequence}`,
        file,
        previewUrl: URL.createObjectURL(file),
        status: problem ? 'invalid' : 'ready',
        message: problem ?? undefined,
      }
    })
    setItems((current) => [...current, ...created])
    setPhase('selecting')
  }, [])

  const removeItem = useCallback((id: string) => {
    setItems((current) => {
      const target = current.find((item) => item.id === id)
      if (target) URL.revokeObjectURL(target.previewUrl)
      return current.filter((item) => item.id !== id)
    })
    setNotice(null)
  }, [])

  /** 묶음·재시도·수동 선택 모두 순차 처리하여 정산 응답 순서를 유지한다. */
  const uploadOne = useCallback(
    async (item: UploadItem, signal: AbortSignal, source: 'batch' | 'single', regionCode = item.regionCode): Promise<UploadOutcome | null> => {
      if (groupId === null || signal.aborted || pendingItemIds.current.has(item.id)) return null
      pendingItemIds.current.add(item.id)
      // 대기 중인 사진도 버튼을 잠가 같은 사진이 여러 번 예약되지 않게 한다.
      patch(item.id, { status: 'uploading', message: undefined, regionCode })
      const task = uploadQueueRef.current.then(async (): Promise<UploadOutcome | null> => {
        try {
          if (signal.aborted) return null
          let outcome: UploadOutcome
          try {
            const result = await uploadPhoto({ groupId, file: item.file, regionCode }, signal)
            if (signal.aborted) return null
            patch(item.id, { status: 'done', result })
            outcome = { ok: true, item, result }
          } catch (error) {
            if (signal.aborted) return null
            const state = toFailedState(error)
            patch(item.id, state)
            outcome = { ok: false, item, state }
          }
          callbacksRef.current.onItemFinished?.(outcome, source)
          return outcome
        } finally {
          pendingItemIds.current.delete(item.id)
        }
      })
      // 요청 실패가 다음 사진의 실행을 막지 않도록 대기열은 항상 이어 간다.
      uploadQueueRef.current = task.then(() => undefined, () => undefined)
      return task
    },
    [groupId, patch],
  )

  /** 준비된 사진을 한 장씩 차례로 올린다 */
  const startUpload = useCallback(async () => {
    const queue = itemsRef.current.filter((item) => item.status === 'ready')
    const signal = requestsRef.current?.signal
    if (queue.length === 0 || groupId === null || !signal || signal.aborted) return
    setPhase('uploading')
    setProgress({ done: 0, total: queue.length })
    const outcomes: UploadOutcome[] = []
    for (const [index, item] of queue.entries()) {
      const outcome = await uploadOne(item, signal, 'batch')
      if (signal.aborted) return
      if (outcome) outcomes.push(outcome)
      setProgress({ done: index + 1, total: queue.length })
    }
    setPhase('finished')
    callbacksRef.current.onBatchFinished?.(outcomes)
  }, [groupId, uploadOne])

  const retryItem = useCallback((id: string) => {
    const item = itemsRef.current.find((candidate) => candidate.id === id)
    const signal = requestsRef.current?.signal
    if (item?.status === 'failed' && item.retryable && signal) void uploadOne(item, signal, 'single')
  }, [uploadOne])

  const assignRegion = useCallback((id: string, regionCode: string) => {
    const item = itemsRef.current.find((candidate) => candidate.id === id)
    const signal = requestsRef.current?.signal
    if (item?.status === 'needsRegion' && signal) void uploadOne(item, signal, 'single', regionCode)
  }, [uploadOne])

  const reset = useCallback(() => {
    requestsRef.current?.abort()
    requestsRef.current = new AbortController()
    uploadQueueRef.current = Promise.resolve()
    pendingItemIds.current.clear()
    itemsRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl))
    setItems([])
    setNotice(null)
    setProgress({ done: 0, total: 0 })
    setPhase('selecting')
  }, [])

  const readyCount = items.filter((item) => item.status === 'ready').length
  const invalidCount = items.filter((item) => item.status === 'invalid').length

  return { items, phase, notice, progress, readyCount, invalidCount, addFiles, removeItem, startUpload, retryItem, assignRegion, reset }
}
