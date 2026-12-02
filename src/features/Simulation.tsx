import { candidateNameKey } from './opponentNames'
import { describeAccuracy, describeTimeFactor } from './presentation'
import { useMemo, useState, type FormEvent } from 'react'
import { sameStoredValue } from '../domain/backup'
import { expectedSeconds, type ProblemSet } from '../domain/problems'
import type { OpponentCandidate } from '../domain/candidates'
import { MAX_ROUND_MEMO_LENGTH, type RaceSession } from '../domain/race'
import { buildPersonalization } from '../domain/personalization'
import { recommendTime, type TimeSelection, type TimeSource } from '../domain/timeRecommendation'
import { DIFFICULTIES, INITIAL_SETTINGS } from '../domain/settings'
import { storageMessage } from '../storage/repository'

type TimeFields = { minutes: string; seconds: string; source: TimeSource }

export interface SimulationDraft extends TimeFields {
  candidateId?: string
  roundMemo?: string
  dirty?: boolean
  savedTime?: TimeFields
}

export function timeFields(seconds: number, source: TimeSource): TimeFields {
  return { minutes: String(Math.floor(seconds / 60)), seconds: String(seconds % 60), source }
}

export function simulationDraftKey(id: string, revision?: number) {
  return revision === undefined ? id : `manual:${revision}:${id}`
}

const manualTimeKey = (problemId: string) => `study-pace:manual-time:${problemId}`
export function rememberManualTime(problemId: string, time?: TimeFields) {
  try {
    if (time) sessionStorage.setItem(manualTimeKey(problemId), JSON.stringify({ minutes: time.minutes, seconds: time.seconds }))
    else sessionStorage.removeItem(manualTimeKey(problemId))
  } catch { /* Current view still keeps the time. */ }
}

function readManualTime(problemId: string): TimeFields | undefined {
  try {
    const time = JSON.parse(sessionStorage.getItem(manualTimeKey(problemId)) ?? 'null')
    if (typeof time?.minutes === 'string' && typeof time?.seconds === 'string') {
      return { minutes: time.minutes, seconds: time.seconds, source: 'manual' }
    }
  } catch { /* Start from the recommendation or problem set. */ }
}

const selectionKey = (problemId: string) => `study-pace:selected-opponent:${problemId}`

function readSelection(problemId: string) {
  try { return sessionStorage.getItem(selectionKey(problemId)) ?? undefined }
  catch { return undefined }
}

export function rememberSelection(problemId: string, candidateId?: string) {
  try {
    if (candidateId) sessionStorage.setItem(selectionKey(problemId), candidateId)
    else sessionStorage.removeItem(selectionKey(problemId))
  } catch { /* The selection remains usable in the current view. */ }
}

