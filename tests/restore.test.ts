import { APP_VERSION, BACKUP_VERSION, DATABASE_VERSION } from '../src/domain/settings'
import { IDBFactory } from 'fake-indexeddb'
import { expect, test, vi } from 'vitest'
import type { BackupEnvelope } from '../src/domain/backup'
import type { AnalyzedProblemSet } from '../src/domain/problems'
import { DB_NAME, createRepository } from '../src/storage/repository'
import { validateBackup } from '../src/validation/backup'
import fixture from './fixtures/stage1-algebra-backup.json'

const keep = { replaceIds: new Set<string>(), applySettings: false }
const original = validateBackup(fixture)
const sample = original.envelope.data.problemSets[0] as AnalyzedProblemSet

function legacyRaceData(data: BackupEnvelope['data']) {
  const legacy = structuredClone(data)
  const sets = [...legacy.problemSets, ...(legacy.raceSessions ?? []).map(race => race.plan.problemSet),
    ...(legacy.opponentCandidates ?? []).map(candidate => candidate.plan.problemSet)]
  for (const set of sets) if (set.sourceType === 'analyzed') delete set.sourceType
  for (const race of legacy.raceSessions ?? []) delete race.timing
  return legacy
}

function envelope(...problemSets: BackupEnvelope['data']['problemSets']): BackupEnvelope {
  return { ...original.envelope, scope: { ...original.envelope.scope, problemSetCount: problemSets.length },
    data: { ...original.envelope.data, problemSets } }
}

async function testRepository(factory = new IDBFactory()) {
  const repository = createRepository(factory)
  await repository.list()
  return repository
}

async function importStage1(repository: ReturnType<typeof createRepository>) {
  return repository.restore(await repository.preview(original), { ...keep, applySettings: true })
}

async function rawConnection(factory: IDBFactory) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const open = factory.open(DB_NAME, DATABASE_VERSION)
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
}

test('restores a real stage 1 file and preserves current-version backup data in a round trip', async () => {
  const source = await testRepository()
  const before = await source.backup()
  const plan = await source.preview(original)
  expect((await source.backup()).data).toEqual(before.data)
  expect(await source.restore(plan, { ...keep, applySettings: true })).toMatchObject({
    kind: 'complete', result: { added: 1, settingsChanged: true },
  })
  const exported = await source.backup()
  expect(exported.appVersion).toBe(APP_VERSION)
  expect(exported.backupFormatVersion).toBe(BACKUP_VERSION)
  expect(exported.data).toEqual({ ...original.envelope.data, raceSessions: [], opponentCandidates: [], rewards: [],
    goals: [], goalChecks: [], goalScheduleChanges: [], creatures: [] })
  const target = await testRepository()
  await target.restore(await target.preview(validateBackup(exported)), { ...keep, applySettings: true })
  expect((await target.backup()).data).toEqual(exported.data)
})

test('merges by ID, keeps settings by default, and skips identical imports regardless of key order', async () => {
  const db = new IDBFactory()
  const repository = await testRepository(db)
  const previous = await repository.add(sample, 25)
  const initialSettings = (await repository.backup()).data.appSettings
  const plan = await repository.preview(original)
  expect(plan.additions).toEqual([sample])
  expect(await repository.restore(plan, keep)).toMatchObject({
    kind: 'complete', result: { added: 1, replaced: 0, settingsChanged: false },
  })
  const reversedKeys = Object.fromEntries(Object.entries(sample).reverse()) as typeof sample
  const same = validateBackup({ ...envelope(reversedKeys), exportedAt: '2030-01-01T00:00:00.000Z' })
  const reopened = await testRepository(db)
  const repeat = await reopened.preview(same)
  expect(repeat.identicalCount).toBe(1)
  expect(await reopened.restore(repeat, keep)).toMatchObject({ kind: 'complete', result: { added: 0, identical: 1 } })
  expect(await reopened.list()).toEqual(expect.arrayContaining([previous, sample]))
  expect(await reopened.list()).toHaveLength(2)
  expect((await reopened.backup()).data.appSettings).toEqual(initialSettings)
})

