import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, expect, test } from 'bun:test'

if (typeof document === 'undefined') GlobalRegistrator.register()

const { cleanup, render } = await import('@testing-library/react')
const { EventStream } = await import('./EventStream')
const { groupEvents } = await import('./groupEvents')
import type { AppEvent } from './types'

afterEach(cleanup)

const callbacks = { onImageOpen: () => {}, onImageLoad: () => {} }
const numbered = (events: AppEvent[]) => events.map((event, index) => ({ ...event, id: index + 1 }) as AppEvent & { id: number })
const user = (text: string): AppEvent => ({ type: 'user-message', text, images: [] })
const steer = (text: string, extra: { queued?: boolean; remote?: boolean } = {}): AppEvent => ({ type: 'user-message', text, images: [], steering: true, ...extra })
const aside = (question: string): AppEvent => ({ type: 'side-question', questionId: `id-${question}`, question, answer: `réponse ${question}`, createdAt: '' })
const running: AppEvent = { type: 'status', state: 'running' }
const done: AppEvent = { type: 'status', state: 'done' }
const startedAt = new Date(Date.now() - 60_000).toISOString()
const timing = (phase: 'started' | 'completed'): AppEvent => ({ type: 'turn-timing', phase, startedAt, ...(phase === 'completed' ? { completedAt: new Date().toISOString() } : {}) })
const tool = (id: string): AppEvent[] => [
  { type: 'tool-start', toolId: id, toolName: 'Bash', input: { command: 'ls' } },
  { type: 'tool-end', toolId: id, output: 'ok', images: [] },
]

function order(events: AppEvent[]): string[] {
  const { container, unmount } = render(<EventStream {...callbacks} blocks={groupEvents(numbered(events))} />)
  const seen = Array.from(
    container.querySelectorAll('.user-message, .side-question, .turn-work, .assistant-message:not(.side-question-answer)'),
    (element) => element.classList.contains('side-question') ? `btw ${element.querySelector('.side-question-asked')!.textContent}`
      : element.classList.contains('turn-work') ? (element.classList.contains('is-live') ? 'travail en cours' : 'travail')
      : element.classList.contains('user-message') ? element.textContent!.replace(/^(Ajouté au tour en cours|En file : traité après l’étape en cours)/, '')
      : `réponse ${element.textContent}`,
  )
  unmount()
  return seen
}

test('une consigne « Orienter » passe au-dessus du travail en cours, et y reste une fois le tour fini', () => {
  const during = [user('bonjour'), running, timing('started'), ...tool('t1'), steer('plutôt en Python'), ...tool('t2')]
  expect(order(during)).toEqual(['bonjour', 'plutôt en Python', 'travail en cours'])
  expect(order([...during, { type: 'text-final', text: 'Fini.' }, timing('completed'), done]))
    .toEqual(['bonjour', 'plutôt en Python', 'travail', 'réponse Fini.'])
})

test('une consigne mise en file ou venue de l’app Claude suit la même règle', () => {
  expect(order([user('bonjour'), running, timing('started'), ...tool('t1'), steer('ensuite', { queued: true }), steer('depuis le téléphone', { remote: true })]))
    .toEqual(['bonjour', 'ensuite', expect.stringContaining('depuis le téléphone'), 'travail en cours'])
})

test('consignes et questions à part gardent entre elles l’ordre d’envoi', () => {
  expect(order([user('bonjour'), running, timing('started'), ...tool('t1'), steer('un'), ...tool('t2'), aside('deux'), ...tool('t3'), steer('trois')]))
    .toEqual(['bonjour', 'un', 'btw deux', 'trois', 'travail en cours'])
})

test('le texte écrit avant et après une consigne reste sous elle, dans l’ordre', () => {
  const blocks = groupEvents(numbered([
    user('bonjour'), running,
    { type: 'text-delta', text: 'Je commence ' },
    steer('plus court'),
    { type: 'text-delta', text: 'puis je reprends' },
  ]))
  expect(blocks.map((block) => block.kind)).toEqual(['user', 'user', 'assistant', 'assistant', 'turn-footer'])
  expect(blocks.filter((block) => block.kind === 'assistant').map((block) => block.kind === 'assistant' && block.text))
    .toEqual(['Je commence ', 'puis je reprends'])
})

test('une réponse remplacée par un hook reste marquée, pas celle qui précède une consigne', () => {
  const superseded = (events: AppEvent[]) => groupEvents(numbered(events))
    .filter((block) => block.kind === 'assistant')
    .map((block) => block.kind === 'assistant' && block.supersededReason !== undefined)
  expect(superseded([user('q'), running, { type: 'text-final', text: 'a' }, { type: 'reply-superseded', reason: 'tests rouges' }]))
    .toEqual([true])
  expect(superseded([user('q'), running, { type: 'text-final', text: 'a' }, steer('autre chose'), { type: 'reply-superseded', reason: 'tests rouges' }]))
    .toEqual([false])
})

test('la consigne qui fait parler l’agent le premier ne s’affiche pas et ne se renvoie pas', () => {
  const kickoff: AppEvent = { type: 'user-message', text: 'Lance l’interview d’accueil.', images: [], kickoff: true }
  const reply: AppEvent = { type: 'text-final', text: 'Bonjour ! Comment veux-tu que je t’appelle ?' }
  const blocks = groupEvents(numbered([kickoff, running, timing('started'), reply, timing('completed'), done]))
  expect(blocks.find((block) => block.kind === 'user')).toMatchObject({ kickoff: true })
  expect(blocks.find((block) => block.kind === 'turn-footer')).not.toHaveProperty('prompt')
  const { container } = render(<EventStream {...callbacks} blocks={blocks} />)
  expect(container.querySelectorAll('.user-message')).toHaveLength(0)
  expect(container.textContent).not.toContain('Lance l’interview')
  expect(container.querySelector('.assistant-message')?.textContent).toContain('Comment veux-tu que je t’appelle ?')
})
