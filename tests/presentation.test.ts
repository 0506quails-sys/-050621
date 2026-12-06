import type { RaceSession } from '../src/domain/race'
import { expect, test } from 'vitest'
import { assignOpponentNames, birdName, candidateNameKey } from '../src/features/opponentNames'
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

test('duplicate names are disambiguated, and already assigned names survive reordering and additions', () => {
  const keys = Array.from({ length: 100 }, (_, index) => candidateNameKey(String(index)))
    .filter(key => birdName(key) === '박새')
  expect(keys.length).toBeGreaterThanOrEqual(3)
  const [first, second, third] = keys
  const names = assignOpponentNames(new Map(), [{ key: first, created: 1 }, { key: second, created: 2 }])
  expect(names.get(first)).toBe('박새')
  expect(names.get(second)).toBe('박새 2')
  const restored = new Map<string, string>(JSON.parse(JSON.stringify([...names])))
  const expanded = assignOpponentNames(restored, [
    { key: second, created: 2 }, { key: first, created: 1 }, { key: third, created: 0 },
  ])
  expect(expanded).toEqual(new Map([[first, '박새'], [second, '박새 2'], [third, '박새 3']]))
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
