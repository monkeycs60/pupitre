import { useCallback, useEffect, useState } from 'react'
import { listUnreadConversations, markConversationRead } from './api'
import { applyConversationUpdate, subscribeConversationUpdates } from './conversationUpdates'
import { reuseUnchanged } from './reuseUnchanged'
import type { UnreadConversation } from './types'

function isUnread(item: UnreadConversation): boolean {
  return item.answered_turn > item.last_read_turn
}

export function useUnreadConversations(refreshKey: unknown = 0) {
  const [items, setItems] = useState<UnreadConversation[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback((signal?: AbortSignal) => {
    return listUnreadConversations(signal)
      .then((next) => { setItems((current) => reuseUnchanged(current, next)); setError(null) })
      .catch((reason: unknown) => {
        if (!signal?.aborted) setError(reason instanceof Error ? reason.message : 'Conversations indisponibles')
      })
      .finally(() => { if (!signal?.aborted) setLoading(false) })
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void refresh(controller.signal)
    const timer = window.setInterval(() => void refresh(), 15_000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [refresh, refreshKey])

  useEffect(() => subscribeConversationUpdates((update) => {
    setItems((current) => {
      const next = applyConversationUpdate(current, update)
      return next === current ? current : next.filter(isUnread)
    })
  }), [])

  async function read(item: UnreadConversation) {
    await markConversationRead(item.id, item.answered_turn)
    setItems((current) => current.filter((candidate) => candidate.id !== item.id))
  }

  async function readAll() {
    const snapshot = items
    await Promise.all(snapshot.map((item) => markConversationRead(item.id, item.answered_turn)))
    const done = new Set(snapshot.map((item) => item.id))
    setItems((current) => current.filter((candidate) => !done.has(candidate.id)))
  }

  return { items, loading, error, refresh, read, readAll }
}

export function unreadCountsByProject(items: UnreadConversation[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const item of items) counts[item.project_id] = (counts[item.project_id] ?? 0) + 1
  return counts
}
