import { useEffect, useRef, useState } from 'react'

export type Route = { kind: 'home' | 'register' | 'restore' | 'history' | 'rewards' | 'goals' | 'ecosystem' | 'manual' } | { kind: 'detail' | 'simulation' | 'race' | 'goal' | 'manual-edit'; id: string }
const home: Route = { kind: 'home' }

function readRoute(): Route {
  const hash = window.location.hash
  if (hash === '#/register') return { kind: 'register' }
  if (hash === '#/manual') return { kind: 'manual' }
  if (hash === '#/restore') return { kind: 'restore' }
  if (hash === '#/history') return { kind: 'history' }
  if (hash === '#/ecosystem') return { kind: 'ecosystem' }
  if (hash === '#/goals') return { kind: 'goals' }
  if (hash === '#/rewards') return { kind: 'rewards' }
  const match = /^#\/(detail|simulation|race-setup|race|goal|manual-edit)\/([^/]+)$/.exec(hash)
  if (match) {
    try {
      return { kind: match[1] === 'race-setup' ? 'simulation' : match[1] as 'detail' | 'simulation' | 'race' | 'goal' | 'manual-edit', id: decodeURIComponent(match[2]) }
    } catch {
      return home
    }
  }
  return home
}

function routeHash(route: Route) {
  if (route.kind === 'home') return ''
  return 'id' in route ? `#/${route.kind}/${encodeURIComponent(route.id)}` : `#/${route.kind}`
}

export function useNavigation() {
  const [route, setRoute] = useState(readRoute)
  const current = useRef(route)
  const session = useRef<number | undefined>(undefined)
  const pendingBack = useRef(false)
  const transient = useRef<(() => void) | undefined>(undefined)

  useEffect(() => {
    // A reload or an externally opened link starts a new in-app history chain.
    session.current = crypto.getRandomValues(new Uint32Array(1))[0]
    window.history.replaceState({ studyPaceSession: session.current, depth: 0 }, '')
    function followBrowser() {
      pendingBack.current = false
      if (transient.current && !window.history.state?.studyPaceTransient) {
        const cancel = transient.current
        transient.current = undefined
        cancel()
      }
      if (window.history.state?.studyPaceSession !== session.current) {
        window.history.replaceState({ studyPaceSession: session.current, depth: 0 }, '')
      }
      const next = readRoute()
      if (routeHash(current.current) === routeHash(next)) return
      current.current = next
      setRoute(next)
    }
    window.addEventListener('popstate', followBrowser)
    window.addEventListener('hashchange', followBrowser)
    return () => {
      window.removeEventListener('popstate', followBrowser)
      window.removeEventListener('hashchange', followBrowser)
    }
  }, [])

  function guardBack(cancel: () => void) {
    window.history.pushState({ ...window.history.state, studyPaceTransient: true }, '')
    transient.current = cancel
    return () => {
      if (transient.current !== cancel) return
      transient.current = undefined
      if (!window.history.state?.studyPaceTransient) return
      pendingBack.current = true
      window.history.back()
    }
  }

  function show(next: Route, replace = false) {
    if (pendingBack.current || routeHash(next) === routeHash(current.current)) return
    const hash = routeHash(next)
    const url = hash || window.location.pathname + window.location.search
    const depth = window.history.state?.studyPaceSession === session.current ? window.history.state?.depth ?? 0 : 0
    if (replace) window.history.replaceState({ studyPaceSession: session.current, depth }, '', url)
    else window.history.pushState({ studyPaceSession: session.current, depth: depth + 1 }, '', url)
    current.current = next
    setRoute(next)
  }

  function back() {
    if (pendingBack.current) return
    const entry = window.history.state
    if (entry?.studyPaceSession === session.current && entry.depth > 0) {
      pendingBack.current = true
      window.history.back()
    } else {
      show(home, true)
    }
  }

  return { route, current, show, back, guardBack }
}
