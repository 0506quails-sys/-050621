import { canChangeLateGoalCheck, GOAL_RULE_VERSION, GOAL_TIME_ZONE, goalDate, goalScheduleEdit, isTodayGoal, scheduleDates,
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
  if (raw.revision >= Number.MAX_SAFE_INTEGER) throw new Error('목표의 변경 이력 번호가 한도에 도달했어요.')
  return raw
}

function goalTitle(title: string) {
  const cleaned = title.trim()
  if (!cleaned || cleaned.length > 120) throw new Error('목표명은 1~120자로 입력하세요.')
  return cleaned
}

export function goalRepository(open: () => Promise<IDBDatabase>, createId: () => string, now: () => number) {
  async function changeGoal(snapshot: Goal, update: (goal: Goal, at: number) => Goal | undefined) {
    const transaction = (await open()).transaction(GOALS, 'readwrite')
    const store = transaction.objectStore(GOALS)
    const request = store.get(snapshot.id)
    return afterRead(transaction, request, () => {
      const instant = now()
      const goal = writableGoal(request.result, snapshot.revision, goalDate(instant))
      const at = Math.max(goal.updatedAt, instant)
      const changed = update(goal, at)
      if (changed) store.put({ ...changed, revision: goal.revision + 1, updatedAt: at } satisfies Goal)
    })
  }

  async function editGoal(snapshot: Goal, title: string, input: GoalScheduleInput, previewDate: string) {
    const cleanTitle = goalTitle(title)
    const draft = structuredClone(input)
    const transaction = (await open()).transaction([GOALS, GOAL_CHANGES], 'readwrite')
    const goals = transaction.objectStore(GOALS)
    const request = goals.get(snapshot.id)
    return afterRead(transaction, request, () => {
      const instant = now()
      const today = goalDate(instant)
      if (previewDate !== today) throw new Error('날짜가 바뀌었어요. 일정 변경을 다시 미리보기 하세요.')
      const goal = writableGoal(request.result, snapshot.revision, today)
      if (goal.deletedAt !== undefined) throw new Error('삭제한 목표는 복원한 뒤 수정할 수 있어요.')
      const { startDate, endDate, weekdays, addedDates, excludedDates } = goal
      const { schedule, dates } = goalScheduleEdit(goal, draft, today)
      if (goal.title === cleanTitle && sameStoredValue({ startDate, endDate, weekdays, addedDates, excludedDates }, schedule) &&
          sameStoredValue(goal.scheduledDates, dates)) return
      const at = Math.max(goal.updatedAt, instant)
      const change: GoalScheduleChange = {
        id: createId(), goalId: goal.id, effectiveDate: today, previousDates: goal.scheduledDates, nextDates: dates, updatedAt: at,
        ...(goal.title === cleanTitle ? {} : { previousTitle: goal.title, nextTitle: cleanTitle }),
      }
      goals.put({ ...goal, ...schedule, title: cleanTitle, scheduledDates: dates, revision: goal.revision + 1, updatedAt: at } satisfies Goal)
      transaction.objectStore(GOAL_CHANGES).add(change)
    })
  }

  async function writeCheck(snapshot: Goal, date: string, completed: boolean, late: boolean) {
    const transaction = (await open()).transaction([GOALS, GOAL_CHECKS], 'readwrite')
    const goals = transaction.objectStore(GOALS)
    const checks = transaction.objectStore(GOAL_CHECKS)
    const goalRequest = goals.get(snapshot.id)
    const checkRequest = checks.get([snapshot.id, date])
    return afterRead(transaction, checkRequest, () => {
      const at = now()
      const today = goalDate(at)
      if (!late && date !== today) throw new Error('날짜가 바뀌었어요. 오늘 예정된 목표를 다시 확인하세요.')
      const goal = writableGoal(goalRequest.result, snapshot.revision, today)
      if (late) {
        if (!canChangeLateGoalCheck(goal, date, today)) throw new Error('활성 목표의 지난 예정일만 늦게 완료할 수 있어요.')
      } else if (!isTodayGoal(goal, date)) throw new Error('오늘 실천할 일정이 없어요.')
      const previous: GoalCheck | undefined = checkRequest.result
      if ((previous?.completed ?? false) === completed) return
      if (late && !completed && previous?.completionKind !== 'late') throw new Error('늦게 완료한 기록만 취소할 수 있어요.')
      if (previous && at < previous.updatedAt) throw new Error('기기 시각이 마지막 체크보다 빨라요. 시각을 확인하세요.')
      const history = previous?.history ?? (previous ? [{ completed: previous.completed, at: previous.updatedAt }] : [])
      checks.put({ goalId: goal.id, date, completed, updatedAt: at, history: [...history, { completed, at }],
        ...(completed ? { completionKind: late ? 'late' : 'on-time', completedAt: at } : {}) } satisfies GoalCheck)
      goals.put({ ...goal, revision: goal.revision + 1, updatedAt: Math.max(at, goal.updatedAt) } satisfies Goal)
    })
  }

  return {
    async goalData(): Promise<GoalData> {
      const transaction = (await open()).transaction(GOAL_STORES, 'readonly')
      const request = readGoalData(transaction)
      return afterRead(transaction, request.lastRequest, request.data)
    },
    async createGoal(title: string, input: GoalScheduleInput, previewDate?: string) {
      const cleanTitle = goalTitle(title)
      const draft = structuredClone(input)
      const dates = scheduleDates(draft)
      if (!dates.length) throw new Error('실천 예정일을 하나 이상 선택하세요.')
      const db = await open()
      const transaction = db.transaction(GOALS, 'readwrite')
      const store = transaction.objectStore(GOALS)
      return afterRead(transaction, store.count(), () => {
        const at = now()
        const today = goalDate(at)
        if (previewDate && previewDate !== today) throw new Error('날짜가 바뀌었어요. 실천 예정일을 다시 미리보기 하세요.')
        if ([...draft.addedDates, ...draft.excludedDates].some(date => date <= today)) {
          throw new Error('개별 날짜 추가·제외는 내일부터 할 수 있어요. 오늘은 반복 요일로 설정하세요.')
        }
        const id = createId()
        const goal: Goal = {
          ...draft, id, title: cleanTitle, timeZone: GOAL_TIME_ZONE,
          scheduledDates: dates, opponentName: birdName(`goal:${id}`), status: 'active', ruleVersion: GOAL_RULE_VERSION,
          createdAt: at, updatedAt: at, revision: 1,
        }
        store.add(goal)
        return goal
      })
    },
    checkGoal(snapshot: Goal, date: string, completed: boolean) {
      return writeCheck(snapshot, date, completed, false)
    },
    setLateGoalCheck(snapshot: Goal, date: string, completed: boolean) {
      return writeCheck(snapshot, date, completed, true)
    },
    editGoal,
    archiveGoal(snapshot: Goal) {
      return changeGoal(snapshot, (goal, at) => {
        if (goal.deletedAt !== undefined) throw new Error('삭제한 목표는 복원한 뒤 보관할 수 있어요.')
        if (goal.status === 'active') return { ...goal, status: 'archived', archivedOn: goalDate(at) }
      })
    },
    reactivateGoal(snapshot: Goal) {
      return changeGoal(snapshot, goal => {
        if (goal.deletedAt !== undefined) throw new Error('삭제한 목표를 먼저 복원하세요.')
        if (goal.status !== 'archived') return
        const { archivedOn: _archivedOn, ...current } = goal
        return { ...current, status: 'active' }
      })
    },
    deleteGoal(snapshot: Goal) {
      return changeGoal(snapshot, (goal, deletedAt) => {
        if (goal.deletedAt === undefined) return { ...goal, deletedAt, lifecycleRevision: goal.revision + 1 }
      })
    },
    restoreGoal(snapshot: Goal) {
      return changeGoal(snapshot, (goal, restoredAt) => {
        if (goal.deletedAt === undefined) return
        const { deletedAt: _previousDeletion, ...current } = goal
        return { ...current, restoredAt, lifecycleRevision: goal.revision + 1 }
      })
    },
  }
}

export type GoalRepository = ReturnType<typeof goalRepository>
