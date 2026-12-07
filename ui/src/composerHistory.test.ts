import { expect, test } from 'bun:test'
import { sentMessages, stepHistory } from './composerHistory'
import type { AppEvent } from './types'

const user = (text: string, extra: Partial<Extract<AppEvent, { type: 'user-message' }>> = {}): AppEvent =>
  ({ type: 'user-message', text, images: [], ...extra })

test('garde les messages envoyés dans l’ordre, sans lancement automatique ni doublon consécutif', () => {
  const events: AppEvent[] = [
    user('Fais connaissance', { kickoff: true }),
    user('lance la stack'),
    { type: 'status', state: 'error', error: 'annulé' },
    user('lance la stack'),
    user('  '),
    user('corrige le test', { steering: true }),
  ]
  expect(sentMessages(events)).toEqual(['lance la stack', 'corrige le test'])
})

test('la flèche haut remonte du plus récent au plus ancien, puis s’arrête', () => {
  const history = ['un', 'deux', 'trois']
  const first = stepHistory(history, null, 'older', '', 0)
  expect(first).toEqual({ browse: { index: 2, draft: '' }, message: 'trois' })
  const second = stepHistory(history, first!.browse, 'older', 'trois', 0)
  expect(second?.message).toBe('deux')
  const third = stepHistory(history, second!.browse, 'older', 'deux', 0)
  expect(third?.message).toBe('un')
  expect(stepHistory(history, third!.browse, 'older', 'un', 0)).toBeNull()
})

test('la flèche bas redescend et rend le brouillon de départ', () => {
  const history = ['un', 'deux']
  const older = stepHistory(history, null, 'older', 'mon brouillon', 0)!
  const oldest = stepHistory(history, older.browse, 'older', 'deux', 0)!
  const back = stepHistory(history, oldest.browse, 'newer', 'un', 2)!
  expect(back.message).toBe('deux')
  expect(stepHistory(history, back.browse, 'newer', 'deux', 4)).toEqual({ browse: null, message: 'mon brouillon' })
})

test('un brouillon dont le curseur n’est pas en tête garde la flèche native', () => {
  expect(stepHistory(['un'], null, 'older', 'en cours', 3)).toBeNull()
  expect(stepHistory(['un'], null, 'newer', '', 0)).toBeNull()
  expect(stepHistory([], null, 'older', '', 0)).toBeNull()
})

test('dans un message rappelé de plusieurs lignes, les flèches parcourent d’abord ses lignes', () => {
  const history = ['avant', 'ligne 1\nligne 2']
  const browse = { index: 1, draft: '' }
  expect(stepHistory(history, browse, 'older', 'ligne 1\nligne 2', 10)).toBeNull()
  expect(stepHistory(history, browse, 'older', 'ligne 1\nligne 2', 3)?.message).toBe('avant')
  expect(stepHistory(history, { index: 0, draft: '' }, 'newer', 'a\nb', 0)).toBeNull()
})
