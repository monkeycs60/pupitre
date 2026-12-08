import { afterEach, beforeEach, expect, mock, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { createElement } from 'react'
import type { Conversation, ConversationNudge, FleetItem, Project, Workflow } from './types'
import { formatActiveDuration } from './formatActiveDuration'

if (typeof document === 'undefined') GlobalRegistrator.register()

const { cleanup, fireEvent, render, screen, waitFor } = await import('@testing-library/react')
const { Sidebar, compactGroupItems, compactPlainItems, compactWaitingItems, conversationSections, dayCardDate, groupConversationsByDay, groupConversationsByStatus, revealedGroupItems, workBranchLabel } = await import('./Sidebar')
const { WorkflowsView } = await import('./WorkflowsView')

const project: Project = {
  id: 'pupitre',
  name: 'Pupitre',
  path: '/workspace/pupitre',
  permission_mode: 'acceptEdits',
  filesystem_scope: 'project-and-ai-roots',
  pinned: false,
  created_at: '2026-08-08T08:00:00.000Z',
  default_preset_id: null,
  auto_counter_red: false,
  auto_rescan: false,
}

const reviewWorkflow: Workflow = {
  id: 'review',
  project_id: project.id,
  name: 'Revue de PR',
  skill_id: 'skill-review',
  skill_name: 'Diff review',
  skill_invocation: 'diff-review',
  prompt: 'Relis le diff de la branche courante.',
  preset_id: 'builtin-quality',
  provider: 'codex',
  model: 'gpt-5.6-sol',
  effort: 'high',
  speed: 'standard',
  created_at: '2026-08-08T08:00:00.000Z',
  updated_at: '2026-08-08T08:00:00.000Z',
}

const releaseWorkflow: Workflow = {
  ...reviewWorkflow,
  id: 'release',
  name: 'Préparer la release',
  skill_id: 'skill-release',
  skill_name: 'Release prep',
  skill_invocation: 'release-prep',
  prompt: 'Prépare les notes de version.',
}

const startedConversation: Conversation = {
  id: 'conversation-from-workflow',
  project_id: project.id,
  title: 'Revue de PR',
  summary: '',
  provider: 'codex',
  model: 'gpt-5.6-sol',
  effort: 'high',
  speed: 'standard',
  permission_mode: 'acceptEdits',
  continued_from: null,
  routine_id: null,
  worktree_path: null,
  created_on_branch: null,
  ticket_id: null,
  cli_session_id: null,
  pinned: false,
  title_locked: false,
  digest_turn: 0,
  answered_turn: 0,
  archived: false,
  deleted_at: null,
  created_at: '2026-08-08T09:00:00.000Z',
  updated_at: '2026-08-08T09:00:00.000Z',
}

const defaultFetch = globalThis.fetch
const DefaultSocket = globalThis.WebSocket

// Les sections du projet ouvrent le canal des tickets : sans sidecar, la
// connexion refusée remonte en erreur non gérée et casse le test en cours.
class SilentSocket {
  addEventListener() {}
  close() {}
}

beforeEach(() => {
  globalThis.WebSocket = SilentSocket as unknown as typeof WebSocket
})

afterEach(() => {
  cleanup()
  globalThis.fetch = defaultFetch
  globalThis.WebSocket = DefaultSocket
  localStorage.clear()
})

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function installApi(
  workflows: Workflow[],
  runRequest: (workflowId: string) => Promise<Response>,
  conversations: Conversation[] = [],
) {
  let runRequestCount = 0
  let readRequestCount = 0
  const fetchMock = mock((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = String(input)
    const method = init?.method ?? 'GET'
    if (path === `/api/projects/${project.id}/conversations?scope=active`) {
      return Promise.resolve(jsonResponse(conversations))
    }
    if (path === `/api/projects/${project.id}/workflows`) {
      return Promise.resolve(jsonResponse(workflows))
    }
    const readMatch = path.match(/^\/api\/conversations\/([^/]+)\/read$/)
    if (readMatch && init?.method === 'POST') {
      readRequestCount += 1
      return Promise.resolve(jsonResponse(conversations.find((item) => item.id === decodeURIComponent(readMatch[1]!)) ?? conversations[0] ?? startedConversation))
    }
    const match = path.match(/^\/api\/workflows\/([^/]+)\/run$/)
    if (match && init?.method === 'POST') {
      runRequestCount += 1
      return runRequest(decodeURIComponent(match[1]!))
    }
    return Promise.reject(new Error(`Requête inattendue : ${method} ${path}`))
  })
  globalThis.fetch = fetchMock as typeof fetch
  return {
    getRunRequestCount: () => runRequestCount,
    getReadRequestCount: () => readRequestCount,
  }
}

function renderSidebar(
  activeFleet: FleetItem[] = [],
  selectedConversation: Conversation | null = null,
  _unused?: number,
  onConversationCreateFromContext?: (seed: { branch: string | null; originType?: 'problem' | null; originKey?: string | null }) => void,
  ticketLinks?: Map<string, { ticketKey: string; externalUrl: string | null; mergeRequestUrl: string | null; branch: string | null; status?: string | null; mergeRequestOpen?: boolean }>,
  nudges: ConversationNudge[] = [],
) {
  const onConversationSelect = mock(() => undefined)
  render(createElement(Sidebar, {
    selectedProject: project,
    selectedConversation,
    onProjectSelect: () => undefined,
    onConversationSelect,
    onConversationCreate: () => undefined,
    onConversationCreateFromContext,
    conversationListVersion: 0,
    runningSubtasks: 0,
    activeFleet,
    workspaceView: 'conversations',
    ticketLinks,
    nudges,
  }))
  return onConversationSelect
}

function renderWorkflows() {
  const onConversationSelect = mock(() => undefined)
  render(createElement(WorkflowsView, { project, onConversationSelect }))
  return onConversationSelect
}
async function openWorkflows() {
  await screen.findAllByRole('button', { name: 'Lancer' })
}

test('sélectionne la conversation créée après le lancement réussi d’un workflow', async () => {
  installApi([reviewWorkflow], () => Promise.resolve(jsonResponse(startedConversation)))
  const onConversationSelect = renderWorkflows()
  await openWorkflows()

  fireEvent.click(screen.getByRole('button', { name: 'Lancer' }))

  await waitFor(() => {
    expect(onConversationSelect).toHaveBeenCalledWith(startedConversation)
  })
})

test('affiche le rejet du lancement sans sélectionner de conversation', async () => {
  installApi([reviewWorkflow], () => Promise.resolve(jsonResponse(
    { error: 'Lancement impossible' },
    500,
  )))
  const onConversationSelect = renderWorkflows()
  await openWorkflows()

  const runButton = screen.getByRole('button', { name: 'Lancer' }) as HTMLButtonElement
  fireEvent.click(runButton)

  expect((await screen.findByRole('alert')).textContent).toBe('Lancement impossible')
  expect(onConversationSelect).toHaveBeenCalledTimes(0)
  expect(runButton.disabled).toBe(false)
})

test('empêche un second lancement tant que le premier workflow est en cours', async () => {
  let resolveRunRequest: ((response: Response) => void) | undefined
  const pendingRunRequest = new Promise<Response>((resolve) => {
    resolveRunRequest = resolve
  })
  const api = installApi(
    [reviewWorkflow, releaseWorkflow],
    () => pendingRunRequest,
  )
  const onConversationSelect = renderWorkflows()
  await openWorkflows()

  fireEvent.click(screen.getAllByRole('button', { name: 'Lancer' })[0]!)
  const otherRunButton = await screen.findByRole('button', { name: 'Lancer' }) as HTMLButtonElement

  expect(screen.getByRole('button', { name: 'Lancement…' })).toBeTruthy()
  expect(otherRunButton.disabled).toBe(true)
  fireEvent.click(otherRunButton)
  expect(api.getRunRequestCount()).toBe(1)

  resolveRunRequest?.(jsonResponse(startedConversation))
  await waitFor(() => {
    expect(onConversationSelect).toHaveBeenCalledWith(startedConversation)
  })
})

test('formate les durées actives longues en heures et minutes', () => {
  expect(formatActiveDuration(68 * 60_000)).toBe('1 h 08')
})

test('affiche le loading state sans infobulle de détail sur la conversation', async () => {
  const conversation: Conversation = {
    ...startedConversation,
    id: 'conversation-live',
    title: 'Panel Documents redimensionnable',
    summary: 'Aperçu de la conversation',
    speed: 'fast',
    updated_at: '2026-08-08T09:05:00.000Z',
  }
  const activeItem: FleetItem = {
    id: 'turn-live',
    kind: 'turn',
    projectId: project.id,
    projectName: project.name,
    conversationId: conversation.id,
    title: conversation.title,
    provider: conversation.provider,
    model: conversation.model,
    startedAt: '2026-08-08T09:05:00.000Z',
    lastEvent: 'outil · lecture',
  }
  installApi([], () => Promise.reject(new Error('aucun lancement attendu')), [conversation])
  renderSidebar([activeItem])

  expect(await screen.findByText('écrit la réponse')).toBeTruthy()
  expect(document.querySelector('.conv-card-step .conv-row-activity-label')?.textContent).toBe('écrit la réponse')
  expect(screen.queryByText('appelle un outil')).toBeNull()
  expect(screen.queryByRole('tooltip')).toBeNull()
  expect(screen.queryByText('Aperçu de la conversation')).toBeNull()
})

test('marque comme lue la conversation ouverte quand la sidebar recharge sa liste', async () => {
  const conversation: Conversation = {
    ...startedConversation,
    id: 'conversation-open',
    title: 'Conversation ouverte',
    answered_turn: 4,
    last_read_turn: 2,
  }
  const api = installApi([], () => Promise.reject(new Error('aucun lancement attendu')), [conversation])
  renderSidebar([], conversation)

  await waitFor(() => expect(document.querySelector('.navigation-main')).not.toBeNull())
  const row = document.querySelector('.navigation-main')?.closest('.navigation-row')
  expect(row?.className).toContain('conv-row-state-read')
  await waitFor(() => expect(api.getReadRequestCount()).toBe(1))
})

test('une conversation en cours passe dans « En cours » avec son action du moment', async () => {
  const conversation: Conversation = {
    ...startedConversation,
    id: 'conversation-live-count',
    title: 'Conversation live',
    message_count: 2,
  }
  const activeItem: FleetItem = {
    id: 'turn-live-count',
    kind: 'turn',
    projectId: project.id,
    projectName: project.name,
    conversationId: conversation.id,
    title: conversation.title,
    provider: conversation.provider,
    model: conversation.model,
    startedAt: '2026-08-08T09:05:00.000Z',
    lastEvent: 'outil · lecture',
  }
  installApi([], () => Promise.reject(new Error('aucun lancement attendu')), [conversation])
  renderSidebar([activeItem], conversation)

  await waitFor(() => expect(document.querySelector('.navigation-main')).not.toBeNull())
  expect(document.querySelector('.conv-group-key')?.textContent).toBe('En cours')
  expect(document.querySelector('.conv-section.is-live .live-dot')).not.toBeNull()
  expect(document.querySelectorAll(`[data-conversation-id="${conversation.id}"]`)).toHaveLength(1)
  expect(document.querySelector('.conv-row-state-live .conv-live-comet .conv-card-step')?.textContent).toBe('écrit la réponse')
  expect(document.querySelectorAll('.conv-live-comet .conv-live-ring > i, .conv-live-comet .conv-live-tint > i')).toHaveLength(2)
})

test('place « Sans ticket » en tête, puis les groupes ticket selon leur dernière activité', async () => {
  const todayAtNine = new Date()
  todayAtNine.setHours(9, 0, 0, 0)
  const ticketYesterday: Conversation = {
    ...startedConversation,
    id: 'conversation-ticket-1',
    title: 'Ticket hier',
    ticket_id: 'ticket-1',
    ticket_key: 'TECH-1',
    worktree_path: '/workspace/pupitre/.worktrees/feature/TECH-1',
    updated_at: '2026-08-18T09:00:00.000Z',
  }
  const ticketToday: Conversation = {
    ...startedConversation,
    id: 'conversation-ticket-2',
    title: 'Ticket aujourd’hui',
    ticket_id: 'ticket-1',
    ticket_key: 'TECH-1',
    worktree_path: '/workspace/pupitre/.worktrees/feature/TECH-1-fix',
    updated_at: '2026-08-19T09:00:00.000Z',
  }
  const recentUnticketed: Conversation = {
    ...startedConversation,
    id: 'conversation-no-ticket',
    title: 'Sans ticket',
    updated_at: todayAtNine.toISOString(),
  }
  const otherTicket: Conversation = {
    ...startedConversation,
    id: 'conversation-ticket-3',
    title: 'Autre ticket',
    ticket_id: 'ticket-2',
    ticket_key: 'TECH-2',
    worktree_path: '/workspace/pupitre/.worktrees/feature/TECH-2',
    updated_at: new Date(todayAtNine.getTime() + 60_000).toISOString(),
  }
  installApi(
    [],
    () => Promise.reject(new Error('aucun lancement attendu')),
    [ticketYesterday, ticketToday, recentUnticketed, otherTicket],
  )
  const onCreate = mock(() => undefined)
  renderSidebar([], null, undefined, onCreate, new Map([['TECH-1', {
    ticketKey: 'TECH-1',
    title: 'TECH-1 — Corriger les pipelines de déploiement',
    externalUrl: null,
    mergeRequestUrl: null,
    branch: 'feature/TECH-1',
    status: 'code review',
    mergeRequestOpen: true,
  }]]))

  await waitFor(() => expect(document.querySelectorAll('.conv-group-header').length).toBe(3))
  const headers = [...document.querySelectorAll('.conv-group-key')].map((element) => element.textContent)
  expect(headers).toEqual(['Sans ticket', 'TECH-2', 'TECH-1'])
  const ticketTitle = document.querySelector('.conv-group-ticket-title')
  expect(ticketTitle?.textContent).toBe('Corriger les pipelines de déploiement')
  expect(ticketTitle?.getAttribute('title')).toBe('Corriger les pipelines de déploiement')
  const ticketIcons = document.querySelector('.conv-group.is-context .ticket-link-icons')
  expect(ticketTitle?.compareDocumentPosition(ticketIcons!) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
  expect(document.querySelector('.conv-ticket-state.is-review')?.textContent).toBe('MR en revue')
  const ticketGroup = () => [...document.querySelectorAll('.conv-group.is-context')].find((group) => group.querySelector('.conv-group-key')?.textContent === 'TECH-1')!
  expect(ticketGroup().querySelectorAll('.navigation-row')).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: '+ 1 autre' }))
  expect(ticketGroup().querySelectorAll('.navigation-row')).toHaveLength(2)
  expect(ticketGroup().querySelectorAll('.conv-row-ticket')).toHaveLength(0)
  expect(screen.getByRole('button', { name: 'Réduire' }).getAttribute('aria-expanded')).toBe('true')
  expect(document.querySelector('[data-group-key="ticket-TECH-2"] .ticket-link-icons')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Nouvelle conversation dans TECH-1' }))
  expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({
    ticketId: 'ticket-1',
    ticketKey: 'TECH-1',
    branch: 'feature/TECH-1',
  }))
})

