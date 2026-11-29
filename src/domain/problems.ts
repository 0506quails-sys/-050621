import { DIFFICULTIES, INITIAL_SETTINGS, type Difficulty } from './settings'

export interface Question {
  number: string
  difficulty: Difficulty
  concepts: string[]
  estimatedSeconds?: number
}

export interface ProblemInput {
  title: string
  subject: string
  questions: Question[]
}

export interface ProblemSet extends ProblemInput {
  id: string
  recordVersion: number
  defaultExpectedSeconds: number
  createdAt: string
  updatedAt: string
}

export function countDifficulties(questions: readonly Question[]) {
  const counts = { 하: 0, 중: 0, 상: 0 }
  for (const question of questions) counts[question.difficulty]++
  return counts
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
