import type { ToastMessage } from '../../../shared/components/toast/toastContext'
import { describeIneligibleReason } from '../domain/Photo'
import type { UploadOutcome } from './usePhotoUpload'

/**
 * 업로드 결과를 Toast 문구로 바꾼다 (UI-STATES 2장: 동작 완료·실패는 상단 Toast).
 * 결과 목록은 화면에 그대로 남고, Toast는 무엇이 끝났는지만 짧게 알린다.
 */

/** "N장 올리기" 묶음이 끝났을 때. 성공 1개 + 확인 필요 1개까지 */
export function batchNotices(outcomes: UploadOutcome[]): ToastMessage[] {
  const succeeded = outcomes.filter((outcome) => outcome.ok)
  const needsAction = outcomes.length - succeeded.length
  const notices: ToastMessage[] = []

  if (succeeded.length > 0) {
    const regions = [...new Set(succeeded.map((outcome) => outcome.result.visit.regionName))]
    const place = regions.length > 2 ? `${regions.slice(0, 2).join(', ')} 외 ${regions.length - 2}곳` : regions.join(', ')
    notices.push({ tone: 'info', title: `사진 ${succeeded.length}장을 올렸어요`, description: `${place}에 기록했어요` })
  }
  if (needsAction > 0) {
    const needsRegion = outcomes.some((outcome) => !outcome.ok && outcome.state.status === 'needsRegion')
    notices.push({
      tone: 'error',
      title: `${needsAction}장은 확인이 필요해요`,
      description: needsRegion ? '위치가 없는 사진은 동네를 골라주세요' : '아래에서 다시 올리거나 확인해 주세요',
    })
  }
  return notices
}

/** 다시 올리기·동네 고르기처럼 한 장만 따로 올렸을 때 */
export function singleNotice(outcome: UploadOutcome): ToastMessage {
  if (outcome.ok) {
    const { photo, visit } = outcome.result
    return {
      tone: 'info',
      title: `${visit.regionName}에 기록했어요`,
      description: photo.rewardEligible ? '코인 대상 방문이에요' : (describeIneligibleReason(photo.ineligibleReason) ?? undefined),
    }
  }
  if (outcome.state.status === 'needsRegion') {
    return { tone: 'error', title: '동네를 다시 골라주세요', description: outcome.state.message }
  }
  return { tone: 'error', title: '사진을 올리지 못했어요', description: outcome.state.message }
}
