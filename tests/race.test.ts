import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { expect, test, vi } from 'vitest'
import { clockSignal, elapsedSeconds, opponentProgress, parseWrong, scoreRace, transitionRace, type RaceSession } from '../src/domain/race'
import type { AnalyzedProblemSet } from '../src/domain/problems'
import { SIMULATION_SETTINGS, type AppSettings } from '../src/domain/settings'
import { simulateOpponent } from '../src/domain/simulation'
import { createRepository } from '../src/storage/repository'
import { RaceActiveError, RaceChangedError } from '../src/storage/races'
import { validateBackup } from '../src/validation/backup'
import { validRace } from '../src/validation/race'
import fixture from './fixtures/stage1-algebra-backup.json'

const input = fixture.data.problemSets[0] as AnalyzedProblemSet
const settings = fixture.data.appSettings[0] as AppSettings
const origin = 1_800_000_000_000
const keep = { replaceIds: new Set<string>(), applySettings: false }
const expected = 30

function prepared(): RaceSession {
  return {
    id: 'test-race', recordVersion: 1, revision: 0, status: 'prepared', activeKey: 1, plan: { ...simulateOpponent(input, expected, 42), algorithmVersion: 1 },
    settingsSnapshot: settings, preparedAt: origin, draft: '', scoreVersion: 1, clock: { observedAt: origin, events: [] },
  }
}

test('progress changes at exact boundaries, including a stall, and clamps finished count', () => {
  const config = structuredClone(SIMULATION_SETTINGS)
  config.stall.probability = 1
  const plan = simulateOpponent(input, expected, 5, config)
  const [first] = plan.questions
  expect(opponentProgress(plan, -10)).toEqual({ completed: 0, status: '풀이 중' })
  expect(opponentProgress(plan, first.actions[0].endSeconds)).toEqual({ completed: 0, status: '막힘' })
  expect(opponentProgress(plan, first.completedAtSeconds)).toEqual({ completed: 1, status: '풀이 중' })
  expect(opponentProgress(plan, plan.totalSeconds)).toEqual({ completed: 3, status: '완료' })
})

test('finishing first freezes elapsed and fast-forwards without changing the original plan or score', () => {
  const ready = prepared()
  const start = origin + 8000
  const running = transitionRace(ready, { type: 'start' }, start)
  const grading = transitionRace(running, { type: 'complete' }, start + 750)
  expect(grading).toMatchObject({ userElapsedSeconds: 0.75, opponentFastForwarded: true })
  expect(grading.plan).toBe(running.plan)
  expect(transitionRace(grading, { type: 'complete' }, start + 900)).toBe(grading)
  const finished = transitionRace(grading, { type: 'grade', text: '3-1', allCorrect: false }, start + 1000)
  expect(finished).toMatchObject({ status: 'completed', wrong: ['3-1'], startedAt: start, finishedAt: start + 1000,
    result: { user: { seconds: 0.75, wrong: 1 }, opponent: { seconds: ready.plan.totalSeconds, wrong: ready.plan.wrongCount } } })
  expect(finished.result).toEqual(scoreRace(0.75, 1, ready.plan))
  expect(validRace(finished)).toBe(true)
  expect(transitionRace(finished, { type: 'grade', text: '1', allCorrect: false }, start + 1200)).toBe(finished)
})

test('recovers older grading and waiting states without changing pre-existing results', () => {
  const running = transitionRace(prepared(), { type: 'start' }, origin)
  const grading = transitionRace(running, { type: 'complete' }, origin + 1000)
  const { opponentFastForwarded: _flag, timing: _timing, ...old } = grading
  expect(validRace(old)).toBe(true)
  expect(transitionRace(old, { type: 'observe' }, origin + 2000)).toMatchObject({ opponentFastForwarded: true, status: 'grading' })
  const waiting = { ...old, status: 'waiting' as const, draft: '01', wrong: ['01'] }
  expect(validRace(waiting)).toBe(true)
  const recovered = transitionRace(waiting, { type: 'observe' }, origin + 2000)
  expect(recovered).toMatchObject({ opponentFastForwarded: true, status: 'completed', result: { user: { seconds: 1, wrong: 1 } } })
  expect(validRace(recovered)).toBe(true)
  const { activeKey: _key, ...archived } = waiting
  const oldResult = { ...archived, status: 'completed' as const, finishedAt: origin + 60000,
    clock: { observedAt: origin + 60000, events: [] }, result: scoreRace(1, 1, running.plan) }
  expect(validRace(oldResult)).toBe(true)
  expect(transitionRace(oldResult, { type: 'observe' }, origin + 61000)).toBe(oldResult)
})

