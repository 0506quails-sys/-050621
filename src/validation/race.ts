import type { OpponentCandidate } from '../domain/candidates'
import { personalizedAccuracy, type PersonalizationModel } from '../domain/personalization'
import { sameStoredValue } from '../domain/backup'
import { isActive, MANUAL_RACE_VERSION, MAX_CLOCK_EVENTS, MAX_DRAFT_LENGTH, MAX_ROUND_MEMO_LENGTH, parseWrong, RACE_VERSION,
  RACE_TIMING_VERSION, SCORE_VERSION, scoreRace, totalWrong, validManualWrongCounts,
  type RaceSession, type RaceStatus } from '../domain/race'
import { PRNG_VERSION } from '../domain/random'
import { baseTimeFor, MANUAL_SIMULATION_VERSION, SIMULATION_VERSION, simulationQuestions, simulationSettingsFor,
  validateSimulationSettings, type SimulationPlan } from '../domain/simulation'
import { DIFFICULTIES, PERSONALIZATION_POLICY, type AppSettings } from '../domain/settings'
import { isObject } from './input'
import { validProblem, validSettings, validTimeRecommendation } from './records'

const statuses: RaceStatus[] = ['prepared', 'running', 'paused', 'grading', 'waiting', 'completed', 'cancelled']

function time(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 8.64e15
}

function keys(value: Record<string, unknown>, allowed: readonly string[]) {
  return Object.keys(value).every(key => allowed.includes(key))
}

function validTiming(race: RaceSession) {
  const timing: unknown = race.timing
  if (timing === undefined) return race.status !== 'paused'
  if (race.startedAt === undefined || race.status === 'prepared' || race.status === 'waiting' ||
      !isObject(timing) || !keys(timing, ['version', 'activeMilliseconds', 'runStartedAt', 'pausedAt']) ||
      timing.version !== RACE_TIMING_VERSION || !time(timing.activeMilliseconds)) return false
  const running = race.status === 'running'
  const paused = race.status === 'paused'
  if (running ? !time(timing.runStartedAt) : timing.runStartedAt !== undefined) return false
  if (paused ? !time(timing.pausedAt) : timing.pausedAt !== undefined) return false
  // A cancellation during a backwards clock jump can precede the last observed wall time.
  const boundary = timing.runStartedAt ?? timing.pausedAt ?? race.userCompletedAt ?? race.clock.observedAt
  return time(boundary) && boundary <= race.clock.observedAt &&
    timing.activeMilliseconds <= boundary - race.startedAt
}

function validModel(value: unknown, subject: string): value is PersonalizationModel {
  if (!isObject(value) || !keys(value, ['version', 'subject', 'sampleCount', 'evidence', 'accuracy', 'timeFactors',
    'method', 'fallback']) || value.version !== PERSONALIZATION_POLICY.version || value.subject !== subject ||
    !Array.isArray(value.evidence) || value.evidence.some(id => typeof id !== 'string' || !id.trim()) ||
    new Set(value.evidence).size !== value.evidence.length || value.sampleCount !== value.evidence.length ||
    !isObject(value.accuracy) || !keys(value.accuracy, DIFFICULTIES) ||
    !isObject(value.timeFactors) || !keys(value.timeFactors, DIFFICULTIES)) return false
  const model = value as unknown as PersonalizationModel
  if (!DIFFICULTIES.every(level => {
    const item = model.accuracy[level]
    const factor = model.timeFactors[level]
    return isObject(item) && keys(item, ['correct', 'questions', 'probability']) &&
      Number.isSafeInteger(item.correct) && Number.isSafeInteger(item.questions) &&
      item.correct >= 0 && item.questions >= item.correct &&
      item.probability === personalizedAccuracy(level, item.correct, item.questions) &&
      Number.isFinite(factor) && factor >= PERSONALIZATION_POLICY.minTimeFactor && factor <= PERSONALIZATION_POLICY.maxTimeFactor
  })) return false
  const { 하, 중, 상 } = model.timeFactors
  if (model.sampleCount === 0) return model.method === 'initial' && model.fallback === undefined &&
    DIFFICULTIES.every(level => model.accuracy[level].questions === 0 && model.timeFactors[level] === 1)
  if (model.method === 'common') return 하 === 중 && 중 === 상 &&
    (model.sampleCount < PERSONALIZATION_POLICY.minimumSeparatedSamples ? model.fallback === 'samples' :
      model.fallback === 'rank' || model.fallback === 'numerical')
  return model.method === 'separated' && model.sampleCount >= PERSONALIZATION_POLICY.minimumSeparatedSamples &&
    model.fallback === undefined && 하 <= 2 * 중 && 2 * 중 <= 4 * 상
}

