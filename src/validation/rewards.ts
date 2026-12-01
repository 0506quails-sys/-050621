import { MAX_REWARD_NAME, rewardBalance, victoryCredit, WIN_POINTS, type RewardRecord } from '../domain/rewards'
import type { RaceSession } from '../domain/race'
import { creatureId, ECOSYSTEM_VERSION, isPurchaseId, isSpeciesId, purchasePrice, type Creature, type CreaturePosition } from '../domain/ecosystem'
import { isObject } from './input'

const epoch = (raw: unknown): raw is number =>
  typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0 && raw <= 8.64e15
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
      && itemId(raw.itemId) && name(raw.name) && points(raw.points) && epoch(raw.at)
    case 'creature': {
      const fields = ['creatureId', 'speciesId', 'points', 'at']
      if (Object.hasOwn(raw, 'catalogVersion')) fields.push('catalogVersion')
      return hasOnly(...fields) && raw.creatureId === raw.id
        && raw.id === creatureId(raw.id.slice(9)) && isPurchaseId(raw.id.slice(9))
        && isSpeciesId(raw.speciesId) && points(raw.points)
        && raw.points === purchasePrice(raw.speciesId, raw.catalogVersion) && epoch(raw.at)
    }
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

const coordinate = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1

export function validPosition(value: unknown): value is CreaturePosition {
  return isObject(value) && Object.keys(value).length === 2 && coordinate(value.x) && coordinate(value.y)
}

export function validCreature(value: unknown): value is Creature {
  return isObject(value) && Object.keys(value).length === 9
    && isPurchaseId(value.purchaseId) && value.id === creatureId(value.purchaseId)
    && isSpeciesId(value.speciesId) && value.version === ECOSYSTEM_VERSION
    && typeof value.placed === 'boolean' && validPosition(value.position) && epoch(value.purchasedAt)
    && epoch(value.updatedAt) && value.updatedAt >= value.purchasedAt && points(value.revision)
}

export function validCreatureLedger(creatures: Creature[], rewards: RewardRecord[]): boolean {
  const owned = new Map(creatures.map(instance => [instance.id, instance]))
  if (owned.size !== creatures.length) return false
  for (const entry of rewards) {
    if (entry.kind !== 'creature') continue
    const instance = owned.get(entry.creatureId)
    if (!instance || entry.speciesId !== instance.speciesId || entry.at !== instance.purchasedAt ||
      entry.points !== purchasePrice(instance.speciesId, entry.catalogVersion)) return false
    owned.delete(entry.creatureId)
  }
  return owned.size === 0
}
