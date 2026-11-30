import type { SimulationPlan } from './simulation'
import type { AppSettings } from './settings'

export interface OpponentCandidate {
  id: string
  recordVersion: 1
  createdAt: number
  plan: SimulationPlan
  settingsSnapshot: AppSettings
}

export function candidateRequests() {
  const latest = new Map<string, symbol>()
  return (problemId: string) => {
    const request = Symbol()
    latest.set(problemId, request)
    return () => latest.get(problemId) === request
  }
}
