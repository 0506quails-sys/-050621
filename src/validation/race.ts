import { sameStoredValue } from '../domain/backup'
import { isActive, MAX_CLOCK_EVENTS, MAX_DRAFT_LENGTH, parseWrong, RACE_VERSION, SCORE_VERSION, scoreRace,
  type RaceSession, type RaceStatus } from '../domain/race'
import { PRNG_VERSION } from '../domain/random'
import { SIMULATION_VERSION, validateSimulationSettings, type SimulationPlan } from '../domain/simulation'
import { DIFFICULTIES, SIMULATION_SETTINGS, type AppSettings } from '../domain/settings'
import { isObject } from './input'
import { validProblem, validSettings } from './records'

const statuses: RaceStatus[] = ['prepared', 'running', 'grading', 'waiting', 'completed', 'cancelled']

function time(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 8.64e15
}

function keys(value: Record<string, unknown>, allowed: readonly string[]) {
  return Object.keys(value).every(key => allowed.includes(key))
}

function validPlan(value: unknown, snapshot: AppSettings): value is SimulationPlan {
  if (!isObject(value) || !keys(value, ['problemSet', 'settings', 'ability', 'expectedSeconds', 'seed',
    'algorithmVersion', 'prngVersion', 'condition', 'questions', 'totalSeconds', 'wrongCount']) ||
    value.algorithmVersion !== SIMULATION_VERSION || value.prngVersion !== PRNG_VERSION ||
    typeof value.seed !== 'number' || !Number.isInteger(value.seed) || value.seed < 0 || value.seed > 0xffff_ffff ||
    !validProblem(value.problemSet) || typeof value.expectedSeconds !== 'number' ||
    !Number.isSafeInteger(value.expectedSeconds) || value.expectedSeconds <= 0 ||
    !isObject(value.settings) || !isObject(value.ability) || !Array.isArray(value.questions)) return false
  const plan = value as unknown as SimulationPlan
  try { validateSimulationSettings(plan.settings) } catch { return false }
  if (!sameStoredValue(plan.settings, { ...SIMULATION_SETTINGS, difficulty: snapshot.initialSettings.difficulty,
    conditions: snapshot.initialSettings.conditions }) ||
    !plan.settings.conditions.some(condition => condition.probability > 0 && sameStoredValue(condition, plan.condition)) ||
    !keys(value.ability, DIFFICULTIES) ||
    DIFFICULTIES.some(level => plan.ability[level] !== plan.settings.difficulty[level].correctProbability) ||
    plan.questions.length !== plan.problemSet.questions.length) return false
  const weight = plan.problemSet.questions.reduce((sum, q) => sum + plan.settings.difficulty[q.difficulty].timeWeight, 0)
  let cursor = 0
  let wrong = 0
  for (const [index, q] of plan.questions.entries()) {
    const original = plan.problemSet.questions[index]
    const rule = plan.settings.difficulty[original.difficulty]
    const base = (plan.expectedSeconds / weight) * rule.timeWeight
    if (!isObject(q) || !keys(q, ['number', 'difficulty', 'baseSeconds', 'variation', 'solvingSeconds', 'stallSeconds',
      'correctProbability', 'correct', 'actions', 'completedAtSeconds']) ||
      q.number !== original.number || q.difficulty !== original.difficulty || q.baseSeconds !== base ||
      !Number.isFinite(q.variation) || Math.abs(q.variation) > rule.variation ||
      q.solvingSeconds !== base * plan.condition.timeMultiplier * (1 + q.variation) ||
      !Number.isFinite(q.solvingSeconds) || q.solvingSeconds <= 0 ||
      !Number.isFinite(q.stallSeconds) || q.stallSeconds < 0 ||
      typeof q.correct !== 'boolean' || !Array.isArray(q.actions)) return false
    if (q.stallSeconds && (q.stallSeconds < base * plan.settings.stall.minFraction ||
      q.stallSeconds > base * plan.settings.stall.maxFraction)) return false
    const probability = Math.max(0, Math.min(1, rule.correctProbability + plan.condition.accuracyOffset))
    if (probability !== q.correctProbability || (probability === 0 && q.correct) || (probability === 1 && !q.correct)) return false
    const solved = cursor + q.solvingSeconds
    const completed = solved + q.stallSeconds
    const actions = [{ kind: 'solve', startSeconds: cursor, endSeconds: solved }]
    if (q.stallSeconds) actions.push({ kind: 'stall', startSeconds: solved, endSeconds: completed })
    if (!(solved > cursor) || !Number.isFinite(completed) || (q.stallSeconds > 0 && completed <= solved) ||
      completed !== q.completedAtSeconds || !sameStoredValue(q.actions, actions)) return false
    cursor = completed
    wrong += Number(!q.correct)
  }
  return plan.totalSeconds === cursor && plan.wrongCount === wrong
}