function validTimeSelection(value: unknown, expected: number) {
  if (!isObject(value) || !keys(value, ['source', 'recommendation']) ||
    (value.source !== 'manual' && value.source !== 'recommended')) return false
  const recommendation = value.recommendation
  if (recommendation === undefined) return value.source === 'manual'
  return validTimeRecommendation(recommendation) && (value.source === 'manual' || recommendation.seconds === expected)
}

function validPlan(value: unknown, snapshot: AppSettings): value is SimulationPlan {
  if (!isObject(value) || !keys(value, ['problemSet', 'settings', 'ability', 'expectedSeconds', 'seed',
    'algorithmVersion', 'prngVersion', 'condition', 'questions', 'totalSeconds', 'wrongCount', 'personalization', 'timeSelection']) ||
    (value.algorithmVersion !== 1 && value.algorithmVersion !== 2 && value.algorithmVersion !== SIMULATION_VERSION && value.algorithmVersion !== MANUAL_SIMULATION_VERSION) || value.prngVersion !== PRNG_VERSION ||
    typeof value.seed !== 'number' || !Number.isInteger(value.seed) || value.seed < 0 || value.seed > 0xffff_ffff ||
    !validProblem(value.problemSet) || typeof value.expectedSeconds !== 'number' ||
    !Number.isSafeInteger(value.expectedSeconds) || value.expectedSeconds <= 0 ||
    !isObject(value.settings) || !isObject(value.ability) || !Array.isArray(value.questions)) return false
  const plan = value as unknown as SimulationPlan
  try { validateSimulationSettings(plan.settings) } catch { return false }
  if ((plan.algorithmVersion === MANUAL_SIMULATION_VERSION) !== (plan.problemSet.sourceType === 'manual')) return false
  if (plan.algorithmVersion >= SIMULATION_VERSION ? !validTimeSelection(plan.timeSelection, plan.expectedSeconds) :
    plan.timeSelection !== undefined) return false
  const slots = simulationQuestions(plan.problemSet)
  const profile = plan.personalization
  if (plan.algorithmVersion === 1 ? profile !== undefined :
    !isObject(profile) || !keys(profile, ['enabled', 'model']) || profile.enabled !== (snapshot.personalizationEnabled ?? true) ||
    !validModel(profile.model, plan.problemSet.subject)) return false
  if (!sameStoredValue(plan.settings, simulationSettingsFor(snapshot, plan.algorithmVersion)) ||
    !plan.settings.conditions.some(condition => condition.probability > 0 && sameStoredValue(condition, plan.condition)) ||
    !keys(value.ability, DIFFICULTIES) ||
    DIFFICULTIES.some(level => plan.ability[level] !== (profile?.enabled ?
      profile.model.accuracy[level].probability : plan.settings.difficulty[level].correctProbability)) ||
    plan.questions.length !== slots.length) return false
  let baseTime: ReturnType<typeof baseTimeFor>
  try { baseTime = baseTimeFor(plan.problemSet, plan.expectedSeconds, plan.settings, profile, plan.timeSelection?.source) }
  catch { return false }
  let cursor = 0
  let wrong = 0
  for (const [index, q] of plan.questions.entries()) {
    const original = slots[index]
    const rule = plan.settings.difficulty[original.difficulty]
    const base = baseTime(original.difficulty)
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
    const probability = Math.max(0, Math.min(1, plan.ability[original.difficulty] + plan.condition.accuracyOffset))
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
    'scoreVersion', 'result', 'clock', 'candidateId', 'opponentPlanExposed', 'testRecord', 'opponentFastForwarded',
    'gradingMode', 'manualDraft', 'manualWrong', 'roundMemo', 'timing']) ||
    (value.recordVersion !== 1 && value.recordVersion !== RACE_VERSION && value.recordVersion !== MANUAL_RACE_VERSION) || value.scoreVersion !== SCORE_VERSION ||
    typeof value.id !== 'string' || !value.id.trim() || !statuses.includes(value.status as RaceStatus) ||
    typeof value.revision !== 'number' || !Number.isSafeInteger(value.revision) || value.revision < 0 ||
    !validSettings(value.settingsSnapshot) || !validPlan(value.plan, value.settingsSnapshot) ||
    typeof value.draft !== 'string' || value.draft.length > MAX_DRAFT_LENGTH ||
    !time(value.preparedAt) || !isObject(value.clock) || !keys(value.clock, ['observedAt', 'events']) ||
    !time(value.clock.observedAt) || !Array.isArray(value.clock.events) || value.clock.events.length > MAX_CLOCK_EVENTS ||
    [...value.clock.events].some(event => !isObject(event) || !keys(event, ['at', 'kind']) || !time(event.at) ||
      (event.kind !== 'backward' && event.kind !== 'mismatch'))) return false
  const race = value as unknown as RaceSession
  const set = race.plan.problemSet
  if ((race.recordVersion === MANUAL_RACE_VERSION) !== (set.sourceType === 'manual')) return false
  if ((race.testRecord !== undefined && race.testRecord !== true) ||
    (race.recordVersion === 1 ? race.candidateId !== undefined || race.opponentPlanExposed !== undefined || race.plan.algorithmVersion !== 1 :
      typeof race.candidateId !== 'string' || !race.candidateId.trim() ||
      typeof race.opponentPlanExposed !== 'boolean' || race.plan.algorithmVersion === 1)) return false
  const active = isActive(race.status)
  const timed = ['running', 'paused', 'grading', 'waiting', 'completed'].includes(race.status)
  const userDone = ['grading', 'waiting', 'completed'].includes(race.status)
  const graded = ['waiting', 'completed'].includes(race.status)
  if (race.activeKey !== (active ? 1 : undefined) || (timed && !time(race.startedAt)) ||
    (race.status === 'prepared' && race.startedAt !== undefined) ||
    (userDone && !time(race.userCompletedAt)) ||
    (['prepared', 'running', 'paused'].includes(race.status) && race.userCompletedAt !== undefined) ||
    (active ? race.finishedAt !== undefined : !time(race.finishedAt)) ||
    [race.preparedAt, race.startedAt, race.userCompletedAt, race.finishedAt].some(date =>
      date !== undefined && (!time(date) || date > race.clock.observedAt)) || !validTiming(race)) return false
  if (race.userCompletedAt !== undefined) {
    if (race.startedAt === undefined || race.userCompletedAt < race.startedAt ||
      race.userElapsedSeconds !== (race.timing?.activeMilliseconds ?? race.userCompletedAt - race.startedAt) / 1000) return false
  } else if (race.userElapsedSeconds !== undefined || race.draft || race.wrong !== undefined ||
    race.manualDraft !== undefined || race.manualWrong !== undefined) return false
  if (race.opponentFastForwarded !== undefined && (race.userElapsedSeconds === undefined ||
    race.opponentFastForwarded !== (race.userElapsedSeconds < race.plan.totalSeconds))) return false
  let wrongCount: number | undefined
  if (set.sourceType === 'manual') {
    if (race.gradingMode !== 'difficulty-counts' || race.status === 'waiting' || race.wrong !== undefined || race.draft !== '' ||
      (race.roundMemo !== undefined && (typeof race.roundMemo !== 'string' || !race.roundMemo ||
        race.roundMemo.trim() !== race.roundMemo || race.roundMemo.length > MAX_ROUND_MEMO_LENGTH)) ||
      (race.manualDraft !== undefined && !validManualWrongCounts(race.manualDraft, set.counts, false))) return false
    if (race.manualWrong !== undefined) {
      if (race.status !== 'completed' || !validManualWrongCounts(race.manualWrong, set.counts, true) ||
        !sameStoredValue(race.manualWrong, race.manualDraft)) return false
      wrongCount = totalWrong(race.manualWrong)
    }
  } else {
    if (race.gradingMode !== undefined || race.manualDraft !== undefined || race.manualWrong !== undefined || race.roundMemo !== undefined) return false
    if (race.wrong !== undefined) {
      if (!graded && race.status !== 'cancelled') return false
      try {
        if (!sameStoredValue(parseWrong(race.draft, race.plan), race.wrong)) return false
      } catch { return false }
      wrongCount = race.wrong.length
    }
  }
  if (graded && wrongCount === undefined) return false
  if (race.status === 'completed') {
    return (race.opponentFastForwarded !== undefined ||
      (race.finishedAt! - race.startedAt!) / 1000 >= race.plan.totalSeconds) &&
      sameStoredValue(race.result, scoreRace(race.userElapsedSeconds!, wrongCount!, race.plan))
  }
  return race.result === undefined
}

export function validCandidate(value: unknown): value is OpponentCandidate {
  return isObject(value) && keys(value, ['id', 'recordVersion', 'createdAt', 'plan', 'settingsSnapshot']) &&
    value.recordVersion === 1 && typeof value.id === 'string' && Boolean(value.id.trim()) && time(value.createdAt) &&
    validSettings(value.settingsSnapshot) && validPlan(value.plan, value.settingsSnapshot) &&
    value.plan.algorithmVersion !== 1
}
