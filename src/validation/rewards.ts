import { MAX_REWARD_NAME, rewardBalance, victoryCredit, WIN_POINTS, type RewardRecord } from '../domain/rewards'
import type { RaceSession } from '../domain/race'
import { isObject } from './input'

const points = (raw: unknown) => typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0
const name = (raw: unknown) => typeof raw === 'string' && raw === raw.trim() && raw.length > 0 && raw.length <= MAX_REWARD_NAME
const itemId = (raw: unknown) => typeof raw === 'string' && raw.startsWith('item:') && raw.length > 5

function validRecord(raw: unknown): raw is RewardRecord {
  if (!isObject(raw) || typeof raw.id !== 'string') return false
  const hasOnly = (...keys: string[]) => Object.keys(raw).length === keys.length + 2
    && keys.every(key => Object.hasOwn(raw, key))
  switch (raw.kind) {
    case 'item': return hasOnly('name', 'points', 'revision', 'deleted') && itemId(raw.id)
      && name(raw.name) && points(raw.points) && points(raw.revision) && typeof raw.deleted === 'boolean'
    case 'goal': return hasOnly('itemId') && raw.id === 'goal' && (raw.itemId === null || itemId(raw.itemId))
    case 'win': return hasOnly('raceId', 'points') && typeof raw.raceId === 'string' && raw.raceId.length > 0
      && raw.id === `win:${raw.raceId}` && raw.points === WIN_POINTS
    case 'exchange': return hasOnly('itemId', 'name', 'points', 'at') && raw.id.startsWith('exchange:') && raw.id.length > 9
      && itemId(raw.itemId) && name(raw.name) && points(raw.points) && typeof raw.at === 'number'
      && Number.isSafeInteger(raw.at) && raw.at >= 0 && raw.at <= 8.64e15
    default: return false
  }
}

export function validRewards(raw: unknown, races?: RaceSession[]): raw is RewardRecord[] {
  if (!Array.isArray(raw) || !raw.every(validRecord)) return false
  const ids = new Set(raw.map(record => record.id))
  if (ids.size !== raw.length) return false
  if (races) {
    const earned = new Set(races.flatMap(race => {
      const credit = victoryCredit(race)
      return credit ? [credit.id] : []
    }))
    if (raw.some(record => record.kind === 'win' && !earned.has(record.id))
      || [...earned].some(id => !ids.has(id))) return false
  }
  try {
    rewardBalance(raw)
    return true
  } catch {
    return false
  }
}
