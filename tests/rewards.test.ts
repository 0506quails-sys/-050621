import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { expect, test, vi } from 'vitest'
import { transitionRace, type RaceSession } from '../src/domain/race'
import type { AnalyzedProblemSet } from '../src/domain/problems'
import type { AppSettings } from '../src/domain/settings'
import { simulateOpponent } from '../src/domain/simulation'
import type { RewardExchange, RewardQuote } from '../src/domain/rewards'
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
async function walletWithWins(...ids: string[]) {
  const db = new IDBFactory()
  const repo = repoFor(db)
  await repo.restore(await repo.preview(oldBackup(...ids)), keep)
  return { repo, db }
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
  expect(await first.rewards()).toMatchObject({ balance: 5, ledgerSize: 1 })
  expect(await repoFor(db).rewards()).toMatchObject({ balance: 5, ledgerSize: 1 })
  expect((await first.backup()).data).toMatchObject({ raceSessions: [original], problemSets: [problem], appSettings: [settings] })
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

test('two matching confirmation quotes debit once, and exchange history survives editing and deleting a goal', async () => {
  const { repo, db } = await walletWithWins('a', 'b')
  expect(() => repo.saveReward('영화', 2.5)).toThrow('정수')
  await repo.saveReward('영화', 5)
  const summary = await repo.rewards()
  const [item] = summary.items
  const quote: RewardQuote = { ...summary, item }
  await repo.setRewardGoal(item)
  const results = await Promise.allSettled([repo.exchangeReward(quote), repoFor(db).exchangeReward(quote)])
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect(await repo.rewards()).toMatchObject({ balance: 5, goal: item, exchanges: [{ name: '영화', points: 5, at: now }] })
  await repo.saveReward('책', 6, item)
  const changed = await repo.rewards()
  expect(changed.goal).toMatchObject({ name: '책', points: 6 })
  await expect(repo.exchangeReward({ ...changed, item: changed.items[0] })).rejects.toThrow('부족')
  await repo.deleteReward(changed.items[0])
  expect(await repo.rewards()).toMatchObject({ balance: 5, items: [], goal: undefined,
    exchanges: [{ name: '영화', points: 5 }] })
})

test('backup merge preserves spent credits, existing edits and deletes and rejects a conflicting debit atomically', async () => {
  const { repo } = await walletWithWins('fixed-win')
  await repo.saveReward('산책', 5)
  const before = validateBackup(await repo.backup())
  const wallet = await repo.rewards()
  await repo.exchangeReward({ ...wallet, item: wallet.items[0] })
  await repo.deleteReward(wallet.items[0])
  const current = await repo.backup()
  for (const backup of [before, oldBackup('fixed-win'), validateBackup(current), validateBackup(current)]) {
    await repo.restore(await repo.preview(backup), keep)
    expect(await repo.rewards()).toMatchObject({ balance: 0, items: [], exchanges: [{ name: '산책', points: 5 }] })
  }
  const fresh = repoFor()
  const saved = validateBackup(current)
  await fresh.restore(await fresh.preview(saved), { ...keep, applySettings: true })
  expect((await fresh.backup()).data).toEqual(current.data)

  const conflict = structuredClone(current)
  ;(conflict.data.rewards!.find(record => record.kind === 'exchange') as RewardExchange).name = '충돌'
  const invalid = validateBackup(conflict)
  await expect(repo.restore(await repo.preview(invalid), keep)).rejects.toThrow('교환 ID')
  expect((await repo.backup()).data).toEqual(current.data)

  const another = repoFor()
  await another.restore(await another.preview(before), keep)
  const branch = await another.rewards()
  await another.exchangeReward({ ...branch, item: branch.items[0] })
  const fork = validateBackup(await another.backup())
  await expect(repo.restore(await repo.preview(fork), keep)).rejects.toThrow('잔액')
  expect((await repo.backup()).data).toEqual(current.data)
})
