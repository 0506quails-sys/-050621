import { problemCounts } from './problems'
import { learningRecords, type RaceSession } from './race'
import { DIFFICULTIES, INITIAL_SETTINGS, PERSONALIZATION_POLICY as policy, type Difficulty } from './settings'

export interface PersonalizationModel {
  version: number
  subject: string
  sampleCount: number
  evidence: string[]
  accuracy: Record<Difficulty, { correct: number; questions: number; probability: number }>
  timeFactors: Record<Difficulty, number>
  method: 'initial' | 'common' | 'separated'
  fallback?: 'samples' | 'rank' | 'numerical'
}

type Row = { x: number[]; y: number }
const dot = (a: number[], b: number[]) => a.reduce((sum, value, i) => sum + value * b[i], 0)
const clamp = (value: number) => Math.max(policy.minTimeFactor, Math.min(policy.maxTimeFactor, value))

export function personalizedAccuracy(level: Difficulty, correct: number, count: number) {
  const initial = INITIAL_SETTINGS.difficulty[level].correctProbability
  return (policy.accuracyPrior * initial + correct) / (policy.accuracyPrior + count)
}

function rank(rows: Row[]) {
  const basis: number[][] = []
  for (const { x } of rows) {
    let remainder = [...x]
    for (const vector of basis) {
      const projection = dot(remainder, vector)
      remainder = remainder.map((value, index) => value - projection * vector[index])
    }
    const magnitude = Math.sqrt(dot(remainder, remainder))
    if (magnitude > 1e-8) basis.push(remainder.map(value => value / magnitude))
    if (basis.length === 3) break
  }
  return basis.length
}

function solve(matrix: number[][], right: number[]) {
  const system = matrix.map((row, index) => [...row, right[index]])
  const size = right.length
  for (let column = 0; column < size; column++) {
    let pivot = column
    for (let row = column + 1; row < size; row++) {
      if (Math.abs(system[row][column]) > Math.abs(system[pivot][column])) pivot = row
    }
    const divisor = system[pivot][column]
    if (!Number.isFinite(divisor) || Math.abs(divisor) < 1e-10) return
    const rowAtColumn = system[column]
    system[column] = system[pivot]
    system[pivot] = rowAtColumn
    system[column] = system[column].map(value => value / divisor)
    for (let row = 0; row < size; row++) {
      if (row === column) continue
      const multiple = system[row][column]
      system[row] = system[row].map((value, i) => value - multiple * system[column][i])
    }
  }
  const solution = system.map(row => row[size])
  if (solution.every(Number.isFinite)) return solution
}

const constraints = [
  { a: [-1, 0, 0], b: -policy.minTimeFactor }, { a: [1, 0, 0], b: policy.maxTimeFactor },
  { a: [0, -1, 0], b: -policy.minTimeFactor }, { a: [0, 1, 0], b: policy.maxTimeFactor },
  { a: [0, 0, -1], b: -policy.minTimeFactor }, { a: [0, 0, 1], b: policy.maxTimeFactor },
  { a: [1, -2, 0], b: 0 }, { a: [0, 2, -4], b: 0 },
]

