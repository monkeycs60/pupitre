import { afterEach, expect, mock, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { Conversation, Project } from './types'

if (typeof document === 'undefined') GlobalRegistrator.register()

const { cleanup, fireEvent, render, screen, waitFor } = await import('@testing-library/react')
const { ConversationHeader } = await import('./ConversationHeader')
const { ToastHost } = await import('./ToastHost')
const { archiveWithUndo } = await import('./archiveToast')
const { clearToasts } = await import('./toasts')

const defaultFetch = globalThis.fetch
afterEach(() => {
  cleanup()
  clearToasts()
  globalThis.fetch = defaultFetch
})

const project = { id: 'pupitre', name: 'pupitre', path: '/workspace/pupitre' } as Project
const conversation = {
  id: 'c1',
  project_id: project.id,
  title: 'Gel du sidecar en fin de tour',
  provider: 'claude',
  model: 'opus-5.5',
  worktree_path: null,
  ticket_id: null,
  archived: false,
  deleted_at: null,
  updated_at: '2026-10-28T11:03:53.730Z',
} as unknown as Conversation

function renderHeader(shown: Conversation, onArchive?: () => void) {
  return render(
    <ConversationHeader
      project={project}
      conversation={shown}
      ticketLinks={new Map()}
      threadTools={null}
      onOpenAppearance={() => {}}
      onArchive={onArchive}
      onUnarchive={() => {}}
    />,
  )
}

test('l’icône Archiver suit l’éditeur, archive la conversation ouverte et « Annuler » la rouvre', async () => {
  const bodies: unknown[] = []
  globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === `/api/conversations/${conversation.id}/archive` && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { archived: boolean }
      bodies.push(body)
      return Response.json({ ...conversation, archived: body.archived })
    }
    return new Response('[]', { status: 404 })
  }) as unknown as typeof fetch
  const onArchived = mock(() => {})
  const onRestored = mock(() => {})
  render(<ToastHost />)
  renderHeader(conversation, () => void archiveWithUndo(conversation, { onArchived, onRestored }))

  const button = screen.getByRole('button', { name: 'Archiver la conversation' })
  expect(button.previousElementSibling?.classList.contains('editor-button')).toBe(true)
  expect(button.closest('.header-action-group')).not.toBeNull()
  fireEvent.click(button)
  await waitFor(() => expect(onArchived).toHaveBeenCalledWith(expect.objectContaining({ id: conversation.id, archived: true })))
  expect(screen.getAllByText('Conversation archivée').length).toBeGreaterThan(0)

  fireEvent.click((await screen.findAllByRole('button', { name: 'Annuler' })).at(-1)!)
  await waitFor(() => expect(onRestored).toHaveBeenCalledWith(expect.objectContaining({ id: conversation.id, archived: false })))
  expect(bodies).toEqual([{ archived: true }, { archived: false }])
})

test('une conversation déjà archivée montre « Désarchiver » à la place de l’icône', () => {
  globalThis.fetch = mock(async () => new Response('[]', { status: 404 })) as unknown as typeof fetch
  renderHeader({ ...conversation, archived: true }, () => {})

  expect(screen.queryByRole('button', { name: 'Archiver la conversation' })).toBeNull()
  expect(screen.getByRole('button', { name: /Désarchiver/ })).toBeTruthy()
})

test('au repos, la ligne d’état donne le modèle, l’ancienneté et les tours ; en cours, la durée du tour la remplace', () => {
  globalThis.fetch = mock(async () => new Response('[]', { status: 404 })) as unknown as typeof fetch
  const shown = { ...conversation, answered_turn: 3, effort: 'xhigh', updated_at: new Date(Date.now() - 2 * 3_600_000 - 60_000).toISOString() } as Conversation
  const header = (liveSince: string | null) => (
    <ConversationHeader
      project={project}
      conversation={shown}
      ticketLinks={new Map()}
      threadTools={{ assetCount: 0, openAssets: () => {}, openSearch: () => {}, liveSince }}
      onOpenAppearance={() => {}}
      onUnarchive={() => {}}
    />
  )
  const { container, rerender } = render(header(null))
  const meta = container.querySelector('.conversation-meta')!
  expect(meta.querySelector('.conversation-meta-chip')?.textContent).toContain('xhigh')
  expect(meta.textContent).toContain('il y a 2 h')
  expect(meta.textContent).toContain('3 tours')
  expect(meta.querySelector('.conversation-meta-live')).toBeNull()

  rerender(header(new Date(Date.now() - 9 * 60_000 - 20_000).toISOString()))
  expect(meta.querySelector('.conversation-meta-live')?.textContent).toBe('En cours · 9 min')
  expect(meta.textContent).not.toContain('tours')
})
