import { expect, test } from 'vitest'
import fixture from './fixtures/stage1-algebra-backup.json'
import { sample } from '../src/features/sample'
import { MAX_BACKUP_BYTES, parseBackup, validateBackup } from '../src/validation/backup'

test('accepts the original export from stage 1', () => {
  const contents = new TextEncoder().encode(JSON.stringify(fixture)).buffer
  expect(parseBackup(contents).envelope).toEqual(fixture)
})

test.each([
  [{ appIdentifier: 'another-app' }, 'appIdentifier'],
  [{ backupFormatVersion: 4 }, 'backupFormatVersion'],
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
  expect(() => validateBackup(sample)).toThrow('새 문제 세트')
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