test('keeps all conflicts by default and replaces only chosen conflicts with the original dates', async () => {
  const repository = await testRepository()
  await importStage1(repository)
  const two = { ...sample, id: 'synthetic-second-id' }
  await repository.restore(await repository.preview(validateBackup(envelope(two))), keep)
  const updated = { ...sample, questions: [...sample.questions].reverse(), title: '가상 변경', updatedAt: '2030-01-01T00:00:00.000Z' }
  const updatedTwo = { ...two, defaultExpectedSeconds: 640 }
  const backup = validateBackup(envelope(updated, updatedTwo))
  const plan = await repository.preview(backup)
  expect(plan.conflicts).toHaveLength(2)
  expect(await repository.restore(plan, keep)).toMatchObject({ kind: 'complete', result: { kept: 2, replaced: 0 } })
  expect(await repository.restore(plan, { ...keep, replaceIds: new Set([sample.id]) })).toMatchObject({
    kind: 'complete', result: { kept: 1, replaced: 1 },
  })
  expect(await repository.list()).toEqual(expect.arrayContaining([updated, two]))
})

test('discards stale choices after a registration and after two simultaneous restores', async () => {
  const db = new IDBFactory()
  const first = await testRepository(db)
  const second = await testRepository(db)
  const plan = await first.preview(original)
  const unrelated = await second.add(sample, 9)
  expect(await first.restore(plan, keep)).toMatchObject({ kind: 'stale' })
  expect(await first.list()).toEqual([unrelated])

  const alternate = { ...sample, title: '가상 탭의 변경' }
  const a = await first.preview(original)
  const b = await second.preview(validateBackup(envelope(alternate)))
  const results = await Promise.all([first.restore(a, keep), second.restore(b, keep)])
  expect(results.map(result => result.kind).sort()).toEqual(['complete', 'stale'])
  const stale = results.find(result => result.kind === 'stale')
  expect(stale?.plan.conflicts).toHaveLength(1)
  expect(await first.list()).toHaveLength(2)
  expect(await first.restore(stale!.plan, keep)).toMatchObject({ kind: 'complete', result: { kept: 1 } })
  expect(await first.list()).toHaveLength(2)
})

test('an explicit template restore advances revision once and preserves candidate snapshots', async () => {
  const factory = new IDBFactory()
  const repo = await testRepository(factory)
  const other = await testRepository(factory)
  const manual = { mode: 'manual' } as const
  const input = { title: '10문제 연습', subject: '수학', counts: { 하: 0, 중: 4, 상: 6 } }
  const template = await repo.addManual(input, 90, manual)
  const original = validateBackup(await repo.backup())
  const revised = await other.updateManual(template.id, template.revision, input, 120, manual)
  await expect(repo.archiveManual(template.id, template.revision)).rejects.toThrow('다른 화면')
  const [candidate] = await repo.generateCandidates(revised.id, 120)
  const choice = { ...keep, replaceIds: new Set([template.id]) }
  await expect(repo.restore(await repo.preview(original), choice)).resolves.toMatchObject({ kind: 'complete', result: { replaced: 1 } })
  expect(await repo.list()).toEqual([{ ...template, revision: revised.revision + 1 }])
  const repeat = await repo.preview(original)
  await expect(repo.restore(repeat, choice)).resolves.toMatchObject({ kind: 'complete', result: { replaced: 0, identical: 1 } })
  expect(await repo.list()).toEqual([{ ...template, revision: revised.revision + 1 }])
  expect(await repo.candidates()).toContainEqual(candidate)
  expect(await repo.races()).toEqual([])
  expect((await repo.rewards()).balance).toBe(0)
})

