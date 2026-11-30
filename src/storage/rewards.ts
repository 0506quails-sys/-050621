import { MAX_REWARD_NAME, REWARDS, rewardSummary, type RewardItem, type RewardQuote, type RewardRecord } from '../domain/rewards'
import { validRewards } from '../validation/rewards'
import { afterRead } from './transaction'

export function rewardRepository(open: () => Promise<IDBDatabase>, createId: () => string, now: () => number) {
  async function access<T>(mode: IDBTransactionMode, action: (records: RewardRecord[], store: IDBObjectStore) => T) {
    const transaction = (await open()).transaction(REWARDS, mode)
    const store = transaction.objectStore(REWARDS)
    const request = store.getAll()
    return afterRead(transaction, request, () => {
      if (!validRewards(request.result)) throw new DOMException('Invalid rewards', 'DataValidationError')
      return action(request.result, store)
    })
  }

  return {
    rewards: () => access('readonly', rewardSummary),
    saveReward(name: string, points: number, original?: RewardItem) {
      name = name.trim()
      if (!name || name.length > MAX_REWARD_NAME) throw new Error(`보상 이름을 1~${MAX_REWARD_NAME}자로 입력하세요.`)
      if (!Number.isSafeInteger(points) || points <= 0) throw new Error('필요한 포인트는 양의 정수로 입력하세요.')
      return access('readwrite', (records, store) => {
        const current = original && requireCurrent(records, original)
        if (current && current.name === name && current.points === points) return
        const next: RewardItem = { id: current?.id ?? `item:${createId()}`, kind: 'item',
          name, points, revision: (current?.revision ?? 0) + 1, deleted: false }
        if (current) store.put(next)
        else store.add(next)
      })
    },
    deleteReward(item: RewardItem) {
      return access('readwrite', (records, store) => {
        const current = requireCurrent(records, item)
        store.put({ ...current, revision: current.revision + 1, deleted: true } satisfies RewardItem)
        if (rewardSummary(records).goal?.id === current.id) store.put({ id: 'goal', kind: 'goal', itemId: null } satisfies RewardRecord)
      })
    },
    setRewardGoal(item: RewardItem | null) {
      return access('readwrite', (records, store) => {
        const current = item && requireCurrent(records, item)
        store.put({ id: 'goal', kind: 'goal', itemId: current?.id ?? null } satisfies RewardRecord)
      })
    },
    exchangeReward(quote: RewardQuote) {
      return access('readwrite', (records, store) => {
        const current = requireCurrent(records, quote.item)
        const { balance, ledgerSize } = rewardSummary(records)
        if (ledgerSize !== quote.ledgerSize || balance !== quote.balance) {
          throw new Error('보유 포인트가 바뀌었습니다. 잔액을 확인하고 다시 교환하세요.')
        }
        if (balance < current.points) throw new Error('보유 포인트가 부족합니다.')
        store.add({ id: `exchange:${createId()}`, kind: 'exchange', itemId: current.id,
          name: current.name, points: current.points, at: now() } satisfies RewardRecord)
      })
    },
  }
}

export type RewardRepository = ReturnType<typeof rewardRepository>

function requireCurrent(records: RewardRecord[], item: RewardItem): RewardItem {
  const current = records.find(record => record.id === item.id)
  if (current?.kind !== 'item' || current.deleted || current.revision !== item.revision
    || current.points !== item.points || current.name !== item.name) {
    throw new Error('다른 화면에서 보상이 바뀌었습니다. 목록을 확인하고 다시 시도하세요.')
  }
  return current
}
