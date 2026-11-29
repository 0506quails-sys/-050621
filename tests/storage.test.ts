import { IDBFactory } from 'fake-indexeddb'
import { expect, test, vi } from 'vitest'
import { BACKUP_VERSION, DATABASE_VERSION } from '../src/domain/settings'
import { sampleJson } from '../src/features/sample'
import { createRepository, DB_NAME, storageMessage } from '../src/storage/repository'
import { parseInput } from '../src/validation/input'

const input = parseInput(sampleJson).data!

function open(factory: IDBFactory, version = DATABASE_VERSION) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(DB_NAME, version)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function mutate(db: IDBDatabase, store: string, action: (store: IDBObjectStore) => void) {
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(store, 'readwrite')
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error)
    action(transaction.objectStore(store))
  })
}

test('invalid data is rejected before opening storage', async () => {
  const factory = new IDBFactory()
  const openDatabase = vi.spyOn(factory, 'open')
  await expect(createRepository(factory).add(input, 0)).rejects.toMatchObject({ name: 'DataValidationError' })
  expect(openDatabase).not.toHaveBeenCalled()
})

test('reopening retains IDs, UTC dates, estimates and both same-title sets in backup', async () => {
  const factory = new IDBFactory()
  const remove = vi.spyOn(factory, 'deleteDatabase')
  const repo = createRepository(factory)
  const first = await repo.add(input, 490)
  const second = await repo.add(input, 510)
  expect(first.id).not.toEqual(second.id)
  const reopened = createRepository(factory)
  expect(await reopened.list()).toEqual(expect.arrayContaining([first, second]))
  const payload = JSON.parse(JSON.stringify(await reopened.backup()))
  expect(payload).toMatchObject({ appIdentifier: 'study-pace', backupFormatVersion: BACKUP_VERSION, databaseSchemaVersion: DATABASE_VERSION,
    scope: { problemSetCount: 2, appSettingsCount: 1 } })
  expect(payload.data.problemSets).toEqual(expect.arrayContaining([first, second]))
  expect(payload.data.appSettings).toHaveLength(1)
  expect(await repo.list()).toEqual(await reopened.list())
  expect(remove).not.toHaveBeenCalled()
})

test('reopening and backing up preserves saved settings', async () => {
  const factory = new IDBFactory()
  const original = await createRepository(factory).backup()
  const [settings] = original.data.appSettings
  expect(settings.initialSettings).toMatchObject({ personalizationPriorSize: 20,
    difficulty: { 하: { timeWeight: 1 }, 중: { timeWeight: 2 }, 상: { timeWeight: 4 } } })
  settings.initialSettings.personalizationPriorSize = 25
  const db = await open(factory)
  await mutate(db, 'appSettings', store => store.put(settings))
  db.close()
  const reopened = await createRepository(factory).backup()
  expect(reopened.data.appSettings).toEqual([settings])
})

test('aborting after an insertion request succeeds rolls the record back', async () => {
  const factory = new IDBFactory()
  const repo = createRepository(factory)
  const existing = await repo.add(input, 10)
  const db = await open(factory)
  const prototype = Object.getPrototypeOf(db.transaction('problemSets').objectStore('problemSets')) as IDBObjectStore
  const add = prototype.add
  const abort = vi.spyOn(prototype, 'add').mockImplementation(function (this: IDBObjectStore, ...args) {
    const request = add.apply(this, args)
    request.addEventListener('success', () => this.transaction.abort())
    return request
  })
  try {
    await expect(repo.add(input, 20)).rejects.toMatchObject({ name: 'AbortError' })
  } finally {
    abort.mockRestore()
    db.close()
  }
  expect(await repo.list()).toEqual([existing])
})

test('reports a blocked open and releases connections for a newer version without deleting data', async () => {
  const factory = new IDBFactory()
  const stub = vi.spyOn(factory, 'open').mockImplementationOnce(() => {
    const request = {} as IDBOpenDBRequest
    queueMicrotask(() => request.onblocked?.call(request, new Event('blocked') as IDBVersionChangeEvent))
    return request
  })
  const repo = createRepository(factory)
  await expect(repo.list()).rejects.toMatchObject({ name: 'BlockedError' })
  stub.mockRestore()

  const saved = await repo.add(input, 10)
  const blocker = await open(factory)
  const external = factory.open(DB_NAME, DATABASE_VERSION + 1)
  const upgraded = await new Promise<IDBDatabase>((resolve, reject) => {
    external.onblocked = () => blocker.close()
    external.onsuccess = () => resolve(external.result)
    external.onerror = () => reject(external.error)
  })
  await expect(repo.list()).rejects.toMatchObject({ name: 'VersionError' })
  const preserved = await new Promise<unknown>((resolve, reject) => {
    const request = upgraded.transaction('problemSets').objectStore('problemSets').get(saved.id)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  expect(preserved).toEqual(saved)
  upgraded.close()
})

test('backup integrity or storage access errors never produce an empty success', async () => {
  const factory = new IDBFactory()
  const repo = createRepository(factory)
  await repo.add(input, 10)
  const db = await open(factory)
  await mutate(db, 'problemSets', store => store.add({ id: 'invalid-fixture', title: '손상된 테스트 데이터' }))
  await expect(repo.backup()).rejects.toMatchObject({ name: 'DataValidationError' })
  db.close()

  const denied = new IDBFactory()
  vi.spyOn(denied, 'open').mockImplementation(() => { throw new DOMException('', 'SecurityError') })
  await expect(createRepository(denied).backup()).rejects.toMatchObject({ name: 'SecurityError' })
  expect(storageMessage(new DOMException('', 'QuotaExceededError'))).toContain('공간이 부족')
  expect(storageMessage(new DOMException('', 'BlockedError'))).toContain('다른 탭')
})
