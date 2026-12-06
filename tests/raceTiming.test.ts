import { expect, test } from 'vitest'
import type { AnalyzedProblemSet } from '../src/domain/problems'
import { effectiveElapsedMilliseconds, effectiveElapsedSeconds, isActive, opponentProgress,
  RACE_TIMING_VERSION, scoreRace, transitionRace, type RaceSession } from '../src/domain/race'
import type { AppSettings } from '../src/domain/settings'
import { simulateOpponent } from '../src/domain/simulation'
import fixture from './fixtures/stage1-algebra-backup.json'

const origin = Date.parse('2026-12-06T10:00:00+09:00')
const expected = 120
const plan = simulateOpponent(fixture.data.problemSets[0] as AnalyzedProblemSet, expected, 42)

function prepared(): RaceSession {
  return {
    id: 'timing-race', recordVersion: 2, candidateId: 'timing-candidate', opponentPlanExposed: false,
    revision: 0, status: 'prepared', activeKey: 1, plan,
    settingsSnapshot: fixture.data.appSettings[0] as AppSettings, preparedAt: origin,
    draft: '', scoreVersion: 1, clock: { observedAt: origin, events: [] },
  }
}

test('30 seconds of running plus 20 after a ten-minute pause scores exactly 50 seconds', () => {
  const start = origin + 10_000
  const running = transitionRace(prepared(), { type: 'start' }, start)
  const pausedAt = start + 30_000
  const paused = transitionRace(running, { type: 'pause' }, pausedAt)
  expect(isActive(paused.status)).toBe(true)
  expect(paused).toMatchObject({ status: 'paused', activeKey: 1, startedAt: start,
    timing: { version: RACE_TIMING_VERSION, activeMilliseconds: 30_000, pausedAt } })
  const predicted = opponentProgress(running.plan, effectiveElapsedSeconds(running, pausedAt))
  const resumeAt = pausedAt + 600_000
  expect(effectiveElapsedSeconds(paused, resumeAt)).toBe(30)
  expect(opponentProgress(paused.plan, effectiveElapsedSeconds(paused, resumeAt))).toEqual(predicted)
  expect(transitionRace(paused, { type: 'pause' }, resumeAt)).toBe(paused)
  expect(transitionRace(paused, { type: 'complete' }, resumeAt)).toBe(paused)

  const resumed = transitionRace(structuredClone(paused), { type: 'resume' }, resumeAt)
  expect(resumed.timing).toEqual({ version: RACE_TIMING_VERSION, activeMilliseconds: 30_000, runStartedAt: resumeAt })
  expect(opponentProgress(resumed.plan, effectiveElapsedSeconds(resumed, resumeAt))).toEqual(predicted)
  const grading = transitionRace(resumed, { type: 'complete' }, resumeAt + 20_000)
  expect(grading.timing).toEqual({ version: RACE_TIMING_VERSION, activeMilliseconds: 50_000 })
  const result = transitionRace(grading, { type: 'grade', text: '', allCorrect: true }, resumeAt + 27_000)
  expect(result).toMatchObject({ startedAt: start, userCompletedAt: resumeAt + 20_000,
    userElapsedSeconds: 50, opponentFastForwarded: true, result: scoreRace(50, 0, plan) })
  expect(result.plan).toEqual(plan)
  expect(effectiveElapsedSeconds(result, resumeAt + 27_000)).toBe(50)
})

test('two pauses retain precise milliseconds and delayed observation never pauses a running race', () => {
  const running = transitionRace(prepared(), { type: 'start' }, origin)
  const paused = transitionRace(running, { type: 'pause' }, origin + 1_234)
  const resumed = transitionRace(paused, { type: 'resume' }, origin + 7_000)
  const observed = transitionRace(resumed, { type: 'observe' }, origin + 13_543)
  expect(observed.status).toBe('running')
  expect(effectiveElapsedMilliseconds(observed, origin + 13_543)).toBe(7_777)
  const pausedAgain = transitionRace(observed, { type: 'pause' }, origin + 13_543)
  expect(effectiveElapsedSeconds(pausedAgain, origin + 36_000)).toBe(7.777)
  const resumedAgain = transitionRace(pausedAgain, { type: 'resume' }, origin + 88_000)
  expect(effectiveElapsedMilliseconds(resumedAgain, origin + 90_001)).toBe(9_778)
})

test('a legacy running session starts from its existing elapsed time and abandonment never resumes', () => {
  const ready = prepared()
  const legacy: RaceSession = { ...ready, status: 'running', startedAt: origin }
  expect(effectiveElapsedSeconds(legacy, origin + 32_500)).toBe(32.5)
  const paused = transitionRace(legacy, { type: 'pause' }, origin + 32_500)
  expect(paused.timing?.activeMilliseconds).toBe(32_500)
  const cancelled = transitionRace(paused, { type: 'cancel' }, origin + 72_000)
  expect(cancelled).toMatchObject({ status: 'cancelled', timing: { version: RACE_TIMING_VERSION, activeMilliseconds: 32_500 } })
  expect(cancelled.activeKey).toBeUndefined()
  expect(cancelled.result).toBeUndefined()
  expect(transitionRace(cancelled, { type: 'resume' }, origin + 90_000)).toBe(cancelled)
})

test('backward clock shifts retain the timing and record anomalies before pause, resume or completion', () => {
  const started = transitionRace(prepared(), { type: 'start' }, origin)
  const observed = transitionRace(started, { type: 'observe' }, origin + 8_000)
  const backwardPause = transitionRace(observed, { type: 'pause' }, origin + 7_000)
  expect(backwardPause.status).toBe('running')
  expect(backwardPause.timing).toBe(observed.timing)
  expect(backwardPause.clock.events).toEqual([{ at: origin + 7_000, kind: 'backward' }])
  const paused = transitionRace(backwardPause, { type: 'pause' }, origin + 8_000)
  const pausedObserved = transitionRace(paused, { type: 'observe' }, origin + 15_000)
  const backwardResume = transitionRace(pausedObserved, { type: 'resume' }, origin + 13_000)
  expect(backwardResume.status).toBe('paused')
  expect(backwardResume.timing).toBe(pausedObserved.timing)
  expect(backwardResume.clock.events.at(-1)).toEqual({ at: origin + 13_000, kind: 'backward' })
  const resumed = transitionRace(backwardResume, { type: 'resume' }, origin + 15_000)
  const backwardComplete = transitionRace(resumed, { type: 'complete' }, origin + 14_000)
  expect(backwardComplete.status).toBe('running')
  expect(backwardComplete.userCompletedAt).toBeUndefined()
  expect(transitionRace(backwardComplete, { type: 'complete' }, origin + 17_000).userElapsedSeconds).toBe(10)
})
