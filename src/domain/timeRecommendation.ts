import { problemCounts, type ProblemStructure } from './problems'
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

function weight(set: ProblemStructure) {
  const counts = problemCounts(set)
  return DIFFICULTIES.reduce((total, level) => total + counts[level] * policy.weights[level], 0)
}

export function roundRecommendedSeconds(rawSeconds: number) {
  return Math.max(policy.minimumSeconds, Math.ceil(rawSeconds / policy.roundUpSeconds) * policy.roundUpSeconds)
}

export function recommendTime(set: ProblemStructure, sessions: readonly RaceSession[]): TimeRecommendation | undefined {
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
  const samplesByDifficulty = recent.map(race => problemCounts(race.plan.problemSet))
  const counts = problemCounts(set)
  const missingDifficulties = DIFFICULTIES.filter(level => counts[level] > 0 && samplesByDifficulty.every(sample => sample[level] === 0))
  return { version: policy.version, sampleCount: recent.length, rawSeconds, seconds, missingDifficulties }
}