test('opponent first does not stop the user, and scores zero misses, all misses, ties and negative totals', () => {
  const running = transitionRace(prepared(), { type: 'start' }, origin)
  const later = origin + 90000
  expect(transitionRace(running, { type: 'observe' }, later).status).toBe('running')
  const grading = transitionRace(running, { type: 'complete' }, later)
  expect(grading.opponentFastForwarded).toBe(false)
  expect(() => transitionRace(grading, { type: 'grade', text: '', allCorrect: false }, later)).toThrow('전부 정답')
  expect(transitionRace(grading, { type: 'grade', text: '', allCorrect: true }, later + 500).result?.user)
    .toMatchObject({ seconds: 90, wrong: 0, total: -50 })
  const allWrong = transitionRace(grading, { type: 'grade', text: '1, 01, 3-1', allCorrect: false }, later + 500)
  expect(allWrong.result?.user).toMatchObject({ wrong: 3, wrongRate: 1, total: -100, timeDeduction: 150, accuracyDeduction: 50 })
  expect(scoreRace(running.plan.totalSeconds, running.plan.wrongCount, running.plan).outcome).toBe('tie')
  expect(scoreRace(running.plan.totalSeconds + expected * 1e-9 / 100, running.plan.wrongCount, running.plan).outcome).toBe('tie')
  expect(() => parseWrong('3-1, 3-1', running.plan)).toThrow('중복')
  expect(() => parseWrong('3', running.plan)).toThrow('없는')
})

test('clock changes remain flagged without correcting elapsed time', () => {
  const running = transitionRace(prepared(), { type: 'start' }, origin + 1000)
  const backwards = transitionRace(running, { type: 'complete' }, origin)
  expect(backwards).toMatchObject({ status: 'running', clock: { events: [{ at: origin, kind: 'backward' }] } })
  expect(backwards.userElapsedSeconds).toBeUndefined()
  expect(elapsedSeconds(running.startedAt!, origin)).toBe(-1)
  expect(clockSignal({ wall: origin, monotonic: 0 }, { wall: origin + 15_000, monotonic: 500 })).toBe('mismatch')
  expect(clockSignal({ wall: origin, monotonic: 0 }, { wall: origin + 60_000, monotonic: 60_000 })).toBeUndefined()
  const cancelled = transitionRace(backwards, { type: 'cancel' }, origin, 'backward')
  expect(cancelled.result).toBeUndefined()
  expect(validRace(cancelled)).toBe(true)
})

async function create(now: () => number, factory = new IDBFactory()) {
  const repo = createRepository(factory, now)
  const problem = await repo.add(input, expected)
  const [candidate] = await repo.generateCandidates(problem.id, expected)
  return { repo, problem, factory, candidate }
}