test('affiche toutes les conversations dans un flux strictement récent', async () => {
  const oldest: Conversation = {
    ...startedConversation,
    id: 'conversation-oldest',
    title: 'Ancienne sans ticket',
    updated_at: '2026-08-17T09:00:00.000Z',
  }
  const newestTicket: Conversation = {
    ...startedConversation,
    id: 'conversation-newest',
    title: 'Dernière sur ticket',
    ticket_id: 'ticket-9',
    ticket_key: 'TECH-9',
    updated_at: '2026-08-19T11:00:00.000Z',
  }
  const middleTicket: Conversation = {
    ...startedConversation,
    id: 'conversation-middle',
    title: 'Ticket intermédiaire',
    ticket_id: 'ticket-8',
    ticket_key: 'TECH-8',
    updated_at: '2026-08-18T10:00:00.000Z',
  }
  installApi([], () => Promise.reject(new Error('aucun lancement attendu')), [oldest, newestTicket, middleTicket])
  renderSidebar()

  await waitFor(() => expect(document.querySelector('.conv-ticket-card')).not.toBeNull())
  expect(sortModeChecked('Par ticket')).toBe(true)
  chooseSortMode('Par jour')

  expect(document.querySelectorAll('.conv-ticket-card')).toHaveLength(0)
  expect([...document.querySelectorAll('.conv-section')].every((section) => section.classList.contains('is-day'))).toBe(true)
  expect([...document.querySelectorAll('.conv-row-title')].map((element) => element.textContent)).toEqual([
    'Dernière sur ticket',
    'Ticket intermédiaire',
    'Ancienne sans ticket',
  ])
  expect(localStorage.getItem('pupitre:conversation-sort:pupitre')).toBe('recent')
  expect(sortModeChecked('Par jour')).toBe(true)
})

