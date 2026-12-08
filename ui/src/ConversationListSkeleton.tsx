const CARDS = [
  { chip: 64, rows: [82, 66, 74] },
  { chip: 52, rows: [70, 86, 58, 78] },
]

export function ConversationListSkeleton() {
  return (
    <div className="conv-skeleton" role="status" aria-label="Chargement des conversations">
      {CARDS.map((card, cardIndex) => (
        <div key={cardIndex} className="conv-skeleton-card" aria-hidden="true">
          <span className="conv-skeleton-chip" style={{ width: card.chip }} />
          {card.rows.map((width, rowIndex) => (
            <span key={rowIndex} className="conv-skeleton-row">
              <span className="conv-skeleton-title" style={{ width: `${width}%` }} />
              <span className="conv-skeleton-time" />
            </span>
          ))}
        </div>
      ))}
    </div>
  )
}
