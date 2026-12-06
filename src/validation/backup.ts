import type { BackupEnvelope, ValidatedBackup } from '../domain/backup'
import { CREATURES } from '../domain/ecosystem'
import { isActive, MANUAL_RACE_VERSION, RACE_VERSION } from '../domain/race'
import { validCandidate, validRace } from './race'
import { APP_IDENTIFIER } from '../domain/settings'
import { isObject } from './input'
import { REWARDS } from '../domain/rewards'
import { validCreature, validCreatureLedger, validRewards } from './rewards'
import { validGoalData } from './goals'
import { isUtc, validProblem, validSettings } from './records'

export const MAX_BACKUP_BYTES = 32 * 1024 * 1024
const MAX_BACKUP_SETS = 10_000
const MAX_BACKUP_RACES = 10_000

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

export function validateBackup(raw: unknown): ValidatedBackup {
  if (isObject(raw) && Object.hasOwn(raw, 'schemaVersion') && Object.hasOwn(raw, 'questions') &&
      !Object.hasOwn(raw, 'backupFormatVersion')) {
    throw new BackupValidationError('문제 등록용 JSON입니다. 문제 세트 목록에서 분석 JSON 등록을 선택하세요.')
  }
  if (!isObject(raw) || raw.appIdentifier !== APP_IDENTIFIER) {
    invalid('appIdentifier', '풀이 노트에서 내보낸 데이터 백업 JSON을 선택하세요.')
  }
  const version = raw.backupFormatVersion
  if (version !== 1 && version !== 2 && version !== 3 && version !== 4 && version !== 5 &&
      version !== 6 && version !== 7 && version !== 8 && version !== 9 && version !== 10 && version !== 11) {
    invalid('backupFormatVersion', '지원하지 않는 백업 버전입니다. 백업을 만든 앱의 버전을 확인하세요.')
  }
  const envelope = fields(raw, [
    'appIdentifier', 'backupFormatVersion', 'databaseSchemaVersion', 'appVersion', 'exportedAt', 'scope', 'data',
  ], '$')
  if (envelope.databaseSchemaVersion !== version) {
    invalid('databaseSchemaVersion', '이 백업의 데이터 구조 버전은 아직 지원하지 않습니다.')
  }
  if (typeof envelope.appVersion !== 'string' || !envelope.appVersion.trim()) invalid('appVersion', '백업을 만든 앱 버전을 확인하세요.')
  if (!isUtc(envelope.exportedAt)) invalid('exportedAt', '백업 생성 시각이 올바르지 않습니다.')

  const stores = ['problemSets', 'appSettings']
  if (version >= 2) stores.push('raceSessions')
  if (version >= 3) stores.push('opponentCandidates')
  if (version >= 4) stores.push(REWARDS)
  if (version >= 5) stores.push('goals', 'goalChecks', 'goalScheduleChanges')
  if (version >= 6) stores.push(CREATURES)
  const data = fields(envelope.data, stores, 'data')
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
    if (version < 8 && record.sourceType !== undefined) invalid(path, '등록 방식을 기록한 문제 세트는 백업 v8 이상에서 읽을 수 있습니다.')
    if (seen.has(record.id)) invalid(`${path}.id`, '같은 문제 세트 ID가 백업에 여러 번 있습니다.')
    seen.add(record.id)
  }

  if (version >= 2) {
    if (!Array.isArray(data.raceSessions) || data.raceSessions.length > MAX_BACKUP_RACES) {
      invalid('data.raceSessions', '경쟁 기록 배열은 최대 10,000개까지 읽을 수 있습니다.')
    }
    const raceIds = new Set<string>()
    let active = 0
    for (const [index, race] of data.raceSessions.entries()) {
      const path = `data.raceSessions[${index}]`
      if (isObject(race) && race.recordVersion !== 1 && !(version >= 3 && race.recordVersion === RACE_VERSION) &&
        !(version >= 8 && race.recordVersion === MANUAL_RACE_VERSION)) invalid(path, '지원하지 않는 경쟁 기록 버전입니다.')
      if (!validRace(race)) invalid(path, '저장된 경쟁 계획, 상태 또는 결과가 올바르지 않습니다.')
      if (version < 11 && (race.status === 'paused' || Object.hasOwn(race, 'timing'))) {
        invalid(path, '일시정지와 실행 시간 기록은 백업 v11 이상에서 읽을 수 있습니다.')
      }
      if (version < 8 && race.plan.problemSet.sourceType !== undefined) invalid(path, '등록 방식을 기록한 경쟁은 백업 v8 이상에서 읽을 수 있습니다.')
      if (raceIds.has(race.id)) invalid(path, '같은 경쟁 ID가 백업에 여러 번 있습니다.')
      raceIds.add(race.id)
      if (isActive(race.status) && ++active > 1) invalid(path, '백업에 활성 경쟁이 둘 이상 있습니다.')
    }
  }
  if (version >= 3) {
    if (!Array.isArray(data.opponentCandidates) || data.opponentCandidates.length > 10_000) {
      invalid('data.opponentCandidates', '후보 배열은 최대 10,000개까지 읽을 수 있습니다.')
    }
    const ids = new Set<string>()
    for (const [index, candidate] of data.opponentCandidates.entries()) {
      const path = `data.opponentCandidates[${index}]`
      if (!validCandidate(candidate)) invalid(path, '저장된 후보 계획 또는 개인화 모델이 올바르지 않습니다.')
      if (version < 8 && candidate.plan.problemSet.sourceType !== undefined) invalid(path, '등록 방식을 기록한 상대 후보는 백업 v8 이상에서 읽을 수 있습니다.')
      if (ids.has(candidate.id)) invalid(path, '같은 상대 후보 ID가 백업에 여러 번 있습니다.')
      ids.add(candidate.id)
    }
  }
  if (version >= 4) {
    if (!validRewards(data.rewards, data.raceSessions as BackupEnvelope['data']['raceSessions'])) {
      invalid('data.rewards', '보상 기록, 적립 ID 또는 교환 잔액이 올바르지 않습니다.')
    }
    if (version < 6 && data.rewards.some(record => record.kind === 'creature')) {
      invalid('data.rewards', '생태계 분양 기록은 백업 v6에서 읽을 수 있습니다.')
    }
    if (version === 6 && data.rewards.some(record => record.kind === 'creature' && record.catalogVersion !== undefined)) {
      invalid('data.rewards', '확장 카탈로그로 구매한 내역은 백업 v7 이상에서 읽을 수 있습니다.')
    }
    if (version >= 6 && (!Array.isArray(data.creatures) || !data.creatures.every(validCreature) ||
      !validCreatureLedger(data.creatures, data.rewards))) {
      invalid('data.creatures', '생물과 분양 포인트 기록이 일치하지 않습니다.')
    }
  }
  if (version >= 5) {
    if (!validGoalData(data)) invalid('data.goals', '장기 목표, 실천 체크 또는 일정 변경 이력이 올바르지 않습니다.')
    if (version < 10 && data.goalChecks.some(check => ['completedAt', 'completionKind', 'history'].some(field => Object.hasOwn(check, field)))) {
      invalid('data.goalChecks', '실제 완료 시각과 체크 이력은 백업 v10 이상에서 읽을 수 있습니다.')
    }
    if (version < 9 && (data.goals.some(goal => goal.deletedAt !== undefined || goal.restoredAt !== undefined) ||
      data.goalScheduleChanges.some(change => change.previousTitle !== undefined))) {
      invalid('data.goals', '목표의 삭제·복원 상태와 이름 변경 이력은 백업 v9 이상에서 읽을 수 있습니다.')
    }
  }
  const counts = ['stores', 'problemSetCount', 'appSettingsCount']
  if (version >= 2) counts.push('raceSessionCount')
  if (version >= 3) counts.push('opponentCandidateCount')
  if (version >= 4) counts.push('rewardRecordCount')
  if (version >= 5) counts.push('goalCount', 'goalCheckCount', 'goalScheduleChangeCount')
  if (version >= 6) counts.push('creatureCount')
  const scope = fields(envelope.scope, counts, 'scope')
  if (!Array.isArray(scope.stores) || scope.stores.length !== stores.length ||
      !stores.every(store => (scope.stores as unknown[]).includes(store)) ||
      scope.problemSetCount !== data.problemSets.length || scope.appSettingsCount !== data.appSettings.length ||
      (version >= 2 && scope.raceSessionCount !== (data.raceSessions as unknown[]).length) ||
      (version >= 3 && scope.opponentCandidateCount !== (data.opponentCandidates as unknown[]).length) ||
      (version >= 4 && scope.rewardRecordCount !== (data.rewards as unknown[]).length) ||
      (version >= 5 && (scope.goalCount !== (data.goals as unknown[]).length ||
        scope.goalCheckCount !== (data.goalChecks as unknown[]).length ||
        scope.goalScheduleChangeCount !== (data.goalScheduleChanges as unknown[]).length)) ||
      (version >= 6 && scope.creatureCount !== (data.creatures as unknown[]).length)) {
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
