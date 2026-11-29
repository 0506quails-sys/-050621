import type { ProblemInput, ProblemSet } from '../domain/problems'
import { APP_IDENTIFIER, APP_VERSION, BACKUP_VERSION, DATABASE_VERSION, INITIAL_SETTINGS,
  PROBLEM_RECORD_VERSION, SETTINGS_ID, SETTINGS_RECORD_VERSION, type AppSettings } from '../domain/settings'
import { validProblem, validSettings } from '../validation/records'

export const DB_NAME = APP_IDENTIFIER
const PROBLEMS = 'problemSets'
const SETTINGS = 'appSettings'

export interface Backup {
  appIdentifier: string
  backupFormatVersion: number
  databaseSchemaVersion: number
  appVersion: string
  exportedAt: string
  scope: { stores: string[]; problemSetCount: number; appSettingsCount: number }
  data: { problemSets: ProblemSet[]; appSettings: AppSettings[] }
}

export interface Repository {
  list(): Promise<ProblemSet[]>
  add(input: ProblemInput, total: number): Promise<ProblemSet>
  backup(): Promise<Backup>
}

export function storageMessage(error: unknown) {
  const name = error instanceof Error || error instanceof DOMException ? error.name : ''
  switch (name) {
    case 'QuotaExceededError': return '브라우저 저장 공간이 부족합니다. 공간을 확보한 뒤 다시 시도하세요.'
    case 'VersionError': return '더 새로운 형식의 데이터가 있습니다. 최신 앱에서 열어 주세요.'
    case 'SecurityError':
    case 'NotSupportedError': return 'IndexedDB를 사용할 수 없습니다. 브라우저 저장 설정을 확인하세요.'
    case 'InvalidStateError': return '저장소 연결이 닫혔습니다. 다시 시도하거나 페이지를 새로고침하세요.'
    case 'BlockedError': return '다른 탭이 저장소를 사용 중입니다. 그 탭을 닫고 다시 시도하세요.'
    case 'DataValidationError': return '저장된 레코드 형식이 손상되었거나 지원되지 않습니다. 사용 중인 앱 버전을 확인하세요.'
    default: return '저장소 작업을 완료하지 못했습니다. 다시 시도하세요.'
  }
}

function complete(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error ?? new DOMException('Transaction aborted', 'AbortError'))
  })
}

function migrate(db: IDBDatabase, oldVersion: number) {
  if (oldVersion < 1) {
    db.createObjectStore(PROBLEMS, { keyPath: 'id' })
    db.createObjectStore(SETTINGS, { keyPath: 'id' }).add({
      id: SETTINGS_ID, recordVersion: SETTINGS_RECORD_VERSION,
      initialSettings: INITIAL_SETTINGS, updatedAt: new Date().toISOString(),
    } satisfies AppSettings)
  }
}

// A persisted UUID uses Web Crypto even on an HTTP origin with getRandomValues only.
function createId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16),
    hex.slice(16, 20), hex.slice(20)].join('-')
}

export function createRepository(factory?: IDBFactory): Repository {
  let connection: Promise<IDBDatabase> | undefined

  function open() {
    if (connection) return connection
    const pending = new Promise<IDBDatabase>((resolve, reject) => {
      const idb = factory ?? globalThis.indexedDB
      if (!idb) throw new DOMException('IndexedDB unavailable', 'NotSupportedError')
      const request = idb.open(DB_NAME, DATABASE_VERSION)
      let blocked = false
      request.onblocked = () => {
        blocked = true
        reject(new DOMException('Upgrade blocked', 'BlockedError'))
      }
      request.onupgradeneeded = event => {
        if (blocked) {
          request.transaction!.abort()
          return
        }
        try {
          migrate(request.result, event.oldVersion)
        } catch (error) {
          request.transaction!.abort()
          reject(error)
        }
      }
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result
        if (blocked) {
          db.close()
          return
        }
        db.onversionchange = () => {
          db.close()
          if (connection === pending) connection = undefined
        }
        db.onclose = () => {
          if (connection === pending) connection = undefined
        }
        resolve(db)
      }
    })
    connection = pending
    void pending.catch(() => { if (connection === pending) connection = undefined })
    return pending
  }

  return {
    async list() {
      const db = await open()
      const transaction = db.transaction(PROBLEMS, 'readonly')
      const request = transaction.objectStore(PROBLEMS).getAll()
      await complete(transaction)
      const records: unknown[] = request.result
      if (!records.every(validProblem)) throw new DOMException('Invalid problem set', 'DataValidationError')
      return records.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
    },
    async add(input, total) {
      const now = new Date().toISOString()
      const record: ProblemSet = { ...input, id: createId(), defaultExpectedSeconds: total,
        recordVersion: PROBLEM_RECORD_VERSION, createdAt: now, updatedAt: now }
      if (!validProblem(record)) throw new DOMException('Invalid problem set', 'DataValidationError')
      const db = await open()
      const transaction = db.transaction(PROBLEMS, 'readwrite')
      const request = transaction.objectStore(PROBLEMS).add(record)
      await complete(transaction).catch(error => { throw request.error ?? error })
      return record
    },
    async backup() {
      const db = await open()
      const stores = [PROBLEMS, SETTINGS]
      const transaction = db.transaction(stores, 'readonly')
      const problems = transaction.objectStore(PROBLEMS).getAll()
      const settings = transaction.objectStore(SETTINGS).getAll()
      await complete(transaction)
      const problemSets: unknown[] = problems.result
      const appSettings: unknown[] = settings.result
      if (!problemSets.every(validProblem) || appSettings.length !== 1 || !appSettings.every(validSettings)) {
        throw new DOMException('Invalid backup records', 'DataValidationError')
      }
      return {
        appIdentifier: APP_IDENTIFIER, appVersion: APP_VERSION, backupFormatVersion: BACKUP_VERSION,
        databaseSchemaVersion: DATABASE_VERSION, exportedAt: new Date().toISOString(),
        scope: { stores, problemSetCount: problemSets.length, appSettingsCount: appSettings.length },
        data: { problemSets, appSettings },
      }
    },
  }
}
