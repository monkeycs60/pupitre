import { expect, test } from 'bun:test'
import { composerSegments, hasComposerToken } from './composerTokens'

const options = {
  skills: new Set(['message-humain', 'design:design-critique']),
  tools: ['browser', 'code', 'continue', 'sidequest'],
  directives: ['btw', 'fork'],
  actionPending: false,
}

function kinds(message: string, overrides: Partial<typeof options> = {}) {
  return composerSegments(message, { ...options, ...overrides })
    .filter((segment) => segment.kind !== null)
    .map((segment) => [segment.kind, segment.text])
}

test('un skill connu devient une pastille, la ponctuation qui le suit reste du texte', () => {
  expect(kinds('relis avec $message-humain.')).toEqual([['skill', '$message-humain']])
  expect(kinds('$design:design-critique sur la maquette')).toEqual([['skill', '$design:design-critique']])
})

test('un $ qui ne nomme aucun skill connu reste du texte', () => {
  expect(kinds('export PATH=$HOME/bin et $inconnu')).toEqual([])
  expect(kinds('ça coûte 12$')).toEqual([])
})

test('les outils, @sidequest et ses paramètres compris, et les mentions de conversation', () => {
  expect(kinds('@sidequest(model="opus-5.5") vérifie la migration')).toEqual([['tool', '@sidequest(model="opus-5.5")']])
  expect(kinds('ouvre @browser, puis cite @[Ordre du /btw pendant un tour]')).toEqual([
    ['tool', '@browser'],
    ['mention', '@[Ordre du /btw pendant un tour]'],
  ])
})

test('un @ collé à un mot ou un outil inconnu ne devient pas une pastille', () => {
  expect(kinds('écris à clement@affilae.com')).toEqual([])
  expect(kinds('@browsers et @codex')).toEqual([])
})

test('/btw et /fork restent des pastilles, un / tapé ne se teinte que liste ouverte', () => {
  expect(kinds('/btw pense aussi à la date')).toEqual([['action', '/btw']])
  expect(kinds('/fork')).toEqual([['action', '/fork']])
  expect(kinds('/btwx ou /etc/hosts')).toEqual([])
  expect(kinds('/rés')).toEqual([])
  expect(kinds('/rés', { actionPending: true })).toEqual([['action', '/rés']])
})

test('les segments recomposent le message à l’identique', () => {
  const message = 'Avec $message-humain\nreformule, puis @continue  '
  const segments = composerSegments(message, options)
  expect(segments.map((segment) => segment.text).join('')).toBe(message)
  expect(hasComposerToken(segments)).toBe(true)
  expect(hasComposerToken(composerSegments('rien de spécial', options))).toBe(false)
})
