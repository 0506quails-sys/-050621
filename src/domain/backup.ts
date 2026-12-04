import type { OpponentCandidate } from './candidates'
import type { Creature } from './ecosystem'
import type { ProblemSet } from './problems'
import type { RaceSession } from './race'
import type { AppSettings } from './settings'
import type { RewardRecord } from './rewards'
import type { Goal, GoalCheck, GoalData, GoalScheduleChange } from './goals'

export interface BackupData extends Partial<GoalData> {
  problemSets: ProblemSet[]
  appSettings: AppSettings[]
  raceSessions?: RaceSession[]
  opponentCandidates?: OpponentCandidate[]
  rewards?: RewardRecord[]
  creatures?: Creature[]
}

export interface BackupEnvelope {
  appIdentifier: string
  backupFormatVersion: number
  databaseSchemaVersion: number
  appVersion: string
  exportedAt: string
  scope: {
    stores: string[]
    problemSetCount: number
    appSettingsCount: number
    raceSessionCount?: number
    opponentCandidateCount?: number
    rewardRecordCount?: number
    goalCount?: number
    goalCheckCount?: number
    goalScheduleChangeCount?: number
    creatureCount?: number
  }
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
  creatureAdditions: Creature[]
  creatureKept: number
  goalAdditions: Goal[]
  goalDeletions: Goal[]
  goalCheckAdditions: GoalCheck[]
  goalCheckUpdates: GoalCheck[]
  goalScheduleChangeAdditions: GoalScheduleChange[]
  goalKept: number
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
  creatures?: { added: number; kept: number }
  goals?: { added: number; kept: number; deleted?: number; checksAdded?: number; checksUpdated?: number; scheduleChangesAdded?: number }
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

function sameRestoredProblem(current: ProblemSet, incoming: ProblemSet) {
  if (current.sourceType === 'manual' && incoming.sourceType === 'manual') {
    return sameStoredValue(current, { ...incoming, revision: current.revision })
  }
  if (current.sourceType !== 'manual' && incoming.sourceType !== 'manual') {
    return sameStoredValue({ ...current, sourceType: 'analyzed' }, { ...incoming, sourceType: 'analyzed' })
  }
  return false
}

export function planRestore(backup: ValidatedBackup, snapshot: BackupData): RestorePlan {
  const byId = new Map(snapshot.problemSets.map(record => [record.id, record]))
  const plan: RestorePlan = { backup, snapshot, additions: [], identicalCount: 0, conflicts: [], raceAdditions: [], raceIdenticalCount: 0, raceConflicts: [],
    candidateAdditions: [], candidateIdentical: 0, candidateKept: 0, rewardAdditions: [], rewardKept: 0, rewardConflict: false, creatureAdditions: [], creatureKept: 0,
    goalAdditions: [], goalDeletions: [], goalCheckAdditions: [], goalCheckUpdates: [], goalScheduleChangeAdditions: [], goalKept: 0 }
  for (const incoming of backup.envelope.data.problemSets) {
    const current = byId.get(incoming.id)
    if (!current) plan.additions.push(incoming)
    else if (sameRestoredProblem(current, incoming)) plan.identicalCount++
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
      if (incoming.kind === 'win' || incoming.kind === 'exchange' || incoming.kind === 'creature') plan.rewardConflict = true
      else plan.rewardKept++
    }
  }
  const creatures = new Map(snapshot.creatures?.map(record => [record.id, record]))
  for (const incoming of backup.envelope.data.creatures ?? []) {
    const current = creatures.get(incoming.id)
    if (!current) plan.creatureAdditions.push(incoming)
    else if (!sameStoredValue(current, incoming)) {
      if (current.purchaseId !== incoming.purchaseId || current.speciesId !== incoming.speciesId ||
          current.purchasedAt !== incoming.purchasedAt) plan.rewardConflict = true
      else plan.creatureKept++
    }
  }
  mergeGoals(plan)
  return plan
}

function sameGoalDefinition(current: Goal, incoming: Goal) {
  return sameStoredValue(current, { ...incoming, revision: current.revision, updatedAt: current.updatedAt })
}

export function goalCheckKey(check: GoalCheck) {
  return JSON.stringify([check.goalId, check.date])
}

function extendsCheckHistory(current: GoalCheck, incoming: GoalCheck) {
  const known = current.history ?? [{ completed: current.completed, at: current.updatedAt }]
  const extra = incoming.history
  return !!extra && extra.length > known.length && sameStoredValue(known, extra.slice(0, known.length))
}

function mergeGoals(plan: RestorePlan) {
  const { snapshot } = plan
  const incoming = plan.backup.envelope.data
  const currentGoals = new Map(snapshot.goals?.map(goal => [goal.id, goal]))
  const conflicted = new Set<string>()
  const differentDefinitions = new Set<string>()
  for (const goal of incoming.goals ?? []) {
    const current = currentGoals.get(goal.id)
    if (!current) plan.goalAdditions.push(goal)
    else if (!sameStoredValue(current, goal)) {
      conflicted.add(goal.id)
      if (!sameGoalDefinition(current, goal)) differentDefinitions.add(goal.id)
      const currentLifecycle = current.deletedAt ?? current.restoredAt ?? -1
      if (goal.deletedAt !== undefined && current.revision < Number.MAX_SAFE_INTEGER &&
          goal.createdAt === current.createdAt && goal.opponentName === current.opponentName &&
          (goal.deletedAt > currentLifecycle || (goal.deletedAt === currentLifecycle &&
            (goal.lifecycleRevision ?? -1) > (current.lifecycleRevision ?? -1)))) {
        // Only merge the deletion. Preserve this profile's schedule, history and checks.
        plan.goalDeletions.push({ ...current, deletedAt: goal.deletedAt, lifecycleRevision: goal.lifecycleRevision,
          updatedAt: Math.max(current.updatedAt, goal.deletedAt),
          revision: Math.max(current.revision + 1, goal.revision) })
      } else if (differentDefinitions.has(goal.id)) plan.goalKept++
    }
  }
  const currentChecks = new Map(snapshot.goalChecks?.map(check => [goalCheckKey(check), check]))
  for (const check of incoming.goalChecks ?? []) {
    if (differentDefinitions.has(check.goalId)) continue
    const current = currentChecks.get(goalCheckKey(check))
    if (!current) plan.goalCheckAdditions.push(check)
    else if (extendsCheckHistory(current, check)) plan.goalCheckUpdates.push(check)
    else if (!sameStoredValue(current, check)) plan.goalKept++
  }
  const currentChanges = new Map(snapshot.goalScheduleChanges?.map(change => [change.id, change]))
  for (const change of incoming.goalScheduleChanges ?? []) {
    if (conflicted.has(change.goalId)) continue
    const current = currentChanges.get(change.id)
    if (!current) plan.goalScheduleChangeAdditions.push(change)
    else if (!sameStoredValue(current, change)) plan.goalKept++
  }
}

// A wall-clock checkpoint alone does not invalidate restore choices.
export function sameRestoreSnapshot(a: BackupData, b: BackupData) {
  const meaningful = (data: BackupData) => ({
    problemSets: data.problemSets,
    appSettings: data.appSettings,
    opponentCandidates: data.opponentCandidates,
    rewards: data.rewards,
    creatures: data.creatures,
    goals: data.goals,
    goalChecks: data.goalChecks,
    goalScheduleChanges: data.goalScheduleChanges,
    raceSessions: data.raceSessions?.map(({ revision, clock, ...race }) => ({ ...race, clockEvents: clock.events })),
  })
  return sameStoredValue(meaningful(a), meaningful(b))
}
