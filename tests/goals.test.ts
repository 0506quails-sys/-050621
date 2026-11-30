import { describe, expect, test } from 'vitest'
import { addDays, editedSchedule, goalDate, goalDayStatus, goalMetrics, GOAL_RULE_VERSION, GOAL_TIME_ZONE, isGoalDate,
  scheduleDates, type Goal, type GoalCheck, type GoalScheduleInput } from '../src/domain/goals'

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
  })

  test('future edits preserve past and today, and validate fixed dates and period', () => {
    const goal = schedule(scheduleDates(input), { startDate: input.startDate, endDate: input.endDate })
    expect(editedSchedule(goal, { ...input, weekdays: [], excludedDates: ['2026-11-30', '2026-12-01'],
      addedDates: ['2026-12-06'] }, '2026-12-01')).toEqual(['2026-11-30', '2026-12-01', '2026-12-06'])
    expect(() => editedSchedule(goal, { ...input, startDate: '2026-12-05' }, '2026-12-01')).toThrow('시작일')
    expect(() => editedSchedule(goal, { ...input, endDate: '2026-11-30' }, '2026-12-01')).toThrow('종료일')
    expect(editedSchedule(goal, { ...input, weekdays: [] }, '2026-12-05')).toEqual(goal.scheduledDates)
  })
})

describe('long-term goal scores', () => {
  test('counts elapsed scheduled days only, starts unevaluated, and caps progress when the period ends', () => {
    const dates = daily(21).filter((_, index) => index !== 5)
    const goal = schedule(dates)
    expect(goalMetrics(goal, [], '2025-12-31')).toMatchObject({ total: 20, ended: 0, progress: 0, score: null, streak: 0 })
    expect(goalMetrics(goal, [], '2026-01-06').progress).toBe(25)
    expect(goalMetrics(goal, [], '2026-01-07').progress).toBe(25)
    expect(goalMetrics(goal, [], '2026-02-01')).toMatchObject({ total: 20, ended: 20, progress: 100, score: 0 })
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

  test('calendar statuses and archived metrics preserve the point when work stopped', () => {
    const goal = schedule(['2026-01-01', '2026-01-04', '2026-01-05', '2026-01-07'])
    const done = checks('2026-01-01', '2026-01-05')
    expect(['2026-01-01', '2026-01-02', '2026-01-04', '2026-01-05', '2026-01-07'].map(date =>
      goalDayStatus(goal, done.slice(0, 1), date, '2026-01-05'))).toEqual(['완료', '쉬는 날', '미실천', '오늘 예정', '미래 예정'])
    const archived = { ...goal, status: 'archived' as const, archivedOn: '2026-01-05' }
    expect(goalMetrics(archived, done, '2026-03-01')).toMatchObject({ ended: 2, total: 4, progress: 50, score: 100 * 2 / 3, streak: 1 })
    expect(goalDayStatus(archived, done, '2026-01-05', '2026-03-01')).toBe('완료')
    expect(goalDayStatus(archived, done, '2026-01-07', '2026-03-01')).toBe('미래 예정')
  })
})
