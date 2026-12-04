import { useEffect, useRef, useState, type ReactNode } from 'react'
import { addDays, canChangeLateGoalCheck, editedSchedule, goalDate, goalDayStatus, goalEvaluationDate, goalMetrics, goalWeekday, isTodayGoal, scheduleDates,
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
  visible?: boolean
  onCreate: (title: string, schedule: GoalScheduleInput, previewDate: string) => Promise<void>
  onEdit: (goal: Goal, title: string, schedule: GoalScheduleInput, previewDate: string) => Promise<void>
  onArchive: (goal: Goal) => Promise<void>
  onReactivate: (goal: Goal) => Promise<void>
  onLateCheck: (goal: Goal, date: string, completed: boolean) => Promise<void>
  onDelete: (goal: Goal) => Promise<void>
  onRestore: (goal: Goal) => Promise<void>
  onHome: () => void
  onDirty: (dirty: boolean) => void
}

const week = [
  { day: 1, label: '월' }, { day: 2, label: '화' }, { day: 3, label: '수' },
  { day: 4, label: '목' }, { day: 5, label: '금' }, { day: 6, label: '토' }, { day: 0, label: '일' },
]
const statusClasses = {
  완료: 'is-done', 미실천: 'is-missed', '오늘 예정': 'is-today',
  '미래 예정': 'is-upcoming', '쉬는 날': 'is-rest', '늦게 완료': 'is-late',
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
  const pending = useRef(false)
  const completed = goalDayStatus(goal, checks, today, today) === '완료'
  if (!isTodayGoal(goal, today)) return null

  async function toggle() {
    if (pending.current || writing) return
    pending.current = true
    try { await onCheck(goal, !completed) }
    finally { pending.current = false }
  }

  return <div className="goal-check">
    <p className={completed ? 'goal-today-done' : 'muted'} role="status">{completed ? '오늘 완료' : '오늘 예정'}</p>
    <button type="button" className={completed ? undefined : 'primary'} disabled={writing}
      onClick={() => void toggle()}>{completed ? '완료 취소' : '완료 체크'}</button>
  </div>
}

export function GoalHome({ data, today, writing, goalsError, onList, onDetail, onCheck }: GoalActions & { onList: () => void }) {
  const goals = data?.goals.filter(goal => isTodayGoal(goal, today))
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
          <button type="button" className="plain" disabled={writing} onClick={() => onDetail(goal.id)}>{goal.title}</button>
          <TodayCheck key={today} goal={goal} checks={checks} today={today} writing={writing} onCheck={onCheck} />
        </li>
      })}</ul>}
  </section>
}

function defaultSchedule(today: string): GoalScheduleInput {
  return { startDate: today, endDate: addDays(today, 27), weekdays: [], addedDates: [], excludedDates: [] }
}

