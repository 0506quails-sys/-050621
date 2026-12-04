import { describe, expect, test } from 'vitest'
import { addDays, canChangeLateGoalCheck, editedSchedule, goalDate, goalDayStatus, goalEvaluationDate, goalMetrics, goalScheduleEdit, GOAL_RULE_VERSION,
  GOAL_TIME_ZONE, isGoalDate, isTodayGoal, nextGoalMidnight, scheduleDates, type Goal, type GoalCheck, type GoalScheduleInput } from '../src/domain/goals'

const yearStart = '2026-01-01'
const schedule = (scheduledDates: string[], changes: Partial<Goal> = {}): Goal => ({
  id: 'read', title: '독서', startDate: yearStart, endDate: '2026-01-31', timeZone: GOAL_TIME_ZONE,
  weekdays: [], addedDates: [], excludedDates: [], scheduledDates, opponentName: '새싹', status: 'active', ruleVersion: GOAL_RULE_VERSION,
  createdAt: 0, updatedAt: 0, revision: 0, ...changes,
})
const checks = (...dates: string[]): GoalCheck[] => dates.map(date => ({ goalId: 'read', date, completed: true, updatedAt: 0 }))
const daily = (count: number) => Array.from({ length: count }, (_, i) => addDays(yearStart, i))
const input: GoalScheduleInput = {
  startDate: '2026-11-30', endDate: '2026-12-06', weekdays: [1, 3, 5],
  addedDates: ['2026-12-01'], excludedDates: ['2026-12-02'],
}

describe('long-term goal calendar', () => {
  test('uses Seoul midnight, validates date boundaries, and handles leap days', () => {
    const midnight = Date.parse('2026-11-30T15:00:00Z')
    expect(goalDate(midnight - 1)).toBe('2026-11-30')
    expect(goalDate(midnight)).toBe('2026-12-01')
    expect(nextGoalMidnight(midnight - 1)).toBe(midnight)
    expect(nextGoalMidnight(midnight)).toBe(Date.parse('2026-12-01T15:00:00Z'))
    expect(isGoalDate('2028-02-29')).toBe(true)
    expect(isGoalDate('2026-02-29')).toBe(false)
    expect(isGoalDate('2026-2-01')).toBe(false)
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29')
  })

  test('recurrence and date exceptions produce sorted, unique actual dates', () => {
    expect(scheduleDates(input)).toEqual(['2026-11-30', '2026-12-01', '2026-12-04'])
    expect(scheduleDates({ ...input, weekdays: [], addedDates: [] })).toEqual([])
    expect(scheduleDates({ ...input, addedDates: ['2026-12-02', '2026-12-02'] })).toEqual(['2026-11-30', '2026-12-04'])
    expect(() => scheduleDates({ ...input, addedDates: ['2026-12-07'] })).toThrow('기간')
    expect(() => scheduleDates({ ...input, startDate: '2020-01-01' })).toThrow('이내')
    expect(() => scheduleDates({ ...input, weekdays: [7] })).toThrow('요일')
    expect(scheduleDates({ startDate: '2026-11-29', endDate: '2026-12-06', weekdays: [0],
      addedDates: [], excludedDates: [] })).toEqual(['2026-11-29', '2026-12-06'])
  })

  test('future edits preserve past and today, and validate fixed dates and period', () => {
    const goal = schedule(scheduleDates(input), { startDate: input.startDate, endDate: input.endDate })
    expect(editedSchedule(goal, { ...input, weekdays: [], excludedDates: ['2026-11-30', '2026-12-01'],
      addedDates: ['2026-12-06'] }, '2026-12-01')).toEqual(['2026-11-30', '2026-12-01', '2026-12-06'])
    expect(() => editedSchedule(goal, { ...input, startDate: '2026-12-05' }, '2026-12-01')).toThrow('시작일')
    expect(() => editedSchedule(goal, { ...input, endDate: '2026-11-30' }, '2026-12-01')).toThrow('종료일')
    expect(editedSchedule(goal, { ...input, weekdays: [] }, '2026-12-05')).toEqual(goal.scheduledDates)
  })

  test('retains saved exceptions in a future edit and allows unchanged past-ended and archived schedules', () => {
    const goal = schedule(scheduleDates(input), input)
    const extended = goalScheduleEdit(goal, { ...input, endDate: '2026-12-07', addedDates: [], excludedDates: [] }, '2026-12-06')
    expect(extended.schedule.addedDates).toEqual(input.addedDates)
    expect(extended.schedule.excludedDates).toEqual(input.excludedDates)
    expect(extended.dates).toEqual([...goal.scheduledDates, '2026-12-07'])
    expect(editedSchedule(goal, input, '2027-01-01')).toEqual(goal.scheduledDates)
    const archived = { ...goal, status: 'archived' as const, archivedOn: '2026-11-30' }
    expect(editedSchedule(archived, input, '2027-01-01')).toEqual(goal.scheduledDates)
    expect(() => editedSchedule(archived, { ...input, endDate: '2027-01-02' }, '2027-01-01')).toThrow('보관')
    expect(() => editedSchedule(goal, { ...input, weekdays: [], addedDates: [], excludedDates: [] }, '2026-11-29')).toThrow('하나 이상')
  })
})

