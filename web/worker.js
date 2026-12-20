// Only public build assets. API responses and authentication never enter CacheStorage.
// Go redirects /index.html to /. A redirected response cannot satisfy navigation.
files[files.indexOf('/index.html')] = '/'
self.addEventListener('install', (event) =>
  event.waitUntil(
    caches
      .open(version)
      .then((cache) => cache.addAll(files.map((path) => new Request(path, { cache: 'reload' })))),
  ),
)
self.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith('panaah-') && name !== version) await caches.delete(name)
      }
      await self.clients.claim()
    })(),
  ),
)
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (url.origin !== location.origin || event.request.method !== 'GET') return
  const file = url.pathname
  if (!files.includes(file)) return
  event.respondWith(
    caches.open(version).then(async (cache) => (await cache.match(file)) || fetch(event.request)),
  )
})
