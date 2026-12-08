import { afterEach, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { createElement, useState } from 'react'
import { FleetIsland } from './FleetIsland'
import { announceRun, finishAnnouncement, getIslandAnnouncement, resetAnnouncements, type AnnouncedRun } from './islandAnnouncement'
import type { FleetItem, UnreadConversation, ViewedConversation } from './types'

if (typeof document === 'undefined') GlobalRegistrator.register()

const { act, cleanup, fireEvent, render, screen, waitFor, within } = await import('@testing-library/react')

afterEach(() => {
  cleanup()
  resetAnnouncements()
})

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

function viewed(index: number, overrides: Partial<ViewedConversation> = {}): ViewedConversation {
  return {
    id: `c${index}`,
    project_id: 'p1',
    project_name: 'pupitre',
    title: `Conversation ${index}`,
    summary: `Résumé ${index}`,
    provider: 'claude',
    model: 'opus',
    answered_turn: 1,
    last_read_turn: 1,
    updated_at: minutesAgo(index),
    viewed_at: minutesAgo(index),
    ...overrides,
  }
}

const running: FleetItem = {
  id: 'turn-1', kind: 'turn', projectId: 'p1', projectName: 'pupitre', conversationId: 'c1',
  title: 'Conversation 1', provider: 'claude', model: 'opus', startedAt: minutesAgo(1), lastEvent: 'Lecture',
}

function Harness({ items = [], unread = [], recent, switchIndex = null, onOpenViewed = () => {}, onRecentRefresh = () => {}, onOpenUnread = () => {}, onOpenAnnounced, onRead }: {
  items?: FleetItem[]
  unread?: UnreadConversation[]
  recent: ViewedConversation[] | null
  switchIndex?: number | null
  onOpenViewed?: (item: ViewedConversation) => void
  onRecentRefresh?: () => void
  onOpenUnread?: (item: UnreadConversation) => void
  onOpenAnnounced?: (run: AnnouncedRun) => void
  onRead?: (item: UnreadConversation) => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [presses, setPresses] = useState(0)
  return createElement('div', null, createElement('button', {
    type: 'button',
    onClick: () => { setOpen(true); setPresses((count) => count + 1) },
  }, 'Raccourci'), createElement(FleetIsland, {
    items,
    unread,
    recent,
    open,
    shortcutPresses: presses,
    switchIndex,
    onOpenChange: setOpen,
    onRecentRefresh,
    onOpenRunning: () => {},
    onOpenUnread,
    onOpenViewed,
    onOpenAnnounced,
    onRead,
    onReadAll: async () => {},
  }))
}

const recentRows = () => within(screen.getByRole('region', { name: 'Lues récemment' })).queryAllByRole('button')
const rowTitles = () => recentRows().map((row) => row.querySelector('strong')?.textContent)
const pill = () => document.querySelector<HTMLButtonElement>('.fleet-island')!

test("sans activité, l'île reste visible et s'ouvre directement sur les lues récemment", () => {
  const opened: string[] = []
  let refreshes = 0
  render(createElement(Harness, {
    recent: [viewed(1), viewed(2), viewed(3)],
    onOpenViewed: (item) => opened.push(item.id),
    onRecentRefresh: () => { refreshes += 1 },
  }))

  fireEvent.click(screen.getByRole('button', { name: 'Activité : lues récemment' }))

  expect(screen.getByRole('tab', { name: /Lues récemment/ }).getAttribute('aria-selected')).toBe('true')
  expect(rowTitles()).toEqual(['Conversation 1', 'Conversation 2', 'Conversation 3'])
  expect(refreshes).toBe(1)

  fireEvent.click(screen.getByText('Conversation 3'))
  expect(opened).toEqual(['c3'])
  expect(screen.queryByRole('dialog')).toBeNull()
})

test("avec de l'activité, l'île s'ouvre sur l'activité et l'onglet des lues signale celles qui ont bougé", () => {
  const unread: UnreadConversation = { ...viewed(2), answered_turn: 2, last_read_turn: 1 }
  render(createElement(Harness, { items: [running], unread: [unread], recent: [viewed(1), viewed(2), viewed(3)] }))

  fireEvent.click(screen.getByRole('button', { name: 'Activité : 1 en cours, 1 à lire' }))
  expect(screen.getByRole('tab', { name: /Activité/ }).getAttribute('aria-selected')).toBe('true')
  expect(screen.getByText('En cours')).toBeTruthy()

  fireEvent.click(screen.getByRole('tab', { name: /Lues récemment/ }))
  expect(recentRows().map((row) => row.querySelector('.activity-board-viewed-state')?.textContent ?? null)).toEqual(['en cours', 'nouvelle réponse', null])
})

test("le raccourci ouvre l'activité quand un agent travaille, puis bascule à chaque appui entre les deux onglets", async () => {
  render(createElement(Harness, { items: [running], recent: [viewed(1), viewed(2)] }))
  const shortcut = screen.getByRole('button', { name: 'Raccourci' })
  const selected = () => screen.getAllByRole('tab').find((tab) => tab.getAttribute('aria-selected') === 'true')?.textContent

  fireEvent.click(shortcut)
  expect(selected()).toMatch(/^Activité/)
  await waitFor(() => expect(document.activeElement?.classList.contains('activity-card')).toBe(true))

  fireEvent.click(shortcut)
  expect(selected()).toBe('Lues récemment')
  await waitFor(() => expect(document.activeElement).toBe(recentRows()[0]!))

  fireEvent.click(shortcut)
  expect(selected()).toMatch(/^Activité/)
})

test("sans activité, le raccourci ouvre les lues récemment, focus sur la première, flèches pour descendre", async () => {
  const opened: string[] = []
  render(createElement(Harness, { recent: [viewed(1), viewed(2), viewed(3)], onOpenViewed: (item) => opened.push(item.id) }))

  fireEvent.click(screen.getByRole('button', { name: 'Raccourci' }))

  expect(screen.getByRole('tab', { name: /Lues récemment/ }).getAttribute('aria-selected')).toBe('true')
  const rows = recentRows()
  await waitFor(() => expect(document.activeElement).toBe(rows[0]!))
  fireEvent.keyDown(rows[0]!, { key: 'ArrowDown' })
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
  expect(document.activeElement).toBe(rows[2]!)
  fireEvent.keyDown(rows[2]!, { key: 'ArrowDown' })
  expect(document.activeElement).toBe(rows[2]!)
  fireEvent.keyDown(rows[2]!, { key: 'ArrowUp' })
  expect(document.activeElement).toBe(rows[1]!)

  fireEvent.click(document.activeElement!)
  expect(opened).toEqual(['c2'])
})

test("pendant Ctrl Tab, l'île affiche les lues récemment avec la cible surlignée, même fermée et en pleine activité", () => {
  const { rerender } = render(createElement(Harness, { items: [running], recent: [viewed(1), viewed(2), viewed(3)], switchIndex: 1 }))

  expect(screen.getByRole('tab', { name: /Lues récemment/ }).getAttribute('aria-selected')).toBe('true')
  expect(recentRows().map((row) => row.getAttribute('aria-current'))).toEqual([null, 'true', null])
  expect(screen.getByText(/pour ouvrir/)).toBeTruthy()

  rerender(createElement(Harness, { items: [running], recent: [viewed(1), viewed(2), viewed(3)], switchIndex: null }))
  expect(screen.queryByRole('dialog')).toBeNull()
})

test("la pilule d'un agent au travail suit la maquette : point vivant, projet, titre, durée, badge à lire, comète", () => {
  const unread: UnreadConversation = { ...viewed(2), answered_turn: 2, last_read_turn: 1 }
  render(createElement(Harness, { items: [running], unread: [unread], recent: [] }))

  expect([...pill().children].map((child) => child.getAttribute('class'))).toEqual([
    'live-dot', 'fleet-island-project', 'fleet-island-title', 'fleet-island-time', 'fleet-island-badge',
  ])
  expect(pill().querySelector('.fleet-island-project')?.textContent).toBe('pupitre')
  expect(pill().querySelector('.fleet-island-title')?.textContent).toBe('Conversation 1')
  expect(pill().querySelector('.fleet-island-badge')?.textContent).toBe('1 à lire')
  expect(pill().parentElement?.className).toBe('fleet-island-shell comet is-ink')
  expect(pill().parentElement?.querySelectorAll(':scope > .comet-ring > i, :scope > .comet-glow > i')).toHaveLength(2)
})

test("sans agent au travail, la pilule montre la dernière réponse à lire, sans comète", () => {
  const older: UnreadConversation = { ...viewed(3, { title: 'Ancienne' }), answered_turn: 2, last_read_turn: 1, updated_at: minutesAgo(30) }
  const latest: UnreadConversation = { ...viewed(4, { title: 'Récente' }), answered_turn: 2, last_read_turn: 1, updated_at: minutesAgo(2) }
  render(createElement(Harness, { unread: [older, latest], recent: [] }))

  expect(pill().getAttribute('aria-label')).toBe('Activité : 2 à lire')
  expect(pill().querySelector('.live-dot')).toBeNull()
  expect(pill().querySelector('.fleet-island-title')?.textContent).toBe('Récente')
  expect(pill().querySelector('.fleet-island-badge')?.textContent).toBe('2 à lire')
  expect(pill().parentElement?.className).toBe('fleet-island-shell')
  expect(pill().parentElement?.querySelector('.comet-ring')).toBeNull()
})

test("l'île dépliée reprend la pilule en tête et la referme, avec onglets, raccourcis et cartes", () => {
  const unread: UnreadConversation = { ...viewed(2), answered_turn: 2, last_read_turn: 1 }
  render(createElement(Harness, { items: [running], unread: [unread], recent: [] }))

  fireEvent.click(pill())
  const board = screen.getByRole('dialog', { name: 'Activité' })
  const head = within(board).getByRole('button', { name: 'Activité : 1 en cours, 1 à lire' })
  expect(head.getAttribute('aria-expanded')).toBe('true')
  expect(head.querySelector('.activity-board-chevron')).not.toBeNull()
  expect(within(board).getByRole('tab', { name: 'Activité 2' }).getAttribute('aria-selected')).toBe('true')
  expect(board.querySelector('.activity-board-shortcut')?.textContent).toBe('Ctrl Maj L')
  expect([...board.querySelectorAll('.activity-board-label')].map((label) => label.textContent)).toEqual(['En cours', 'Terminé, à lire'])
  expect(board.querySelector('.activity-card-shell')?.className).toContain('comet is-ink')
  expect(board.querySelector('.activity-card-shell > .comet-ring > i')).not.toBeNull()
  expect(board.querySelector('.activity-card-shell > .comet-glow')).toBeNull()
  expect(board.querySelector('.activity-board-foot')?.textContent).toBe('Ctrl Tab conversation précédenteCtrl maintenu pour parcourir')
  const steps = [...board.querySelectorAll<HTMLElement>('.activity-board-cascade')].map((element) => element.style.getPropertyValue('--cascade-step'))
  expect(steps).toEqual(['0', '1', '2', '3', '4', '5'])

  fireEvent.click(head)
  expect(pill().getAttribute('aria-expanded')).toBe('false')
})

test("une carte à lire s'ouvre par « Lire » et se marque lue sans l'ouvrir", async () => {
  const unread: UnreadConversation = { ...viewed(2), answered_turn: 2, last_read_turn: 1 }
  const opened: string[] = []
  const read: string[] = []
  render(createElement(Harness, {
    unread: [unread],
    recent: [],
    onOpenUnread: (item) => opened.push(item.id),
    onRead: async (item) => { read.push(item.id) },
  }))

  fireEvent.click(pill())
  fireEvent.click(screen.getByRole('button', { name: 'Marquer lu' }))
  await waitFor(() => expect(read).toEqual(['c2']))
  expect(opened).toEqual([])
  expect(screen.getByRole('dialog', { name: 'Activité' })).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Lire' }))
  expect(opened).toEqual(['c2'])
})

test("sans gestionnaire de lecture, la carte à lire ne propose que « Lire »", () => {
  const unread: UnreadConversation = { ...viewed(2), answered_turn: 2, last_read_turn: 1 }
  render(createElement(Harness, { unread: [unread], recent: [] }))

  fireEvent.click(pill())
  expect(screen.getByRole('button', { name: 'Lire' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Marquer lu' })).toBeNull()
})

function finished(index: number, overrides: Partial<AnnouncedRun> = {}): AnnouncedRun {
  return { projectId: 'p1', projectName: 'affilae-mono', conversationId: `c${index}`, title: `Veille ${index}`, kind: 'turn', outcome: 'done', ...overrides }
}

test("un tour fini s'annonce dans l'île et s'ouvre d'un clic", async () => {
  const opened: string[] = []
  render(createElement(Harness, { items: [running], recent: [], onOpenAnnounced: (run) => opened.push(run.conversationId) }))
  act(() => announceRun(finished(5)))

  const drop = await screen.findByRole('button', { name: 'affilae-mono · Veille 5' })
  expect(drop.className).toContain('is-ok')
  expect(pill().className).toContain('has-drop')
  expect(screen.getByRole('status').textContent).toBe('affilae-mono · Veille 5')

  fireEvent.click(drop)
  expect(opened).toEqual(['c5'])
  expect(getIslandAnnouncement()).toBeNull()
  expect(screen.queryByRole('button', { name: 'affilae-mono · Veille 5' })).toBeNull()
})

test("plusieurs tours finis ensemble font une seule annonce, qui ouvre l'activité", async () => {
  render(createElement(Harness, { items: [running], recent: [] }))
  act(() => {
    announceRun(finished(5))
    announceRun(finished(6, { outcome: 'error', error: 'Quota atteint' }))
    announceRun(finished(7))
  })

  const drop = await screen.findByRole('button', { name: '3 tours terminés · dont 1 en échec' })
  expect(drop.className).toContain('is-danger')
  expect(drop.getAttribute('title')).toBe('affilae-mono · Veille 5\naffilae-mono · Veille 6 (en échec)\naffilae-mono · Veille 7')

  fireEvent.click(drop)
  expect(screen.getByRole('dialog', { name: 'Activité' })).toBeTruthy()
})

test("le badge « à lire » attend la fin de l'annonce pour compter la conversation finie", async () => {
  const done: UnreadConversation = { ...viewed(1), answered_turn: 2, last_read_turn: 1 }
  const older: UnreadConversation = { ...viewed(2), answered_turn: 2, last_read_turn: 1 }
  const { rerender } = render(createElement(Harness, { items: [running], unread: [older], recent: [] }))
  expect(pill().textContent).toContain('1 à lire')

  rerender(createElement(Harness, { items: [], unread: [older, done], recent: [] }))
  act(() => announceRun(finished(1, { projectName: 'pupitre', title: 'Conversation 1' })))
  expect(pill().textContent).toContain('1 à lire')

  act(() => finishAnnouncement(getIslandAnnouncement()!.id))
  await waitFor(() => expect(pill().textContent).toContain('2 à lire'))
  expect(document.querySelector('.fleet-island-badge')?.className).toContain('is-bumped')
})

test("quand une deuxième fin rejoint l'annonce, l'ancien libellé sort par le haut et le nouveau entre", async () => {
  render(createElement(Harness, { items: [running], recent: [] }))
  act(() => announceRun(finished(5)))
  const drop = await screen.findByRole('button', { name: 'affilae-mono · Veille 5' })
  expect(drop.querySelector('.island-drop-text.is-out')).toBeNull()

  act(() => announceRun(finished(6)))
  const outgoing = drop.querySelector('.island-drop-text.is-out')
  const incoming = drop.querySelector('.island-drop-text.is-in')
  expect(outgoing?.textContent).toBe('affilae-monoVeille 5')
  expect(outgoing?.getAttribute('aria-hidden')).toBe('true')
  expect(incoming?.textContent).toBe('2 tours terminés')
  expect(drop.getAttribute('aria-label')).toBe('2 tours terminés')

  fireEvent.animationEnd(outgoing!)
  expect(drop.querySelector('.island-drop-text.is-out')).toBeNull()
})
