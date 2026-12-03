import { useEffect, useId, useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router'
import { getDiaryConfig, listGroupPhotos } from '../api/endpoints/diary'
import { USE_MOCK_API } from '../api/client'
import { Screen } from '../shared/components/layout/Screen'
import { BottomSheet } from '../shared/components/ui/BottomSheet'
import { Button } from '../shared/components/ui/Button'
import { Character } from '../shared/components/ui/Character'
import { ApiError, getErrorMessage } from '../shared/types/api'
import { useGroups } from '../features/group/application/useGroups'
import { useDiaryJob } from '../features/video/application/useDiaryJob'
import { DiaryJobView } from '../features/video/presentation/DiaryJobView'
import { DiaryPhotoPicker } from '../features/video/presentation/DiaryPhotoPicker'
import { StylePicker } from '../features/video/presentation/StylePicker'
import { MusicPicker } from '../features/video/presentation/MusicPicker'
import {
  CAPTION_MAX_LENGTH,
  MAX_DIARY_PHOTOS,
  MIN_DIARY_PHOTOS,
  PROMPT_EXAMPLES,
  PROMPT_MAX_LENGTH,
  isFinished,
  styleLabel,
  validateSelection,
  type DiaryConfig,
  type DiaryJob,
  type DiaryMusic,
  type DiaryStyle,
  type GroupPhoto,
} from '../features/video/domain/Video'
import pageStyles from './Pages.module.css'
import styles from './VideoPage.module.css'

type PhotosState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'unavailable' }
  | { status: 'ready'; photos: GroupPhoto[] }

/** 서버에 아직 없는 API(404·405·501)는 '준비 중'으로 보여준다. 실제 API 모드에서 백엔드 구현 전에 화면이 깨지지 않게 한다 */
function isNotReady(error: unknown): boolean {
  return error instanceof ApiError && [404, 405, 501].includes(error.status)
}

/** 지난 영상 목록에 보일 이름: 영상 제목이 있으면 제목, 없으면 스타일 이름 */
function jobTitle(job: DiaryJob): string {
  return job.caption?.trim() || `${styleLabel(job.style)} 영상`
}

function jobDate(job: DiaryJob): string {
  const date = new Date(job.createdAt)
  return Number.isNaN(date.getTime()) ? '' : `${date.getMonth() + 1}월 ${date.getDate()}일`
}

/** 영상 일기: 사진 3–5장 · 대표 사진 · 스타일 (+ 장면 · 영상 제목 · 음악) → 만들기 → 진행 → 재생 */
export function VideoPage() {
  const { currentGroup, isLoading } = useGroups()
  const groupId = currentGroup?.groupId ?? null

  if (!currentGroup || groupId === null) {
    if (isLoading) {
      return (
        <Screen>
          <p className={pageStyles.status} role="status">
            불러오는 중…
          </p>
        </Screen>
      )
    }
    return <Navigate to="/groups" replace />
  }

  // 그룹이 바뀌면 고른 사진·작업을 모두 새로 시작한다
  return <VideoDiary key={groupId} groupId={groupId} groupName={currentGroup.name} />
}

