const prefix = 'daily-budget:' + self.registration.scope + ':'
const cacheName = prefix + '__BUILD_HASH__'
const assets = __ASSET_LIST__.map((path) => new URL(path, self.registration.scope).href)
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(cacheName)
      .then((cache) => cache.addAll(assets.map((url) => new Request(url, { cache: 'reload' })))),
  )
})
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys()
      await Promise.all(
        names.filter((n) => n.startsWith(prefix) && n !== cacheName).map((n) => caches.delete(n)),
      )
      await self.clients.claim()
    })(),
  )
})
self.addEventListener('message', (event) => {
  if (event.data === 'APPLY_UPDATE') event.waitUntil(self.skipWaiting())
})
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET' || !event.request.url.startsWith(self.registration.scope))
    return
  const path = new URL(event.request.url).pathname
  const root = new URL(self.registration.scope).pathname
  const url =
    event.request.mode === 'navigate' && (path === root || path === root + 'index.html')
      ? new URL('index.html', self.registration.scope).href
      : event.request.url
  if (assets.includes(url)) {
    event.respondWith(
      caches
        .open(cacheName)
        .then(async (cache) => (await cache.match(url)) || fetch(event.request)),
    )
  }
})
