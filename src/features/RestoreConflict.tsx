import { useState } from 'react'
import type { RestorePlan } from '../domain/backup'
import { problemCount, problemCounts, type ProblemSet, type Question } from '../domain/problems'
import { sameStoredValue } from '../domain/backup'
import { DIFFICULTIES } from '../domain/settings'
import { formatDuration } from './presentation'

export function localTime(iso: string) {
  return new Date(iso).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' })
}

function SetSummary({ label, record }: { label: string; record: ProblemSet }) {
  return <div className="restore-version">
    <h4>{label}</h4>
    <dl>
      <dt>제목</dt><dd>{record.title}</dd>
      <dt>과목</dt><dd>{record.subject}</dd>
      <dt>유형</dt><dd>{record.sourceType === 'manual' ? '저장 세트' : '분석 세트'}</dd>
      <dt>문제 수</dt><dd>{problemCount(record)}개</dd>
      {record.sourceType === 'manual' && <>
        <dt>난이도 구성</dt><dd>{DIFFICULTIES.map(level => `${level} ${record.counts[level]}개`).join(' · ')}</dd>
        <dt>상태</dt><dd>{record.archived ? '보관됨' : '사용 중'}</dd>
      </>}
      <dt>예상 시간</dt><dd>{formatDuration(record.defaultExpectedSeconds)}</dd>
      <dt>생성 시각</dt><dd><time dateTime={record.createdAt} title={record.createdAt}>{localTime(record.createdAt)}</time></dd>
      <dt>수정 시각</dt><dd><time dateTime={record.updatedAt} title={record.updatedAt}>{localTime(record.updatedAt)}</time></dd>
    </dl>
  </div>
}

function QuestionValue({ question }: { question?: Question }) {
  if (!question) return <>없음</>
  return <>{question.difficulty} · {question.concepts.join(', ') || '개념 미입력'}
    {question.estimatedSeconds !== undefined && ` · GPT 추정 ${formatDuration(question.estimatedSeconds)}`}</>
}

export function RestoreConflict({ item, replace, onChange, disabled }: {
  item: RestorePlan['conflicts'][number]
  replace: boolean
  onChange: (replace: boolean) => void
  disabled: boolean
}) {
  const [showQuestions, setShowQuestions] = useState(false)
  const { current, incoming } = item
  const bothAnalyzed = current.sourceType !== 'manual' && incoming.sourceType !== 'manual'
  const currentQuestions = bothAnalyzed ? current.questions : []
  const incomingQuestions = bothAnalyzed ? incoming.questions : []
  const currentNumbers = currentQuestions.map(question => question.number)
  const incomingNumbers = incomingQuestions.map(question => question.number)
  const currentByNumber = new Map(currentQuestions.map(question => [question.number, question]))
  const incomingByNumber = new Map(incomingQuestions.map(question => [question.number, question]))
  const changedNumbers = [...new Set([...currentNumbers, ...incomingNumbers])].filter(number =>
    !sameStoredValue(currentByNumber.get(number), incomingByNumber.get(number)))
  const orderChanged = !sameStoredValue(
    currentNumbers.filter(number => incomingByNumber.has(number)),
    incomingNumbers.filter(number => currentByNumber.has(number)),
  )
  const differences = [
    current.title !== incoming.title && '제목',
    current.subject !== incoming.subject && '과목',
    (current.sourceType === 'manual') !== (incoming.sourceType === 'manual') && '세트 유형',
    !sameStoredValue(problemCounts(current), problemCounts(incoming)) && '난이도 구성',
    current.sourceType === 'manual' && incoming.sourceType === 'manual' && current.archived !== incoming.archived && '보관 상태',
    current.sourceType === 'manual' && incoming.sourceType === 'manual' && !sameStoredValue(current.timeSource, incoming.timeSource) && '시간 출처',
    current.defaultExpectedSeconds !== incoming.defaultExpectedSeconds && '예상 시간',
    changedNumbers.length > 0 && `문항 ${changedNumbers.length}개`,
    orderChanged && '문항 순서',
    (current.createdAt !== incoming.createdAt || current.updatedAt !== incoming.updatedAt) && '저장 시각',
  ].filter(Boolean)

  return <section className="restore-conflict">
    <h3>{current.title}</h3>
    <p>차이 · {differences.length ? differences.join(', ') : '저장 정보'}</p>
    <div className="restore-compare">
      <SetSummary label="현재 내용" record={current} />
      <SetSummary label="백업 내용" record={incoming} />
    </div>
    {(changedNumbers.length > 0 || orderChanged) && <details onToggle={event => setShowQuestions(event.currentTarget.open)}>
      <summary>변경된 문항 비교</summary>
      {showQuestions && orderChanged && <dl className="restore-order">
        <dt>현재 순서</dt><dd>{currentNumbers.join(', ')}</dd>
        <dt>백업 순서</dt><dd>{incomingNumbers.join(', ')}</dd>
      </dl>}
      {showQuestions && changedNumbers.length > 0 && <table className="restore-diff">
        <thead><tr><th scope="col">번호</th><th scope="col">현재 문항</th><th scope="col">백업 문항</th></tr></thead>
        <tbody>{changedNumbers.map(number => <tr key={number}>
          <th scope="row">{number}</th>
          <td><QuestionValue question={currentByNumber.get(number)} /></td>
          <td><QuestionValue question={incomingByNumber.get(number)} /></td>
        </tr>)}</tbody>
      </table>}
    </details>}
    <label className="restore-choice">‘{current.title}’ 충돌 처리
      <select value={replace ? 'replace' : 'keep'} disabled={disabled}
        onChange={event => onChange(event.target.value === 'replace')}>
        <option value="keep">현재 내용 유지</option>
        <option value="replace">백업 내용으로 바꾸기</option>
      </select>
    </label>
  </section>
}
