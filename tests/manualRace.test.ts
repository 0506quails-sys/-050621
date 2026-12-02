import { IDBFactory } from 'fake-indexeddb'
import { expect, test } from 'vitest'
import { buildPersonalization } from '../src/domain/personalization'
import { DIFFICULTIES } from '../src/domain/settings'
import { MANUAL_RACE_VERSION, scoreRace } from '../src/domain/race'
import { MANUAL_SIMULATION_VERSION } from '../src/domain/simulation'
import { recommendTime } from '../src/domain/timeRecommendation'
import { createRepository } from '../src/storage/repository'
import { validateBackup } from '../src/validation/backup'
import { validRace } from '../src/validation/race'

const templateInput = { title: '교과서 연습', subject: '과학', counts: { 하: 2, 중: 2, 상: 1 } }
const timeSource = { mode: 'manual' } as const
const start = 1_825_170_000_000
const keep = { replaceIds: new Set<string>(), applySettings: true }

test('manual races save independent count grading, keep the old template snapshot, and survive backup restore', async () => {
  const repo = createRepository(new IDBFactory(), () => start)
  const template = await repo.addManual(templateInput, 90, timeSource)
  const [candidate] = await repo.generateCandidates(template.id, 90)
  expect(candidate.plan.problemSet).toEqual(template)
  expect(candidate.plan.problemSet).not.toHaveProperty('questions')
  expect(candidate.plan.algorithmVersion).toBe(MANUAL_SIMULATION_VERSION)
  expect(candidate.plan.questions.map(q => [q.number, q.difficulty])).toEqual([
    ['slot-1', '하'], ['slot-2', '하'], ['slot-3', '중'], ['slot-4', '중'], ['slot-5', '상'],
  ])
  const ready = await repo.prepareRace(candidate.id, template.id, 90, 'manual', ' 제2장  ')
  expect(ready.recordVersion).toBe(MANUAL_RACE_VERSION)
  expect(ready.roundMemo).toBe('제2장')
  const active = await repo.updateRace(ready.id, ready.revision, { type: 'start' }, start)
  const edited = await repo.updateManual(template.id, template.revision,
    { ...templateInput, counts: { 하: 1, 중: 1, 상: 0 } }, 120, timeSource)
  expect(edited.revision).toBeGreaterThan(template.revision)
  const grading = await repo.updateRace(active.id, active.revision, { type: 'complete' }, start + 30_000)
  await expect(repo.updateRace(grading.id, grading.revision, { type: 'grade', text: 'slot-1', allCorrect: false }, start + 30_000))
    .rejects.toThrow('난이도별')
  const drafted = await repo.updateRace(grading.id, grading.revision, { type: 'manual-draft', counts: { 하: 2 } }, start + 30_000)
  expect(drafted.manualDraft).toEqual({ 하: 2 })
  expect(await repo.race(drafted.id)).toEqual(drafted)
  await expect(repo.updateRace(drafted.id, drafted.revision, { type: 'manual-grade', counts: { 하: 3, 중: 0, 상: 0 } }, start + 30_000))
    .rejects.toThrow('오답 개수')
  await expect(repo.updateRace(drafted.id, drafted.revision, { type: 'manual-grade', counts: { 하: -1, 중: 0, 상: 0 } }, start + 30_000))
    .rejects.toThrow('오답 개수')
  await expect(repo.updateRace(drafted.id, drafted.revision, { type: 'manual-grade', counts: { 하: 1.5, 중: 0, 상: 0 } }, start + 30_000))
    .rejects.toThrow('오답 개수')
  const finalCounts = { 하: 2, 중: 0, 상: 1 }
  const completed = await repo.updateRace(drafted.id, drafted.revision, { type: 'manual-grade', counts: finalCounts }, start + 31_000)
  expect(completed.manualWrong).toEqual(finalCounts)
  expect(completed.wrong).toBeUndefined()
  expect(completed.plan.problemSet).toEqual(template)
  expect(completed.plan).toEqual(ready.plan)
  expect(completed.result).toEqual(scoreRace(30, 3, ready.plan))
  expect(validRace({ ...completed, wrong: ['slot-1'] })).toBe(false)
  expect(validRace({ ...completed, manualWrong: { 하: 1, 중: 1, 상: 1 } })).toBe(false)

  await expect(repo.prepareRace(candidate.id, template.id, 90)).rejects.toThrow('다시 생성')
  const [updatedCandidate] = await repo.generateCandidates(edited.id, 120)
  expect(updatedCandidate.plan.problemSet).toEqual(edited)
  const reloaded = createRepository(new IDBFactory(), () => start)
  const parsed = validateBackup(JSON.parse(JSON.stringify(await repo.backup())))
  await reloaded.restore(await reloaded.preview(parsed), keep)
  expect(await reloaded.race(completed.id)).toEqual(completed)
  expect(await reloaded.list()).toContainEqual(edited)
})

test('manual count grades provide evidence for difficulty statistics and time recommendations', async () => {
  const repo = createRepository(new IDBFactory(), () => start)
  const template = await repo.addManual(templateInput, 120, timeSource)
  const [candidate] = await repo.generateCandidates(template.id, 120)
  for (const elapsed of [60_000, 90_000, 120_000]) {
    const ready = await repo.prepareRace(candidate.id, template.id, 120)
    const active = await repo.updateRace(ready.id, ready.revision, { type: 'start' }, start)
    const grading = await repo.updateRace(active.id, active.revision, { type: 'complete' }, start + elapsed)
    await repo.updateRace(grading.id, grading.revision, { type: 'manual-grade', counts: { 하: 1, 중: 0, 상: 1 } }, start + elapsed)
  }
  const races = await repo.races()
  const model = buildPersonalization(template.subject, races)
  expect(model.sampleCount).toBe(3)
  expect(DIFFICULTIES.map(level => model.accuracy[level].questions)).toEqual([6, 6, 3])
  expect(DIFFICULTIES.map(level => model.accuracy[level].correct)).toEqual([3, 6, 0])
  expect(recommendTime(template, races)).toMatchObject({ seconds: 90, sampleCount: 3 })
  const creditExpected = races.filter(race => race.result?.outcome === 'win').length * 5
  expect((await repo.rewards()).balance).toBe(creditExpected)
  const saved = await repo.archiveManual(template.id, template.revision)
  expect(saved.archived).toBe(true)
  await expect(repo.prepareRace(candidate.id, template.id, 120)).rejects.toThrow('다시 생성')
})
