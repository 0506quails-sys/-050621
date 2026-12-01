import { CATALOG_VERSION, CREATURES, creatureId, ECOSYSTEM_VERSION, initialPlacement, isPurchaseId, isSpeciesId, SPECIES,
  type Creature, type CreaturePosition, type CreatureSpeciesId } from '../domain/ecosystem'
import { REWARDS, rewardBalance, type CreaturePurchase } from '../domain/rewards'
import { validCreature, validCreatureLedger, validPosition, validRewards } from '../validation/rewards'
import { afterRead } from './transaction'

function invalidData() { return new DOMException('Invalid ecosystem records', 'DataValidationError') }

export function ecosystemRepository(open: () => Promise<IDBDatabase>, now: () => number) {
  return {
    async listCreatures(): Promise<Creature[]> {
      const transaction = (await open()).transaction([CREATURES, REWARDS], 'readonly')
      const creatures = transaction.objectStore(CREATURES).getAll()
      const rewards = transaction.objectStore(REWARDS).getAll()
      return afterRead(transaction, rewards, () => {
        const owned: unknown[] = creatures.result
        if (!owned.every(validCreature) || !validRewards(rewards.result) || !validCreatureLedger(owned, rewards.result)) throw invalidData()
        return owned.sort((a, b) => a.purchasedAt - b.purchasedAt || a.id.localeCompare(b.id))
      })
    },
    async purchaseCreature(speciesId: CreatureSpeciesId, requestId: string): Promise<Creature> {
      if (!isSpeciesId(speciesId) || !isPurchaseId(requestId)) throw new Error('생물과 구매 요청을 확인하세요.')
      const transaction = (await open()).transaction([CREATURES, REWARDS], 'readwrite')
      const creatures = transaction.objectStore(CREATURES)
      const ledger = transaction.objectStore(REWARDS)
      const creaturesRead = creatures.getAll()
      const ledgerRead = ledger.getAll()
      return afterRead(transaction, ledgerRead, () => {
        const owned: unknown[] = creaturesRead.result
        const rewards: unknown = ledgerRead.result
        if (!owned.every(validCreature) || !validRewards(rewards) || !validCreatureLedger(owned, rewards)) throw invalidData()
        const id = creatureId(requestId)
        const existing = owned.find(item => item.id === id)
        if (existing) {
          if (existing.speciesId !== speciesId) throw new Error('이미 다른 생물의 구매에 쓴 요청입니다.')
          return existing
        }
        const species = SPECIES[speciesId]
        if (rewardBalance(rewards) < species.cost) throw new Error('보유 포인트가 부족합니다.')
        const at = now()
        const creature: Creature = { id, purchaseId: requestId, speciesId, position: initialPlacement(speciesId, owned),
          placed: true, purchasedAt: at, updatedAt: at, revision: 1, version: ECOSYSTEM_VERSION }
        const debit: CreaturePurchase = { id, kind: 'creature', creatureId: id, speciesId, points: species.cost, at, catalogVersion: CATALOG_VERSION }
        if (!validCreature(creature)) throw invalidData()
        creatures.add(creature)
        ledger.add(debit)
        return creature
      })
    },
    async placeCreature(id: string, revision: number, position: CreaturePosition | null): Promise<Creature> {
      if (position !== null && !validPosition(position)) throw new Error('서식지 안의 위치를 선택하세요.')
      const transaction = (await open()).transaction(CREATURES, 'readwrite')
      const store = transaction.objectStore(CREATURES)
      const request = store.get(id)
      return afterRead(transaction, request, () => {
        const current: unknown = request.result
        if (!validCreature(current) || current.revision !== revision) {
          throw new Error('다른 화면에서 위치가 바뀌었습니다. 생물 목록을 확인하고 다시 시도하세요.')
        }
        if ((!position && !current.placed) || (position && current.placed &&
          position.x === current.position.x && position.y === current.position.y)) return current
        const creature: Creature = { ...current, position: position ?? current.position, placed: position !== null,
          updatedAt: Math.max(now(), current.updatedAt), revision: revision + 1 }
        if (!validCreature(creature)) throw invalidData()
        store.put(creature)
        return creature
      })
    },
  }
}

export type EcosystemRepository = ReturnType<typeof ecosystemRepository>