function VideoDiary({ groupId, groupName }: { groupId: number; groupName: string }) {
  const navigate = useNavigate()
  const promptId = useId()
  const captionId = useId()
  const extrasId = useId()
  const [photosState, setPhotosState] = useState<PhotosState>({ status: 'loading' })
  const [reloadKey, setReloadKey] = useState(0)
  const [config, setConfig] = useState<DiaryConfig | null>(null)
  // 고른 사진과 대표 사진은 같이 바뀌므로 한 상태로 둔다 (빠르게 여러 번 눌러도 어긋나지 않게)
  const [selection, setSelection] = useState<{ ids: number[]; representativeId: number | null }>({ ids: [], representativeId: null })
  const { ids: selectedIds, representativeId } = selection
  const [style, setStyle] = useState<DiaryStyle>('drama')
  const [isExtrasOpen, setIsExtrasOpen] = useState(false)
  const [prompt, setPrompt] = useState('')
  const [caption, setCaption] = useState('')
  const [music, setMusic] = useState<DiaryMusic>('off')
  const [consented, setConsented] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<DiaryJob | null>(null)
  const diary = useDiaryJob(groupId)

  useEffect(() => {
    let isActive = true
    listGroupPhotos(groupId)
      .then((photos) => isActive && setPhotosState({ status: 'ready', photos }))
      .catch((error: unknown) => {
        if (!isActive) return
        setPhotosState(isNotReady(error) ? { status: 'unavailable' } : { status: 'error', message: getErrorMessage(error, '사진을 불러오지 못했어요.') })
      })
    return () => {
      isActive = false
    }
  }, [groupId, reloadKey])

  // 설정을 못 불러와도 만들기는 막지 않는다 (동의가 필요하면 서버가 VIDEO_CONSENT_REQUIRED로 알려준다)
  useEffect(() => {
    let isActive = true
    getDiaryConfig()
      .then((next) => isActive && setConfig(next))
      .catch(() => {})
    return () => {
      isActive = false
    }
  }, [])

  // 누른 순서가 영상 순서. 처음 고른 사진이 대표가 되고, 대표를 빼면 다음 사진이 대표가 된다.
  const toggle = (photoId: number) => {
    setConsented(false)
    setSelection((current) => {
      if (current.ids.includes(photoId)) {
        const ids = current.ids.filter((id) => id !== photoId)
        return { ids, representativeId: current.representativeId === photoId ? (ids[0] ?? null) : current.representativeId }
      }
      if (current.ids.length >= MAX_DIARY_PHOTOS) return current
      return { ids: [...current.ids, photoId], representativeId: current.representativeId ?? photoId }
    })
  }

  const chooseRepresentative = (photoId: number) => setSelection((current) => ({ ...current, representativeId: photoId }))

  const needsConsent = config?.externalShareRequired === true
  const selectionProblem = validateSelection(selectedIds, representativeId) ?? (needsConsent && !consented ? '외부 전송에 동의해 주세요' : null)
  const photos = photosState.status === 'ready' ? photosState.photos : []
  const { job } = diary
  const representative = photos.find((photo) => photo.id === (job?.representativePhotoId ?? representativeId))
  const pastJobs = diary.history.filter((item) => isFinished(item.status) && item.id !== job?.id)
  const extrasFilled = [prompt.trim() && '장면', caption.trim() && '영상 제목', music !== 'off' && '음악'].filter(Boolean)

  const submit = () => {
    if (selectionProblem || representativeId === null) return
    const trimmedPrompt = prompt.trim()
    const trimmedCaption = caption.trim()
    void diary.start({
      groupId,
      photoIds: selectedIds,
      representativePhotoId: representativeId,
      style,
      prompt: trimmedPrompt || undefined,
      caption: trimmedCaption || undefined,
      music,
      ...(needsConsent ? { externalShareAccepted: consented, externalShareScope: 'all_photos' } : {}),
    })
  }

  const confirmDelete = async () => {
    if (!deleteTarget) return
    await diary.remove(deleteTarget.id)
    setDeleteTarget(null)
  }

  // 완성·실패 화면에서 뒤로 가면 직전 단계(고르기 화면)로, 고르기·만드는 중에는 지도로
  const canGoBackToForm = job !== null && isFinished(job.status)
  const backIcon = (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 18l-6-6 6-6" />
    </svg>
  )
  const topBar = (
    <div className={pageStyles.topBar}>
      {canGoBackToForm ? (
        <button type="button" className={`${pageStyles.backLink} ${styles.backButton}`} aria-label="영상 만들기 화면으로 돌아가기" onClick={diary.reset}>
          {backIcon}
        </button>
      ) : (
        <Link to="/map" className={pageStyles.backLink} aria-label="지도로 돌아가기">
          {backIcon}
        </Link>
      )}
      <Link to="/groups" className={pageStyles.groupPill} aria-label={`${groupName} 영상 일기, 그룹 바꾸기`}>
        <span className={pageStyles.groupPillAvatar} aria-hidden="true">
          {groupName.charAt(0)}
        </span>
        {groupName}
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </Link>
    </div>
  )

  const historyList =
    pastJobs.length > 0 ? (
      <section className={styles.section} aria-labelledby="diary-history">
        <h2 id="diary-history" className={styles.sectionTitle}>
          지난 영상 일기
        </h2>
        <ul className={styles.historyList}>
          {pastJobs.map((item) => (
            <li key={item.id}>
              <button type="button" className={styles.historyItem} onClick={() => diary.open(item)}>
                <span className={styles.historyTitle}>{jobTitle(item)}</span>
                <span className={styles.historyMeta}>{item.status === 'completed' ? jobDate(item) : '만들지 못했어요'}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    ) : null

  const deleteSheet = (
    <BottomSheet
      isOpen={deleteTarget !== null}
      title="이 영상을 지울까요?"
      description="그룹 멤버 모두에게서 사라지고, 되돌릴 수 없어요."
      onClose={() => setDeleteTarget(null)}
    >
      <div className={styles.confirmRow}>
        <Button variant="secondary" disabled={diary.isSubmitting} onClick={() => setDeleteTarget(null)}>
          취소
        </Button>
        <Button isLoading={diary.isSubmitting} onClick={() => void confirmDelete()}>
          지우기
        </Button>
      </div>
    </BottomSheet>
  )

  // 들어오자마자: 이 그룹에서 진행 중인 작업이 있는지 먼저 확인한다
  if (diary.isRestoring) {
    return (
      <Screen>
        {topBar}
        <p className={pageStyles.status} role="status">
          불러오는 중…
        </p>
      </Screen>
    )
  }

  // 작업이 시작된 뒤: 진행 · 완성 · 실패
  if (job) {
    const footer = diary.needsLogin ? (
      <Button onClick={() => navigate('/login')}>다시 로그인</Button>
    ) : job.status === 'completed' ? (
      <>
        <Button variant="secondary" onClick={() => setDeleteTarget(job)}>
          영상 지우기
        </Button>
        <Button onClick={diary.reset}>새로 만들기</Button>
      </>
    ) : job.status === 'failed' ? (
      <>
        <Button variant="secondary" onClick={diary.reset}>
          사진 다시 고르기
        </Button>
        {job.retryable ? (
          <Button isLoading={diary.isSubmitting} onClick={() => void diary.resume(job.id)}>
            이어서 확인하기
          </Button>
        ) : null}
      </>
    ) : null

    return (
      <Screen footer={footer}>
        {topBar}
        <div className={styles.heading}>
          <h1 className={styles.title}>
            {job.status === 'completed' ? '영상 일기가 완성됐어요' : job.status === 'failed' ? (job.retryable ? '이어서 확인해 볼까요?' : '다시 만들어 볼까요?') : '영상을 만들고 있어요'}
          </h1>
        </div>
        <div className={styles.sections}>
          <DiaryJobView job={job} representative={representative} />
          {diary.errorMessage ? (
            <p className={styles.error} role="alert">
              {diary.errorMessage}
            </p>
          ) : null}
          {job.status === 'completed' ? historyList : null}
        </div>
        {deleteSheet}
      </Screen>
    )
  }

  // 만들기 전: 고르기
  const footer =
    photosState.status === 'ready' && photos.length >= MIN_DIARY_PHOTOS && config?.available !== false ? (
      <div className={styles.footerStack}>
        <p className={styles.footerHint} aria-live="polite">
          {selectionProblem ?? `${selectedIds.length}장으로 영상을 만들어요`}
        </p>
        <Button fullWidth disabled={Boolean(selectionProblem)} isLoading={diary.isSubmitting} onClick={submit}>
          영상 만들기
        </Button>
      </div>
    ) : null

  return (
    <Screen footer={footer}>
      {topBar}
      <div className={styles.heading}>
        <h1 className={styles.title}>영상 일기 만들기</h1>
        <p className={styles.subtitle}>
          사진 {MIN_DIARY_PHOTOS}–{MAX_DIARY_PHOTOS}장을 고르면 그날을 담은 짧은 영상이 돼요.
        </p>
        {USE_MOCK_API || config?.mode === 'mock' ? <p className={styles.mockBanner}>지금은 실제 AI 대신 테스트 영상으로 만들어요</p> : null}
      </div>

      {photosState.status === 'loading' ? (
        <p className={pageStyles.status} role="status">
          사진을 불러오는 중…
        </p>
      ) : photosState.status === 'unavailable' || config?.available === false ? (
        <div className={styles.centerBox} role="status">
          <Character size={52} />
          <p className={styles.emptyTitle}>영상 일기는 아직 준비 중이에요. 곧 만들 수 있어요.</p>
          <Button variant="secondary" onClick={() => navigate('/map')}>
            지도로 가기
          </Button>
        </div>
      ) : photosState.status === 'error' ? (
        <div className={styles.centerBox} role="alert">
          <p>{photosState.message}</p>
          <Button
            variant="secondary"
            onClick={() => {
              setPhotosState({ status: 'loading' })
              setReloadKey((key) => key + 1)
            }}
          >
            다시 불러오기
          </Button>
        </div>
      ) : photos.length < MIN_DIARY_PHOTOS ? (
        <div className={styles.sections}>
          <div className={styles.centerBox}>
            <Character size={52} />
            <p className={styles.emptyTitle}>
              {photos.length === 0 ? '영상에 넣을 사진이 아직 없어요. 사진부터 올려볼까요?' : `사진이 ${MIN_DIARY_PHOTOS}장 이상 있어야 영상을 만들 수 있어요.`}
            </p>
            <Button onClick={() => navigate('/upload')}>사진 올리기</Button>
          </div>
          {historyList}
        </div>
      ) : (
        <div className={styles.sections}>
          <section className={styles.section} aria-labelledby="diary-photos">
            <div className={styles.sectionHeader}>
              <h2 id="diary-photos" className={styles.sectionTitle}>
                사진 고르기
              </h2>
              <span className={styles.counter}>
                {selectedIds.length}/{MAX_DIARY_PHOTOS}
              </span>
            </div>
            <DiaryPhotoPicker
              photos={photos}
              selectedIds={selectedIds}
              representativeId={representativeId}
              onToggle={toggle}
              onChooseRepresentative={chooseRepresentative}
            />
          </section>

          <section className={styles.section} aria-labelledby="diary-style">
            <h2 id="diary-style" className={styles.sectionTitle}>
              스타일
            </h2>
            <StylePicker value={style} onChange={(value) => { setStyle(value); setConsented(false) }} />
          </section>

          {/* 고르지 않아도 되는 것들은 접어 둬서 한 화면에서 끝낼 수 있게 한다 */}
          <section className={styles.extras}>
            <button
              type="button"
              className={styles.extrasToggle}
              aria-expanded={isExtrasOpen}
              aria-controls={extrasId}
              onClick={() => setIsExtrasOpen((open) => !open)}
            >
              <span>
                더 꾸미기 <span className={styles.optional}>(선택)</span>
              </span>
              <span className={styles.extrasSummary}>
                {!isExtrasOpen && extrasFilled.length > 0 ? `${extrasFilled.join('·')} 입력함` : null}
                <svg
                  className={isExtrasOpen ? styles.chevronOpen : styles.chevron}
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.6"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </span>
            </button>

            {isExtrasOpen ? (
              <div id={extrasId} className={styles.extrasBody}>
                <div className={styles.field}>
                  <label htmlFor={promptId} className={styles.fieldLabel}>
                    어떤 장면을 만들까요?
                  </label>
                  <p className={styles.fieldNote}>영상에 글씨로 나오지 않고, 선택한 사진을 어떤 이야기로 이어갈지 AI에게 알려줘요.</p>
                  <textarea
                    id={promptId}
                    className={styles.textarea}
                    rows={2}
                    maxLength={PROMPT_MAX_LENGTH}
                    placeholder={style === 'natural' ? '' : PROMPT_EXAMPLES[style]}
                    value={prompt}
                    onChange={(event) => { setPrompt(event.target.value); setConsented(false) }}
                  />
                  <span className={styles.textCount}>
                    {prompt.length}/{PROMPT_MAX_LENGTH}
                  </span>
                </div>

                <div className={styles.field}>
                  <label htmlFor={captionId} className={styles.fieldLabel}>
                    영상 제목
                  </label>
                  <p className={styles.fieldNote}>완성 화면과 영상 목록에 제목으로 보여요.</p>
                  <input
                    id={captionId}
                    className={styles.input}
                    type="text"
                    maxLength={CAPTION_MAX_LENGTH}
                    placeholder="2026.11 행궁동 산책"
                    value={caption}
                    onChange={(event) => setCaption(event.target.value)}
                  />
                  <span className={styles.textCount}>
                    {caption.length}/{CAPTION_MAX_LENGTH}
                  </span>
                </div>

                <div className={styles.field} role="group" aria-labelledby="diary-music">
                  <span id="diary-music" className={styles.fieldLabel}>
                    배경 음악
                  </span>
                  <MusicPicker value={music} onChange={setMusic} />
                  {USE_MOCK_API && music === 'default' ? <p className={styles.fieldHint}>테스트 영상에는 음악이 들어가지 않아요. 실제 영상에서 적용돼요.</p> : null}
                </div>
              </div>
            ) : null}
          </section>

          {needsConsent ? (
            <label className={styles.consent}>
              <input type="checkbox" checked={consented} onChange={(event) => setConsented(event.target.checked)} />
              <span>선택한 사진 {selectedIds.length}장 전체와 장면 설명을 {config?.providerLabel ?? '외부 영상 서비스'}에 보내 영상을 만드는 데 동의해요.</span>
            </label>
          ) : null}

          {diary.errorMessage ? (
            <p className={styles.error} role="alert">
              {diary.errorMessage}
            </p>
          ) : null}

          {historyList}
        </div>
      )}
    </Screen>
  )
}
