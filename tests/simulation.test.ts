import { expect, test } from 'vitest'
import type { AnalyzedProblemSet } from '../src/domain/problems'
import { seededRandom } from '../src/domain/random'
import { DIFFICULTIES, SIMULATION_SETTINGS } from '../src/domain/settings'
import { simulateOpponent } from '../src/domain/simulation'
import fixture from './fixtures/stage1-algebra-backup.json'

const problemSet = fixture.data.problemSets[0] as AnalyzedProblemSet

test('version 1 PRNG matches the fixed uint32 vector', () => {
  const next = seededRandom(1)
  expect(Array.from({ length: 5 }, () => next() * 0x1_0000_0000))
    .toEqual([2693262067, 11749833, 2265367787, 4213581821, 4159151403])
})

test('a plan is deterministic, detached from its inputs, and JSON round-trippable', () => {
  const input = structuredClone(problemSet)
  const settings = structuredClone(SIMULATION_SETTINGS)
  const plan = simulateOpponent(input, 490, 12345678, settings)
  expect(plan).toEqual(simulateOpponent(input, 490, 12345678, settings))
  expect(plan).toMatchObject({ seed: 12345678, algorithmVersion: 2, prngVersion: 'mulberry32-v1', expectedSeconds: 490 })
  expect(plan.ability).toEqual({ 하: 0.95, 중: 0.8, 상: 0.5 })
  expect(JSON.parse(JSON.stringify(plan))).toEqual(plan)
  expect(input).toEqual(problemSet)
  expect(settings).toEqual(SIMULATION_SETTINGS)
  input.questions[0].concepts.push('synthetic edit')
  settings.difficulty.하.correctProbability = 0
  expect(plan.problemSet).toEqual(problemSet)
  expect(plan.settings).toEqual(SIMULATION_SETTINGS)
})

test('weights sum to T, GPT times have no effect, and the action intervals are contiguous', () => {
  const given = structuredClone(problemSet)
  given.questions.forEach(question => { question.estimatedSeconds = 9999 })
  const settings = structuredClone(SIMULATION_SETTINGS)
  settings.stall.probability = 1
  const plan = simulateOpponent(given, 490, 3, settings)
  expect(plan.questions).toEqual(simulateOpponent(problemSet, 490, 3, settings).questions)
  expect(plan.questions.map(question => question.baseSeconds)).toEqual([70, 140, 280])
  expect(plan.questions.reduce((sum, question) => sum + question.baseSeconds, 0)).toBeCloseTo(490)
  let previous = 0
  for (const [index, question] of plan.questions.entries()) {
    expect(question.number).toBe(problemSet.questions[index].number)
    expect(Math.abs(question.variation)).toBeLessThanOrEqual(settings.difficulty[question.difficulty].variation)
    expect(question.solvingSeconds).toBeGreaterThan(0)
    expect(question.stallSeconds / question.baseSeconds).toBeGreaterThanOrEqual(0.1)
    expect(question.stallSeconds / question.baseSeconds).toBeLessThan(0.3)
    expect(question.solvingSeconds).toBeCloseTo(question.baseSeconds * plan.condition.timeMultiplier * (1 + question.variation))
    expect(question.actions[0]).toEqual({ kind: 'solve', startSeconds: previous, endSeconds: previous + question.solvingSeconds })
    expect(question.actions[1]).toEqual({ kind: 'stall', startSeconds: question.actions[0].endSeconds, endSeconds: question.completedAtSeconds })
    expect(question.completedAtSeconds).toBeGreaterThan(previous)
    previous = question.completedAtSeconds
  }
  expect(plan.totalSeconds).toBe(previous)
  expect(plan.wrongCount).toBe(plan.questions.filter(question => !question.correct).length)
  expect(plan.totalSeconds).not.toBe(490)
})

