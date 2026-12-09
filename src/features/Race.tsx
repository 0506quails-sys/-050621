import { formatDuration, formatRecordDate, nextRaceDisplayTick, outcomeLabels, scoreNumber } from './presentation'
import { useEffect, useRef, useState } from 'react'
import { OpponentGauge } from './OpponentGauge'
import { DailyQuote } from './DailyQuote'
import type { selectDailyQuote } from '../domain/quotes'
import { CLOCK_CHECKPOINT_MS, clockSignal, effectiveElapsedSeconds, isActive, MAX_DRAFT_LENGTH, opponentProgress,
  type ClockSignal, type RaceAction, type RaceSession } from '../domain/race'
import type { DifficultyCounts } from '../domain/problems'
import { DIFFICULTIES, type Difficulty } from '../domain/settings'
import { RaceChangedError, type RaceRepository } from '../storage/races'
import { storageMessage } from '../storage/repository'

import { WIN_POINTS, type RewardSummary } from '../domain/rewards'
import { RewardGoal } from './Rewards'
type CountFields = Record<Difficulty, string>

function countFields(race: RaceSession): CountFields {
  const caps = race.plan.problemSet.sourceType === 'manual' ? race.plan.problemSet.counts : undefined
  const field = (level: Difficulty) => race.manualDraft?.[level]?.toString() ?? (caps?.[level] === 0 ? '0' : '')
  return { 하: field('하'), 중: field('중'), 상: field('상') }
}

function sameCountFields(first: CountFields, second: CountFields) {
  return DIFFICULTIES.every(level => first[level] === second[level])
}

function readWrongCounts(fields: CountFields, caps: DifficultyCounts, requireAll: boolean): Partial<DifficultyCounts> {
  const counts: Partial<DifficultyCounts> = {}
  for (const level of DIFFICULTIES) {
    const input = fields[level].trim()
    if (!requireAll && input === '') continue
    const value = Number(input)
    if (!/^\d+$/.test(input) || !Number.isSafeInteger(value) || value > caps[level]) {
      throw new Error(`${level} 오답 수를 0~${caps[level]} 사이의 정수로 입력하세요.`)
    }
    counts[level] = value
  }
  return counts
}

const percent = new Intl.NumberFormat('ko-KR', { style: 'percent', maximumFractionDigits: 2 })

export const raceLabels = {
  prepared: '경쟁 준비', running: '경쟁 중', paused: '일시정지 중', grading: '채점하기', waiting: '결과 확인',
  completed: '완료', cancelled: '중단',
} satisfies Record<RaceSession['status'], string>

function message(cause: unknown) {
  return cause instanceof Error && !(cause instanceof DOMException) ? cause.message : storageMessage(cause)
}

function displayClock(race: RaceSession, wall = Date.now(), live = false) {
  return { wall, runStartedAt: race.timing?.runStartedAt ?? race.startedAt, live }
}

