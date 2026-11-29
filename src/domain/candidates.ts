import type { SimulationPlan } from './simulation'
import type { AppSettings } from './settings'

export interface OpponentCandidate {
  id: string
  recordVersion: 1
  createdAt: number
  plan: SimulationPlan
  settingsSnapshot: AppSettings
}
