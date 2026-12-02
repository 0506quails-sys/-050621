import { DIFFICULTIES, INITIAL_SETTINGS, type Difficulty } from './settings'
import type { TimeRecommendation } from './timeRecommendation'

export const MAX_QUESTIONS = 500
export const MANUAL_PROBLEM_RECORD_VERSION = 2
export type DifficultyCounts = Record<Difficulty, number>

export interface Question {
  number: string
  difficulty: Difficulty
  concepts: string[]
  estimatedSeconds?: number
}

export interface ProblemInput {
  sourceType?: 'analyzed'
  title: string
  subject: string
  questions: Question[]
}

export interface ManualProblemInput {
  title: string
  subject: string
  counts: DifficultyCounts
}

export type ProblemTimeSource = { mode: 'manual' } | { mode: 'recommended'; recommendation: TimeRecommendation }
export type ProblemStructure = ProblemInput | (ManualProblemInput & { sourceType: 'manual' })

interface SavedProblem {
  id: string
  recordVersion: number
  defaultExpectedSeconds: number
  createdAt: string
  updatedAt: string
}

export interface AnalyzedProblemSet extends SavedProblem, ProblemInput {}

export interface ManualProblemSet extends SavedProblem, ManualProblemInput {
  recordVersion: typeof MANUAL_PROBLEM_RECORD_VERSION
  sourceType: 'manual'
  revision: number
  archived: boolean
  timeSource: ProblemTimeSource
}

export type ProblemSet = AnalyzedProblemSet | ManualProblemSet

export function countDifficulties(questions: readonly Question[]): DifficultyCounts {
  const counts = { 하: 0, 중: 0, 상: 0 }
  for (const question of questions) counts[question.difficulty]++
  return counts
}

export function totalQuestions(counts: DifficultyCounts) {
  return counts.하 + counts.중 + counts.상
}

export function validProblemCounts(value: unknown): value is DifficultyCounts {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== DIFFICULTIES.length) return false
  const fields = value as Record<string, unknown>
  for (const level of DIFFICULTIES) {
    const count = fields[level]
    if (!Object.hasOwn(fields, level) || typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0 || count > MAX_QUESTIONS) return false
  }
  const total = totalQuestions(fields as DifficultyCounts)
  return total >= 1 && total <= MAX_QUESTIONS
}

export function problemCounts(set: ProblemStructure): DifficultyCounts {
  return set.sourceType === 'manual' ? { ...set.counts } : countDifficulties(set.questions)
}

export function problemCount(set: ProblemStructure) {
  return set.sourceType === 'manual' ? totalQuestions(set.counts) : set.questions.length
}

export function manualCounts(input: Record<Difficulty, string>): DifficultyCounts {
  const counts = { 하: 0, 중: 0, 상: 0 }
  for (const level of DIFFICULTIES) {
    if (!/^\d+$/.test(input[level]) || !Number.isSafeInteger(Number(input[level]))) {
      throw new Error(`${level} 난이도 문제 수를 0 이상의 정수로 입력하세요.`)
    }
    counts[level] = Number(input[level])
  }
  if (!validProblemCounts(counts)) throw new Error(`문제 수 합계는 1~${MAX_QUESTIONS}개로 입력하세요.`)
  return counts
}

// These slots belong only to the opponent's plan and never identify textbook questions.
export function virtualQuestions(set: ManualProblemSet): Question[] {
  if (!validProblemCounts(set.counts)) throw new Error(`문제 수 합계는 1~${MAX_QUESTIONS}개로 입력하세요.`)
  let index = 0
  return DIFFICULTIES.flatMap(difficulty => Array.from({ length: set.counts[difficulty] }, () =>
    ({ number: `slot-${++index}`, difficulty, concepts: [] })))
}

export function expectedSeconds(minutes: string, seconds: string) {
  if (!/^\d+$/.test(minutes) || !/^\d+$/.test(seconds)) {
    throw new Error('분과 초를 0 이상의 정수로 입력하세요.')
  }
  if (Number(seconds) > 59) throw new Error('초는 0~59로 입력하세요.')
  const total = Number(minutes) * 60 + Number(seconds)
  if (!Number.isSafeInteger(total) || total <= 0) {
    throw new Error('전체 예상 시간은 0초보다 커야 하며 정확히 저장할 수 있는 정수 범위여야 합니다.')
  }
  return total
}

export function allocateTime(counts: Record<Difficulty, number>, total: number) {
  if (!Number.isFinite(total) || total <= 0 ||
      DIFFICULTIES.some(level => !Number.isSafeInteger(counts[level]) || counts[level] < 0)) {
    throw new Error('문제 수와 전체 예상 시간을 확인하세요.')
  }
  const weights = INITIAL_SETTINGS.difficulty
  const denominator = DIFFICULTIES.reduce((sum, level) => sum + counts[level] * weights[level].timeWeight, 0)
  if (denominator === 0) throw new Error('문제를 1개 이상 입력하세요.')
  const baseSeconds = total / denominator
  return { baseSeconds, 하: baseSeconds * weights.하.timeWeight,
    중: baseSeconds * weights.중.timeWeight, 상: baseSeconds * weights.상.timeWeight }
}
