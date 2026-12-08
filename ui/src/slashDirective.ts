export const SLASH_DIRECTIVE_KINDS = ['btw', 'fork'] as const

export type SlashDirective = { kind: typeof SLASH_DIRECTIVE_KINDS[number]; text: string }

export function parseSlashDirective(message: string): SlashDirective | null {
  const match = message.trim().match(/^\/(btw|fork)(?:\s+([\s\S]*))?$/i)
  return match ? { kind: match[1]!.toLowerCase() as SlashDirective['kind'], text: match[2]?.trim() ?? '' } : null
}
