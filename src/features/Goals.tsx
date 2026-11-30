import { useEffect, useRef, useState } from 'react'
import { addDays, editedSchedule, goalDayStatus, goalMetrics, goalWeekday, scheduleDates,
  type Goal, type GoalCheck, type GoalData, type GoalScheduleInput } from '../domain/goals'
import { storageMessage } from '../storage/repository'
import './goals.css'

interface GoalActions {
  data?: GoalData
  today: string
  writing: boolean
  goalsError: string
  onDetail: (id: string) => void
  onCheck: (goal: Goal, completed: boolean) => Promise<void>
}

interface GoalScreenProps extends GoalActions {
  goalId?: string
  onCreate: (title: string, schedule: GoalScheduleInput, previewDate: string) => Promise<void>
  onEdit: (goal: Goal, schedule: GoalScheduleInput, previewDate: string) => Promise<void>
  onArchive: (goal: Goal) => Promise<void>
  onHome: () => void
  onDirty: (dirty: boolean) => void
}

const week = [
  { day: 1, label: '월' }, { day: 2, label: '화' }, { day: 3, label: '수' },
  { day: 4, label: '목' }, { day: 5, label: '금' }, { day: 6, label: '토' }, { day: 0, label: '일' },
]
const statusClasses = {
  완료: 'is-done', 미실천: 'is-missed', '오늘 예정': 'is-today',
  '미래 예정': 'is-upcoming', '쉬는 날': 'is-rest',
}
const scoreFormat = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2 })
const percent = (value: number) => `${Math.round(value)}%`

function goalError(cause: unknown) {
  return cause instanceof Error && !(cause instanceof DOMException) ? cause.message : storageMessage(cause)
}

function TodayCheck({ goal, checks, today, writing, onCheck }: {
  goal: Goal
  checks: GoalCheck[]
  today: string
  writing: boolean
  onCheck: GoalActions['onCheck']
}) {
  const [error, setError] = useState('')
  const pending = useRef(false)
  const completed = checks.some(check => check.date === today && check.completed)
  if (goal.status !== 'active' || !goal.scheduledDates.includes(today)) return null

  async function toggle() {
    if (pending.current || writing) return
    pending.current = true
    setError('')
    try { await onCheck(goal, !completed) }
    catch (cause) { setError(goalError(cause)) }
    finally { pending.current = false }
  }

  return <div className="goal-check">
    <button type="button" className={completed ? undefined : 'primary'} disabled={writing}
      onClick={() => void toggle()}>{completed ? '완료 취소' : '완료 체크'}</button>
    {error && <p role="alert" className="error">{error}</p>}
  </div>
}

export function GoalHome({ data, today, writing, goalsError, onList, onDetail, onCheck }: GoalActions & { onList: () => void }) {
  const goals = data?.goals.filter(goal => goal.status === 'active' && goal.scheduledDates.includes(today))
  return <section className="panel goal-home" aria-labelledby="today-goals">
    <div className="goal-panel-heading">
      <div><h2 id="today-goals">오늘 할 목표</h2><p className="muted">{today} · 한국 시간</p></div>
      <button type="button" disabled={writing} onClick={onList}>장기 목표 경쟁</button>
    </div>
    {goalsError ? <p className="error" role="alert">{goalsError}</p> : !goals ? <p role="status">목표를 불러오는 중…</p> :
      goals.length === 0 ? <p>오늘 예정된 목표가 없어요.</p> :
      <ul className="goal-simple-list">{goals.map(goal => {
        const checks = data?.goalChecks.filter(check => check.goalId === goal.id) ?? []
        return <li key={goal.id}>
          <div>
            <button type="button" className="plain" disabled={writing} onClick={() => onDetail(goal.id)}>{goal.title}</button>
            <p className="muted">{goalDayStatus(goal, checks, today, today)}</p>
          </div>
          <TodayCheck goal={goal} checks={checks} today={today} writing={writing} onCheck={onCheck} />
        </li>
      })}</ul>}
  </section>
}

function defaultSchedule(today: string): GoalScheduleInput {
  return { startDate: today, endDate: addDays(today, 27), weekdays: [], addedDates: [], excludedDates: [] }
}