function existingSchedule(goal: Goal): GoalScheduleInput {
  return { startDate: goal.startDate, endDate: goal.endDate, weekdays: goal.weekdays,
    addedDates: goal.addedDates, excludedDates: goal.excludedDates }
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

function ScheduleEditor({ editor, today, currentRevision, writing, visible, onCreate, onEdit, onCancel, onSaved }: {
  editor: Editor
  today: string
  currentRevision?: number
  writing: boolean
  visible: boolean
  onCreate: GoalScreenProps['onCreate']
  onEdit: GoalScreenProps['onEdit']
  onCancel: () => void
  onSaved: () => void
}) {
  const original = editor.kind === 'edit' ? editor.goal : undefined
  const [title, setTitle] = useState(original?.title ?? '')
  const [schedule, setSchedule] = useState(() => original ? existingSchedule(original) : defaultSchedule(today))
  const [addition, setAddition] = useState('')
  const [exclusion, setExclusion] = useState('')
  const [preview, setPreview] = useState<Preview>()
  const [error, setError] = useState('')
  const pending = useRef(false)
  const previewRef = useRef<HTMLElement>(null)
  const editorTitle = useRef<HTMLHeadingElement>(null)
  const stale = original !== undefined && currentRevision !== original.revision

  useEffect(() => { if (visible) editorTitle.current?.focus() }, [visible])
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
      if (!title.trim()) throw new Error('목표명을 입력하세요.')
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
      if (original) await onEdit(original, title.trim(), schedule, preview.date)
      else await onCreate(title.trim(), schedule, preview.date)
      onSaved()
    } catch (cause) { setError(goalError(cause)) }
    finally { pending.current = false }
  }

  if (!visible) return null
  return <section className="panel goal-editor">
    <h2 ref={editorTitle} tabIndex={-1}>{original ? '목표 수정' : '새 목표 만들기'}</h2>
    {original && <p>오늘과 지난 날짜의 일정 및 기록은 그대로 보관됩니다.</p>}
    {original?.status === 'archived' && <p className="muted">보관한 목표는 제목을 수정할 수 있어요.</p>}
    {stale && <p className="warning" role="alert">다른 화면에서 목표가 바뀌었어요. 수정을 취소하고 최신 일정으로 다시 열어 주세요.</p>}
    {error && <p className="error" role="alert">{error}</p>}
    <form className="goal-form" noValidate onSubmit={checkSchedule}>
      <fieldset disabled={writing || stale}>
        <label>목표명<input type="text" value={title} maxLength={120} required
          onChange={event => { setTitle(event.target.value); setError(''); setPreview(undefined) }} /></label>
        <fieldset disabled={original?.status === 'archived'}>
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
              dates={schedule.addedDates.filter(date => date > today)} today={today} startDate={schedule.startDate} endDate={schedule.endDate} setDate={setAddition}
              onAdd={() => addException(addition, false)} onRemove={date => update({ ...schedule, addedDates: schedule.addedDates.filter(item => item !== date) })} />
            <Exceptions title="개별 날짜 제외" label="제외 날짜" action="날짜 제외" date={exclusion}
              dates={schedule.excludedDates.filter(date => date > today)} today={today} startDate={schedule.startDate} endDate={schedule.endDate} setDate={setExclusion}
              onAdd={() => addException(exclusion, true)} onRemove={date => update({ ...schedule, excludedDates: schedule.excludedDates.filter(item => item !== date) })} />
          </div>
        </fieldset>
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

type PastDayStatus = '미실천' | '늦게 완료'
type LateAction = { goal: Goal; date: string; completed: boolean }

function lateActionLabel(date: string, status: PastDayStatus) {
  return `${date} ${status === '늦게 완료' ? '늦게 완료 취소하기' : '늦게 완료하기'}`
}

