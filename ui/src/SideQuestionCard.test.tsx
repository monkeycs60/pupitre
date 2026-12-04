import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, expect, test } from 'bun:test'

if (typeof document === 'undefined') GlobalRegistrator.register()

const { act, cleanup, fireEvent, render, screen } = await import('@testing-library/react')
const { EventStream } = await import('./EventStream')
const { groupEvents } = await import('./groupEvents')
const { askSideQuestion, usePendingSideQuestionEvents } = await import('./sideQuestions')
import type { AppEvent } from './types'

type Event = AppEvent & { id: number }

const callbacks = { onImageOpen: () => {}, onImageLoad: () => {} }
const defaultFetch = globalThis.fetch

afterEach(() => {
  cleanup()
  globalThis.fetch = defaultFetch
})

const numbered = (events: AppEvent[]): Event[] => events.map((event, index) => ({ ...event, id: index + 1 }) as Event)
const user = (text: string): AppEvent => ({ type: 'user-message', text, images: [] })
const aside = (question: string): AppEvent => ({ type: 'side-question', questionId: `id-${question}`, question, answer: `réponse ${question}`, createdAt: '2026-12-03T10:00:00.000Z' })
const fork = (role: 'source' | 'copy'): AppEvent => ({ type: 'fork-ref', role, conversationId: 'autre', label: 'ajoute les tests', branch: 'main-fork', createdAt: '2026-12-03T10:00:00.000Z' })
const done: AppEvent = { type: 'status', state: 'done' }
const running: AppEvent = { type: 'status', state: 'running' }
const startedAt = new Date(Date.now() - 60_000).toISOString()
const timing = (phase: 'started' | 'completed'): AppEvent => ({ type: 'turn-timing', phase, startedAt, ...(phase === 'completed' ? { completedAt: new Date().toISOString() } : {}) })
const tool = (id: string): AppEvent[] => [
  { type: 'tool-start', toolId: id, toolName: 'Bash', input: { command: 'ls' } },
  { type: 'tool-end', toolId: id, output: 'ok', images: [] },
]
const kinds = (events: AppEvent[]) => groupEvents(numbered(events)).map((block) => block.kind)

test('une question à part posée en plein texte ne coupe pas la réponse en deux', () => {
  const blocks = groupEvents(numbered([
    user('bonjour'),
    { type: 'text-delta', text: 'Je commence ' },
    aside('port'),
    { type: 'text-delta', text: 'puis je finis' },
    { type: 'text-final', text: 'Je commence puis je finis' },
    done,
  ]))
  expect(blocks.map((block) => block.kind)).toEqual(['user', 'side-question', 'assistant', 'turn-footer'])
  expect(blocks[2]).toMatchObject({ text: 'Je commence puis je finis', streaming: false })
})

test('le raisonnement en direct reste un seul bloc quand une question à part arrive', () => {
  expect(kinds([
    user('bonjour'),
    { type: 'status', state: 'running' },
    { type: 'reasoning-delta', text: 'je pense ' },
    aside('port'),
    { type: 'reasoning-delta', text: 'encore' },
  ])).toEqual(['user', 'side-question', 'reasoning', 'turn-footer'])
})

const order = (container: HTMLElement) => Array.from(
  container.querySelectorAll('.user-message, .side-question, .turn-work, .assistant-message:not(.side-question-answer)'),
  (element) => element.classList.contains('side-question') ? 'btw'
    : element.classList.contains('turn-work') ? (element.classList.contains('is-live') ? 'travail en cours' : 'travail')
    : element.classList.contains('user-message') ? 'message' : 'réponse',
)

test('une question à part posée pendant le tour passe au-dessus du travail en cours, et y reste une fois le tour fini', () => {
  const during = [user('bonjour'), running, timing('started'), ...tool('t1'), aside('port'), ...tool('t2')]
  const live = render(<EventStream {...callbacks} blocks={groupEvents(numbered(during))} />)
  expect(order(live.container)).toEqual(['message', 'btw', 'travail en cours'])
  live.unmount()

  const finished = [...during, { type: 'text-final', text: 'Fini.' } as AppEvent, timing('completed'), done]
  const after = render(<EventStream {...callbacks} blocks={groupEvents(numbered(finished))} />)
  expect(order(after.container)).toEqual(['message', 'btw', 'travail', 'réponse'])
})

test('une question à part posée pendant le tour mais répondue après sa fin garde sa place', () => {
  expect(kinds([
    user('bonjour'), running, ...tool('t1'), { type: 'text-final', text: 'Fini.' }, done,
    { ...aside('port'), duringTurn: true } as AppEvent,
  ])).toEqual(['user', 'side-question', 'tool', 'assistant', 'turn-footer'])
})

test('une copie lancée pendant le tour passe aussi au-dessus du travail en cours', () => {
  expect(kinds([user('bonjour'), running, ...tool('t1'), fork('copy'), ...tool('t2')]))
    .toEqual(['user', 'fork', 'tool', 'tool', 'turn-footer'])
})

test('chaque encart reste avec son tour, avant le message suivant', () => {
  expect(kinds([user('un'), { type: 'text-final', text: 'a' }, done, aside('1'), fork('copy'), user('deux'), { type: 'text-final', text: 'b' }, done, aside('2')]))
    .toEqual(['user', 'assistant', 'turn-footer', 'side-question', 'fork', 'user', 'assistant', 'turn-footer', 'side-question'])
})

