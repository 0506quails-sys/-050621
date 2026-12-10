import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { expect, test, vi } from 'vitest'
import { CATALOG_VERSION, CREATURES, SPECIES } from '../src/domain/ecosystem'
import { REWARDS, type RewardRecord } from '../src/domain/rewards'
import { ecosystemRepository } from '../src/storage/ecosystem'
import { rewardRepository } from '../src/storage/rewards'
import { validCreature, validCreatureLedger, validRewards } from '../src/validation/rewards'

async function fixtures(wins: number) {
  const factory = new IDBFactory()
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open('ecosystem-test', 1)
    request.onerror = () => reject(request.error)
    request.onupgradeneeded = () => {
      request.result.createObjectStore(CREATURES, { keyPath: 'id' })
      const rewards = request.result.createObjectStore(REWARDS, { keyPath: 'id' })
      for (let i = 0; i < wins; i++) rewards.add({ id: `win:${i}`, raceId: String(i), kind: 'win', points: 5 } satisfies RewardRecord)
    }
    request.onsuccess = () => resolve(request.result)
  })
  const open = () => Promise.resolve(db)
  const timestamp = 1_820_000_000_000
  const now = () => timestamp
  const wallet = rewardRepository(open, () => 'test', now)
  return { db, repo: ecosystemRepository(open, now), other: ecosystemRepository(open, now), wallet }
}

test('price catalog stays explicit, and purchases persist in compatible habitats with one debit per request', async () => {
  expect(SPECIES.tit.cost).toBe(10)
  const { repo, other, wallet } = await fixtures(4)
  const results = await Promise.all([repo.purchaseCreature('tit', 'first'), other.purchaseCreature('tit', 'first')])
  expect(results[0]).toEqual(results[1])
  expect(results[0]).toMatchObject({ id: 'creature:first', speciesId: 'tit', placed: true })
  expect(SPECIES[results[0].speciesId].habitat).toBe('forest')
  expect(await other.listCreatures()).toEqual([results[0]])
  expect(await wallet.rewards()).toMatchObject({ balance: 10, ledgerSize: 5 })
  await expect(other.purchaseCreature('hermit', 'first')).rejects.toThrow('다른 생물')
  const second = await other.purchaseCreature('tit', 'second')
  expect(second.position).not.toEqual(results[0].position)
  expect(await wallet.rewards()).toMatchObject({ balance: 0, ledgerSize: 6 })
})

test.each([
  ['tit', 10], ['longtail', 20], ['redstart', 40], ['scops-owl', 70], ['moon-bear', 110],
] as const)('charges exactly the current %s price and records the catalog version', async (id, points) => {
  const { db, repo, wallet } = await fixtures(points / 5)
  const bought = await repo.purchaseCreature(id, 'priced')
  expect(await wallet.rewards()).toMatchObject({ balance: 0 })
  const debit = await new Promise<RewardRecord>(resolve => {
    const request = db.transaction(REWARDS).objectStore(REWARDS).get(bought.id)
    request.onsuccess = () => resolve(request.result)
  })
  expect(debit).toMatchObject({ kind: 'creature', speciesId: id, points, catalogVersion: CATALOG_VERSION })
})

test('concurrent purchases and exchanging a custom reward share the same spending limit', async () => {
  const { repo, other, wallet } = await fixtures(2)
  await wallet.saveReward('자유 시간', 10)
  const quote = await wallet.rewards()
  const results = await Promise.allSettled([
    repo.purchaseCreature('tit', 'first'),
    other.purchaseCreature('gull', 'second'),
    wallet.exchangeReward({ item: quote.items[0], balance: quote.balance, ledgerSize: quote.ledgerSize }),
  ])
  expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1)
  expect(await wallet.rewards()).toMatchObject({ balance: 0, ledgerSize: 3 })
  await expect(repo.purchaseCreature('clownfish', 'too-late')).rejects.toThrow('부족')
  expect(await repo.listCreatures()).toHaveLength(results.slice(0, 2).filter(({ status }) => status === 'fulfilled').length)
})

test('an aborted transaction leaves both the owned creature and the wallet unmodified', async () => {
  const { repo, wallet } = await fixtures(2)
  const add = IDBObjectStore.prototype.add
  const fail = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, ...args) {
    if (this.name === REWARDS) throw new DOMException('Injected failure', 'QuotaExceededError')
    return add.apply(this, args)
  })
  try {
    await expect(repo.purchaseCreature('tit', 'first')).rejects.toMatchObject({ name: 'QuotaExceededError' })
  } finally {
    fail.mockRestore()
  }
  expect(await repo.listCreatures()).toEqual([])
  expect(await wallet.rewards()).toMatchObject({ balance: 10, ledgerSize: 2 })
  await expect(repo.purchaseCreature('tit', 'first')).resolves.toMatchObject({ placed: true })
  expect(await wallet.rewards()).toMatchObject({ balance: 0, ledgerSize: 3 })
})

test('storing, placing and repositioning owned creatures are free and reject stale edits', async () => {
  const { repo, other, wallet } = await fixtures(2)
  const bought = await repo.purchaseCreature('clownfish', 'ocean')
  const stored = await repo.placeCreature(bought.id, bought.revision, null)
  expect(stored).toMatchObject({ placed: false, position: bought.position, revision: bought.revision + 1 })
  await expect(other.placeCreature(bought.id, bought.revision, { x: .15, y: .10 })).rejects.toThrow('다른 화면')
  await expect(other.placeCreature(stored.id, stored.revision, { x: -1, y: .10 })).rejects.toThrow('서식지')
  const placed = await other.placeCreature(stored.id, stored.revision, stored.position)
  const moved = await repo.placeCreature(placed.id, placed.revision, { x: .80, y: .39 })
  expect(moved).toMatchObject({ placed: true, position: { x: .80, y: .39 }, purchasedAt: bought.purchasedAt })
  expect(await repo.listCreatures()).toEqual([moved])
  expect(await repo.purchaseCreature('clownfish', 'ocean')).toEqual(moved)
  expect(await wallet.rewards()).toMatchObject({ balance: 0, ledgerSize: 3 })
})

test('valid owned instances require an exact match to wallet entry, with the same species, cost and timestamp', async () => {
  const { db, repo } = await fixtures(4)
  const creature = await repo.purchaseCreature('tit', 'first')
  const ledger = await new Promise<RewardRecord[]>(resolve => {
    const request = db.transaction(REWARDS).objectStore(REWARDS).getAll()
    request.onsuccess = () => resolve(request.result)
  })
  expect(validCreature(creature)).toBe(true)
  expect(validCreature({ ...creature, position: { x: .2, y: 1.1 } })).toBe(false)
  expect(validRewards(ledger)).toBe(true)
  expect(validCreatureLedger([creature], ledger)).toBe(true)
  expect(validCreatureLedger([], ledger)).toBe(false)
  expect(validCreatureLedger([creature], ledger.filter(entry => entry.kind !== 'creature'))).toBe(false)
  expect(validCreatureLedger([{ ...creature, purchasedAt: creature.purchasedAt + 1 }], ledger)).toBe(false)
  expect(validCreatureLedger([{ ...creature, speciesId: 'hermit' }], ledger)).toBe(false)
  expect(validCreatureLedger([creature], ledger.map(entry => entry.kind === 'creature' ? { ...entry, points: 0 } : entry))).toBe(false)
})
