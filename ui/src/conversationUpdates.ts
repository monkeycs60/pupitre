import type { Conversation } from './types'

export type ConversationUpdate = Pick<Conversation, 'id'>
  & Partial<Pick<Conversation, 'title' | 'summary' | 'answered_turn' | 'last_read_turn'>>

type Listener = (update: ConversationUpdate) => void

const listeners = new Set<Listener>()

export function announceConversationUpdate(update: ConversationUpdate): void {
  for (const listener of listeners) listener(update)
}

export function subscribeConversationUpdates(listener: Listener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

const UPDATED_FIELDS = ['title', 'summary', 'answered_turn', 'last_read_turn'] as const

/** Rend `items` lui-même quand la mise à jour ne change rien : le setState qui
 *  le reçoit ne provoque alors aucun rendu. */
export function applyConversationUpdate<T extends { id: string }>(items: T[], update: ConversationUpdate): T[] {
  const index = items.findIndex((item) => item.id === update.id)
  if (index === -1) return items
  const item = items[index] as T & ConversationUpdate
  const changes: Partial<ConversationUpdate> = {}
  for (const field of UPDATED_FIELDS) {
    const value = field === 'last_read_turn' && update.last_read_turn !== undefined
      ? Math.max(update.last_read_turn, item.last_read_turn ?? 0)
      : update[field]
    if (value !== undefined && item[field] !== value) Object.assign(changes, { [field]: value })
  }
  if (Object.keys(changes).length === 0) return items
  const next = items.slice()
  next[index] = { ...item, ...changes }
  return next
}
