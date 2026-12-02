import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { expectedSeconds, manualCounts, type ManualProblemInput, type ManualProblemSet,
  type ProblemSet, type ProblemTimeSource } from '../domain/problems'
import type { RaceSession } from '../domain/race'
import { DIFFICULTIES } from '../domain/settings'
import { recommendTime } from '../domain/timeRecommendation'
import { storageMessage } from '../storage/repository'
import { Counts } from './Problems'
import { formatDuration } from './presentation'
import './manual-sets.css'

export function StudySets({ records, writing, onDetail, onPrepare, onCreate, onRegister }: {
  records: ProblemSet[]
  writing: boolean
  onDetail: (record: ProblemSet) => void
  onPrepare: (record: ProblemSet) => void
  onCreate: () => void
  onRegister: () => void
}) {
  const manuals = records.filter((record): record is ManualProblemSet => record.sourceType === 'manual')
  const active = manuals.filter(record => !record.archived)
  const archived = manuals.filter(record => record.archived)
  const analyzed = records.filter(record => record.sourceType !== 'manual')
  function cards(sets: ProblemSet[]) {
    return <ul className="cards study-cards">{sets.map(record => <li className="panel card" key={record.id}>
      <p className="subject">{record.subject}</p>
      <h3><button className="plain" type="button" disabled={writing} onClick={() => onDetail(record)}>{record.title}</button></h3>
      <Counts data={record} />
      <p className="expected"><strong>기본 예상 시간</strong> {formatDuration(record.defaultExpectedSeconds)}</p>
      <div className="actions study-card-actions">
        {record.sourceType === 'manual' && record.archived ? <span className="muted">보관됨</span> :
          <button type="button" disabled={writing} onClick={() => onPrepare(record)}>경쟁 준비</button>}
      </div>
    </li>)}</ul>
  }
  return <>
    <section className="study-group" aria-labelledby="study-manual-title">
      <div className="heading study-group-heading">
        <h2 id="study-manual-title">저장 세트</h2>
        <button type="button" className="primary" disabled={writing} onClick={onCreate}>저장 세트 만들기</button>
      </div>
      {active.length ? cards(active) : <p>문제 수와 난이도만 입력해 반복해서 쓸 세트를 만들 수 있어요.</p>}
      {archived.length > 0 && <details><summary>보관된 저장 세트</summary>{cards(archived)}</details>}
    </section>
    <section className="study-group" aria-labelledby="study-analyzed-title">
      <div className="heading study-group-heading">
        <h2 id="study-analyzed-title">분석 세트</h2>
        <button type="button" disabled={writing} onClick={onRegister}>분석 JSON 등록</button>
      </div>
      {analyzed.length ? cards(analyzed) : <section className="panel empty">
        <h3>{records.length ? '분석 세트가 없어요' : '아직 등록한 문제 세트가 없어요'}</h3>
        <p>GPT에서 받은 문제 JSON을 붙여넣거나 파일로 등록하세요.</p>
      </section>}
    </section>
  </>
}

function message(cause: unknown) {
  return cause instanceof Error && !(cause instanceof DOMException) ? cause.message : storageMessage(cause)
}