test('le tri choisi reste propre à chaque projet', async () => {
  localStorage.setItem('pupitre:conversation-sort', 'recent')
  localStorage.setItem('pupitre:conversation-sort:pupitre', 'context')
  installApi([], () => Promise.reject(new Error('aucun lancement attendu')), [{ ...startedConversation, ticket_id: 'ticket-1', ticket_key: 'TECH-1' }])
  renderSidebar()

  await waitFor(() => expect(document.querySelector('.conv-ticket-card')).not.toBeNull())
  expect(sortModeChecked('Par ticket')).toBe(true)
  chooseSortMode('Par jour')
  expect(localStorage.getItem('pupitre:conversation-sort:pupitre')).toBe('recent')
  expect(localStorage.getItem('pupitre:conversation-sort')).toBe('recent')
  chooseSortMode('Par ticket')
  expect(localStorage.getItem('pupitre:conversation-sort:pupitre')).toBe('context')
  expect(localStorage.getItem('pupitre:conversation-sort')).toBe('recent')
})

test('le « + » d’un ticket hors des tickets actifs reprend la dernière branche du ticket', async () => {
  const oldTicket: Conversation = {
    ...startedConversation,
    id: 'conversation-old-ticket',
    title: 'Ancien ticket',
    ticket_id: 'ticket-48',
    ticket_key: 'TECH-48',
    ticket_branch: 'feature/TECH-48',
    worktree_path: '/worktrees/feature-TECH-48',
    updated_at: '2026-08-18T09:00:00.000Z',
  }
  installApi([], () => Promise.reject(new Error('aucun lancement attendu')), [oldTicket])
  const onCreate = mock(() => undefined)
  renderSidebar([], null, undefined, onCreate, new Map())

  fireEvent.click(await screen.findByRole('button', { name: 'Nouvelle conversation dans TECH-48' }))
  expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({
    ticketId: 'ticket-48',
    ticketKey: 'TECH-48',
    branch: 'feature/TECH-48',
  }))
})

