import { expect, test } from 'bun:test'
import { sentMessages, stepHistory, type HistoryEntry } from './composerHistory'
import type { AppEvent, Attachment } from './types'

const user = (text: string, extra: Partial<Extract<AppEvent, { type: 'user-message' }>> = {}): AppEvent =>
  ({ type: 'user-message', text, images: [], ...extra })
const entry = (text: string, attachments: Attachment[] = []): HistoryEntry => ({ text, attachments })
const texts = (step: ReturnType<typeof stepHistory>) => step?.entry.text

test('garde les messages envoyés dans l’ordre, sans lancement automatique ni doublon', () => {
  const events: AppEvent[] = [
    user('Fais connaissance', { kickoff: true }),
    user('lance la stack'),
    { type: 'status', state: 'error', error: 'annulé' },
    user('corrige le test', { steering: true }),
    user('lance la stack'),
    user('  '),
  ]
  expect(sentMessages(events).map((item) => item.text)).toEqual(['corrige le test', 'lance la stack'])
})

test('rappelle les pièces jointes, y compris les images des anciens messages sans liste de pièces jointes', () => {
  const pdf: Attachment = { name: 'a.pdf', originalName: 'A.pdf', mimeType: 'application/pdf', size: 3 }
  const capture: Attachment = { name: 'c.png', originalName: 'capture.png', mimeType: 'image/png', size: 9 }
  const [recent, legacy, imageOnly] = sentMessages([
    user('regarde', { images: ['c.png'], attachments: [capture, pdf] }),
    user('ancienne capture', { images: ['old.jpg'] }),
    user('', { images: ['seule.png'], attachments: [{ ...capture, name: 'seule.png' }] }),
  ])
  expect(recent!.attachments).toEqual([capture, pdf])
  expect(legacy!.attachments).toEqual([{ name: 'old.jpg', originalName: 'old.jpg', mimeType: 'image/jpeg', size: 0 }])
  expect(imageOnly!.text).toBe('')
})

test('la flèche haut remonte du plus récent au plus ancien, puis s’arrête', () => {
  const history = [entry('un'), entry('deux'), entry('trois')]
  const first = stepHistory(history, null, 'older', entry(''), 0)
  expect(first).toEqual({ browse: { index: 2, draft: entry('') }, entry: entry('trois') })
  const second = stepHistory(history, first!.browse, 'older', entry('trois'), 0)
  expect(texts(second)).toBe('deux')
  const third = stepHistory(history, second!.browse, 'older', entry('deux'), 0)
  expect(texts(third)).toBe('un')
  expect(stepHistory(history, third!.browse, 'older', entry('un'), 0)).toBeNull()
})

test('la flèche bas redescend et rend le brouillon de départ avec ses pièces jointes', () => {
  const history = [entry('un'), entry('deux')]
  const draft = entry('mon brouillon', [{ name: 'd.png', originalName: 'd.png', mimeType: 'image/png', size: 1 }])
  const older = stepHistory(history, null, 'older', draft, 0)!
  const oldest = stepHistory(history, older.browse, 'older', entry('deux'), 0)!
  const back = stepHistory(history, oldest.browse, 'newer', entry('un'), 2)!
  expect(back.entry.text).toBe('deux')
  expect(stepHistory(history, back.browse, 'newer', entry('deux'), 4)).toEqual({ browse: null, entry: draft })
})

test('un brouillon dont le curseur n’est pas en tête garde la flèche native', () => {
  expect(stepHistory([entry('un')], null, 'older', entry('en cours'), 3)).toBeNull()
  expect(stepHistory([entry('un')], null, 'newer', entry(''), 0)).toBeNull()
  expect(stepHistory([], null, 'older', entry(''), 0)).toBeNull()
})

test('dans un message rappelé de plusieurs lignes, les flèches parcourent d’abord ses lignes', () => {
  const history = [entry('avant'), entry('ligne 1\nligne 2')]
  const browse = { index: 1, draft: entry('') }
  expect(stepHistory(history, browse, 'older', entry('ligne 1\nligne 2'), 10)).toBeNull()
  expect(texts(stepHistory(history, browse, 'older', entry('ligne 1\nligne 2'), 3))).toBe('avant')
  expect(stepHistory(history, { index: 0, draft: entry('') }, 'newer', entry('a\nb'), 0)).toBeNull()
})