test('merges a late check and its cancellation once, preserving a newer record from older backup replay', async () => {
  const db = new IDBFactory()
  const now = Date.parse('2026-12-04T20:00:00+09:00')
  const source = createRepository(new IDBFactory(), () => now)
  const target = createRepository(db, () => now)
  const goal = await source.createGoal('가상 늦은 실천', {
    startDate: '2026-12-02', endDate: '2026-12-04', weekdays: [3, 4, 5], addedDates: [], excludedDates: [],
  })
  async function importFrom(backup: BackupEnvelope) {
    return target.restore(await target.preview(validateBackup(backup)), keep)
  }
  await importFrom(await source.backup())
  const original = (await target.goalData()).goals[0]
  await source.setLateGoalCheck(goal, '2026-12-02', true)
  const completed = await source.backup()
  expect(() => validateBackup({ ...completed, backupFormatVersion: 9, databaseSchemaVersion: 9 })).toThrow('v10')
  await expect(importFrom(completed)).resolves.toMatchObject({ kind: 'complete', result: { goals: { checksAdded: 1 } } })
  await expect(target.setLateGoalCheck(original, '2026-12-02', false)).rejects.toThrow('다른 화면')

  const checked = (await source.goalData()).goals[0]
  await source.setLateGoalCheck(checked, '2026-12-02', false)
  const cancelled = await source.backup()
  await expect(importFrom(cancelled)).resolves.toMatchObject({ kind: 'complete', result: { goals: { checksUpdated: 1 } } })
  const merged = await target.goalData()
  expect(merged.goalChecks).toEqual(cancelled.data.goalChecks)
  expect(merged.goalChecks).toHaveLength(1)
  expect(merged.goalChecks[0]).toMatchObject({ date: '2026-12-02', completed: false, history: [{ completed: true, at: now }, { completed: false, at: now }] })
  await importFrom(completed)
  await importFrom(cancelled)
  expect(await target.goalData()).toEqual(merged)
  expect((await target.rewards()).balance).toBe(0)
})

test('detects settings changes between plan and execution even if no sets changed', async () => {
  const db = new IDBFactory()
  const first = await testRepository(db)
  const second = await testRepository(db)
  const settingsOnly = validateBackup(envelope())
  const plan = await first.preview(original)
  await second.restore(await second.preview(settingsOnly), { ...keep, applySettings: true })
  expect(await first.restore(plan, keep)).toMatchObject({ kind: 'stale' })
  expect(await first.list()).toEqual([])
})

test.each(['AbortError', 'QuotaExceededError'])('preserves both stores after %s', async name => {
  const db = new IDBFactory()
  const repository = await testRepository(db)
  await repository.add(sample, 42)
  const before = await repository.backup()
  const plan = await repository.preview(validateBackup(envelope(sample, { ...sample, id: 'synthetic-new-2' })))
  const connection = await rawConnection(db)
  const prototype = Object.getPrototypeOf(connection.transaction('appSettings').objectStore('appSettings')) as IDBObjectStore
  const put = prototype.put
  let completedSettingsRequest = false
  const fault = vi.spyOn(prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
    if (this.name !== 'appSettings') return put.apply(this, args)
    if (name === 'QuotaExceededError') throw new DOMException('Fake quota', name)
    const request = put.apply(this, args)
    request.addEventListener('success', () => {
      // Both preceding additions and this settings write succeeded as requests.
      // Aborting before commit must roll all of them back.
      completedSettingsRequest = true
      this.transaction.abort()
    })
    return request
  })
  try {
    await expect(repository.restore(plan, { ...keep, applySettings: true })).rejects.toMatchObject({ name })
    if (name === 'AbortError') expect(completedSettingsRequest).toBe(true)
  } finally {
    fault.mockRestore()
    connection.close()
  }
  expect((await repository.backup()).data).toEqual(before.data)
})

