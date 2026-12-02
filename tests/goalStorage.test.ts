import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { expect, test, vi } from 'vitest'
import { createRepository, DB_NAME } from '../src/storage/repository'
import { goalMetrics } from '../src/domain/goals'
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
  await expect(a.editGoal(current, current.title, edit, monday)).rejects.toThrow('다른 화면')
  now++
  await expect(a.checkGoal(cancelled, monday, true)).rejects.toThrow('날짜가 바뀌었어요')
  await expect(a.editGoal(cancelled, cancelled.title, edit, monday)).rejects.toThrow('날짜가 바뀌었어요')
  await a.editGoal(cancelled, cancelled.title, edit, tuesday)
  const changed = await a.goalData()
  expect(changed.goals[0].scheduledDates).toEqual([monday, tuesday, wednesday])
  expect(changed.goalChecks).toEqual([{ goalId: goal.id, date: monday, completed: false, updatedAt: beforeMidnight }])
  expect(changed.goalScheduleChanges[0]).toMatchObject({ previousDates: [monday, tuesday, wednesday], nextDates: [monday, tuesday, wednesday] })
  await b.editGoal(changed.goals[0], changed.goals[0].title, { ...edit, addedDates: [end] }, tuesday)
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
    await expect(repo.editGoal(goal, '새 제목', { ...schedule, weekdays: [], addedDates: [end] }, monday))
      .rejects.toMatchObject({ name: 'QuotaExceededError' })
  } finally { fault.mockRestore() }
  expect(await repo.goalData()).toEqual(before)
})

test('renames goals atomically with their valid future schedule and preserves existing checks', async () => {
  let now = beforeMidnight
  const db = new IDBFactory()
  const repo = createRepository(db, () => now)
  const other = createRepository(db, () => now)
  const created = await repo.createGoal('가상 목표', schedule)
  await repo.checkGoal(created, monday, true)
  now++
  const before = await repo.goalData()
  const current = before.goals[0]
  const edits = { ...schedule, weekdays: [], addedDates: [end] }
  await expect(repo.editGoal(current, '바뀐 목표', { ...edits, endDate: '2026-11-29' }, tuesday)).rejects.toThrow()
  await repo.editGoal(current, ' 바뀐 목표 ', edits, tuesday)
  const after = await repo.goalData()
  expect(after.goals[0]).toMatchObject({
    revision: current.revision + 1, title: '바뀐 목표', scheduledDates: [monday, tuesday, end],
  })
  expect(after.goalChecks).toEqual(before.goalChecks)
  expect(after.goalScheduleChanges[0]).toMatchObject({
    previousTitle: '가상 목표', nextTitle: '바뀐 목표', effectiveDate: tuesday,
    previousDates: [monday, tuesday, wednesday], nextDates: [monday, tuesday, end],
  })
  await expect(other.deleteGoal(current)).rejects.toThrow('다른 화면')
  expect(await other.goalData()).toEqual(after)
})

