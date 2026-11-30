/// <reference types="vite/client" />

const workerUrl = new URL('sw.js', document.baseURI)
const leaseName = `study-pace:window:${new URL('./', workerUrl).pathname}`
let releaseShared: (() => Promise<void>) | undefined

function holdWindowLease(): Promise<void> {
  return new Promise((resolve, reject) => {
    const holding = navigator.locks.request(leaseName, { mode: 'shared' }, () => new Promise<void>(release => {
      releaseShared = async () => {
        release()
        await holding
      }
      resolve()
    }))
    void holding.catch(reject)
  })
}

export function askWorker<T>(worker: ServiceWorker, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const { port1, port2 } = new MessageChannel()
    const timeout = window.setTimeout(() => finish(() => reject(new Error('서비스 워커가 응답하지 않았습니다.'))), 8_000)
    function finish(settle: () => void) {
      window.clearTimeout(timeout)
      port1.close()
      settle()
    }
    port1.onmessage = ({ data }) => finish(() => resolve(data as T))
    try {
      worker.postMessage(message, [port2])
    } catch (error) {
      finish(() => reject(error))
    }
  })
}

export async function startApp(render: () => void) {
  const workers = navigator.serviceWorker
  if (import.meta.env.PROD && workers && navigator.locks) {
    const controller = workers.controller
    try {
      await holdWindowLease()
      if (controller && controller !== workers.controller) {
        location.reload()
        return
      }
    } catch {
      // The app can still run. Explicit activation requires an acquired lease.
    }
  }
  render()
}

export const canApplyUpdate = () => Boolean(releaseShared)

export function registerWorker() {
  if (!import.meta.env.PROD || !navigator.serviceWorker) return
  return navigator.serviceWorker.register(workerUrl, { scope: new URL('./', workerUrl).href, updateViaCache: 'none' })
}

export async function applyWorker(worker: ServiceWorker, checkRaces: () => Promise<void>) {
  const release = releaseShared
  if (!release) throw new Error('업데이트를 적용하려면 이 앱의 모든 창을 닫았다가 다시 여세요.')
  releaseShared = undefined
  try {
    await release()
    await navigator.locks.request(leaseName, { ifAvailable: true }, async lock => {
      const otherWindows = '이 앱의 다른 탭이나 설치 창을 닫은 뒤 다시 시도하세요.'
      if (!lock) throw new Error(otherWindows)
      await checkRaces()
      const workers = navigator.serviceWorker
      const previous = workers.controller
      if (worker.state === 'redundant') throw new Error('새 버전을 다시 확인해 주세요.')
      // Only the window that asked for this update may reload.
      let changed: () => void = () => {}
      const controlling = new Promise<void>(resolve => {
        changed = () => { if (workers.controller && workers.controller !== previous) resolve() }
        workers.addEventListener('controllerchange', changed)
      })
      let timeout = 0
      try {
        if (!await askWorker<boolean>(worker, 'APPLY')) throw new Error(otherWindows)
        changed()
        await Promise.race([controlling, new Promise<never>((_, reject) => {
          timeout = window.setTimeout(() => reject(new Error('새 버전 전환이 완료되지 않았습니다. 앱 창을 닫았다가 다시 여세요.')), 12_000)
        })])
        location.reload()
        // Hold the exclusive lease until this document unloads.
        await new Promise<void>(() => {})
      } finally {
        window.clearTimeout(timeout)
        workers.removeEventListener('controllerchange', changed)
      }
    })
  } finally {
    try { await holdWindowLease() } catch { /* Fall back to closing all app windows. */ }
  }
}
