import { useLayoutEffect, useRef, useState } from 'react'
import type { RaceSession } from '../domain/race'

const duration = 3000
const lockName = 'study-pace:race-countdown'
const conflict = '다른 탭에서 경쟁을 시작하는 중이에요. 그 탭을 확인한 뒤 다시 시도하세요.'

interface Lease {
  owns: () => boolean
  release: () => void
}

interface Attempt {
  raceId: string
  url: string
  controller: AbortController
  timer?: number
  finish?: () => void
  lease?: Lease
}

function acquireBrowserStorageLease(): Lease | false | undefined {
  // Browsers without Web Locks can still coordinate a short, expiring claim.
  try {
    const storage = window.localStorage
    const saved = storage.getItem(lockName)
    if (saved && Number(saved.split(':')[0]) > Date.now()) return false
    const expires = Date.now() + 10_000
    const value = `${expires}:${crypto.getRandomValues(new Uint32Array(3)).join('-')}`
    storage.setItem(lockName, value)
    const owns = () => {
      try { return Date.now() < expires && storage.getItem(lockName) === value }
      catch { return false }
    }
    return { owns, release: () => {
      try { if (owns()) storage.removeItem(lockName) }
      catch { /* The lease expires without cleanup. */ }
    } }
  } catch {
    // The IndexedDB start transaction still rejects competing writes.
    return undefined
  }
}

interface CountdownOptions {
  race?: RaceSession
  shown: boolean
  verifyPrepared?: (id: string) => Promise<boolean>
  start: (mayStart: () => boolean, signal: AbortSignal) => Promise<void>
  onError: (message: string) => void
}

export function useRaceCountdown(options: CountdownOptions) {
  const { race, shown } = options
  const latest = useRef(options)
  latest.current = options
  const current = useRef<Attempt | undefined>(undefined)
  const [seconds, setSeconds] = useState<number>()
  const [pending, setPending] = useState(false)

  function mayStart(attempt: Attempt) {
    const { race, shown } = latest.current
    return current.current === attempt && !attempt.controller.signal.aborted && shown &&
      race?.id === attempt.raceId && race.status === 'prepared' &&
      document.visibilityState === 'visible' && window.location.href === attempt.url &&
      (attempt.lease?.owns() ?? true)
  }

  function end(attempt: Attempt, render = true) {
    window.clearTimeout(attempt.timer)
    attempt.controller.abort()
    attempt.finish?.()
    if (current.current !== attempt) return
    current.current = undefined
    if (render) {
      setSeconds(undefined)
      setPending(false)
    }
  }

  function cancel() {
    if (current.current) end(current.current)
  }

  useLayoutEffect(() => {
    const onVisibility = () => { if (document.visibilityState !== 'visible') cancel() }
    const onNavigate = () => { if (current.current?.url !== window.location.href) cancel() }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && current.current) {
        event.preventDefault()
        cancel()
      }
    }
    const onStorage = (event: StorageEvent) => {
      const lease = current.current?.lease
      if ((event.key === lockName || event.key === null) && lease && !lease.owns()) cancel()
    }
    window.addEventListener('pagehide', cancel)
    window.addEventListener('popstate', onNavigate)
    window.addEventListener('hashchange', onNavigate)
    window.addEventListener('storage', onStorage)
    window.addEventListener('keydown', onKey)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('pagehide', cancel)
      window.removeEventListener('popstate', onNavigate)
      window.removeEventListener('hashchange', onNavigate)
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('visibilitychange', onVisibility)
      if (current.current) end(current.current, false)
    }
  }, [])

  useLayoutEffect(() => {
    if (current.current && !mayStart(current.current)) cancel()
  }, [race?.id, race?.status, shown])

  async function count(attempt: Attempt) {
    if (!mayStart(attempt)) return
    const verify = latest.current.verifyPrepared
    if (verify && !await verify(attempt.raceId)) return
    if (!mayStart(attempt)) return
    await new Promise<void>(finish => {
      attempt.finish = finish
      const deadline = performance.now() + duration
      setPending(false)

      async function tick() {
        if (!mayStart(attempt)) { end(attempt); return }
        const remaining = deadline - performance.now()
        if (remaining > 0) {
          const next = Math.ceil(remaining / 1000)
          setSeconds(next)
          attempt.timer = window.setTimeout(() => void tick(), remaining - (next - 1) * 1000)
          return
        }
        try {
          await latest.current.start(() => mayStart(attempt), attempt.controller.signal)
        } catch (error) {
          if (mayStart(attempt)) {
            latest.current.onError(error instanceof Error && !(error instanceof DOMException) ? error.message :
              '경쟁을 시작하지 못했어요. 다시 시도하세요.')
          }
        } finally { end(attempt) }
      }

      void tick()
    })
  }

  async function run(attempt: Attempt) {
    const locks = navigator.locks
    if (locks) {
      let entered = false
      try {
        await locks.request(lockName, { ifAvailable: true }, async lock => {
          entered = true
          if (!mayStart(attempt)) return
          if (lock) await count(attempt)
          else latest.current.onError(conflict)
        })
        return
      } catch (error) {
        if (entered) throw error
      }
    }

    if (!mayStart(attempt)) return
    const lease = acquireBrowserStorageLease()
    if (lease === false) { latest.current.onError(conflict); return }
    attempt.lease = lease
    try { await count(attempt) }
    finally { lease?.release() }
  }

  function begin() {
    const { race, shown } = latest.current
    if (current.current || race?.status !== 'prepared' || !shown || document.visibilityState !== 'visible') return
    const attempt: Attempt = { raceId: race.id, url: window.location.href, controller: new AbortController() }
    current.current = attempt
    setPending(true)
    void run(attempt).catch(error => {
      if (mayStart(attempt)) {
        latest.current.onError(error instanceof Error && !(error instanceof DOMException) ? error.message :
          '경쟁을 준비하지 못했어요. 다시 시도하세요.')
      }
    }).finally(() => end(attempt))
  }

  return { seconds, active: seconds !== undefined, pending, begin, cancel }
}
