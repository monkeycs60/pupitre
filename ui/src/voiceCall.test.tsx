import { afterEach, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { createElement } from 'react'

if (typeof document === 'undefined') GlobalRegistrator.register()

const { act, cleanup, fireEvent, render, screen, within } = await import('@testing-library/react')
const { changeVoiceOptions, closeVoiceSetup, hangUp, isCalledAgent, isCalling, openVoiceSetup, toggleMute } = await import('./voiceCall')
const { VoiceCallBar } = await import('./VoiceCallBar')
const { VoiceCallPill } = await import('./VoiceCallPill')
const { VoiceSetup } = await import('./VoiceSetup')
const { VoiceAgentCards } = await import('./VoiceAgentCards')
const { createVoiceAgentFeed } = await import('./voiceAgentFeed')
type VoiceEngineEvent = import('./voiceEngines').VoiceEngineEvent
type VoiceAgent = import('./api').VoiceAgent

afterEach(async () => {
  await act(async () => {
    await hangUp()
    await closeVoiceSetup()
  })
  cleanup()
  localStorage.clear()
})

function fakeDeps(startError: Error | null = null) {
  const said: string[] = []
  const muted: boolean[] = []
  let emit: (event: VoiceEngineEvent) => void = () => undefined
  return {
    said,
    muted,
    emit: (event: VoiceEngineEvent) => act(() => emit(event)),
    deps: {
      createEngine: (onEvent: (event: VoiceEngineEvent) => void) => {
        emit = onEvent
        return {
          async start() {
            if (startError) throw startError
            onEvent({ type: 'ready' })
            onEvent({ type: 'conversation', projectId: 'maison', conversationId: 'conv-1' })
            onEvent({ type: 'phase', phase: 'listening' })
          },
          async stop() { onEvent({ type: 'closed' }) },
          flush() {},
          interrupt() {},
          mute(on: boolean) { muted.push(on) },
          say(text: string) { said.push(text) },
          configure() {},
        }
      },
    },
  }
}

async function call(fake: ReturnType<typeof fakeDeps>, opened: string[] = []) {
  render(createElement(VoiceSetup, { deps: fake.deps, onOpenConversation: (project: string, id: string) => { opened.push(`${project}/${id}`) } }))
  act(() => openVoiceSetup())
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Démarrer' })) })
}

test('le micro demande confirmation en une ligne, sans choix de sujet', () => {
  render(createElement(VoiceSetup, { onOpenConversation: () => undefined }))
  expect(screen.queryByRole('dialog')).toBeNull()

  act(() => openVoiceSetup())

  expect(screen.getByText('Démarrer un appel vocal ?')).toBeTruthy()
  expect(screen.queryByRole('combobox')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Voix' }))
  expect(screen.getAllByRole('combobox')).toHaveLength(2)
})

test('le mot d’arrêt est facultatif : décoché par défaut, son mot se règle une fois coché', () => {
  render(createElement(VoiceSetup, { onOpenConversation: () => undefined }))
  act(() => openVoiceSetup())
  fireEvent.click(screen.getByRole('button', { name: 'Voix' }))
  const toggle = screen.getByLabelText('Activer « stop » pour interrompre l’agent') as HTMLInputElement
  expect(toggle.checked).toBe(false)
  expect(screen.queryByLabelText('Mot d’arrêt')).toBeNull()

  fireEvent.click(toggle)
  fireEvent.change(screen.getByLabelText('Mot d’arrêt'), { target: { value: 'arrête' } })

  expect((screen.getByLabelText('Activer « arrête » pour interrompre l’agent') as HTMLInputElement).checked).toBe(true)
  expect(JSON.parse(localStorage.getItem('pupitre.voice.differe') ?? '{}')).toMatchObject({ stopWordEnabled: true, stopWord: 'arrête' })
})

test('ouvrir le panneau prépare l’appel avant la confirmation, et une préparation en échec ne gêne pas', async () => {
  const requests: string[] = []
  const defaultFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push(`${init?.method} ${String(input)}`)
    throw new Error('sidecar injoignable')
  }) as typeof fetch
  try {
    const fake = fakeDeps()
    render(createElement(VoiceSetup, { deps: fake.deps, onOpenConversation: () => undefined }))
    act(() => openVoiceSetup())
    expect(requests).toContain('POST /api/voice/prepare')

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Démarrer' })) })
    expect(requests.filter((request) => request.endsWith('/api/voice/prepare'))).toHaveLength(1)
    expect(screen.queryByRole('alert')).toBeNull()
  } finally {
    globalThis.fetch = defaultFetch
  }
})