export function Simulation({ record, draft, candidates, races, enabled, disabled, generating, activeRace,
  onChange, onGenerate, onPrepare, onToggle, onResume, opponentName }: {
  record: ProblemSet
  draft?: SimulationDraft
  candidates: OpponentCandidate[]
  opponentName: (key: string) => string
  races?: RaceSession[]
  enabled: boolean
  disabled: boolean
  generating: boolean
  activeRace: boolean
  onChange: (draft: SimulationDraft) => void
  onGenerate: (expected: number, source: TimeSelection['source']) => Promise<void>
  onPrepare: (id: string, expected: number, source: TimeSource, roundMemo?: string) => Promise<void>
  onToggle: (enabled: boolean) => Promise<void>
  onResume: () => void
}) {
  const [error, setError] = useState('')
  const draftKey = simulationDraftKey(record.id, record.sourceType === 'manual' ? record.revision : undefined)
  const [lastSelection] = useState(() => readSelection(draftKey))
  const [manualTime] = useState(() => readManualTime(draftKey))
  const model = useMemo(() => buildPersonalization(record.subject, races ?? []), [record.subject, races])
  const recommendation = useMemo(() => races && recommendTime(record, races), [record, races])
  const selectedId = draft ? draft.candidateId : lastSelection
  const selected = candidates.find(candidate => candidate.id === selectedId)
  const plan = (selected ?? candidates[0])?.plan
  let defaultTime = timeFields(record.defaultExpectedSeconds, record.sourceType === 'manual' ? record.timeSource.mode : 'manual')
  if (plan && sameStoredValue(record, plan.problemSet)) {
    defaultTime = timeFields(plan.expectedSeconds, plan.timeSelection?.source ?? 'unknown')
  } else if (record.sourceType !== 'manual' && recommendation) {
    defaultTime = timeFields(recommendation.seconds, 'recommended')
  }
  const input: SimulationDraft = draft ?? { ...(manualTime ?? defaultTime), candidateId: selected?.id }

  function changeTime(next: TimeFields) {
    setError('')
    const saved = input.savedTime ?? defaultTime
    rememberManualTime(draftKey, next.source === 'manual' ? next : undefined)
    onChange({ ...input, ...next, dirty: !!input.roundMemo?.trim() || next.minutes !== saved.minutes || next.seconds !== saved.seconds || next.source !== saved.source })
  }
  const changed = plan && (Number(input.minutes) !== Math.floor(plan.expectedSeconds / 60) ||
    Number(input.seconds) !== plan.expectedSeconds % 60 || input.source !== (plan.timeSelection?.source ?? 'unknown') ||
    !/^\d+$/.test(input.minutes) || !/^\d+$/.test(input.seconds) || !sameStoredValue(record, plan.problemSet))
  const method = enabled ? model.method : 'initial'
  const methodLabel = { initial: '초기 기준', common: '전체 시간 보정', separated: '난이도별 추정' }[method]

  async function attempt(action: () => Promise<void>) {
    setError('')
    try { await action() }
    catch (cause) {
      setError(cause instanceof Error && !(cause instanceof DOMException) ? cause.message : storageMessage(cause))
    }
  }

  function generate(event: FormEvent) {
    event.preventDefault()
    void attempt(async () => {
      await onGenerate(expectedSeconds(input.minutes, input.seconds), input.source === 'recommended' ? 'recommended' : 'manual')
    })
  }

  return <>
    <h1>경쟁자 시뮬레이션 확인</h1>
    <p className="intro">{record.title}</p>
    <p>상대를 선택해 경쟁하세요. 상대의 최종 기록은 경쟁 종료 후 공개됩니다.</p>
    <section className="panel">
      <h2>개인화 · {record.subject}</h2>
      <label className="restore-check">
        <input type="checkbox" checked={enabled} disabled={disabled || generating}
          onChange={event => void attempt(() => onToggle(event.target.checked))} />새 후보에 개인화 사용
      </label>
      <p>반영한 경쟁: 정상 완료 기록 {enabled ? model.sampleCount : 0}회</p>
      <p>현재 적용 방식: {input.source === 'recommended' ? '추천 시간에 맞춰 난이도별로 배분' : methodLabel}</p>
      {input.source === 'recommended' && enabled &&
        <p className="muted">기존 시간 보정은 난이도별 배분 비율에만 사용합니다.</p>}
      {!enabled ? <p className="muted">개인화가 꺼져 있어 보관된 정상 완료 기록 {model.sampleCount}회는 새 후보에 적용되지 않습니다.</p> :
        method === 'initial' ? <p className="muted">기록이 없어 초기 기준 사용</p> :
        method === 'common' && <p className="muted">난이도별 시간 구분 없이 공통 보정</p>}
      <table className="personalization-table" aria-label="난이도별 개인화">
        <thead><tr><th scope="col">난이도</th><th scope="col">예상 정답률</th><th scope="col">{input.source === 'recommended' ? '직접 입력 시 시간 보정' : '풀이 시간 보정'}</th></tr></thead>
        <tbody>{DIFFICULTIES.map(level => <tr key={level}>
          <th scope="row">{level}</th>
          <td>{describeAccuracy(enabled ? model.accuracy[level].probability : INITIAL_SETTINGS.difficulty[level].correctProbability)}</td>
          <td>{describeTimeFactor(enabled ? model.timeFactors[level] : 1)}</td>
        </tr>)}</tbody>
      </table>
      <p className="muted">예상 정답률은 컨디션을 적용하기 전의 값입니다. 기준은 개인화 없이 계산한 값이며, 실제 능력을 확정하는 수치가 아닙니다.</p>
    </section>
    <form className="panel" onSubmit={generate}>
      <h2>예상 시간</h2>
      {recommendation ? <>
        <p>기록 기반 추천 <strong>{Math.floor(recommendation.seconds / 60)}분 {String(recommendation.seconds % 60).padStart(2, '0')}초</strong>
          {' · 최근 기록 '}{recommendation.sampleCount}회 참고</p>
        <p className="muted">같은 과목의 실제 전체 풀이 시간을 문항 수와 난이도로 환산한 추정입니다.</p>
        {recommendation.missingDifficulties.length > 0 &&
          <p className="muted">해당 난이도 기록이 부족해 기본 비율로 추정 ({recommendation.missingDifficulties.join(', ')})</p>}
      </> : races && <p>추천에 필요한 기록이 부족해요. 예상 시간을 직접 입력하세요.</p>}
      <p className="muted">{input.source === 'recommended' ? '추천 시간 적용 중' :
        input.source === 'manual' ? '직접 입력' : '기존 후보의 예상 시간'}</p>
      <div className="time-fields">
        <label>분<input inputMode="numeric" value={input.minutes} disabled={disabled || generating}
          onChange={event => changeTime({ minutes: event.target.value, seconds: input.seconds, source: 'manual' })} /></label>
        <label>초<input inputMode="numeric" value={input.seconds} disabled={disabled || generating}
          onChange={event => changeTime({ minutes: input.minutes, seconds: event.target.value, source: 'manual' })} /></label>
      </div>
      {record.sourceType === 'manual' && <div className="round-memo">
        <label>회차·범위 메모 (선택)<input value={input.roundMemo ?? ''} maxLength={MAX_ROUND_MEMO_LENGTH}
          disabled={disabled || generating} placeholder="예: 3회차 · 20~30쪽"
          onChange={event => {
            const memo = event.target.value
            const saved = input.savedTime ?? defaultTime
            onChange({ ...input, roundMemo: memo, dirty: !!memo.trim() ||
              input.minutes !== saved.minutes || input.seconds !== saved.seconds || input.source !== saved.source })
          }} /></label>
      </div>}
      <div className="actions">
        {recommendation && <button type="button" disabled={disabled || generating}
          onClick={() => changeTime(timeFields(recommendation.seconds, 'recommended'))}>추천 시간 다시 적용</button>}
        <button className="primary" type="submit" disabled={disabled || generating}>시뮬레이션 생성</button>
      </div>
      {generating && <p role="status">후보를 저장하는 중…</p>}
    </form>
    {error && <p className="error" role="alert">{error}</p>}
    {candidates.length > 0 && <section className="panel">
      <fieldset className="candidate-list" disabled={disabled || generating}>
        <legend>상대 후보 비교</legend>
        <table className="candidate-table" role="table" aria-label="상대 후보">
          <thead role="rowgroup"><tr role="row">
            {['선택', '이름', '컨디션'].map(label =>
              <th key={label} role="columnheader" scope="col">{label}</th>)}
          </tr></thead>
          <tbody role="rowgroup">{candidates.map(candidate => {
            const name = opponentName(candidateNameKey(candidate.id))
            const checked = selected?.id === candidate.id
            return <tr role="row" className={checked ? 'candidate-selected' : undefined} key={candidate.id}>
              <td role="cell">
                <label className="restore-check">
                  <input type="radio" name="opponent" aria-label={`${name} 선택`} checked={checked}
                    onChange={() => {
                      rememberSelection(draftKey, candidate.id)
                      onChange({ ...input, candidateId: candidate.id })
                    }} />
                  <span>{checked ? '선택됨' : '선택'}</span>
                </label>
              </td>
              <th role="rowheader" scope="row">{name}</th>
              <td role="cell"><span className="candidate-mobile-label" aria-hidden="true">컨디션</span>{candidate.plan.condition.name}</td>
            </tr>
          })}</tbody>
        </table>
      </fieldset>
      {changed && <p className="warning" role="status">이전 입력 기준의 후보입니다. 문제, 예상 시간 또는 입력 방식이 바뀌면 후보를 다시 생성하세요.</p>}
      {activeRace ? <button type="button" disabled={disabled} onClick={onResume}>경쟁 이어하기</button> :
        <button type="button" className="primary" disabled={disabled || generating || changed || !selected}
          onClick={() => void attempt(() => onPrepare(selected!.id, expectedSeconds(input.minutes, input.seconds), input.source, input.roundMemo))}>
          이 상대와 경쟁 준비
        </button>}
    </section>}
  </>
}