function separatedFit(rows: Row[]) {
  const hessian = [[policy.ridge, 0, 0], [0, policy.ridge, 0], [0, 0, policy.ridge]]
  const linear = [policy.ridge, policy.ridge, policy.ridge]
  for (const { x, y } of rows) {
    for (let i = 0; i < 3; i++) {
      linear[i] += x[i] * y
      for (let j = 0; j < 3; j++) hessian[i][j] += x[i] * x[j]
    }
  }
  if (!linear.every(Number.isFinite)) return
  let best: number[] | undefined
  let bestLoss = Infinity
  // In three dimensions an optimum has at most three independent active constraints.
  function consider(active: typeof constraints, start: number) {
    const matrix = hessian.map((row, i) => [...row, ...active.map(item => item.a[i])])
    matrix.push(...active.map(item => [...item.a, ...Array<number>(active.length).fill(0)]))
    const rhs = [...linear, ...active.map(item => item.b)]
    const solution = solve(matrix, rhs)
    if (solution) {
      const beta = solution.slice(0, 3)
      const tolerance = 1e-8
      const feasible = constraints.every(item => dot(item.a, beta) <= item.b + tolerance)
      const residual = matrix.every((row, i) =>
        Math.abs(dot(row, solution) - rhs[i]) <= tolerance * Math.max(1, Math.abs(rhs[i])))
      if (feasible && residual && solution.slice(3).every(value => value >= -tolerance)) {
        const loss = 0.5 * dot(beta, hessian.map(row => dot(row, beta))) - dot(beta, linear)
        if (Number.isFinite(loss) && loss < bestLoss) {
          best = beta
          bestLoss = loss
        }
      }
    }
    if (active.length < 3) {
      for (let i = start; i < constraints.length; i++) consider([...active, constraints[i]], i + 1)
    }
  }
  consider([], 0)
  if (!best) return
  const [low, mid, high] = best.map(clamp)
  return [Math.min(low, 2 * mid), mid, Math.max(high, mid / 2)]
}

export function fitTimeFactors(rows: Row[]) {
  const common = clamp((policy.timePrior + rows.reduce((sum, row) => sum + row.y, 0)) / (policy.timePrior + rows.length))
  if (rows.length < policy.minimumSeparatedSamples) return { factors: [common, common, common], fallback: 'samples' } as const
  if (rank(rows) < 3) return { factors: [common, common, common], fallback: 'rank' } as const
  const factors = separatedFit(rows)
  return factors ? { factors, fallback: undefined } :
    { factors: [common, common, common], fallback: 'numerical' } as const
}

export function buildPersonalization(subject: string, sessions: readonly RaceSession[]): PersonalizationModel {
  const accuracy = Object.fromEntries(DIFFICULTIES.map(level => [level, {
    correct: 0, questions: 0, probability: INITIAL_SETTINGS.difficulty[level].correctProbability,
  }])) as PersonalizationModel['accuracy']
  const byId = learningRecords(subject, sessions)
  for (const [id, session] of byId) {
    if (!Number.isFinite(session.userElapsedSeconds! / session.plan.expectedSeconds)) byId.delete(id)
  }
  const evidence = [...byId.keys()].sort()
  const rows = evidence.map(id => {
    const session = byId.get(id)!
    const set = session.plan.problemSet
    const counts = problemCounts(set)
    const misses = { 하: 0, 중: 0, 상: 0 }
    if (set.sourceType === 'manual') {
      for (const level of DIFFICULTIES) misses[level] = session.manualWrong![level]
    } else {
      const wrong = new Set(session.wrong)
      for (const question of set.questions) {
        if (wrong.has(question.number)) misses[question.difficulty]++
      }
    }
    const weighted = { 하: 0, 중: 0, 상: 0 }
    for (const level of DIFFICULTIES) {
      accuracy[level].questions += counts[level]
      accuracy[level].correct += counts[level] - misses[level]
      weighted[level] = counts[level] * INITIAL_SETTINGS.difficulty[level].timeWeight
    }
    const total = weighted.하 + weighted.중 + weighted.상
    return { x: DIFFICULTIES.map(level => weighted[level] / total),
      y: session.userElapsedSeconds! / session.plan.expectedSeconds }
  })
  for (const level of DIFFICULTIES) {
    const { correct, questions } = accuracy[level]
    accuracy[level].probability = personalizedAccuracy(level, correct, questions)
  }
  const result = fitTimeFactors(rows)
  const [하, 중, 상] = result.factors
  return { version: policy.version, subject, sampleCount: evidence.length, evidence, accuracy,
    timeFactors: { 하, 중, 상 }, method: rows.length === 0 ? 'initial' : result.fallback ? 'common' : 'separated',
    ...(rows.length > 0 && result.fallback ? { fallback: result.fallback } : {}) }
}