test('un tour qui quitte le flottant fait apparaître la conversation à lire', async () => {
  const conversation: Conversation = {
    ...startedConversation,
    id: 'conversation-en-fond',
    title: 'Conversation en fond',
    answered_turn: 0,
    last_read_turn: 0,
  }
  const listed: Conversation[] = [conversation]
  const activeItem: FleetItem = {
    id: 'turn-en-fond',
    kind: 'turn',
    projectId: project.id,
    projectName: project.name,
    conversationId: conversation.id,
    title: conversation.title,
    provider: conversation.provider,
    model: conversation.model,
    startedAt: '2026-08-08T09:05:00.000Z',
    lastEvent: 'outil · lecture',
  }
  installApi([], () => Promise.reject(new Error('aucun lancement attendu')), listed)
  const props = {
    selectedProject: project,
    selectedConversation: null,
    onProjectSelect: () => undefined,
    onConversationSelect: () => undefined,
    onConversationCreate: () => undefined,
    conversationListVersion: 0,
    runningSubtasks: 0,
    workspaceView: 'conversations' as const,
  }
  const { rerender } = render(createElement(Sidebar, { ...props, activeFleet: [activeItem] }))

  await waitFor(() => {
    expect(document.querySelector('.navigation-row')?.className).toContain('conv-row-state-live')
  })

  // Le tour se termine : le sidecar a écrit `answered_turn` avant de retirer
  // l'entrée du flottant.
  listed[0] = { ...conversation, answered_turn: 1 }
  rerender(createElement(Sidebar, { ...props, activeFleet: [] }))

  await waitFor(() => {
    expect(document.querySelector('.navigation-row')?.className).toContain('conv-row-state-unread')
  })
  expect(document.querySelector('.conv-group-key')?.textContent).toBe('À lire')
  expect(document.querySelector('.conv-row-dot')?.getAttribute('title')).toBe('Réponse à lire')
})

test('revenir sur un projet rouvre sa dernière conversation', async () => {
  const conversation: Conversation = {
    ...startedConversation,
    id: 'conversation-reprise',
    title: 'Conversation à reprendre',
  }
  localStorage.setItem('pupitre:last-conversation:pupitre', conversation.id)
  installApi([], () => Promise.reject(new Error('aucun lancement attendu')), [conversation])
  const onConversationSelect = renderSidebar()

  await waitFor(() => expect(onConversationSelect).toHaveBeenCalledTimes(1))
  expect((onConversationSelect.mock.calls[0] as unknown as [Conversation])[0].id).toBe(conversation.id)
})

test('aucune reprise quand la dernière conversation a quitté la liste active', async () => {
  const conversation: Conversation = {
    ...startedConversation,
    id: 'conversation-presente',
    title: 'Toujours là',
  }
  localStorage.setItem('pupitre:last-conversation:pupitre', 'conversation-archivee')
  installApi([], () => Promise.reject(new Error('aucun lancement attendu')), [conversation])
  const onConversationSelect = renderSidebar()

  await waitFor(() => expect(document.querySelector('.navigation-row')).not.toBeNull())
  expect(onConversationSelect).toHaveBeenCalledTimes(0)
})

test('une réponse non lue passe dans « À lire » et replier le groupe garde son compte', async () => {
  const unreadTicket: Conversation = {
    ...startedConversation,
    id: 'conversation-unread-ticket',
    title: 'Ticket non lu',
    ticket_id: 'ticket-1',
    ticket_key: 'TECH-1',
    answered_turn: 3,
    last_read_turn: 1,
  }
  installApi([], () => Promise.reject(new Error('aucun lancement attendu')), [unreadTicket])
  renderSidebar()

  await waitFor(() => expect(document.querySelector('.navigation-row')).not.toBeNull())
  expect(document.querySelector('.conv-group-key')?.textContent).toBe('À lire')
  expect(document.querySelector('.conv-row-line2')?.textContent).toBe('TECH-1')
  fireEvent.click(screen.getByRole('button', { name: 'Replier À lire' }))
  expect(document.querySelector('.navigation-row')).toBeNull()
  expect(document.querySelector('.conv-group-count.is-waiting')?.textContent).toBe('1')
  fireEvent.click(screen.getByRole('button', { name: 'Déplier À lire' }))
  expect(document.querySelector('.navigation-row')).not.toBeNull()
})

test('le menu du filtre bascule vers les archives', async () => {
  installApi([], () => Promise.reject(new Error('aucun lancement attendu')), [startedConversation])
  renderSidebar()

  await waitFor(() => expect(document.querySelector('.navigation-row')).not.toBeNull())
  fireEvent.click(screen.getByRole('button', { name: /Affichage/ }))
  expect(screen.getByRole('menuitemradio', { name: 'Actives' }).getAttribute('aria-checked')).toBe('true')
  expect(screen.getByRole('menuitemradio', { name: 'Corbeille' })).toBeTruthy()
})

test('au tactile, l’appui long ouvre le menu de la ligne et toucher ailleurs le ferme', async () => {
  installApi([], () => Promise.reject(new Error('aucun lancement attendu')), [startedConversation])
  const matchMedia = window.matchMedia
  let touch = false
  window.matchMedia = ((query: string) => ({
    matches: query === '(hover: none)' && touch,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia
  try {
    renderSidebar()
    await waitFor(() => expect(document.querySelector('.navigation-row')).not.toBeNull())
    const row = document.querySelector('.navigation-row')!

    // À la souris, le clic droit garde le menu du navigateur.
    expect(fireEvent.contextMenu(row)).toBe(true)
    expect(screen.queryByRole('menuitem', { name: 'Renommer' })).toBeNull()

    touch = true
    expect(fireEvent.contextMenu(row)).toBe(false)
    expect(screen.getByRole('menuitem', { name: 'Renommer' })).toBeTruthy()

    fireEvent.pointerDown(screen.getByRole('menuitem', { name: 'Renommer' }))
    expect(screen.getByRole('menuitem', { name: 'Renommer' })).toBeTruthy()

    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('menuitem', { name: 'Renommer' })).toBeNull()
  } finally {
    window.matchMedia = matchMedia
  }
})

test('ouvrir une conversation depuis ailleurs déplie son groupe et l’amène dans la vue', async () => {
  const ticketConversation: Conversation = {
    ...startedConversation,
    id: 'conversation-in-ticket',
    title: 'Depuis le rapport',
    ticket_id: 'ticket-9',
    ticket_key: 'TECH-9',
  }
  const scrolled: string[] = []
  const original = Element.prototype.scrollIntoView
  Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this.getAttribute('data-conversation-id') ?? '') }
  try {
    localStorage.setItem(`pupitre:sidebar-collapsed:${project.id}`, JSON.stringify(['ticket-TECH-9']))
    installApi([], () => Promise.reject(new Error('aucun lancement attendu')), [ticketConversation])
    renderSidebar([], ticketConversation)
    await waitFor(() => expect(document.querySelector('[data-conversation-id="conversation-in-ticket"]')).not.toBeNull())
    await waitFor(() => expect(scrolled).toEqual(['conversation-in-ticket']))
    expect(screen.getByRole('button', { name: 'Replier TECH-9' })).toBeTruthy()
  } finally {
    Element.prototype.scrollIntoView = original
    localStorage.removeItem(`pupitre:sidebar-collapsed:${project.id}`)
  }
})

