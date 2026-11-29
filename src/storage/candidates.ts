import type { OpponentCandidate } from '../domain/candidates'
import { buildPersonalization } from '../domain/personalization'
import { SETTINGS_ID } from '../domain/settings'
import { simulateOpponent, SIMULATION_VERSION, simulationSettingsFor } from '../domain/simulation'
import { validCandidate, validRace } from '../validation/race'
import { validProblem, validSettings } from '../validation/records'
import { afterRead } from './transaction'

export const CANDIDATES = 'opponentCandidates'
const PROBLEMS = 'problemSets'
const SETTINGS = 'appSettings'
const RACES = 'raceSessions'

export interface CandidateRepository {
  candidates(): Promise<OpponentCandidate[]>
  generateCandidates(problemId: string, expected: number): Promise<OpponentCandidate[]>
  personalizationEnabled(): Promise<boolean>
  setPersonalization(enabled: boolean): Promise<void>
}

export function candidateRepository(open: () => Promise<IDBDatabase>, createId: () => string, now: () => number): CandidateRepository {
  return {
    async candidates() {
      const transaction = (await open()).transaction(CANDIDATES, 'readonly')
      const request = transaction.objectStore(CANDIDATES).getAll()
      return afterRead(transaction, request, () => {
        const items: unknown[] = request.result
        if (!items.every(validCandidate)) throw new DOMException('Invalid candidate', 'DataValidationError')
        return items.sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
      })
    },
    async generateCandidates(problemId, expected) {
      if (!Number.isSafeInteger(expected) || expected <= 0) throw new Error('전체 예상 시간을 확인하세요.')
      const transaction = (await open()).transaction([PROBLEMS, SETTINGS, RACES, CANDIDATES], 'readwrite')
      const problem = transaction.objectStore(PROBLEMS).get(problemId)
      const settings = transaction.objectStore(SETTINGS).get(SETTINGS_ID)
      const history = transaction.objectStore(RACES).getAll()
      return afterRead(transaction, history, () => {
        const sessions: unknown[] = history.result
        if (!validProblem(problem.result) || !validSettings(settings.result) || !sessions.every(validRace)) {
          throw new DOMException('Invalid simulation inputs', 'DataValidationError')
        }
        const snapshot = settings.result
        const personalization = { enabled: snapshot.personalizationEnabled ?? true,
          model: buildPersonalization(problem.result.subject, sessions) }
        const configuration = simulationSettingsFor(snapshot, SIMULATION_VERSION)
        const seeds = crypto.getRandomValues(new Uint32Array(3))
        const store = transaction.objectStore(CANDIDATES)
        return Array.from(seeds, seed => {
          const candidate: OpponentCandidate = { id: createId(), recordVersion: 1, createdAt: now(),
            settingsSnapshot: snapshot, plan: simulateOpponent(problem.result, expected, seed, configuration, personalization) }
          if (!validCandidate(candidate)) throw new DOMException('Invalid candidate', 'DataValidationError')
          store.add(candidate)
          return candidate
        })
      })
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