test('checks active count and revision across tabs, resumes exact plan after inactivity, persists draft and result', async () => {
  let now = origin
  const { repo, problem, factory, candidate } = await create(() => now)
  const other = createRepository(factory, () => now)
  const starts = await Promise.allSettled([repo.prepareRace(candidate.id, problem.id, expected), other.prepareRace(candidate.id, problem.id, expected)])
  expect(starts.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect(starts.find(result => result.status === 'rejected')).toMatchObject({ reason: expect.any(RaceActiveError) })
  const [ready] = await repo.races()
  expect(ready.plan).toEqual(candidate.plan)
  expect(ready).toMatchObject({ candidateId: candidate.id, opponentPlanExposed: false })
  expect(validRace({ ...ready, opponentPlanExposed: true })).toBe(true)
  expect(await createRepository(factory).race(ready.id)).toEqual(ready)
  now += 10_000
  const run = await repo.updateRace(ready.id, ready.revision, { type: 'start' })
  await expect(other.updateRace(ready.id, ready.revision, { type: 'start' })).rejects.toBeInstanceOf(RaceChangedError)
  expect(await other.updateRace(run.id, run.revision, { type: 'start' })).toEqual(run)
  now += 7200_000
  const restored = (await createRepository(factory, () => now).race(ready.id))!
  expect(restored.plan).toEqual(run.plan)
  expect(restored.startedAt).toBe(run.startedAt)
  expect(opponentProgress(restored.plan, elapsedSeconds(restored.startedAt!, now)).status).toBe('완료')
  const grading = await other.updateRace(run.id, run.revision, { type: 'complete' }, now)
  await expect(repo.updateRace(run.id, run.revision, { type: 'complete' }, now + 5000)).rejects.toBeInstanceOf(RaceChangedError)
  const draft = await other.updateRace(grading.id, grading.revision, { type: 'draft', text: '3-1' })
  expect((await createRepository(factory).race(draft.id))?.draft).toBe('3-1')
  const completed = await other.updateRace(draft.id, draft.revision, { type: 'grade', text: draft.draft, allCorrect: false }, now + 5000)
  await expect(repo.updateRace(draft.id, draft.revision, { type: 'grade', text: '', allCorrect: true })).rejects.toBeInstanceOf(RaceChangedError)
  expect(completed.result?.user.seconds).toBe(7200)
  expect(await repo.races()).toEqual([completed])
})

test('cancels a guarded start without writing and commits once using the latest prepared clock observation', async () => {
  let now = origin
  const { repo, problem, factory, candidate } = await create(() => now)
  const ready = await repo.prepareRace(candidate.id, problem.id, expected)
  const other = createRepository(factory, () => now)
  const guard = { allowed: () => true, signal: new AbortController().signal }
  now += 5000
  const observed = await other.updateRace(ready.id, ready.revision, { type: 'observe' })
  expect(observed.revision).toBeGreaterThan(ready.revision)
  const attempt = new AbortController()
  const put = IDBObjectStore.prototype.put
  const interrupted = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
    const request = put.apply(this, args)
    if (this.name === 'raceSessions') request.addEventListener('success', () => attempt.abort())
    return request
  })
  try {
    await expect(repo.updateRace(ready.id, ready.revision, { type: 'start' }, undefined, undefined,
      { ...guard, signal: attempt.signal })).rejects.toMatchObject({ name: 'AbortError' })
  } finally { interrupted.mockRestore() }
  expect(await repo.race(ready.id)).toEqual(observed)
  expect(await repo.updateRace(ready.id, ready.revision, { type: 'start' }, undefined, undefined,
    { ...guard, allowed: () => false })).toEqual(observed)
  const started = await repo.updateRace(ready.id, ready.revision, { type: 'start' }, undefined, undefined, guard)
  expect(started).toMatchObject({ status: 'running', startedAt: now, plan: ready.plan })
  await expect(other.updateRace(ready.id, ready.revision, { type: 'start' }, undefined, undefined, guard))
    .rejects.toBeInstanceOf(RaceChangedError)
  expect(await repo.race(ready.id)).toEqual(started)
})

test('quota and aborted writes roll back preparation, start and final result', async () => {
  const { repo, problem, candidate } = await create(() => origin)
  const add = IDBObjectStore.prototype.add
  const broken = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, ...args) {
    const request = add.apply(this, args)
    if (this.name === 'raceSessions') request.addEventListener('success', () => this.transaction.abort())
    return request
  })
  try { await expect(repo.prepareRace(candidate.id, problem.id, expected)).rejects.toMatchObject({ name: 'AbortError' }) }
  finally { broken.mockRestore() }
  expect(await repo.races()).toEqual([])
  const ready = await repo.prepareRace(candidate.id, problem.id, expected)
  let fault = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('', 'QuotaExceededError') })
  try { await expect(repo.updateRace(ready.id, ready.revision, { type: 'start' })).rejects.toMatchObject({ name: 'QuotaExceededError' }) }
  finally { fault.mockRestore() }
  expect(await repo.race(ready.id)).toEqual(ready)
  const running = await repo.updateRace(ready.id, ready.revision, { type: 'start' })
  const grading = await repo.updateRace(running.id, running.revision, { type: 'complete' }, origin + 60_000)
  fault = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('', 'QuotaExceededError') })
  try {
    await expect(repo.updateRace(grading.id, grading.revision, { type: 'grade', text: '', allCorrect: true },
      origin + 60_001)).rejects.toMatchObject({ name: 'QuotaExceededError' })
  } finally { fault.mockRestore() }
  expect(await repo.race(grading.id)).toEqual(grading)
})

