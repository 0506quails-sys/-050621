import { expect, test, vi } from 'vitest'
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { candidateRequests } from '../src/domain/candidates'
import type { AnalyzedProblemSet } from '../src/domain/problems'
import { buildPersonalization, fitTimeFactors } from '../src/domain/personalization'
import { transitionRace, type RaceSession } from '../src/domain/race'
import { DIFFICULTIES, type AppSettings } from '../src/domain/settings'
import { simulateOpponent } from '../src/domain/simulation'
import { createRepository, DB_NAME } from '../src/storage/repository'
import { validateBackup } from '../src/validation/backup'
import fixture from './fixtures/stage1-algebra-backup.json'

const set = fixture.data.problemSets[0] as AnalyzedProblemSet
const settings = fixture.data.appSettings[0] as AppSettings
const origin = 1_800_000_000_000
const keep = { replaceIds: new Set<string>(), applySettings: false }

function legacy(id: string, problem = set): RaceSession {
  const plan = { ...simulateOpponent(problem, 60, 42), algorithmVersion: 1 as const }
  let race: RaceSession = { id, recordVersion: 1, scoreVersion: 1, revision: 0, status: 'prepared',
    activeKey: 1, plan, settingsSnapshot: settings, preparedAt: origin, draft: '', clock: { observedAt: origin, events: [] } }
  race = transitionRace(race, { type: 'start' }, origin)
  race = transitionRace(race, { type: 'complete' }, origin + 60_000)
  const completed = transitionRace(race, { type: 'grade', text: problem.questions[0].number, allCorrect: false }, origin + 120_000)
  delete completed.opponentFastForwarded
  delete completed.timing
  return completed
}

test('empty, duplicate, cancelled, ungraded, wrong subject, test and clock-anomaly records', () => {
  const normal = legacy('actual')
  const model = buildPersonalization(set.subject, [
    normal, structuredClone(normal), legacy('other', { ...set, subject: '다른 과목' }),
    { ...normal, id: 'test', testRecord: true }, { ...normal, id: 'cancelled', status: 'cancelled' },
    { ...normal, id: 'ungraded', wrong: undefined },
    { ...normal, id: 'clock', clock: { observedAt: origin, events: [{ kind: 'backward', at: origin }] } },
  ])
  expect(model).toMatchObject({ method: 'common', fallback: 'samples', sampleCount: 1, evidence: ['actual'] })
  expect(model.accuracy).toEqual({
    하: { correct: 0, questions: 1, probability: 19 / 21 },
    중: { correct: 1, questions: 1, probability: 17 / 21 },
    상: { correct: 1, questions: 1, probability: 11 / 21 },
  })
  expect(buildPersonalization('다른 과목', [normal])).toMatchObject({ method: 'initial', timeFactors: { 하: 1, 중: 1, 상: 1 } })
  const lowOnly = { ...set, questions: [set.questions[0]] }
  const biased = buildPersonalization(set.subject, Array.from({ length: 35 }, (_, i) => legacy(String(i), lowOnly)))
  expect(biased).toMatchObject({ method: 'common', fallback: 'rank', accuracy: { 중: { questions: 0, probability: 0.8 } } })
})

test('rank and sample fallbacks, exact ridge solution, constrained bounds and numerical fallback', () => {
  expect(fitTimeFactors([{ x: [0, 1, 0], y: 2 }])).toMatchObject({ factors: [12 / 11, 12 / 11, 12 / 11], fallback: 'samples' })
  const rows = (y: number[]) => Array.from({ length: 30 }, (_, i) => {
    const j = i % 3
    return { x: [0, 1, 2].map(k => Number(k === j)), y: y[j] }
  })
  const fitted = fitTimeFactors(rows([0.8, 1.1, 1.4]))
  expect(fitted.fallback).toBeUndefined()
  expect(fitted.factors[0]).toBeCloseTo(13 / 15, 12)
  expect(fitted.factors[1]).toBeCloseTo(16 / 15, 12)
  expect(fitted.factors[2]).toBeCloseTo(19 / 15, 12)
  const bounded = fitTimeFactors(rows([9, 0.01, 0.01]))
  expect(bounded.fallback).toBeUndefined()
  expect(bounded.factors[0]).toBeCloseTo(2)
  expect(bounded.factors[1]).toBeCloseTo(1)
  expect(bounded.factors[2]).toBeCloseTo(0.5)
  expect(fitTimeFactors(rows([Number.MAX_VALUE, 1, 1]))).toEqual({ factors: [2, 2, 2], fallback: 'numerical' })
})

