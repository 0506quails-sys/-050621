import { useMemo, useState, type FormEvent } from 'react'
import { sameStoredValue } from '../domain/backup'
import { expectedSeconds, type ProblemSet } from '../domain/problems'
import type { SimulationPlan } from '../domain/simulation'
import type { OpponentCandidate } from '../domain/candidates'
import type { RaceSession } from '../domain/race'
import { buildPersonalization } from '../domain/personalization'
import { DIFFICULTIES } from '../domain/settings'
import { storageMessage } from '../storage/repository'

export interface SimulationDraft {
  minutes: string
  seconds: string
  candidateId?: string
}

const secondsFormat = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2 })
const probabilityFormat = new Intl.NumberFormat('ko-KR', { style: 'percent', maximumFractionDigits: 2 })
const asSeconds = (seconds: number) => `${secondsFormat.format(seconds)}초`

function PlanPreview({ plan }: { plan: SimulationPlan }) {
  return <section className="panel" aria-labelledby="plan-title">
    <h2 id="plan-title">시뮬레이션 결과</h2>
    <dl className="restore-totals">
      <div><dt>컨디션</dt><dd>{plan.condition.name}</dd></div>
      <div><dt>생성에 사용한 예상 시간</dt><dd>{asSeconds(plan.expectedSeconds)}</dd></div>
      <div><dt>경쟁자 총시간</dt><dd>{asSeconds(plan.totalSeconds)}</dd></div>
      <div><dt>모의 정답</dt><dd>{plan.questions.length - plan.wrongCount} / {plan.questions.length}개</dd></div>
    </dl>
    <div className="simulation-scroll" tabIndex={0} role="region" aria-label="문제별 행동표">
      <table className="simulation-table">
        <thead><tr><th scope="col">번호</th><th scope="col">행동 구간</th><th scope="col">누적 완료</th><th scope="col">모의 정오답</th></tr></thead>
        <tbody>{plan.questions.map(question => <tr key={question.number}>
          <th scope="row">{question.number}<br />{question.difficulty}</th>
          <td>{question.actions.map(action => <div key={action.kind}>
            {action.kind === 'solve' ? '풀이' : '막힘'} {asSeconds(action.startSeconds)} ~ {asSeconds(action.endSeconds)}
          </div>)}</td>
          <td>{asSeconds(question.completedAtSeconds)}</td>
          <td>{question.correct ? '정답' : '오답'}<br />{probabilityFormat.format(question.correctProbability)}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <p className="muted">시드 {plan.seed} · 알고리즘 v{plan.algorithmVersion} · {plan.prngVersion}</p>
  </section>
}

export function Simulation({ record, draft, candidates, races, enabled, disabled, activeRace,
  onChange, onGenerate, onPrepare, onToggle, onResume }: {
  record: ProblemSet
  draft?: SimulationDraft
  candidates: OpponentCandidate[]
  races: RaceSession[]
  enabled: boolean
  disabled: boolean
  activeRace: boolean
  onChange: (draft: SimulationDraft) => void
  onGenerate: (expected: number) => Promise<OpponentCandidate[] | undefined>
  onPrepare: (id: string, expected: number) => Promise<void>
  onToggle: (enabled: boolean) => Promise<void>
  onResume: () => void
}) {
  const [error, setError] = useState('')
  const model = useMemo(() => buildPersonalization(record.subject, races), [record.subject, races])
  const input = draft ?? {
    minutes: String(Math.floor(record.defaultExpectedSeconds / 60)),
    seconds: String(record.defaultExpectedSeconds % 60),
  }
  const selected = candidates.find(candidate => candidate.id === input.candidateId) ?? candidates[0]
  const plan = selected?.plan
  const changed = plan && (Number(input.minutes) !== Math.floor(plan.expectedSeconds / 60) ||
    Number(input.seconds) !== plan.expectedSeconds % 60 ||
    !/^\d+$/.test(input.minutes) || !/^\d+$/.test(input.seconds) || !sameStoredValue(record, plan.problemSet))
  const method = { initial: '초기값', common: '전체 시간 보정', separated: '난이도별 추정' }[model.method]
  const fallback = model.fallback && { samples: '표본 부족', rank: '난이도 구성 편중', numerical: '수치 계산 불안정' }[model.fallback]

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
      const created = await onGenerate(expectedSeconds(input.minutes, input.seconds))
      if (created?.length) onChange({ ...input, candidateId: created[0].id })
    })
  }

  return <>
    <h1>경쟁자 시뮬레이션 확인</h1>
    <p className="intro">실제 경쟁 전 확인용 · {record.title}</p>
    <section className="panel">
      <h2>개인화 · {record.subject}</h2>
      <label className="restore-check">
        <input type="checkbox" checked={enabled} disabled={disabled}
          onChange={event => void attempt(() => onToggle(event.target.checked))} />새 후보에 개인화 사용
      </label>
      <p>유효 기록 {model.sampleCount}개 · {method}{fallback ? ` (${fallback})` : ''}</p>
      {!enabled && <p className="muted">개인화 해제 중에는 새 후보에 초기값을 적용합니다.</p>}
      <dl className="restore-totals">
        {DIFFICULTIES.map(level => <div key={level}><dt>{level}</dt>
          <dd>{probabilityFormat.format(model.accuracy[level].probability)} · {secondsFormat.format(model.timeFactors[level])}배</dd>
        </div>)}
      </dl>
      <p className="muted">추정 정답률과 사용자 예상 시간 대비 시간 보정입니다. 설정은 새로 생성하는 후보부터 적용됩니다.</p>
    </section>
    <form className="panel" onSubmit={generate}>
      <h2>예상 시간</h2>
      <p className="muted">선택한 상대에 적용할 시간을 입력하세요.</p>
      <div className="time-fields">
        <label>분<input inputMode="numeric" value={input.minutes} disabled={disabled}
          onChange={event => { setError(''); onChange({ ...input, minutes: event.target.value }) }} /></label>
        <label>초<input inputMode="numeric" value={input.seconds} disabled={disabled}
          onChange={event => { setError(''); onChange({ ...input, seconds: event.target.value }) }} /></label>
      </div>
      <button className="primary" type="submit" disabled={disabled}>시뮬레이션 생성</button>
    </form>
    {error && <p className="error" role="alert">{error}</p>}
    {candidates.length > 0 && <section className="panel">
      <fieldset className="candidate-list" disabled={disabled}>
        <legend>상대 후보 비교</legend>
        {candidates.map(candidate => <label className="restore-check" key={candidate.id}>
          <input type="radio" name="opponent" checked={selected?.id === candidate.id}
            onChange={() => onChange({ ...input, candidateId: candidate.id })} />
          <span>후보 {candidate.id.slice(0, 8)} · {candidate.plan.condition.name} · {asSeconds(candidate.plan.totalSeconds)}
            {' · 정답 '}{candidate.plan.questions.length - candidate.plan.wrongCount}/{candidate.plan.questions.length}</span>
        </label>)}
      </fieldset>
      {changed && <p className="warning" role="status">이전 입력 기준의 후보입니다. 문제나 예상 시간이 바뀌면 후보를 다시 생성하세요.</p>}
      {activeRace ? <button type="button" disabled={disabled} onClick={onResume}>진행 중 경쟁으로 돌아가기</button> :
        <button type="button" className="primary" disabled={disabled || changed || !selected}
          onClick={() => void attempt(() => onPrepare(selected!.id, expectedSeconds(input.minutes, input.seconds)))}>
          이 상대와 경쟁 준비
        </button>}
    </section>}
    {plan && <PlanPreview plan={plan} />}
  </>
}
