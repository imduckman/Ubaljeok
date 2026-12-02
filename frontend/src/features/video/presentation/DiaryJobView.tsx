import { Chip } from '../../../shared/components/ui/Chip'
import { ProgressBar } from '../../../shared/components/ui/ProgressBar'
import { RESULT_MISSING, VIDEO_ERROR_TEXT, statusText, stepOf, styleLabel, type DiaryJob, type GroupPhoto } from '../domain/Video'
import styles from './Video.module.css'

const FAILURE_TEXT: Record<string, string> = {
  ...VIDEO_ERROR_TEXT,
  [RESULT_MISSING]: '완성된 영상 파일을 찾지 못했어요.',
}

interface DiaryJobViewProps {
  job: DiaryJob
  representative: GroupPhoto | undefined
}

/** 만드는 중 · 완성 · 실패 화면의 본문 */
export function DiaryJobView({ job, representative }: DiaryJobViewProps) {
  const step = stepOf(job.status)
  const title = job.caption?.trim()

  // 결과 파일이 없는 '완료'는 normalizeJob에서 실패로 바뀌어 여기로 오지 않는다
  if (job.status === 'completed' && job.resultUrl) {
    return (
      <div className={styles.resultCard}>
        {/* 영상 제목은 영상 위에 글씨로 넣지 않고 여기와 지난 영상 목록에서 제목으로 보여준다 */}
        {title ? <p className={styles.resultTitle}>{title}</p> : null}
        <video className={styles.player} src={job.resultUrl} controls playsInline loop aria-label={title ? `${title} 영상` : '완성된 영상 일기'} />
        <div className={styles.resultMeta}>
          {job.mode === 'mock' ? <Chip tone="gold">테스트 영상</Chip> : null}
          <Chip>{styleLabel(job.style)}</Chip>
        </div>
        {job.mode === 'mock' ? <p className={styles.mockNote}>실제 AI 대신 고른 사진을 이어 붙인 테스트 영상이에요.</p> : null}
      </div>
    )
  }

  if (job.status === 'failed') {
    return (
      <div className={styles.failCard} role="alert">
        <p className={styles.failTitle}>{statusText('failed')}</p>
        <p className={styles.failText}>{FAILURE_TEXT[job.errorCode ?? ''] ?? '잠시 후 다시 시도해 주세요.'}</p>
        <p className={styles.failText}>
          {job.retryable ? '처음부터 다시 만들지 않고 멈춘 곳부터 이어서 확인할 수 있어요.' : '사진을 다시 골라 새로 만들어 주세요.'}
        </p>
      </div>
    )
  }

  return (
    <div className={styles.progressCard}>
      {representative ? (
        <div className={styles.progressPhoto}>
          <img src={representative.fileUrl} alt="대표 사진" />
          <span className={styles.progressPulse} aria-hidden="true" />
        </div>
      ) : null}
      <div role="status">
        <ProgressBar label={statusText(job.status)} caption={step ? `${step}/3` : undefined} steps={{ total: 3, current: step ?? 1 }} />
      </div>
      <p className={styles.progressHint}>몇 분 걸릴 수 있어요. 앱을 나갔다 와도 계속 만들어지고, 다 되면 여기서 볼 수 있어요.</p>
    </div>
  )
}
