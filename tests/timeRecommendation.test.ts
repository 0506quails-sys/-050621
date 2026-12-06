import { IDBFactory } from 'fake-indexeddb'
import { expect, test } from 'vitest'
import { buildPersonalization } from '../src/domain/personalization'
import type { AnalyzedProblemSet } from '../src/domain/problems'
import { transitionRace, type RaceSession } from '../src/domain/race'
import type { AppSettings } from '../src/domain/settings'
import { simulateOpponent } from '../src/domain/simulation'
import { recommendTime } from '../src/domain/timeRecommendation'
import { createRepository } from '../src/storage/repository'
import { validateBackup } from '../src/validation/backup'
import fixture from './fixtures/stage1-algebra-backup.json'

const set = fixture.data.problemSets[0] as AnalyzedProblemSet
const settings = fixture.data.appSettings[0] as AppSettings
const low = { ...set, questions: [set.questions[0]] }
const high = { ...set, questions: [set.questions[2]] }
const start = 1_800_000_000_000
const keep = { replaceIds: new Set<string>(), applySettings: true }

function completed(id: string, problemSet: AnalyzedProblemSet, seconds: number, at = start, expected = 60): RaceSession {
  const plan = { ...simulateOpponent(problemSet, expected, 42), algorithmVersion: 1 as const }
  const prepared: RaceSession = { id, recordVersion: 1, scoreVersion: 1, revision: 0, status: 'prepared',
    activeKey: 1, plan, settingsSnapshot: settings, preparedAt: at, draft: '', clock: { observedAt: at, events: [] } }
  const running = transitionRace(prepared, { type: 'start' }, at)
  const grading = transitionRace(running, { type: 'complete' }, at + seconds * 1000)
  const { timing: _timing, ...legacy } = transitionRace(grading, { type: 'grade', text: '', allCorrect: true }, at + seconds * 1000)
  return legacy
}

test('needs three valid records in the same subject and counts a race only once', () => {
  expect(recommendTime(set, [])).toBeUndefined()
  const first = completed('first', low, 8)
  const second = completed('second', low, 9)
  expect(recommendTime(set, [
    first, second, first, completed('other', { ...low, subject: '과학' }, 9),
    { ...first, id: 'cancelled', status: 'cancelled' }, { ...first, id: 'ungraded', wrong: undefined },
    { ...first, id: 'noResult', result: undefined }, { ...first, id: 'test', testRecord: true },
    { ...first, id: 'clock', clock: { observedAt: start, events: [{ at: start, kind: 'backward' }] } },
  ])).toBeUndefined()
  const third = completed('third', low, 13)
  expect(recommendTime(set, [first, second, third])).toEqual({
    version: 1, sampleCount: 3, rawSeconds: 63, seconds: 90, missingDifficulties: ['중', '상'],
  })
})

test('uses actual time per weighted question, deterministic recent median, and upward rounding', () => {
  const records = [completed('a', low, 8, start, 700), completed('b', high, 40, start, 7),
    completed('c', set, 84, start, 1), completed('d', set, 700, start, 390)]
  const result = recommendTime(set, records)
  expect(result).toMatchObject({ rawSeconds: 77, seconds: 90, sampleCount: 4, missingDifficulties: [] })
  expect(recommendTime(set, [...records].reverse())).toEqual(result)
  expect(recommendTime(low, [0, 1, 2].map(i => completed(String(i), low, 0)))).toMatchObject({ rawSeconds: 0, seconds: 30 })
  const recent = Array.from({ length: 20 }, (_, i) => completed(String(i), low, 30, start + i * 100_000))
  const older = Array.from({ length: 20 }, (_, i) => completed(`old-${i}`, low, 120, start - 200_000))
  expect(recommendTime(low, [...older, ...recent])).toMatchObject({ rawSeconds: 30, seconds: 30, sampleCount: 20 })
})