function existingSchedule(goal: Goal, today: string): GoalScheduleInput {
  return { startDate: goal.startDate, endDate: goal.endDate, weekdays: goal.weekdays,
    addedDates: goal.addedDates.filter(date => date > today), excludedDates: goal.excludedDates.filter(date => date > today) }
}

type Editor = { kind: 'create' } | { kind: 'edit'; goal: Goal }
type Preview = { date: string; dates: string[]; beforeProgress?: number; afterProgress?: number }

function Exceptions({ title, label, action, date, dates, today, startDate, endDate, setDate, onAdd, onRemove }: {
  title: string
  label: string
  action: string
  date: string
  dates: string[]
  today: string
  startDate: string
  endDate: string
  setDate: (date: string) => void
  onAdd: () => void
  onRemove: (date: string) => void
}) {
  const first = startDate > today ? startDate : addDays(today, 1)
  return <div>
    <h3>{title}</h3>
    <div className="goal-date-action">
      <label>{label}<input type="date" value={date} min={first} max={endDate} onChange={event => setDate(event.target.value)} /></label>
      <button type="button" disabled={!date} onClick={onAdd}>{action}</button>
    </div>
    {dates.length > 0 && <ul className="goal-date-chips">{dates.map(item => <li key={item}>
      <time dateTime={item}>{item}</time>
      <button type="button" className="plain" aria-label={`${item} ${label} 제거`} onClick={() => onRemove(item)}>×</button>
    </li>)}</ul>}
  </div>
}

