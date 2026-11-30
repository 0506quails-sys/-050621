import { candidateNameKey } from './opponentNames'
import { describeAccuracy, describeTimeFactor, formatDuration } from './presentation'
import { useMemo, useState, type FormEvent } from 'react'
import { sameStoredValue } from '../domain/backup'
import { expectedSeconds, type ProblemSet } from '../domain/problems'
import type { SimulationPlan } from '../domain/simulation'
import type { OpponentCandidate } from '../domain/candidates'
import type { RaceSession } from '../domain/race'
import { buildPersonalization } from '../domain/personalization'
import { DIFFICULTIES, INITIAL_SETTINGS } from '../domain/settings'
import { storageMessage } from '../storage/repository'

export interface SimulationDraft {
  minutes: string
  seconds: string
  candidateId?: string
  dirty?: boolean
  savedTime?: { minutes: string; seconds: string }
}

const probabilityFormat = new Intl.NumberFormat('ko-KR', { style: 'percent', maximumFractionDigits: 2 })

function PlanPreview({ plan, name }: { plan: SimulationPlan; name: string }) {
  return <section className="panel" aria-labelledby="plan-title">
    <h2 id="plan-title">시뮬레이션 결과</h2>
    <p className="subject">{name}</p>
    <dl className="restore-totals">
      <div><dt>컨디션</dt><dd>{plan.condition.name}</dd></div>
      <div><dt>생성에 사용한 예상 시간</dt><dd>{formatDuration(plan.expectedSeconds)}</dd></div>
      <div><dt>경쟁자 총시간</dt><dd>{formatDuration(plan.totalSeconds)}</dd></div>
      <div><dt>모의 정답</dt><dd>{plan.questions.length - plan.wrongCount} / {plan.questions.length}개</dd></div>
    </dl>
    <div className="simulation-scroll" tabIndex={0} role="region" aria-label="문제별 행동표">
      <table className="simulation-table">
        <thead><tr><th scope="col">번호</th><th scope="col">행동 구간</th><th scope="col">누적 완료</th><th scope="col">모의 정오답</th></tr></thead>
        <tbody>{plan.questions.map(question => <tr key={question.number}>
          <th scope="row">{question.number}<br />{question.difficulty}</th>
          <td>{question.actions.map(action => <div key={action.kind}>
            {action.kind === 'solve' ? '풀이' : '막힘'} {formatDuration(action.startSeconds)} ~ {formatDuration(action.endSeconds)}
          </div>)}</td>
          <td>{formatDuration(question.completedAtSeconds)}</td>
          <td>{question.correct ? '정답' : '오답'}<br />{probabilityFormat.format(question.correctProbability)}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </section>
}

export function Simulation({ record, draft, candidates, races, enabled, disabled, generating, activeRace,
  onChange, onGenerate, onPrepare, onToggle, onResume, opponentName }: {
  record: ProblemSet
  draft?: SimulationDraft
  candidates: OpponentCandidate[]
  opponentName: (key: string) => string
  races: RaceSession[]
  enabled: boolean
  disabled: boolean
  generating: boolean
  activeRace: boolean
  onChange: (draft: SimulationDraft) => void
  onGenerate: (expected: number) => Promise<void>
  onPrepare: (id: string, expected: number) => Promise<void>
  onToggle: (enabled: boolean) => Promise<void>
  onResume: () => void
}) {
  const [error, setError] = useState('')
  const model = useMemo(() => buildPersonalization(record.subject, races), [record.subject, races])
  const candidateTime = candidates[0]?.plan
  const suggested = candidateTime && sameStoredValue(record, candidateTime.problemSet)
    ? candidateTime.expectedSeconds : record.defaultExpectedSeconds
  const defaultTime = { minutes: String(Math.floor(suggested / 60)), seconds: String(suggested % 60) }
  const input: SimulationDraft = draft ?? defaultTime
  const selected = candidates.find(candidate => candidate.id === input.candidateId)
  const preview = selected ?? candidates[0]
  const plan = preview?.plan

  function editTime(field: 'minutes' | 'seconds', value: string) {
    setError('')
    const next = { ...input, [field]: value }
    const saved = input.savedTime ?? defaultTime
    onChange({ ...next, dirty: next.minutes !== saved.minutes || next.seconds !== saved.seconds })
  }
  const changed = plan && (Number(input.minutes) !== Math.floor(plan.expectedSeconds / 60) ||
    Number(input.seconds) !== plan.expectedSeconds % 60 ||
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
      await onGenerate(expectedSeconds(input.minutes, input.seconds))
    })
  }

  return <>
    <h1>경쟁자 시뮬레이션 확인</h1>
    <p className="intro">실제 경쟁 전 확인용 · {record.title}</p>
    <section className="panel">
      <h2>개인화 · {record.subject}</h2>
      <label className="restore-check">
        <input type="checkbox" checked={enabled} disabled={disabled || generating}
          onChange={event => void attempt(() => onToggle(event.target.checked))} />새 후보에 개인화 사용
      </label>
      <p>반영한 경쟁: 정상 완료 기록 {enabled ? model.sampleCount : 0}회</p>
      <p>현재 적용 방식: {methodLabel}</p>
      {!enabled ? <p className="muted">개인화가 꺼져 있어 보관된 정상 완료 기록 {model.sampleCount}회는 새 후보에 적용되지 않습니다.</p> :
        method === 'initial' ? <p className="muted">기록이 없어 초기 기준 사용</p> :
        method === 'common' && <p className="muted">난이도별 시간 구분 없이 공통 보정</p>}
      <table className="personalization-table" aria-label="난이도별 개인화">
        <thead><tr><th scope="col">난이도</th><th scope="col">예상 정답률</th><th scope="col">풀이 시간 보정</th></tr></thead>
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
      <p className="muted">선택한 상대에 적용할 시간을 입력하세요.</p>
      <div className="time-fields">
        <label>분<input inputMode="numeric" value={input.minutes} disabled={disabled}
          onChange={event => editTime('minutes', event.target.value)} /></label>
        <label>초<input inputMode="numeric" value={input.seconds} disabled={disabled}
          onChange={event => editTime('seconds', event.target.value)} /></label>
      </div>
      <button className="primary" type="submit" disabled={disabled}>시뮬레이션 생성</button>
      {generating && <p role="status">후보를 저장하는 중…</p>}
    </form>
    {error && <p className="error" role="alert">{error}</p>}
    {candidates.length > 0 && <section className="panel">
      <fieldset className="candidate-list" disabled={disabled || generating}>
        <legend>상대 후보 비교</legend>
        <p>시작 전에 계산한 상대 결과이며 선택하면 그대로 경쟁합니다.</p>
        <table className="candidate-table" role="table" aria-label="상대 후보">
          <thead role="rowgroup"><tr role="row">
            {['선택', '이름', '컨디션', '총 풀이 시간', '맞힐 문제', '틀릴 문제'].map(label =>
              <th key={label} role="columnheader" scope="col">{label}</th>)}
          </tr></thead>
          <tbody role="rowgroup">{candidates.map(candidate => {
            const name = opponentName(candidateNameKey(candidate.id))
            const count = candidate.plan.questions.length
            const checked = selected?.id === candidate.id
            return <tr role="row" className={checked ? 'candidate-selected' : undefined} key={candidate.id}>
              <td role="cell">
                <label className="restore-check">
                  <input type="radio" name="opponent" aria-label={`${name} 선택`} checked={checked}
                    onChange={() => onChange({ ...input, candidateId: candidate.id })} />
                  <span>{checked ? '선택됨' : '선택'}</span>
                </label>
              </td>
              <th role="rowheader" scope="row">{name}</th>
              <td role="cell"><span className="candidate-mobile-label" aria-hidden="true">컨디션</span>{candidate.plan.condition.name}</td>
              <td role="cell"><span className="candidate-mobile-label" aria-hidden="true">총 풀이 시간</span>{formatDuration(candidate.plan.totalSeconds)}</td>
              <td role="cell"><span className="candidate-mobile-label" aria-hidden="true">맞힐 문제</span>{count - candidate.plan.wrongCount}/{count}</td>
              <td role="cell"><span className="candidate-mobile-label" aria-hidden="true">틀릴 문제</span>{candidate.plan.wrongCount}/{count}</td>
            </tr>
          })}</tbody>
        </table>
      </fieldset>
      {changed && <p className="warning" role="status">이전 입력 기준의 후보입니다. 문제나 예상 시간이 바뀌면 후보를 다시 생성하세요.</p>}
      {activeRace ? <button type="button" disabled={disabled} onClick={onResume}>경쟁 이어하기</button> :
        <button type="button" className="primary" disabled={disabled || generating || changed || !selected}
          onClick={() => void attempt(() => onPrepare(selected!.id, expectedSeconds(input.minutes, input.seconds)))}>
          이 상대와 경쟁 준비
        </button>}
    </section>}
    {preview && <PlanPreview plan={preview.plan} name={opponentName(candidateNameKey(preview.id))} />}
  </>
}
