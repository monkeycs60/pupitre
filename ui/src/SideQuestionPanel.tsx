import { useLayoutEffect, useRef, useState } from 'react'
import { Icon } from './Icon'
import Markdown from './Markdown'
import { askSideQuestion, dismissSideQuestions, useSideQuestions } from './sideQuestions'

export function SideQuestionPanel({ conversationId }: { conversationId: string }) {
  const questions = useSideQuestions(conversationId)
  const [draft, setDraft] = useState('')
  const bodyRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    bodyRef.current?.lastElementChild?.scrollIntoView?.({ block: 'start' })
  }, [questions])

  if (questions.length === 0) return null
  const pending = questions.some((item) => item.state === 'pending')

  function submit() {
    const question = draft.trim()
    if (question === '' || pending) return
    setDraft('')
    void askSideQuestion(conversationId, question)
  }

  return (
    <section className="side-question" aria-label="Question à part">
      <header className="side-question-head">
        <strong>/btw</strong>
        <span>Hors du fil : l’agent ne gardera ni la question ni la réponse</span>
        <button type="button" onClick={() => dismissSideQuestions(conversationId)} aria-label="Fermer la question à part" title="Fermer (Échap)">
          <Icon name="close" size={13} />
        </button>
      </header>
      <div className="side-question-body" ref={bodyRef} aria-live="polite">
        {questions.map((item) => (
          <article key={item.id}>
            <p className="side-question-asked">{item.question}</p>
            {item.state === 'pending' ? (
              <p className="side-question-pending" role="status">
                <span className="running-dots" aria-hidden="true"><i /><i /><i /></span>
                Claude répond…
              </p>
            ) : item.state === 'failed' ? (
              <p className="side-question-failed" role="alert">{item.answer}</p>
            ) : (
              <div className="assistant-message"><Markdown scope={item.id}>{item.answer}</Markdown></div>
            )}
          </article>
        ))}
      </div>
      <input
        className="side-question-input"
        value={draft}
        placeholder="Autre question…"
        aria-label="Autre question à part"
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            dismissSideQuestions(conversationId)
          }
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault()
            submit()
          }
        }}
      />
    </section>
  )
}