function ScheduleEditor({ editor, today, currentRevision, writing, onCreate, onEdit, onCancel, onSaved }: {
  editor: Editor
  today: string
  currentRevision?: number
  writing: boolean
  onCreate: GoalScreenProps['onCreate']
  onEdit: GoalScreenProps['onEdit']
  onCancel: () => void
  onSaved: () => void
}) {
  const original = editor.kind === 'edit' ? editor.goal : undefined
  const [title, setTitle] = useState('')
  const [schedule, setSchedule] = useState(() => original ? existingSchedule(original, today) : defaultSchedule(today))
  const [addition, setAddition] = useState('')
  const [exclusion, setExclusion] = useState('')
  const [preview, setPreview] = useState<Preview>()
  const [error, setError] = useState('')
  const pending = useRef(false)
  const previewRef = useRef<HTMLElement>(null)
  const stale = original !== undefined && currentRevision !== original.revision

  useEffect(() => { if (preview) previewRef.current?.focus() }, [preview])

  function update(next: GoalScheduleInput) {
    setSchedule(next)
    setPreview(undefined)
    setError('')
  }

  function revisePeriod(key: 'startDate' | 'endDate', value: string) {
    const next = { ...schedule, [key]: value }
    const inPeriod = (date: string) => date >= next.startDate && date <= next.endDate
    update({ ...next, addedDates: next.addedDates.filter(inPeriod), excludedDates: next.excludedDates.filter(inPeriod) })
  }

  function addException(date: string, exclude: boolean) {
    if (!date || date <= today || date < schedule.startDate || date > schedule.endDate) {
      setError('목표 기간 안에서 내일 이후의 날짜를 고르세요.')
      return
    }
    if (exclude) {
      update({ ...schedule, addedDates: schedule.addedDates.filter(item => item !== date),
        excludedDates: [...new Set([...schedule.excludedDates, date])].sort() })
      setExclusion('')
    } else {
      update({ ...schedule, excludedDates: schedule.excludedDates.filter(item => item !== date),
        addedDates: [...new Set([...schedule.addedDates, date])].sort() })
      setAddition('')
    }
  }

  function checkSchedule(event: React.FormEvent) {
    event.preventDefault()
    setError('')
    setPreview(undefined)
    try {
      if (!original && !title.trim()) throw new Error('목표명을 입력하세요.')
      const dates = original ? editedSchedule(original, schedule, today) : scheduleDates(schedule)
      if (dates.length === 0) throw new Error('실천 예정일을 한 날짜 이상 정하세요.')
      if (original) {
        setPreview({ date: today, dates, beforeProgress: goalMetrics(original, [], today).progress,
          afterProgress: goalMetrics({ ...original, scheduledDates: dates }, [], today).progress })
      } else {
        setPreview({ date: today, dates })
      }
    } catch (cause) { setError(goalError(cause)) }
  }

  async function save() {
    if (pending.current || writing || stale || !preview || preview.date !== today) return
    setError('')
    pending.current = true
    try {
      if (original) await onEdit(original, schedule, preview.date)
      else await onCreate(title.trim(), schedule, preview.date)
      onSaved()
    } catch (cause) { setError(goalError(cause)) }
    finally { pending.current = false }
  }

  return <section className="panel goal-editor">
    <h2>{original ? '미래 일정 수정' : '새 목표 만들기'}</h2>
    {original && <p>오늘과 지난 날짜의 일정 및 기록은 그대로 보관됩니다.</p>}
    {stale && <p className="warning" role="alert">다른 화면에서 목표가 바뀌었어요. 수정을 취소하고 최신 일정으로 다시 열어 주세요.</p>}
    {error && <p className="error" role="alert">{error}</p>}
    <form className="goal-form" onSubmit={checkSchedule}>
      <fieldset disabled={writing || stale}>
        {!original && <label>목표명<input type="text" value={title} maxLength={120} required
          onChange={event => { setTitle(event.target.value); setError(''); setPreview(undefined) }} /></label>}
        <div className="goal-period">
          <label>시작일<input type="date" value={schedule.startDate} min={original ? addDays(today, 1) : undefined}
            disabled={!!original && original.startDate <= today} required
            onChange={event => revisePeriod('startDate', event.target.value)} /></label>
          <label>종료일<input type="date" value={schedule.endDate} min={original && schedule.startDate < today ? today : schedule.startDate} required
            onChange={event => revisePeriod('endDate', event.target.value)} /></label>
        </div>
        <fieldset className="goal-weekdays">
          <legend>반복 요일</legend>
          <div className="actions">{week.map(({ day, label }) => <label key={day}>
            <input type="checkbox" checked={schedule.weekdays.includes(day)} onChange={event => update({ ...schedule,
              weekdays: event.target.checked ? [...schedule.weekdays, day] : schedule.weekdays.filter(item => item !== day),
            })} />{label}요일
          </label>)}</div>
        </fieldset>
        <div className="goal-period">
          <Exceptions title="개별 날짜 추가" label="추가 날짜" action="날짜 추가" date={addition}
            dates={schedule.addedDates} today={today} startDate={schedule.startDate} endDate={schedule.endDate} setDate={setAddition}
            onAdd={() => addException(addition, false)} onRemove={date => update({ ...schedule, addedDates: schedule.addedDates.filter(item => item !== date) })} />
          <Exceptions title="개별 날짜 제외" label="제외 날짜" action="날짜 제외" date={exclusion}
            dates={schedule.excludedDates} today={today} startDate={schedule.startDate} endDate={schedule.endDate} setDate={setExclusion}
            onAdd={() => addException(exclusion, true)} onRemove={date => update({ ...schedule, excludedDates: schedule.excludedDates.filter(item => item !== date) })} />
        </div>
        <div className="actions goal-form-actions">
          <button type="submit" className="primary">{original ? '변경 미리보기' : '예정일 미리보기'}</button>
        </div>
      </fieldset>
      <button type="button" disabled={writing} onClick={onCancel}>취소</button>
    </form>
    {preview && <section ref={previewRef} tabIndex={-1} className="goal-preview" aria-labelledby="goal-preview-title">
      <h3 id="goal-preview-title">실천 예정일</h3>
      <p>총 {preview.dates.length}일</p>
      {original && <dl className="restore-totals">
        <div><dt>변경 전 예정일</dt><dd>{original.scheduledDates.length}일</dd></div>
        <div><dt>변경 후 예정일</dt><dd>{preview.dates.length}일</dd></div>
        <div><dt>변경 전 진행률</dt><dd>{percent(preview.beforeProgress!)}</dd></div>
        <div><dt>변경 후 진행률</dt><dd>{percent(preview.afterProgress!)}</dd></div>
      </dl>}
      {original && <p className="muted">총 예정일이 바뀌면 경쟁자 진행률도 달라질 수 있어요.</p>}
      <ul className="goal-preview-dates">{preview.dates.map(date => <li key={date}><time dateTime={date}>{date}</time></li>)}</ul>
      {preview.date !== today && <p className="warning" role="status">날짜가 바뀌었어요. 저장 전에 미리보기를 다시 확인하세요.</p>}
      <button type="button" className="primary" disabled={writing || stale || preview.date !== today}
        onClick={() => void save()}>{original ? '변경 적용' : '목표 저장'}</button>
    </section>}
  </section>
}

