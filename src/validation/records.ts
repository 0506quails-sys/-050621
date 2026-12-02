import { MANUAL_PROBLEM_RECORD_VERSION, validProblemCounts, type ProblemSet } from '../domain/problems'
import { DIFFICULTIES, INITIAL_SETTINGS, INPUT_VERSION, PROBLEM_RECORD_VERSION, SETTINGS_ID,
  SETTINGS_RECORD_VERSION, TIME_RECOMMENDATION_POLICY as recommendationPolicy, type AppSettings } from '../domain/settings'
import { roundRecommendedSeconds, type TimeRecommendation } from '../domain/timeRecommendation'
import { isObject, normalizeInput } from './input'

export function isUtc(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
}

function finite(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

function onlyKeys(value: Record<string, unknown>, keys: readonly string[]) {
  return Object.keys(value).every(key => keys.includes(key))
}

export function validProblem(value: unknown): value is ProblemSet {
  if (!isObject(value) || typeof value.id !== 'string' || !value.id.trim() ||
    typeof value.defaultExpectedSeconds !== 'number' ||
    !Number.isSafeInteger(value.defaultExpectedSeconds) || value.defaultExpectedSeconds <= 0 ||
    !isUtc(value.createdAt) || !isUtc(value.updatedAt) || Date.parse(value.updatedAt) < Date.parse(value.createdAt)) return false
  const common = ['id', 'recordVersion', 'title', 'subject', 'sourceType', 'defaultExpectedSeconds', 'createdAt', 'updatedAt']
  if (value.sourceType === 'manual') {
    const { counts, timeSource, revision } = value
    return value.recordVersion === MANUAL_PROBLEM_RECORD_VERSION &&
      onlyKeys(value, [...common, 'counts', 'revision', 'archived', 'timeSource']) &&
      [value.title, value.subject].every(text => typeof text === 'string' && text.length > 0 && text === text.trim()) &&
      typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 1 && typeof value.archived === 'boolean' &&
      validProblemCounts(counts) &&
      isObject(timeSource) && (timeSource.mode === 'manual' && onlyKeys(timeSource, ['mode']) ||
        timeSource.mode === 'recommended' && onlyKeys(timeSource, ['mode', 'recommendation']) &&
          validTimeRecommendation(timeSource.recommendation) && timeSource.recommendation.seconds === value.defaultExpectedSeconds)
  }
  if (value.sourceType !== undefined && value.sourceType !== 'analyzed' || value.recordVersion !== PROBLEM_RECORD_VERSION ||
      !onlyKeys(value, [...common, 'questions'])) return false
  const { data, warnings } = normalizeInput({ schemaVersion: INPUT_VERSION, title: value.title,
    subject: value.subject, questions: value.questions })
  return Boolean(data && warnings.length === 0 && data.title === value.title && data.subject === value.subject &&
    Array.isArray(value.questions) && value.questions.every((question, index) =>
      isObject(question) && question.number === data.questions[index].number && Array.isArray(question.concepts) &&
      (!Object.hasOwn(question, 'estimatedSeconds') || typeof question.estimatedSeconds === 'number')))
}

export function validTimeRecommendation(value: unknown): value is TimeRecommendation {
  return isObject(value) && onlyKeys(value, ['version', 'sampleCount', 'rawSeconds', 'seconds', 'missingDifficulties']) &&
    value.version === recommendationPolicy.version &&
    typeof value.sampleCount === 'number' && Number.isSafeInteger(value.sampleCount) &&
    value.sampleCount >= recommendationPolicy.minimumSamples && value.sampleCount <= recommendationPolicy.maximumSamples &&
    typeof value.rawSeconds === 'number' && Number.isFinite(value.rawSeconds) && value.rawSeconds >= 0 &&
    Number.isSafeInteger(value.seconds) && value.seconds === roundRecommendedSeconds(value.rawSeconds) &&
    Array.isArray(value.missingDifficulties) && value.missingDifficulties.every(level => DIFFICULTIES.includes(level)) &&
    new Set(value.missingDifficulties).size === value.missingDifficulties.length
}

export function validSettings(value: unknown): value is AppSettings {
  if (!isObject(value) || value.id !== SETTINGS_ID || value.recordVersion !== SETTINGS_RECORD_VERSION ||
    !onlyKeys(value, ['id', 'recordVersion', 'initialSettings', 'updatedAt', 'personalizationEnabled']) || !isUtc(value.updatedAt) ||
    (value.personalizationEnabled !== undefined && typeof value.personalizationEnabled !== 'boolean')) return false
  const settings = value.initialSettings
  if (!isObject(settings) || settings.version !== INITIAL_SETTINGS.version ||
    !onlyKeys(settings, ['version', 'difficulty', 'conditions', 'personalizationPriorSize']) ||
    !finite(settings.personalizationPriorSize, Number.MIN_VALUE, Number.MAX_VALUE)) return false
  const { difficulty, conditions } = settings
  return isObject(difficulty) && onlyKeys(difficulty, DIFFICULTIES) && DIFFICULTIES.every(level => {
    const rule = difficulty[level]
    return isObject(rule) && onlyKeys(rule, ['timeWeight', 'correctProbability', 'variation']) &&
      finite(rule.timeWeight, Number.MIN_VALUE, Number.MAX_VALUE) &&
      finite(rule.correctProbability, 0, 1) && finite(rule.variation, 0, 1)
  }) && Array.isArray(conditions) && conditions.length === INITIAL_SETTINGS.conditions.length &&
    Array.from(conditions).every((rule, index) => isObject(rule) &&
      onlyKeys(rule, ['name', 'probability', 'timeMultiplier', 'accuracyOffset']) &&
      rule.name === INITIAL_SETTINGS.conditions[index].name && finite(rule.probability, 0, 1) &&
      finite(rule.timeMultiplier, Number.MIN_VALUE, Number.MAX_VALUE) && finite(rule.accuracyOffset, -1, 1)) &&
    Math.abs(conditions.reduce((sum, rule) => sum + rule.probability, 0) - 1) < 1e-10
}
