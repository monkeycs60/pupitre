import { Icon } from './Icon'
import Markdown from './Markdown'
import type { SideQuestionBlock } from './groupEvents'

export function SideQuestionCard({ block, onAskAgain, onDismiss }: {
  block: SideQuestionBlock
  onAskAgain?: () => void
  onDismiss?: () => void
}) {
  const action = block.state === 'failed' && onDismiss ? (
    <button type="button" className="side-question-close" onClick={onDismiss} aria-label="Retirer la question à part" title="Retirer">
      <Icon name="close" size={13} />
    </button>
  ) : block.state === undefined && onAskAgain ? (
    <button type="button" className="side-question-again" onClick={onAskAgain}>Autre question</button>
  ) : null

  return (
    <section className="side-question" aria-label="By the way, question à part">
      <div className="message-stack side-question-ask">
        <p className="side-question-bubble">
          <span className="token"><Icon name="btw" size={13} />btw</span>
          {' '}
          <span className="side-question-asked">{block.question}</span>
        </p>
        <span className="message-caption">{block.duringTurn ? 'Envoyé pendant le tour · ' : ''}L’agent n’en garde rien</span>
      </div>
      <div className="side-question-reply">
        <header className="side-question-head">
          <strong>By the way</strong>
          {action}
        </header>
        {block.state === 'failed' ? (
          <p className="side-question-failed" role="alert">{block.answer}</p>
        ) : block.state === 'pending' ? (
          <p className="side-question-pending" role="status">
            <span className="shimmer-text is-soft">Claude répond…</span>
          </p>
        ) : (
          <div className="side-question-answer assistant-message"><Markdown scope={block.id}>{block.answer}</Markdown></div>
        )}
      </div>
    </section>
  )
}
