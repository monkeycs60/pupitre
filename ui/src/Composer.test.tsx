import { afterEach, expect, mock, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { createElement, useState } from 'react'
import type { Conversation, Project, QuotaSnapshot } from './types'

if (typeof document === 'undefined') GlobalRegistrator.register()

let dropHandler: ((event: { payload: { type: string; paths: string[] } }) => void) | null = null

mock.module('@tauri-apps/api/core', () => ({ invoke: mock(() => Promise.resolve(null)) }))
mock.module('@tauri-apps/api/webview', () => ({
  getCurrentWebview: mock(() => ({
    onDragDropEvent: mock((handler: typeof dropHandler) => {
      dropHandler = handler
      return Promise.resolve(() => undefined)
    }),
  })),
}))

const { cleanup, render, screen } = await import('@testing-library/react')
const { Composer } = await import('./Composer')
const { buildCreateConversationInput } = await import('./conversationDraft')

afterEach(() => {
  cleanup()
  localStorage.clear()
})

const project: Project = {
  id: 'project-1',
  name: 'Projet de test',
  path: '/tmp/project-1',
  permission_mode: 'acceptEdits',
  filesystem_scope: 'project-and-ai-roots',
  pinned: false,
  default_preset_id: null,
  auto_rescan: false,
  created_at: '2026-08-17T00:00:00.000Z',
}

const quotas: QuotaSnapshot = { claude: null, codex: null, grok: null }

function composerProps(isRunning: boolean, message = '') {
  return {
    conversationId: 'conversation-1',
    project,
    quotas,
    isRunning,
    onConversationCreated: () => undefined,
    message,
    onMessageChange: () => undefined,
    focusRequest: 0,
    providerLabel: 'codex · GPT-5.6 Luna · xhigh · rapide',
    provider: 'codex',
  } as const
}

function renderComposer(isRunning: boolean) {
  render(createElement(Composer, composerProps(isRunning)))
}

test('ne superpose pas le faux placeholder avec celui du tour orientable', () => {
  renderComposer(true)

  const placeholders = document.querySelectorAll('.composer-placeholder')
  expect(placeholders).toHaveLength(1)
  expect(placeholders[0].textContent).toContain('Oriente-le sans l’arrêter')
  expect(screen.getByRole('textbox').getAttribute('placeholder')).toBe('')
})

test('affiche le faux placeholder quand aucun tour ne court', () => {
  renderComposer(false)

  expect(document.querySelector('.composer-placeholder')?.textContent).toBe('Réponds, ou lance la suite…')
  expect(document.querySelector('.composer-hints')?.textContent).toBe('/ action$ skill@ outil')
  expect(screen.getByRole('textbox').getAttribute('placeholder')).toBe('')
})

test('agrandit le champ avec son contenu puis le rend scrollable à sa hauteur maximale', () => {
  const view = render(createElement(Composer, composerProps(false)))
  const textarea = screen.getByRole('textbox') as HTMLTextAreaElement
  Object.defineProperty(textarea, 'scrollHeight', { configurable: true, value: 148 })

  view.rerender(createElement(Composer, composerProps(false, 'Un message sur plusieurs lignes')))

  expect(textarea.style.height).toBe('148px')
  expect(textarea.style.overflowY).toBe('hidden')

  Object.defineProperty(textarea, 'scrollHeight', { configurable: true, value: 260 })
  view.rerender(createElement(Composer, composerProps(false, 'Un message encore plus long')))

  expect(textarea.style.height).toBe('200px')
  expect(textarea.style.overflowY).toBe('auto')
})

test('conserve la mission de problématiques dans le contrat de création', () => {
  const input = buildCreateConversationInput({
    projectId: project.id,
    provider: 'codex',
    model: 'gpt-5.6',
    effort: 'high',
    speed: 'standard',
    problemIds: ['problem-1', 'problem-2'],
    missionTitle: 'Prouver Match AI',
    message: 'Corriger le bug\n\n[PB-ABC123]',
    images: [],
  })

  expect(input).toMatchObject({ problemIds: ['problem-1', 'problem-2'], missionTitle: 'Prouver Match AI' })
})

test('ouvre l’aperçu d’une image jointe au clic sur sa vignette', () => {
  const opened: Array<{ src: string; alt: string }> = []
  render(createElement(Composer, {
    ...composerProps(false),
    initialAttachments: [{ name: 'capture.png', originalName: 'ma capture.png', mimeType: 'image/png', size: 42 }],
    onImageOpen: (src: string, alt: string) => opened.push({ src, alt }),
  }))

  screen.getByRole('button', { name: 'Agrandir ma capture.png' }).click()
  expect(opened).toHaveLength(1)
  expect(opened[0]?.alt).toBe('ma capture.png')
  expect(opened[0]?.src).toContain('/media/capture.png')
})

test('@ propose les conversations de tous les projets et insère la mention par titre', async () => {
  const { fireEvent, waitFor } = await import('@testing-library/react')
  const defaultFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/api/conversation-references')) {
      return Response.json([
        { id: 'conversation-1', project_id: 'project-1', project_name: 'pupitre', title: 'Fil courant', updated_at: '2026-10-14' },
        { id: 'conv-affilae', project_id: 'project-2', project_name: 'affilae-mono', title: 'Refonte du checkout', updated_at: '2026-10-13' },
      ])
    }
    return Response.json([])
  }) as typeof fetch
  try {
    function Harness() {
      const [message, setMessage] = useState('')
      return createElement(Composer, { ...composerProps(false), message, onMessageChange: setMessage })
    }
    render(createElement(Harness))
    const area = screen.getByRole('textbox') as HTMLTextAreaElement
    fireEvent.change(area, { target: { value: '@checkout', selectionStart: 9 } })

    const option = await screen.findByRole('option', { name: /Refonte du checkout/ })
    expect(option.textContent).toContain('affilae-mono')
    expect(screen.queryByRole('option', { name: /Fil courant/ })).toBeNull()

    fireEvent.mouseDown(option)
    await waitFor(() => expect(area.value).toBe('@[Refonte du checkout] '))
  } finally {
    globalThis.fetch = defaultFetch
  }
})

