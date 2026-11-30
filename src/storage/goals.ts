import { editedSchedule, GOAL_RULE_VERSION, GOAL_TIME_ZONE, goalDate, scheduleDates,
  type Goal, type GoalCheck, type GoalData, type GoalScheduleChange, type GoalScheduleInput } from '../domain/goals'
import { sameStoredValue } from '../domain/backup'
import { birdName } from '../features/opponentNames'
import { validGoalData } from '../validation/goals'
import { afterRead } from './transaction'

export const GOALS = 'goals'
export const GOAL_CHECKS = 'goalChecks'
export const GOAL_CHANGES = 'goalScheduleChanges'
export const GOAL_STORES = [GOALS, GOAL_CHECKS, GOAL_CHANGES]

export function createGoalStores(db: IDBDatabase) {
  db.createObjectStore(GOALS, { keyPath: 'id' })
  db.createObjectStore(GOAL_CHECKS, { keyPath: ['goalId', 'date'] })
  db.createObjectStore(GOAL_CHANGES, { keyPath: 'id' })
}

export function readGoalData(transaction: IDBTransaction) {
  const goals = transaction.objectStore(GOALS).getAll()
  const goalChecks = transaction.objectStore(GOAL_CHECKS).getAll()
  const goalScheduleChanges = transaction.objectStore(GOAL_CHANGES).getAll()
  return {
    lastRequest: goalScheduleChanges,
    data() {
      const data = { goals: goals.result, goalChecks: goalChecks.result, goalScheduleChanges: goalScheduleChanges.result }
      if (!validGoalData(data)) throw new DOMException('Invalid goal records', 'DataValidationError')
      return data
    },
  }
}

function writableGoal(raw: Goal | undefined, revision: number, today: string) {
  if (!raw || raw.revision !== revision) {
    throw new Error('다른 화면에서 목표가 변경됐어요. 최신 기록을 확인한 뒤 다시 시도하세요.')
  }
  if (goalDate(raw.updatedAt) > today) throw new Error('기기 날짜가 마지막 저장 날짜보다 빨라요. 날짜를 확인하세요.')
  if (raw.status !== 'active') throw new Error('보관된 목표는 수정할 수 없어요.')
  return raw
}

export function goalRepository(open: () => Promise<IDBDatabase>, createId: () => string, now: () => number) {
  return {
    async goalData(): Promise<GoalData> {
      const transaction = (await open()).transaction(GOAL_STORES, 'readonly')
      const request = readGoalData(transaction)
      return afterRead(transaction, request.lastRequest, request.data)
    },
    async createGoal(title: string, input: GoalScheduleInput, previewDate?: string) {
      const cleanTitle = title.trim()
      if (!cleanTitle || cleanTitle.length > 120) throw new Error('목표명은 1~120자로 입력하세요.')
      const dates = scheduleDates(input)
      if (!dates.length) throw new Error('실천 예정일을 하나 이상 선택하세요.')
      const db = await open()
      const transaction = db.transaction(GOALS, 'readwrite')
      const store = transaction.objectStore(GOALS)
      return afterRead(transaction, store.count(), () => {
        const at = now()
        const today = goalDate(at)
        if (previewDate && previewDate !== today) throw new Error('날짜가 바뀌었어요. 실천 예정일을 다시 미리보기 하세요.')
        if ([...input.addedDates, ...input.excludedDates].some(date => date <= today)) {
          throw new Error('개별 날짜 추가·제외는 내일부터 할 수 있어요. 오늘은 반복 요일로 설정하세요.')
        }
        const id = createId()
        const goal: Goal = {
          ...input, id, title: cleanTitle, timeZone: GOAL_TIME_ZONE,
          scheduledDates: dates, opponentName: birdName(`goal:${id}`), status: 'active', ruleVersion: GOAL_RULE_VERSION,
          createdAt: at, updatedAt: at, revision: 1,
        }
        store.add(goal)
        return goal
      })
    },
    async checkGoal(snapshot: Goal, date: string, completed: boolean) {
      const transaction = (await open()).transaction([GOALS, GOAL_CHECKS], 'readwrite')
      const goals = transaction.objectStore(GOALS)
      const checks = transaction.objectStore(GOAL_CHECKS)
      const goalRequest = goals.get(snapshot.id)
      const check = checks.get([snapshot.id, date])
      return afterRead(transaction, check, () => {
        const at = now()
        const today = goalDate(at)
        if (date !== today) throw new Error('날짜가 바뀌었어요. 오늘 예정된 목표를 다시 확인하세요.')
        const goal = writableGoal(goalRequest.result, snapshot.revision, today)
        if (!goal.scheduledDates.includes(date)) throw new Error('오늘 실천할 일정이 없어요.')
        if ((check.result?.completed ?? false) === completed) return
        checks.put({ goalId: goal.id, date, completed, updatedAt: at } satisfies GoalCheck)
        goals.put({ ...goal, revision: goal.revision + 1, updatedAt: at } satisfies Goal)
      })
    },
    async editGoalSchedule(snapshot: Goal, input: GoalScheduleInput, previewDate: string) {
      const transaction = (await open()).transaction([GOALS, GOAL_CHANGES], 'readwrite')
      const goals = transaction.objectStore(GOALS)
      const request = goals.get(snapshot.id)
      return afterRead(transaction, request, () => {
        const at = now()
        const today = goalDate(at)
        if (previewDate !== today) throw new Error('날짜가 바뀌었어요. 일정 변경을 다시 미리보기 하세요.')
        const goal = writableGoal(request.result, snapshot.revision, today)
        if (goal.endDate <= today) throw new Error('종료된 목표는 일정을 수정할 수 없어요.')
        const { startDate, endDate, weekdays, addedDates, excludedDates } = goal
        const lockPast = (saved: string[], updated: string[]) => [...saved.filter(date => date <= today), ...updated.filter(date => date > today)]
        const schedule = { ...input, addedDates: lockPast(addedDates, input.addedDates), excludedDates: lockPast(excludedDates, input.excludedDates) }
        const dates = editedSchedule(goal, schedule, today)
        if (sameStoredValue({ startDate, endDate, weekdays, addedDates, excludedDates }, schedule)) return
        const next: Goal = { ...goal, ...schedule, scheduledDates: dates, revision: goal.revision + 1, updatedAt: at }
        const change: GoalScheduleChange = {
          id: createId(), goalId: goal.id, effectiveDate: today, previousDates: goal.scheduledDates, nextDates: dates, updatedAt: at,
        }
        goals.put(next)
        transaction.objectStore(GOAL_CHANGES).add(change)
      })
    },
    async archiveGoal(snapshot: Goal) {
      const transaction = (await open()).transaction(GOALS, 'readwrite')
      const store = transaction.objectStore(GOALS)
      const request = store.get(snapshot.id)
      return afterRead(transaction, request, () => {
        const at = now()
        const today = goalDate(at)
        const goal = writableGoal(request.result, snapshot.revision, today)
        store.put({ ...goal, status: 'archived', archivedOn: today, revision: goal.revision + 1, updatedAt: at } satisfies Goal)
      })
    },
  }
}

export type GoalRepository = ReturnType<typeof goalRepository>