test('démarrer ouvre la conversation et ferme la confirmation', async () => {
  const opened: string[] = []
  await call(fakeDeps(), opened)

  expect(opened).toEqual(['maison/conv-1'])
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('un micro refusé garde la confirmation ouverte avec la raison', async () => {
  await call(fakeDeps(new Error('Permission refusée')))

  expect(screen.getByRole('alert').textContent).toBe('Permission refusée')
  expect((screen.getByRole('button', { name: 'Démarrer' }) as HTMLButtonElement).disabled).toBe(false)
})

test('la barre suit l’appel : écoute, voix entendue, micro muet, réflexion', async () => {
  const fake = fakeDeps()
  await call(fake)
  render(createElement(VoiceCallBar))

  expect(screen.getByRole('status').textContent).toBe('Parlez, je vous écoute')
  expect(screen.queryByRole('button', { name: 'Envoyer' })).toBeNull()
  fake.emit({ type: 'microphone', silent: false, hearing: true, level: 3 })
  expect(screen.getByRole('status').textContent).toBe('Je vous entends')
  fake.emit({ type: 'microphone', silent: true, hearing: false, level: 0 })
  expect(screen.getByRole('alert').textContent).toContain('aucun son')
  fake.emit({ type: 'microphone', silent: false, hearing: false, level: 0 })
  fake.emit({ type: 'user-text', text: ' Alien, huit sur dix' })
  expect(screen.getByText('Alien, huit sur dix')).toBeTruthy()
  fake.emit({ type: 'sent' })
  fake.emit({ type: 'phase', phase: 'thinking' })
  expect(screen.getByRole('status').textContent).toBe('Noémie réfléchit…')
  fake.emit({ type: 'microphone', silent: false, hearing: true, level: 2 })
  expect(screen.getByRole('status').textContent).toBe('Je vous entends')
  fake.emit({ type: 'microphone', silent: false, hearing: false, level: 0 })
  fake.emit({ type: 'phase', phase: 'speaking' })
  expect(screen.getByRole('button', { name: 'Couper la voix' })).toBeTruthy()
  expect(screen.queryByText('Dites « stop » pour couper la voix.')).toBeNull()
  act(() => changeVoiceOptions({ stopWordEnabled: true }))
  expect(screen.getByText('Dites « stop » pour couper la voix.')).toBeTruthy()
})

test('on peut écrire pendant l’appel', async () => {
  const fake = fakeDeps()
  await call(fake)
  render(createElement(VoiceCallBar))

  fireEvent.click(screen.getByRole('button', { name: 'Écrire' }))
  fireEvent.change(screen.getByLabelText('Écrire pendant l’appel'), { target: { value: 'Lance un agent' } })
  fireEvent.click(screen.getByRole('button', { name: 'Envoyer' }))

  expect(fake.said).toEqual(['Lance un agent'])
  expect(screen.queryByLabelText('Écrire pendant l’appel')).toBeNull()
})

test('Muet coupe le micro sans raccrocher, le dit dans la barre, et un second clic le rend', async () => {
  const fake = fakeDeps()
  await call(fake)
  render(createElement(VoiceCallBar))
  const mute = screen.getByRole('button', { name: 'Muet' })
  expect(mute.getAttribute('aria-pressed')).toBe('false')

  fireEvent.click(mute)

  expect(fake.muted).toEqual([true])
  expect(mute.getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByRole('status').textContent).toBe('Micro coupé')
  expect(screen.getByText('Noémie ne vous entend plus. Redites « mute » ou recliquez sur Muet pour lui parler.')).toBeTruthy()
  expect(document.querySelector('.voice-call')?.classList.contains('is-muted')).toBe(true)
  fake.emit({ type: 'phase', phase: 'speaking' })
  expect(screen.getByRole('status').textContent).toBe('Noémie parle')
  expect(screen.getByText('Noémie ne vous entend plus. Redites « mute » ou recliquez sur Muet pour lui parler.')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Raccrocher' })).toBeTruthy()

  fireEvent.click(mute)
  fake.emit({ type: 'phase', phase: 'listening' })

  expect(fake.muted).toEqual([true, false])
  expect(mute.getAttribute('aria-pressed')).toBe('false')
  expect(screen.getByRole('status').textContent).toBe('Parlez, je vous écoute')
})

test('Raccrocher dans la barre demande la même confirmation', async () => {
  await call(fakeDeps())
  render(createElement(VoiceCallBar))

  fireEvent.click(screen.getByRole('button', { name: 'Raccrocher' }))
  expect(screen.getByRole('dialog', { name: 'Raccrocher l’appel ?' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Annuler' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(isCalling('conv-1')).toBe(true)

  fireEvent.click(screen.getByRole('button', { name: 'Raccrocher' }))
  await act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Raccrocher' })) })

  expect(screen.queryByRole('dialog')).toBeNull()
  expect(isCalling('conv-1')).toBe(false)
})

test('la pastille n’apparaît qu’ailleurs, et toute la pastille ramène à l’appel', async () => {
  const opened: string[] = []
  await call(fakeDeps(), opened)
  const { rerender } = render(createElement(VoiceCallPill, { shownConversationId: 'conv-1' }))
  expect(screen.queryByText('Appel en cours')).toBeNull()

  rerender(createElement(VoiceCallPill, { shownConversationId: 'autre' }))
  expect(screen.queryByRole('button', { name: 'Revenir' })).toBeNull()
  fireEvent.click(screen.getByText('Appel en cours'))
  fireEvent.click(screen.getByRole('region', { name: 'Appel vocal en cours' }))

  expect(opened).toEqual(['maison/conv-1', 'maison/conv-1', 'maison/conv-1'])
})

test('raccrocher depuis la pastille demande confirmation, sans ramener à l’appel', async () => {
  const opened: string[] = []
  await call(fakeDeps(), opened)
  render(createElement(VoiceCallPill, { shownConversationId: 'autre' }))

  fireEvent.click(screen.getByRole('button', { name: 'Raccrocher' }))
  expect(screen.getByRole('dialog', { name: 'Raccrocher l’appel ?' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Annuler' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByText('Appel en cours')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Raccrocher' }))
  await act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Raccrocher' })) })

  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.queryByText('Appel en cours')).toBeNull()
  expect(opened).toEqual(['maison/conv-1'])
})

test('la pastille signale un micro coupé', async () => {
  const fake = fakeDeps()
  await call(fake)
  render(createElement(VoiceCallPill, { shownConversationId: 'autre' }))

  act(() => toggleMute())

  expect(screen.getByText('Appel en cours, micro coupé')).toBeTruthy()
})

test('le micro cliqué pendant un appel ramène à l’appel', async () => {
  const opened: string[] = []
  await call(fakeDeps(), opened)

  act(() => openVoiceSetup())

  expect(opened).toEqual(['maison/conv-1', 'maison/conv-1'])
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('les agents lancés par la voix ne notifient pas pendant l’appel, puis de nouveau après', async () => {
  const fake = fakeDeps()
  await call(fake)
  fake.emit({ type: 'agents', conversationIds: ['a1'] })
  expect(isCalledAgent('a1')).toBe(true)
  expect(isCalledAgent('a2')).toBe(false)

  await act(async () => { await hangUp() })

  expect(isCalledAgent('a1')).toBe(false)
})

const agent: VoiceAgent = { conversationId: 'a1', origin: 'created', projectId: 'affilae', projectName: 'affilae-mono', title: 'Export CSV', state: 'running', tool: 'Bash', answer: null, request: null, news: null }

test('chaque agent lancé a sa carte, qui ouvre sa vraie conversation', async () => {
  const opened: string[] = []
  render(createElement(VoiceAgentCards, {
    callId: 'conv-1',
    onOpen: (project: string, id: string) => { opened.push(`${project}/${id}`) },
    load: async () => [{ ...agent, request: 'Corrige le `CSV`.' }, { ...agent, origin: 'resumed', conversationId: 'a2', title: 'Titre', state: 'question', answer: 'Quel `format` ?\n\n*TODO*\n1. Choisir' }],
  }))
  await act(async () => { await Promise.resolve() })

  expect(screen.getByText('Créée par Noémie')).toBeTruthy()
  expect(screen.getByText('Reprise par Noémie')).toBeTruthy()
  expect(screen.getAllByRole('listitem')).toHaveLength(2)
  expect(screen.getAllByRole('link', { name: 'Ouvrir' })[1]!.getAttribute('href')).toBe('?project=affilae&conversation=a2')
  expect(screen.getByText('Export CSV')).toBeTruthy()
  expect(screen.getByText('L’agent lance une commande…')).toBeTruthy()
  expect(screen.getByText('Attend une réponse')).toBeTruthy()
  expect(screen.getByText('Quel format ?')).toBeTruthy()
  expect(screen.getByText('Demande : Corrige le CSV.')).toBeTruthy()
  fireEvent.click(screen.getAllByRole('link', { name: 'Ouvrir' })[1]!)
  expect(opened).toEqual(['affilae/a2'])
})

test('sans agent, aucune carte, et le suivi s’arrête quand la conversation se ferme', async () => {
  let loads = 0
  const feed = createVoiceAgentFeed('conv-1', () => false, async () => {
    loads += 1
    return []
  })
  const stop = feed.subscribe(() => undefined)
  await Promise.resolve()
  stop()
  expect(loads).toBe(1)
  expect(feed.snapshot()).toEqual([])
})