export function RaceRecord({ race, opponent, onHome }: { race: RaceSession; opponent: string; onHome: () => void }) {
  const result = race.result
  const count = race.plan.questions.length
  return <>
    <h1>{race.status === 'cancelled' ? '중단된 경쟁' : '경쟁 결과'}</h1>
    <p className="intro">{race.plan.problemSet.title} · {opponent} · 예상 시간 {formatDuration(race.plan.expectedSeconds)}</p>
    {race.roundMemo && <p className="muted">회차·범위 메모 · {race.roundMemo}</p>}
    {race.finishedAt !== undefined && <p className="muted">
      기록 시각 <time dateTime={new Date(race.finishedAt).toISOString()}>{formatRecordDate(race.finishedAt)}</time>
    </p>}
    {race.clock.events.length > 0 && <p className="warning">기기 시각 이상이 감지된 기록입니다. 결과를 해석할 때 참고하세요.</p>}
    {result && <section className="panel">
      <h2><span className={`race-outcome ${result.outcome}`}>{outcomeLabels[result.outcome]}</span></h2>
      {result.outcome === 'win' && <p className="reward-credit"><strong>승리 보상 +{WIN_POINTS}P</strong> · 보상 포인트</p>}
      {race.opponentFastForwarded !== undefined && <p>
        {race.opponentFastForwarded ? '경쟁자 빨리감기 적용' : '경쟁자 빨리감기 없음'} · 원래 풀이 시간 {formatDuration(race.plan.totalSeconds)}
      </p>}
      <div className="simulation-scroll" role="region" aria-label="점수 비교" tabIndex={0}>
        <table className="race-scores">
          <thead><tr><th scope="col">항목</th><th scope="col">나</th><th scope="col">{opponent}</th></tr></thead>
          <tbody>
            <tr><th scope="row">완료 시간</th><td>{formatDuration(result.user.seconds)}</td><td>{formatDuration(result.opponent.seconds)}</td></tr>
            <tr><th scope="row">오답 수와 비율</th><td>{result.user.wrong}/{count} · {percent.format(result.user.wrongRate)}</td>
              <td>{result.opponent.wrong}/{count} · {percent.format(result.opponent.wrongRate)}</td></tr>
            <tr><th scope="row">시간 점수 기여</th><td>{scoreNumber.format(-result.user.timeDeduction)}</td>
              <td>{scoreNumber.format(-result.opponent.timeDeduction)}</td></tr>
            <tr><th scope="row">정확도 점수 기여</th><td>{scoreNumber.format(-result.user.accuracyDeduction)}</td>
              <td>{scoreNumber.format(-result.opponent.accuracyDeduction)}</td></tr>
            <tr><th scope="row">총점</th><td>{scoreNumber.format(result.user.total)}</td><td>{scoreNumber.format(result.opponent.total)}</td></tr>
          </tbody>
        </table>
      </div>
    </section>}
    {race.manualWrong && result && <section className="panel">
      <h2>내 난이도별 오답</h2>
      <p>정답 {count - result.user.wrong}개 · 오답 {result.user.wrong}개</p>
      <p>{DIFFICULTIES.map(level => `${level} ${race.manualWrong![level]}개`).join(' · ')}</p>
    </section>}
    {race.status === 'cancelled' && <p>중단 기록으로 보관했습니다.</p>}
    <div className="result-actions"><button type="button" className="primary" onClick={onHome}>메인 화면으로</button></div>
  </>
}