function Calendar({ goal, checks, today, writing, onLateAction }: {
  goal: Goal
  checks: GoalCheck[]
  today: string
  writing: boolean
  onLateAction: (action: LateAction) => void
}) {
  const first = goal.startDate.slice(0, 7) + '-01'
  const last = goal.endDate.slice(0, 7) + '-01'
  const clamp = (date: string) => date < first ? first : date > last ? last : date
  const [viewedMonth, setViewedMonth] = useState<string>()
  const currentMonth = clamp(goalEvaluationDate(goal, today).slice(0, 7) + '-01')
  const month = viewedMonth ? clamp(viewedMonth) : currentMonth
  const next = addDays(month, 32).slice(0, 7) + '-01'
  const firstMonday = addDays(month, -((goalWeekday(month) + 6) % 7))
  const weeks = []
  for (let start = firstMonday; start < next; start = addDays(start, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, index) => addDays(start, index)))
  }
  const monthLabel = `${month.slice(0, 4)}년 ${Number(month.slice(5, 7))}월`
  const reference = goalEvaluationDate(goal, today)
  const statusFor = (date: string) => goalDayStatus(goal, checks, date, today)
  const completionDates = new Map(checks.flatMap(check => check.completed && check.completionKind === 'late' && check.completedAt !== undefined
    ? [[check.date, goalDate(check.completedAt)] as const] : []))
  const pastDates = goal.scheduledDates.filter(date => date >= month && date < next && date < reference)

  function select(date: string, status: PastDayStatus) {
    onLateAction({ goal, date, completed: status === '미실천' })
  }

  return <section className="panel">
    <div className="goal-panel-heading">
      <h2>실천 달력</h2>
      <div className="actions">
        <button type="button" disabled={month <= first} onClick={() => {
          const previous = addDays(month, -1).slice(0, 7) + '-01'
          setViewedMonth(previous === currentMonth ? undefined : previous)
        }}>이전 달</button>
        <button type="button" disabled={month >= last} onClick={() => setViewedMonth(next === currentMonth ? undefined : next)}>다음 달</button>
      </div>
    </div>
    <table className="goal-calendar">
      <caption aria-live="polite">{monthLabel}</caption>
      <thead><tr>{week.map(({ label }) => <th key={label} scope="col"><span aria-hidden="true">{label}</span><span className="sr-only">{label}요일</span></th>)}</tr></thead>
      <tbody>{weeks.map(dates => <tr key={dates[0]}>{dates.map(date => {
        if (date < month || date >= next) return <td key={date} />
        const status = statusFor(date)
        const completedOn = status === '늦게 완료' ? completionDates.get(date) : undefined
        const content = <><time dateTime={date}>{Number(date.slice(8))}</time><span>{status}</span>
          {completedOn && <time className="goal-calendar-completed-on" dateTime={completedOn} aria-label={`실제 완료일 ${completedOn}`}>
            {Number(completedOn.slice(5, 7))}/{Number(completedOn.slice(8))}
          </time>}</>
        return <td key={date} aria-label={`${date} ${status}`} className={statusClasses[status]}>
          {(status === '미실천' || status === '늦게 완료') && canChangeLateGoalCheck(goal, date, today)
            ? <button type="button" className="goal-calendar-action" disabled={writing} aria-label={lateActionLabel(date, status)}
                onClick={() => select(date, status)}>{content}</button>
            : content}
        </td>
      })}</tr>)}</tbody>
    </table>
    <section className="goal-past-days" aria-labelledby="goal-past-days-title">
      <h3 id="goal-past-days-title">지난 예정일</h3>
      <p className="muted">{monthLabel} · 다른 달은 달력 위에서 선택할 수 있어요.</p>
      {pastDates.length === 0 ? <p>이 달에 지난 예정일이 없어요.</p> :
        <ul className="goal-simple-list">{pastDates.map(date => {
          const status = statusFor(date)
          const completedOn = status === '늦게 완료' ? completionDates.get(date) : undefined
          return <li key={date}>
            <div>
              <time dateTime={date}>{date}</time>{' '}
              <span className={status === '늦게 완료' ? 'goal-late-badge' : 'muted'}>{status}</span>
              {completedOn && <p className="muted">실제 완료일 <time dateTime={completedOn}>{completedOn}</time></p>}
            </div>
            {(status === '미실천' || status === '늦게 완료') && canChangeLateGoalCheck(goal, date, today) &&
              <button type="button" disabled={writing} aria-label={lateActionLabel(date, status)}
                onClick={() => select(date, status)}>{status === '늦게 완료' ? '늦게 완료 취소' : '늦게 완료'}</button>}
          </li>
        })}</ul>}
    </section>
  </section>
}

function GoalConfirmDialog({ title, confirmLabel, danger = false, writing, onCancel, onConfirm, children }: {
  title: string
  confirmLabel: string
  danger?: boolean
  writing: boolean
  onCancel: () => void
  onConfirm: () => Promise<void>
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const pending = useRef(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    cancel.current?.focus()
    return () => { element?.close() }
  }, [])

  async function confirm() {
    if (writing || pending.current) return
    pending.current = true
    setError('')
    try { await onConfirm() }
    catch (cause) { setError(goalError(cause)) }
    finally { pending.current = false }
  }

  return <dialog className="goal-confirm-dialog" ref={dialog} aria-labelledby="goal-confirm-title" onCancel={event => {
    event.preventDefault()
    if (!pending.current && !writing) onCancel()
  }}>
    <h2 id="goal-confirm-title">{title}</h2>
    {children}
    {error && <p role="alert" className="error">{error}</p>}
    <div className="actions">
      <button type="button" className={danger ? 'goal-danger' : 'primary'} disabled={writing}
        onClick={() => void confirm()}>{confirmLabel}</button>
      <button type="button" disabled={writing} ref={cancel} onClick={onCancel}>취소</button>
    </div>
  </dialog>
}