describe('long-term goal scores', () => {
  test('uses the current Seoul day for active goals and the archive anchor only for archived goals', () => {
    const localTime = Date.parse('2026-12-02T23:40:00+09:00')
    const today = goalDate(localTime)
    const tomorrow = goalDate(nextGoalMidnight(localTime))
    const active = schedule(['2026-12-02', '2026-12-03'], { startDate: '2026-12-02', endDate: '2026-12-03',
      archivedOn: '2026-12-01' })
    const archived = { ...active, status: 'archived' as const }
    expect(today).toBe('2026-12-02')
    expect(tomorrow).toBe('2026-12-03')
    expect(goalEvaluationDate(active, today)).toBe(today)
    expect(goalDayStatus(active, [], today, today)).toBe('오늘 예정')
    expect(isTodayGoal(active, today)).toBe(true)
    expect(goalMetrics(active, [], today).progress).toBe(0)
    expect(goalMetrics(active, [], tomorrow).progress).toBe(50)
    expect(goalDayStatus(active, [], today, tomorrow)).toBe('미실천')
    expect(goalEvaluationDate(archived, today)).toBe('2026-12-01')
    expect(goalDayStatus(archived, [], today, today)).toBe('미래 예정')
    expect(isTodayGoal(archived, today)).toBe(false)
    expect(goalMetrics(archived, [], tomorrow).progress).toBe(0)
  })

  test('counts elapsed scheduled days only, starts unevaluated, and caps progress when the period ends', () => {
    const dates = daily(21).filter((_, index) => index !== 5)
    const goal = schedule(dates)
    expect(goalMetrics(goal, [], '2025-12-31')).toMatchObject({ total: 20, ended: 0, progress: 0, score: null, streak: 0,
      nextIncreaseDate: '2026-01-02', periodEnded: false })
    expect(goalMetrics(goal, [], '2026-01-06')).toMatchObject({ progress: 25, nextIncreaseDate: '2026-01-08' })
    expect(goalMetrics(goal, [], '2026-01-07')).toMatchObject({ progress: 25, nextIncreaseDate: '2026-01-08' })
    expect(goalMetrics(goal, [], '2026-01-25')).toMatchObject({ progress: 100, nextIncreaseDate: null, periodEnded: false })
    expect(goalMetrics(goal, [], '2026-02-01')).toMatchObject({ total: 20, ended: 20, progress: 100, score: 0,
      nextIncreaseDate: null, periodEnded: true })
  })

  test('checks and cancellations alter today’s score only, and missed days count after midnight', () => {
    const goal = schedule(daily(20))
    const done = checks(...daily(6))
    const today = '2026-01-09'
    const checked = [...done, ...checks(today)]
    const cancelled = [...done, { ...checks(today)[0], completed: false }]
    expect(goalMetrics(goal, done, today).score).toBe(75)
    expect(goalMetrics(goal, checked, today).score).toBe(100 * 7 / 9)
    expect(goalMetrics(goal, cancelled, today).score).toBe(75)
    expect(goalMetrics(goal, cancelled, addDays(today, 1)).score).toBe(100 * 6 / 9)
    expect(goalMetrics(goal, done, today).progress).toBe(goalMetrics(goal, checked, today).progress)
  })

  test('streak and week counts ignore rest days and wait for today to close', () => {
    const goal = schedule(['2026-01-01', '2026-01-04', '2026-01-05', '2026-01-07', '2026-01-09'])
    const done = checks('2026-01-04', '2026-01-05', '2026-01-07')
    expect(goalMetrics(goal, done, '2026-01-08')).toMatchObject({ streak: 3, weekCompleted: 2 })
    expect(goalMetrics(goal, done, '2026-01-09')).toMatchObject({ streak: 3, weekCompleted: 2 })
    expect(goalMetrics(goal, [...done, ...checks('2026-01-09')], '2026-01-09')).toMatchObject({ streak: 4, weekCompleted: 3 })
    expect(goalMetrics(goal, done, '2026-01-10').streak).toBe(0)
  })

  test('counts a late December 2 completion on December 4 without changing punctual results', () => {
    const dates = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']
    const goal = schedule(dates, { startDate: dates[0], endDate: dates.at(-1)! })
    const now = Date.parse('2026-12-04T00:15:00+09:00')
    const today = goalDate(now)
    const previous = checks(dates[0], dates[2])
    const late: GoalCheck = { goalId: goal.id, date: dates[1], completed: true, updatedAt: now,
      completedAt: now, completionKind: 'late', history: [{ completed: true, at: now }] }
    const before = goalMetrics(goal, previous, today)
    expect(before).toMatchObject({ totalCompleted: 2, onTimeCompleted: 2, lateCompleted: 0,
      progress: 60, score: 100 * 2 / 3, streak: 1, weekCompleted: 2 })
    const withLate = [...previous, late]
    expect(goalMetrics(goal, withLate, today)).toEqual({ ...before, totalCompleted: 3, lateCompleted: 1 })
    expect(goalDayStatus(goal, withLate, dates[1], today)).toBe('늦게 완료')
    expect(goalDayStatus(goal, withLate, today, today)).toBe('오늘 예정')
    expect(goalDayStatus(goal, withLate, dates[4], today)).toBe('미래 예정')
    expect(goalDayStatus(goal, withLate, dates[1], dates[2])).toBe('미실천')

    const cancelled: GoalCheck = { goalId: goal.id, date: dates[1], completed: false, updatedAt: now + 1,
      history: [...late.history!, { completed: false, at: now + 1 }] }
    expect(goalMetrics(goal, [...previous, cancelled], today)).toEqual(before)
    expect(goalDayStatus(goal, [...previous, cancelled], dates[1], today)).toBe('미실천')
  })

  test('only an active goal permits changes to earlier scheduled dates', () => {
    const today = '2026-12-04'
    const earlier = '2026-12-02'
    const future = '2026-12-05'
    const goal = schedule([earlier, today, future])
    expect(canChangeLateGoalCheck(goal, earlier, today)).toBe(true)
    expect(canChangeLateGoalCheck(goal, '2026-12-03', today)).toBe(false)
    expect(canChangeLateGoalCheck(goal, today, today)).toBe(false)
    expect(canChangeLateGoalCheck(goal, future, today)).toBe(false)
    expect(canChangeLateGoalCheck({ ...goal, status: 'archived', archivedOn: today }, earlier, today)).toBe(false)
    expect(canChangeLateGoalCheck({ ...goal, deletedAt: Date.parse('2026-12-04T09:00:00+09:00') }, earlier, today)).toBe(false)
  })

  test('calendar statuses and archived metrics preserve the point when work stopped', () => {
    const goal = schedule(['2026-01-01', '2026-01-04', '2026-01-05', '2026-01-07'])
    const done = checks('2026-01-01', '2026-01-05')
    expect(['2026-01-01', '2026-01-02', '2026-01-04', '2026-01-05', '2026-01-07'].map(date =>
      goalDayStatus(goal, done.slice(0, 1), date, '2026-01-05'))).toEqual(['완료', '쉬는 날', '미실천', '오늘 예정', '미래 예정'])
    const archived = { ...goal, status: 'archived' as const, archivedOn: '2026-01-05' }
    expect(goalMetrics(archived, done, '2026-03-01')).toMatchObject({ ended: 2, total: 4, progress: 50, score: 100 * 2 / 3, streak: 1,
      nextIncreaseDate: null })
    expect(goalDayStatus(archived, done, '2026-01-05', '2026-03-01')).toBe('완료')
    expect(goalDayStatus(archived, done, '2026-01-07', '2026-03-01')).toBe('미래 예정')
  })

  test('checks leave today scheduled and deleted and archived schedules cannot be checked', () => {
    const goal = schedule(['2026-01-01', '2026-01-04'])
    const today = '2026-01-04'
    expect(isTodayGoal(goal, today)).toBe(true)
    expect(goalDayStatus(goal, checks(today), today, today)).toBe('완료')
    expect(isTodayGoal(goal, '2026-01-03')).toBe(false)
    expect(isTodayGoal({ ...goal, status: 'archived', archivedOn: today }, today)).toBe(false)
    const deleted = { ...goal, deletedAt: 0 }
    expect(isTodayGoal(deleted, today)).toBe(false)
    expect(() => goalMetrics(deleted, [], today)).toThrow('삭제')
  })
})
