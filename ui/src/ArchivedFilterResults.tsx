import type { Conversation } from './types'

function shortDate(value: string): string {
  return new Date(value).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })
}

const ARCHIVED_FILTER_LIMIT = 20

export function ArchivedFilterResults({
  items,
  selectedConversationId,
  onSelect,
}: {
  items: Conversation[] | null
  selectedConversationId: string | null
  onSelect: (conversation: Conversation) => void
}) {
  if (items === null) {
    return <p className="list-empty" role="status">Aucune conversation active ne correspond · recherche dans les archives…</p>
  }
  if (items.length === 0) {
    return <p className="list-empty">Aucune conversation ne correspond, archives comprises</p>
  }
  const shown = items.slice(0, ARCHIVED_FILTER_LIMIT)
  return (
    <div className="ai-search-results" aria-label="Conversations archivées qui correspondent">
      <p className="list-empty">Aucune conversation active ne correspond</p>
      <div className="ai-search-results-heading">Dans les archives · {items.length}</div>
      {shown.map((conversation) => (
        <button
          type="button"
          key={conversation.id}
          className={`ai-search-result${conversation.id === selectedConversationId ? ' is-selected' : ''}`}
          data-conversation-id={conversation.id}
          onClick={() => onSelect(conversation)}
        >
          <span className="ai-search-result-line1">
            <span className="ai-search-result-title">{conversation.title}</span>
            <span className="ai-search-result-date">{shortDate(conversation.updated_at)}</span>
          </span>
        </button>
      ))}
      {items.length > shown.length ? (
        <p className="list-empty">Précise le filtre pour voir les {items.length - shown.length} autres</p>
      ) : null}
    </div>
  )
}
