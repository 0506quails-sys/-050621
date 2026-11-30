import { formatDuration, nextRaceDisplayTick } from './presentation'
import { useEffect, useRef, useState } from 'react'
import { CLOCK_CHECKPOINT_MS, clockSignal, elapsedSeconds, isActive, MAX_DRAFT_LENGTH, opponentProgress,
  type ClockSignal, type RaceAction, type RaceSession } from '../domain/race'
import { RaceChangedError, type RaceRepository } from '../storage/races'
import { storageMessage } from '../storage/repository'

const number = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 3 })
const percent = new Intl.NumberFormat('ko-KR', { style: 'percent', maximumFractionDigits: 2 })

export const raceLabels = {
  prepared: '경쟁 준비', running: '경쟁 중', grading: '채점하기', waiting: '결과 확인',
  completed: '완료', cancelled: '중단',
} satisfies Record<RaceSession['status'], string>

function message(cause: unknown) {
  return cause instanceof Error && !(cause instanceof DOMException) ? cause.message : storageMessage(cause)
}

export function RaceRecord({ race, opponent }: { race: RaceSession; opponent: string }) {
  const result = race.result
  const count = race.plan.questions.length
  return <>
    <h1>{race.status === 'cancelled' ? '중단된 경쟁' : '경쟁 결과'}</h1>
    <p className="intro">{race.plan.problemSet.title} · {opponent} · 예상 시간 {formatDuration(race.plan.expectedSeconds)}</p>
    {race.finishedAt !== undefined && <p className="muted">
      기록 시각 <time dateTime={new Date(race.finishedAt).toISOString()}>{new Date(race.finishedAt).toLocaleString('ko-KR')}</time>
    </p>}
    {race.clock.events.length > 0 && <p className="warning">기기 시각 이상이 감지된 기록입니다. 결과를 해석할 때 참고하세요.</p>}
    {result && <section className="panel">
      <h2>{result.outcome === 'win' ? '승리' : result.outcome === 'loss' ? '패배' : '무승부'}</h2>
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
            <tr><th scope="row">시간 점수 기여</th><td>{number.format(-result.user.timeDeduction)}</td>
              <td>{number.format(-result.opponent.timeDeduction)}</td></tr>
            <tr><th scope="row">정확도 점수 기여</th><td>{number.format(-result.user.accuracyDeduction)}</td>
              <td>{number.format(-result.opponent.accuracyDeduction)}</td></tr>
            <tr><th scope="row">총점</th><td>{number.format(result.user.total)}</td><td>{number.format(result.opponent.total)}</td></tr>
          </tbody>
        </table>
      </div>
    </section>}
    {race.status === 'cancelled' && <p>중단 기록으로 보관했습니다.</p>}
  </>
}