test('transmet la conversation source d’un handoff au contrat de création', () => {
  const input = buildCreateConversationInput({
    projectId: 'project-1', provider: 'claude', model: 'opus', effort: 'high', speed: 'standard',
    continuedFrom: 'source-1', message: 'suite', images: [],
  })
  expect(input.continuedFrom).toBe('source-1')
  expect(input.branch).toBeNull()
})

test('@continue pendant un tour se met en file et l’annonce jusqu’à la fin du tour', async () => {
  const { fireEvent, waitFor } = await import('@testing-library/react')
  const defaultFetch = globalThis.fetch
  const continueBodies: unknown[] = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes('/api/conversations/conversation-1/continue')) {
      continueBodies.push(JSON.parse(String(init?.body)))
      return Response.json({ delivery: 'queued' }, { status: 202 })
    }
    return Response.json([])
  }) as typeof fetch
  try {
    function Harness({ isRunning }: { isRunning: boolean }) {
      const [message, setMessage] = useState('@continue fais le bilan')
      return createElement(Composer, { ...composerProps(isRunning), message, onMessageChange: setMessage })
    }
    const view = render(createElement(Harness, { isRunning: true }))
    const send = screen.getByRole('button', { name: /Mettre en file/ })
    fireEvent.click(send)

    const notice = await screen.findByRole('status')
    expect(notice.textContent).toContain('@continue en file')
    expect(continueBodies).toEqual([{ instruction: 'fais le bilan', images: [], attachments: [] }])
    await waitFor(() => expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(''))
    expect(screen.getByRole('button', { name: /Orienter/ })).toBeDefined()

    view.rerender(createElement(Harness, { isRunning: false }))
    expect(screen.queryByText(/@continue en file/)).toBeNull()
  } finally {
    globalThis.fetch = defaultFetch
  }
})

async function dropInto(initial: string, droppedFilePaths: boolean, paths: string[]) {
  const { act, waitFor } = await import('@testing-library/react')
  const defaultFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes('/api/settings')) return Response.json({ droppedFilePaths })
    if (String(input).includes('/api/media/import')) {
      const { path } = JSON.parse(String(init?.body)) as { path: string }
      return Response.json({ name: 'copie.pdf', originalName: path.split('/').pop(), mimeType: 'application/pdf', size: 1 })
    }
    return Response.json([])
  }) as typeof fetch
  ;(window as unknown as Record<string, unknown>).__TAURI__ = {}
  try {
    function Harness() {
      const [message, setMessage] = useState(initial)
      return createElement(Composer, { ...composerProps(false), message, onMessageChange: setMessage })
    }
    render(createElement(Harness))
    await act(async () => { dropHandler?.({ payload: { type: 'drop', paths } }) })
    await waitFor(() => expect(document.querySelectorAll('.composer-file')).toHaveLength(paths.length))
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
    return (screen.getByRole('textbox') as HTMLTextAreaElement).value
  } finally {
    delete (window as unknown as Record<string, unknown>).__TAURI__
    globalThis.fetch = defaultFetch
  }
}

