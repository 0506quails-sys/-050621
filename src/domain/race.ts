import { DIFFICULTIES } from './settings'
import type { DifficultyCounts } from './problems'
import type { SimulationPlan } from './simulation'
import type { AppSettings } from './settings'

export const RACE_VERSION = 2
export const MANUAL_RACE_VERSION = 3
export const RACE_TIMING_VERSION = 1
export const MAX_ROUND_MEMO_LENGTH = 120
export const SCORE_VERSION = 1
export const TIE_TOLERANCE = 1e-9
export const CLOCK_CHECKPOINT_MS = 5_000
export const MAX_CLOCK_EVENTS = 100
export const MAX_DRAFT_LENGTH = 512 * 1024

export type RaceStatus = 'prepared' | 'running' | 'paused' | 'grading' | 'waiting' | 'completed' | 'cancelled'
export type ClockSignal = 'backward' | 'mismatch'

export interface Score {
  seconds: number
  wrong: number
  wrongRate: number
  timeDeduction: number
  accuracyDeduction: number
  total: number
}

export interface RaceResult {
  user: Score
  opponent: Score
  outcome: 'win' | 'loss' | 'tie'
}

export interface RaceTiming {
  version: typeof RACE_TIMING_VERSION
  activeMilliseconds: number
  runStartedAt?: number
  pausedAt?: number
}

export interface RaceSession {
  id: string
  recordVersion: 1 | typeof RACE_VERSION | typeof MANUAL_RACE_VERSION
  candidateId?: string
  opponentPlanExposed?: boolean
  testRecord?: true
  revision: number
  status: RaceStatus
  activeKey?: 1
  plan: SimulationPlan
  settingsSnapshot: AppSettings
  preparedAt: number
  startedAt?: number
  timing?: RaceTiming
  userCompletedAt?: number
  userElapsedSeconds?: number
  opponentFastForwarded?: boolean
  draft: string
  wrong?: string[]
  gradingMode?: 'difficulty-counts'
  manualDraft?: Partial<DifficultyCounts>
  manualWrong?: DifficultyCounts
  roundMemo?: string
  finishedAt?: number
  scoreVersion: typeof SCORE_VERSION
  result?: RaceResult
  clock: { observedAt: number; events: { at: number; kind: ClockSignal }[] }
}

export type RaceAction =
  | { type: 'start' | 'pause' | 'resume' | 'complete' | 'cancel' | 'observe' }
  | { type: 'draft'; text: string }
  | { type: 'grade'; text: string; allCorrect: boolean }
  | { type: 'manual-draft'; counts: Partial<DifficultyCounts> }
  | { type: 'manual-grade'; counts: DifficultyCounts }

export function isActive(status: RaceStatus) {
  return status !== 'completed' && status !== 'cancelled'
}

export function learningRecords(subject: string, sessions: readonly RaceSession[]) {
  const matches = sessions.filter(session => session.status === 'completed' && session.result &&
    (session.plan.problemSet.sourceType === 'manual' ? session.manualWrong !== undefined : session.wrong !== undefined) &&
    !session.testRecord && session.clock.events.length === 0 && session.plan.problemSet.subject === subject &&
    Number.isFinite(session.userElapsedSeconds) && session.userElapsedSeconds! >= 0)
  return new Map(matches.map(session => [session.id, session]))
}

export function elapsedSeconds(startedAt: number, now: number) {
  return (now - startedAt) / 1000
}

function runningStart(session: RaceSession) {
  return session.timing?.runStartedAt ?? session.startedAt!
}

function activeMillisecondsAt(session: RaceSession, now: number) {
  const accumulated = session.timing?.activeMilliseconds ?? 0
  return session.status === 'running' ? accumulated + (now - runningStart(session)) : accumulated
}

export function effectiveElapsedMilliseconds(session: RaceSession, now: number) {
  if (session.userCompletedAt !== undefined) {
    return session.timing?.activeMilliseconds ?? session.userCompletedAt - session.startedAt!
  }
  return activeMillisecondsAt(session, now)
}

export function effectiveElapsedSeconds(session: RaceSession, now: number) {
  return effectiveElapsedMilliseconds(session, now) / 1000
}

