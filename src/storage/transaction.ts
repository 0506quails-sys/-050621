export function complete(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error ?? new DOMException('Transaction aborted', 'AbortError'))
  })
}

export async function afterRead<T>(transaction: IDBTransaction, lastRequest: IDBRequest, apply: () => T): Promise<T> {
  const done = complete(transaction)
  const result = new Promise<T>((resolve, reject) => {
    // Write in the request callback so the same transaction stays active on Safari.
    lastRequest.onsuccess = () => {
      try {
        resolve(apply())
      } catch (error) {
        reject(error)
        transaction.abort()
      }
    }
  })
  const [value] = await Promise.all([result, done])
  return value
}