export function RaceView({ race, opponent, repository, onChanged, beginWrite, endWrite, writing }: {
  race: RaceSession
  opponent: string
  repository: RaceRepository
  onChanged: (race: RaceSession) => void
  beginWrite: () => boolean
  endWrite: () => void
  writing: boolean
}) {
  const [now, setNow] = useState(Date.now)
  const [draft, setDraft] = useState(race.draft)
  const draftRef = useRef(draft)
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

  function syncDraft(previous: RaceSession, next: RaceSession) {
    if (draftRef.current === previous.draft) {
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
      syncDraft(previous, next)
      setNow(Date.now())
      callbacks.current.onChanged(next)
      if (action.type === 'complete' && next.status === 'running') {
        setError('현재 시각이 시작 시각보다 이릅니다. 기기 시각을 확인하거나 경쟁을 중단하세요.')
      }
    } catch (cause) {
      const stale = cause instanceof RaceChangedError
      if (!background || !stale) setError(message(cause))
      if (!background && action.type === 'draft') setManualDraft(true)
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
    const tick = () => {
      window.clearTimeout(timer)
      const sample = { wall: Date.now(), monotonic: performance.now() }
      const visible = document.visibilityState === 'visible'
      const signal = clockSignal(previous, sample)
      if (signal === 'backward' || (signal && wasVisible && visible)) clockEvent.current = signal
      previous = sample
      wasVisible = visible
      setNow(sample.wall)
      const session = current.current
      const due = session.status === 'waiting'
      const elapsed = sample.monotonic - lastCheck
      if (!running.current && (due || elapsed >= CLOCK_CHECKPOINT_MS ||
        (clockEvent.current && elapsed >= 1000) ||
        (sample.wall < session.clock.observedAt && elapsed >= 1000))) {
        lastCheck = sample.monotonic
        void dispatchRef.current({ type: 'observe' }, sample.wall, true)
      }
      timer = window.setTimeout(tick, nextRaceDisplayTick(session, sample.wall))
    }
    document.addEventListener('visibilitychange', tick)
    window.addEventListener('focus', tick)
    window.addEventListener('pageshow', tick)
    tick()
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', tick)
      window.removeEventListener('focus', tick)
      window.removeEventListener('pageshow', tick)
    }
  }, [active, race.id, race.startedAt])

  useEffect(() => {
    if (race.status !== 'grading' || draft === race.draft || manualDraft || pending || writing) return
    const timer = window.setTimeout(() => {
      if (!running.current) void dispatchRef.current({ type: 'draft', text: draft }, Date.now())
    }, 350)
    return () => window.clearTimeout(timer)
  }, [draft, race.draft, race.status, manualDraft, pending, writing])

  function changeDraft(text: string) {
    draftRef.current = text
    setDraft(text)
    setManualDraft(false)
  }

  if (!active) return <RaceRecord race={race} opponent={opponent} />
  const elapsed = race.startedAt === undefined ? 0 : elapsedSeconds(race.startedAt, now)
  const progress = opponentProgress(race.plan, race.userElapsedSeconds === undefined ? elapsed : race.plan.totalSeconds)
  const blocked = pending || writing
  return <>
    <h1>{raceLabels[race.status]}</h1>
    <p className="intro">{race.plan.problemSet.title} · {opponent}</p>
    {error && <p className="error" role="alert">{error}</p>}
    {race.clock.events.length > 0 && <p className="warning">기기 시각 역행 또는 불일치가 감지되어 기록했습니다.</p>}
    {race.status === 'prepared' ? <section className="panel">
      <h2>경쟁 계획 저장 완료</h2>
      <p>예상 시간 {formatDuration(race.plan.expectedSeconds)} · 총 {race.plan.questions.length}문제</p>
      {race.opponentPlanExposed && <p>시뮬레이션에서 선택한 상대의 행동표를 그대로 사용합니다.</p>}
      <p>시작 후에는 화면을 닫아도 시간이 흐릅니다.</p>
      <button type="button" className="primary" disabled={blocked} onClick={() => void dispatch({ type: 'start' }, Date.now())}>
        경쟁 시작
      </button>
    </section> : <section className="panel">
      <dl className="restore-totals">
        <div><dt>내 경과 시간</dt><dd>{formatDuration(race.userElapsedSeconds ?? elapsed)}</dd></div>
        <div><dt>경쟁자 상태</dt><dd>{progress.status}</dd></div>
        <div><dt>경쟁자 완료</dt><dd>{progress.completed} / {race.plan.questions.length}문제</dd></div>
      </dl>
      <progress aria-label="경쟁자 완료 문항" value={progress.completed} max={race.plan.questions.length}
        className="race-progress" />
      {race.status === 'running' && <button type="button" className="primary" disabled={blocked}
        onClick={() => void dispatch({ type: 'complete' }, Date.now())}>내 풀이 완료</button>}
      {race.opponentFastForwarded && <p>남은 경쟁자 행동을 빨리감기했습니다.</p>}
      {race.status === 'waiting' && <p role="status">채점 결과를 불러오는 중입니다.</p>}
    </section>}
    {race.status === 'grading' && <section className="panel">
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
      if (window.confirm('경쟁을 중단하고 중단 기록으로 남길까요?')) void dispatch({ type: 'cancel' }, Date.now())
    }}>경쟁 중단</button>
  </>
}
