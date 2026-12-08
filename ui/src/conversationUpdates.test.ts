import { expect, test } from 'bun:test'
import { announceConversationUpdate, applyConversationUpdate, subscribeConversationUpdates } from './conversationUpdates'
import { unreadCountsByProject } from './useUnreadConversations'
import type { UnreadConversation } from './types'

const items = [
  { id: 'a', title: 'A', summary: 'a', answered_turn: 3, last_read_turn: 1 },
  { id: 'b', title: 'B', summary: 'b', answered_turn: 2, last_read_turn: 2 },
]

test('une mise à jour sans effet rend le tableau lui-même', () => {
  expect(applyConversationUpdate(items, { id: 'a', title: 'A', last_read_turn: 1 })).toBe(items)
  expect(applyConversationUpdate(items, { id: 'inconnue', title: 'X' })).toBe(items)
})

test('une mise à jour ne touche que les champs fournis de sa conversation', () => {
  const next = applyConversationUpdate(items, { id: 'a', last_read_turn: 3 })
  expect(next).not.toBe(items)
  expect(next[0]).toEqual({ id: 'a', title: 'A', summary: 'a', answered_turn: 3, last_read_turn: 3 })
  expect(next[1]).toBe(items[1])
})

test('une lecture ne recule jamais', () => {
  expect(applyConversationUpdate(items, { id: 'a', last_read_turn: 0 })).toBe(items)
})

test('un abonné reçoit les mises à jour jusqu’à son désabonnement', () => {
  const received: string[] = []
  const unsubscribe = subscribeConversationUpdates((update) => received.push(update.id))
  announceConversationUpdate({ id: 'a' })
  unsubscribe()
  announceConversationUpdate({ id: 'b' })
  expect(received).toEqual(['a'])
})

test('les non-lus se comptent par projet', () => {
  const unread = [
    { id: '1', project_id: 'p1' },
    { id: '2', project_id: 'p2' },
    { id: '3', project_id: 'p1' },
  ] as UnreadConversation[]
  expect(unreadCountsByProject(unread)).toEqual({ p1: 2, p2: 1 })
})
