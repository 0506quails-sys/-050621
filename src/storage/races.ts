import { RACE_VERSION, SCORE_VERSION, transitionRace, type ClockSignal, type RaceAction, type RaceSession } from '../domain/race'
import { SIMULATION_SETTINGS, SETTINGS_ID } from '../domain/settings'
import { simulateOpponent } from '../domain/simulation'
import { validRace } from '../validation/race'
import { validProblem, validSettings } from '../validation/records'
import { afterRead } from './transaction'

export const RACES = 'raceSessions'
const ACTIVE = 'active'

export class RaceChangedError extends Error {
  constructor() { super('다른 화면에서 경쟁 상태가 바뀌었습니다. 최신 내용을 확인하고 다시 시도하세요.') }
}

export class RaceActiveError extends Error {
  constructor() { super('이미 진행 중인 경쟁이 있습니다. 목록에서 기존 경쟁으로 돌아가세요.') }
}

export interface RaceRepository {
  races(): Promise<RaceSession[]>
  race(id: string): Promise<RaceSession | undefined>
  prepareRace(problemId: string, expected: number): Promise<RaceSession>
  updateRace(id: string, revision: number, action: RaceAction, at?: number, signal?: ClockSignal): Promise<RaceSession>
}

export function createRaceStore(db: IDBDatabase) {
  db.createObjectStore(RACES, { keyPath: 'id' }).createIndex(ACTIVE, 'activeKey', { unique: true })
}

function readRace(record: unknown) {
  if (!validRace(record)) throw new DOMException('Invalid race record', 'DataValidationError')
  return record
}

export function raceRepository(open: () => Promise<IDBDatabase>, createId: () => string, now: () => number): RaceRepository {
  return {
    async races() {
      const transaction = (await open()).transaction(RACES, 'readonly')
      const request = transaction.objectStore(RACES).getAll()
      return afterRead(transaction, request, () => request.result.map(readRace).sort((a, b) => b.preparedAt - a.preparedAt))
    },
    async race(id) {
      const transaction = (await open()).transaction(RACES, 'readonly')
      const request = transaction.objectStore(RACES).get(id)
      return afterRead(transaction, request, () => request.result === undefined ? undefined : readRace(request.result))
    },
    async prepareRace(problemId, expected) {
      if (!Number.isSafeInteger(expected) || expected <= 0) throw new Error('전체 예상 시간을 확인하세요.')
      const transaction = (await open()).transaction([RACES, 'problemSets', 'appSettings'], 'readwrite')
      const store = transaction.objectStore(RACES)
      const problem = transaction.objectStore('problemSets').get(problemId)
      const settings = transaction.objectStore('appSettings').get(SETTINGS_ID)
      const active = store.index(ACTIVE).getKey(1)
      return afterRead(transaction, active, () => {
        if (active.result !== undefined) throw new RaceActiveError()
        if (!validProblem(problem.result) || !validSettings(settings.result)) {
          throw new Error('문제 세트와 설정을 읽을 수 없습니다. 목록을 새로고침하세요.')
        }
        const settingsSnapshot = settings.result
        const simulation = { ...SIMULATION_SETTINGS, difficulty: settingsSnapshot.initialSettings.difficulty,
          conditions: settingsSnapshot.initialSettings.conditions }
        const seed = crypto.getRandomValues(new Uint32Array(1))[0]
        const plan = simulateOpponent(problem.result, expected, seed, simulation)
        const preparedAt = now()
        const race: RaceSession = { id: createId(), recordVersion: RACE_VERSION, scoreVersion: SCORE_VERSION,
          revision: 0, status: 'prepared', activeKey: 1, plan, settingsSnapshot, preparedAt, draft: '',
          clock: { observedAt: preparedAt, events: [] } }
        store.add(readRace(race))
        return race
      })
    },
    async updateRace(id, revision, action, at, signal) {
      const transaction = (await open()).transaction(RACES, 'readwrite')
      const store = transaction.objectStore(RACES)
      const request = store.get(id)
      return afterRead(transaction, request, () => {
        const current = readRace(request.result)
        if (current.revision !== revision) throw new RaceChangedError()
        const next = transitionRace(current, action, at ?? now(), signal)
        if (next !== current) store.put(readRace(next))
        return next
      })
    },
  }
}