export function clockSignal(previous: { wall: number; monotonic: number },
  next: { wall: number; monotonic: number }): ClockSignal | undefined {
  if (next.wall < previous.wall) return 'backward'
  const monotonicDelta = next.monotonic - previous.monotonic
  // Widely spaced samples may reflect sleep or a throttled tab.
  if (monotonicDelta >= 0 && monotonicDelta <= 2000 &&
      Math.abs(next.wall - previous.wall - monotonicDelta) > 3000) return 'mismatch'
}

export function opponentProgress(plan: SimulationPlan, elapsed: number) {
  const completed = plan.questions.findIndex(question => question.completedAtSeconds > elapsed)
  if (completed === -1) return { completed: plan.questions.length, status: '완료' }
  const action = plan.questions[completed].actions.find(item => item.startSeconds <= elapsed && item.endSeconds > elapsed)
  return { completed, status: action?.kind === 'stall' ? '막힘' : '풀이 중' }
}

export function scoreRace(userTime: number, userWrong: number, plan: SimulationPlan): RaceResult {
  const score = (seconds: number, wrong: number): Score => {
    const wrongRate = wrong / plan.questions.length
    const timeRatio = seconds / plan.expectedSeconds
    return { seconds, wrong, wrongRate, timeDeduction: 50 * timeRatio, accuracyDeduction: 50 * wrongRate,
      total: 100 - 50 * (timeRatio + wrongRate) }
  }
  const user = score(userTime, userWrong)
  const opponent = score(plan.totalSeconds, plan.wrongCount)
  const difference = user.total - opponent.total
  return { user, opponent, outcome: Math.abs(difference) <= TIE_TOLERANCE ? 'tie' : difference > 0 ? 'win' : 'loss' }
}

export function parseWrong(text: string, plan: SimulationPlan) {
  if (text.length > MAX_DRAFT_LENGTH) throw new Error('오답 입력이 너무 깁니다.')
  const known = new Set(plan.questions.map(question => question.number))
  const trimmed = text.trim()
  if (!trimmed) return []
  let ids: unknown = known.has(trimmed) ? [trimmed] : trimmed.split(/[,\s]+/).filter(Boolean)
  if (!known.has(trimmed) && trimmed.startsWith('[')) {
    try { ids = JSON.parse(trimmed) } catch { throw new Error('오답 번호의 JSON 배열 형식을 확인하세요.') }
  }
  if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string' || !known.has(id))) {
    throw new Error('문제 세트에 없는 오답 번호가 있습니다.')
  }
  if (new Set(ids).size !== ids.length) throw new Error('중복 오답 번호가 있습니다.')
  return ids as string[]
}

export function validManualWrongCounts(value: unknown, caps: DifficultyCounts, final: true): value is DifficultyCounts
export function validManualWrongCounts(value: unknown, caps: DifficultyCounts, final: false): value is Partial<DifficultyCounts>
export function validManualWrongCounts(value: unknown, caps: DifficultyCounts, final: boolean) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const counts = value as Record<string, unknown>
  const keys = Object.keys(counts)
  return (!final || keys.length === DIFFICULTIES.length) && keys.every(key => {
    const level = DIFFICULTIES.find(difficulty => difficulty === key)
    const count = counts[key]
    return level !== undefined && typeof count === 'number' &&
      Number.isSafeInteger(count) && count >= 0 && count <= caps[level]
  })
}

export function totalWrong(counts: DifficultyCounts) {
  return DIFFICULTIES.reduce((sum, difficulty) => sum + counts[difficulty], 0)
}