export function ManualSetEditor({ current, races, writing, onSave, onCancel, onDirty, visible }: {
  current?: ManualProblemSet
  races?: RaceSession[]
  writing: boolean
  onSave: (input: ManualProblemInput, time: number, source: ProblemTimeSource, original?: ManualProblemSet) => Promise<void>
  onCancel: () => void
  onDirty: (dirty: boolean) => void
  visible: boolean
}) {
  const original = useRef(current)
  const [title, setTitle] = useState(current?.title ?? '')
  const [subject, setSubject] = useState(current?.subject ?? '')
  const [counts, setCounts] = useState(() => ({ 하: String(current?.counts.하 ?? 0), 중: String(current?.counts.중 ?? 0), 상: String(current?.counts.상 ?? 0) }))
  const [time, setTime] = useState(() => ({
    minutes: current ? String(Math.floor(current.defaultExpectedSeconds / 60)) : '0',
    seconds: current ? String(current.defaultExpectedSeconds % 60) : '0', source: current?.timeSource as ProblemTimeSource | undefined,
  }))
  const [error, setError] = useState('')
  const saving = useRef(false)
  const id = current ? 'edit-manual' : 'new-manual'
  const total = Object.values(counts).reduce((sum, count) => sum + (/^\d+$/.test(count) ? Number(count) : 0), 0)
  const recommendation = useMemo(() => {
    if (!subject.trim() || !races) return
    try { return recommendTime({ sourceType: 'manual', title: title.trim(), subject: subject.trim(), counts: manualCounts(counts) }, races) }
    catch { return undefined }
  }, [counts, races, subject, title])
  const auto = time.source === undefined && recommendation
  const minutes = auto ? String(Math.floor(auto.seconds / 60)) : time.minutes
  const seconds = auto ? String(auto.seconds % 60) : time.seconds
  const stale = !!original.current && current?.revision !== original.current.revision
  const readOnly = writing || stale || !!current?.archived
  const dirty = !!error || title !== (original.current?.title ?? '') || subject !== (original.current?.subject ?? '') ||
    DIFFICULTIES.some(level => counts[level] !== String(original.current?.counts[level] ?? 0)) ||
    minutes !== (original.current ? String(Math.floor(original.current.defaultExpectedSeconds / 60)) : '0') ||
    seconds !== (original.current ? String(original.current.defaultExpectedSeconds % 60) : '0') ||
    time.source?.mode !== original.current?.timeSource?.mode

  useEffect(() => { onDirty(dirty) }, [dirty, onDirty])
  useEffect(() => () => onDirty(false), [onDirty])

  async function save(event: FormEvent) {
    event.preventDefault()
    if (saving.current || readOnly || !visible) return
    setError('')
    saving.current = true
    try {
      if (!title.trim() || !subject.trim()) throw new Error('제목과 과목을 입력하세요.')
      const input = { title: title.trim(), subject: subject.trim(), counts: manualCounts(counts) }
      const source = auto ? { mode: 'recommended', recommendation: auto } as const : time.source ?? { mode: 'manual' }
      await onSave(input, expectedSeconds(minutes, seconds), source, original.current)
      if (!original.current) {
        setTitle('')
        setSubject('')
        setCounts({ 하: '0', 중: '0', 상: '0' })
        setTime({ minutes: '0', seconds: '0', source: undefined })
      }
    } catch (cause) { setError(message(cause)) }
    finally { saving.current = false }
  }

  function changeTime(field: 'minutes' | 'seconds', value: string) {
    setTime({ minutes, seconds, [field]: value, source: { mode: 'manual' } })
    setError('')
  }

  function applyRecommendation() {
    if (!recommendation) return
    setTime({ minutes: String(Math.floor(recommendation.seconds / 60)), seconds: String(recommendation.seconds % 60),
      source: { mode: 'recommended', recommendation } })
    setError('')
  }

  if (!visible) return null
  return <>
    <h1>{current ? '저장 세트 수정' : '저장 세트 만들기'}</h1>
    {stale && <p role="alert" className="warning">다른 화면에서 세트가 바뀌었어요. 돌아간 뒤 최신 세트를 다시 열어 주세요.</p>}
    {current?.archived && <p role="status">보관된 세트는 수정할 수 없어요.</p>}
    <form className="panel manual-form" noValidate onSubmit={save}>
      <fieldset disabled={readOnly}>
        <label htmlFor={`${id}-title`}>제목</label>
        <input id={`${id}-title`} type="text" maxLength={120} value={title} onChange={event => { setTitle(event.target.value); setError('') }} />
        <label htmlFor={`${id}-subject`}>과목</label>
        <input id={`${id}-subject`} type="text" maxLength={80} value={subject} onChange={event => {
          setSubject(event.target.value); setError('')
          if (time.source?.mode === 'recommended') setTime(previous => ({ ...previous, source: { mode: 'manual' } }))
        }} />
        <fieldset className="manual-counts">
          <legend>난이도별 문제 수</legend>
          <div className="manual-count-grid">{DIFFICULTIES.map(level => <label key={level}>
            {level} 문제 수<input type="text" inputMode="numeric" value={counts[level]} onChange={event => {
              setCounts(previous => ({ ...previous, [level]: event.target.value })); setError('')
              if (time.source?.mode === 'recommended') setTime(previous => ({ ...previous, source: { mode: 'manual' } }))
            }} />
          </label>)}</div>
          <p>총 {Number.isFinite(total) ? total : '—'}문제 · 1~500문제</p>
        </fieldset>
        <fieldset className="manual-time">
          <legend>기본 예상 시간</legend>
          {recommendation ? <><p>기록 기반 추천 {formatDuration(recommendation.seconds)} · 최근 기록 {recommendation.sampleCount}회 참고</p>
            <button type="button" onClick={applyRecommendation}>추천 시간 적용</button></> :
            races && <p>추천에 필요한 기록이 부족해요. 예상 시간을 직접 입력하세요.</p>}
          <div className="time-fields">
            <label>분<input inputMode="numeric" value={minutes} onChange={event => changeTime('minutes', event.target.value)} /></label>
            <label>초<input inputMode="numeric" value={seconds} onChange={event => changeTime('seconds', event.target.value)} /></label>
          </div>
        </fieldset>
        {error && <p role="alert" className="error">{error}</p>}
        <div className="actions">
          <button type="submit" className="primary">{writing ? '저장 중…' : '저장 세트 저장'}</button>
          <button type="button" onClick={onCancel}>취소</button>
        </div>
      </fieldset>
    </form>
  </>
}

export function ManualSetActions({ record, writing, onEdit, onDuplicate, onArchive }: {
  record: ManualProblemSet
  writing: boolean
  onEdit: () => void
  onDuplicate: () => Promise<void>
  onArchive: () => Promise<void>
}) {
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  async function run(action: () => Promise<void>) {
    if (pending.current || writing) return
    pending.current = true
    setError('')
    try { await action(); setConfirm(false) }
    catch (cause) { setError(message(cause)) }
    finally { pending.current = false }
  }
  return <div className="manual-detail-actions">
    {record.archived && <p className="muted">보관됨</p>}
    {error && <p role="alert" className="error">{error}</p>}
    {confirm && !record.archived ? <>
      <p>보관하면 새 경쟁을 시작할 수 없어요. 이전 기록은 남습니다.</p>
      <div className="actions">
        <button type="button" className="primary" disabled={writing} onClick={() => void run(onArchive)}>보관 확인</button>
        <button type="button" disabled={writing} onClick={() => setConfirm(false)}>취소</button>
      </div>
    </> : <div className="actions">
      {!record.archived && <button type="button" disabled={writing} onClick={onEdit}>저장 세트 수정</button>}
      <button type="button" disabled={writing} onClick={() => void run(onDuplicate)}>저장 세트 복제</button>
      {!record.archived && <button type="button" disabled={writing} onClick={() => setConfirm(true)}>저장 세트 보관</button>}
    </div>}
  </div>
}
