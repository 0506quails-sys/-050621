import type { OpponentCandidate } from './candidates'
import type { ProblemSet } from './problems'
import type { RaceSession } from './race'
import type { AppSettings } from './settings'
import type { RewardRecord } from './rewards'

export interface BackupData {
  problemSets: ProblemSet[]
  appSettings: AppSettings[]
  raceSessions?: RaceSession[]
  opponentCandidates?: OpponentCandidate[]
  rewards?: RewardRecord[]
}

export interface BackupEnvelope {
  appIdentifier: string
  backupFormatVersion: number
  databaseSchemaVersion: number
  appVersion: string
  exportedAt: string
  scope: { stores: string[]; problemSetCount: number; appSettingsCount: number; raceSessionCount?: number; opponentCandidateCount?: number; rewardRecordCount?: number }
  data: BackupData
}

export interface ValidatedBackup {
  envelope: BackupEnvelope
}

export interface RestorePlan {
  backup: ValidatedBackup
  snapshot: BackupData
  additions: ProblemSet[]
  identicalCount: number
  raceAdditions: RaceSession[]
  raceIdenticalCount: number
  candidateAdditions: OpponentCandidate[]
  candidateIdentical: number
  candidateKept: number
  rewardAdditions: RewardRecord[]
  rewardKept: number
  rewardConflict: boolean
  raceConflicts: { current: RaceSession; incoming: RaceSession }[]
  conflicts: { current: ProblemSet; incoming: ProblemSet }[]
}

export interface RestoreChoices {
  replaceIds: ReadonlySet<string>
  replaceRaceIds?: ReadonlySet<string>
  applySettings: boolean
}

export interface RestoreResult {
  added: number
  replaced: number
  identical: number
  kept: number
  settingsChanged: boolean
  candidates: { added: number; identical: number; kept: number }
  races: { added: number; replaced: number; identical: number; kept: number }
  rewards?: { added: number; kept: number }
  completedAt: string
}

export type RestoreOutcome =
  | { kind: 'complete'; result: RestoreResult }
  | { kind: 'stale'; plan: RestorePlan }

// The persisted schema uses JSON values. Object key order is immaterial.
export function sameStoredValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length &&
      a.every((value, index) => sameStoredValue(value, b[index]))
  }
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  const first = a as Record<string, unknown>
  const second = b as Record<string, unknown>
  const keys = Object.keys(first)
  return keys.length === Object.keys(second).length &&
    keys.every(key => Object.hasOwn(second, key) && sameStoredValue(first[key], second[key]))
}

export function planRestore(backup: ValidatedBackup, snapshot: BackupData): RestorePlan {
  const byId = new Map(snapshot.problemSets.map(record => [record.id, record]))
  const plan: RestorePlan = { backup, snapshot, additions: [], identicalCount: 0, conflicts: [], raceAdditions: [], raceIdenticalCount: 0, raceConflicts: [],
    candidateAdditions: [], candidateIdentical: 0, candidateKept: 0, rewardAdditions: [], rewardKept: 0, rewardConflict: false }
  for (const incoming of backup.envelope.data.problemSets) {
    const current = byId.get(incoming.id)
    if (!current) plan.additions.push(incoming)
    else if (sameStoredValue(current, incoming)) plan.identicalCount++
    else plan.conflicts.push({ current, incoming })
  }
  const races = new Map(snapshot.raceSessions?.map(record => [record.id, record]))
  for (const incoming of backup.envelope.data.raceSessions ?? []) {
    const current = races.get(incoming.id)
    if (!current) plan.raceAdditions.push(incoming)
    else if (sameStoredValue(current, incoming)) plan.raceIdenticalCount++
    else plan.raceConflicts.push({ current, incoming })
  }
  const candidates = new Map(snapshot.opponentCandidates?.map(record => [record.id, record]))
  for (const incoming of backup.envelope.data.opponentCandidates ?? []) {
    const current = candidates.get(incoming.id)
    if (!current) plan.candidateAdditions.push(incoming)
    else if (sameStoredValue(current, incoming)) plan.candidateIdentical++
    else plan.candidateKept++
  }
  const rewards = new Map(snapshot.rewards?.map(record => [record.id, record]))
  for (const incoming of backup.envelope.data.rewards ?? []) {
    const current = rewards.get(incoming.id)
    if (!current) plan.rewardAdditions.push(incoming)
    else if (!sameStoredValue(current, incoming)) {
      if (incoming.kind === 'win' || incoming.kind === 'exchange') plan.rewardConflict = true
      else plan.rewardKept++
    }
  }
  return plan
}

// A wall-clock checkpoint alone does not invalidate restore choices.
export function sameRestoreSnapshot(a: BackupData, b: BackupData) {
  const meaningful = (data: BackupData) => ({
    problemSets: data.problemSets,
    appSettings: data.appSettings,
    opponentCandidates: data.opponentCandidates,
    rewards: data.rewards,
    raceSessions: data.raceSessions?.map(({ revision, clock, ...race }) => ({ ...race, clockEvents: clock.events })),
  })
  return sameStoredValue(meaningful(a), meaningful(b))
}