test('les conversations récentes gardent la clé du ticket et la recherche accepte sa clé et son titre', async () => {
  const now = new Date().toISOString()
  const linked: Conversation = { ...startedConversation, id: 'ticket-search', title: 'Travail en cours', ticket_key: 'TECH-25267', ticket_title: 'Ciblage géographique', created_on_branch: 'feature/TECH-25267', updated_at: now }
  installApi([], () => Promise.reject(new Error('aucun lancement attendu')), [linked, { ...startedConversation, id: 'general', title: 'Autre travail', updated_at: now }])
  renderSidebar()
  await waitFor(() => expect(document.querySelectorAll('.navigation-row').length).toBe(2))
  chooseSortMode('Par jour')
  expect(document.querySelector('.conv-row-ticket')?.textContent).toBe('TECH-25267')
  expect(document.querySelector('.conv-row-branch')?.textContent).toContain('feature/TECH-25267')
  fireEvent.change(screen.getByRole('textbox', { name: /Filtrer les conversations/ }), { target: { value: 'tech 25267 geographique' } })
  expect([...document.querySelectorAll('.conv-row-title')].map((item) => item.textContent)).toEqual(['Travail en cours'])
})

test('« Sans ticket » passe avant tous les tickets et garde replié au moins sa conversation la plus récente', () => {
  const now = Date.parse('2026-10-02T12:00:00.000Z')
  const at = (id: string, hoursAgo: number, ticketKey: string | null = null): Conversation => ({
    ...startedConversation,
    id,
    ticket_id: ticketKey,
    ticket_key: ticketKey,
    updated_at: new Date(now - hoursAgo * 3_600_000).toISOString(),
  })
  const ids = (items: Conversation[]) => items.map((item) => item.id)
  const items = [at('old-plain', 300), at('fresh', 1, 'TECH-1'), at('stale', 48, 'TECH-2'), at('older-plain', 200)]
  const groups = groupConversationsByStatus(items, new Map(), new Map())
  expect(groups.map((group) => group.label)).toEqual(['Sans ticket', 'TECH-1', 'TECH-2'])
  const plain = groups[0]!.items
  expect(ids(plain)).toEqual(['older-plain', 'old-plain'])
  expect(ids(compactPlainItems(plain, new Set(), now))).toEqual(['older-plain'])
  expect(ids(compactPlainItems(plain, new Set(['old-plain']), now))).toEqual(['older-plain', 'old-plain'])
})

test('« Sans ticket » replié montre les trois derniers jours', () => {
  const now = Date.parse('2026-10-02T12:00:00.000Z')
  const at = (id: string, hoursAgo: number): Conversation => ({
    ...startedConversation,
    id,
    updated_at: new Date(now - hoursAgo * 3_600_000).toISOString(),
  })
  const ids = (items: Conversation[]) => items.map((item) => item.id)
  const plain = [at('a', 2), at('b', 30), at('c', 71), at('d', 73), at('e', 200)]
  expect(ids(compactPlainItems(plain, new Set(), now))).toEqual(['a', 'b', 'c'])
  expect(ids(compactPlainItems(plain, new Set(['e']), now))).toEqual(['a', 'b', 'c', 'e'])
  expect(ids(compactPlainItems([at('old', 100), at('older', 200)], new Set(), now))).toEqual(['old'])
})

test('un groupe de ticket replié montre au plus deux conversations de moins de 24 h', () => {
  const now = Date.parse('2026-10-02T12:00:00.000Z')
  const at = (id: string, hoursAgo: number): Conversation => ({
    ...startedConversation,
    id,
    updated_at: new Date(now - hoursAgo * 3_600_000).toISOString(),
  })
  const ids = (items: Conversation[]) => items.map((item) => item.id)
  const busy = [at('a', 1), at('b', 2), at('c', 3), at('d', 4), at('e', 30)]
  expect(ids(compactGroupItems(busy, new Set(), now))).toEqual(['a', 'b'])
  expect(ids(compactGroupItems([at('a', 1), at('b', 30), at('c', 50)], new Set(), now))).toEqual(['a'])
  expect(ids(compactGroupItems([at('a', 30), at('b', 50)], new Set(), now))).toEqual(['a'])
  expect(ids(compactGroupItems(busy, new Set(['e']), now))).toEqual(['a', 'b', 'e'])
})

test('un groupe de ticket se déplie par paliers, dans l’ordre du groupe, sans répéter le compact', () => {
  const item = (id: string): Conversation => ({ ...startedConversation, id })
  const ids = (items: Conversation[]) => items.map((entry) => entry.id)
  const items = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(item)
  const compact = [items[0]!, items[5]!]
  expect(ids(revealedGroupItems(items, compact, 0))).toEqual(['a', 'f'])
  expect(ids(revealedGroupItems(items, compact, 4))).toEqual(['a', 'b', 'c', 'd', 'e', 'f'])
  expect(ids(revealedGroupItems(items, compact, 8))).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'])
})

test('« À toi » garde chaque question d’agent, « À lire » les cinq non-lues les plus récentes', () => {
  const now = Date.parse('2026-10-02T12:00:00.000Z')
  const at = (id: string, hoursAgo: number): Conversation => ({
    ...startedConversation,
    id,
    updated_at: new Date(now - hoursAgo * 3_600_000).toISOString(),
  })
  const ids = (items: Conversation[]) => items.map((item) => item.id)
  const waiting = [at('q-old', 90), at('u1', 80), at('u2', 70), at('u3', 9), at('u4', 8), at('u5', 7), at('u6', 6), at('u7', 5), at('q-new', 1)]
  const asking = new Set(['q-old', 'q-new'])
  expect(ids(compactWaitingItems(waiting, asking, null))).toEqual(['q-old', 'u3', 'u4', 'u5', 'u6', 'u7', 'q-new'])
  expect(ids(compactWaitingItems(waiting, asking, 'u1'))).toEqual(['q-old', 'u1', 'u3', 'u4', 'u5', 'u6', 'u7', 'q-new'])
  expect(ids(compactWaitingItems(waiting.slice(0, 4), new Set(), null))).toEqual(['q-old', 'u1', 'u2', 'u3'])

  const since = new Map(waiting.map((item) => [item.id, Date.parse(item.updated_at)]))
  const [toAnswer, toRead] = groupConversationsByStatus(waiting, since, new Map(), asking)
  expect(toAnswer!.label).toBe('À toi')
  expect(ids(toAnswer!.items)).toEqual(['q-old', 'q-new'])
  expect(toRead!.label).toBe('À lire')
  expect(ids(toRead!.items)).toEqual(['u1', 'u2', 'u3', 'u4', 'u5', 'u6', 'u7'])
})