test('migrates the existing v1 database without replacing either original store', async () => {
  const factory = new IDBFactory()
  const legacy = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = factory.open(DB_NAME, 1)
    open.onupgradeneeded = () => {
      open.result.createObjectStore('problemSets', { keyPath: 'id' }).add(sample)
      open.result.createObjectStore('appSettings', { keyPath: 'id' }).add(original.envelope.data.appSettings[0])
    }
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
  const change = vi.fn()
  legacy.onversionchange = () => { change(); legacy.close() }
  const deletion = vi.spyOn(factory, 'deleteDatabase')
  const repository = await testRepository(factory)
  const baseline = await repository.backup()
  expect(baseline.data).toEqual({ ...original.envelope.data, raceSessions: [], opponentCandidates: [], rewards: [],
    goals: [], goalChecks: [], goalScheduleChanges: [], creatures: [] })
  expect((await repository.preview(original)).identicalCount).toBe(1)
  const next = await repository.add(sample, 70)
  expect(await repository.list()).toEqual(expect.arrayContaining([sample, next]))
  expect(change).toHaveBeenCalledOnce()
  expect(deletion).not.toHaveBeenCalled()
  legacy.close()
})

test('restores ecosystem records with their purchase once, keeps local placement, and rejects conflicting purchases', async () => {
  const source = createRepository(new IDBFactory(), () => Date.parse('2030-01-01T12:00:00Z'))
  const set = await source.add(sample, 100)
  const [candidate] = await source.generateCandidates(set.id, 100)
  const at = Date.parse('2030-01-01T12:00:00Z')
  for (const start of [at, at + 1000, at + 2000, at + 3000]) {
    const ready = await source.prepareRace(candidate.id, set.id, 100)
    const running = await source.updateRace(ready.id, ready.revision, { type: 'start' }, start)
    const grading = await source.updateRace(running.id, running.revision, { type: 'complete' }, start + 250)
    await source.updateRace(grading.id, grading.revision, { type: 'grade', text: '', allCorrect: true }, start + 250)
  }
  expect((await source.rewards()).balance).toBe(20)
  const beforePurchase = await source.backup()
  const bought = await source.purchaseCreature('tit', 'test-purchase')
  const exported = await source.backup()
  expect(exported.scope.creatureCount).toBe(1)
  expect(exported.data.creatures).toEqual([bought])
  expect(exported.data.rewards).toContainEqual({
    kind: 'creature', creatureId: bought.id, id: bought.id, speciesId: 'tit', points: 10, at: bought.purchasedAt, catalogVersion: 3,
  })

  const target = await testRepository()
  const payload = validateBackup(exported)
  await target.restore(await target.preview(payload), keep)
  const moved = await target.placeCreature(bought.id, bought.revision, { x: 0.55, y: 0.55 })
  const repeat = await target.preview(payload)
  expect(repeat).toMatchObject({ creatureAdditions: [], creatureKept: 1, rewardAdditions: [] })
  await target.restore(repeat, keep)

  const { creatures: _unused, ...v5Data } = legacyRaceData(beforePurchase.data)
  const { creatureCount: _count, ...v5Scope } = beforePurchase.scope
  const legacy = { ...beforePurchase, backupFormatVersion: 5, databaseSchemaVersion: 5, data: v5Data,
    scope: { ...v5Scope, stores: v5Scope.stores.filter(store => store !== 'creatures') } }
  const old = validateBackup(legacy)
  await target.restore(await target.preview(old), keep)
  expect(await target.listCreatures()).toEqual([moved])
  expect((await target.rewards()).balance).toBe(10)

  expect(() => validateBackup({ ...exported, data: { ...exported.data, creatures: [] } })).toThrow('data.creatures')
  expect(() => validateBackup({ ...legacy, data: { ...legacy.data, rewards: exported.data.rewards },
    scope: { ...legacy.scope, rewardRecordCount: exported.scope.rewardRecordCount } })).toThrow('data.rewards')

  const conflict = structuredClone(exported)
  conflict.data.creatures![0].speciesId = 'bulbul'
  const debit = conflict.data.rewards!.find(record => record.kind === 'creature')!
  debit.speciesId = 'bulbul'
  const conflicting = await target.preview(validateBackup(conflict))
  expect(conflicting.rewardConflict).toBe(true)
  await expect(target.restore(conflicting, keep)).rejects.toThrow()
  expect(await target.listCreatures()).toEqual([moved])
  expect((await target.rewards()).balance).toBe(10)
})

