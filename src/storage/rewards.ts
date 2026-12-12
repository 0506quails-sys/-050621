import { REWARDS, rewardBalance, type RewardSummary } from '../domain/rewards'
import { validRewards } from '../validation/rewards'
import { afterRead } from './transaction'

export function rewardRepository(open: () => Promise<IDBDatabase>) {
  return {
    async rewards(): Promise<RewardSummary> {
      const transaction = (await open()).transaction(REWARDS, 'readonly')
      const request = transaction.objectStore(REWARDS).getAll()
      return afterRead(transaction, request, () => {
        const records: unknown = request.result
        if (!validRewards(records)) throw new DOMException('Invalid rewards', 'DataValidationError')
        return { balance: rewardBalance(records) }
      })
    },
  }
}

export type RewardRepository = ReturnType<typeof rewardRepository>
