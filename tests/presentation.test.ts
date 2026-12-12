import type { RaceSession } from '../src/domain/race'
import { expect, test } from 'vitest'
import { BIRDS, birdName, candidateNameKey, raceNameKey } from '../src/features/opponentNames'
import { describeAccuracy, describeTimeFactor, formatDuration, nextRaceDisplayTick } from '../src/features/presentation'

test.each([
  [0, '00:00'],
  [59.999, '00:59'],
  [60, '01:00'],
  [119.99, '01:59'],
  [120, '02:00'],
  [6000.5, '100:00'],
  [-0.1, '−00:01'],
])('floors the full duration %s to %s', (value, formatted) => {
  expect(formatDuration(value)).toBe(formatted)
})

test('probability and time correction are described in user terms', () => {
  expect(describeAccuracy(0.8)).toBe('80% · 같은 난이도 10문제 중 평균 약 8문제')
  expect(describeTimeFactor(0.8)).toBe('기준보다 풀이 시간 20% 짧음')
  expect(describeTimeFactor(1.2)).toBe('기준보다 풀이 시간 20% 김')
  expect(describeTimeFactor(1)).toBe('기준과 같음')
})

test('every candidate has a plain bird name, and selecting it keeps that name in the race', () => {
  const ids = Array.from({ length: 100 }, (_, index) => String(index))
  const labels = ids.map(id => birdName(candidateNameKey(id)))
  expect(new Set(labels)).toEqual(new Set(BIRDS))
  for (const [index, id] of ids.entries()) {
    expect(birdName(raceNameKey({ id: `race-${index}`, candidateId: id }))).toBe(labels[index])
  }
  expect(raceNameKey({ id: 'older-race' })).toBe('race:older-race')
})

test('schedules the next whole second or earlier action boundary against the start time', () => {
  const race = { status: 'running', startedAt: 1411, plan: { questions: [{
    completedAtSeconds: 0.3, actions: [{ endSeconds: 0.125 }, { endSeconds: 0.3 }],
  }] } } as RaceSession
  expect(nextRaceDisplayTick(race, 1411)).toBe(125)
  expect(nextRaceDisplayTick(race, 1536)).toBe(175)
  expect(nextRaceDisplayTick(race, 1711)).toBe(700)
  expect(nextRaceDisplayTick(race, 61410)).toBe(1)
  expect(nextRaceDisplayTick({ ...race, userElapsedSeconds: 0.5 }, 61410)).toBe(1000)
})

test('schedules resumed opponent boundaries from active time and polls the clock while paused', () => {
  const race = { status: 'running', startedAt: 1411,
    timing: { version: 1, activeMilliseconds: 100, runStartedAt: 20_000 },
    plan: { questions: [{ completedAtSeconds: 0.3, actions: [{ endSeconds: 0.125 }, { endSeconds: 0.3 }] }] },
  } as RaceSession
  expect(nextRaceDisplayTick(race, 20_000)).toBe(25)
  expect(nextRaceDisplayTick(race, 20_025)).toBe(175)
  expect(nextRaceDisplayTick(race, 20_899)).toBe(1)
  expect(nextRaceDisplayTick({ ...race, status: 'paused' }, 30_000)).toBe(1000)
})