export function RaceView({ race, opponent, repository, onChanged, beginWrite, endWrite, writing, shown, onHome,
  rewards, quote, onStart, countdownPending }: {
  race: RaceSession
  opponent: string
  repository: RaceRepository
  onChanged: (race: RaceSession) => void
  beginWrite: () => boolean
  endWrite: () => void
  writing: boolean
  shown: boolean
  onHome: () => void
  rewards?: RewardSummary
  quote: ReturnType<typeof selectDailyQuote>
  onStart: () => void
  countdownPending: boolean
}) {
  const [clock, setClock] = useState(() => displayClock(race))
  const [notice, setNotice] = useState('')
  const seen = useRef(0)
  const [draft, setDraft] = useState(race.draft)
  const draftRef = useRef(draft)
  const [wrongCounts, setWrongCounts] = useState(() => countFields(race))
  const countRef = useRef(wrongCounts)
  const manualCaps = race.plan.problemSet.sourceType === 'manual' ? race.plan.problemSet.counts : undefined
  const countsDirty = !!manualCaps && !sameCountFields(wrongCounts, countFields(race))
  const [allCorrect, setAllCorrect] = useState(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [manualDraft, setManualDraft] = useState(false)
  const running = useRef(false)
  const current = useRef(race)
  const callbacks = useRef({ onChanged, repository })
  callbacks.current = { onChanged, repository }
  const clockEvent = useRef<ClockSignal | undefined>(undefined)
  const active = isActive(race.status)

  function syncDraft(previous: RaceSession, next: RaceSession, submitted?: Partial<DifficultyCounts>) {
    if (next.plan.problemSet.sourceType === 'manual') {
      const before = countFields(previous)
      const after = countFields(next)
      const fieldMatches = (level: Difficulty) => {
        const value = countRef.current[level].trim()
        return (value === '' ? undefined : Number(value)) === submitted?.[level]
      }
      if (sameCountFields(countRef.current, before) || (submitted && DIFFICULTIES.every(fieldMatches))) {
        countRef.current = after
        setWrongCounts(after)
      } else if (!sameCountFields(before, after) && !sameCountFields(countRef.current, after)) {
        setManualDraft(true)
        setError('다른 화면에서 채점 초안이 바뀌었습니다. 오답 수를 확인한 뒤 다시 저장해 주세요.')
      }
    } else if (draftRef.current === previous.draft) {
      draftRef.current = next.draft
      setDraft(next.draft)
    } else if (previous.draft !== next.draft && draftRef.current !== next.draft) {
      setManualDraft(true)
      setError('다른 화면에서 채점 초안이 바뀌었습니다. 현재 입력을 확인한 뒤 초안 저장 또는 채점 확정을 누르세요.')
    }
    current.current = next
  }

  useEffect(() => {
    const previous = current.current
    if (!running.current && race.revision > previous.revision) syncDraft(previous, race)
  }, [race])

  async function dispatch(action: RaceAction, at: number, background = false) {
    const previous = current.current
    if (running.current || (!background && !beginWrite())) return
    running.current = true
    setPending(true)
    if (!background) setError('')
    try {
      const observed = clockEvent.current
      const next = await repository.updateRace(previous.id, previous.revision, action, at, observed)
      if (observed === clockEvent.current) clockEvent.current = undefined
      syncDraft(previous, next, action.type === 'manual-draft' || action.type === 'manual-grade' ? action.counts : undefined)
      if (next.status !== previous.status) {
        const pauseOnNewCompletion = next.status === 'paused' && !observed &&
          opponentProgress(next.plan, effectiveElapsedSeconds(next, at)).completed > seen.current
        setClock(displayClock(next, Date.now(), pauseOnNewCompletion))
      }
      callbacks.current.onChanged(next)
      const timeActionBlocked = (next.status === 'running' && (action.type === 'pause' || action.type === 'complete')) ||
        (next.status === 'paused' && action.type === 'resume')
      if (timeActionBlocked) setError('기기 시각을 확인한 뒤 다시 시도하세요.')
    } catch (cause) {
      const stale = cause instanceof RaceChangedError
      if (!background || !stale) setError(message(cause))
      if (!background && (action.type === 'draft' || action.type === 'manual-draft')) setManualDraft(true)
      if (stale) {
        try {
          const next = await repository.race(previous.id)
          if (next) {
            syncDraft(previous, next)
            callbacks.current.onChanged(next)
          }
        } catch (readError) { setError(message(readError)) }
      }
    } finally {
      running.current = false
      setPending(false)
      if (!background) endWrite()
    }
  }

  const dispatchRef = useRef(dispatch)
  dispatchRef.current = dispatch

  useEffect(() => {
    if (!active) return
    let previous = { wall: Date.now(), monotonic: performance.now() }
    let lastCheck = previous.monotonic - CLOCK_CHECKPOINT_MS
    let wasVisible = document.visibilityState === 'visible'
    let timer: number | undefined
    let noticeTimer: number | undefined
    setNotice('')
    const tick = (resumed = false) => {
      window.clearTimeout(timer)
      const sample = { wall: Date.now(), monotonic: performance.now() }
      const visible = document.visibilityState === 'visible'
      const signal = clockSignal(previous, sample)
      if (signal === 'backward' || (signal && wasVisible && visible)) clockEvent.current = signal
      const gap = sample.monotonic - previous.monotonic
      const live = shown && visible && wasVisible && !resumed && !signal && gap <= 2000
      previous = sample
      wasVisible = visible
      const session = current.current
      if (session.status === 'running' || session.status === 'paused') {
        const { completed } = opponentProgress(session.plan, effectiveElapsedSeconds(session, sample.wall))
        if (session.status === 'running') setClock(displayClock(session, sample.wall, live && completed > seen.current))
        if (session.status === 'running' && live && completed === seen.current + 1) {
          setNotice(session.plan.problemSet.sourceType === 'manual' ? String(completed) : session.plan.questions[completed - 1].number)
          window.clearTimeout(noticeTimer)
          noticeTimer = window.setTimeout(() => setNotice(''), 2800)
        }
        seen.current = Math.max(seen.current, completed)
      }
      if (!visible || resumed) {
        window.clearTimeout(noticeTimer)
        setNotice('')
      }
      const due = session.status === 'waiting'
      const elapsed = sample.monotonic - lastCheck
      if (!running.current && (due || elapsed >= CLOCK_CHECKPOINT_MS ||
        (clockEvent.current && elapsed >= 1000) ||
        (sample.wall < session.clock.observedAt && elapsed >= 1000))) {
        lastCheck = sample.monotonic
        void dispatchRef.current({ type: 'observe' }, sample.wall, true)
      }
      timer = window.setTimeout(() => tick(), nextRaceDisplayTick(session, sample.wall))
    }
    const resume = () => tick(true)
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('focus', resume)
    window.addEventListener('pageshow', resume)
    resume()
    return () => {
      window.clearTimeout(timer)
      window.clearTimeout(noticeTimer)
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('focus', resume)
      window.removeEventListener('pageshow', resume)
    }
  }, [active, race.id, race.startedAt, race.status, race.timing?.runStartedAt, shown])

  useEffect(() => {
    if (race.status !== 'grading' || manualDraft || pending || writing) return
    let action: RaceAction
    if (manualCaps) {
      if (!countsDirty) return
      try { action = { type: 'manual-draft', counts: readWrongCounts(wrongCounts, manualCaps, false) } }
      catch { return }
    } else {
      if (draft === race.draft) return
      action = { type: 'draft', text: draft }
    }
    const timer = window.setTimeout(() => {
      if (!running.current) void dispatchRef.current(action, Date.now())
    }, 350)
    return () => window.clearTimeout(timer)
  }, [draft, race.draft, race.status, manualDraft, pending, writing, manualCaps, countsDirty, wrongCounts])

  function changeDraft(text: string) {
    draftRef.current = text
    setDraft(text)
    setManualDraft(false)
  }

  function editCount(level: Difficulty, value: string) {
    const next = { ...countRef.current, [level]: value }
    countRef.current = next
    setWrongCounts(next)
    setError('')
    setManualDraft(false)
  }

  function saveCounts(final: boolean) {
    if (!manualCaps) return
    try {
      if (final) {
        const complete = readWrongCounts(countRef.current, manualCaps, true) as DifficultyCounts
        void dispatch({ type: 'manual-grade', counts: complete }, Date.now())
      } else {
        void dispatch({ type: 'manual-draft', counts: readWrongCounts(countRef.current, manualCaps, false) }, Date.now())
      }
    } catch (cause) { setError(message(cause)) }
  }

  if (!active) return <RaceRecord race={race} opponent={opponent} onHome={onHome} />
  const clockMatches = clock.runStartedAt === (race.timing?.runStartedAt ?? race.startedAt)
  const wall = clockMatches ? clock.wall : Date.now()
  const elapsed = effectiveElapsedSeconds(race, wall)
  const progress = opponentProgress(race.plan, race.userElapsedSeconds === undefined ? elapsed : race.plan.totalSeconds)
  const blocked = pending || writing
  return <>
    {race.status === 'prepared' || race.status === 'running' ? <div className="race-daily-heading">
      <h1>{raceLabels[race.status]}</h1>
      <DailyQuote quote={quote} variant="race" />
    </div> : <h1>{raceLabels[race.status]}</h1>}
    <p className="intro">{race.plan.problemSet.title} · {opponent}</p>
    {race.roundMemo && <p className="muted">회차·범위 메모 · {race.roundMemo}</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {race.clock.events.length > 0 && <p className="warning">기기 시각 역행 또는 불일치가 감지되어 기록했습니다.</p>}
    {race.status === 'prepared' ? <section className="panel">
      <h2>경쟁 계획 저장 완료</h2>
      <p>예상 시간 {formatDuration(race.plan.expectedSeconds)} · 총 {race.plan.questions.length}문제</p>
      <p className="muted">{race.plan.timeSelection?.source === 'recommended' ? '기록 기반 추천 시간' :
        race.plan.timeSelection?.source === 'manual' ? '직접 입력 시간' : '시간 출처 미상'}</p>
      {race.candidateId && <p>선택한 상대와 경쟁을 시작합니다.</p>}
      <p>실행 중에는 화면을 닫아도 시간이 흐릅니다. 쉬려면 경쟁 화면에서 잠시 중단을 누르세요.</p>
      <RewardGoal summary={rewards} />
      <button type="button" className="primary" disabled={blocked || countdownPending} onClick={onStart}>
        경쟁 시작
      </button>
    </section> : <section className="panel">
      <dl className="restore-totals"><div><dt>내 경과 시간</dt><dd>{formatDuration(elapsed)}</dd></div></dl>
      {race.status === 'paused' && <p>이어하기를 누를 때까지 내 시간과 상대 진행이 멈춰 있어요.</p>}
      <section className="opponent-race" aria-label="상대 진행 상황">
        <h2>{opponent}</h2>
        <dl className="restore-totals opponent-stats">
          <div><dt>경쟁자 상태</dt><dd>{progress.status}</dd></div>
        </dl>
        <OpponentGauge completed={progress.completed} total={race.plan.questions.length} shown={shown}
          live={clockMatches && clock.live}
          phase={race.status === 'running' || race.status === 'paused' ? race.status : 'settled'} />
        {progress.status === '막힘' && <p>상대가 잠시 고민 중</p>}
        {progress.completed === race.plan.questions.length - 1 && <p><strong>상대에게 마지막 한 문제가 남았어요</strong></p>}
        {progress.status === '완료' && <p><strong>상대 풀이 완료</strong> · 정확도까지 채점한 뒤 승패가 결정돼요</p>}
        <div role="status" aria-atomic="true">
          {notice && shown && race.status === 'running' && <p className="opponent-notice" key={notice}>{opponent}가 {manualCaps ? `문제 ${notice}개를 완료했어` : `${notice}번 문제를 완료했어`}</p>}
        </div>
      </section>
      {race.status === 'running' && <div className="actions">
        <button type="button" className="primary" disabled={blocked}
          onClick={() => void dispatch({ type: 'complete' }, Date.now())}>내 풀이 완료</button>
        <button type="button" disabled={blocked} onClick={() => void dispatch({ type: 'pause' }, Date.now())}>잠시 중단</button>
      </div>}
      {race.status === 'paused' && <button type="button" className="primary" disabled={blocked}
        onClick={() => void dispatch({ type: 'resume' }, Date.now())}>이어하기</button>}
      {race.opponentFastForwarded && <p>남은 경쟁자 행동을 빨리감기했습니다.</p>}
      {race.status === 'waiting' && <p role="status">채점 결과를 불러오는 중입니다.</p>}
    </section>}
    {race.status === 'grading' && manualCaps && <section className="panel manual-grading">
      <h2>난이도별 오답 입력</h2>
      <p>틀렸거나 풀지 못한 문제 수를 난이도별로 입력하세요. 오답이 없으면 0을 입력하세요.</p>
      <div className="manual-count-grid">{DIFFICULTIES.map(level => <div key={level}>
        <label htmlFor={`wrong-count-${level}`}>{level} 오답 수</label>
        <input id={`wrong-count-${level}`} inputMode="numeric" type="text" value={wrongCounts[level]} disabled={blocked || manualCaps[level] === 0}
          onChange={event => editCount(level, event.target.value)} aria-describedby={`wrong-cap-${level}`} />
        <small id={`wrong-cap-${level}`} className="muted">최대 {manualCaps[level]}개</small>
      </div>)}</div>
      <p role="status">{!countsDirty ? '채점 초안이 저장되었습니다.' : pending ? '저장 중…' : '저장되지 않은 채점 초안이 있습니다.'}</p>
      <div className="actions">
        <button type="button" disabled={blocked || !countsDirty} onClick={() => saveCounts(false)}>채점 초안 저장</button>
        <button type="button" className="primary" disabled={blocked} onClick={() => saveCounts(true)}>채점 확정</button>
      </div>
    </section>}
    {race.status === 'grading' && !manualCaps && <section className="panel">
      <h2>오답 입력</h2>
      <p>직접 채점한 뒤 틀렸거나 풀지 못한 문항 번호를 입력하세요. 예: 1, 3-1</p>
      <p className="muted">사용 가능한 문항: {race.plan.questions.map(q => q.number).join(', ')}</p>
      <label className="field-label" htmlFor="race-draft">오답 문항 번호</label>
      <textarea id="race-draft" rows={3} maxLength={MAX_DRAFT_LENGTH} value={draft} onChange={e => changeDraft(e.target.value)} />
      <label className="restore-check"><input type="checkbox" checked={allCorrect}
        onChange={e => setAllCorrect(e.target.checked)} />오답이 없으며 전부 정답임을 확인합니다</label>
      <p role="status">{draft === race.draft ? '채점 초안이 저장되었습니다.' : pending ? '저장 중…' : '저장되지 않은 채점 초안이 있습니다.'}</p>
      <div className="actions">
        <button type="button" disabled={blocked || draft === race.draft}
          onClick={() => void dispatch({ type: 'draft', text: draft }, Date.now())}>채점 초안 저장</button>
        <button type="button" className="primary" disabled={blocked}
          onClick={() => void dispatch({ type: 'grade', text: draft, allCorrect }, Date.now())}>채점 확정</button>
      </div>
    </section>}
    <button type="button" disabled={blocked} onClick={() => {
      if (window.confirm('경쟁을 포기할까요? 포기하면 이 경쟁을 이어갈 수 없어요.')) void dispatch({ type: 'cancel' }, Date.now())
    }}>경쟁 포기</button>
  </>
}
