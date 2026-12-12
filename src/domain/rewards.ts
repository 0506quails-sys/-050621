import type { RaceSession } from './race'
import type { CreatureCatalogVersion, CreatureSpeciesId } from './ecosystem'

export const WIN_POINTS = 5
export const MAX_REWARD_NAME = 80
export const REWARDS = 'rewards'

// Historical custom reward records remain part of backups and the point ledger.
interface RewardItem {
  id: string
  kind: 'item'
  name: string
  points: number
  revision: number
  deleted: boolean
}

interface RewardGoal { id: 'goal'; kind: 'goal'; itemId: string | null }
interface VictoryCredit { id: string; kind: 'win'; raceId: string; points: typeof WIN_POINTS }
interface RewardExchange { id: string; kind: 'exchange'; itemId: string; name: string; points: number; at: number }
export interface CreaturePurchase {
  id: string
  kind: 'creature'
  creatureId: string
  speciesId: CreatureSpeciesId
  points: number
  catalogVersion?: CreatureCatalogVersion
  at: number
}
export type RewardRecord = RewardItem | RewardGoal | VictoryCredit | RewardExchange | CreaturePurchase

export function victoryCredit(race: RaceSession): VictoryCredit | undefined {
  if (race.status !== 'completed' || race.result?.outcome !== 'win') return
  return { id: `win:${race.id}`, kind: 'win', raceId: race.id, points: WIN_POINTS }
}

export function rewardBalance(records: RewardRecord[]) {
  let earned = 0
  let spent = 0
  for (const record of records) {
    if (record.kind === 'win') earned += record.points
    if (record.kind === 'exchange' || record.kind === 'creature') spent += record.points
  }
  if (!Number.isSafeInteger(earned) || !Number.isSafeInteger(spent) || spent > earned) {
    throw new Error('적립과 사용 내역을 합친 잔액이 올바르지 않습니다. 현재 데이터를 유지했습니다.')
  }
  return earned - spent
}

export interface RewardSummary { balance: number }
