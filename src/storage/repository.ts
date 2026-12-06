import { CANDIDATES, candidateRepository, type CandidateRepository } from './candidates'
import { isActive } from '../domain/race'
import { validCandidate, validRace } from '../validation/race'
import { createRaceStore, raceRepository, RACES, type RaceRepository } from './races'
import { afterRead, complete } from './transaction'
import { goalCheckKey, planRestore, sameRestoreSnapshot, sameStoredValue, type BackupData, type BackupEnvelope, type RestoreChoices,
  type RestoreOutcome, type RestorePlan, type ValidatedBackup } from '../domain/backup'
import { MANUAL_PROBLEM_RECORD_VERSION, type AnalyzedProblemSet, type ManualProblemInput, type ManualProblemSet,
  type ProblemInput, type ProblemSet, type ProblemTimeSource } from '../domain/problems'
import { APP_IDENTIFIER, APP_VERSION, BACKUP_VERSION, DATABASE_VERSION, INITIAL_SETTINGS,
  PROBLEM_RECORD_VERSION, SETTINGS_ID, SETTINGS_RECORD_VERSION, type AppSettings } from '../domain/settings'
import { validateBackup } from '../validation/backup'
import { REWARDS, rewardBalance, victoryCredit } from '../domain/rewards'
import { validCreature, validCreatureLedger, validRewards } from '../validation/rewards'
import { rewardRepository, type RewardRepository } from './rewards'
import { createGoalStores, GOALS, GOAL_CHANGES, GOAL_CHECKS, GOAL_STORES, goalRepository, readGoalData, type GoalRepository } from './goals'
import { validGoalData } from '../validation/goals'
import { CREATURES } from '../domain/ecosystem'
import { ecosystemRepository } from './ecosystem'
import { validProblem, validSettings } from '../validation/records'

export const DB_NAME = APP_IDENTIFIER
const PROBLEMS = 'problemSets'
const SETTINGS = 'appSettings'

export interface Repository {
  list(): Promise<ProblemSet[]>
  add(input: ProblemInput, total: number): Promise<AnalyzedProblemSet>
  addManual(input: ManualProblemInput, total: number, timeSource: ProblemTimeSource): Promise<ManualProblemSet>
  updateManual(id: string, revision: number, input: ManualProblemInput, total: number, timeSource: ProblemTimeSource): Promise<ManualProblemSet>
  duplicateManual(id: string, revision: number): Promise<ManualProblemSet>
  archiveManual(id: string, revision: number): Promise<ManualProblemSet>
  backup(): Promise<BackupEnvelope>
}

