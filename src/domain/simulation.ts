import type { PersonalizationModel } from './personalization'
import { virtualQuestions, type ProblemSet } from './problems'
import type { TimeSelection } from './timeRecommendation'
import { PRNG_VERSION, seededRandom } from './random'
import { DIFFICULTIES, SIMULATION_SETTINGS, type AppSettings, type Difficulty, type SimulationSettings } from './settings'

export const SIMULATION_VERSION = 3
export const MANUAL_SIMULATION_VERSION = 4

interface ActionInterval {
  kind: 'solve' | 'stall'
  startSeconds: number
  endSeconds: number
}

interface SimulatedQuestion {
  number: string
  difficulty: Difficulty
  baseSeconds: number
  variation: number
  solvingSeconds: number
  stallSeconds: number
  correctProbability: number
  correct: boolean
  actions: ActionInterval[]
  completedAtSeconds: number
}

export interface SimulationPlan {
  problemSet: ProblemSet
  settings: SimulationSettings
  ability: Record<Difficulty, number>
  expectedSeconds: number
  seed: number
  algorithmVersion: 1 | 2 | typeof SIMULATION_VERSION | typeof MANUAL_SIMULATION_VERSION
  timeSelection?: TimeSelection
  personalization?: { enabled: boolean; model: PersonalizationModel }
  prngVersion: typeof PRNG_VERSION
  condition: SimulationSettings['conditions'][number]
  questions: SimulatedQuestion[]
  totalSeconds: number
  wrongCount: number
}

function inRange(value: number, min: number, max: number) {
  return Number.isFinite(value) && value >= min && value <= max
}

export function validateSimulationSettings(settings: SimulationSettings) {
  const invalid = () => new Error('시뮬레이션 설정의 값과 범위를 확인하세요.')
  if (settings?.version !== SIMULATION_SETTINGS.version) throw invalid()
  for (const level of DIFFICULTIES) {
    const rule = settings.difficulty?.[level]
    if (!rule || !inRange(rule.timeWeight, Number.MIN_VALUE, Number.MAX_VALUE) ||
        !inRange(rule.correctProbability, 0, 1) || !inRange(rule.variation, 0, 1) || rule.variation === 1) {
      throw invalid()
    }
  }
  if (!Array.isArray(settings.conditions) || settings.conditions.length !== SIMULATION_SETTINGS.conditions.length ||
      Array.from(settings.conditions).some((condition, index) => !condition ||
        condition.name !== SIMULATION_SETTINGS.conditions[index].name ||
        !inRange(condition.probability, 0, 1) ||
        !inRange(condition.timeMultiplier, Number.MIN_VALUE, Number.MAX_VALUE) ||
        !inRange(condition.accuracyOffset, -1, 1))) throw invalid()
  const conditionWeight = settings.conditions.reduce((sum, condition) => sum + condition.probability, 0)
  const stall = settings.stall
  if (Math.abs(conditionWeight - 1) > 1e-10 ||
      !inRange(settings.deviationRatio, Number.MIN_VALUE, 1) ||
      !Number.isInteger(settings.maxVariationDraws) || !inRange(settings.maxVariationDraws, 1, 1024) ||
      !stall || !inRange(stall.probability, 0, 1) || !inRange(stall.minFraction, Number.MIN_VALUE, 1) ||
      !inRange(stall.maxFraction, stall.minFraction, 1)) throw invalid()
  return conditionWeight
}

function sampleVariation(next: () => number, bound: number, settings: SimulationSettings) {
  if (bound === 0) return 0
  for (let attempt = 0; attempt < settings.maxVariationDraws; attempt++) {
    const normal = Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next())
    const variation = normal * (bound * settings.deviationRatio)
    if (Math.abs(variation) <= bound) return variation
  }
  throw new Error('시간 변동값을 생성하지 못했습니다. 다시 생성해 주세요.')
}

export function simulationQuestions(problemSet: ProblemSet) {
  return problemSet.sourceType === 'manual' ? virtualQuestions(problemSet) : problemSet.questions
}

export function simulationVersionFor(problemSet: ProblemSet) {
  return problemSet.sourceType === 'manual' ? MANUAL_SIMULATION_VERSION : SIMULATION_VERSION
}