export function validRace(value: unknown): value is RaceSession {
  if (!isObject(value) || !keys(value, ['id', 'recordVersion', 'revision', 'status', 'activeKey', 'plan', 'settingsSnapshot',
    'preparedAt', 'startedAt', 'userCompletedAt', 'userElapsedSeconds', 'draft', 'wrong', 'finishedAt',
    'scoreVersion', 'result', 'clock']) ||
    value.recordVersion !== RACE_VERSION || value.scoreVersion !== SCORE_VERSION ||
    typeof value.id !== 'string' || !value.id.trim() || !statuses.includes(value.status as RaceStatus) ||
    typeof value.revision !== 'number' || !Number.isSafeInteger(value.revision) || value.revision < 0 ||
    !validSettings(value.settingsSnapshot) || !validPlan(value.plan, value.settingsSnapshot) ||
    typeof value.draft !== 'string' || value.draft.length > MAX_DRAFT_LENGTH ||
    !time(value.preparedAt) || !isObject(value.clock) || !keys(value.clock, ['observedAt', 'events']) ||
    !time(value.clock.observedAt) || !Array.isArray(value.clock.events) || value.clock.events.length > MAX_CLOCK_EVENTS ||
    [...value.clock.events].some(event => !isObject(event) || !keys(event, ['at', 'kind']) || !time(event.at) ||
      (event.kind !== 'backward' && event.kind !== 'mismatch'))) return false
  const race = value as unknown as RaceSession
  const active = isActive(race.status)
  const timed = ['running', 'grading', 'waiting', 'completed'].includes(race.status)
  const userDone = ['grading', 'waiting', 'completed'].includes(race.status)
  const graded = ['waiting', 'completed'].includes(race.status)
  if (race.activeKey !== (active ? 1 : undefined) || (timed && !time(race.startedAt)) ||
    (race.status === 'prepared' && race.startedAt !== undefined) ||
    (userDone && !time(race.userCompletedAt)) ||
    (['prepared', 'running'].includes(race.status) && race.userCompletedAt !== undefined) ||
    (active ? race.finishedAt !== undefined : !time(race.finishedAt)) ||
    [race.preparedAt, race.startedAt, race.userCompletedAt, race.finishedAt].some(date =>
      date !== undefined && (!time(date) || date > race.clock.observedAt))) return false
  if (race.userCompletedAt !== undefined) {
    if (race.startedAt === undefined || race.userCompletedAt < race.startedAt ||
      race.userElapsedSeconds !== (race.userCompletedAt - race.startedAt) / 1000) return false
  } else if (race.userElapsedSeconds !== undefined || race.draft || race.wrong !== undefined) return false
  if (graded && race.wrong === undefined) return false
  if (race.wrong !== undefined) {
    if (!graded && race.status !== 'cancelled') return false
    try {
      if (!sameStoredValue(parseWrong(race.draft, race.plan), race.wrong)) return false
    } catch { return false }
  }
  if (race.status === 'completed') {
    return (race.finishedAt! - race.startedAt!) / 1000 >= race.plan.totalSeconds &&
      sameStoredValue(race.result, scoreRace(race.userElapsedSeconds!, race.wrong!.length, race.plan))
  }
  return race.result === undefined
}
