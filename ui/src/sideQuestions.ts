import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { askConversationSideQuestion } from './api'
import type { AppEvent } from './types'

export interface SideQuestion {
  id: string
  question: string
  duringTurn: boolean
  state: 'pending' | 'answered' | 'failed'
  answer: string
}

type SideQuestionEvent = Extract<AppEvent, { type: 'side-question' }>

const NONE: SideQuestion[] = []
const NO_EVENTS: SideQuestionEvent[] = []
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

export async function askSideQuestion(conversationId: string, question: string, duringTurn: boolean): Promise<void> {
  const id = crypto.randomUUID()
  publish(conversationId, [...byConversation.get(conversationId) ?? NONE, { id, question, duringTurn, state: 'pending', answer: '' }])
  try {
    const { answer } = await askConversationSideQuestion(conversationId, { questionId: id, question, duringTurn })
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

export function useSideQuestions(conversationId: string | null): SideQuestion[] {
  const read = () => (conversationId === null ? undefined : byConversation.get(conversationId)) ?? NONE
  return useSyncExternalStore(subscribe, read, read)
}

/**
 * Questions posées mais pas encore enregistrées, sous forme d'événements à
 * ajouter au fil : elles y prennent la place qu'aura la réponse enregistrée.
 */
export function usePendingSideQuestionEvents(
  conversationId: string | null,
  events: ReadonlyArray<AppEvent>,
  onAsked: () => void,
): SideQuestionEvent[] {
  const questions = useSideQuestions(conversationId)
  const onAskedRef = useRef(onAsked)
  onAskedRef.current = onAsked
  const lastPendingId = questions.findLast((item) => item.state === 'pending')?.id ?? null

  useEffect(() => {
    if (lastPendingId !== null) onAskedRef.current()
  }, [lastPendingId])

  const unsaved = useMemo(() => {
    if (questions.length === 0) return questions
    const stored = new Set(events.map((event) => event.type === 'side-question' ? event.questionId : null))
    return questions.filter((item) => !stored.has(item.id))
  }, [questions, events])

  useEffect(() => {
    if (conversationId === null || unsaved.length === questions.length) return
    const kept = new Set(unsaved)
    for (const item of questions) if (!kept.has(item)) dismissSideQuestion(conversationId, item.id)
  }, [conversationId, unsaved, questions])

  return useMemo(() => unsaved.length === 0 ? NO_EVENTS : unsaved.map((item) => ({
    type: 'side-question',
    questionId: item.id,
    question: item.question,
    answer: item.answer,
    createdAt: '',
    duringTurn: item.duringTurn,
    ...(item.state === 'answered' ? {} : { state: item.state }),
  })), [unsaved])
}
