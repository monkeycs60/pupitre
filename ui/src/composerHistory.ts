import type { AppEvent, Attachment } from './types'

export interface HistoryEntry {
  text: string
  attachments: Attachment[]
}

type UserMessage = Extract<AppEvent, { type: 'user-message' }>

function imageAttachment(name: string): Attachment {
  const extension = name.slice(name.lastIndexOf('.') + 1).toLowerCase()
  const subtype = extension === 'jpg' ? 'jpeg' : extension === 'svg' ? 'svg+xml' : extension
  return { name, originalName: name, mimeType: `image/${subtype}`, size: 0 }
}

function entryAttachments(event: UserMessage): Attachment[] {
  const attachments = event.attachments ?? []
  const known = new Set(attachments.map((attachment) => attachment.name))
  return [...attachments, ...event.images.filter((name) => !known.has(name)).map(imageAttachment)]
}

function entryKey(entry: HistoryEntry): string {
  return [entry.text, ...entry.attachments.map((attachment) => attachment.name)].join('\u0000')
}

/** Messages envoyés, du plus ancien au plus récent ; un message répété ne garde que son dernier envoi. */
export function sentMessages(events: readonly AppEvent[]): HistoryEntry[] {
  const entries = new Map<string, HistoryEntry>()
  for (const event of events) {
    if (event.type !== 'user-message' || event.kickoff) continue
    const entry = { text: event.text.trim(), attachments: entryAttachments(event) }
    if (entry.text === '' && entry.attachments.length === 0) continue
    const key = entryKey(entry)
    entries.delete(key)
    entries.set(key, entry)
  }
  return [...entries.values()]
}

export interface HistoryBrowse {
  index: number
  draft: HistoryEntry
}

export interface HistoryStep {
  browse: HistoryBrowse | null
  entry: HistoryEntry
}

/**
 * Flèche haut ou bas dans le composer. Renvoie null quand la touche garde son
 * rôle natif : déplacer le curseur d'une ligne dans un message de plusieurs lignes.
 */
export function stepHistory(
  history: readonly HistoryEntry[],
  browse: HistoryBrowse | null,
  direction: 'older' | 'newer',
  current: HistoryEntry,
  caret: number,
): HistoryStep | null {
  if (direction === 'older') {
    const index = (browse?.index ?? history.length) - 1
    if (!canBrowseOlder(browse, current.text, caret) || index < 0) return null
    return { browse: { index, draft: browse?.draft ?? current }, entry: history[index]! }
  }
  if (browse === null || current.text.slice(caret).includes('\n')) return null
  const index = browse.index + 1
  if (index >= history.length) return { browse: null, entry: browse.draft }
  return { browse: { index, draft: browse.draft }, entry: history[index]! }
}

/** Vrai quand la flèche haut rappellerait un message plutôt que de déplacer le curseur. */
export function canBrowseOlder(browse: HistoryBrowse | null, text: string, caret: number): boolean {
  return browse === null
    ? text.trim() === '' || caret === 0
    : !text.slice(0, caret).includes('\n')
}