test('soft deletion and explicit restore are guarded, preserve records, and survive legacy and repeated backups', async () => {
  let now = beforeMidnight - 200
  const db = new IDBFactory()
  const repo = createRepository(db, () => now)
  const otherTab = createRepository(db, () => now)
  const sourceGoal = await repo.createGoal('지울 목표', schedule)
  await repo.checkGoal(sourceGoal, monday, true)
  const active = (await repo.goalData()).goals[0]
  const oldExport = await repo.backup()
  oldExport.backupFormatVersion = oldExport.databaseSchemaVersion = 8
  const oldBackup = validateBackup(oldExport)
  now++
  const concurrent = await Promise.allSettled([repo.deleteGoal(active), otherTab.deleteGoal(active)])
  expect(concurrent.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  const deletion = await repo.goalData()
  expect(deletion.goals[0]).toMatchObject({ id: active.id, deletedAt: now, revision: active.revision + 1 })
  expect(deletion.goalChecks).toEqual(oldExport.data.goalChecks)
  await expect(repo.checkGoal(deletion.goals[0], monday, false)).rejects.toThrow('오늘 실천할 일정')
  const deleted = validateBackup(await repo.backup())
  expect(() => validateBackup({ ...deleted.envelope, backupFormatVersion: 8, databaseSchemaVersion: 8 })).toThrow('data.goals')

  for (const payload of [oldBackup, deleted, oldBackup]) await repo.restore(await repo.preview(payload), keep)
  expect(await repo.goalData()).toEqual(deletion)
  const target = createRepository(new IDBFactory(), () => now)
  await target.restore(await target.preview(deleted), keep)
  expect(await target.goalData()).toEqual(deletion)

  now++
  await target.restoreGoal(deletion.goals[0])
  const restored = await target.goalData()
  expect(restored.goals[0]).not.toHaveProperty('deletedAt')
  expect(restored.goals[0]).toMatchObject({ id: active.id, restoredAt: now, status: 'active' })
  expect(restored.goalChecks).toEqual(deletion.goalChecks)
  await target.restore(await target.preview(deleted), keep)
  expect(await target.goalData()).toEqual(restored)
  await expect(target.restoreGoal(deletion.goals[0])).rejects.toThrow('다른 화면')

  // A delete, restore and later delete can share the same wall-clock millisecond.
  const sameTickTarget = createRepository(new IDBFactory(), () => now)
  await sameTickTarget.restore(await sameTickTarget.preview(validateBackup(await target.backup())), keep)
  await target.deleteGoal(restored.goals[0])
  const deletedAgain = validateBackup(await target.backup())
  await sameTickTarget.restore(await sameTickTarget.preview(deletedAgain), keep)
  const sameTickResult = (await sameTickTarget.goalData()).goals[0]
  expect(sameTickResult).toMatchObject({ deletedAt: now, restoredAt: now, lifecycleRevision: restored.goals[0].revision + 1 })
  expect((await sameTickTarget.preview(deletedAgain)).goalDeletions).toHaveLength(0)
})

test('a newly imported deletion keeps this profile’s schedule and completed checks', async () => {
  let now = beforeMidnight - 500
  const source = createRepository(new IDBFactory(), () => now)
  const goal = await source.createGoal('삭제할 목표', schedule)
  const before = validateBackup(await source.backup())
  const target = createRepository(new IDBFactory(), () => now)
  await target.restore(await target.preview(before), keep)
  await target.checkGoal(goal, monday, true)
  await target.editGoal((await target.goalData()).goals[0], '이 기기의 이름', { ...schedule, endDate: wednesday }, monday)
  now++
  await source.deleteGoal(goal)
  const deletion = validateBackup(await source.backup())
  const local = await target.goalData()
  const plan = await target.preview(deletion)
  expect(plan.goalDeletions).toHaveLength(1)
  await expect(target.restore(plan, keep)).resolves.toMatchObject({ kind: 'complete', result: { goals: { deleted: 1 } } })
  const after = await target.goalData()
  expect(after.goals[0]).toMatchObject({ title: '이 기기의 이름', endDate: wednesday, deletedAt: now })
  expect(after.goalChecks).toEqual(local.goalChecks)
  expect(after.goalScheduleChanges).toEqual(local.goalScheduleChanges)
  expect((await target.preview(deletion)).goalDeletions).toHaveLength(0)
})

test('a previously archived goal can be renamed and undeleted without resuming the plan', async () => {
  let now = beforeMidnight
  const repo = createRepository(new IDBFactory(), () => now)
  const goal = await repo.createGoal('보관 예시', schedule)
  await repo.archiveGoal(goal)
  now++
  const archived = (await repo.goalData()).goals[0]
  await repo.editGoal(archived, '보관 예시 2', schedule, tuesday)
  await repo.deleteGoal((await repo.goalData()).goals[0])
  await repo.restoreGoal((await repo.goalData()).goals[0])
  const data = await repo.goalData()
  expect(data.goals[0]).toMatchObject({ id: goal.id, title: '보관 예시 2', archivedOn: monday, status: 'archived' })
  expect(data.goals[0]).not.toHaveProperty('deletedAt')
  expect(data.goalScheduleChanges[0]).toMatchObject({ previousTitle: goal.title, nextTitle: '보관 예시 2' })
  expect(validateBackup(await repo.backup()).envelope.data.goals).toEqual(data.goals)
})

test('reactivates a v8 archived goal at the reported Seoul time and preserves the real check history', async () => {
  let now = Date.parse('2026-12-01T23:40:00+09:00')
  const source = createRepository(new IDBFactory(), () => now)
  const active = await source.createGoal('보관 목표 재현', schedule)
  await source.checkGoal(active, tuesday, true)
  await source.archiveGoal((await source.goalData()).goals[0])
  const backup = await source.backup()
  backup.backupFormatVersion = backup.databaseSchemaVersion = 8
  const payload = validateBackup(backup)

  const [saved] = payload.envelope.data.goals!
  for (const patch of [{ status: 'false' }, { status: null }, { archivedOn: null }, { status: 'active' }, { archivedAt: now }]) {
    const invalid = { ...backup, data: { ...backup.data, goals: [{ ...saved, ...patch }] } }
    expect(() => validateBackup(invalid)).toThrow('data.goals')
  }

  now = Date.parse('2026-12-02T23:40:00+09:00')
  const factory = new IDBFactory()
  const first = createRepository(factory, () => now)
  const other = createRepository(factory, () => now)
  await first.restore(await first.preview(payload), keep)
  const migrated = await first.goalData()
  const [archived] = migrated.goals
  expect(archived).toMatchObject({ id: active.id, status: 'archived', archivedOn: tuesday })
  await expect(first.checkGoal(archived, wednesday, true)).rejects.toThrow('오늘 실천할 일정')
  const competing = await Promise.allSettled([first.reactivateGoal(archived), other.reactivateGoal(archived)])
  expect(competing.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected'])
  const current = await first.goalData()
  const [reactivated] = current.goals
  expect(reactivated).toMatchObject({ id: archived.id, status: 'active', revision: archived.revision + 1 })
  expect(reactivated).not.toHaveProperty('archivedOn')
  expect(reactivated.scheduledDates).toEqual(archived.scheduledDates)
  expect(current.goalChecks).toEqual(migrated.goalChecks)
  await first.checkGoal(reactivated, wednesday, true)
  await first.restore(await first.preview(payload), keep)
  const reopened = await other.goalData()
  expect(reopened.goals[0].status).toBe('active')
  expect(reopened.goalChecks).toEqual(expect.arrayContaining([
    { goalId: active.id, date: tuesday, completed: true, updatedAt: migrated.goalChecks[0].updatedAt },
    { goalId: active.id, date: wednesday, completed: true, updatedAt: now },
  ]))
  expect(reopened.goalChecks).toHaveLength(2)
  await other.checkGoal(reopened.goals[0], wednesday, false)
  const cancelled = await first.goalData()
  expect(cancelled.goalChecks.find(check => check.date === wednesday)?.completed).toBe(false)
})

test('deleted goals require restoration and expired goals still show their original period after reactivation', async () => {
  let now = beforeMidnight
  const repo = createRepository(new IDBFactory(), () => now)
  const created = await repo.createGoal('이미 지난 목표', schedule)
  await repo.archiveGoal(created)
  await repo.deleteGoal((await repo.goalData()).goals[0])
  const deleted = (await repo.goalData()).goals[0]
  await expect(repo.reactivateGoal(deleted)).rejects.toThrow('먼저 복원')
  await repo.restoreGoal(deleted)
  now = Date.parse('2026-12-07T00:00:01+09:00')
  await repo.reactivateGoal((await repo.goalData()).goals[0])
  const { goals: [reactivated], goalChecks } = await repo.goalData()
  expect(reactivated.status).toBe('active')
  expect(goalChecks).toEqual([])
  expect(goalMetrics(reactivated, goalChecks, '2026-12-07')).toMatchObject({ periodEnded: true, progress: 100, score: 0 })
})
