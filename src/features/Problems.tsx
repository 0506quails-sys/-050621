import { formatDuration } from './presentation'
import { countDifficulties, problemCount, problemCounts, type ProblemInput, type ProblemSet, type Question } from '../domain/problems'
import { DIFFICULTIES } from '../domain/settings'

export function Counts(props: { questions: Question[] } | { data: ProblemSet }) {
  const counts = 'data' in props ? problemCounts(props.data) : countDifficulties(props.questions)
  const total = 'data' in props ? problemCount(props.data) : props.questions.length
  return <div className="counts"><strong>총 {total}문제</strong>
    {DIFFICULTIES.map(level => <span key={level} className={`chip level-${level}`}>{level} {counts[level]}</span>)}
  </div>
}

export function ProblemInfo({ data, total }: { data: ProblemInput | ProblemSet; total?: number }) {
  return <>
    <p className="subject">{data.subject}</p>
    <h2>{data.title}</h2>
    {'id' in data ? <Counts data={data} /> : <Counts questions={data.questions} />}
    {total !== undefined && <p className="expected"><strong>기본 예상 시간</strong> {formatDuration(total)}</p>}
  </>
}

export function QuestionTable({ questions }: { questions: Question[] }) {
  return <table>
    <caption className="sr-only">문제 목록</caption>
    <thead><tr><th scope="col">번호</th><th scope="col">난이도</th><th scope="col">핵심 개념</th><th scope="col">GPT 추정</th></tr></thead>
    <tbody>{questions.map(question => <tr key={question.number}>
      <th scope="row">{question.number}</th><td><span className={`chip level-${question.difficulty}`}>{question.difficulty}</span></td>
      <td>{question.concepts.join(', ') || '—'}</td>
      <td>{question.estimatedSeconds === undefined ? '—' : formatDuration(question.estimatedSeconds)}</td>
    </tr>)}</tbody>
  </table>
}