test('la copie commence par le lien vers l’originale', () => {
  expect(kinds([fork('source'), user('ajoute les tests')])[0]).toBe('fork')
})

test('le fil montre chaque question à part une fois, et « Autre question » sur la dernière seulement', () => {
  let again = 0
  const { container } = render(<EventStream {...callbacks} onAskAgain={() => { again += 1 }} blocks={groupEvents(numbered([
    user('un'), { type: 'text-final', text: 'a' }, done, aside('1'), aside('2'),
  ]))} />)
  expect(container.querySelectorAll('.side-question')).toHaveLength(2)
  expect(container.textContent).toContain('réponse 2')
  const buttons = screen.getAllByRole('button', { name: 'Autre question' })
  expect(buttons).toHaveLength(1)
  expect(buttons[0]!.closest('.side-question')!.textContent).toContain('réponse 2')
  fireEvent.click(buttons[0]!)
  expect(again).toBe(1)
})

test('la carte de copie ouvre l’autre conversation', () => {
  const opened: unknown[] = []
  const listen = (event: globalThis.Event) => opened.push((event as CustomEvent).detail)
  window.addEventListener('pupitre:open-conversation', listen)
  try {
    render(<EventStream {...callbacks} blocks={groupEvents(numbered([fork('source'), user('x'), done, fork('copy')]))} />)
    fireEvent.click(screen.getByRole('button', { name: 'Ouvrir la copie' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ouvrir l’originale' }))
    expect(opened).toEqual([{ conversationId: 'autre' }, { conversationId: 'autre' }])
  } finally {
    window.removeEventListener('pupitre:open-conversation', listen)
  }
})

function Thread({ conversationId, events, onAsked = () => {} }: { conversationId: string; events: AppEvent[]; onAsked?: () => void }) {
  const pending = usePendingSideQuestionEvents(conversationId, events, onAsked)
  return <EventStream {...callbacks} conversationId={conversationId} blocks={groupEvents([...numbered(events), ...pending])} />
}

test('la question en attente s’affiche déjà à la place qu’aura sa réponse, au-dessus du travail en cours', async () => {
  globalThis.fetch = (() => new Promise<Response>(() => {})) as unknown as typeof fetch
  const events = [user('bonjour'), running, timing('started'), ...tool('t1')]
  const view = render(<Thread conversationId="c-ancre" events={events} />)
  await act(async () => { void askSideQuestion('c-ancre', 'quel port ?', true) })
  expect(order(view.container)).toEqual(['message', 'btw', 'travail en cours'])
  view.rerender(<Thread conversationId="c-ancre" events={[...events, ...tool('t2')]} />)
  expect(order(view.container)).toEqual(['message', 'btw', 'travail en cours'])
})

test('l’encart en attente laisse sa place à la réponse enregistrée, sans doublon', async () => {
  let answer: (response: Response) => void = () => {}
  let questionId = ''
  globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
    questionId = JSON.parse(String(init?.body)).questionId
    return new Promise<Response>((resolve) => { answer = resolve })
  }) as typeof fetch
  let asked = 0
  const props = { conversationId: 'c-doublon', onAsked: () => { asked += 1 } }
  const base = [user('bonjour'), { type: 'text-final', text: 'a' } as AppEvent, done]
  const view = render(<Thread {...props} events={base} />)
  await act(async () => { void askSideQuestion('c-doublon', 'quel port ?', false) })
  expect(screen.getByRole('status').textContent).toContain('Claude répond…')
  expect(asked).toBe(1)

  await act(async () => { answer(Response.json({ answer: 'le 4821' })) })
  expect(view.container.querySelectorAll('.side-question')).toHaveLength(1)
  expect(view.container.textContent).toContain('le 4821')

  const stored: AppEvent = { type: 'side-question', questionId, question: 'quel port ?', answer: 'le 4821', createdAt: '' }
  view.rerender(<Thread {...props} events={[...base, stored]} />)
  expect(view.container.querySelectorAll('.side-question')).toHaveLength(1)
  expect(order(view.container)).toEqual(['message', 'réponse', 'btw'])

  view.rerender(<Thread {...props} events={base} />)
  expect(view.container.querySelector('.side-question')).toBeNull()
})

test('un échec reste affiché jusqu’à ce qu’on le retire', async () => {
  globalThis.fetch = (async () => Response.json({ error: 'process Claude arrêté' }, { status: 502 })) as unknown as typeof fetch
  const view = render(<Thread conversationId="c-echec" events={[]} />)
  await act(async () => { await askSideQuestion('c-echec', 'quel port ?', false) })
  expect(screen.getByRole('alert').textContent).toContain('process Claude arrêté')
  fireEvent.click(screen.getByRole('button', { name: 'Retirer la question à part' }))
  expect(view.container.querySelector('.side-question')).toBeNull()
})

test('une question à part n’apparaît pas dans une autre conversation', async () => {
  globalThis.fetch = (() => new Promise<Response>(() => {})) as unknown as typeof fetch
  const view = render(<Thread conversationId="c-autre" events={[]} />)
  await act(async () => { void askSideQuestion('c-ailleurs', 'quel port ?', false) })
  expect(view.container.querySelector('.side-question')).toBeNull()
})