test('une conversation non lue ancienne remonte dans « À lire » au-dessus de son ticket', async () => {
  const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString()
  const ticket = { ...startedConversation, ticket_id: 'ticket-9', ticket_key: 'TECH-9' }
  installApi([], () => Promise.reject(new Error('aucun lancement attendu')), [
    { ...ticket, id: 'recent-read', title: 'Récente lue', updated_at: hoursAgo(1) },
    { ...ticket, id: 'old-unread', title: 'Ancienne non lue', updated_at: hoursAgo(48), answered_turn: 3, last_read_turn: 1 },
    { ...ticket, id: 'old-read', title: 'Ancienne lue', updated_at: hoursAgo(72) },
  ])
  renderSidebar()

  await waitFor(() => expect(document.querySelectorAll('.conv-row-title')).toHaveLength(2))
  expect([...document.querySelectorAll('.conv-group-key')].map((element) => element.textContent)).toEqual(['À lire', 'TECH-9'])
  expect([...document.querySelectorAll('.conv-row-title')].map((element) => element.textContent)).toEqual(['Ancienne non lue', 'Récente lue'])
  expect(screen.getByRole('button', { name: '+ 1 autre' })).toBeTruthy()
})

test('raccourcit une clé de ticket à son numéro, sans toucher aux autres libellés', async () => {
  const { shortTicketKey } = await import('./Sidebar')
  expect(shortTicketKey('TECH-25064')).toBe('25064')
  expect(shortTicketKey('Cette semaine')).toBe('Cette semaine')
  expect(shortTicketKey('CH-1')).toBe('1')
})

test('le tronc n’est jamais affiché comme branche de travail, une branche de travail l’est', () => {
  const base = { ...startedConversation, worktree_path: null, worktree_paths: [], created_on_branch: null }
  expect(workBranchLabel({ ...base, created_on_branch: 'main' }, null)).toBeNull()
  expect(workBranchLabel({ ...base, created_on_branch: 'origin/master' }, null)).toBeNull()
  expect(workBranchLabel({ ...base, created_on_branch: 'trunk' }, null, 'trunk')).toBeNull()
  expect(workBranchLabel({ ...base, created_on_branch: 'feature/agenda' }, null)).toEqual({ label: 'feature/agenda', title: 'Branche à la création' })
  expect(workBranchLabel({ ...base, worktree_path: '/w/a', worktree_paths: ['/w/a', '/w/b'] }, 'fix/dictee')).toEqual({ label: 'fix/dictee +1', title: 'Worktrees : /w/a, /w/b' })
  expect(workBranchLabel({ ...base, worktree_path: '/w/a' }, 'develop')).toBeNull()
})

test('un provider autre que Claude s’affiche sur la première ligne et la seconde n’existe que pour une branche de travail', async () => {
  const now = new Date().toISOString()
  installApi([], () => Promise.reject(new Error('aucun lancement attendu')), [
    { ...startedConversation, id: 'trunk', title: 'Sur le tronc', created_on_branch: 'main', worktree_path: null, updated_at: now },
    { ...startedConversation, id: 'work', title: 'Sur une branche', created_on_branch: 'feature/agenda', worktree_path: null, updated_at: now },
    { ...startedConversation, id: 'claude', title: 'Avec Claude', provider: 'claude', updated_at: now },
  ])
  renderSidebar()
  await waitFor(() => expect(document.querySelectorAll('.conv-row-title')).toHaveLength(3))
  const row = (id: string) => document.querySelector(`[data-conversation-id="${id}"]`)!
  expect(row('trunk').querySelector('.conv-row-line1 .conv-row-provider.is-codex')?.textContent).toBe('Codex')
  expect(row('claude').querySelector('.conv-row-provider')).toBeNull()
  expect(row('trunk').querySelector('.conv-row-line2')).toBeNull()
  expect(row('work').querySelector('.conv-row-line2')?.textContent).toBe('feature/agenda')
})

test('l’icône Archiver au survol range la ligne sans confirmation et « Annuler » la remet', async () => {
  const { ToastHost } = await import('./ToastHost')
  const conversation = { ...startedConversation, updated_at: new Date().toISOString() }
  const archiveBodies: unknown[] = []
  let archived = false
  globalThis.fetch = mock((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = String(input)
    if (path === `/api/projects/${project.id}/conversations?scope=active`) {
      return Promise.resolve(jsonResponse(archived ? [] : [conversation]))
    }
    if (path === `/api/conversations/${conversation.id}/archive` && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { archived: boolean }
      archiveBodies.push(body)
      archived = body.archived
      return Promise.resolve(jsonResponse({ ...conversation, archived }))
    }
    return Promise.reject(new Error(`Requête inattendue : ${path}`))
  }) as unknown as typeof fetch
  render(createElement(ToastHost))
  renderSidebar()

  fireEvent.click(await screen.findByRole('button', { name: `Archiver ${conversation.title}` }))
  await waitFor(() => expect(document.querySelector(`[data-conversation-id="${conversation.id}"]`)).toBeNull())
  expect(archiveBodies).toEqual([{ archived: true }])

  fireEvent.click(await screen.findByRole('button', { name: 'Annuler' }))
  await waitFor(() => expect(document.querySelector(`[data-conversation-id="${conversation.id}"]`)).not.toBeNull())
  expect(archiveBodies).toEqual([{ archived: true }, { archived: false }])
})

test('un filtre sans résultat actif propose les archives qui correspondent et les ouvre', async () => {
  const now = new Date().toISOString()
  const active = { ...startedConversation, id: 'active', title: 'Refonte du composer', updated_at: now }
  const frozen = { ...startedConversation, id: 'frozen', title: 'Gel du sidecar en fin de tour', archived: true, updated_at: now }
  const other = { ...startedConversation, id: 'other', title: 'Autre sujet archivé', archived: true, updated_at: now }
  const paths: string[] = []
  globalThis.fetch = mock((input: RequestInfo | URL): Promise<Response> => {
    const path = String(input)
    paths.push(path)
    if (path === `/api/projects/${project.id}/conversations?scope=active`) return Promise.resolve(jsonResponse([active]))
    if (path === `/api/projects/${project.id}/conversations?scope=archived`) return Promise.resolve(jsonResponse([frozen, other]))
    if (path === `/api/conversations/${frozen.id}/read`) return Promise.resolve(jsonResponse(frozen))
    return Promise.reject(new Error(`Requête inattendue : ${path}`))
  }) as unknown as typeof fetch
  const onConversationSelect = renderSidebar()
  await waitFor(() => expect(document.querySelectorAll('.navigation-row').length).toBe(1))
  const filter = screen.getByRole('textbox', { name: /Filtrer les conversations/ })

  fireEvent.change(filter, { target: { value: 'composer' } })
  expect(document.querySelectorAll('.navigation-row').length).toBe(1)
  expect(paths.some((path) => path.endsWith('scope=archived'))).toBe(false)

  fireEvent.change(filter, { target: { value: 'gel sidecar' } })
  const result = await screen.findByRole('button', { name: /Gel du sidecar en fin de tour/ })
  expect(screen.getByText('Dans les archives · 1')).toBeTruthy()
  expect(screen.queryByRole('button', { name: /Autre sujet archivé/ })).toBeNull()
  fireEvent.click(result)
  expect(onConversationSelect).toHaveBeenCalledWith(expect.objectContaining({ id: frozen.id, archived: true }))

  fireEvent.change(filter, { target: { value: 'introuvable' } })
  await screen.findByText('Aucune conversation ne correspond, archives comprises')
})