export interface RestoreRepository {
  preview(backup: ValidatedBackup): Promise<RestorePlan>
  restore(plan: RestorePlan, choices: RestoreChoices): Promise<RestoreOutcome>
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

const BACKUP_STORES = [PROBLEMS, SETTINGS, RACES, CANDIDATES, REWARDS, ...GOAL_STORES, CREATURES]

async function withBackupData<T>(db: IDBDatabase, mode: IDBTransactionMode,
  useData: (data: BackupData, transaction: IDBTransaction) => T): Promise<T> {
  const transaction = db.transaction(BACKUP_STORES, mode)
  const problems = transaction.objectStore(PROBLEMS).getAll()
  const settings = transaction.objectStore(SETTINGS).getAll()
  const races = transaction.objectStore(RACES).getAll()
  const candidates = transaction.objectStore(CANDIDATES).getAll()
  const rewardRecords = transaction.objectStore(REWARDS).getAll()
  const goals = readGoalData(transaction)
  const owned = transaction.objectStore(CREATURES).getAll()
  return afterRead(transaction, owned, () => {
    const problemSets: unknown[] = problems.result
    const appSettings: unknown[] = settings.result
    const raceSessions: unknown[] = races.result
    const opponentCandidates: unknown[] = candidates.result
    if (!opponentCandidates.every(validCandidate) || !problemSets.every(validProblem) || appSettings.length !== 1 || !appSettings.every(validSettings) ||
        !raceSessions.every(validRace) || raceSessions.filter(race => isActive(race.status)).length > 1) {
      throw new DOMException('Invalid stored records', 'DataValidationError')
    }
    const rewards: unknown = rewardRecords.result
    if (!validRewards(rewards, raceSessions)) throw new DOMException('Invalid reward records', 'DataValidationError')
    const creatures: unknown[] = owned.result
    if (!creatures.every(validCreature) || !validCreatureLedger(creatures, rewards)) {
      throw new DOMException('Invalid ecosystem ledger', 'DataValidationError')
    }
    return useData({ problemSets, appSettings, raceSessions, opponentCandidates, rewards, creatures, ...goals.data() }, transaction)
  })
}

function migrate(db: IDBDatabase, transaction: IDBTransaction, oldVersion: number) {
  if (oldVersion < 1) {
    db.createObjectStore(PROBLEMS, { keyPath: 'id' })
    db.createObjectStore(SETTINGS, { keyPath: 'id' }).add({
      id: SETTINGS_ID, recordVersion: SETTINGS_RECORD_VERSION,
      initialSettings: INITIAL_SETTINGS, updatedAt: new Date().toISOString(),
    } satisfies AppSettings)
  }
  if (oldVersion < 2) createRaceStore(db)
  if (oldVersion < 3) db.createObjectStore(CANDIDATES, { keyPath: 'id' })
  if (oldVersion < 4) {
    const rewards = db.createObjectStore(REWARDS, { keyPath: 'id' })
    const request = transaction.objectStore(RACES).openCursor()
    request.onsuccess = () => {
      const cursor = request.result
      if (!cursor) return
      if (validRace(cursor.value)) {
        const credit = victoryCredit(cursor.value)
        if (credit) rewards.add(credit)
      }
      cursor.continue()
    }
  }
  if (oldVersion < 5) createGoalStores(db)
  if (oldVersion < 6) db.createObjectStore(CREATURES, { keyPath: 'id' })
  // v7 records the catalog version on new debits. Legacy records remain intact.
  // v8 adds manual templates and count grading to existing stores. Old records keep their shape.
  // v9 adds goal deletion/restore markers and title history. Stored dates and checks remain untouched.
  // v10 writes actual completion metadata and history into existing goal check keys.
  // v11 supports versioned race timing without rewriting legacy sessions or their results.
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

export function createRepository(factory?: IDBFactory, now = Date.now): Repository & RestoreRepository & RaceRepository & CandidateRepository & RewardRepository & GoalRepository & ReturnType<typeof ecosystemRepository> {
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
          migrate(request.result, request.transaction!, event.oldVersion)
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

  async function insertProblem<T extends ProblemSet>(record: T): Promise<T> {
    if (!validProblem(record)) throw new DOMException('Invalid problem set', 'DataValidationError')
    const transaction = (await open()).transaction(PROBLEMS, 'readwrite')
    const request = transaction.objectStore(PROBLEMS).add(record)
    await complete(transaction).catch(error => { throw request.error ?? error })
    return record
  }

  function manualFields(input: ManualProblemInput, total: number, timeSource: ProblemTimeSource) {
    return { title: input.title.trim(), subject: input.subject.trim(), counts: { ...input.counts },
      defaultExpectedSeconds: total, timeSource: structuredClone(timeSource) }
  }

  async function changeManual(id: string, revision: number, transform: (record: ManualProblemSet, timestamp: string) => ManualProblemSet) {
    const transaction = (await open()).transaction(PROBLEMS, 'readwrite')
    const store = transaction.objectStore(PROBLEMS)
    const request = store.get(id)
    return afterRead(transaction, request, () => {
      const current: unknown = request.result
      if (!validProblem(current) || current.sourceType !== 'manual' || current.revision !== revision) {
        throw new Error('다른 화면에서 저장 세트가 바뀌었습니다. 최신 목록을 확인하고 다시 시도하세요.')
      }
      const timestamp = new Date(Math.max(now(), Date.parse(current.updatedAt))).toISOString()
      const next = transform(current, timestamp)
      if (!validProblem(next)) throw new DOMException('Invalid manual problem set', 'DataValidationError')
      if (next.id === current.id) store.put(next)
      else store.add(next)
      return next
    })
  }

  return {
    ...raceRepository(open, createId, now),
    ...candidateRepository(open, createId, now),
    ...rewardRepository(open, createId, now),
    ...goalRepository(open, createId, now),
    ...ecosystemRepository(open, now),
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
      const timestamp = new Date(now()).toISOString()
      return insertProblem({ ...input, sourceType: 'analyzed', id: createId(), defaultExpectedSeconds: total,
        recordVersion: PROBLEM_RECORD_VERSION, createdAt: timestamp, updatedAt: timestamp })
    },
    async addManual(input, total, timeSource) {
      const timestamp = new Date(now()).toISOString()
      return insertProblem({ ...manualFields(input, total, timeSource), id: createId(), sourceType: 'manual',
        recordVersion: MANUAL_PROBLEM_RECORD_VERSION, revision: 1, archived: false, createdAt: timestamp, updatedAt: timestamp })
    },
    updateManual(id, revision, input, total, timeSource) {
      const fields = manualFields(input, total, timeSource)
      return changeManual(id, revision, (current, timestamp) => {
        if (current.archived) throw new Error('보관한 저장 세트는 복제해서 수정할 수 있어요.')
        return { ...current, ...fields, revision: current.revision + 1, updatedAt: timestamp }
      })
    },
    duplicateManual(id, revision) {
      return changeManual(id, revision, (current, timestamp) => ({ ...current, id: createId(),
        title: `${current.title} (복제)`, revision: 1, archived: false, createdAt: timestamp, updatedAt: timestamp }))
    },
    archiveManual(id, revision) {
      return changeManual(id, revision, (current, timestamp) => ({ ...current, archived: true,
        revision: current.revision + 1, updatedAt: timestamp }))
    },
    async backup() {
      return withBackupData(await open(), 'readonly', data => ({
        appIdentifier: APP_IDENTIFIER, appVersion: APP_VERSION, backupFormatVersion: BACKUP_VERSION,
        databaseSchemaVersion: DATABASE_VERSION, exportedAt: new Date().toISOString(),
        scope: { stores: [...BACKUP_STORES], problemSetCount: data.problemSets.length, appSettingsCount: data.appSettings.length, raceSessionCount: data.raceSessions!.length, opponentCandidateCount: data.opponentCandidates!.length, rewardRecordCount: data.rewards!.length,
          goalCount: data.goals!.length, goalCheckCount: data.goalChecks!.length, goalScheduleChangeCount: data.goalScheduleChanges!.length, creatureCount: data.creatures!.length },
        data,
      }))
    },
    async preview(backup) {
      return withBackupData(await open(), 'readonly', data => planRestore(backup, data))
    },
    async restore(plan, choices) {
      // Detach from caller-owned data before the async transaction starts.
      const backup = validateBackup(structuredClone(plan.backup.envelope))
      const replaceIds = new Set(choices.replaceIds)
      const replaceRaceIds = new Set(choices.replaceRaceIds)
      const { applySettings } = choices
      const expected = structuredClone(plan.snapshot)
      const outcome = await withBackupData<RestoreOutcome>(await open(), 'readwrite', (data, transaction) => {
        const current = planRestore(backup, data)
        if (!sameRestoreSnapshot(data, expected)) return { kind: 'stale', plan: current }
        const replacements = current.conflicts.filter(item => replaceIds.has(item.incoming.id))
        const raceReplacements = current.raceConflicts.filter(item => replaceRaceIds.has(item.incoming.id))
        if (raceReplacements.some(item => isActive(item.current.status) || isActive(item.incoming.status))) {
          throw new Error('진행 중 경쟁은 덮어쓸 수 없습니다. 해당 항목은 현재 내용을 유지하세요.')
        }
        if ([...(data.raceSessions ?? []), ...current.raceAdditions].filter(race => isActive(race.status)).length > 1) {
          throw new Error('활성 경쟁이 둘 이상 생기는 백업입니다. 기존 경쟁을 마친 뒤 다시 시도하세요.')
        }
        if (current.rewardConflict) throw new Error('같은 교환 ID 또는 구매 ID에 서로 다른 포인트 거래 내역이 있습니다. 현재 데이터를 유지했습니다.')
        const existingCredits = new Set([...data.rewards!, ...current.rewardAdditions].map(record => record.id))
        const acceptedRaces = [...current.raceAdditions, ...raceReplacements.map(item => item.incoming)]
        const credits = acceptedRaces.flatMap(race => {
          const credit = victoryCredit(race)
          return credit && !existingCredits.has(credit.id) ? [credit] : []
        })
        const rewardAdditions = [...current.rewardAdditions, ...credits]
        const mergedRewards = [...data.rewards!, ...rewardAdditions]
        rewardBalance(mergedRewards)
        const mergedRaces = new Map(data.raceSessions!.map(race => [race.id, race]))
        for (const race of acceptedRaces) mergedRaces.set(race.id, race)
        if (!validRewards(mergedRewards, [...mergedRaces.values()])) {
          throw new Error('승리 적립 내역과 선택한 경쟁 기록이 맞지 않습니다. 현재 데이터를 유지했습니다.')
        }
        if (!validCreatureLedger([...data.creatures!, ...current.creatureAdditions], mergedRewards)) {
          throw new Error('생물과 포인트 거래 기록에 충돌이 있습니다. 현재 데이터를 유지했습니다.')
        }
        const rewards = transaction.objectStore(REWARDS)
        for (const record of rewardAdditions) rewards.add(record)
        const creatures = transaction.objectStore(CREATURES)
        for (const creature of current.creatureAdditions) creatures.add(creature)
        const mergedGoalRecords = new Map([...data.goals!, ...current.goalAdditions, ...current.goalDeletions].map(goal => [goal.id, goal]))
        const importedChecks = [...current.goalCheckAdditions, ...current.goalCheckUpdates]
        const mergedChecks = new Map([...data.goalChecks!, ...importedChecks].map(check => [goalCheckKey(check), check]))
        const touched = new Map<string, number>()
        for (const check of importedChecks) {
          touched.set(check.goalId, Math.max(touched.get(check.goalId) ?? 0, check.updatedAt))
        }
        const revisedGoals = data.goals!.flatMap(goal => {
          const latest = touched.get(goal.id)
          if (latest === undefined) return []
          const revised = { ...goal, revision: goal.revision + 1, updatedAt: Math.max(goal.updatedAt, latest) }
          mergedGoalRecords.set(goal.id, revised)
          return [revised]
        })
        const mergedGoals = {
          goals: [...mergedGoalRecords.values()],
          goalChecks: [...mergedChecks.values()],
          goalScheduleChanges: [...data.goalScheduleChanges!, ...current.goalScheduleChangeAdditions],
        }
        if (!validGoalData(mergedGoals)) throw new Error('장기 목표와 일정 기록이 맞지 않습니다. 현재 데이터를 유지했습니다.')
        for (const goal of current.goalAdditions) transaction.objectStore(GOALS).add(goal)
        for (const goal of current.goalDeletions) transaction.objectStore(GOALS).put(goal)
        for (const goal of revisedGoals) transaction.objectStore(GOALS).put(goal)
        for (const check of current.goalCheckAdditions) transaction.objectStore(GOAL_CHECKS).add(check)
        for (const check of current.goalCheckUpdates) transaction.objectStore(GOAL_CHECKS).put(check)
        for (const change of current.goalScheduleChangeAdditions) transaction.objectStore(GOAL_CHANGES).add(change)
        const candidates = transaction.objectStore(CANDIDATES)
        for (const candidate of current.candidateAdditions) candidates.add(candidate)
        const races = transaction.objectStore(RACES)
        for (const race of current.raceAdditions) races.add(race)
        for (const { incoming } of raceReplacements) races.put(incoming)
        const problems = transaction.objectStore(PROBLEMS)
        for (const record of current.additions) problems.add(record)
        for (const { current, incoming } of replacements) {
          if ((current.sourceType === 'manual') !== (incoming.sourceType === 'manual')) {
            throw new Error('같은 세트 ID에 서로 다른 등록 방식이 있습니다. 현재 세트를 유지하세요.')
          }
          if (current.sourceType === 'manual' && incoming.sourceType === 'manual') {
            const replacement = { ...incoming, revision: Math.max(current.revision + 1, incoming.revision) }
            if (!validProblem(replacement)) throw new DOMException('Invalid manual problem set', 'DataValidationError')
            problems.put(replacement)
          } else problems.put(incoming)
        }
        const incomingSettings = backup.envelope.data.appSettings[0]
        const currentPreference = data.appSettings[0].personalizationEnabled
        const settings = backup.envelope.backupFormatVersion < 3 && currentPreference !== undefined
          ? { ...incomingSettings, personalizationEnabled: currentPreference } : incomingSettings
        const settingsChanged = applySettings && !sameStoredValue(data.appSettings[0], settings)
        if (settingsChanged) transaction.objectStore(SETTINGS).put(settings)
        return { kind: 'complete', result: {
          added: current.additions.length, replaced: replacements.length,
          identical: current.identicalCount, kept: current.conflicts.length - replacements.length,
          settingsChanged, completedAt: '',
          rewards: { added: rewardAdditions.length, kept: current.rewardKept },
          creatures: { added: current.creatureAdditions.length, kept: current.creatureKept },
          goals: { added: current.goalAdditions.length, deleted: current.goalDeletions.length, kept: current.goalKept,
            checksAdded: current.goalCheckAdditions.length, checksUpdated: current.goalCheckUpdates.length,
            scheduleChangesAdded: current.goalScheduleChangeAdditions.length },
          candidates: { added: current.candidateAdditions.length, identical: current.candidateIdentical,
            kept: current.candidateKept },
          races: { added: current.raceAdditions.length, replaced: raceReplacements.length,
            identical: current.raceIdenticalCount, kept: current.raceConflicts.length - raceReplacements.length },
        } }
      })
      if (outcome.kind === 'complete') outcome.result.completedAt = new Date().toISOString()
      return outcome
    },
  }
}