test('uses user times and initial probabilities only and does not renormalize time', () => {
  const completed = { ...legacy('user'), userElapsedSeconds: 120 }
  const model = buildPersonalization(set.subject, [completed])
  const reordered = buildPersonalization(set.subject, [structuredClone(completed), completed])
  expect(model).toEqual(reordered)
  const baseline = simulateOpponent(set, 70, 22)
  const off = simulateOpponent(set, 70, 22, undefined, { enabled: false, model })
  const on = simulateOpponent(set, 70, 22, undefined, { enabled: true, model })
  expect(off.questions).toEqual(baseline.questions)
  expect(on.questions.reduce((sum, q) => sum + q.baseSeconds, 0)).toBeCloseTo(70 * 12 / 11)
  expect(on.ability.하).toBe(19 / 21)
  expect(on.questions[0].correctProbability).toBe(Math.max(0, Math.min(1, on.ability.하 + on.condition.accuracyOffset)))
})

test('candidate storage, guarded selection, immutable snapshots and deduplicated v3 backup', async () => {
  let now = origin
  const db = new IDBFactory()
  const repo = createRepository(db, () => now)
  const sample = await repo.add(set, 60)
  const first = await repo.generateCandidates(sample.id, 60)
  expect(new Set(first.map(item => item.id)).size).toBe(3)
  expect(first[0].plan.personalization?.model.sampleCount).toBe(0)
  expect(await repo.races()).toEqual([])
  await expect(repo.prepareRace(first[1].id, sample.id, 70)).rejects.toThrow('다시 생성')
  const ready = await repo.prepareRace(first[1].id, sample.id, 60)
  expect(ready.plan).toEqual(first[1].plan)
  expect(ready.settingsSnapshot).toEqual(first[1].settingsSnapshot)
  expect((await repo.generateCandidates(sample.id, 60))[0].plan.personalization?.model.sampleCount).toBe(0)
  const running = await repo.updateRace(ready.id, ready.revision, { type: 'start' })
  await repo.generateCandidates(sample.id, 60)
  expect(await repo.race(running.id)).toEqual(running)
  now += 120_000
  const grading = await repo.updateRace(running.id, running.revision, { type: 'complete' })
  const done = await repo.updateRace(grading.id, grading.revision, { type: 'grade', text: '3-1', allCorrect: false })
  const next = await repo.generateCandidates(sample.id, 60)
  expect(next[0].plan.personalization?.model).toMatchObject({ sampleCount: 1, evidence: [done.id] })
  await repo.setPersonalization(false)
  expect(await createRepository(db).personalizationEnabled()).toBe(false)
  const off = await repo.generateCandidates(sample.id, 60)
  expect(off[0].plan.personalization).toMatchObject({ enabled: false, model: { sampleCount: 1 } })
  expect(off[0].plan.questions.map(q => q.baseSeconds)).toEqual(sample.questions.map(q =>
    60 / 7 * ({ 하: 1, 중: 2, 상: 4 }[q.difficulty])))
  expect(await repo.race(ready.id)).toEqual(done)
  expect((await repo.candidates()).map(item => item.id).sort()).toEqual(off.map(item => item.id).sort())
  expect(done.plan).toEqual(first[1].plan)
  const payload = validateBackup(JSON.parse(JSON.stringify(await repo.backup())))
  const clone = createRepository(new IDBFactory())
  for (let i = 0; i < 2; i++) {
    await clone.restore(await clone.preview(payload), { ...keep, applySettings: true })
  }
  expect((await clone.backup()).data).toEqual(payload.envelope.data)
  expect(buildPersonalization(sample.subject, await clone.races())).toEqual(buildPersonalization(sample.subject, await repo.races()))
  expect(await clone.personalizationEnabled()).toBe(false)
})

