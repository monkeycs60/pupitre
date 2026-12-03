import { afterEach, expect, mock, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { createElement, useState } from 'react'
import type { Project, QuotaSnapshot } from './types'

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

  expect(document.querySelector('.composer-placeholder')?.textContent).toContain('Écris ton message, ou')
  expect(document.querySelector('.composer-placeholder')?.textContent).toContain('@ pour un outil')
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
  respond: (body: { question: string; history: unknown[] }) => Response | Promise<Response>,
  run: () => Promise<void>,
) {
  const { dismissSideQuestions } = await import('./sideQuestions')
  const defaultFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => (
    String(input).includes('/api/conversations/conversation-1/side-question')
      ? respond(JSON.parse(String(init?.body)))
      : Response.json([])
  )) as typeof fetch
  try {
    await run()
  } finally {
    dismissSideQuestions('conversation-1')
    globalThis.fetch = defaultFetch
  }
}

function ClaudeHarness({ initial, isRunning = true }: { initial: string; isRunning?: boolean }) {
  const [message, setMessage] = useState(initial)
  return createElement(Composer, { ...composerProps(isRunning), provider: 'claude', message, onMessageChange: setMessage })
}

test('/btw pendant un tour affiche la réponse à part, enchaîne avec l’historique et se ferme avec Échap', async () => {
  const { fireEvent, waitFor } = await import('@testing-library/react')
  const bodies: unknown[] = []
  await withSideQuestions((body) => {
    bodies.push(body)
    return Response.json({ answer: `Réponse ${bodies.length}` })
  }, async () => {
    render(createElement(ClaudeHarness, { initial: '/btw quel port ?' }))
    fireEvent.click(screen.getByRole('button', { name: /Demander/ }))

    expect((await screen.findByText('Réponse 1')).textContent).toBe('Réponse 1')
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('')

    const followUp = screen.getByLabelText('Autre question à part')
    fireEvent.change(followUp, { target: { value: 'et l’autre ?' } })
    fireEvent.keyDown(followUp, { key: 'Enter' })
    await screen.findByText('Réponse 2')
    expect(bodies).toEqual([
      { question: 'quel port ?', history: [] },
      { question: 'et l’autre ?', history: [{ question: 'quel port ?', response: 'Réponse 1' }] },
    ])

    fireEvent.keyDown(screen.getByLabelText('Message'), { key: 'Escape' })
    await waitFor(() => expect(document.querySelector('.side-question')).toBeNull())
  })
})

test('une question à part fermée avant sa réponse ne rouvre pas le panneau', async () => {
  const { act, fireEvent } = await import('@testing-library/react')
  let answer: (response: Response) => void = () => {}
  await withSideQuestions(() => new Promise((resolve) => { answer = resolve }), async () => {
    render(createElement(ClaudeHarness, { initial: '/btw quel port ?' }))
    fireEvent.click(screen.getByRole('button', { name: /Demander/ }))
    await screen.findByText('Claude répond…')
    fireEvent.click(screen.getByRole('button', { name: 'Fermer la question à part' }))
    await act(async () => { answer(Response.json({ answer: 'trop tard' })) })
    expect(document.querySelector('.side-question')).toBeNull()
  })
})

test('/btw affiche l’échec dans le panneau', async () => {
  const { fireEvent } = await import('@testing-library/react')
  await withSideQuestions(() => Response.json({ error: 'process Claude arrêté' }, { status: 502 }), async () => {
    render(createElement(ClaudeHarness, { initial: '/btw quel port ?', isRunning: false }))
    fireEvent.click(screen.getByRole('button', { name: /Demander/ }))
    const panel = document.querySelector('.side-question')
    expect((await screen.findByText(/process Claude arrêté/)).closest('.side-question')).toBe(panel)
  })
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

test('/ propose btw dans une conversation Claude seulement et l’insère sans l’exécuter', async () => {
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
  fireEvent.change(area, { target: { value: '/btw', selectionStart: 4, selectionEnd: 4 } })
  expect((await screen.findByRole('option')).textContent).toContain('/btw')
  fireEvent.keyDown(area, { key: 'Enter' })
  expect(area.value).toBe('/btw ')
  expect(actions).toEqual([])
  view.unmount()

  render(createElement(Harness, { provider: 'codex' }))
  const codexArea = screen.getByLabelText('Message') as HTMLTextAreaElement
  fireEvent.change(codexArea, { target: { value: '/btw', selectionStart: 4, selectionEnd: 4 } })
  expect(screen.queryByRole('option')).toBeNull()
})
