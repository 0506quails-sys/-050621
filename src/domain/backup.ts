import type { ProblemSet } from './problems'
import type { AppSettings } from './settings'

export interface BackupData {
  problemSets: ProblemSet[]
  appSettings: AppSettings[]
}

export interface BackupEnvelope {
  appIdentifier: string
  backupFormatVersion: number
  databaseSchemaVersion: number
  appVersion: string
  exportedAt: string
  scope: { stores: string[]; problemSetCount: number; appSettingsCount: number }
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
  conflicts: { current: ProblemSet; incoming: ProblemSet }[]
}

export interface RestoreChoices {
  replaceIds: ReadonlySet<string>
  applySettings: boolean
}

export interface RestoreResult {
  added: number
  replaced: number
  identical: number
  kept: number
  settingsChanged: boolean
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
  const plan: RestorePlan = { backup, snapshot, additions: [], identicalCount: 0, conflicts: [] }
  for (const incoming of backup.envelope.data.problemSets) {
    const current = byId.get(incoming.id)
    if (!current) plan.additions.push(incoming)
    else if (sameStoredValue(current, incoming)) plan.identicalCount++
    else plan.conflicts.push({ current, incoming })
  }
  return plan
}