test('pause and resume keep one active session, roll back failed writes, and serialize competing tabs', async () => {
  let now = origin
  const { repo, problem, factory, candidate } = await create(() => now)
  const other = createRepository(factory, () => now)
  const ready = await repo.prepareRace(candidate.id, problem.id, expected)
  const running = await repo.updateRace(ready.id, ready.revision, { type: 'start' })
  now += 30_000
  let failing = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('', 'QuotaExceededError') })
  try { await expect(repo.updateRace(ready.id, running.revision, { type: 'pause' })).rejects.toMatchObject({ name: 'QuotaExceededError' }) }
  finally { failing.mockRestore() }
  expect(await other.race(ready.id)).toEqual(running)

  const paused = await repo.updateRace(ready.id, running.revision, { type: 'pause' })
  expect(paused).toMatchObject({ status: 'paused', startedAt: origin, activeKey: 1,
    timing: { version: 1, activeMilliseconds: 30_000, pausedAt: now } })
  expect(paused.timing?.runStartedAt).toBeUndefined()
  expect(await other.race(ready.id)).toEqual(paused)
  await expect(other.prepareRace(candidate.id, problem.id, expected)).rejects.toBeInstanceOf(RaceActiveError)

  now += 600_000
  failing = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('', 'QuotaExceededError') })
  try { await expect(other.updateRace(ready.id, paused.revision, { type: 'resume' })).rejects.toMatchObject({ name: 'QuotaExceededError' }) }
  finally { failing.mockRestore() }
  expect(await repo.race(ready.id)).toEqual(paused)
  const both = await Promise.allSettled([
    other.updateRace(ready.id, paused.revision, { type: 'resume' }),
    repo.updateRace(ready.id, paused.revision, { type: 'resume' }),
  ])
  expect(both.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect(both.find(result => result.status === 'rejected')).toMatchObject({ reason: expect.any(RaceChangedError) })
  const resumed = (await repo.race(ready.id))!
  expect(resumed).toMatchObject({ status: 'running', startedAt: origin,
    timing: { version: 1, activeMilliseconds: 30_000, runStartedAt: now } })
  expect(resumed.timing?.pausedAt).toBeUndefined()
  expect(await repo.updateRace(ready.id, resumed.revision, { type: 'resume' })).toEqual(resumed)
  expect(await repo.rewards()).toMatchObject({ balance: 0, ledgerSize: 0 })

  now += 20_000
  const finishes = await Promise.allSettled([
    repo.updateRace(ready.id, resumed.revision, { type: 'complete' }),
    other.updateRace(ready.id, resumed.revision, { type: 'complete' }),
  ])
  expect(finishes.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect(finishes.find(result => result.status === 'rejected')).toMatchObject({ reason: expect.any(RaceChangedError) })
  const grading = (await repo.race(ready.id))!
  expect(grading).toMatchObject({ plan: running.plan, status: 'grading', userElapsedSeconds: 50,
    timing: { version: 1, activeMilliseconds: 50_000 } })
  expect(validRace({ ...grading, userElapsedSeconds: 650 })).toBe(false)
  await expect(other.updateRace(ready.id, resumed.revision, { type: 'complete' }, now + 5_000)).rejects.toBeInstanceOf(RaceChangedError)
  now += 4_000
  const final = await other.updateRace(grading.id, grading.revision, { type: 'grade', text: '', allCorrect: true })
  expect(final.result).toEqual(scoreRace(50, 0, running.plan))
})

