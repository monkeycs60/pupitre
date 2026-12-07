import { expect, test } from 'bun:test'
import { applyEdit, composerDocument, deletionRange, documentText, tokenEndingAt } from './composerDocument'

const options = {
  skills: new Set(['message-humain', 'deploy']),
  tools: ['browser', 'continue', 'sidequest'],
  directives: ['btw', 'fork'],
  actionPending: false,
}

function shape(value: string, open: number | null = null, overrides: Partial<typeof options> = {}) {
  return composerDocument(value, { ...options, ...overrides }, open).map((piece) => piece.kind === 'pill'
    ? [piece.kind, piece.family, piece.label]
    : [piece.kind, piece.text])
}

function edit(value: string, start: number, end: number, text: string) {
  return applyEdit(value, composerDocument(value, options), options, start, end, text)
}

function deletion(value: string, caret: number, backward = true, unit: 'char' | 'word' | 'line' = 'char') {
  return deletionRange(value, composerDocument(value, options), caret, backward, unit)
}

test('la chaîne devient texte et pastilles, puis revient à l’identique', () => {
  const values = [
    '',
    'rien de spécial',
    '/btw quel port ?',
    '$message-humain rédige, puis @browser\net @[Refonte du checkout] ',
    '@sidequest(model="opus") vérifie',
    'export $HOME et $inconnu',
    'texte\n\n',
  ]
  for (const value of values) expect(documentText(composerDocument(value, options))).toBe(value)
  expect(shape('$message-humain rédige, puis @[Refonte du checkout]')).toEqual([
    ['pill', 'skill', 'message-humain'],
    ['text', ' rédige, puis '],
    ['pill', 'mention', 'Refonte du checkout'],
  ])
  expect(shape('/btw quel port ?')).toEqual([['pill', 'action', 'btw'], ['text', ' quel port ?']])
})

test('le jeton en cours de frappe reste du texte, une action non validée aussi', () => {
  expect(shape('relis $deploy', 6)).toEqual([['text', 'relis '], ['pending', '$deploy']])
  expect(shape('relis $deploy')).toEqual([['text', 'relis '], ['pill', 'skill', 'deploy']])
  expect(shape('/rés', null, { actionPending: true })).toEqual([['pending', '/rés']])
  expect(shape('/btw', 0, { actionPending: true })).toEqual([['pending', '/btw']])
})

test('le jeton ouvert est celui qui finit au curseur', () => {
  expect(tokenEndingAt('relis $deploy', options, 13)).toBe(6)
  expect(tokenEndingAt('relis $deploy', options, 12)).toBeNull()
  expect(tokenEndingAt('relis $deplo', options, 12)).toBeNull()
  expect(tokenEndingAt('/btw', options, 4)).toBe(0)
})

test('Retour arrière et Suppr effacent une pastille d’un coup', () => {
  expect(deletion('/btw quel port', 4)).toEqual([0, 4])
  expect(deletion('dis $deploy ok', 11)).toEqual([4, 11])
  expect(deletion('dis $deploy ok', 4, false)).toEqual([4, 11])
  expect(deletion('dis $deploy ok', 12)).toEqual([11, 12])
  expect(deletion('dis $deploy ok', 11, true, 'word')).toEqual([4, 11])
})

test('Retour arrière respecte les graphèmes, les mots et les lignes', () => {
  expect(deletion('salut 👋🏽', 10)).toEqual([6, 10])
  expect(deletion('un deux  ', 9, true, 'word')).toEqual([3, 9])
  expect(deletion('ligne\nsuite', 11, true, 'line')).toEqual([6, 11])
  expect(deletion('', 0)).toEqual([0, 0])
  expect(deletion('mot', 0, true, 'word')).toEqual([0, 0])
})

test('une sélection qui entame une pastille l’emporte entière', () => {
  expect(edit('dis $deploy ok', 6, 13, '')).toEqual({ value: 'dis k', caret: 4 })
  expect(edit('/btw quel', 2, 2, 'x')).toEqual({ value: '/btw x quel', caret: 6 })
})

test('un texte collé au bord d’une pastille s’en sépare par une espace', () => {
  expect(edit('/btw', 4, 4, 'x')).toEqual({ value: '/btw x', caret: 6 })
  expect(edit('$deploy ok', 0, 0, 'a')).toEqual({ value: 'a $deploy ok', caret: 1 })
  expect(edit('$deploy ok', 0, 0, 'puis ')).toEqual({ value: 'puis $deploy ok', caret: 5 })
  expect(edit('dis $deploy', 11, 11, '.')).toEqual({ value: 'dis $deploy.', caret: 12 })
  expect(edit('dis $deploy', 11, 11, ' ')).toEqual({ value: 'dis $deploy ', caret: 12 })
})
