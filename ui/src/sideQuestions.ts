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
  const id = crypto.randomUUID()
  publish(conversationId, [...byConversation.get(conversationId) ?? NONE, { id, question, state: 'pending', answer: '' }])
  try {
    const { answer } = await askConversationSideQuestion(conversationId, { questionId: id, question })
    settle(conversationId, id, { state: 'answered', answer })
  } catch (error: unknown) {
    settle(conversationId, id, {
      state: 'failed',
      answer: error instanceof Error ? error.message : 'Claude n’a pas répondu.',
    })
  }
}

export function dismissSideQuestion(conversationId: string, id: string) {
  publish(conversationId, (byConversation.get(conversationId) ?? NONE).filter((item) => item.id !== id))
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useSideQuestions(conversationId: string): SideQuestion[] {
  const read = () => byConversation.get(conversationId) ?? NONE
  return useSyncExternalStore(subscribe, read, read)
}
