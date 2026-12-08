import { useEffect } from 'react'
import { getNotificationCursor, listNotifications } from './api'
import { showWorkerNotification } from './pwa'
import type { AppNotification } from './types'

const CURSOR_KEY = 'pupitre.notification-cursor'

function loadCursor(): number | null {
  try {
    const raw = localStorage.getItem(CURSOR_KEY)
    if (raw === null) return null
    const parsed = Number(raw)
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null
  } catch {
    return null
  }
}

function persistCursor(cursor: number): void {
  try {
    localStorage.setItem(CURSOR_KEY, String(cursor))
  } catch {
    // La déduplication tient au moins jusqu'au prochain rechargement.
  }
}

async function showNotification(item: AppNotification): Promise<void> {
  if (typeof Notification === 'undefined') return
  let permission = Notification.permission
  if (permission === 'default') permission = await Notification.requestPermission()
  if (permission !== 'granted') return
  const shown = await showWorkerNotification(item.title, {
    body: item.body,
    tag: `pupitre-${item.id}`,
    icon: '/icon-192.png',
    data: { conversationId: item.conversation_id, kind: item.kind },
  }).catch(() => false)
  if (shown) return
  const notification = new Notification(item.title, { body: item.body, tag: `pupitre-${item.id}` })
  notification.onclick = () => {
    window.focus()
    if (item.kind === 'activity') {
      window.dispatchEvent(new CustomEvent('pupitre:open-activity-report', { detail: { tab: 'recul' } }))
    } else if (item.conversation_id) {
      window.dispatchEvent(new CustomEvent('pupitre:open-conversation', { detail: { conversationId: item.conversation_id } }))
    }
    notification.close()
  }
}

/** Synchronise le canal persistant du sidecar avec les notifications natives. */
export function useAppNotifications(): void {
  useEffect(() => {
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let cursor = loadCursor()

    async function poll() {
      try {
        if (cursor === null) {
          cursor = (await getNotificationCursor()).cursor
          if (!disposed) persistCursor(cursor)
          return
        }
        const items = await listNotifications(cursor)
        if (disposed) return
        const latest = items.at(-1)?.id
        for (const item of items) await showNotification(item)
        if (latest !== undefined) cursor = latest
        persistCursor(cursor)
      } catch (error) {
        if (!disposed) console.error('Notifications Pupitre indisponibles', error)
      } finally {
        if (!disposed) timer = setTimeout(() => void poll(), 2_000)
      }
    }

    void poll()
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [])
}
