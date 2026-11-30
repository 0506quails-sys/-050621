import type { ProblemSet } from './problems'
import { learningRecords, type RaceSession } from './race'
import { DIFFICULTIES, TIME_RECOMMENDATION_POLICY as policy, type Difficulty } from './settings'

export interface TimeRecommendation {
  version: number
  sampleCount: number
  rawSeconds: number
  seconds: number
  missingDifficulties: Difficulty[]
}

export type TimeSource = 'manual' | 'recommended' | 'unknown'

export type TimeSelection =
  | { source: 'recommended'; recommendation: TimeRecommendation }
  | { source: 'manual'; recommendation?: TimeRecommendation }

function weight(set: ProblemSet) {
  return set.questions.reduce((total, question) => total + policy.weights[question.difficulty], 0)
}

export function roundRecommendedSeconds(rawSeconds: number) {
  return Math.max(policy.minimumSeconds, Math.ceil(rawSeconds / policy.roundUpSeconds) * policy.roundUpSeconds)
}

export function recommendTime(set: ProblemSet, sessions: readonly RaceSession[]): TimeRecommendation | undefined {
  const recent = [...learningRecords(set.subject, sessions).values()]
    .sort((a, b) => b.finishedAt! - a.finishedAt! || a.id.localeCompare(b.id))
    .slice(0, policy.maximumSamples)
  const targetWeight = weight(set)
  if (recent.length < policy.minimumSamples || targetWeight === 0) return
  const samples = recent.map(race => race.userElapsedSeconds! / weight(race.plan.problemSet)).sort((a, b) => a - b)
  const middle = Math.floor(samples.length / 2)
  const median = samples.length % 2 === 0 ? (samples[middle - 1] + samples[middle]) / 2 : samples[middle]
  const rawSeconds = median * targetWeight
  const seconds = roundRecommendedSeconds(rawSeconds)
  if (!Number.isSafeInteger(seconds)) return
  const observed = new Set(recent.flatMap(race => race.plan.problemSet.questions.map(question => question.difficulty)))
  const missingDifficulties = DIFFICULTIES.filter(level => !observed.has(level) && set.questions.some(question => question.difficulty === level))
  return { version: policy.version, sampleCount: recent.length, rawSeconds, seconds, missingDifficulties }
}
