import type { UploadPhotoResponse } from '../domain/Photo'
import { batchNotices, singleNotice } from './uploadNotices'
import type { UploadItem, UploadOutcome } from './usePhotoUpload'

const item = { id: 'photo-1', file: new File([], 'a.jpg'), previewUrl: 'blob:a', status: 'done' } as UploadItem

function uploaded(regionName: string, rewardEligible = true): UploadOutcome {
  const result: UploadPhotoResponse = {
    photo: { id: 1, takenAt: null, locationSource: 'exif', rewardEligible, ineligibleReason: rewardEligible ? null : 'older_than_30_days' },
    visit: { id: 1, regionCode: '4111560000', regionName, visitDate: '2026-11-29', rewardEligible, isNewVisit: true },
  }
  return { ok: true, item, result }
}

const needsRegion: UploadOutcome = { ok: false, item, state: { status: 'needsRegion', message: '위치 정보가 없어요.' } }
const failed: UploadOutcome = { ok: false, item, state: { status: 'failed', message: '사진을 올리지 못했어요.', retryable: true } }

describe('batchNotices', () => {
  it('올린 장수와 동네를 알린다. 동네가 많으면 두 곳 + 외 N곳', () => {
    expect(batchNotices([uploaded('행궁동'), uploaded('행궁동')])).toEqual([
      { tone: 'info', title: '사진 2장을 올렸어요', description: '행궁동에 기록했어요' },
    ])
    expect(batchNotices([uploaded('행궁동'), uploaded('영통1동'), uploaded('파장동'), uploaded('광교1동')])[0].description).toBe(
      '행궁동, 영통1동 외 2곳에 기록했어요',
    )
  })

  it('확인이 필요한 사진이 있으면 오류 Toast를 하나 더 띄운다', () => {
    const notices = batchNotices([uploaded('행궁동'), needsRegion, failed])
    expect(notices[1]).toEqual({ tone: 'error', title: '2장은 확인이 필요해요', description: '위치가 없는 사진은 동네를 골라주세요' })
    expect(batchNotices([failed])).toEqual([{ tone: 'error', title: '1장은 확인이 필요해요', description: '아래에서 다시 올리거나 확인해 주세요' }])
  })

  it('아무것도 없으면 알리지 않는다', () => {
    expect(batchNotices([])).toEqual([])
  })
})

describe('코인 Toast가 뜬 결과', () => {
  const withCoin = (reward: number, tollPaid = 0): UploadOutcome => {
    const outcome = uploaded('행궁동')
    if (outcome.ok) outcome.result.settlement = { reward, tollPaid, balance: 440 }
    return outcome
  }

  it('묶음에서 코인 Toast가 있으면 "올렸어요" 안내는 생략하고 확인 필요 안내만 남긴다', () => {
    expect(batchNotices([withCoin(100), uploaded('영통1동')])).toEqual([])
    expect(batchNotices([withCoin(0, 30), failed]).map((notice) => notice.title)).toEqual(['1장은 확인이 필요해요'])
  })

  it('정산이 0이면 평소처럼 안내한다', () => {
    expect(batchNotices([withCoin(0)])[0].title).toBe('사진 1장을 올렸어요')
    expect(singleNotice(withCoin(0))?.title).toBe('행궁동에 기록했어요')
  })

  it('한 장 올리기에서 코인 Toast가 있으면 따로 알리지 않는다', () => {
    expect(singleNotice(withCoin(10))).toBeNull()
  })
})

describe('singleNotice', () => {
  it('성공하면 동네와 코인 대상 여부를 알린다', () => {
    expect(singleNotice(uploaded('행궁동'))).toEqual({ tone: 'info', title: '행궁동에 기록했어요', description: '코인 대상 방문이에요' })
    expect(singleNotice(uploaded('행궁동', false))?.description).toBe('30일이 지난 사진이라 코인은 받을 수 없어요')
  })

  it('실패하면 오류로 알린다', () => {
    expect(singleNotice(failed)).toEqual({ tone: 'error', title: '사진을 올리지 못했어요', description: '사진을 올리지 못했어요.' })
    expect(singleNotice(needsRegion)?.title).toBe('동네를 다시 골라주세요')
  })
})
