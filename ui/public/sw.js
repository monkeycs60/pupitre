const OFFLINE_CACHE = 'pupitre-offline-v1'
const OFFLINE_URL = '/offline.html'

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(OFFLINE_CACHE)
      .then((cache) => cache.add(new Request(OFFLINE_URL, { cache: 'reload' })))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((key) => key.startsWith('pupitre-offline-') && key !== OFFLINE_CACHE)
        .map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

async function offlinePage() {
  const cached = await caches.match(OFFLINE_URL)
  return cached ?? new Response('Pupitre injoignable', {
    status: 503,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  })
}

// Tailscale Serve répond 502 quand le Pupitre qu'il relaie est fermé.
self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return
  event.respondWith(fetch(event.request).then(
    (response) => (response.status >= 502 && response.status <= 504 ? offlinePage() : response),
    () => offlinePage(),
  ))
})

self.addEventListener('push', (event) => {
  let message = {}
  try {
    message = event.data ? event.data.json() : {}
  } catch {
    message = { title: 'Pupitre', body: event.data ? event.data.text() : '' }
  }
  event.waitUntil(self.registration.showNotification(message.title || 'Pupitre', {
    body: message.body || '',
    tag: message.id ? `pupitre-${message.id}` : undefined,
    icon: '/icon-192.png',
    data: {
      conversationId: message.conversation_id || null,
      projectId: message.project_id || null,
      kind: message.kind || null,
    },
  }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const { conversationId, projectId, kind } = event.notification.data || {}
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const client = windows.find((item) => new URL(item.url).origin === self.location.origin)
    if (client) {
      await client.focus()
      if (kind === 'activity') client.postMessage({ type: 'pupitre:open-activity-report' })
      else if (conversationId) client.postMessage({ type: 'pupitre:open-conversation', conversationId })
      return
    }
    const target = conversationId && projectId
      ? `/?project=${encodeURIComponent(projectId)}&conversation=${encodeURIComponent(conversationId)}`
      : '/'
    await self.clients.openWindow(target)
  })())
})