test('un fichier déposé ajoute son chemin au message quand le réglage est coché', async () => {
  expect(await dropInto('Regarde', true, ['/home/c/devis.pdf', '/home/c/mes docs/note.pdf']))
    .toBe('Regarde /home/c/devis.pdf "/home/c/mes docs/note.pdf" ')
})

test('un fichier déposé laisse le message intact quand le réglage est décoché', async () => {
  expect(await dropInto('Regarde', false, ['/home/c/devis.pdf'])).toBe('Regarde')
})

async function withSideQuestions(
  respond: (body: unknown) => Response | Promise<Response>,
  run: () => Promise<void>,
) {
  const defaultFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => (
    String(input).includes('/api/conversations/conversation-1/side-question')
      ? respond(JSON.parse(String(init?.body)))
      : Response.json([])
  )) as typeof fetch
  try {
    await run()
  } finally {
    globalThis.fetch = defaultFetch
  }
}

function ClaudeHarness({ initial, isRunning = true }: { initial: string; isRunning?: boolean }) {
  const [message, setMessage] = useState(initial)
  return createElement(Composer, { ...composerProps(isRunning), provider: 'claude', message, onMessageChange: setMessage })
}

test('/btw part pendant un tour sans envoyer de message, et vide le champ', async () => {
  const { fireEvent, waitFor } = await import('@testing-library/react')
  const bodies: Array<{ questionId: string; question: string; duringTurn: boolean }> = []
  await withSideQuestions((body) => {
    bodies.push(body as { questionId: string; question: string; duringTurn: boolean })
    return Response.json({ answer: 'Réponse' })
  }, async () => {
    render(createElement(ClaudeHarness, { initial: '/btw quel port ?' }))
    fireEvent.click(screen.getByRole('button', { name: /Demander/ }))
    await waitFor(() => expect(bodies).toHaveLength(1))
    expect(bodies[0]).toEqual({ questionId: expect.any(String), question: 'quel port ?', duringTurn: true })
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('')
  })
})

test('/fork envoie la consigne seule à la copie et vide le champ', async () => {
  const { fireEvent, waitFor } = await import('@testing-library/react')
  const calls: Array<{ url: string; body: unknown }> = []
  const defaultFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST' && String(input).includes('/api/conversations/')) {
      calls.push({ url: String(input), body: JSON.parse(String(init.body)) })
      return Response.json({ conversation: { id: 'copie' } }, { status: 201 })
    }
    return Response.json([])
  }) as typeof fetch
  try {
    render(createElement(ClaudeHarness, { initial: '/fork ajoute les tests' }))
    fireEvent.click(screen.getByRole('button', { name: /Copier/ }))
    await waitFor(() => expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe(''))
    expect(calls.map((call) => call.url.replace(/^.*\/api/, '/api'))).toEqual(['/api/conversations/conversation-1/fork'])
    expect(calls[0]!.body).toEqual({ message: 'ajoute les tests', images: [], attachments: [] })
  } finally {
    globalThis.fetch = defaultFetch
  }
})

test('/fork garde la consigne et montre l’erreur quand la copie est impossible', async () => {
  const { fireEvent } = await import('@testing-library/react')
  const defaultFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) => String(input).includes('/fork')
    ? Response.json({ error: 'copie du dossier impossible : disque plein' }, { status: 409 })
    : Response.json([])) as typeof fetch
  try {
    render(createElement(ClaudeHarness, { initial: '/fork ajoute les tests', isRunning: false }))
    fireEvent.click(screen.getByRole('button', { name: /Copier/ }))
    expect((await screen.findByRole('alert')).textContent).toContain('disque plein')
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('/fork ajoute les tests')
  } finally {
    globalThis.fetch = defaultFetch
  }
})