test('recommendation distributes T by relative weights and manual mode preserves the same seeded plan', () => {
  const model = { ...buildPersonalization(set.subject, []), timeFactors: { 하: 1.5, 중: 1.2, 상: 2 } }
  const profile = { enabled: true, model }
  const recommendation = { version: 1, sampleCount: 3, rawSeconds: 329, seconds: 330, missingDifficulties: [] }
  const automatic = simulateOpponent(set, 330, 40, undefined, profile, { source: 'recommended', recommendation })
  const manual = simulateOpponent(set, 330, 40, undefined, profile, { source: 'manual' })
  const previous = simulateOpponent(set, 330, 40, undefined, profile)
  const allocations = automatic.questions.map(q => q.baseSeconds)
  expect(allocations.reduce((sum, seconds) => sum + seconds, 0)).toBeCloseTo(330, 11)
  for (const [index, weight] of [1.5, 2.4, 8].entries()) expect(allocations[index]).toBeCloseTo(330 * weight / 11.9)
  expect(automatic.ability).toEqual(manual.ability)
  expect(automatic.questions.map(q => q.correct)).toEqual(manual.questions.map(q => q.correct))
  expect(manual.questions).toEqual(previous.questions)
  expect(manual.totalSeconds).toBe(previous.totalSeconds)
})

test('snapshots both modes, checks mode changes and preserves v2/v3 plans during backup restoration', async () => {
  const repo = createRepository(new IDBFactory(), () => start + 1_000_000)
  const races = [completed('a', low, 8), completed('b', low, 9), completed('c', low, 10)]
  const legacy = validateBackup({ ...fixture, backupFormatVersion: 2, databaseSchemaVersion: 2,
    data: { ...fixture.data, raceSessions: races },
    scope: { ...fixture.scope, stores: [...fixture.scope.stores, 'raceSessions'], raceSessionCount: races.length },
  })
  await repo.restore(await repo.preview(legacy), keep)
  const [auto] = await repo.generateCandidates(set.id, 90, 'recommended')
  expect(auto.plan).toMatchObject({ algorithmVersion: 3, expectedSeconds: 90, timeSelection: {
    source: 'recommended', recommendation: { rawSeconds: 63, sampleCount: 3, version: 1 },
  } })
  expect(auto.plan.questions.reduce((sum, q) => sum + q.baseSeconds, 0)).toBeCloseTo(90)
  await expect(repo.prepareRace(auto.id, set.id, 90, 'manual')).rejects.toThrow('입력 방식')
  await expect(repo.generateCandidates(set.id, 91, 'recommended')).rejects.toThrow('다시 적용')
  const race = await repo.prepareRace(auto.id, set.id, 90, 'recommended')
  const [manual] = await repo.generateCandidates(set.id, 90, 'manual')
  expect(manual.plan.timeSelection).toMatchObject({ source: 'manual', recommendation: { sampleCount: 3 } })
  expect(await repo.race(race.id)).toEqual(race)
  expect((await repo.races()).filter(item => item.status === 'completed')).toHaveLength(3)
  const payload = await repo.backup()
  const previousPlan = simulateOpponent(set, 90, manual.plan.seed, manual.plan.settings, manual.plan.personalization)
  payload.data.opponentCandidates!.push({ ...manual, id: 'legacy-candidate', plan: previousPlan })
  payload.scope.opponentCandidateCount!++
  const previousRace: RaceSession = { ...races[0], recordVersion: 2, candidateId: 'prior-candidate', opponentPlanExposed: true,
    plan: { ...races[0].plan, algorithmVersion: 2, personalization: { enabled: true, model: buildPersonalization(set.subject, []) } } }
  payload.data.raceSessions = payload.data.raceSessions!.map(item => item.id === previousRace.id ? previousRace : item)
  const clean = createRepository(new IDBFactory())
  const validated = validateBackup(JSON.parse(JSON.stringify(payload)))
  await clean.restore(await clean.preview(validated), keep)
  expect((await clean.race(race.id))?.plan).toEqual(auto.plan)
  expect((await clean.candidates()).find(candidate => candidate.id === 'legacy-candidate')?.plan).toEqual(previousPlan)
  expect((await clean.races()).find(item => item.id === 'a')).toEqual(previousRace)
})
