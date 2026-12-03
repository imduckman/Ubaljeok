import { createContext } from 'react'
import type { Settlement, Wallet } from '../domain/Wallet'

export type WalletLoadResult =
  | { status: 'ready'; wallet: Wallet }
  | { status: 'superseded' }
  | { status: 'error' }

export interface SettlementAnnouncement {
  groupId: number
  groupName: string
  regionCode: string
  regionName: string
  /** `POST /api/photos` 응답의 settlement. 없으면 아무 알림도 띄우지 않는다. */
  settlement: Settlement | undefined
  /** 묶음 업로드는 settlement로 잔액·Toast만 갱신하고, 완료 후 reward로 카드를 표시한다. */
  presentation?: 'all' | 'settlement' | 'reward'
}

export interface WalletContextValue {
  /** 그룹별로 알고 있는 최신 잔액 */
  balances: Record<number, number>
  loadStates: Record<number, { isLoading: boolean; errorMessage: string | null }>
  /** 방금 바뀐 양. 지갑에 "(+100)"처럼 잠깐 보여주고 지운다. */
  recentChanges: Record<number, number>
  /** 서버에서 지갑을 다시 불러온다. 실패하면 알고 있던 값을 그대로 둔다. */
  loadWallet: (groupId: number) => Promise<WalletLoadResult>
  /**
   * 사진을 올린 뒤 정산 결과를 알린다: 지갑 숫자 갱신 + 코인 Toast,
   * 새 동네 첫 방문(+100)이면 큰 코인 카드까지. 업로드 화면에서 부른다.
   */
  announceSettlement: (announcement: SettlementAnnouncement) => void
  /** 구매·업그레이드처럼 서버가 새 잔액을 알려줄 때: 지갑 숫자를 바꾸고 "(−100)"을 잠깐 보여준다. */
  applyBalance: (groupId: number, balance: number, change: number) => void
}

export const WalletContext = createContext<WalletContextValue | null>(null)