function Calendar({ goal, checks, today }: { goal: Goal; checks: GoalCheck[]; today: string }) {
  const first = goal.startDate.slice(0, 7) + '-01'
  const last = goal.endDate.slice(0, 7) + '-01'
  const clamp = (date: string) => date < first ? first : date > last ? last : date
  const [viewedMonth, setViewedMonth] = useState(() => clamp((goal.archivedOn ?? today).slice(0, 7) + '-01'))
  const month = clamp(viewedMonth)
  const next = addDays(month, 32).slice(0, 7) + '-01'
  const firstMonday = addDays(month, -((goalWeekday(month) + 6) % 7))
  const weeks = []
  for (let start = firstMonday; start < next; start = addDays(start, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, index) => addDays(start, index)))
  }
  const monthLabel = `${month.slice(0, 4)}년 ${Number(month.slice(5, 7))}월`

  return <section className="panel">
    <div className="goal-panel-heading">
      <h2>실천 달력</h2>
      <div className="actions">
        <button type="button" disabled={month <= first} onClick={() => setViewedMonth(addDays(month, -1).slice(0, 7) + '-01')}>이전 달</button>
        <button type="button" disabled={month >= last} onClick={() => setViewedMonth(next)}>다음 달</button>
      </div>
    </div>
    <table className="goal-calendar">
      <caption aria-live="polite">{monthLabel}</caption>
      <thead><tr>{week.map(({ label }) => <th key={label} scope="col"><span aria-hidden="true">{label}</span><span className="sr-only">{label}요일</span></th>)}</tr></thead>
      <tbody>{weeks.map(dates => <tr key={dates[0]}>{dates.map(date => {
        if (date < month || date >= next) return <td key={date} />
        const status = goalDayStatus(goal, checks, date, today)
        return <td key={date} aria-label={`${date} ${status}`} className={statusClasses[status]}>
          <time dateTime={date}>{Number(date.slice(8))}</time><span>{status}</span>
        </td>
      })}</tr>)}</tbody>
    </table>
  </section>
}