function Timeline({ goal, metrics, today }: { goal: Goal; metrics: ReturnType<typeof goalMetrics>; today: string }) {
  if (goal.status === 'archived') {
    const referenceDate = goalEvaluationDate(goal, today)
    return <div className="goal-milestone">
      <p className="muted">보관일의 진행률이에요.</p>
      <p>기록 기준일 <time dateTime={referenceDate}>{referenceDate}</time> (한국 시간)</p>
      <p>다시 활성화하면 오늘을 기준으로 진행률과 달력을 볼 수 있어요.</p>
    </div>
  }
  return <div className="goal-milestone" aria-live="polite">
    {metrics.nextIncreaseDate ? <>
      {metrics.ended === 0 && <p>첫 예정일이 끝나면 진행돼요</p>}
      <p>다음 진행 · <time dateTime={`${metrics.nextIncreaseDate}T00:00:00+09:00`}>{metrics.nextIncreaseDate} 00:00</time> (한국 시간)</p>
    </> : <p>전체 일정 종료</p>}
  </div>
}

export function GoalScreen({ data, today, writing, goalsError, goalId, visible = true, onDetail, onCheck, onCreate, onEdit,
  onArchive, onReactivate, onDelete, onRestore, onHome, onDirty, onLateCheck }: GoalScreenProps) {
  const [editor, setEditor] = useState<Editor>()
  const [archive, setArchive] = useState<Goal>()
  const [deleting, setDeleting] = useState<{ goal: Goal; fromId?: string }>()
  const [lateAction, setLateAction] = useState<LateAction>()
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>()
  const changing = useRef(false)
  const goal = data?.goals.find(item => item.id === goalId)
  const checks = data?.goalChecks.filter(check => check.goalId === goalId) ?? []
  const editorVisible = visible && editor !== undefined && (editor.kind === 'create' ? !goalId : editor.goal.id === goalId)
  const deleteVisible = visible && deleting !== undefined && deleting.fromId === goalId
  const lateVisible = visible && lateAction !== undefined && lateAction.goal.id === goalId

  useEffect(() => { onDirty(Boolean(editor || archive || deleteVisible || lateVisible)) }, [editor, archive, deleteVisible, lateVisible, onDirty])
  useEffect(() => { if (!deleteVisible) setDeleting(undefined) }, [deleteVisible])
  useEffect(() => { if (!lateVisible) setLateAction(undefined) }, [lateVisible])

  function openEditor(next: Editor) {
    if (editor && !window.confirm('작성 중인 목표 일정이 있어요. 취소하고 새로 열까요?')) return
    setFeedback(undefined)
    setEditor(next)
    if (next.kind === 'edit' && goalId !== next.goal.id) onDetail(next.goal.id)
  }

  function openDelete(item: Goal) {
    setFeedback(undefined)
    setDeleting({ goal: item, fromId: goalId })
  }

  async function saveDelete(item: Goal) {
    await onDelete(item)
    if (editor?.kind === 'edit' && editor.goal.id === item.id) setEditor(undefined)
    if (archive?.id === item.id) setArchive(undefined)
    setDeleting(undefined)
    setFeedback({ text: '목표를 삭제했어요.' })
  }

  async function changeGoal(item: Goal, kind: 'archive' | 'reactivate' | 'restore') {
    if (changing.current || writing) return
    changing.current = true
    setFeedback(undefined)
    try {
      if (kind === 'archive') {
        await onArchive(item)
        if (editor?.kind === 'edit' && editor.goal.id === item.id) setEditor(undefined)
        setArchive(undefined)
      } else if (kind === 'reactivate') {
        await onReactivate(item)
        if (editor?.kind === 'edit' && editor.goal.id === item.id) setEditor(undefined)
      } else await onRestore(item)
      const message = { archive: '목표를 보관했어요.', reactivate: '목표를 다시 활성화했어요.', restore: '목표를 복원했어요.' }[kind]
      setFeedback({ text: message })
    } catch (cause) { setFeedback({ text: goalError(cause), error: true }) }
    finally { changing.current = false }
  }

  function actions(item: Goal) {
    return <div className="actions" role="group" aria-label={`${item.title} 관리`}>
      {item.deletedAt === undefined ? <>
        {!(editorVisible && goalId === item.id) &&
          <button type="button" disabled={writing} onClick={() => openEditor({ kind: 'edit', goal: item })}>수정</button>}
        <button type="button" disabled={writing} onClick={() => openDelete(item)}>삭제</button>
        {item.status === 'archived' &&
          <button type="button" className="primary" disabled={writing} onClick={() => void changeGoal(item, 'reactivate')}>다시 활성화</button>}
        {goalId === item.id && item.status === 'active' && archive?.id !== item.id &&
          <button type="button" disabled={writing} onClick={() => { setArchive(item); setFeedback(undefined) }}>목표 보관</button>}
      </> : <button type="button" disabled={writing} onClick={() => void changeGoal(item, 'restore')}>복원</button>}
    </div>
  }

  function goalRow(item: Goal) {
    const period = item.deletedAt !== undefined ? ' · 삭제됨' :
      item.endDate < today ? ' · 기간 종료' : ''
    return <li key={item.id} className="panel">
      <div>
        <div className="goal-title-row">
          <button type="button" className="plain" disabled={writing} onClick={() => onDetail(item.id)}>{item.title}</button>
          {item.deletedAt === undefined && item.status === 'archived' && <span className="goal-archive-badge">보관된 목표</span>}
        </div>
        <p className="muted">{item.startDate} ~ {item.endDate} · {item.opponentName}{period}</p>
      </div>
      {actions(item)}
    </li>
  }

  const metrics = goal && goal.deletedAt === undefined ? goalMetrics(goal, checks, today) : undefined
  const changes = data?.goalScheduleChanges.filter(change => change.goalId === goalId)
    .sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id))
  const savedGoals = data?.goals.filter(item => item.deletedAt === undefined) ?? []
  const deletedGoals = data?.goals.filter(item => item.deletedAt !== undefined) ?? []
  return <div className="goal-screen">
    <div className="goal-panel-heading">
      <div className="goal-title-row">
        <h1>{goal?.title ?? '장기 목표 경쟁'}</h1>
        {goal && goal.deletedAt === undefined && goal.status === 'archived' && <span className="goal-archive-badge">보관된 목표</span>}
      </div>
      <button type="button" disabled={writing} onClick={onHome}>홈으로</button>
    </div>
    {feedback && <p className={feedback.error ? 'error callout' : 'success callout'} role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
    {goalsError ? <p className="error" role="alert">{goalsError}</p> : !data ? <p role="status">목표를 불러오는 중…</p> :
      !goalId ? <>
        {!editorVisible && <button type="button" className="primary" disabled={writing} onClick={() => openEditor({ kind: 'create' })}>새 목표</button>}
        {savedGoals.length === 0 && !editorVisible && <p>저장된 목표가 없어요.</p>}
        <ul className="goal-simple-list">{savedGoals.map(goalRow)}</ul>
        {deletedGoals.length > 0 && <details className="goal-deleted-list">
          <summary>삭제한 목표</summary>
          <ul className="goal-simple-list">{deletedGoals.map(goalRow)}</ul>
        </details>}
      </> : goal && goal.deletedAt !== undefined ? <section className="panel">
        <p>삭제된 목표입니다. 복원하면 이전 일정과 실천 기록을 다시 볼 수 있어요.</p>
        {actions(goal)}
      </section> : goal && metrics ? <>
        <p className="intro">{goal.startDate} ~ {goal.endDate} · 한국 시간{metrics.periodEnded ? ' · 기간 종료' : ''}</p>
        {actions(goal)}
        {archive?.id === goal.id && <section className="panel" aria-labelledby="goal-archive-title">
          <h2 id="goal-archive-title">목표를 보관할까요?</h2>
          <p>보관하는 동안 오늘 할 목표에서 숨겨지고 체크할 수 없어요. 일정과 기록은 남으며 나중에 다시 활성화할 수 있어요.</p>
          <div className="actions">
            <button type="button" className="primary" disabled={writing} onClick={() => void changeGoal(archive, 'archive')}>보관 확인</button>
            <button type="button" disabled={writing} onClick={() => setArchive(undefined)}>취소</button>
          </div>
        </section>}
        <section className="panel">
          <h2>경쟁자 {goal.opponentName}</h2>
          <dl className="restore-totals">
            <div><dt>경쟁자 진행률</dt><dd>{percent(metrics.progress)}</dd></div>
            <div><dt>꾸준함 점수</dt><dd>{metrics.score === null ? '평가 전' : `${scoreFormat.format(metrics.score)}점`}</dd></div>
            <div><dt>{goal.status === 'archived' ? '보관 당시 주간 완료 횟수' : '이번 주 완료 횟수'}</dt><dd>{metrics.weekCompleted}회</dd></div>
            <div><dt>연속 실천일</dt><dd>{metrics.streak}일</dd></div>
            <div><dt>전체 완료 횟수</dt><dd>{metrics.totalCompleted}회</dd></div>
            <div><dt>당일 완료 횟수</dt><dd>{metrics.onTimeCompleted}회</dd></div>
            <div><dt>늦게 완료 횟수</dt><dd>{metrics.lateCompleted}회</dd></div>
          </dl>
          <progress className="race-progress" aria-label="예정일 경과" value={metrics.progress} max={100} />
          <p className="muted">경쟁자 진행률은 마감된 예정일의 비율이에요. 실제 학습 분량의 완료율과는 별개예요.</p>
          <p className="muted">늦게 완료한 실천도 기록돼요. 꾸준함 점수는 예정일에 실천한 기록으로 계산해요.</p>
          <Timeline goal={goal} metrics={metrics} today={today} />
          <TodayCheck key={`${goal.id}:${today}`} goal={goal} checks={checks} today={today} writing={writing} onCheck={onCheck} />
        </section>
        <Calendar key={`${goal.id}:${goal.status}`} goal={goal} checks={checks} today={today} writing={writing}
          onLateAction={action => { setFeedback(undefined); setLateAction(action) }} />
        {!!changes?.length && <section className="panel">
          <h2>일정 변경 이력</h2>
          <ul>{changes.map(change => <li key={change.id}>
            <time dateTime={change.effectiveDate}>{change.effectiveDate}</time>
            {' · '}{change.previousDates.length}일 → {change.nextDates.length}일
            {change.previousTitle && change.nextTitle && change.previousTitle !== change.nextTitle &&
              <> · {change.previousTitle} → {change.nextTitle}</>}
          </li>)}</ul>
        </section>}
      </> : <p role="status">이 목표를 찾을 수 없어요.</p>}
    {deleteVisible && <GoalConfirmDialog key={deleting.goal.id} title="목표 삭제" confirmLabel="삭제 확인" danger writing={writing}
      onCancel={() => setDeleting(undefined)} onConfirm={() => saveDelete(deleting.goal)}>
      <p><strong>{deleting.goal.title}</strong> 목표를 삭제할까요?</p>
      <p>일정과 실천 기록은 보존됩니다. 삭제한 목표에서 복원할 수 있어요.</p>
    </GoalConfirmDialog>}
    {lateVisible && <GoalConfirmDialog key={`${lateAction.goal.id}:${lateAction.date}`}
      title={lateAction.completed ? '늦게 완료 기록' : '늦게 완료 취소'}
      confirmLabel={lateAction.completed ? '늦게 완료로 기록' : '늦게 완료 취소 확인'} danger={!lateAction.completed} writing={writing}
      onCancel={() => setLateAction(undefined)} onConfirm={async () => {
        await onLateCheck(lateAction.goal, lateAction.date, lateAction.completed)
        setLateAction(undefined)
        setFeedback({ text: lateAction.completed ? '늦게 완료를 기록했어요.' : '늦게 완료 기록을 취소했어요.' })
      }}>
      <p><time dateTime={lateAction.date}>{lateAction.date}</time> 예정일의 {lateAction.completed ? '실천을 늦게 완료로 기록할까요?' : '늦게 완료 기록을 취소할까요?'}</p>
      {lateAction.completed && <p>실제 완료일은 기록하는 시점의 한국 날짜로 저장돼요.</p>}
    </GoalConfirmDialog>}
    {editor && <ScheduleEditor key={editor.kind === 'create' ? 'create' : `${editor.goal.id}:${editor.goal.revision}`}
      editor={editor} today={today} visible={!!data && !goalsError && editorVisible}
      currentRevision={editor.kind === 'edit' ? data?.goals.find(item => item.id === editor.goal.id)?.revision : undefined}
      writing={writing} onCreate={onCreate} onEdit={onEdit}
      onCancel={() => setEditor(undefined)}
      onSaved={() => { setEditor(undefined); setFeedback({ text: '목표 일정을 저장했어요.' }) }} />}
  </div>
}
