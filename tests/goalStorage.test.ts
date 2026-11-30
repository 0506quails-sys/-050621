import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { expect, test, vi } from 'vitest'
import { createRepository, DB_NAME } from '../src/storage/repository'
import { validateBackup } from '../src/validation/backup'
import fixture from './fixtures/stage1-algebra-backup.json'

const monday = '2026-11-30'
const tuesday = '2026-12-01'
const wednesday = '2026-12-02'
const end = '2026-12-04'
const beforeMidnight = Date.parse('2026-11-30T14:59:59.999Z')
const schedule = { startDate: monday, endDate: end, weekdays: [1, 2, 3], addedDates: [], excludedDates: [] }
const keep = { replaceIds: new Set<string>(), applySettings: false }

test('protects today-only checks at Seoul midnight and serializes stale edits and double clicks', async () => {
  let now = beforeMidnight
  const db = new IDBFactory()
  const a = createRepository(db, () => now)
  const b = createRepository(db, () => now)
  const goal = await a.createGoal('가상 목표', schedule)
  expect(goal.opponentName).not.toBe('')
  const both = await Promise.allSettled([a.checkGoal(goal, monday, true), b.checkGoal(goal, monday, true)])
  expect(both.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect((await a.goalData()).goalChecks).toEqual([{ goalId: goal.id, date: monday, completed: true, updatedAt: now }])
  const current = (await a.goalData()).goals[0]
  expect(current.opponentName).toBe(goal.opponentName)
  await b.checkGoal(current, monday, false)
  const cancelled = (await b.goalData()).goals[0]
  const edit = { ...schedule, weekdays: [], addedDates: [wednesday] }
  await expect(a.editGoalSchedule(current, edit, monday)).rejects.toThrow('다른 화면')
  now++
  await expect(a.checkGoal(cancelled, monday, true)).rejects.toThrow('날짜가 바뀌었어요')
  await expect(a.editGoalSchedule(cancelled, edit, monday)).rejects.toThrow('날짜가 바뀌었어요')
  await a.editGoalSchedule(cancelled, edit, tuesday)
  const changed = await a.goalData()
  expect(changed.goals[0].scheduledDates).toEqual([monday, tuesday, wednesday])
  expect(changed.goalChecks).toEqual([{ goalId: goal.id, date: monday, completed: false, updatedAt: beforeMidnight }])
  expect(changed.goalScheduleChanges[0]).toMatchObject({ previousDates: [monday, tuesday, wednesday], nextDates: [monday, tuesday, wednesday] })
  await b.editGoalSchedule(changed.goals[0], { ...edit, addedDates: [end] }, tuesday)
  expect((await a.goalData()).goalScheduleChanges).toContainEqual(expect.objectContaining({
    effectiveDate: tuesday, previousDates: [monday, tuesday, wednesday], nextDates: [monday, tuesday, end],
  }))
})

test('v4 migration preserves the existing database and older backups never remove goal data', async () => {
  const db = new IDBFactory()
  await new Promise<void>((resolve, reject) => {
    const open = db.open(DB_NAME, 4)
    open.onupgradeneeded = () => {
      const existing = open.result
      existing.createObjectStore('problemSets', { keyPath: 'id' }).add(fixture.data.problemSets[0])
      existing.createObjectStore('appSettings', { keyPath: 'id' }).add(fixture.data.appSettings[0])
      existing.createObjectStore('raceSessions', { keyPath: 'id' }).createIndex('active', 'activeKey', { unique: true })
      existing.createObjectStore('opponentCandidates', { keyPath: 'id' })
      existing.createObjectStore('rewards', { keyPath: 'id' })
    }
    open.onerror = () => reject(open.error)
    open.onsuccess = () => { open.result.close(); resolve() }
  })
  const repo = createRepository(db, () => beforeMidnight)
  const goal = await repo.createGoal('기존 문제집과 별도 목표', schedule)
  await repo.checkGoal(goal, monday, true)
  const initial = await repo.backup()
  expect(initial.data.problemSets).toEqual(fixture.data.problemSets)
  const legacy = validateBackup(fixture)
  await repo.restore(await repo.preview(legacy), keep)
  expect((await repo.backup()).data).toEqual(initial.data)
})

test('failed history storage rolls back the future schedule mutation', async () => {
  const repo = createRepository(new IDBFactory(), () => beforeMidnight)
  const goal = await repo.createGoal('가상 목표', schedule)
  const before = await repo.goalData()
  const add = IDBObjectStore.prototype.add
  const fault = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, ...args) {
    if (this.name === 'goalScheduleChanges') throw new DOMException('Fake quota', 'QuotaExceededError')
    return add.apply(this, args)
  })
  try {
    await expect(repo.editGoalSchedule(goal, { ...schedule, weekdays: [], addedDates: [end] }, monday))
      .rejects.toMatchObject({ name: 'QuotaExceededError' })
  } finally { fault.mockRestore() }
  expect(await repo.goalData()).toEqual(before)
})
