export const GOAL_TIME_ZONE = 'Asia/Seoul'
export const GOAL_RULE_VERSION = 1
export const GOAL_MAX_DAYS = 5 * 366
const DAY_MS = 86_400_000

export interface Goal extends GoalScheduleInput {
  id: string
  title: string
  timeZone: typeof GOAL_TIME_ZONE
  scheduledDates: string[]
  opponentName: string
  status: 'active' | 'archived'
  ruleVersion: typeof GOAL_RULE_VERSION
  createdAt: number
  updatedAt: number
  revision: number
  archivedOn?: string
  deletedAt?: number
  restoredAt?: number
  lifecycleRevision?: number
}

export interface GoalCheck {
  goalId: string
  date: string
  completed: boolean
  updatedAt: number
  completedAt?: number
  completionKind?: 'on-time' | 'late'
  history?: GoalCheckEvent[]
}

export interface GoalCheckEvent {
  completed: boolean
  at: number
}

export interface GoalScheduleChange {
  id: string
  goalId: string
  effectiveDate: string
  previousDates: string[]
  nextDates: string[]
  previousTitle?: string
  nextTitle?: string
  updatedAt: number
}

export interface GoalData {
  goals: Goal[]
  goalChecks: GoalCheck[]
  goalScheduleChanges: GoalScheduleChange[]
}

export interface GoalScheduleInput {
  startDate: string
  endDate: string
  weekdays: number[]
  addedDates: string[]
  excludedDates: string[]
}

const seoulDate = new Intl.DateTimeFormat('en-US', {
  timeZone: GOAL_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
})

export function goalDate(now = Date.now()): string {
  const fields = Object.fromEntries(seoulDate.formatToParts(now).map(({ type, value }) => [type, value]))
  return `${fields.year.padStart(4, '0')}-${fields.month}-${fields.day}`
}

export function nextGoalMidnight(now: number) {
  const today = goalDate(now)
  let before = now
  let after = now + 36 * 60 * 60 * 1000
  while (after - before > 1) {
    const middle = Math.floor((before + after) / 2)
    if (goalDate(middle) === today) before = middle
    else after = middle
  }
  return after
}

// UTC is only a convenient arithmetic calendar for date keys. Clock instants use goalDate.
const dayStart = (date: string) => Date.parse(`${date}T00:00:00.000Z`)
const isoDay = (instant: number) => new Date(instant).toISOString().slice(0, 10)

export function isGoalDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false
  const instant = dayStart(value)
  return Number.isFinite(instant) && isoDay(instant) === value
}

export function addDays(date: string, days: number): string {
  return isoDay(dayStart(date) + days * DAY_MS)
}

export function goalWeekday(date: string): number {
  return new Date(dayStart(date)).getUTCDay()
}

export function scheduleDates(input: GoalScheduleInput): string[] {
  const { startDate, endDate, weekdays, addedDates, excludedDates } = input
  if (!isGoalDate(startDate) || !isGoalDate(endDate) || startDate > endDate) {
    throw new Error('시작일과 종료일을 올바르게 입력하세요.')
  }
  const days = (dayStart(endDate) - dayStart(startDate)) / DAY_MS + 1
  if (days > GOAL_MAX_DAYS) throw new Error(`목표 기간은 ${GOAL_MAX_DAYS}일 이내로 입력하세요.`)
  if (weekdays.some(day => !Number.isInteger(day) || day < 0 || day > 6)) {
    throw new Error('반복 요일을 확인하세요.')
  }
  if ([...addedDates, ...excludedDates].some(date => !isGoalDate(date) || date < startDate || date > endDate)) {
    throw new Error('추가하거나 제외할 날짜는 목표 기간 안에 있어야 합니다.')
  }
  const repeated = new Set(weekdays)
  const added = new Set(addedDates)
  const excluded = new Set(excludedDates)
  const scheduled: string[] = []
  for (let offset = 0; offset < days; offset++) {
    const date = addDays(startDate, offset)
    if ((repeated.has(goalWeekday(date)) || added.has(date)) && !excluded.has(date)) scheduled.push(date)
  }
  return scheduled
}

