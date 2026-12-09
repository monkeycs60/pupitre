import { afterEach, expect, mock, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { createElement } from 'react'
import type { CodeConversationCommits, GitPushCommit } from './types'

if (typeof document === 'undefined') GlobalRegistrator.register()

const { cleanup, fireEvent, render, screen, waitFor } = await import('@testing-library/react')
const { ConversationWork } = await import('./ConversationWork')
const defaultFetch = globalThis.fetch

globalThis.IntersectionObserver = class {
  constructor(private callback: IntersectionObserverCallback) {}
  observe(target: Element) { this.callback([{ isIntersecting: true, target } as IntersectionObserverEntry], this as unknown as IntersectionObserver) }
  disconnect() {}
  unobserve() {}
  takeRecords() { return [] }
} as unknown as typeof IntersectionObserver

afterEach(() => {
  cleanup()
  globalThis.fetch = defaultFetch
})

function commit(sha: string, subject: string, authoredAt = '2026-09-12T10:00:00.000Z') {
  return { sha: sha.repeat(40), parents: [], refs: [], author: 'Clément', authoredAt, subject, conversations: [], agent: null }
}

function push(sha: string, subject: string, authoredAt = ''): GitPushCommit {
  return { sha, subject, authoredAt, parent: 'parent', remoteUrl: null, repositoryPath: '/repo/pupitre' }
}

function serve(routes: { commits?: CodeConversationCommits, pushes?: GitPushCommit[], changes?: unknown, diff?: string }, calls: string[] = []) {
  let pushes = routes.pushes ?? []
  globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    calls.push(`${method} ${url.replace(/^.*\/api/, '/api')}`)
    const ack = url.match(/\/pushes\/([^/]+)\/ack$/)
    if (ack && method === 'POST') {
      pushes = pushes.filter((item) => item.sha !== ack[1])
      return Response.json({ ok: true })
    }
    if (url.endsWith('/pushes')) return Response.json(pushes)
    if (url.endsWith('/editor') && method === 'POST') return Response.json({ changed: 3, openedFiles: 3, folders: [] })
    if (url.endsWith('/review-comments')) return Response.json([])
    if (url.endsWith('/changes')) return Response.json(routes.changes ?? { truncated: false, repositories: [] })
    if (url.includes('/git/diff?')) return Response.json({ diff: routes.diff ?? '' })
    return Response.json(routes.commits ?? { conversationId: 'c', total: 0, repositories: [], ticket: null })
  }) as unknown as typeof fetch
}

const ownCommits: CodeConversationCommits = {
  conversationId: 'conversation-1',
  total: 2,
  repositories: [{
    repositoryPath: '/repo/pupitre',
    repositoryLabel: 'pupitre',
    commits: [commit('b', 'Avatar sur les messages', '2026-09-12T11:00:00.000Z'), commit('a', 'Rapports natifs', '2026-09-12T10:00:00.000Z')],
  }],
  ticket: null,
}

/** Le libellé de la barre est découpé en morceaux que le mobile masque : on le lit en entier. */
const barLabel = (text: string) => (_content: string, element: Element | null) => (
  element?.matches('.conversation-work-toggle > strong, .conversation-work-pending') === true && element.textContent === text
)

test('tient sur une ligne repliée : commits, dépôt et pushes à relire', async () => {
  serve({ commits: ownCommits, pushes: [push('a'.repeat(40), 'Rapports natifs')] })
  render(createElement(ConversationWork, { projectId: 'p1', conversationId: 'conversation-1' }))

  expect(await screen.findByText(barLabel('2 commits sur pupitre'))).toBeTruthy()
  expect(await screen.findByText(barLabel('· 1 push à relire'))).toBeTruthy()
  const toggle = screen.getByText(barLabel('2 commits sur pupitre')).closest('button')!
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(document.querySelectorAll('.conversation-work-row')).toHaveLength(0)
  expect(document.querySelectorAll('section.conversation-work')).toHaveLength(1)
})

