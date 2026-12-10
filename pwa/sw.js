const release = /* RELEASE */ null
const scope = new URL(self.registration.scope)
const cachePrefix = `study-pace:pwa:${scope.pathname}:`
const cacheName = cachePrefix + release.build
const files = new Map(Object.entries(release.files).map(([file, hash]) => [new URL(file, scope).href, hash]))
const shell = new URL('index.html', scope).href

function isAsset(request) {
  return ['script', 'style', 'image', 'font', 'manifest'].includes(request.destination)
    || /\.(?:m?js|css|png|webp|svg|webmanifest|woff2?)$/i.test(new URL(request.url).pathname)
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    try {
      const responses = await Promise.all([...files].map(async ([url, expectedHash]) => {
        const response = await fetch(url, { cache: 'reload' })
        if (!response.ok || (url !== shell && response.headers.get('content-type')?.includes('text/html'))) {
          throw new Error(`Offline asset unavailable: ${url}`)
        }
        const digest = await crypto.subtle.digest('SHA-256', await response.clone().arrayBuffer())
        const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
        if (hash !== expectedHash) throw new Error(`Offline asset does not match its release: ${url}`)
        return [url, response]
      }))
      const cache = await caches.open(cacheName)
      for (const [url, response] of responses) await cache.put(url, response)
    } catch (error) {
      await caches.delete(cacheName)
      throw error
    }
  })())
})

// Keep previous release caches available to documents still using their original assets.
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))

self.addEventListener('fetch', event => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return
  if (request.mode === 'navigate' && (url.pathname === scope.pathname || url.pathname === new URL(shell).pathname)) {
    event.respondWith(caches.match(shell, { cacheName }).then(response => response ?? fetch(request)))
    return
  }
  if (!files.has(url.href) && !isAsset(request)) return
  event.respondWith((async () => {
    // A release contains one verified response per URL. Static hosts may vary on Origin,
    // which differs between the install fetch and a module's crossorigin request.
    const current = await caches.match(request, { cacheName, ignoreVary: true })
    if (current) return current
    for (const name of await caches.keys()) {
      if (name === cacheName || !name.startsWith(cachePrefix)) continue
      const previous = await caches.match(request, { cacheName: name, ignoreVary: true })
      if (previous) return previous
    }
    try {
      const response = await fetch(request)
      if (!response.headers.get('content-type')?.includes('text/html')) return response
    } catch {
      // Missing assets get an asset error even when offline.
    }
    return new Response(null, { status: 404 })
  })())
})

self.addEventListener('message', event => {
  const port = event.ports[0]
  if (!port) return
  if (event.data === 'STATUS') {
    event.waitUntil((async () => {
      const ready = (await Promise.all([...files.keys()].map(url => caches.match(url, { cacheName })))).every(Boolean)
      port.postMessage({ version: release.version, build: release.build, ready })
    })())
  }
  if (event.data === 'APPLY') {
    event.waitUntil((async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const appWindows = windows.filter(client => {
        const url = new URL(client.url)
        return url.origin === scope.origin && url.pathname.startsWith(scope.pathname)
      })
      if (appWindows.length !== 1 || appWindows[0].id !== event.source?.id) {
        port.postMessage(false)
        return
      }
      await self.skipWaiting()
      port.postMessage(true)
    })())
  }
})