export function baseTimeFor(problemSet: ProblemSet, expected: number, settings: SimulationSettings,
  personalization: SimulationPlan['personalization'], source?: TimeSelection['source']) {
  const factor = (level: Difficulty) => personalization?.enabled ? personalization.model.timeFactors[level] : 1
  const weight = (level: Difficulty) => settings.difficulty[level].timeWeight
  const recommended = source === 'recommended'
  const weightForMode = (level: Difficulty) => recommended ? weight(level) * factor(level) : weight(level)
  const total = problemSet.sourceType === 'manual'
    ? DIFFICULTIES.reduce((sum, level) => sum + problemSet.counts[level] * weightForMode(level), 0)
    : problemSet.questions.reduce((sum, { difficulty }) => sum + weightForMode(difficulty), 0)
  if (!Number.isFinite(total) || total <= 0) throw new Error('시간 가중치의 합을 확인하세요.')
  const unit = expected / total
  // Preserve the arithmetic order of saved v1/v2 and manual plans.
  return (level: Difficulty) => recommended ? unit * (weight(level) * factor(level)) : unit * weight(level) * factor(level)
}

export function simulateOpponent(problemSet: ProblemSet, expected: number, seed: number,
  settings: SimulationSettings = SIMULATION_SETTINGS, personalization?: SimulationPlan['personalization'], timeSelection?: TimeSelection): SimulationPlan {
  const slots = simulationQuestions(problemSet)
  const manual = problemSet.sourceType === 'manual'
  if (!Number.isFinite(expected) || expected <= 0 || !Array.isArray(slots) ||
      slots.length === 0 || slots.some(question => !DIFFICULTIES.includes(question.difficulty))) {
    throw new Error('문항의 난이도와 양수인 전체 예상 시간을 확인하세요.')
  }
  const conditionWeight = validateSimulationSettings(settings)
  const next = seededRandom(seed)
  let remaining = next() * conditionWeight
  const condition = settings.conditions.find(item => (remaining -= item.probability) < 0) ??
    [...settings.conditions].reverse().find(item => item.probability > 0)!
  const baseTime = baseTimeFor(problemSet, expected, settings, personalization, timeSelection?.source)
  const ability = Object.fromEntries(DIFFICULTIES.map(level =>
    [level, personalization?.enabled ? personalization.model.accuracy[level].probability : settings.difficulty[level].correctProbability])) as SimulationPlan['ability']

  let totalSeconds = 0
  let wrongCount = 0
  const questions = slots.map((question): SimulatedQuestion => {
    const rule = settings.difficulty[question.difficulty]
    const baseSeconds = baseTime(question.difficulty)
    const variation = sampleVariation(next, rule.variation, settings)
    const solvingSeconds = baseSeconds * condition.timeMultiplier * (1 + variation)
    const correctProbability = Math.max(0, Math.min(1, ability[question.difficulty] + condition.accuracyOffset))
    const correct = next() < correctProbability
    const stall = settings.stall
    const stalled = next() < stall.probability
    const stallSeconds = stalled ? baseSeconds * (stall.minFraction + next() * (stall.maxFraction - stall.minFraction)) : 0
    const solvedAt = totalSeconds + solvingSeconds
    const completedAtSeconds = solvedAt + stallSeconds
    if (solvedAt <= totalSeconds || !Number.isFinite(completedAtSeconds) || (stalled && completedAtSeconds <= solvedAt)) {
      throw new Error('이 예상 시간으로 문항 시간을 정확히 계산할 수 없습니다.')
    }
    const actions: ActionInterval[] = [{ kind: 'solve', startSeconds: totalSeconds, endSeconds: solvedAt }]
    if (stalled) actions.push({ kind: 'stall', startSeconds: solvedAt, endSeconds: completedAtSeconds })
    totalSeconds = completedAtSeconds
    if (!correct) wrongCount++
    return { number: question.number, difficulty: question.difficulty, baseSeconds, variation, solvingSeconds,
      stallSeconds, correctProbability, correct, actions, completedAtSeconds }
  })
  return { problemSet: structuredClone(problemSet), settings: structuredClone(settings), ability,
    expectedSeconds: expected, seed, algorithmVersion: manual ? MANUAL_SIMULATION_VERSION : timeSelection ? SIMULATION_VERSION : 2,
    prngVersion: PRNG_VERSION,
    ...(manual || timeSelection ? { timeSelection: structuredClone(timeSelection ?? { source: 'manual' as const }) } : {}),
    condition: { ...condition }, questions, totalSeconds, wrongCount,
    ...(personalization ? { personalization: structuredClone(personalization) } : {}) }
}

export function simulationSettingsFor(snapshot: AppSettings, version: SimulationPlan['algorithmVersion']) {
  return { ...SIMULATION_SETTINGS,
    difficulty: version === 1 ? snapshot.initialSettings.difficulty : SIMULATION_SETTINGS.difficulty,
    conditions: snapshot.initialSettings.conditions }
}
