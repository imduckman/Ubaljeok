import { useCallback, useEffect, useState } from 'react'
import { useWalletContext } from './useWallet'
import { listRegions } from '../../../api/endpoints/regions'
import type { WalletTransaction } from '../domain/Wallet'

export type WalletHistoryState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; transactions: WalletTransaction[]; balance: number; hasMore: boolean; refreshing?: boolean; errorMessage?: string }
  | { status: 'error' }

// 동네 이름은 거의 안 바뀌어서 한 번만 불러와 같이 쓴다. 실패하면 다음에 다시 시도한다.
let regionNamesPromise: Promise<Map<string, string>> | null = null
function loadRegionNames(): Promise<Map<string, string>> {
  regionNamesPromise ??= listRegions()
    .then((regions) => new Map(regions.map((region) => [region.regionCode, region.name])))
    .catch(() => {
      regionNamesPromise = null
      return new Map<string, string>()
    })
  return regionNamesPromise
}

/**
 * 지갑 시트의 영수증: 시트를 열 때마다 거래 내역을 새로 불러온다 (구매·보상 직후에도 최신).
 * 동네 코드는 이름으로 바꿔 보여주고, 이름을 못 찾으면 비워 둔다.
 */
export function useWalletHistory(groupId: number, isOpen: boolean) {
  const { loadWallet } = useWalletContext()
  const [state, setState] = useState<WalletHistoryState>({ status: 'idle' })
  const [regionNames, setRegionNames] = useState<Map<string, string>>(new Map())
  const [attempt, setAttempt] = useState(0)
  const fail = useCallback(() => setState(previous => previous.status === 'ready'
    ? { ...previous, refreshing: false, errorMessage: '영수증을 불러오지 못했어요.' }
    : { status: 'error' }), [])

  useEffect(() => {
    if (!isOpen) return
    let isCurrent = true
    // 같은 응답을 공통 잔액에도 반영한다. 새 정산에 밀린 조회는 다시 요청한다.
    const loadCurrentWallet = async () => {
      let result = await loadWallet(groupId)
      while (isCurrent && result.status === 'superseded') result = await loadWallet(groupId)
      return result
    }
    // 이름 조회가 느려도 그동안 바뀐 잔액을 과거 영수증과 조합하지 않도록 지갑은 마지막에 읽는다.
    loadRegionNames()
      .then(async (names) => {
        if (!isCurrent) return
        const result = await loadCurrentWallet()
        if (!isCurrent) return
        if (result.status !== 'ready') {
          fail()
          return
        }
        const { wallet } = result
        setRegionNames(names)
        setState({ status: 'ready', transactions: wallet.transactions ?? [], balance: wallet.balance, hasMore: Boolean(wallet.nextCursor) })
      })
      .catch(() => {
        if (isCurrent) fail()
      })
    return () => {
      isCurrent = false
    }
  }, [groupId, isOpen, attempt, loadWallet, fail])

  const retry = useCallback(() => {
    setState(previous => previous.status === 'ready' ? { ...previous, refreshing: true, errorMessage: undefined } : { status: 'loading' })
    setAttempt((value) => value + 1)
  }, [])
  const regionNameOf = useCallback((regionCode: string | null) => (regionCode ? regionNames.get(regionCode) ?? '' : ''), [regionNames])

  return { state, retry, regionNameOf }
}
