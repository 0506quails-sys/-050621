import { GOAL_MAX_DAYS, GOAL_RULE_VERSION, GOAL_TIME_ZONE, goalDate, isGoalDate, scheduleDates,
  type Goal, type GoalCheck, type GoalData, type GoalScheduleChange } from '../domain/goals'
import { isObject } from './input'

const goalKeys = ['id', 'title', 'startDate', 'endDate', 'timeZone', 'scheduledDates', 'opponentName',
  'weekdays', 'addedDates', 'excludedDates', 'status', 'ruleVersion', 'createdAt', 'updatedAt', 'revision', 'archivedOn',
  'deletedAt', 'restoredAt', 'lifecycleRevision']
const checkKeys = ['goalId', 'date', 'completed', 'updatedAt', 'completedAt', 'completionKind', 'history']
const checkEventKeys = ['completed', 'at']
const changeKeys = ['id', 'goalId', 'effectiveDate', 'previousDates', 'nextDates', 'updatedAt', 'previousTitle', 'nextTitle']

function onlyKeys(value: Record<string, unknown>, keys: string[]) {
  return Object.keys(value).every(key => keys.includes(key))
}

function safeTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 8.64e15
}

function text(value: unknown, maximum = Infinity): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value === value.trim() && value.length <= maximum
}

function orderedDates(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.length <= GOAL_MAX_DAYS &&
    Array.from(value).every((date, index) => isGoalDate(date) && (index === 0 || value[index - 1] < date))
}

function validGoal(value: unknown): value is Goal {
  if (!isObject(value) || !onlyKeys(value, goalKeys) ||
    !text(value.id) || !text(value.title, 120) || !text(value.opponentName) ||
    !isGoalDate(value.startDate) || !isGoalDate(value.endDate) || value.startDate > value.endDate ||
    value.timeZone !== GOAL_TIME_ZONE || value.ruleVersion !== GOAL_RULE_VERSION ||
    !orderedDates(value.scheduledDates) || !Array.isArray(value.weekdays) ||
    !Array.isArray(value.addedDates) || !Array.isArray(value.excludedDates) ||
    !safeTime(value.createdAt) || !safeTime(value.updatedAt) ||
    typeof value.revision !== 'number' || !Number.isSafeInteger(value.revision) || value.revision < 0) return false
  if ((value.deletedAt !== undefined && (!safeTime(value.deletedAt) || value.deletedAt > value.updatedAt)) ||
      (value.restoredAt !== undefined && (!safeTime(value.restoredAt) || value.restoredAt > value.updatedAt ||
        (typeof value.deletedAt === 'number' && value.restoredAt > value.deletedAt)))) return false
  const lifecycle = value.deletedAt !== undefined || value.restoredAt !== undefined
  if (lifecycle ? typeof value.lifecycleRevision !== 'number' || !Number.isSafeInteger(value.lifecycleRevision) ||
    value.lifecycleRevision < 1 || value.lifecycleRevision > value.revision : value.lifecycleRevision !== undefined) return false
  if (value.scheduledDates[0] < value.startDate || value.scheduledDates.at(-1)! > value.endDate) return false
  if ((Date.parse(value.endDate) - Date.parse(value.startDate)) / 86_400_000 >= GOAL_MAX_DAYS) return false
  try {
    scheduleDates({ startDate: value.startDate, endDate: value.endDate, weekdays: value.weekdays,
      addedDates: value.addedDates, excludedDates: value.excludedDates })
  } catch { return false }
  return value.status === 'active' ? value.archivedOn === undefined :
    value.status === 'archived' && isGoalDate(value.archivedOn) && value.archivedOn <= goalDate(value.updatedAt)
}

function validCheck(value: unknown): value is GoalCheck {
  if (!isObject(value) || !onlyKeys(value, checkKeys) || !text(value.goalId) || !isGoalDate(value.date) ||
      typeof value.completed !== 'boolean' || !safeTime(value.updatedAt)) return false
  const { date, completed, updatedAt, completedAt, completionKind, history } = value
  if (history === undefined) {
    return completedAt === undefined && completionKind === undefined && date === goalDate(updatedAt)
  }
  if (!Array.isArray(history) || history.length === 0) return false
  let previousAt = -1
  let previousCompleted: boolean | undefined
  for (const event of history) {
    if (!isObject(event) || !onlyKeys(event, checkEventKeys) || !safeTime(event.at) || event.at < previousAt ||
        typeof event.completed !== 'boolean' || event.completed === previousCompleted || goalDate(event.at) < date) return false
    previousAt = event.at
    previousCompleted = event.completed
  }
  if (updatedAt !== previousAt || completed !== previousCompleted) return false
  if (!completed) return completedAt === undefined && completionKind === undefined
  return completedAt === previousAt && completionKind === (goalDate(previousAt) === date ? 'on-time' : 'late')
}

function validChange(value: unknown): value is GoalScheduleChange {
  if (!isObject(value) || !onlyKeys(value, changeKeys) || !text(value.id) || !text(value.goalId) ||
    !isGoalDate(value.effectiveDate) || !safeTime(value.updatedAt) || value.effectiveDate !== goalDate(value.updatedAt) ||
    !orderedDates(value.previousDates) || !orderedDates(value.nextDates)) return false
  if ((value.previousTitle !== undefined || value.nextTitle !== undefined) &&
      (!text(value.previousTitle, 120) || !text(value.nextTitle, 120) || value.previousTitle === value.nextTitle)) return false
  const date = value.effectiveDate
  const past = value.previousDates.filter(item => item <= date)
  const nextPast = value.nextDates.filter(item => item <= date)
  return past.length === nextPast.length && past.every((item, index) => item === nextPast[index])
}

export function validGoalData(value: unknown): value is GoalData {
  if (!isObject(value) || !Array.isArray(value.goals) || !Array.isArray(value.goalChecks) ||
    !Array.isArray(value.goalScheduleChanges)) return false
  const goals = new Map<string, { record: Goal; scheduled: Set<string> }>()
  for (const goal of value.goals) {
    if (!validGoal(goal) || goals.has(goal.id)) return false
    goals.set(goal.id, { record: goal, scheduled: new Set(goal.scheduledDates) })
  }
  const checks = new Set<string>()
  for (const check of value.goalChecks) {
    if (!validCheck(check)) return false
    const goal = goals.get(check.goalId)
    const key = JSON.stringify([check.goalId, check.date])
    if (!goal?.scheduled.has(check.date) || (goal.record.status === 'archived' && goal.record.archivedOn &&
      goalDate(check.updatedAt) > goal.record.archivedOn) || checks.has(key)) return false
    checks.add(key)
  }
  const changes = new Set<string>()
  for (const change of value.goalScheduleChanges) {
    if (!validChange(change)) return false
    const goal = goals.get(change.goalId)
    if (!goal || (goal.record.status === 'archived' && goal.record.archivedOn && change.effectiveDate > goal.record.archivedOn &&
      (!change.nextTitle || !sameDates(change.previousDates, change.nextDates))) || changes.has(change.id)) return false
    changes.add(change.id)
  }
  return true
}

function sameDates(first: readonly string[], second: readonly string[]) {
  return first.length === second.length && first.every((date, index) => date === second[index])
}