export function GoalScreen({ data, today, writing, goalsError, goalId, onDetail, onCheck, onCreate, onEdit,
  onArchive, onHome, onDirty }: GoalScreenProps) {
  const [editor, setEditor] = useState<Editor>()
  const [archive, setArchive] = useState<Goal>()
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>()
  const archiving = useRef(false)
  const goal = data?.goals.find(item => item.id === goalId)
  const checks = data?.goalChecks.filter(check => check.goalId === goalId) ?? []
  const editorVisible = editor !== undefined && (editor.kind === 'create' ? !goalId : editor.goal.id === goalId)

  useEffect(() => { onDirty(Boolean(editor || archive)) }, [editor, archive, onDirty])

  function openEditor(next: Editor) {
    if (editor && !window.confirm('작성 중인 목표 일정이 있어요. 취소하고 새로 열까요?')) return
    setFeedback(undefined)
    setEditor(next)
  }

  async function saveArchive() {
    if (!archive || archiving.current || writing) return
    archiving.current = true
    setFeedback(undefined)
    try {
      await onArchive(archive)
      if (editor?.kind === 'edit' && editor.goal.id === archive.id) setEditor(undefined)
      setArchive(undefined)
      setFeedback({ text: '목표를 보관했어요.' })
    } catch (cause) { setFeedback({ text: goalError(cause), error: true }) }
    finally { archiving.current = false }
  }

  const metrics = goal && goalMetrics(goal, checks, today)
  const changes = data?.goalScheduleChanges.filter(change => change.goalId === goalId)
    .sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id))
  return <div className="goal-screen">
    <div className="goal-panel-heading">
      <h1>{goal?.title ?? '장기 목표 경쟁'}</h1>
      <button type="button" disabled={writing} onClick={onHome}>홈으로</button>
    </div>
    {feedback && <p className={feedback.error ? 'error callout' : 'success callout'} role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
    {goalsError ? <p className="error" role="alert">{goalsError}</p> : !data ? <p role="status">목표를 불러오는 중…</p> :
      !goalId ? <>
        {!editorVisible && <button type="button" className="primary" disabled={writing} onClick={() => openEditor({ kind: 'create' })}>새 목표</button>}
        {data.goals.length === 0 && !editorVisible && <p>저장된 목표가 없어요.</p>}
        <ul className="goal-simple-list">{data.goals.map(item => <li key={item.id} className="panel">
          <div>
            <button type="button" className="plain" disabled={writing} onClick={() => onDetail(item.id)}>{item.title}</button>
            <p className="muted">{item.startDate} ~ {item.endDate} · {item.opponentName}{item.status === 'archived' ? ' · 보관됨' : ''}</p>
          </div>
        </li>)}</ul>
      </> : goal && metrics ? <>
        <p className="intro">{goal.startDate} ~ {goal.endDate} · 한국 시간{goal.status === 'archived' ? <> · <span>보관됨</span></> : ''}</p>
        <section className="panel">
          <h2>경쟁자 {goal.opponentName}</h2>
          <dl className="restore-totals">
            <div><dt>경쟁자 진행률</dt><dd>{percent(metrics.progress)}</dd></div>
            <div><dt>꾸준함 점수</dt><dd>{metrics.score === null ? '평가 전' : `${scoreFormat.format(metrics.score)}점`}</dd></div>
            <div><dt>{goal.status === 'archived' ? '보관 당시 주간 완료 횟수' : '이번 주 완료 횟수'}</dt><dd>{metrics.weekCompleted}회</dd></div>
            <div><dt>연속 실천일</dt><dd>{metrics.streak}일</dd></div>
          </dl>
          <progress className="race-progress" aria-label="예정일 경과" value={metrics.progress} max={100} />
          <p className="muted">경쟁자 진행률은 마감된 예정일의 비율이에요. 실제 학습 분량의 완료율과는 별개예요.</p>
          <TodayCheck key={`${goal.id}:${today}`} goal={goal} checks={checks} today={today} writing={writing} onCheck={onCheck} />
        </section>
        {goal.status === 'active' && <div className="actions">
          {!editorVisible && goal.endDate > today && <button type="button" disabled={writing}
            onClick={() => openEditor({ kind: 'edit', goal })}>미래 일정 수정</button>}
          {archive?.id !== goal.id && <button type="button" disabled={writing} onClick={() => { setArchive(goal); setFeedback(undefined) }}>목표 보관</button>}
        </div>}
        {archive?.id === goal.id && <section className="panel" aria-labelledby="goal-archive-title">
          <h2 id="goal-archive-title">목표를 보관할까요?</h2>
          <p>보관하면 이후 체크가 마감되고 지금까지의 일정과 기록이 남아요.</p>
          <div className="actions">
            <button type="button" className="primary" disabled={writing} onClick={() => void saveArchive()}>보관 확인</button>
            <button type="button" disabled={writing} onClick={() => setArchive(undefined)}>취소</button>
          </div>
        </section>}
        <Calendar key={goal.id} goal={goal} checks={checks} today={today} />
        {!!changes?.length && <section className="panel">
          <h2>일정 변경 이력</h2>
          <ul>{changes.map(change => <li key={change.id}>
            <time dateTime={change.effectiveDate}>{change.effectiveDate}</time>
            {' · '}{change.previousDates.length}일 → {change.nextDates.length}일
          </li>)}</ul>
        </section>}
      </> : <p role="status">이 목표를 찾을 수 없어요.</p>}
    <div hidden={!data || !!goalsError || !editorVisible}>
      {editor && <ScheduleEditor key={editor.kind === 'create' ? 'create' : editor.goal.id} editor={editor} today={today}
        currentRevision={editor.kind === 'edit' ? data?.goals.find(item => item.id === editor.goal.id)?.revision : undefined}
        writing={writing} onCreate={onCreate} onEdit={onEdit}
        onCancel={() => setEditor(undefined)}
        onSaved={() => { setEditor(undefined); setFeedback({ text: '목표 일정을 저장했어요.' }) }} />}
    </div>
  </div>
}
