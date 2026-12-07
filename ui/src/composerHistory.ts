import type { AppEvent } from './types'

/** Messages envoyés dans la conversation, du plus ancien au plus récent. */
export function sentMessages(events: readonly AppEvent[]): string[] {
  const messages: string[] = []
  for (const event of events) {
    if (event.type !== 'user-message' || event.kickoff) continue
    const text = event.text.trim()
    if (text === '' || messages.at(-1) === text) continue
    messages.push(text)
  }
  return messages
}

export interface HistoryBrowse {
  index: number
  draft: string
}

export interface HistoryStep {
  browse: HistoryBrowse | null
  message: string
}

/**
 * Flèche haut ou bas dans le composer. Renvoie null quand la touche garde son
 * rôle natif : déplacer le curseur d'une ligne dans un message de plusieurs lignes.
 */
export function stepHistory(
  history: readonly string[],
  browse: HistoryBrowse | null,
  direction: 'older' | 'newer',
  value: string,
  caret: number,
): HistoryStep | null {
  if (direction === 'older') {
    const allowed = browse === null
      ? value.trim() === '' || caret === 0
      : !value.slice(0, caret).includes('\n')
    const index = (browse?.index ?? history.length) - 1
    if (!allowed || index < 0) return null
    return { browse: { index, draft: browse?.draft ?? value }, message: history[index]! }
  }
  if (browse === null || value.slice(caret).includes('\n')) return null
  const index = browse.index + 1
  if (index >= history.length) return { browse: null, message: browse.draft }
  return { browse: { index, draft: browse.draft }, message: history[index]! }
}