export function goalScheduleEdit(goal: Goal, input: GoalScheduleInput, today: string) {
  if (goal.deletedAt !== undefined) throw new Error('삭제한 목표는 복원한 뒤 수정하세요.')
  if (input.startDate !== goal.startDate && (goal.startDate <= today || input.startDate <= today)) {
    throw new Error('오늘과 과거의 시작일은 변경할 수 없습니다.')
  }
  if (input.endDate < today && input.endDate !== goal.endDate) throw new Error('종료일은 오늘 이후로 정하세요.')
  const keepOldExceptions = (saved: string[], edited: string[]) =>
    [...saved.filter(date => date <= today), ...edited.filter(date => date > today)]
  const schedule = { ...input, addedDates: keepOldExceptions(goal.addedDates, input.addedDates),
    excludedDates: keepOldExceptions(goal.excludedDates, input.excludedDates) }
  const sameItems = <T extends string | number>(first: T[], second: T[]) => {
    const items = new Set(first)
    return items.size === new Set(second).size && second.every(item => items.has(item))
  }
  const unchanged = goal.startDate === schedule.startDate && goal.endDate === schedule.endDate &&
    sameItems(goal.weekdays, schedule.weekdays) && sameItems(goal.addedDates, schedule.addedDates) &&
    sameItems(goal.excludedDates, schedule.excludedDates)
  if (unchanged) {
    const { startDate, endDate, weekdays, addedDates, excludedDates } = goal
    return { schedule: { startDate, endDate, weekdays, addedDates, excludedDates }, dates: goal.scheduledDates }
  }
  if (goal.status === 'archived') throw new Error('보관한 목표의 일정은 수정할 수 없습니다.')
  const generated = scheduleDates(schedule)
  const dates = [...goal.scheduledDates.filter(date => date <= today), ...generated.filter(date => date > today)]
  if (!dates.length) throw new Error('실천 예정일을 하나 이상 선택하세요.')
  return { schedule, dates }
}

export function editedSchedule(goal: Goal, input: GoalScheduleInput, today: string): string[] {
  return goalScheduleEdit(goal, input, today).dates
}

export function isTodayGoal(goal: Goal, today: string) {
  return goal.status === 'active' && goal.deletedAt === undefined && goal.scheduledDates.includes(today)
}

export function canChangeLateGoalCheck(goal: Goal, date: string, today: string) {
  return goal.status === 'active' && goal.deletedAt === undefined && date < today && goal.scheduledDates.includes(date)
}

export function goalEvaluationDate(goal: Goal, today: string): string {
  if (goal.status === 'archived' && isGoalDate(goal.archivedOn)) return goal.archivedOn
  return today
}

function isCompletedBy(check: GoalCheck, day: string) {
  return check.completed && check.date <= day && (check.completedAt === undefined || goalDate(check.completedAt) <= day)
}

export function goalMetrics(goal: Goal, checks: readonly GoalCheck[], today: string) {
  if (goal.deletedAt !== undefined) throw new Error('삭제한 목표는 진행률을 계산할 수 없습니다.')
  const day = goalEvaluationDate(goal, today)
  const scheduled = new Set(goal.scheduledDates)
  const onTime = new Set<string>()
  const late = new Set<string>()
  for (const check of checks) {
    if (check.goalId !== goal.id || !scheduled.has(check.date) || !isCompletedBy(check, day)) continue
    // A legacy completed check was only writable on its own scheduled day.
    const completed = check.completionKind === 'late' ? late : onTime
    completed.add(check.date)
  }
  const endedDates = goal.scheduledDates.filter(date => date < day)
  const ended = endedDates.length
  const total = goal.scheduledDates.length
  const doneToday = Number(onTime.has(day))
  const finished = endedDates.filter(date => onTime.has(date)).length + doneToday
  const counted = ended + doneToday
  const nextScheduledDate = goal.status === 'active' ? goal.scheduledDates[ended] : undefined
  const monday = addDays(day, -((goalWeekday(day) + 6) % 7))
  let streak = doneToday
  for (let i = endedDates.length - 1; i >= 0 && onTime.has(endedDates[i]); i--) streak++
  return {
    ended, total, progress: total === 0 ? 0 : 100 * ended / total,
    nextIncreaseDate: nextScheduledDate ? addDays(nextScheduledDate, 1) : null,
    periodEnded: goal.endDate < day,
    score: counted === 0 ? null : 100 * finished / counted,
    weekCompleted: goal.scheduledDates.filter(date => date >= monday && onTime.has(date)).length,
    totalCompleted: onTime.size + late.size,
    onTimeCompleted: onTime.size,
    lateCompleted: late.size,
    streak,
  }
}

export function goalDayStatus(goal: Goal, checks: readonly GoalCheck[], date: string, today: string) {
  if (!goal.scheduledDates.includes(date)) return '쉬는 날'
  const day = goalEvaluationDate(goal, today)
  const completion = checks.find(check => check.goalId === goal.id && check.date === date && isCompletedBy(check, day))
  if (completion) return completion.completionKind === 'late' ? '늦게 완료' : '완료'
  if (date < day) return '미실천'
  if (date === today && isTodayGoal(goal, today)) return '오늘 예정'
  return '미래 예정'
}