test('keeps original and previous catalog prices, plus new price and placement, over repeated restores', async () => {
  const source = createRepository(new IDBFactory(), () => 1_900_000_000_000)
  const record = await source.add(sample, 90)
  const [candidate] = await source.generateCandidates(record.id, 90)
  const now = 1_900_000_000_000
  for (let i = 0; i < 12; i++) {
    const start = now + i * 200
    const ready = await source.prepareRace(candidate.id, record.id, 90)
    const running = await source.updateRace(ready.id, ready.revision, { type: 'start' }, start)
    const grading = await source.updateRace(running.id, running.revision, { type: 'complete' }, start + 100)
    await source.updateRace(grading.id, grading.revision, { type: 'grade', text: '', allCorrect: true }, start + 101)
  }

  const old = await source.backup()
  const previous = structuredClone(old)
  old.backupFormatVersion = old.databaseSchemaVersion = 6
  old.data = legacyRaceData(old.data)
  const preexisting = { id: 'creature:old-gull', purchaseId: 'old-gull', speciesId: 'gull' as const, placed: true,
    position: { x: .25, y: .75 }, purchasedAt: now, updatedAt: now, revision: 1, version: 1 as const }
  old.data.creatures = [preexisting]
  old.scope.creatureCount = 1
  old.scope.rewardRecordCount!++
  old.data.rewards!.push({ id: preexisting.id, creatureId: preexisting.id, speciesId: 'gull', kind: 'creature', points: 30, at: now })
  const backup = validateBackup(old)

  for (let i = 0; i < 2; i++) await source.restore(await source.preview(backup), keep)
  expect(await source.listCreatures()).toEqual([preexisting])
  expect((await source.rewards()).balance).toBe(30)

  previous.appVersion = '0.16.1'
  const previousPurchase = { ...preexisting, id: 'creature:previous-gull', purchaseId: 'previous-gull',
    position: { x: .3, y: .65 } }
  previous.data.creatures = [preexisting, previousPurchase]
  previous.data.rewards!.push(old.data.rewards!.at(-1)!, {
    id: previousPurchase.id, creatureId: previousPurchase.id, speciesId: 'gull', kind: 'creature', points: 20,
    at: now, catalogVersion: 2,
  })
  previous.scope.creatureCount = 2
  previous.scope.rewardRecordCount! += 2
  const previousBackup = validateBackup(previous)
  for (let i = 0; i < 2; i++) await source.restore(await source.preview(previousBackup), keep)
  expect(await source.listCreatures()).toEqual(expect.arrayContaining([preexisting, previousPurchase]))
  expect((await source.rewards()).balance).toBe(10)
  await expect(source.purchaseCreature('gull', 'old-gull')).resolves.toEqual(preexisting)
  await expect(source.purchaseCreature('gull', 'previous-gull')).resolves.toEqual(previousPurchase)
  const bought = await source.purchaseCreature('gull', 'new')
  expect((await source.rewards()).balance).toBe(0)

  const exported = await source.backup()
  expect(exported.data.rewards!.filter(record => record.kind === 'creature')).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: preexisting.id, points: 30 }),
    expect.objectContaining({ id: previousPurchase.id, points: 20, catalogVersion: 2 }),
    expect.objectContaining({ id: bought.id, points: 10, catalogVersion: 3 }),
  ]))
  const corrupt = structuredClone(exported)
  const corruptCreature = corrupt.data.creatures![0]
  Object.assign(corruptCreature, { speciesId: 'unknown-species' })
  expect(() => validateBackup(corrupt)).toThrow('data.creatures')
  const target = await testRepository()
  const validated = validateBackup(exported)
  await target.restore(await target.preview(validated), keep)
  expect(await target.listCreatures()).toHaveLength(3)
  expect(await target.listCreatures()).toEqual(expect.arrayContaining([preexisting, previousPurchase, bought]))
  expect((await target.rewards()).balance).toBe(0)
})
