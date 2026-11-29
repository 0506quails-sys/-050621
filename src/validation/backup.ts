import type { BackupEnvelope, ValidatedBackup } from '../domain/backup'
import { APP_IDENTIFIER } from '../domain/settings'
import { isObject } from './input'
import { isUtc, validProblem, validSettings } from './records'

export const MAX_BACKUP_BYTES = 32 * 1024 * 1024
const MAX_BACKUP_SETS = 10_000

export class BackupValidationError extends Error {}

function invalid(path: string, message: string): never {
  throw new BackupValidationError(`${path} · ${message}`)
}

function fields(value: unknown, keys: readonly string[], path: string) {
  if (!isObject(value)) invalid(path, '필수 데이터 영역을 확인하세요.')
  if (keys.some(key => !Object.hasOwn(value, key))) invalid(path, '필수 필드가 빠져 있습니다. 원본 백업을 선택하세요.')
  if (Object.keys(value).length !== keys.length) invalid(path, '지원하지 않는 필드가 있습니다. 백업을 만든 앱의 버전을 확인하세요.')
  return value
}

// This decoder supports the actually released v1 envelope and its v1 records.
// A later runtime DB version should not change the range accepted by this decoder.
export function validateBackup(raw: unknown): ValidatedBackup {
  if (isObject(raw) && Object.hasOwn(raw, 'schemaVersion') && Object.hasOwn(raw, 'questions') &&
      !Object.hasOwn(raw, 'backupFormatVersion')) {
    throw new BackupValidationError('문제 등록용 JSON입니다. 문제 세트 목록에서 새 문제 세트를 선택해 등록하세요.')
  }
  if (!isObject(raw) || raw.appIdentifier !== APP_IDENTIFIER) {
    invalid('appIdentifier', '풀이 노트에서 내보낸 데이터 백업 JSON을 선택하세요.')
  }
  if (raw.backupFormatVersion !== 1) invalid('backupFormatVersion', '지원하지 않는 백업 버전입니다. 백업을 만든 앱의 버전을 확인하세요.')
  const envelope = fields(raw, [
    'appIdentifier', 'backupFormatVersion', 'databaseSchemaVersion', 'appVersion', 'exportedAt', 'scope', 'data',
  ], '$')
  if (envelope.databaseSchemaVersion !== 1) {
    invalid('databaseSchemaVersion', '이 백업의 데이터 구조 버전은 아직 지원하지 않습니다.')
  }
  if (typeof envelope.appVersion !== 'string' || !envelope.appVersion.trim()) invalid('appVersion', '백업을 만든 앱 버전을 확인하세요.')
  if (!isUtc(envelope.exportedAt)) invalid('exportedAt', '백업 생성 시각이 올바르지 않습니다.')

  const data = fields(envelope.data, ['problemSets', 'appSettings'], 'data')
  if (!Array.isArray(data.problemSets) || data.problemSets.length > MAX_BACKUP_SETS) {
    invalid('data.problemSets', '문제 세트 배열은 최대 10,000개까지 읽을 수 있습니다.')
  }
  if (!Array.isArray(data.appSettings) || data.appSettings.length !== 1 || !validSettings(data.appSettings[0])) {
    invalid('data.appSettings[0]', '설정 레코드가 올바르지 않습니다. 원본 백업의 ID, 버전, 시각과 설정값을 확인하세요.')
  }
  const seen = new Set<string>()
  for (const [index, record] of data.problemSets.entries()) {
    const path = `data.problemSets[${index}]`
    if (!validProblem(record)) invalid(path, '문제 세트가 올바르지 않습니다. 원본 백업의 ID, 날짜, 시간과 문항을 확인하세요.')
    if (seen.has(record.id)) invalid(`${path}.id`, '같은 문제 세트 ID가 백업에 여러 번 있습니다.')
    seen.add(record.id)
  }

  const scope = fields(envelope.scope, ['stores', 'problemSetCount', 'appSettingsCount'], 'scope')
  if (!Array.isArray(scope.stores) || scope.stores.length !== 2 ||
      !scope.stores.includes('problemSets') || !scope.stores.includes('appSettings') ||
      scope.problemSetCount !== data.problemSets.length || scope.appSettingsCount !== data.appSettings.length) {
    invalid('scope', '백업에 표시된 저장 범위와 실제 데이터가 다릅니다. 원본 백업을 선택하세요.')
  }
  return { envelope: envelope as unknown as BackupEnvelope }
}

export function parseBackup(buffer: ArrayBuffer): ValidatedBackup {
  if (buffer.byteLength > MAX_BACKUP_BYTES) throw new BackupValidationError('32 MiB 이하의 백업 파일을 선택하세요.')
  const header = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength))
  if (header[0] === 0x50 && header[1] === 0x4b && [0x03, 0x05, 0x07].includes(header[2])) {
    throw new BackupValidationError('ZIP 파일입니다. 풀이 노트에서 내보낸 데이터 백업 JSON을 선택하세요.')
  }
  let raw: unknown
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer)
    raw = JSON.parse(text)
  } catch {
    throw new BackupValidationError('UTF-8 JSON으로 읽을 수 없습니다. 손상 여부를 확인하고 원본 백업 파일을 선택하세요.')
  }
  return validateBackup(raw)
}