test('a legacy running backup carries its elapsed time into a pause and exports the restored state exactly', async () => {
  let now = origin
  const { repo, problem, candidate } = await create(() => now)
  const ready = await repo.prepareRace(candidate.id, problem.id, expected)
  const running = await repo.updateRace(ready.id, ready.revision, { type: 'start' })
  const legacy = await repo.backup()
  legacy.backupFormatVersion = 10
  legacy.databaseSchemaVersion = 10
  delete legacy.data.raceSessions![0].timing
  const target = createRepository(new IDBFactory(), () => now)
  await target.restore(await target.preview(validateBackup(legacy)), { ...keep, applySettings: true })
  const oldRun = (await target.race(running.id))!
  expect(oldRun.timing).toBeUndefined()
  now += 30_123
  const paused = await target.updateRace(oldRun.id, oldRun.revision, { type: 'pause' })
  expect(paused).toMatchObject({ startedAt: origin, status: 'paused', timing: { version: 1, activeMilliseconds: 30_123 } })
  expect(paused.plan).toEqual(oldRun.plan)
  expect(validRace({ ...paused, timing: undefined })).toBe(false)
  expect(validRace({ ...paused, timing: { ...paused.timing!, activeMilliseconds: 30_124 } })).toBe(false)
  expect(validRace({ ...paused, timing: { ...paused.timing!, runStartedAt: origin } })).toBe(false)

  const backup = await target.backup()
  expect(() => validateBackup({ ...backup, backupFormatVersion: 10, databaseSchemaVersion: 10 })).toThrow()
  const restored = createRepository(new IDBFactory(), () => now)
  await restored.restore(await restored.preview(validateBackup(backup)), { ...keep, applySettings: true })
  expect(await restored.race(oldRun.id)).toEqual(paused)
  now += 600_000
  await expect(restored.prepareRace(candidate.id, problem.id, expected)).rejects.toBeInstanceOf(RaceActiveError)
  const discarded = await restored.updateRace(paused.id, paused.revision, { type: 'cancel' })
  expect(discarded.status).toBe('cancelled')
  expect(await restored.updateRace(discarded.id, discarded.revision, { type: 'resume' })).toEqual(discarded)
})

test('backs up active drafts and completed results, retains records on legacy restore, and rejects active conflicts', async () => {
  const { repo, problem, candidate } = await create(() => origin)
  const ready = await repo.prepareRace(candidate.id, problem.id, expected)
  const running = await repo.updateRace(ready.id, 0, { type: 'start' })
  const grading = await repo.updateRace(running.id, running.revision, { type: 'complete' }, origin + 60_000)
  const archived = await repo.updateRace(grading.id, grading.revision, { type: 'grade', text: '', allCorrect: true }, origin + 60_001)
  const second = await repo.prepareRace(candidate.id, problem.id, expected)
  const open = await repo.updateRace(second.id, 0, { type: 'start' })
  const grade = await repo.updateRace(open.id, open.revision, { type: 'complete' }, origin + 100)
  const draft = await repo.updateRace(grade.id, grade.revision, { type: 'draft', text: '3-1' }, origin + 101)
  expect(draft.opponentFastForwarded).toBe(true)
  const envelope = JSON.parse(JSON.stringify(await repo.backup()))
  const legacyArchived = { ...archived, opponentPlanExposed: true }
  envelope.data.raceSessions = envelope.data.raceSessions.map((race: RaceSession) =>
    race.id === archived.id ? legacyArchived : race)
  const other = createRepository(new IDBFactory())
  await other.restore(await other.preview(validateBackup(envelope)), { ...keep, applySettings: true })
  expect((await other.backup()).data).toEqual(envelope.data)
  expect(await other.race(draft.id)).toEqual(draft)
  expect(await other.race(archived.id)).toEqual(legacyArchived)
  await other.restore(await other.preview(validateBackup(fixture)), keep)
  expect(await other.race(draft.id)).toEqual(draft)
  const versioned = structuredClone(envelope)
  versioned.data.raceSessions[0].recordVersion = 5
  expect(() => validateBackup(versioned)).toThrow('지원하지 않는 경쟁 기록 버전')
  const activeConflict = structuredClone(envelope)
  activeConflict.data.raceSessions.find((item: RaceSession) => item.id === draft.id).draft = '1'
  await expect(other.restore(await other.preview(validateBackup(activeConflict)), { ...keep,
    replaceRaceIds: new Set([draft.id]) })).rejects.toThrow('덮어쓸 수 없습니다')
  const third = await create(() => origin)
  await third.repo.prepareRace(third.candidate.id, third.problem.id, expected)
  await expect(third.repo.restore(await third.repo.preview(validateBackup(envelope)), keep)).rejects.toThrow('둘 이상')
  expect(await third.repo.races()).toHaveLength(1)
})
