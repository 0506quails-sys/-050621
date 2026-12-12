import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { expect, test, vi } from 'vitest'
import { transitionRace, type RaceSession } from '../src/domain/race'
import type { AnalyzedProblemSet } from '../src/domain/problems'
import type { AppSettings } from '../src/domain/settings'
import { simulateOpponent } from '../src/domain/simulation'
import { victoryCredit, type RewardRecord } from '../src/domain/rewards'
import { createRepository, DB_NAME } from '../src/storage/repository'
import { validateBackup } from '../src/validation/backup'
import fixture from './fixtures/stage1-algebra-backup.json'

const problem = fixture.data.problemSets[0] as AnalyzedProblemSet
const settings = fixture.data.appSettings[0] as AppSettings
const now = 1_800_000_000_000
const keep = { replaceIds: new Set<string>(), applySettings: false }
const plan = { ...simulateOpponent(problem, 30, 42), algorithmVersion: 1 as const }

function historicRace(id: string) {
  const ready: RaceSession = { id, recordVersion: 1, revision: 0, status: 'prepared', activeKey: 1,
    plan, settingsSnapshot: settings, preparedAt: now, draft: '', scoreVersion: 1, clock: { observedAt: now, events: [] } }
  const running = transitionRace(ready, { type: 'start' }, now)
  const grading = transitionRace(running, { type: 'complete' }, now + 1)
  const { timing: _timing, ...legacy } = transitionRace(grading, { type: 'grade', text: '', allCorrect: true }, now + 2)
  return legacy
}

function oldBackup(...ids: string[]) {
  return validateBackup({ ...fixture, backupFormatVersion: 3, databaseSchemaVersion: 3,
    scope: { ...fixture.scope, stores: [...fixture.scope.stores, 'raceSessions', 'opponentCandidates'],
      raceSessionCount: ids.length, opponentCandidateCount: 0 },
    data: { ...fixture.data, raceSessions: ids.map(historicRace), opponentCandidates: [] } })
}

const repoFor = (db = new IDBFactory()) => createRepository(db, () => now)

function rewardBackup(ids: string[], previousRecords: RewardRecord[]) {
  const { envelope } = oldBackup(...ids)
  const previousCredits = ids.map(id => victoryCredit(historicRace(id))!)
  const rewards = [...previousCredits, ...previousRecords]
  return validateBackup({ ...envelope, backupFormatVersion: 4, databaseSchemaVersion: 4,
    scope: { ...envelope.scope, stores: [...envelope.scope.stores, 'rewards'], rewardRecordCount: rewards.length },
    data: { ...envelope.data, rewards } })
}

test('an upgrade credits each prior win and keeps the original race data and settings', async () => {
  const db = new IDBFactory()
  const original = historicRace('archived')
  await new Promise<void>((resolve, reject) => {
    const request = db.open(DB_NAME, 3)
    request.onupgradeneeded = () => {
      const database = request.result
      database.createObjectStore('problemSets', { keyPath: 'id' }).add(problem)
      database.createObjectStore('appSettings', { keyPath: 'id' }).add(settings)
      const races = database.createObjectStore('raceSessions', { keyPath: 'id' })
      races.createIndex('active', 'activeKey', { unique: true })
      races.add(original)
      database.createObjectStore('opponentCandidates', { keyPath: 'id' })
    }
    request.onsuccess = () => { request.result.close(); resolve() }
    request.onerror = () => reject(request.error)
  })
  const first = repoFor(db)
  expect(await first.rewards()).toEqual({ balance: 5 })
  expect(await repoFor(db).rewards()).toEqual({ balance: 5 })
  expect((await first.backup()).data).toMatchObject({ raceSessions: [original], problemSets: [problem],
    appSettings: [settings], rewards: [victoryCredit(original)] })
})

