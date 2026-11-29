import type { ProblemSet } from '../domain/problems'
import { DIFFICULTIES, INITIAL_SETTINGS, INPUT_VERSION, PROBLEM_RECORD_VERSION, SETTINGS_ID,
  SETTINGS_RECORD_VERSION, type AppSettings } from '../domain/settings'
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
    !onlyKeys(value, ['id', 'recordVersion', 'title', 'subject', 'questions',
      'defaultExpectedSeconds', 'createdAt', 'updatedAt']) ||
    value.recordVersion !== PROBLEM_RECORD_VERSION ||
    typeof value.defaultExpectedSeconds !== 'number' ||
    !Number.isSafeInteger(value.defaultExpectedSeconds) || value.defaultExpectedSeconds <= 0 ||
    !isUtc(value.createdAt) || !isUtc(value.updatedAt) || Date.parse(value.updatedAt) < Date.parse(value.createdAt)) return false
  const { data, warnings } = normalizeInput({ schemaVersion: INPUT_VERSION, title: value.title,
    subject: value.subject, questions: value.questions })
  return Boolean(data && warnings.length === 0 && data.title === value.title && data.subject === value.subject &&
    Array.isArray(value.questions) && value.questions.every((question, index) =>
      isObject(question) && question.number === data.questions[index].number && Array.isArray(question.concepts) &&
      (!Object.hasOwn(question, 'estimatedSeconds') || typeof question.estimatedSeconds === 'number')))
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