test('/fork sans consigne demande d’en écrire une', async () => {
  const { fireEvent } = await import('@testing-library/react')
  render(createElement(ClaudeHarness, { initial: '/fork', isRunning: false }))
  fireEvent.click(screen.getByRole('button', { name: /Copier/ }))
  expect((await screen.findByRole('alert')).textContent).toContain('Ajoute ta consigne après /fork')
})

test('/btw refuse une conversation qui n’est pas Claude, sans envoyer le message', async () => {
  const { fireEvent } = await import('@testing-library/react')
  let sent = 0
  const defaultFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    if (String(input).includes('/messages') || String(input).includes('/side-question')) sent += 1
    return Response.json([])
  }) as typeof fetch
  try {
    render(createElement(Composer, composerProps(false, '/btw quel port ?')))
    fireEvent.click(screen.getByRole('button', { name: /Demander/ }))
    expect((await screen.findByRole('alert')).textContent).toContain('/btw demande une conversation Claude')
    expect(sent).toBe(0)
  } finally {
    globalThis.fetch = defaultFetch
  }
})

test('/ propose btw et fork dans une conversation Claude seulement et l’insère sans l’exécuter', async () => {
  const { fireEvent } = await import('@testing-library/react')
  const actions: string[] = []
  function Harness({ provider }: { provider: 'claude' | 'codex' }) {
    const [message, setMessage] = useState('')
    return createElement(Composer, {
      ...composerProps(false), provider, message, onMessageChange: setMessage,
      onAction: (action) => { actions.push(action) },
    })
  }
  const view = render(createElement(Harness, { provider: 'claude' }))
  const area = screen.getByLabelText('Message') as HTMLTextAreaElement
  for (const command of ['/btw', '/fork']) {
    fireEvent.change(area, { target: { value: command, selectionStart: command.length, selectionEnd: command.length } })
    const option = await screen.findByRole('option')
    expect(option.querySelector('.token')?.textContent).toBe(command.slice(1))
    fireEvent.keyDown(area, { key: 'Enter' })
    expect(area.value).toBe(`${command} `)
  }
  expect(actions).toEqual([])
  view.unmount()

  render(createElement(Harness, { provider: 'codex' }))
  const codexArea = screen.getByLabelText('Message') as HTMLTextAreaElement
  for (const command of ['/btw', '/fork']) {
    fireEvent.change(codexArea, { target: { value: command, selectionStart: command.length, selectionEnd: command.length } })
    expect(screen.queryByRole('option')).toBeNull()
  }
})

test('le bouton d’envoi écrit la directive en tête du message et la nomme', () => {
  render(createElement(Composer, { ...composerProps(false, '/btw quel port ?'), provider: 'claude' }))
  expect(screen.getByRole('button', { name: 'Demander à part avec /btw' }).textContent).toBe('/btw')
  expect(document.querySelector('.composer-hints')).toBeNull()
  cleanup()

  render(createElement(Composer, { ...composerProps(false, 'Relis le diff'), provider: 'claude' }))
  expect(screen.getByRole('button', { name: 'Envoyer' }).textContent).toBe('')
})

test('Tab choisit l’option active de la palette', async () => {
  const { fireEvent } = await import('@testing-library/react')
  function Harness() {
    const [message, setMessage] = useState('')
    return createElement(Composer, { ...composerProps(false), provider: 'claude', message, onMessageChange: setMessage })
  }
  render(createElement(Harness))
  const area = screen.getByLabelText('Message') as HTMLTextAreaElement
  fireEvent.change(area, { target: { value: '/bt', selectionStart: 3, selectionEnd: 3 } })
  await screen.findByRole('option')
  fireEvent.keyDown(area, { key: 'Tab' })
  expect(area.value).toBe('/btw ')
})

test('« Passer la main » et la puce du modèle lancent leurs actions', async () => {
  const { fireEvent } = await import('@testing-library/react')
  const actions: string[] = []
  render(createElement(Composer, { ...composerProps(false), onAction: (action) => { actions.push(action) } }))
  fireEvent.click(screen.getByRole('button', { name: 'Passer la main' }))
  fireEvent.click(screen.getByTitle('Changer de provider, de modèle ou d’effort'))
  expect(actions).toEqual(['handoff', 'switch-model'])
})

