import { expect, test } from 'vitest'
import type { GoalData } from '../src/domain/goals'
import { BACKUP_VERSION } from '../src/domain/settings'
import fixture from './fixtures/stage1-algebra-backup.json'
import { sample } from '../src/features/sample'
import { MAX_BACKUP_BYTES, parseBackup, validateBackup } from '../src/validation/backup'

test('accepts the original export from stage 1', () => {
  const contents = new TextEncoder().encode(JSON.stringify(fixture)).buffer
  expect(parseBackup(contents).envelope).toEqual(fixture)
})

test.each([
  [{ appIdentifier: 'another-app' }, 'appIdentifier'],
  [{ backupFormatVersion: BACKUP_VERSION + 1 }, 'backupFormatVersion'],
  [{ databaseSchemaVersion: 2 }, 'databaseSchemaVersion'],
  [{ exportedAt: '2026-02-30T00:00:00.000Z' }, 'exportedAt'],
  [{ data: undefined }, 'data'],
  [{ metadata: 'future field' }, '지원하지 않는 필드'],
  [{ scope: { ...fixture.scope, problemSetCount: 7 } }, 'scope'],
])('rejects incompatible metadata %j', (patch, message) => {
  expect(() => validateBackup({ ...fixture, ...patch })).toThrow(message)
})

test('distinguishes broken JSON, a renamed ZIP, registration JSON and file size', () => {
  expect(() => parseBackup(new TextEncoder().encode('{oops').buffer)).toThrow('UTF-8 JSON')
  expect(() => parseBackup(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0xFF]).buffer)).toThrow('ZIP 파일')
  expect(() => parseBackup(new ArrayBuffer(MAX_BACKUP_BYTES + 1))).toThrow('32 MiB')
  expect(() => validateBackup(sample)).toThrow('분석 JSON 등록')
})

test('rejects duplicate IDs and excessive set counts', () => {
  const [record] = fixture.data.problemSets
  const duplicate = { ...fixture, data: { ...fixture.data, problemSets: [record, record] } }
  expect(() => validateBackup(duplicate)).toThrow('data.problemSets[1].id')
  expect(() => validateBackup({ ...fixture, data: { ...fixture.data, problemSets: Array(10_001).fill(record) } })).toThrow('10,000')
})

test.each([
  { recordVersion: 2 },
  { defaultExpectedSeconds: Infinity },
  { defaultExpectedSeconds: 0 },
  { id: ' ' },
  { updatedAt: '2000-01-01T00:00:00.000Z' },
  { questions: [{ number: '1', difficulty: '중', concepts: [] }, { number: '1', difficulty: '하', concepts: [] }] },
  { questions: [{ number: '1', difficulty: '최상', concepts: [] }] },
])('rejects entire backup for bad problem data %j', patch => {
  const backup = structuredClone(fixture)
  Object.assign(backup.data.problemSets[0], patch)
  expect(() => validateBackup(backup)).toThrow('data.problemSets[0]')
})

test('rejects bad settings and extra data even when settings are not requested', () => {
  const backup = structuredClone(fixture)
  backup.data.appSettings[0].initialSettings.difficulty.하.correctProbability = 2
  expect(() => validateBackup(backup)).toThrow('data.appSettings[0]')
  expect(() => validateBackup({ ...fixture, data: { ...fixture.data, raceSessions: [] } })).toThrow('지원하지 않는 필드')
  expect(() => validateBackup({ ...fixture, data: { ...fixture.data, appSettings: [] } })).toThrow('data.appSettings[0]')
})

const firstDay = Date.parse('2026-02-01T12:00:00+09:00')
const editDay = Date.parse('2026-02-02T12:00:00+09:00')
const goalData: GoalData = {
  goals: [{ id: 'morning-study', title: '아침 공부', startDate: '2026-02-01', endDate: '2026-02-06',
    timeZone: 'Asia/Seoul', weekdays: [4], addedDates: [], excludedDates: [], scheduledDates: ['2026-02-01', '2026-02-04'], opponentName: '참새',
    status: 'active', ruleVersion: 1, createdAt: firstDay, updatedAt: editDay, revision: 1 }],
  goalChecks: [{ goalId: 'morning-study', date: '2026-02-01', completed: true, updatedAt: firstDay }],
  goalScheduleChanges: [{ id: 'edit-1', goalId: 'morning-study', effectiveDate: '2026-02-02',
    previousDates: ['2026-02-01', '2026-02-06'], nextDates: ['2026-02-01', '2026-02-04'], updatedAt: editDay }],
}

function goalsEnvelope(data: GoalData) {
  return {
    ...fixture,
    backupFormatVersion: 5,
    databaseSchemaVersion: 5,
    scope: { ...fixture.scope,
      stores: [...fixture.scope.stores, 'raceSessions', 'opponentCandidates', 'rewards',
        'goals', 'goalChecks', 'goalScheduleChanges'],
      raceSessionCount: 0, opponentCandidateCount: 0, rewardRecordCount: 0,
      goalCount: data.goals.length, goalCheckCount: data.goalChecks.length,
      goalScheduleChangeCount: data.goalScheduleChanges.length },
    data: { ...fixture.data, raceSessions: [], opponentCandidates: [], rewards: [], ...data },
  }
}

test('accepts long-term goals, check history and future schedule changes in a v5 backup', () => {
  const backup = goalsEnvelope(goalData)
  const contents = new TextEncoder().encode(JSON.stringify(backup)).buffer
  expect(parseBackup(contents).envelope).toEqual(backup)
  expect(() => validateBackup({ ...backup, scope: { ...backup.scope, goalCheckCount: 0 } })).toThrow('scope')
})

test.each<[string, (data: GoalData) => void]>([
  ['invalid goal date', data => { data.goals[0].startDate = '2026-02-30' }],
  ['invalid time zone', data => { Object.assign(data.goals[0], { timeZone: 'UTC' }) }],
  ['duplicate goal ID', data => { data.goals.push(structuredClone(data.goals[0])) }],
  ['duplicate scheduled date', data => { data.goals[0].scheduledDates.push('2026-02-04') }],
  ['duplicate compound check key', data => { data.goalChecks.push({ ...data.goalChecks[0], completed: false }) }],
  ['orphan check', data => { data.goalChecks[0].goalId = 'missing' }],
  ['check on a rest day', data => { data.goalChecks[0].date = '2026-02-02' }],
  ['orphan schedule change', data => { data.goalScheduleChanges[0].goalId = 'missing' }],
  ['schedule change modifying a protected date', data => { data.goalScheduleChanges[0].previousDates.shift() }],
])('rejects a v5 backup with %s', (_case, corrupt) => {
  const data = structuredClone(goalData)
  corrupt(data)
  expect(() => validateBackup(goalsEnvelope(data))).toThrow(/data\.(?:goals|goalChecks|goalScheduleChanges)/)
})
