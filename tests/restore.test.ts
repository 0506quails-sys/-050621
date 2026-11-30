import { APP_VERSION, BACKUP_VERSION, DATABASE_VERSION } from '../src/domain/settings'
import { IDBFactory } from 'fake-indexeddb'
import { expect, test, vi } from 'vitest'
import type { BackupEnvelope } from '../src/domain/backup'
import { DB_NAME, createRepository } from '../src/storage/repository'
import { validateBackup } from '../src/validation/backup'
import fixture from './fixtures/stage1-algebra-backup.json'

const keep = { replaceIds: new Set<string>(), applySettings: false }
const original = validateBackup(fixture)
const [sample] = original.envelope.data.problemSets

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
    goals: [], goalChecks: [], goalScheduleChanges: [] })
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
    goals: [], goalChecks: [], goalScheduleChanges: [] })
  expect((await repository.preview(original)).identicalCount).toBe(1)
  const next = await repository.add(sample, 70)
  expect(await repository.list()).toEqual(expect.arrayContaining([sample, next]))
  expect(change).toHaveBeenCalledOnce()
  expect(deletion).not.toHaveBeenCalled()
  legacy.close()
})
