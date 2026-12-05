/**
 * Invocations reconnues dans le message en cours d'écriture : `$skill`,
 * `@outil`, `@[conversation]` et `/action` en tête de message. Le composer
 * les teinte sur place, pour qu'une commande tapée se voie aussitôt comme
 * une commande et non comme du texte brut.
 */

export type ComposerTokenKind = 'skill' | 'tool' | 'mention' | 'action'

export interface ComposerSegment {
  text: string
  kind: ComposerTokenKind | null
}

interface TokenOptions {
  /** Invocations des skills connus, sans le `$`. */
  skills: ReadonlySet<string>
  /** Libellés des outils `@`, sans le `@`. */
  tools: readonly string[]
  /** Directives `/` qui restent dans le message (`/btw`, `/fork`). */
  directives: readonly string[]
  /** Le popover des actions est ouvert sur le `/` de tête. */
  actionPending: boolean
}

const MENTION = /^@\[[^\]\n]{1,200}\]/u
const SKILL = /^\$([\p{L}\p{N}][\p{L}\p{N}_:./-]*)/u
const TRAILING_PUNCTUATION = /[.,;:!?/-]+$/u

function escape(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Longueur du jeton qui commence en `start`, ou 0 s'il n'y en a pas. */
function tokenAt(message: string, start: number, options: TokenOptions, toolPattern: RegExp | null): [number, ComposerTokenKind] | null {
  const rest = message.slice(start)
  if (rest.startsWith('@[')) {
    const mention = MENTION.exec(rest)
    return mention ? [mention[0].length, 'mention'] : null
  }
  if (rest.startsWith('@') && toolPattern !== null) {
    const tool = toolPattern.exec(rest)
    return tool ? [tool[0].length, 'tool'] : null
  }
  if (rest.startsWith('$')) {
    const skill = SKILL.exec(rest)
    if (!skill) return null
    const invocation = skill[1]!.replace(TRAILING_PUNCTUATION, '')
    return options.skills.has(invocation) ? [invocation.length + 1, 'skill'] : null
  }
  return null
}

export function composerSegments(message: string, options: TokenOptions): ComposerSegment[] {
  const segments: ComposerSegment[] = []
  const toolPattern = options.tools.length > 0
    // `@sidequest(model="…")` garde sa parenthèse dans la pastille.
    ? new RegExp(`^@(?:${options.tools.map(escape).join('|')})(?:\\([^)\\n]*\\))?(?=[\\s.,;:!?]|$)`, 'u')
    : null
  let plain = ''
  let index = 0

  if (message.startsWith('/')) {
    const action = /^\/\S*/u.exec(message)![0]
    const directive = options.directives.includes(action.slice(1).toLowerCase())
      && (message.length === action.length || /\s/u.test(message[action.length]!))
    if (directive || options.actionPending) {
      segments.push({ text: action, kind: 'action' })
      index = action.length
    }
  }

  while (index < message.length) {
    const atTokenStart = index === 0 || /\s/u.test(message[index - 1]!)
    const token = atTokenStart ? tokenAt(message, index, options, toolPattern) : null
    if (token === null) {
      plain += message[index]
      index += 1
      continue
    }
    if (plain) segments.push({ text: plain, kind: null })
    plain = ''
    segments.push({ text: message.slice(index, index + token[0]), kind: token[1] })
    index += token[0]
  }
  if (plain) segments.push({ text: plain, kind: null })
  return segments
}

export function hasComposerToken(segments: readonly ComposerSegment[]): boolean {
  return segments.some((segment) => segment.kind !== null)
}
