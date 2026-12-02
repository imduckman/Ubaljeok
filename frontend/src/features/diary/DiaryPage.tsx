import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, Navigate } from 'react-router'
import { useGroups } from '../group/application/useGroups'
import { Screen } from '../../shared/components/layout/Screen'
import { Button } from '../../shared/components/ui/Button'
import { PhotoTile } from '../../shared/components/ui/PhotoTile'
import { ProgressBar } from '../../shared/components/ui/ProgressBar'
import { getErrorMessage } from '../../shared/types/api'
import * as api from '../../api/endpoints/diary'
import { DIARY_STYLES, VIDEO_ERRORS, diaryInputValid, isActiveJob, nextSelection, type DiaryConfig, type DiaryJob, type DiaryPhoto, type DiaryStyle } from './types'
import styles from './DiaryPage.module.css'

export function DiaryPage() {
  const { currentGroup, isLoading } = useGroups()
  if (!currentGroup) return isLoading ? <Screen><p role="status">그룹을 불러오는 중이에요.</p></Screen> : <Navigate to="/groups" replace />
  return <DiaryWorkspace key={currentGroup.groupId} groupId={currentGroup.groupId} groupName={currentGroup.name} />
}

export function DiaryWorkspace({ groupId, groupName }: { groupId: number; groupName: string }) {
  const [photos, setPhotos] = useState<DiaryPhoto[]>([])
  const [cursor, setCursor] = useState<number | null>(null)
  const [jobCursor, setJobCursor] = useState<number | null>(null)
  const [jobs, setJobs] = useState<DiaryJob[]>([])
  const [config, setConfig] = useState<DiaryConfig | null>(null)
  const [selected, setSelected] = useState<number[]>([])
  const [representative, setRepresentative] = useState<number | null>(null)
  const [style, setStyle] = useState<DiaryStyle>('cinematic')
  const [prompt, setPrompt] = useState('')
  const [caption, setCaption] = useState('')
  const [music, setMusic] = useState(false)
  const [consent, setConsent] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const submission = useRef<{ fingerprint: string; key: string } | null>(null)
  const submitting = useRef(false)
  const alive = useRef(true)
  const active = jobs.find(isActiveJob)
  const updateJob = useCallback((job: DiaryJob) => setJobs(previous => [job, ...previous.filter(item => item.id !== job.id)]), [])

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    Promise.all([api.diaryConfig(controller.signal), api.diaryPhotos(groupId, undefined, controller.signal), api.diaryJobs(groupId, controller.signal)])
      .then(([nextConfig, page, history]) => {
        if (controller.signal.aborted) return
        setConfig(nextConfig); setPhotos(page.photos); setCursor(page.nextCursor); setJobs(history.jobs); setJobCursor(history.nextCursor); setError('')
      }).catch(reason => { if (!controller.signal.aborted) setError(getErrorMessage(reason, '사진과 영상 목록을 불러오지 못했어요. 다시 불러와 주세요.')) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [groupId, reload])

  useEffect(() => {
    if (!active) return
    const control: { timeout?: ReturnType<typeof setTimeout>; controller?: AbortController; stopped: boolean } = { stopped: false }
    const check = async () => {
      if (document.hidden || control.stopped) return
      const controller = new AbortController()
      control.controller = controller
      try {
        const job = await api.getDiary(active.id, controller.signal)
        if (control.stopped || controller.signal.aborted) return
        updateJob(job)
        if (!isActiveJob(job)) return
      } catch (reason) {
        if (control.stopped || controller.signal.aborted) return
        setError(getErrorMessage(reason, '상태를 확인하지 못했어요. 잠시 후 다시 확인할게요.'))
      }
      const interval = Date.now() - Date.parse(active.createdAt) > 60000 ? 10000 : 3000
      control.timeout = setTimeout(check, interval)
    }
    const visibility = () => {
      if (control.timeout) clearTimeout(control.timeout)
      control.controller?.abort()
      if (!document.hidden) void check()
    }
    control.timeout = setTimeout(check, 3000)
    document.addEventListener('visibilitychange', visibility)
    return () => { control.stopped = true; if (control.timeout) clearTimeout(control.timeout); control.controller?.abort(); document.removeEventListener('visibilitychange', visibility) }
  }, [active, updateJob])

  async function submit() {
    if (submitting.current || !diaryInputValid(selected, representative)) return
    submitting.current = true; setBusy(true); setError('')
    const body = { groupId, photoIds: selected, representativePhotoId: representative!, style, prompt, caption, music: music ? 'default' as const : 'off' as const, externalShareAccepted: consent }
    const fingerprint = JSON.stringify(body)
    if (submission.current?.fingerprint !== fingerprint) submission.current = { fingerprint, key: crypto.randomUUID() }
    try {
      const job = await api.createDiary(body, submission.current.key)
      if (alive.current) { updateJob(job); submission.current = null }
    } catch (reason) {
      if (alive.current) setError(getErrorMessage(reason, '요청을 확인하지 못했어요. 같은 내용으로 다시 누르면 중복 생성 없이 확인해요.'))
    } finally { submitting.current = false; if (alive.current) setBusy(false) }
  }
  function select(id: number) {
    const next = nextSelection(selected, id)
    setSelected(next)
    if (representative === null || !next.includes(representative)) setRepresentative(next[0] ?? null)
    setConsent(false)
  }
  async function morePhotos() {
    if (!cursor || busy) return
    setBusy(true)
    try { const page = await api.diaryPhotos(groupId, cursor); if (alive.current) { setPhotos(old => [...old, ...page.photos]); setCursor(page.nextCursor) } }
    catch (reason) { if (alive.current) setError(getErrorMessage(reason)) }
    finally { if (alive.current) setBusy(false) }
  }
  async function moreJobs() {
    if (!jobCursor || busy) return
    setBusy(true)
    try {
      const page = await api.diaryJobs(groupId, undefined, jobCursor)
      if (alive.current) { setJobs(old => [...old, ...page.jobs.filter(job => !old.some(item => item.id === job.id))]); setJobCursor(page.nextCursor) }
    } catch (reason) { if (alive.current) setError(getErrorMessage(reason)) }
    finally { if (alive.current) setBusy(false) }
  }
  async function resume(id: number) {
    setBusy(true)
    try { const job = await api.resumeDiary(id); if (alive.current) updateJob(job) }
    catch (reason) { if (alive.current) setError(getErrorMessage(reason)) }
    finally { if (alive.current) setBusy(false) }
  }
  async function remove(id: number) {
    if (!window.confirm('이 영상 일기를 삭제할까요?')) return
    setBusy(true)
    try { await api.deleteDiary(id); if (alive.current) setJobs(old => old.filter(job => job.id !== id)) }
    catch (reason) { if (alive.current) setError(getErrorMessage(reason)) }
    finally { if (alive.current) setBusy(false) }
  }
  return <Screen>
    <header className={styles.header}><Link to="/map">지도로 돌아가기</Link><span>{groupName}</span></header>
    <h1>오늘의 추억,<br />어떤 장르로 남길래?</h1>
    <p className={styles.description}>사진 3–5장을 고르면 대표 사진은 짧은 영상으로, 나머지는 추억의 장면으로 이어져요.</p>
    {error && <div role="alert" className={styles.error}><p>{error}</p><Button variant="secondary" onClick={() => { setLoading(true); setReload(value => value + 1) }}>다시 불러오기</Button></div>}
    {loading ? <p role="status">사진과 영상 일기를 불러오는 중이에요.</p> : <>
      {!config?.available && <p role="status" className={styles.notice}>지금은 영상 생성이 준비되지 않았어요. 브라우저 미리보기에서는 사진 선택을 살펴볼 수 있어요. 실제 생성은 서버 연결이 필요해요.</p>}
      {config?.mode === 'mock' && config.available && <p className={styles.notice}>테스트 모드예요. 선택한 사진으로 편집 영상을 만들며, AI 생성 비용은 발생하지 않아요.</p>}
      <section aria-labelledby="diary-photos"><h2 id="diary-photos">1. 함께 찍은 사진 고르기 <small>{selected.length}/5</small></h2>
        {photos.length ? <div className={styles.grid}>{photos.map(photo => <PhotoTile key={photo.id} src={photo.fileUrl} alt={`${photo.regionName} ${photo.visitDate} 사진 ${photo.id}`} selectedOrder={selected.includes(photo.id) ? selected.indexOf(photo.id) + 1 : undefined} isCover={representative === photo.id} onSelect={() => !busy && !active && select(photo.id)} />)}</div> : <p>아직 저장된 사진이 없어요. <Link to="/upload">사진 올리기</Link></p>}
        {cursor && <Button variant="secondary" disabled={busy} onClick={morePhotos}>사진 더 보기</Button>}
        {!!selected.length && <label className={styles.field}>대표 사진<select value={representative ?? ''} disabled={busy || !!active} onChange={event => { setRepresentative(Number(event.target.value)); setConsent(false) }}>{selected.map((id, index) => <option key={id} value={id}>{index + 1}번째 선택 사진</option>)}</select></label>}
        <p className={styles.description}>사진을 고른 순서대로 이어져요. 빼고 다시 고르면 순서를 바꿀 수 있어요.</p>
      </section>
      <fieldset disabled={busy || !!active} className={styles.fields}><legend>2. 우리 이야기의 분위기</legend>
        <div className={styles.styles}>{DIARY_STYLES.map(item => <button type="button" key={item.value} aria-pressed={style === item.value} onClick={() => { setStyle(item.value); setConsent(false) }}><strong>{item.label}</strong><span>{item.description}</span></button>)}</div>
        <label className={styles.field}>어떤 장면을 만들까요?<textarea maxLength={200} value={prompt} onChange={event => { setPrompt(event.target.value); setConsent(false) }} placeholder={style === 'funny' ? '예: 커피잔에서 작은 오리들이 행진해' : '예: 노을이 지는 골목에서 뒤돌아보는 장면'} /></label>
        <label className={styles.field}>영상에 남길 한 줄<input maxLength={80} value={caption} onChange={event => setCaption(event.target.value)} placeholder="우리 또 여기서 만났네" /></label>
        <label className={styles.check}><input type="checkbox" checked={music} onChange={event => setMusic(event.target.checked)} />기본 배경음 넣기</label>
        {config?.externalShareRequired && <div className={styles.notice}>
          <p>대표 사진과 선택한 분위기·프롬프트가 {config.providerLabel ?? '영상 제공자'}로 전송돼요. 사진 속 친구들에게도 동의를 받아 주세요.</p>
          {representative && <img className={styles.preview} src={photos.find(photo => photo.id === representative)?.fileUrl} alt="외부로 전송할 대표 사진" />}
          <p>{DIARY_STYLES.find(item => item.value === style)?.label} · {prompt || '추가 프롬프트 없음'}</p>
          <label className={styles.check}><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} />대표 사진과 프롬프트의 외부 전송에 동의해요</label>
        </div>}
      </fieldset>
      <Button fullWidth disabled={!diaryInputValid(selected, representative) || !config?.available || !!active || jobs.some(job => job.errorCode === 'PROVIDER_SUBMIT_UNKNOWN') || (config.externalShareRequired && !consent)} isLoading={busy} onClick={submit}>영상 일기 만들기</Button>
      <section aria-labelledby="diary-history"><h2 id="diary-history">우리의 영상 일기</h2>
        {!jobs.length && <p>첫 번째 영상 일기를 남겨볼까요?</p>}
        {jobs.map(job => <article key={job.id} className={styles.job}>
          <div className={styles.jobHeader}><strong>{job.style === 'natural' ? '자연스럽게' : DIARY_STYLES.find(item => item.value === job.style)?.label}</strong><span>{job.mode === 'mock' ? '테스트 영상' : 'AI 영상'}</span></div>
          {isActiveJob(job) && <ProgressBar label={{ queued: '차례를 기다리는 중이에요', generating: '대표 사진을 영상으로 만드는 중이에요', editing: '추억을 한 편으로 엮는 중이에요', completed: '', failed: '' }[job.status]} steps={{ total: 3, current: { queued: 1, generating: 2, editing: 3, completed: 3, failed: 1 }[job.status] }} />}
          {job.errorCode && <p role="alert">{VIDEO_ERRORS[job.errorCode] ?? '영상을 완성하지 못했어요. 요청 내용을 확인해 주세요.'}</p>}
          {job.status === 'completed' && job.resultUrl && <video className={styles.video} controls playsInline preload="metadata" src={job.resultUrl}><track kind="captions" /></video>}
          {job.retryable && <Button variant="secondary" disabled={busy} onClick={() => resume(job.id)}>기존 작업 이어서 확인하기</Button>}
          {!isActiveJob(job) && job.errorCode !== 'PROVIDER_SUBMIT_UNKNOWN' && <Button variant="secondary" disabled={busy} onClick={() => remove(job.id)}>영상 삭제하기</Button>}
        </article>)}
        {jobCursor && <Button variant="secondary" disabled={busy} onClick={moreJobs}>이전 영상 더 보기</Button>}
      </section>
    </>}
  </Screen>
}