test('le bandeau de contexte se pose en haut de la carte, la jauge dans la barre d’outils', async () => {
  const { ContextGauge } = await import('./ContextGauge')
  const contextGauge = createElement(ContextGauge, {
    conversation: { id: 'conversation-1', title: 'Long fil', provider: 'claude', model: 'opus-5.5' } as Conversation,
    events: [{ type: 'usage', inputTokens: 1, outputTokens: 1, contextTokens: 330_000, contextWindowTokens: 1_000_000 }],
    onContinueElsewhere: () => {},
  })
  render(createElement(Composer, { ...composerProps(false), provider: 'claude', contextGauge }))
  const band = await screen.findByRole('status')
  expect(band.parentElement?.className).toBe('composer-band-slot')
  expect(band.textContent).toContain('Contexte à 33 %')
  expect(document.querySelectorAll('.context-band')).toHaveLength(1)
  expect(document.querySelector('.composer-send-group .context-gauge-chip')?.textContent).toBe('33 % · 1M')
})

test('les flèches haut et bas rappellent les messages envoyés et leurs captures, puis rendent le brouillon', async () => {
  const { fireEvent, waitFor } = await import('@testing-library/react')
  const capture = { name: 'c.png', originalName: 'capture.png', mimeType: 'image/png', size: 9 }
  function Harness() {
    const [message, setMessage] = useState('')
    return createElement(Composer, {
      ...composerProps(false),
      message,
      onMessageChange: setMessage,
      history: [{ text: 'premier message', attachments: [capture] }, { text: 'message annulé', attachments: [] }],
    })
  }
  render(createElement(Harness))
  const area = screen.getByRole('textbox') as HTMLTextAreaElement

  fireEvent.keyDown(area, { key: 'ArrowUp' })
  await waitFor(() => expect(area.value).toBe('message annulé'))
  expect(screen.queryByRole('button', { name: 'Agrandir capture.png' })).toBeNull()
  area.setSelectionRange(0, 0)
  fireEvent.keyDown(area, { key: 'ArrowUp' })
  await waitFor(() => expect(area.value).toBe('premier message'))
  expect(screen.getByRole('button', { name: 'Agrandir capture.png' })).toBeTruthy()
  area.setSelectionRange(area.value.length, area.value.length)
  fireEvent.keyDown(area, { key: 'ArrowDown' })
  await waitFor(() => expect(area.value).toBe('message annulé'))
  expect(screen.queryByRole('button', { name: 'Agrandir capture.png' })).toBeNull()
  area.setSelectionRange(area.value.length, area.value.length)
  fireEvent.keyDown(area, { key: 'ArrowDown' })
  await waitFor(() => expect(area.value).toBe(''))
})

test('dans une nouvelle conversation, la flèche haut rappelle les messages envoyés dans le projet', async () => {
  const { fireEvent, waitFor } = await import('@testing-library/react')
  const defaultFetch = globalThis.fetch
  const urls: string[] = []
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    urls.push(url)
    if (url.includes('/sent-messages')) {
      return Response.json([
        { type: 'user-message', text: 'message d’une autre conversation', images: [] },
        { type: 'user-message', text: 'dernier message du projet', images: [] },
      ])
    }
    return Response.json([])
  }) as typeof fetch
  try {
    function Harness() {
      const [message, setMessage] = useState('')
      return createElement(Composer, { ...composerProps(false), conversationId: null, message, onMessageChange: setMessage })
    }
    render(createElement(Harness))
    const area = screen.getByRole('textbox') as HTMLTextAreaElement

    fireEvent.keyDown(area, { key: 'ArrowUp' })
    await waitFor(() => expect(area.value).toBe('dernier message du projet'))
    expect(urls.some((url) => url.includes('/api/projects/project-1/sent-messages'))).toBe(true)
    area.setSelectionRange(0, 0)
    fireEvent.keyDown(area, { key: 'ArrowUp' })
    await waitFor(() => expect(area.value).toBe('message d’une autre conversation'))
    area.setSelectionRange(area.value.length, area.value.length)
    fireEvent.keyDown(area, { key: 'ArrowDown' })
    fireEvent.keyDown(area, { key: 'ArrowDown' })
    await waitFor(() => expect(area.value).toBe(''))
    expect(urls.filter((url) => url.includes('/sent-messages'))).toHaveLength(1)
  } finally {
    globalThis.fetch = defaultFetch
  }
})