test('correctness clamps to zero and one and uses the strict uniform comparison', () => {
  const settings = structuredClone(SIMULATION_SETTINGS)
  settings.difficulty.하.correctProbability = 1
  settings.difficulty.상.correctProbability = 0
  settings.conditions.forEach((item, index) => {
    item.probability = index === 0 ? 1 : 0
    item.accuracyOffset = 0.05
  })
  const sure = simulateOpponent(problemSet, 490, 0, settings)
  expect(sure.questions[0]).toMatchObject({ correctProbability: 1, correct: true })
  settings.conditions[0].accuracyOffset = -0.05
  expect(simulateOpponent(problemSet, 490, 0, settings).questions[2]).toMatchObject({ correctProbability: 0, correct: false })
  settings.conditions[0].accuracyOffset = 0
  const next = seededRandom(1)
  next() // Condition draw precedes correctness when the variation bound is zero.
  const equals = next()
  settings.difficulty.하.variation = 0
  settings.difficulty.하.correctProbability = equals
  const oneQuestion = { ...problemSet, questions: [problemSet.questions[0]] }
  expect(simulateOpponent(oneQuestion, 490, 1, settings).questions[0])
    .toMatchObject({ correctProbability: equals, correct: false })
})

test('rejects invalid set, time, seed and settings and bounds rejection sampling', () => {
  for (const time of [0, -1, Infinity, NaN]) expect(() => simulateOpponent(problemSet, time, 0)).toThrow()
  expect(() => simulateOpponent({ ...problemSet, questions: [] }, 50, 0)).toThrow()
  const bad = structuredClone(problemSet)
  bad.questions[0].difficulty = '최상' as never
  expect(() => simulateOpponent(bad, 50, 0)).toThrow()
  expect(() => simulateOpponent(problemSet, 50, -1)).toThrow('시드')
  const settings = structuredClone(SIMULATION_SETTINGS)
  settings.stall.maxFraction = NaN
  expect(() => simulateOpponent(problemSet, 50, 0, settings)).toThrow('설정')
  settings.stall.maxFraction = 0.3
  settings.conditions[1].probability = 0.5
  expect(() => simulateOpponent(problemSet, 50, 0, settings)).toThrow('설정')
  settings.conditions[1].probability = 0.20
  settings.maxVariationDraws = 1
  settings.deviationRatio = 1
  // A rejected first Box–Muller draw must fail instead of trying indefinitely.
  expect(() => simulateOpponent(problemSet, 50, 9, settings)).toThrow('시간 변동값')
})

test('fixed-seed sample matches condition, answer, stall, and truncated normal frequencies', () => {
  const conditions = new Map<string, number>()
  const counts = DIFFICULTIES.map(() => ({ correct: 0, expected: 0, stalls: 0, sum: 0, sumSquared: 0 }))
  const samples = 8000
  for (let index = 0; index < samples; index++) {
    const plan = simulateOpponent(problemSet, 490, Math.imul(index, 0x9e3779b1) >>> 0)
    conditions.set(plan.condition.name, (conditions.get(plan.condition.name) ?? 0) + 1)
    for (const [level, question] of plan.questions.entries()) {
      const count = counts[level]
      const normalized = question.variation / SIMULATION_SETTINGS.difficulty[question.difficulty].variation
      count.correct += Number(question.correct)
      count.expected += question.correctProbability
      count.stalls += Number(question.stallSeconds > 0)
      count.sum += normalized
      count.sumSquared += normalized ** 2
    }
  }
  for (const condition of SIMULATION_SETTINGS.conditions) {
    expect(Math.abs((conditions.get(condition.name) ?? 0) / samples - condition.probability)).toBeLessThan(0.018)
  }
  for (const count of counts) {
    expect(Math.abs(count.correct - count.expected) / samples).toBeLessThan(0.018)
    expect(Math.abs(count.stalls / samples - 0.05)).toBeLessThan(0.009)
    expect(Math.abs(count.sum / samples)).toBeLessThan(0.02)
    // A normal with sigma = r/2, conditioned on |epsilon| <= r.
    expect(Math.abs(count.sumSquared / samples - 0.1934)).toBeLessThan(0.012)
  }
})
