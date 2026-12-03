import { useSyncExternalStore } from 'react'
import { askConversationSideQuestion } from './api'

export interface SideQuestion {
  id: string
  question: string
  state: 'pending' | 'answered' | 'failed'
  answer: string
}

const NONE: SideQuestion[] = []
const byConversation = new Map<string, SideQuestion[]>()
const listeners = new Set<() => void>()

function publish(conversationId: string, questions: SideQuestion[]) {
  if (questions.length === 0) byConversation.delete(conversationId)
  else byConversation.set(conversationId, questions)
  for (const listener of listeners) listener()
}

function settle(conversationId: string, id: string, patch: Pick<SideQuestion, 'state' | 'answer'>) {
  const questions = byConversation.get(conversationId)
  if (questions?.some((item) => item.id === id) !== true) return
  publish(conversationId, questions.map((item) => item.id === id ? { ...item, ...patch } : item))
}

export async function askSideQuestion(conversationId: string, question: string): Promise<void> {
  const previous = byConversation.get(conversationId) ?? NONE
  const id = crypto.randomUUID()
  publish(conversationId, [...previous, { id, question, state: 'pending', answer: '' }])
  const history = previous
    .filter((item) => item.state === 'answered')
    .map((item) => ({ question: item.question, response: item.answer }))
  try {
    const { answer } = await askConversationSideQuestion(conversationId, { question, history })
    settle(conversationId, id, { state: 'answered', answer })
  } catch (error: unknown) {
    settle(conversationId, id, {
      state: 'failed',
      answer: error instanceof Error ? error.message : 'Claude n’a pas répondu.',
    })
  }
}

export function dismissSideQuestions(conversationId: string) {
  publish(conversationId, NONE)
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useSideQuestions(conversationId: string | null): SideQuestion[] {
  const read = () => conversationId === null ? NONE : byConversation.get(conversationId) ?? NONE
  return useSyncExternalStore(subscribe, read, read)
}

export function parseBtwDirective(message: string): { question: string } | null {
  const match = message.trim().match(/^\/btw(?:\s+([\s\S]*))?$/i)
  return match ? { question: match[1]?.trim() ?? '' } : null
}