test('grading and marking one win share a transaction, even with a duplicate request from another tab', async () => {
  const db = new IDBFactory()
  const repo = repoFor(db)
  const sample = await repo.add(problem, 30)
  const [candidate] = await repo.generateCandidates(sample.id, 30)
  const ready = await repo.prepareRace(candidate.id, sample.id, 30)
  const running = await repo.updateRace(ready.id, ready.revision, { type: 'start' })
  const grading = await repo.updateRace(running.id, running.revision, { type: 'complete' })
  const grade = { type: 'grade', text: '', allCorrect: true } as const
  const put = IDBObjectStore.prototype.put
  const fail = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
    if (this.name === 'rewards') throw new DOMException('Test quota', 'QuotaExceededError')
    return put.apply(this, args)
  })
  try {
    await expect(repo.updateRace(grading.id, grading.revision, grade)).rejects.toMatchObject({ name: 'QuotaExceededError' })
  } finally { fail.mockRestore() }
  expect(await repo.race(grading.id)).toEqual(grading)
  expect((await repo.rewards()).balance).toBe(0)
  const finished = await Promise.allSettled([
    repo.updateRace(grading.id, grading.revision, grade),
    repoFor(db).updateRace(grading.id, grading.revision, grade),
  ])
  expect(finished.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  const saved = (await repo.race(grading.id))!
  expect(saved.result?.outcome).toBe('win')
  await repoFor(db).updateRace(saved.id, saved.revision, grade)
  expect((await repo.rewards()).balance).toBe(5)

  const second = await repo.prepareRace(candidate.id, sample.id, 30)
  const started = await repo.updateRace(second.id, second.revision, { type: 'start' })
  const slow = await repo.updateRace(started.id, started.revision, { type: 'complete' }, now + 120_000)
  expect((await repo.updateRace(slow.id, slow.revision, grade, now + 121_000)).result?.outcome).toBe('loss')
  const third = await repo.prepareRace(candidate.id, sample.id, 30)
  await repo.updateRace(third.id, third.revision, { type: 'cancel' })
  expect((await repo.rewards()).balance).toBe(5)
})

const previousItem = { id: 'item:walk', kind: 'item', name: '산책', points: 5, revision: 1, deleted: false } as const
const previousGoal = { id: 'goal', kind: 'goal', itemId: previousItem.id } as const
const previousExchange = { id: 'exchange:past', kind: 'exchange', itemId: previousItem.id,
  name: previousItem.name, points: previousItem.points, at: now } as const

test('a restored historical exchange still counts against the ecosystem balance', async () => {
  const db = new IDBFactory()
  const repo = repoFor(db)
  const previous = rewardBackup(['a', 'b'], [previousItem, previousGoal, previousExchange])
  await repo.restore(await repo.preview(previous), keep)
  expect(await repoFor(db).rewards()).toEqual({ balance: 5 })
  await expect(repo.purchaseCreature('tit', 'not-enough')).rejects.toThrow('부족')
  expect(await repo.listCreatures()).toEqual([])
  expect((await repo.backup()).data.rewards).toEqual(expect.arrayContaining([previousItem, previousGoal, previousExchange]))
})

test('backup merge preserves spent credits, existing edits and deletes and rejects a conflicting debit atomically', async () => {
  const repo = repoFor()
  const before = rewardBackup(['fixed-win'], [previousItem, previousGoal])
  const deletedItem = { ...previousItem, revision: 2, deleted: true }
  const clearedGoal = { ...previousGoal, itemId: null }
  const original = rewardBackup(['fixed-win'], [deletedItem, clearedGoal, previousExchange])
  await repo.restore(await repo.preview(original), keep)
  const current = await repo.backup()
  for (const backup of [before, oldBackup('fixed-win'), validateBackup(current), validateBackup(current)]) {
    await repo.restore(await repo.preview(backup), keep)
    expect(await repo.rewards()).toEqual({ balance: 0 })
    expect((await repo.backup()).data).toEqual(current.data)
  }
  const fresh = repoFor()
  const saved = validateBackup(current)
  await fresh.restore(await fresh.preview(saved), { ...keep, applySettings: true })
  expect((await fresh.backup()).data).toEqual(current.data)

  const conflict = structuredClone(current)
  const exchange = conflict.data.rewards!.find(record => record.kind === 'exchange')!
  exchange.name = '충돌'
  const invalid = validateBackup(conflict)
  await expect(repo.restore(await repo.preview(invalid), keep)).rejects.toThrow('교환 ID')
  expect((await repo.backup()).data).toEqual(current.data)

  const fork = rewardBackup(['fixed-win'], [previousItem, previousGoal, { ...previousExchange, id: 'exchange:fork' }])
  await expect(repo.restore(await repo.preview(fork), keep)).rejects.toThrow('잔액')
  expect((await repo.backup()).data).toEqual(current.data)
})