test('déplie une seule liste où les pushes rejoignent leurs commits', async () => {
  serve({
    commits: ownCommits,
    pushes: [push('a'.repeat(40), 'Rapports natifs'), push('c'.repeat(40), 'Push hors liste')],
  })
  render(createElement(ConversationWork, { projectId: 'p1', conversationId: 'conversation-1' }))
  fireEvent.click((await screen.findByText(barLabel('2 commits sur pupitre'))).closest('button')!)

  await screen.findByText('Push hors liste')
  const rows = [...document.querySelectorAll('.conversation-work-row')]
  expect(rows.map((row) => row.querySelector('.conversation-work-subject')?.textContent)).toEqual(['Avatar sur les messages', 'Rapports natifs', 'Push hors liste'])
  expect(rows.map((row) => row.classList.contains('is-pending'))).toEqual([false, true, true])
  expect(screen.getAllByRole('button', { name: /^Acquitter le push/ })).toHaveLength(2)
  expect(screen.getByRole('button', { name: 'Tout acquitter' })).toBeTruthy()
})

test('acquitte un push sans toucher aux autres, puis tous d’un coup', async () => {
  const calls: string[] = []
  serve({ pushes: [push('aaaaaaaa', 'premier'), push('bbbbbbbb', 'second'), push('cccccccc', 'troisième')] }, calls)
  render(createElement(ConversationWork, { projectId: 'p1', conversationId: 'conversation-1' }))

  fireEvent.click((await screen.findByText(barLabel('3 pushes à relire'))).closest('button')!)
  fireEvent.click(await screen.findByRole('button', { name: 'Acquitter le push premier' }))
  await waitFor(() => expect(screen.queryByText('premier')).toBeNull())
  expect(screen.getByText('second')).toBeTruthy()
  expect(calls).toContain('POST /api/conversations/conversation-1/pushes/aaaaaaaa/ack')

  fireEvent.click(screen.getByRole('button', { name: 'Tout acquitter' }))
  await waitFor(() => expect(document.querySelector('.conversation-work')).toBeNull())
})

