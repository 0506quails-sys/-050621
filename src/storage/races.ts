import { sameStoredValue } from '../domain/backup'
import type { TimeSource } from '../domain/timeRecommendation'
import { CANDIDATES } from './candidates'
import { MANUAL_RACE_VERSION, MAX_ROUND_MEMO_LENGTH, RACE_VERSION, SCORE_VERSION, transitionRace, type ClockSignal, type RaceAction, type RaceSession } from '../domain/race'
import { REWARDS, victoryCredit } from '../domain/rewards'
import { validCandidate, validRace } from '../validation/race'
import { validProblem } from '../validation/records'
import { afterRead } from './transaction'

export const RACES = 'raceSessions'
const ACTIVE = 'active'

export class RaceChangedError extends Error {
  constructor() { super('다른 화면에서 경쟁 상태가 바뀌었습니다. 최신 내용을 확인하고 다시 시도하세요.') }
}

export class RaceActiveError extends Error {
  constructor() { super('이미 진행 중인 경쟁이 있습니다. 목록에서 기존 경쟁으로 돌아가세요.') }
}

interface StartGuard {
  allowed: () => boolean
  signal: AbortSignal
}

export interface RaceRepository {
  races(): Promise<RaceSession[]>
  race(id: string): Promise<RaceSession | undefined>
  prepareRace(candidateId: string, problemId: string, expected: number, source?: TimeSource, roundMemo?: string): Promise<RaceSession>
  updateRace(id: string, revision: number, action: RaceAction, at?: number, signal?: ClockSignal,
    startGuard?: StartGuard): Promise<RaceSession>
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
    async prepareRace(candidateId, problemId, expected, source, roundMemo) {
      const memo = roundMemo?.trim()
      if (memo && memo.length > MAX_ROUND_MEMO_LENGTH) throw new Error(`회차·범위 메모는 ${MAX_ROUND_MEMO_LENGTH}자 이내로 입력하세요.`)
      if (!Number.isSafeInteger(expected) || expected <= 0) throw new Error('전체 예상 시간을 확인하세요.')
      const transaction = (await open()).transaction([RACES, 'problemSets', CANDIDATES], 'readwrite')
      const store = transaction.objectStore(RACES)
      const problem = transaction.objectStore('problemSets').get(problemId)
      const candidate = transaction.objectStore(CANDIDATES).get(candidateId)
      const active = store.index(ACTIVE).getKey(1)
      return afterRead(transaction, active, () => {
        if (active.result !== undefined) throw new RaceActiveError()
        const selected = candidate.result
        if (!validProblem(problem.result) || !validCandidate(selected) ||
            (problem.result.sourceType === 'manual' && problem.result.archived) ||
            !sameStoredValue(selected.plan.problemSet, problem.result) || selected.plan.expectedSeconds !== expected ||
            (source !== undefined && source !== (selected.plan.timeSelection?.source ?? 'unknown'))) {
          throw new Error('문제, 예상 시간 또는 입력 방식이 후보 생성 때와 다릅니다. 후보를 다시 생성하세요.')
        }
        const { plan, settingsSnapshot } = selected
        const preparedAt = now()
        const manual = plan.problemSet.sourceType === 'manual'
        const race: RaceSession = { id: createId(), recordVersion: manual ? MANUAL_RACE_VERSION : RACE_VERSION, scoreVersion: SCORE_VERSION,
          revision: 0, status: 'prepared', activeKey: 1, candidateId, opponentPlanExposed: false, plan, settingsSnapshot, preparedAt, draft: '',
          ...(manual ? { gradingMode: 'difficulty-counts' as const, ...(memo ? { roundMemo: memo } : {}) } : {}),
          clock: { observedAt: preparedAt, events: [] } }
        store.add(readRace(race))
        return race
      })
    },
    async updateRace(id, revision, action, at, signal, startGuard) {
      const canAward = action.type === 'grade' || action.type === 'manual-grade' || action.type === 'observe'
      const database = await open()
      const guard = action.type === 'start' ? startGuard : undefined
      if (guard?.signal.aborted) throw new DOMException('Start cancelled', 'AbortError')
      const transaction = database.transaction(canAward ? [RACES, REWARDS] : RACES, 'readwrite')
      const abortStart = () => {
        try { transaction.abort() }
        catch { /* IndexedDB has already finished committing. */ }
      }
      guard?.signal.addEventListener('abort', abortStart, { once: true })
      const store = transaction.objectStore(RACES)
      const request = store.get(id)
      return afterRead(transaction, request, () => {
        const current = readRace(request.result)
        if (guard) {
          if (!guard.allowed()) return current
          // Clock observations can update a prepared race's revision during the countdown.
          if (current.status !== 'prepared') throw new RaceChangedError()
        } else if (current.revision !== revision) throw new RaceChangedError()
        const next = transitionRace(current, action, at ?? now(), signal)
        if (next !== current) {
          store.put(readRace(next))
          const credit = victoryCredit(next)
          if (credit) transaction.objectStore(REWARDS).put(credit)
        }
        return next
      }).finally(() => guard?.signal.removeEventListener('abort', abortStart))
    },
  }
}
