import { Icon } from './Icon'
import type { ForkBlock } from './groupEvents'

export function ForkCard({ block }: { block: ForkBlock }) {
  const isCopy = block.role === 'copy'
  return (
    <section className="fork-card" aria-label={isCopy ? 'Copie de la conversation' : 'Conversation d’origine'}>
      <span className="fork-card-icon"><Icon name="branch" size={14} /></span>
      <div className="fork-card-text">
        <strong>{isCopy ? 'Copie lancée' : 'Copie de'}</strong>
        <span className="fork-card-label" title={block.label}>{block.label}</span>
      </div>
      <code className="fork-card-branch" title={block.branch === null ? 'La copie travaille dans le même dossier' : 'Branche de la copie, dans son propre worktree'}>
        {block.branch ?? 'même dossier'}
      </code>
      <button
        type="button"
        className="fork-card-open"
        onClick={() => window.dispatchEvent(new CustomEvent('pupitre:open-conversation', { detail: { conversationId: block.conversationId } }))}
      >
        {isCopy ? 'Ouvrir la copie' : 'Ouvrir l’originale'}
      </button>
    </section>
  )
}