test('déplie le diff d’un push sous sa ligne, puis le replie', async () => {
  serve({
    pushes: [push('aaaaaaaa', 'premier'), push('bbbbbbbb', 'second')],
    diff: [
      'diff --git a/lib/a.js b/lib/a.js', '--- a/lib/a.js', '+++ b/lib/a.js', '@@ -1,2 +1,2 @@', ' const a = 1', '-const b = 2', '+const b = 3',
      'diff --git a/lib/new.js b/lib/new.js', 'new file mode 100644', '--- /dev/null', '+++ b/lib/new.js', '@@ -0,0 +1 @@', '+export {}',
    ].join('\n'),
  })
  render(createElement(ConversationWork, { projectId: 'p1', conversationId: 'conversation-1' }))
  fireEvent.click((await screen.findByText(barLabel('2 pushes à relire'))).closest('button')!)
  fireEvent.click((await screen.findByText('premier')).closest('button')!)

  await screen.findByText('lib/new.js')
  const rows = [...document.querySelectorAll('.conversation-work-row')]
  const view = document.querySelector('.changes-view')!
  expect(rows[0]!.compareDocumentPosition(view) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(view.compareDocumentPosition(rows[1]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect([...view.querySelectorAll('.changes-file-path')].map((path) => path.textContent)).toEqual(['lib/a.js', 'lib/new.js'])

  fireEvent.click(screen.getByText('Masquer le diff').closest('button')!)
  expect(document.querySelector('.changes-view')).toBeNull()
})

test('sans commit propre, montre le travail du ticket et qui l’a commité', async () => {
  serve({
    commits: {
      conversationId: 'reader',
      total: 0,
      repositories: [],
      ticket: {
        key: 'TECH-24128',
        branchCommits: 177,
        total: 21,
        repositories: [
          { repositoryPath: '/mono/apps/hapigator', repositoryLabel: 'apps/hapigator', commits: [commit('a', 'migration'), commit('b', 'reprise')] },
          { repositoryPath: '/mono/apps/reactor', repositoryLabel: 'apps/reactor', commits: [commit('c', 'écran')] },
        ],
        conversations: [{ id: 'worker', title: 'Script migration Match AI', commits: 21 }],
      },
    },
  })
  render(createElement(ConversationWork, { projectId: 'p1', conversationId: 'reader' }))

  expect(await screen.findByText('TECH-24128 : 177 commits, dont 21 reliés à des conversations')).toBeTruthy()
  expect(screen.getByText('Commité par Script migration Match AI')).toBeTruthy()
  expect(screen.getByRole('region', { name: 'Travail du ticket' })).toBeTruthy()
  fireEvent.click(screen.getByText('TECH-24128 : 177 commits, dont 21 reliés à des conversations').closest('button')!)
  expect([...document.querySelectorAll('.conversation-work-repo')].map((repo) => repo.textContent)).toEqual(['hapigator', 'hapigator', 'reactor'])
})

test('reste invisible tant que ni la conversation, ni son ticket, ni un push n’ont rien à montrer', async () => {
  serve({ commits: { conversationId: 'c', total: 0, repositories: [], ticket: { key: 'TECH-1', branchCommits: 0, total: 0, repositories: [], conversations: [] } } })
  const { container } = render(createElement(ConversationWork, { projectId: 'p1', conversationId: 'c' }))
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(container.innerHTML).toBe('')
})

test('ouvre le worktree dans VS Code avec les fichiers modifiés', async () => {
  const calls: string[] = []
  serve({ commits: ownCommits }, calls)
  render(createElement(ConversationWork, { projectId: 'p1', conversationId: 'conversation-1' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Ouvrir dans VS Code' }))
  await waitFor(() => expect(calls).toContain('POST /api/conversations/conversation-1/editor'))
})

test('ouvre les changements et y dépose la relecture dans le composer', async () => {
  const changes = {
    truncated: false,
    repositories: [{
      repositoryLabel: 'hapigator', worktreePath: '/w/hapigator-t1', branch: 'feature/T-1', kind: 'commits', commits: 1, title: null,
      files: [{
        path: 'lib/gate.js', previousPath: null, status: 'modified', added: 1, removed: 1, binary: false, generated: false, truncated: false,
        absolutePath: '/w/hapigator-t1/lib/gate.js', firstLine: 2,
        diff: 'diff --git a/lib/gate.js b/lib/gate.js\n--- a/lib/gate.js\n+++ b/lib/gate.js\n@@ -1,2 +1,2 @@\n const a = 1\n-const b = 2\n+const b = 3',
      }],
    }],
  }
  serve({ commits: ownCommits, changes })
  render(createElement(ConversationWork, { projectId: 'p1', conversationId: 'conversation-1', onSendReview: () => {} }))

  const button = await screen.findByRole('button', { name: 'Changements' })
  fireEvent.click(button)
  expect(button.getAttribute('aria-expanded')).toBe('true')
  expect(await screen.findByText('1 fichier modifié')).toBeTruthy()
  await waitFor(() => expect([...document.querySelectorAll('.changes-diff-line')].map((line) => line.className.replace('changes-diff-line is-', ''))).toEqual(['context', 'deletion', 'addition']))
  expect(screen.getByText('feature/T-1')).toBeTruthy()

  fireEvent.click(button)
  expect(document.querySelector('.conversation-work-changes')).toBeNull()
})

test('se recharge dès la fin du tour, sans attendre le prochain relevé', async () => {
  let commits: ReturnType<typeof commit>[] = []
  globalThis.fetch = mock(async (input: RequestInfo | URL) => String(input).endsWith('/pushes') ? Response.json([]) : Response.json({
    conversationId: 'conversation-1',
    total: commits.length,
    repositories: commits.length > 0 ? [{ repositoryPath: '/repo', repositoryLabel: 'repo', commits }] : [],
    ticket: null,
  } satisfies CodeConversationCommits)) as unknown as typeof fetch

  const view = render(createElement(ConversationWork, { projectId: 'p1', conversationId: 'conversation-1', turnRunning: true }))
  await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(2))
  expect(screen.queryByText(barLabel('1 commit sur repo'))).toBeNull()

  commits = [commit('d', 'option --version')]
  view.rerender(createElement(ConversationWork, { projectId: 'p1', conversationId: 'conversation-1', turnRunning: false }))

  expect(await screen.findByText(barLabel('1 commit sur repo'))).toBeTruthy()
})
