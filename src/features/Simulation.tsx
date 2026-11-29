import { useState, type FormEvent } from 'react'
import { sameStoredValue } from '../domain/backup'
import { expectedSeconds, type ProblemSet } from '../domain/problems'
import { simulateOpponent, type SimulationPlan } from '../domain/simulation'

export interface SimulationDraft {
  minutes: string
  seconds: string
  plan?: SimulationPlan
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

export function Simulation({ record, draft, onChange }: {
  record: ProblemSet
  draft?: SimulationDraft
  onChange: (draft: SimulationDraft) => void
}) {
  const [error, setError] = useState('')
  const input = draft ?? {
    minutes: String(Math.floor(record.defaultExpectedSeconds / 60)),
    seconds: String(record.defaultExpectedSeconds % 60),
  }
  const plan = input.plan
  const changed = plan && (Number(input.minutes) !== Math.floor(plan.expectedSeconds / 60) ||
    Number(input.seconds) !== plan.expectedSeconds % 60 ||
    !/^\d+$/.test(input.minutes) || !/^\d+$/.test(input.seconds) || !sameStoredValue(record, plan.problemSet))

  function generate(event: FormEvent) {
    event.preventDefault()
    setError('')
    try {
      const expected = expectedSeconds(input.minutes, input.seconds)
      const seed = crypto.getRandomValues(new Uint32Array(1))[0]
      onChange({ ...input, plan: simulateOpponent(record, expected, seed) })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '예상 시간을 확인하고 다시 생성해 주세요.')
    }
  }

  return <>
    <h1>경쟁자 시뮬레이션 확인</h1>
    <p className="intro">실제 경쟁 전 확인용 · {record.title}</p>
    <form className="panel" onSubmit={generate}>
      <h2>예상 시간</h2>
      <p className="muted">이 화면에서만 사용할 예상 시간을 입력하세요.</p>
      <div className="time-fields">
        <label>분<input inputMode="numeric" value={input.minutes}
          onChange={event => { setError(''); onChange({ ...input, minutes: event.target.value }) }} /></label>
        <label>초<input inputMode="numeric" value={input.seconds}
          onChange={event => { setError(''); onChange({ ...input, seconds: event.target.value }) }} /></label>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" type="submit">시뮬레이션 생성</button>
    </form>
    {changed && <p className="warning" role="status">아래 결과는 이전 입력 기준입니다. 현재 입력으로 다시 생성할 수 있습니다.</p>}
    {plan && <PlanPreview plan={plan} />}
  </>
}
