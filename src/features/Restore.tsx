import { isActive } from '../domain/race'
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { sameStoredValue, type RestorePlan, type RestoreResult } from '../domain/backup'
import { storageMessage, type RestoreRepository } from '../storage/repository'
import { BackupValidationError, MAX_BACKUP_BYTES, parseBackup } from '../validation/backup'
import { localTime, RestoreConflict } from './RestoreConflict'

const CONFLICTS_PER_PAGE = 12

type Phase = 'idle' | 'reading' | 'validating' | 'ready' | 'confirming' | 'restoring' | 'completed' | 'failed'

export function Restore({ repository, onExport, exporting, onRestored, beginWrite, endWrite, available, onDirtyChange }: {
  repository: RestoreRepository
  onExport: () => void
  exporting: boolean
  onRestored: () => void
  beginWrite: () => boolean
  endWrite: () => void
  available: boolean
  onDirtyChange?: (dirty: boolean) => void
}) {
  const [phase, setPhase] = useState<Phase>('idle')
  const [filename, setFilename] = useState('')
  const [plan, setPlan] = useState<RestorePlan>()
  const [conflictPage, setConflictPage] = useState(0)
  const [replaceRaceIds, setReplaceRaceIds] = useState(new Set<string>())
  const [replaceIds, setReplaceIds] = useState(new Set<string>())
  const [applySettings, setApplySettings] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<RestoreResult>()
  const sequence = useRef(0)
  const running = useRef(false)
  const confirmation = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    onDirtyChange?.(Boolean(plan) || ['reading', 'validating', 'ready', 'confirming', 'restoring'].includes(phase))
  }, [onDirtyChange, phase, plan])

  function resetChoices() {
    setConflictPage(0)
    setReplaceIds(new Set())
    setReplaceRaceIds(new Set())
    setApplySettings(false)
  }

  function discard() {
    sequence.current++
    resetChoices()
    setPlan(undefined)
    setResult(undefined)
    setError('')
    setFilename('')
    setPhase('idle')
  }

  async function select(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || running.current) return
    discard()
    const ticket = sequence.current
    setFilename(file.name)
    setPhase('reading')
    try {
      if (file.size > MAX_BACKUP_BYTES) throw new BackupValidationError('32 MiB 이하의 백업 파일을 선택하세요.')
      const buffer = await file.arrayBuffer()
      if (sequence.current !== ticket) return
      setPhase('validating')
      const next = await repository.preview(parseBackup(buffer))
      if (sequence.current !== ticket) return
      setPlan(next)
      setPhase('ready')
    } catch (cause) {
      if (sequence.current !== ticket) return
      setError(cause instanceof BackupValidationError ? cause.message :
        cause instanceof DOMException && (cause.name === 'NotReadableError' || cause.name === 'NotFoundError')
          ? '파일을 읽을 수 없습니다. 기기에서 파일을 열 수 있는지 확인하고 다시 선택하세요.'
          : storageMessage(cause))
      setPhase('failed')
    }
  }

  async function restore() {
    if (!plan || running.current || phase !== 'confirming') return
    if (!beginWrite()) return
    running.current = true
    setError('')
    setPhase('restoring')
    try {
      const outcome = await repository.restore(plan, { replaceIds, replaceRaceIds, applySettings })
      if (outcome.kind === 'stale') {
        setPlan(outcome.plan)
        resetChoices()
        setError('미리보기 이후 현재 데이터가 바뀌었습니다. 갱신된 내용과 선택을 다시 확인하세요.')
        setPhase('ready')
        return
      }
      setPlan(undefined)
      setResult(outcome.result)
      setPhase('completed')
      onRestored()
    } catch (cause) {
      setError(cause instanceof Error && !(cause instanceof DOMException) ? cause.message : storageMessage(cause))
      setPhase('failed')
    } finally {
      running.current = false
      endWrite()
    }
  }

  const busy = phase === 'restoring'
  const confirming = phase === 'confirming'
  const firstConflict = conflictPage * CONFLICTS_PER_PAGE
  const lastConflict = Math.min(firstConflict + CONFLICTS_PER_PAGE, plan?.conflicts.length ?? 0)
  const changeSettings = plan && !sameStoredValue(plan.snapshot.appSettings, plan.backup.envelope.data.appSettings)

  return <>
    <h1>백업·복원</h1>
    <section className="panel" aria-labelledby="export-title">
      <h2 id="export-title">현재 데이터 백업</h2>
      <button type="button" disabled={exporting || busy} onClick={onExport}>
        {exporting ? '내보내는 중…' : '백업 내보내기'}
      </button>
    </section>
    <section className="panel" aria-labelledby="restore-title">
      <h2 id="restore-title">백업 파일 복원</h2>
      <p>풀이 노트에서 내보낸 데이터 백업 JSON을 선택하세요. 파일을 선택하면 먼저 미리보기를 표시합니다.</p>
      <label className="file-button">백업 JSON 파일 선택
        <input type="file" accept=".json,application/json" disabled={busy || !available} onChange={select} />
      </label>
      {filename && <p className="muted">{filename}</p>}
      {phase === 'reading' && <p role="status">파일 읽는 중…</p>}
      {phase === 'validating' && <p role="status">백업 검증 중…</p>}
      {busy && <p role="status">복원 중…</p>}
      {error && <p role="alert" className="error">{phase === 'failed' && <strong>처리 실패 · </strong>}{error}</p>}
      {filename && !plan && !result && <button type="button" disabled={busy} onClick={discard}>파일 선택 취소</button>}
    </section>
    {plan && <section className="panel" aria-labelledby="preview-restore-title">
      <h2 id="preview-restore-title">복원 미리보기</h2>
      {phase === 'ready' && <p role="status">복원 준비됨</p>}
      <p>백업 생성 시각 <time dateTime={plan.backup.envelope.exportedAt}>{localTime(plan.backup.envelope.exportedAt)}</time></p>
      <dl className="restore-totals">
        <div><dt>백업 문제 세트</dt><dd>{plan.backup.envelope.data.problemSets.length}개</dd></div>
        <div><dt>추가 예정</dt><dd>{plan.additions.length}개</dd></div>
        <div><dt>동일하여 건너뜀</dt><dd>{plan.identicalCount}개</dd></div>
        <div><dt>충돌</dt><dd>{plan.conflicts.length}개</dd></div>
        <div><dt>바꾸기 예정</dt><dd>{replaceIds.size}개</dd></div>
        <div><dt>현재 유지 예정</dt><dd>{plan.conflicts.length - replaceIds.size}개</dd></div>
      </dl>
      {plan.conflicts.slice(firstConflict, lastConflict).map(item => <RestoreConflict key={item.current.id} item={item}
        replace={replaceIds.has(item.current.id)} disabled={busy || confirming}
        onChange={replace => setReplaceIds(previous => {
          const next = new Set(previous)
          if (replace) next.add(item.current.id)
          else next.delete(item.current.id)
          return next
        })} />)}
      {plan.conflicts.length > CONFLICTS_PER_PAGE && <div className="actions">
        <button type="button" disabled={busy || confirming || conflictPage === 0}
          onClick={() => setConflictPage(page => page - 1)}>이전 충돌</button>
        <span>{firstConflict + 1}~{lastConflict} / {plan.conflicts.length}개</span>
        <button type="button" disabled={busy || confirming || lastConflict === plan.conflicts.length}
          onClick={() => setConflictPage(page => page + 1)}>다음 충돌</button>
      </div>}
      {Boolean(plan.backup.envelope.data.raceSessions?.length) && <>
        <h3>경쟁 기록</h3>
        <p>추가 {plan.raceAdditions.length}개 · 동일 {plan.raceIdenticalCount}개 · 충돌 {plan.raceConflicts.length}개</p>
        {plan.raceConflicts.map(({ current, incoming }) => <div key={current.id} className="restore-conflict">
          <p>{current.plan.problemSet.title} · {new Date(current.preparedAt).toLocaleString('ko-KR')}</p>
          {isActive(current.status) || isActive(incoming.status)
            ? <p className="muted">진행 중 경쟁 충돌은 현재 내용을 유지합니다.</p>
            : <label className="restore-check">
              <input type="checkbox" checked={replaceRaceIds.has(current.id)} disabled={busy || confirming}
                onChange={event => {
                  const next = new Set(replaceRaceIds)
                  if (event.target.checked) next.add(current.id)
                  else next.delete(current.id)
                  setReplaceRaceIds(next)
                }} />이 경쟁 기록을 백업 내용으로 바꾸기
            </label>}
        </div>)}
      </>}
      {Boolean(plan.backup.envelope.data.opponentCandidates?.length) && <>
        <h3>상대 후보</h3>
        <p>추가 {plan.candidateAdditions.length}개 · 동일 {plan.candidateIdentical}개 · 현재 후보 유지 {plan.candidateKept}개</p>
      </>}
      {Boolean(plan.backup.envelope.data.rewards?.length) && <>
        <h3>보상과 포인트</h3>
        <p>새 보상 항목과 포인트 내역 {plan.rewardAdditions.length}개 · 현재 보상 설정 유지 {plan.rewardKept}개</p>
        {plan.rewardConflict && <p role="alert" className="error">같은 ID에 서로 다른 포인트 사용 또는 분양 내역이 있어 이 백업을 복원할 수 없습니다.</p>}
      </>}
      {Boolean(plan.backup.envelope.data.creatures?.length) && <>
        <h3>생태계</h3>
        <p>생물 {plan.creatureAdditions.length}개 추가 · 현재 배치 {plan.creatureKept}개 유지</p>
      </>}
      {Boolean(plan.backup.envelope.data.goals?.length) && <>
        <h3>장기 목표</h3>
        <p>목표 {plan.goalAdditions.length}개 · 체크 {plan.goalCheckAdditions.length}개 · 일정 이력 {plan.goalScheduleChangeAdditions.length}개 추가</p>
        {plan.goalCheckUpdates.length > 0 && <p>체크 {plan.goalCheckUpdates.length}개의 이어진 변경 이력을 반영합니다.</p>}
        {plan.goalDeletions.length > 0 && <p>목표 {plan.goalDeletions.length}개에 삭제 상태를 반영합니다. 실천 기록은 유지합니다.</p>}
        {plan.goalKept > 0 && <p>충돌 {plan.goalKept}개 · 현재 목표와 기록을 유지합니다.</p>}
      </>}
      <label className="restore-check">
        <input type="checkbox" checked={applySettings} disabled={busy || confirming}
          onChange={event => setApplySettings(event.target.checked)} />
        백업의 설정도 적용
      </label>
      <p>{applySettings && changeSettings ? '백업 설정으로 변경 예정' :
        applySettings ? '백업 설정과 현재 설정이 동일합니다.' : '현재 설정 유지'}</p>
      {(replaceIds.size > 0 || replaceRaceIds.size > 0 || (applySettings && changeSettings)) &&
        <p className="warning">현재 내용이 바뀝니다. 적용하기 전에 위에서 현재 데이터를 백업하는 것을 권장합니다.</p>}
      {confirming ? <div className="restore-confirm">
        <h3>선택한 내용으로 복원할까요?</h3>
        <p>미리보기에 표시된 추가, 바꾸기, 설정 선택을 적용합니다.</p>
        <div className="actions">
          <button ref={confirmation} type="button" className="primary" onClick={restore}>복원 실행</button>
          <button type="button" onClick={discard}>복원 취소</button>
        </div>
      </div> : <div className="actions">
        <button type="button" className="primary" disabled={busy || plan.rewardConflict} onClick={() => {
          setPhase('confirming')
          requestAnimationFrame(() => confirmation.current?.focus())
        }}>복원 확인</button>
        <button type="button" disabled={busy} onClick={discard}>복원 취소</button>
      </div>}
    </section>}
    {result && <section className="panel" aria-labelledby="restored-title">
      <h2 id="restored-title">복원 완료</h2>
      <p role="status">추가 {result.added}개 · 바꾼 항목 {result.replaced}개 · 동일하여 건너뜀 {result.identical}개 · 현재 내용 유지 {result.kept}개</p>
      {Object.values(result.races).some(count => count > 0) &&
        <p>경쟁 기록 · 추가 {result.races.added}개 · 바꾼 항목 {result.races.replaced}개 · 동일 {result.races.identical}개 · 유지 {result.races.kept}개</p>}
      {Object.values(result.candidates).some(count => count > 0) &&
        <p>상대 후보 · 추가 {result.candidates.added}개 · 동일 {result.candidates.identical}개 · 유지 {result.candidates.kept}개</p>}
      {result.rewards && result.rewards.added + result.rewards.kept > 0 &&
        <p>보상과 포인트 · 추가 {result.rewards.added}개 · 현재 보상 설정 유지 {result.rewards.kept}개</p>}
      {result.creatures && result.creatures.added + result.creatures.kept > 0 &&
        <p>생태계 · 생물 {result.creatures.added}개 추가 · 현재 배치 {result.creatures.kept}개 유지</p>}
      {result.goals && result.goals.added + result.goals.kept + (result.goals.deleted ?? 0) + (result.goals.checksAdded ?? 0) + (result.goals.scheduleChangesAdded ?? 0) > 0 &&
        <p>장기 목표 {result.goals.added}개 · 체크 {result.goals.checksAdded ?? 0}개 · 일정 이력 {result.goals.scheduleChangesAdded ?? 0}개 추가 · 충돌 {result.goals.kept}개 유지</p>}
      {!!result.goals?.deleted && <p>목표 {result.goals.deleted}개에 삭제 상태를 반영했습니다.</p>}
      {!!result.goals?.checksUpdated && <p>체크 {result.goals.checksUpdated}개의 변경 이력을 반영했습니다.</p>}
      <p>{result.settingsChanged ? '백업의 설정을 적용했습니다.' : '현재 설정을 유지했습니다.'}</p>
      <p>완료 시각 <time dateTime={result.completedAt}>{localTime(result.completedAt)}</time></p>
    </section>}
  </>
}