test('sans ticket, la liste se range par jour puis par mois, les plus récentes d’abord', () => {
  const now = new Date(2026, 9, 2, 12).getTime()
  const at = (id: string, date: Date): Conversation => ({ ...startedConversation, id, updated_at: date.toISOString() })
  const groups = groupConversationsByDay([
    at('last-year', new Date(2025, 7, 10, 9)),
    at('today', new Date(2026, 9, 2, 8)),
    at('september', new Date(2026, 8, 12, 9)),
    at('yesterday', new Date(2026, 9, 1, 23)),
    at('tuesday', new Date(2026, 8, 29, 9)),
    at('today-late', new Date(2026, 9, 2, 11)),
  ], now)
  expect(groups.map((group) => group.label)).toEqual(['Aujourd’hui', 'Hier', 'Mardi', 'Septembre', 'Août 2025'])
  expect(groups[0]!.items.map((item) => item.id)).toEqual(['today-late', 'today'])
  expect(groups.map(dayCardDate)).toEqual(['2 oct.', '1 oct.', '29 sept.', null, null])
})

test('par jour, les sections de statut restent en tête et ne répètent pas leurs conversations', () => {
  const now = new Date(2026, 9, 2, 12).getTime()
  const at = (id: string, hoursAgo: number, ticketKey: string | null = null): Conversation => ({
    ...startedConversation,
    id,
    ticket_id: ticketKey,
    ticket_key: ticketKey,
    updated_at: new Date(now - hoursAgo * 3_600_000).toISOString(),
  })
  const items = [at('live', 1), at('unread', 2, 'TECH-1'), at('read', 3, 'TECH-1'), at('old', 30)]
  const sections = conversationSections(items, new Map([['unread', now]]), new Map([['live', now]]), new Set(), 'days', now)
  expect(sections.map((section) => [section.label, section.items.map((item) => item.id)])).toEqual([
    ['En cours', ['live']],
    ['À lire', ['unread']],
    ['Aujourd’hui', ['read']],
    ['Hier', ['old']],
  ])
})

test('une question d’agent devient une carte « À toi » avec l’action attendue', async () => {
  const conversation = { ...startedConversation, id: 'asking', title: 'Relance à faire', updated_at: new Date().toISOString() }
  const nudge: ConversationNudge = {
    id: 'nudge-1',
    conversation_id: conversation.id,
    project_id: project.id,
    project_name: project.name,
    conversation_title: conversation.title,
    kind: 'relaunch',
    title: 'Relancer Claude Desktop',
    body: 'Quitter puis relancer Claude Desktop.',
    actions: [],
    created_at: new Date().toISOString(),
    parked: null,
    snoozed_until: null,
  }
  installApi([], () => Promise.reject(new Error('aucun lancement attendu')), [conversation])
  renderSidebar([], null, undefined, undefined, undefined, [nudge])

  await waitFor(() => expect(document.querySelector('.conv-card-row.is-waiting')).not.toBeNull())
  expect(document.querySelector('.conv-section.is-asking .conv-group-key')?.textContent).toBe('À toi')
  expect(document.querySelector('.conv-card-todo-text')?.textContent).toBe('Relancer Claude Desktop')
  expect(document.querySelectorAll(`[data-conversation-id="${conversation.id}"]`)).toHaveLength(1)
})

test('sans conversation de ticket, le menu d’affichage ne propose pas de rangement', async () => {
  installApi([], () => Promise.reject(new Error('aucun lancement attendu')), [{ ...startedConversation, updated_at: new Date().toISOString() }])
  renderSidebar()

  await waitFor(() => expect(document.querySelector('.navigation-row')).not.toBeNull())
  fireEvent.click(screen.getByRole('button', { name: /Affichage/ }))
  expect(screen.getByRole('menuitemradio', { name: 'Actives' })).toBeTruthy()
  expect(screen.queryByRole('menuitemradio', { name: 'Par ticket' })).toBeNull()
  expect(document.querySelector('.conv-day-card.is-today .conv-day-chip')?.textContent).toBe('Aujourd’hui')
  expect(document.querySelector('.conv-day-card.is-today .conv-day-count')?.textContent).toBe('1')
})

function chooseSortMode(label: 'Par jour' | 'Par ticket') {
  fireEvent.click(screen.getByRole('button', { name: /Affichage/ }))
  fireEvent.click(screen.getByRole('menuitemradio', { name: label }))
}

function sortModeChecked(label: 'Par jour' | 'Par ticket') {
  fireEvent.click(screen.getByRole('button', { name: /Affichage/ }))
  const checked = screen.getByRole('menuitemradio', { name: label }).getAttribute('aria-checked') === 'true'
  fireEvent.click(screen.getByRole('button', { name: /Affichage/ }))
  return checked
}

function renderWithJarvis(onAskJarvis: (question: string) => void) {
  render(createElement(Sidebar, {
    selectedProject: project,
    selectedConversation: null,
    onProjectSelect: () => undefined,
    onConversationSelect: () => undefined,
    onConversationCreate: () => undefined,
    onAskJarvis,
    conversationListVersion: 0,
    runningSubtasks: 0,
    activeFleet: [],
    workspaceView: 'conversations',
  }))
}

