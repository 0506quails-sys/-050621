import { candidateRequests, type OpponentCandidate } from '../domain/candidates'
import { buildPersonalization } from '../domain/personalization'
import { recommendTime, type TimeSelection } from '../domain/timeRecommendation'
import { SETTINGS_ID } from '../domain/settings'
import { simulateOpponent, simulationVersionFor, simulationSettingsFor } from '../domain/simulation'
import { validCandidate, validRace } from '../validation/race'
import { validProblem, validSettings } from '../validation/records'
import { afterRead } from './transaction'

export const CANDIDATES = 'opponentCandidates'
const PROBLEMS = 'problemSets'
const SETTINGS = 'appSettings'
const RACES = 'raceSessions'

function newestFirst(a: OpponentCandidate, b: OpponentCandidate) {
  return b.createdAt - a.createdAt || a.id.localeCompare(b.id)
}

export interface CandidateRepository {
  candidates(): Promise<OpponentCandidate[]>
  generateCandidates(problemId: string, expected: number, source?: TimeSelection['source'], templateRevision?: number): Promise<OpponentCandidate[]>
  personalizationEnabled(): Promise<boolean>
  setPersonalization(enabled: boolean): Promise<void>
}

export function candidateRepository(open: () => Promise<IDBDatabase>, createId: () => string, now: () => number): CandidateRepository {
  const startRequest = candidateRequests()
  const replacements = new Map<string, IDBTransaction>()
  return {
    async candidates() {
      const transaction = (await open()).transaction(CANDIDATES, 'readonly')
      const request = transaction.objectStore(CANDIDATES).getAll()
      return afterRead(transaction, request, () => {
        const items: unknown[] = request.result
        if (!items.every(validCandidate)) throw new DOMException('Invalid candidate', 'DataValidationError')
        return items.sort(newestFirst)
      })
    },
    async generateCandidates(problemId, expected, source = 'manual', templateRevision) {
      if (!Number.isSafeInteger(expected) || expected <= 0) throw new Error('전체 예상 시간을 확인하세요.')
      const isLatest = startRequest(problemId)
      try { replacements.get(problemId)?.abort() } catch { /* The earlier replacement already finished. */ }
      const database = await open()
      if (!isLatest()) return []
      const transaction = database.transaction([PROBLEMS, SETTINGS, RACES, CANDIDATES], 'readwrite')
      replacements.set(problemId, transaction)
      try {
        const problem = transaction.objectStore(PROBLEMS).get(problemId)
        const settings = transaction.objectStore(SETTINGS).get(SETTINGS_ID)
        const history = transaction.objectStore(RACES).getAll()
        const store = transaction.objectStore(CANDIDATES)
        const existing = store.getAll()
        return await afterRead(transaction, existing, () => {
          const sessions: unknown[] = history.result
          const previous: unknown[] = existing.result
          if (!validProblem(problem.result) || !validSettings(settings.result)
            || !sessions.every(validRace) || !previous.every(validCandidate)) {
            throw new DOMException('Invalid simulation data', 'DataValidationError')
          }
          if (problem.result.sourceType === 'manual' && (problem.result.archived ||
            (templateRevision !== undefined && problem.result.revision !== templateRevision))) {
            throw new Error('저장 세트가 바뀌었습니다. 최신 내용으로 다시 열어 주세요.')
          }
          const currentRecommendation = recommendTime(problem.result, sessions)
          const savedRecommendation = problem.result.sourceType === 'manual' && problem.result.timeSource.mode === 'recommended'
            ? problem.result.timeSource.recommendation : undefined
          const recommendation = source === 'recommended' && currentRecommendation?.seconds !== expected &&
            savedRecommendation?.seconds === expected ? savedRecommendation : currentRecommendation
          if (source === 'recommended' && recommendation?.seconds !== expected) {
            throw new Error('추천 시간이 바뀌었습니다. 최신 추천 시간을 다시 적용하세요.')
          }
          const timeSelection: TimeSelection = source === 'recommended' && recommendation
            ? { source, recommendation }
            : { source: 'manual', ...(recommendation ? { recommendation } : {}) }
          const snapshot = settings.result
          const personalization = { enabled: snapshot.personalizationEnabled ?? true,
            model: buildPersonalization(problem.result.subject, sessions) }
          const configuration = simulationSettingsFor(snapshot, simulationVersionFor(problem.result))
          const seeds = crypto.getRandomValues(new Uint32Array(3))
          const generated = Array.from(seeds, seed => {
            const candidate: OpponentCandidate = { id: createId(), recordVersion: 1, createdAt: now(),
              settingsSnapshot: snapshot, plan: simulateOpponent(problem.result, expected, seed, configuration, personalization, timeSelection) }
            if (!validCandidate(candidate)) throw new DOMException('Invalid candidate', 'DataValidationError')
            return candidate
          })
          for (const candidate of previous) {
            if (candidate.plan.problemSet.id === problemId) store.delete(candidate.id)
          }
          for (const candidate of generated) store.add(candidate)
          return generated.sort(newestFirst)
        })
      } catch (error) {
        if (!isLatest()) return []
        throw error
      } finally {
        if (replacements.get(problemId) === transaction) replacements.delete(problemId)
      }
    },
    async personalizationEnabled() {
      const transaction = (await open()).transaction(SETTINGS, 'readonly')
      const request = transaction.objectStore(SETTINGS).get(SETTINGS_ID)
      return afterRead(transaction, request, () => {
        if (!validSettings(request.result)) throw new DOMException('Invalid settings', 'DataValidationError')
        return request.result.personalizationEnabled ?? true
      })
    },
    async setPersonalization(enabled) {
      const transaction = (await open()).transaction(SETTINGS, 'readwrite')
      const store = transaction.objectStore(SETTINGS)
      const request = store.get(SETTINGS_ID)
      await afterRead(transaction, request, () => {
        if (!validSettings(request.result)) throw new DOMException('Invalid settings', 'DataValidationError')
        if (request.result.personalizationEnabled === enabled) return
        store.put({ ...request.result, personalizationEnabled: enabled, updatedAt: new Date(now()).toISOString() })
      })
    },
  }
}
