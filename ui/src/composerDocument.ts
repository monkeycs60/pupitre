import { composerSegments, type ComposerTokenKind, type ComposerTokenOptions } from './composerTokens'

/**
 * Le champ du composer vu comme un document : du texte, le jeton qu'on est en
 * train de taper, et des pastilles insécables. La chaîne du message reste la
 * seule donnée : le document s'en déduit, et chaque édition rend une chaîne.
 */

export type ComposerPiece =
  | { kind: 'text'; text: string }
  | { kind: 'pending'; text: string; family: ComposerTokenKind }
  | { kind: 'pill'; text: string; family: ComposerTokenKind; sigil: string; label: string; tail: string }

export interface PieceSpan {
  piece: ComposerPiece
  start: number
  end: number
}

export interface ComposerEdit {
  value: string
  caret: number
}

/**
 * `open` est le début du jeton en cours de frappe : il reste du texte éditable
 * jusqu'à ce qu'une espace, Tab ou un déplacement du curseur le valide.
 */
export function composerDocument(value: string, options: ComposerTokenOptions, open: number | null = null): ComposerPiece[] {
  const pieces: ComposerPiece[] = []
  let start = 0
  for (const segment of composerSegments(value, options)) {
    const previous = pieces.at(-1)
    if (segment.kind === null) {
      if (previous?.kind === 'text') previous.text += segment.text
      else pieces.push({ kind: 'text', text: segment.text })
    } else {
      const directive = segment.kind !== 'action' || options.directives.includes(segment.text.slice(1).toLowerCase())
      pieces.push(start === open || !directive
        ? { kind: 'pending', text: segment.text, family: segment.kind }
        : pill(segment.text, segment.kind))
    }
    start += segment.text.length
  }
  return pieces
}

function pill(text: string, family: ComposerTokenKind): ComposerPiece {
  return family === 'mention'
    ? { kind: 'pill', text, family, sigil: '@[', label: text.slice(2, -1), tail: ']' }
    : { kind: 'pill', text, family, sigil: text[0]!, label: text.slice(1), tail: '' }
}

export function documentText(pieces: readonly ComposerPiece[]): string {
  return pieces.map((piece) => piece.text).join('')
}

export function pieceSpans(pieces: readonly ComposerPiece[]): PieceSpan[] {
  let start = 0
  return pieces.map((piece) => {
    const span = { piece, start, end: start + piece.text.length }
    start = span.end
    return span
  })
}

function pills(pieces: readonly ComposerPiece[]): PieceSpan[] {
  return pieceSpans(pieces).filter((span) => span.piece.kind === 'pill')
}

/** Une pastille part entière ou pas du tout ; un curseur pris dedans ressort après elle. */
export function coverPills(pieces: readonly ComposerPiece[], start: number, end: number): [number, number] {
  let from = Math.min(start, end)
  let to = Math.max(start, end)
  for (const span of pills(pieces)) {
    if (from === to && from > span.start && from < span.end) return [span.end, span.end]
    if (from > span.start && from < span.end) from = span.start
    if (to > span.start && to < span.end) to = span.end
  }
  return [from, to]
}

export function pillEndingAt(pieces: readonly ComposerPiece[], offset: number): PieceSpan | null {
  return pills(pieces).find((span) => span.end === offset) ?? null
}

export function pillStartingAt(pieces: readonly ComposerPiece[], offset: number): PieceSpan | null {
  return pills(pieces).find((span) => span.start === offset) ?? null
}

function keepsPill(value: string, options: ComposerTokenOptions, start: number, text: string): boolean {
  return pills(composerDocument(value, options)).some((span) => span.start === start && span.piece.text === text)
}

/**
 * Remplace [start, end] par `text`. Un texte collé au bord d'une pastille
 * changerait le nom du jeton (`/btw` + `x` = `/btwx`) : une espace l'en sépare.
 */
export function applyEdit(value: string, pieces: readonly ComposerPiece[], options: ComposerTokenOptions, start: number, end: number, text: string): ComposerEdit {
  const [from, to] = coverPills(pieces, start, end)
  let lead = ''
  let trail = ''
  if (text !== '') {
    const left = pillEndingAt(pieces, from)
    if (left && !/^\s/u.test(text) && !keepsPill(`${value.slice(0, from)}${text}${value.slice(to)}`, options, left.start, left.piece.text)) lead = ' '
    const right = pillStartingAt(pieces, to)
    const shifted = from + lead.length + text.length
    if (right && !/\s$/u.test(text) && !keepsPill(`${value.slice(0, from)}${lead}${text}${value.slice(to)}`, options, shifted, right.piece.text)) trail = ' '
  }
  return {
    value: `${value.slice(0, from)}${lead}${text}${trail}${value.slice(to)}`,
    caret: from + lead.length + text.length,
  }
}

const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null

function previousGrapheme(value: string, caret: number): number {
  const from = Math.max(0, caret - 32)
  if (graphemes === null) return Math.max(0, caret - 1)
  let last = from
  for (const { index } of graphemes.segment(value.slice(from, caret))) last = from + index
  return last
}

function nextGrapheme(value: string, caret: number): number {
  if (graphemes === null) return Math.min(value.length, caret + 1)
  const first = graphemes.segment(value.slice(caret, caret + 32))[Symbol.iterator]().next()
  return first.done ? caret : caret + first.value.segment.length
}

export type DeletionUnit = 'char' | 'word' | 'line'

export function deletionRange(value: string, pieces: readonly ComposerPiece[], caret: number, backward: boolean, unit: DeletionUnit): [number, number] {
  const adjacent = backward ? pillEndingAt(pieces, caret) : pillStartingAt(pieces, caret)
  if (adjacent) return [adjacent.start, adjacent.end]
  let other: number
  if (unit === 'char') other = backward ? previousGrapheme(value, caret) : nextGrapheme(value, caret)
  else if (unit === 'word') {
    other = backward
      ? caret - (/(?:\S+\s*|\s+)$/u.exec(value.slice(0, caret))?.[0].length ?? 0)
      : caret + (/^(?:\s*\S+|\s+)/u.exec(value.slice(caret))?.[0].length ?? 0)
  } else if (backward) {
    const lineStart = value.lastIndexOf('\n', caret - 1) + 1
    other = lineStart === caret ? Math.max(0, caret - 1) : lineStart
  } else {
    const lineEnd = value.indexOf('\n', caret)
    other = lineEnd === caret ? Math.min(value.length, caret + 1) : lineEnd === -1 ? value.length : lineEnd
  }
  return coverPills(pieces, Math.min(caret, other), Math.max(caret, other))
}

export function tokenEndingAt(value: string, options: ComposerTokenOptions, caret: number): number | null {
  let start = 0
  for (const segment of composerSegments(value, options)) {
    const end = start + segment.text.length
    if (segment.kind !== null && end === caret) return start
    start = end
  }
  return null
}