test('le filtre reste une loupe jusqu’au clic, et se replie vide quand le focus part', async () => {
  installApi([], () => Promise.reject(new Error('aucun lancement attendu')), [{ ...startedConversation, updated_at: new Date().toISOString() }])
  renderWithJarvis(() => undefined)
  await waitFor(() => expect(document.querySelector('.navigation-row')).not.toBeNull())
  const field = document.querySelector('.conversation-filter-input')!
  const input = screen.getByRole('textbox', { name: /Filtrer les conversations/ })
  expect(field.classList.contains('is-open')).toBe(false)

  fireEvent.click(screen.getByRole('button', { name: 'Filtrer les conversations' }))
  expect(document.activeElement).toBe(input)
  expect(field.classList.contains('is-open')).toBe(true)

  fireEvent.change(input, { target: { value: 'gel' } })
  fireEvent.focusOut(input, { relatedTarget: null })
  expect(field.classList.contains('is-open')).toBe(true)

  fireEvent.change(input, { target: { value: '' } })
  fireEvent.focusOut(input, { relatedTarget: null })
  expect(field.classList.contains('is-open')).toBe(false)
})

test('hors des conversations actives, le filtre reste déplié pour montrer le périmètre', async () => {
  globalThis.fetch = mock((input: RequestInfo | URL) => {
    const path = String(input)
    if (path.startsWith(`/api/projects/${project.id}/conversations?scope=`)) return Promise.resolve(jsonResponse([]))
    return Promise.reject(new Error(`Requête inattendue : ${path}`))
  }) as unknown as typeof fetch
  renderWithJarvis(() => undefined)
  const field = document.querySelector('.conversation-filter-input')!
  const input = screen.getByRole('textbox', { name: /Filtrer les conversations/ })

  fireEvent.click(screen.getByRole('button', { name: 'Filtrer les conversations' }))
  fireEvent.click(screen.getByRole('button', { name: 'Affichage : périmètre et rangement' }))
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Archives' }))
  fireEvent.focusOut(input, { relatedTarget: null })
  expect(field.classList.contains('is-open')).toBe(true)
  expect(input.getAttribute('placeholder')).toBe('Filtrer les archives…')
})

test('Entrée confie le texte du filtre à Jarvis, Échap vide et replie', async () => {
  installApi([], () => Promise.reject(new Error('aucun lancement attendu')), [{ ...startedConversation, updated_at: new Date().toISOString() }])
  const asked: string[] = []
  renderWithJarvis((question) => asked.push(question))
  await waitFor(() => expect(document.querySelector('.navigation-row')).not.toBeNull())
  const field = document.querySelector('.conversation-filter-input')!
  const input = screen.getByRole('textbox', { name: /Entrée pour demander à Jarvis/ })

  fireEvent.click(screen.getByRole('button', { name: 'Filtrer les conversations' }))
  fireEvent.change(input, { target: { value: '  la conv sur le gel du sidecar ' } })
  expect(screen.getByText('↵ Jarvis')).toBeTruthy()
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(asked).toEqual(['la conv sur le gel du sidecar'])
  expect((input as HTMLInputElement).value).toBe('')
  expect(field.classList.contains('is-open')).toBe(false)

  fireEvent.click(screen.getByRole('button', { name: 'Filtrer les conversations' }))

  fireEvent.change(input, { target: { value: 'gel' } })
  fireEvent.keyDown(input, { key: 'Escape' })
  expect((input as HTMLInputElement).value).toBe('')
  expect(field.classList.contains('is-open')).toBe(false)
})

test('une lettre tapée dans la liste ouvre le filtre, un raccourci ou une touche d’action non', async () => {
  installApi([], () => Promise.reject(new Error('aucun lancement attendu')), [{ ...startedConversation, updated_at: new Date().toISOString() }])
  renderWithJarvis(() => undefined)
  await waitFor(() => expect(document.querySelector('.navigation-row')).not.toBeNull())
  const row = document.querySelector<HTMLButtonElement>('.navigation-row .navigation-main')!
  const input = screen.getByRole('textbox', { name: /Filtrer les conversations/ })

  fireEvent.keyDown(row, { key: ' ' })
  fireEvent.keyDown(row, { key: 'k', ctrlKey: true })
  expect(document.activeElement).not.toBe(input)

  fireEvent.keyDown(row, { key: 'g' })
  expect(document.activeElement).toBe(input)
  expect(document.querySelector('.conversation-filter-input')!.classList.contains('is-open')).toBe(true)
})

test('le premier chargement d’un projet montre un squelette, puis les lignes à sa place', async () => {
  const freshProject: Project = { ...project, id: 'projet-neuf', name: 'Projet neuf' }
  const conversation: Conversation = { ...startedConversation, id: 'conversation-neuve', project_id: freshProject.id, title: 'Première conversation' }
  let release: () => void = () => undefined
  const listed = new Promise<void>((resolve) => { release = resolve })
  globalThis.fetch = mock(async (input: RequestInfo | URL) => {
    const path = String(input)
    if (path === `/api/projects/${freshProject.id}/conversations?scope=active`) {
      await listed
      return jsonResponse([conversation])
    }
    throw new Error(`Requête inattendue : ${path}`)
  }) as unknown as typeof fetch
  render(createElement(Sidebar, {
    selectedProject: freshProject,
    selectedConversation: null,
    onProjectSelect: () => undefined,
    onConversationSelect: () => undefined,
    onConversationCreate: () => undefined,
    conversationListVersion: 0,
    runningSubtasks: 0,
    activeFleet: [],
    workspaceView: 'conversations',
  }))

  expect(screen.getByRole('status', { name: 'Chargement des conversations' })).not.toBeNull()
  expect(document.querySelectorAll('.conv-skeleton-row').length).toBeGreaterThan(0)
  expect(screen.queryByText('Aucune conversation')).toBeNull()
  release()
  await waitFor(() => expect(screen.queryByText('Première conversation')).not.toBeNull())
  expect(document.querySelector('.conv-skeleton')).toBeNull()
})

test('une conversation lue ailleurs perd son point dans la liste sans la recharger', async () => {
  const { announceConversationUpdate } = await import('./conversationUpdates')
  const unread: Conversation = {
    ...startedConversation,
    id: 'conversation-lue-ailleurs',
    title: 'Lue ailleurs',
    answered_turn: 3,
    last_read_turn: 1,
  }
  installApi([], () => Promise.reject(new Error('aucun lancement attendu')), [unread])
  renderSidebar()

  await waitFor(() => expect(document.querySelector('.conv-row-dot')).not.toBeNull())
  const listRequests = () => (globalThis.fetch as unknown as ReturnType<typeof mock>).mock.calls
    .filter(([input]) => String(input).includes('/conversations?scope=')).length
  const before = listRequests()
  announceConversationUpdate({ id: unread.id, answered_turn: 3, last_read_turn: 3 })
  await waitFor(() => expect(document.querySelector('.conv-row-dot')).toBeNull())
  expect(listRequests()).toBe(before)
})
