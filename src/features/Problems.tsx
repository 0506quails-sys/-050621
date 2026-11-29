import { countDifficulties, type ProblemInput, type Question } from '../domain/problems'
import { DIFFICULTIES } from '../domain/settings'

export function duration(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  const remainder = seconds - minutes * 60
  return [minutes ? `${minutes}분` : '', remainder || !minutes ? `${remainder}초` : ''].filter(Boolean).join(' ')
}

export function Counts({ questions }: { questions: Question[] }) {
  const counts = countDifficulties(questions)
  return <div className="counts"><strong>총 {questions.length}문제</strong>
    {DIFFICULTIES.map(level => <span key={level} className={`chip level-${level}`}>{level} {counts[level]}</span>)}
  </div>
}

export function ProblemInfo({ data, total }: { data: ProblemInput; total?: number }) {
  return <>
    <p className="subject">{data.subject}</p>
    <h2>{data.title}</h2>
    <Counts questions={data.questions} />
    {total !== undefined && <p className="expected"><strong>기본 예상 시간</strong> {duration(total)}</p>}
  </>
}

export function QuestionTable({ questions }: { questions: Question[] }) {
  return <table>
    <caption className="sr-only">문제 목록</caption>
    <thead><tr><th scope="col">번호</th><th scope="col">난이도</th><th scope="col">핵심 개념</th><th scope="col">GPT 추정</th></tr></thead>
    <tbody>{questions.map(question => <tr key={question.number}>
      <th scope="row">{question.number}</th><td><span className={`chip level-${question.difficulty}`}>{question.difficulty}</span></td>
      <td>{question.concepts.join(', ') || '—'}</td>
      <td>{question.estimatedSeconds === undefined ? '—' : `${question.estimatedSeconds}초`}</td>
    </tr>)}</tbody>
  </table>
}