export function transitionRace(session: RaceSession, action: RaceAction, now: number, signal?: ClockSignal): RaceSession {
  const { status } = session
  if (!isActive(status)) return session
  if (!Number.isSafeInteger(now) || now < 0 || now > 8.64e15) throw new Error('기기 시각을 확인하세요.')
  const next = { ...session }
  const anomaly = signal ?? (now < session.clock.observedAt ? 'backward' : undefined)
  if (anomaly || (action.type !== 'observe' && now > session.clock.observedAt) ||
      now - session.clock.observedAt >= CLOCK_CHECKPOINT_MS) {
    const previous = session.clock.events.at(-1)
    const events = anomaly && (!previous || previous.kind !== anomaly || Math.abs(previous.at - now) >= CLOCK_CHECKPOINT_MS)
      ? [...session.clock.events.slice(1 - MAX_CLOCK_EVENTS), { kind: anomaly, at: now }] : session.clock.events
    if (events !== session.clock.events || now > session.clock.observedAt) {
      next.clock = { observedAt: Math.max(now, session.clock.observedAt), events }
    }
  }
  switch (action.type) {
    case 'start':
      if (status !== 'prepared') return session
      next.status = 'running'
      next.startedAt = now
      next.timing = { version: RACE_TIMING_VERSION, activeMilliseconds: 0, runStartedAt: now }
      break
    case 'pause':
      if (status !== 'running') return session
      if (now >= runningStart(session) && now >= session.clock.observedAt) {
        next.timing = { version: RACE_TIMING_VERSION, activeMilliseconds: effectiveElapsedMilliseconds(session, now), pausedAt: now }
        next.status = 'paused'
      }
      break
    case 'resume':
      if (status !== 'paused') return session
      if (now >= session.timing!.pausedAt! && now >= session.clock.observedAt) {
        next.timing = { version: RACE_TIMING_VERSION, activeMilliseconds: session.timing!.activeMilliseconds, runStartedAt: now }
        next.status = 'running'
      }
      break
    case 'complete':
      if (status !== 'running') return session
      if (now >= runningStart(session) && (!session.timing || now >= session.clock.observedAt)) {
        next.userCompletedAt = now
        const elapsed = effectiveElapsedMilliseconds(session, now)
        next.timing = { version: RACE_TIMING_VERSION, activeMilliseconds: elapsed }
        next.userElapsedSeconds = elapsed / 1000
        next.status = 'grading'
      }
      break
    case 'draft':
      if (status !== 'grading') return session
      if (session.plan.problemSet.sourceType === 'manual') throw new Error('난이도별 오답 개수를 입력하세요.')
      if (action.text.length > MAX_DRAFT_LENGTH) throw new Error('오답 입력이 너무 깁니다.')
      next.draft = action.text
      break
    case 'grade':
      if (status !== 'grading') return session
      if (session.plan.problemSet.sourceType === 'manual') throw new Error('난이도별 오답 개수를 입력하세요.')
      next.wrong = parseWrong(action.text, session.plan)
      if (next.wrong.length === 0 && !action.allCorrect) throw new Error('오답이 없으면 전부 정답임을 확인하세요.')
      if (next.wrong.length > 0 && action.allCorrect) throw new Error('오답이 있으면 전부 정답 확인을 해제하세요.')
      next.draft = action.text
      break
    case 'manual-draft':
    case 'manual-grade': {
      if (status !== 'grading') return session
      const set = session.plan.problemSet
      if (set.sourceType !== 'manual') throw new Error('오답 번호를 입력하세요.')
      if (action.type === 'manual-grade') {
        if (!validManualWrongCounts(action.counts, set.counts, true)) throw new Error('각 난이도의 오답 개수를 확인하세요.')
        next.manualWrong = { ...action.counts }
      } else if (!validManualWrongCounts(action.counts, set.counts, false)) {
        throw new Error('오답 개수는 해당 난이도의 문제 수 이하의 정수여야 합니다.')
      }
      if (DIFFICULTIES.some(level => action.counts[level] !== session.manualDraft?.[level])) {
        next.manualDraft = { ...action.counts }
      }
      break
    }
    case 'cancel':
      if (status === 'running' || status === 'paused') {
        next.timing = { version: RACE_TIMING_VERSION,
          activeMilliseconds: Math.max(session.timing?.activeMilliseconds ?? 0, activeMillisecondsAt(session, now)) }
      }
      next.status = 'cancelled'
      next.finishedAt = now
      delete next.activeKey
      break
  }
  if ((next.status === 'grading' || next.status === 'waiting') && next.opponentFastForwarded === undefined) {
    next.opponentFastForwarded = next.userElapsedSeconds! < next.plan.totalSeconds
  }
  // A restored pre-update race may already have been graded.
  if (action.type === 'grade' || action.type === 'manual-grade' || next.status === 'waiting') {
    next.status = 'completed'
    next.finishedAt = now
    next.result = scoreRace(next.userElapsedSeconds!, next.manualWrong ? totalWrong(next.manualWrong) : next.wrong!.length, next.plan)
    if (now > next.clock.observedAt) next.clock = { ...next.clock, observedAt: now }
    delete next.activeKey
  }
  if (next.status === status && next.clock === session.clock && next.draft === session.draft &&
      next.manualDraft === session.manualDraft && next.opponentFastForwarded === session.opponentFastForwarded) return session
  return { ...next, revision: session.revision + 1 }
}