test('reads and migrates legacy v2 race plans and restores a v2 backup without redrawing', async () => {
  const db = new IDBFactory()
  const imported = legacy('legacy')
  await new Promise<void>((resolve, reject) => {
    const request = db.open(DB_NAME, 2)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('problemSets', { keyPath: 'id' }).add(set)
      request.result.createObjectStore('appSettings', { keyPath: 'id' }).add(settings)
      const races = request.result.createObjectStore('raceSessions', { keyPath: 'id' })
      races.createIndex('active', 'activeKey', { unique: true })
      races.add(imported)
    }
    request.onsuccess = () => { request.result.close(); resolve() }
    request.onerror = () => reject(request.error)
  })
  const repo = createRepository(db)
  expect(await repo.races()).toEqual([imported])
  expect(await repo.candidates()).toEqual([])
  const old = validateBackup({ ...fixture, backupFormatVersion: 2, databaseSchemaVersion: 2,
    scope: { ...fixture.scope, stores: [...fixture.scope.stores, 'raceSessions'], raceSessionCount: 1 },
    data: { ...fixture.data, raceSessions: [imported] } })
  const clone = createRepository(new IDBFactory())
  await clone.setPersonalization(false)
  await clone.restore(await clone.preview(old), { ...keep, applySettings: true })
  expect(await clone.races()).toEqual([imported])
  expect(await clone.personalizationEnabled()).toBe(false)
})

test('replaces only the latest batch and rolls back discarding candidates if the new batch cannot be saved', async () => {
  const db = new IDBFactory()
  const repo = createRepository(db)
  const firstSet = await repo.add(set, 60)
  const other = await repo.add({ ...set, title: '다른 가상 세트' }, 60)
  const otherBatch = await repo.generateCandidates(other.id, 60)
  const originalBatch = await repo.generateCandidates(firstSet.id, 60)
  const add = IDBObjectStore.prototype.add
  const spy = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, ...args) {
    if (this.name === 'opponentCandidates') throw new DOMException('Test failure', 'QuotaExceededError')
    return add.apply(this, args)
  })
  try {
    await expect(repo.generateCandidates(firstSet.id, 90)).rejects.toBeTruthy()
  } finally {
    spy.mockRestore()
  }
  const ids = (items: typeof originalBatch) => items.map(item => item.id).sort()
  expect(ids(await repo.candidates())).toEqual(ids([...originalBatch, ...otherBatch]))
  const [older, latest] = await Promise.all([
    repo.generateCandidates(firstSet.id, 70),
    repo.generateCandidates(firstSet.id, 80),
  ])
  expect(older).toEqual([])
  expect(latest).toHaveLength(3)
  expect(latest.every(item => item.plan.expectedSeconds === 80)).toBe(true)
  expect(ids(await createRepository(db).candidates())).toEqual(ids([...latest, ...otherBatch]))
})

test('response order cannot make a superseded candidate request current again', async () => {
  const begin = candidateRequests()
  let finishOlder!: () => void
  const wait = new Promise<void>(resolve => { finishOlder = resolve })
  const accepted: string[] = []
  const older = begin('set')
  const olderResponse = wait.then(() => { if (older()) accepted.push('older') })
  const latest = begin('set')
  if (latest()) accepted.push('latest')
  finishOlder()
  await olderResponse
  expect(accepted).toEqual(['latest'])
})
