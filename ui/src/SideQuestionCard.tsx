import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { Icon } from './Icon'
import Markdown from './Markdown'
import type { SideQuestionBlock } from './groupEvents'
import { dismissSideQuestion, useSideQuestions, type SideQuestion } from './sideQuestions'
import type { AppEvent } from './types'

function SideQuestionFrame({ question, action, children }: { question: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="side-question" aria-label="By the way, question à part">
      <header className="side-question-head">
        <span className="side-question-tag">/btw</span>
        <strong>By the way</strong>
        <span className="side-question-note">L’agent n’en garde rien</span>
        {action}
      </header>
      <p className="side-question-asked">{question}</p>
      {children}
    </section>
  )
}

export function SideQuestionCard({ block, onAskAgain }: { block: SideQuestionBlock; onAskAgain?: () => void }) {
  return (
    <SideQuestionFrame
      question={block.question}
      action={onAskAgain ? (
        <button type="button" className="side-question-again" onClick={onAskAgain}>Autre question</button>
      ) : undefined}
    >
      <div className="side-question-answer assistant-message"><Markdown scope={block.id}>{block.answer}</Markdown></div>
    </SideQuestionFrame>
  )
}

function PendingSideQuestion({ item, onDismiss }: { item: SideQuestion; onDismiss: () => void }) {
  if (item.state === 'answered') {
    return <SideQuestionCard block={{ kind: 'side-question', id: item.id, question: item.question, answer: item.answer }} />
  }
  return (
    <SideQuestionFrame
      question={item.question}
      action={item.state === 'failed' ? (
        <button type="button" className="side-question-close" onClick={onDismiss} aria-label="Retirer la question à part" title="Retirer">
          <Icon name="close" size={13} />
        </button>
      ) : undefined}
    >
      {item.state === 'failed' ? (
        <p className="side-question-failed" role="alert">{item.answer}</p>
      ) : (
        <p className="side-question-pending" role="status">
          <span className="running-dots" aria-hidden="true"><i /><i /><i /></span>
          Claude répond…
        </p>
      )}
    </SideQuestionFrame>
  )
}

export function PendingSideQuestions({ conversationId, events, onAsked }: {
  conversationId: string
  events: ReadonlyArray<AppEvent>
  onAsked: () => void
}) {
  const questions = useSideQuestions(conversationId)
  const onAskedRef = useRef(onAsked)
  onAskedRef.current = onAsked
  const lastPendingId = questions.findLast((item) => item.state === 'pending')?.id ?? null

  useEffect(() => {
    if (lastPendingId !== null) onAskedRef.current()
  }, [lastPendingId])

  const pending = useMemo(() => {
    if (questions.length === 0) return questions
    const stored = new Set(events.map((event) => event.type === 'side-question' ? event.questionId : null))
    return questions.filter((item) => !stored.has(item.id))
  }, [questions, events])

  useEffect(() => {
    if (pending.length === questions.length) return
    const kept = new Set(pending)
    for (const item of questions) if (!kept.has(item)) dismissSideQuestion(conversationId, item.id)
  }, [conversationId, pending, questions])

  return (
    <>
      {pending.map((item) => (
        <PendingSideQuestion key={item.id} item={item} onDismiss={() => dismissSideQuestion(conversationId, item.id)} />
      ))}
    </>
  )
}
