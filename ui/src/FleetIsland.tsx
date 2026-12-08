import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { CometLayers } from './CometLayers'
import type { FleetItem, UnreadConversation, ViewedConversation } from './types'
import { ProviderMark } from './ProviderMark'
import { useNow } from './useNow'
import { useLiveFleetItems } from './useFleet'
import { useWindowActive } from './idleLoops'
import { morphFromTrigger } from './morph'
import { formatShortDuration } from './formatActiveDuration'
import { toolPresentation, type ToolCategory, type ToolPresentation } from './toolPresentation'
import { Icon, type IconName } from './Icon'
import { IslandDrop } from './IslandDrop'
import { summarizeAnnouncement, useIslandAnnouncement, type AnnouncedRun, type IslandAnnouncement } from './islandAnnouncement'

const KIND_LABELS: Record<FleetItem['kind'], string> = {
  turn: 'Tour',
  subtask: 'Agent délégué',
  routine: 'Routine',
}

const TOOL_ICONS: Record<ToolCategory, IconName> = {
  command: 'terminal',
  read: 'file',
  search: 'search',
  edit: 'code',
  web: 'external',
  agent: 'orchestrate',
  other: 'bolt',
}

const BOARD_MIN_WIDTH = 480
const BOARD_PILL_INSET = 30
const BOARD_HEAD_HEIGHT = 36
const BOARD_MARGIN = 8
const CASCADE_STEPS = 8

type BoardTab = 'activity' | 'viewed'

function since(value: string, now: number): string {
  const at = Date.parse(value)
  return Number.isNaN(at) ? '' : formatShortDuration(now - at)
}

function toolLine(item: FleetItem): ToolPresentation | null {
  if (!item.lastTool) return null
  return toolPresentation({ kind: 'tool', id: item.id, toolId: item.id, toolName: item.lastTool.toolName, input: item.lastTool.input, images: [] })
}

function latestOf(unread: UnreadConversation[]): UnreadConversation | undefined {
  return unread.reduce<UnreadConversation | undefined>(
    (latest, item) => latest === undefined || item.updated_at > latest.updated_at ? item : latest,
    undefined,
  )
}

function activityLabel(running: number, unread: number): string {
  const parts = [running > 0 ? `${running} en cours` : null, unread > 0 ? `${unread} à lire` : null].filter(Boolean)
  return `Activité : ${parts.length > 0 ? parts.join(', ') : 'lues récemment'}`
}

function moveRowFocus(root: HTMLElement | null, event: ReactKeyboardEvent) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  const rows = [...root?.querySelectorAll<HTMLButtonElement>('.activity-board-target') ?? []]
  if (rows.length === 0) return
  event.preventDefault()
  const index = rows.indexOf(document.activeElement as HTMLButtonElement)
  const next = event.key === 'ArrowDown'
    ? (index < 0 ? 0 : Math.min(index + 1, rows.length - 1))
    : (index < 0 ? rows.length - 1 : Math.max(index - 1, 0))
  rows[next]!.focus()
}

const UNREAD_PING_MS = 15_000
const UNREAD_BUMP_MS = 1_500
const DEPARTURE_HOLD_MS = 2_000
const DEPARTURE_MEMORY_MS = 60_000

/**
 * La liste « à lire » se rafraîchit souvent avant que l'annonce du tour fini
 * n'arrive : sans cette retenue, le badge compterait la conversation avant
 * que la goutte de l'île l'atteigne.
 */
function useHeldFromBadge(items: FleetItem[], unread: UnreadConversation[], announcement: IslandAnnouncement | null, now: number): Set<string> {
  const runningKey = items.map((item) => item.conversationId).join('|')
  const unreadKey = unread.map((item) => item.id).join('|')
  const announcedKey = announcement?.runs.map((run) => run.conversationId).join('|') ?? ''
  const [tracked, setTracked] = useState({ running: runningKey, unread: unreadKey, announced: announcedKey, at: {} as Record<string, number> })
  if (tracked.running !== runningKey || tracked.unread !== unreadKey || tracked.announced !== announcedKey) {
    const stamp = Date.now()
    const at = Object.fromEntries(Object.entries(tracked.at).filter(([, when]) => stamp - when < DEPARTURE_MEMORY_MS))
    const still = new Set(items.map((item) => item.conversationId))
    const unreadBefore = new Set(tracked.unread.split('|'))
    for (const id of tracked.running.split('|')) {
      if (!id || still.has(id)) continue
      if (unreadBefore.has(id)) delete at[id]
      else at[id] = stamp
    }
    const announcedNow = new Set(announcedKey.split('|'))
    for (const id of tracked.announced.split('|')) {
      if (id && !announcedNow.has(id)) delete at[id]
    }
    setTracked({ running: runningKey, unread: unreadKey, announced: announcedKey, at })
  }
  const announced = new Set(announcedKey.split('|'))
  return new Set(Object.entries(tracked.at)
    .filter(([id, when]) => announced.has(id) || now - when < DEPARTURE_HOLD_MS)
    .map(([id]) => id))
}

export function FleetIsland({ items: fleetItems, unread, recent, recentError = false, open, shortcutPresses = 0, switchIndex = null, onOpenChange, onRecentRefresh, onOpenRunning, onOpenUnread, onOpenViewed, onOpenAnnounced, onRead, onReadAll }: {
  items: FleetItem[]
  unread: UnreadConversation[]
  recent: ViewedConversation[] | null
  recentError?: boolean
  open: boolean
  shortcutPresses?: number
  switchIndex?: number | null
  onOpenChange: (open: boolean) => void
  onRecentRefresh?: () => void
  onOpenRunning: (item: FleetItem) => void
  onOpenUnread: (item: UnreadConversation) => void
  onOpenViewed: (item: ViewedConversation) => void
  onOpenAnnounced?: (run: AnnouncedRun) => void
  onRead?: (item: UnreadConversation) => Promise<void>
  onReadAll: () => Promise<void>
}) {
  const items = useLiveFleetItems(fleetItems)
  const [readingAll, setReadingAll] = useState(false)
  const [readingId, setReadingId] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const pillRef = useRef<HTMLButtonElement>(null)
  const [position, setPosition] = useState<CSSProperties | null>(null)
  const [chosenTab, setChosenTab] = useState<BoardTab>('activity')
  const [seen, setSeen] = useState({ open, presses: shortcutPresses })
  const [focusFirstRow, setFocusFirstRow] = useState(false)
  const now = useNow(1000)
  const windowActive = useWindowActive()
  const announcement = useIslandAnnouncement()
  const held = useHeldFromBadge(items, unread, announcement, now)
  const badgeCount = unread.filter((item) => !held.has(item.id)).length
  const [unreadSeen, setUnreadSeen] = useState({ count: badgeCount, bumps: 0, bumpedAt: -Infinity })
  if (unreadSeen.count !== badgeCount) {
    setUnreadSeen(badgeCount > unreadSeen.count
      ? { count: badgeCount, bumps: unreadSeen.bumps + 1, bumpedAt: Date.now() }
      : { ...unreadSeen, count: badgeCount })
  }
  const bumped = now - unreadSeen.bumpedAt < UNREAD_BUMP_MS
  const lead = items[0]
  const latestUnread = lead ? undefined : latestOf(unread)
  const busy = items.length > 0 || unread.length > 0
  const switching = switchIndex !== null
  const boardOpen = open || switching
  const tab = switching ? 'viewed' : chosenTab
  const label = activityLabel(items.length, unread.length)

  if (seen.open !== open || seen.presses !== shortcutPresses) {
    const pressed = seen.presses !== shortcutPresses
    setSeen({ open, presses: shortcutPresses })
    if (open && !seen.open) {
      setChosenTab(busy ? 'activity' : 'viewed')
      setFocusFirstRow(pressed)
    } else if (open && pressed) {
      setChosenTab(chosenTab === 'activity' ? 'viewed' : 'activity')
      setFocusFirstRow(true)
    }
  }

  const boardRef = useRef<HTMLDivElement>(null)
  const [boardWasOpen, setBoardWasOpen] = useState(boardOpen)
  const [boardClosing, setBoardClosing] = useState(false)
  if (boardWasOpen !== boardOpen) {
    setBoardWasOpen(boardOpen)
    setBoardClosing(!boardOpen && position !== null)
  }
  const boardShown = (boardOpen || boardClosing) && position !== null

  useLayoutEffect(() => {
    const board = boardRef.current
    const pill = pillRef.current
    if (!board || !pill || !boardShown) return
    const animation = morphFromTrigger(board, pill, boardClosing ? 'out' : 'in', 0.5, false)
    if (boardClosing) {
      const close = () => {
        setBoardClosing(false)
        setPosition(null)
      }
      if (!animation) close()
      else animation.finished.then(close, () => {})
    }
    return () => animation?.cancel()
  }, [boardShown, boardClosing])

  useLayoutEffect(() => {
    if (!boardOpen) return
    if (pillRef.current === null) return setPosition(null)
    const box = pillRef.current.getBoundingClientRect()
    const width = Math.min(Math.max(BOARD_MIN_WIDTH, box.width + 2 * BOARD_PILL_INSET), window.innerWidth - 2 * BOARD_MARGIN)
    const centered = box.left + box.width / 2 - width / 2
    const top = Math.round(box.top + box.height / 2 - BOARD_HEAD_HEIGHT / 2)
    setPosition({
      left: Math.max(BOARD_MARGIN, Math.min(centered, window.innerWidth - width - BOARD_MARGIN)),
      top,
      width,
      '--activity-board-max-height': `${window.innerHeight - top - 2 * BOARD_MARGIN}px`,
    } as CSSProperties)
  }, [boardOpen, busy])

  useEffect(() => {
    if (boardOpen && tab === 'viewed') onRecentRefresh?.()
  }, [boardOpen, tab, onRecentRefresh])

  useEffect(() => {
    if (!open || !focusFirstRow) return
    const root = rootRef.current
    const loading = tab === 'viewed' && recent === null
    const target = root?.querySelector<HTMLButtonElement>('.activity-board-target')
      ?? (loading ? null : root?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]'))
    if (!target) return
    setFocusFirstRow(false)
    target.focus()
  }, [open, focusFirstRow, position, recent, tab])

  useEffect(() => {
    if (!open) return
    function handlePointer(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) onOpenChange(false)
    }
    function handleKey(event: KeyboardEvent) {
      if (event.key === 'Escape') onOpenChange(false)
    }
    document.addEventListener('pointerdown', handlePointer)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('pointerdown', handlePointer)
      document.removeEventListener('keydown', handleKey)
    }
  }, [open, onOpenChange])

  const runningIds = new Set(items.map((item) => item.conversationId))
  const unreadIds = new Set(unread.map((item) => item.id))
  let cascadeStep = 0
  const cascade = () => ({ '--cascade-step': Math.min(cascadeStep++, CASCADE_STEPS) } as CSSProperties)

  const summary: ReactNode = (
    <>
      {lead ? <span className="live-dot" aria-hidden="true" /> : null}
      {lead || latestUnread ? (
        <>
          <span className="fleet-island-project">{lead?.projectName ?? latestUnread?.project_name}</span>
          <span className="fleet-island-title">{lead?.title ?? latestUnread?.title}</span>
        </>
      ) : (
        <>
          <Icon name="history" size={14} className="fleet-island-history" />
          <span className="fleet-island-title">Lues récemment</span>
        </>
      )}
      {lead ? <span className="fleet-island-time">{since(lead.startedAt, now)}</span> : null}
      {items.length > 1 ? <span className="fleet-island-more" title={`${items.length} en cours`}>+{items.length - 1}</span> : null}
      {badgeCount > 0 ? (
        <span key={`unread-${unreadSeen.bumps}`} className={`fleet-island-badge${bumped ? ' is-bumped' : ''}`}>
          <i aria-hidden="true" />
          {badgeCount} à lire
          {windowActive ? <span className="fleet-island-ping" key={Math.floor(now / UNREAD_PING_MS)} aria-hidden="true" /> : null}
        </span>
      ) : null}
    </>
  )

  function openAnnouncement(opened: IslandAnnouncement) {
    const [single] = opened.runs
    if (opened.runs.length === 1 && single && onOpenAnnounced) onOpenAnnounced(single)
    else onOpenChange(true)
  }

  const dropShown = announcement !== null && !announcement.leaving
  const announcementSummary = announcement ? summarizeAnnouncement(announcement.runs) : null

  function readOne(item: UnreadConversation) {
    if (!onRead) return
    setReadingId(item.id)
    void onRead(item).finally(() => setReadingId(null))
  }

  return (
    <div className="fleet-island-wrap" ref={rootRef} onKeyDown={open && !switching ? (event) => moveRowFocus(rootRef.current, event) : undefined}>
      <span className={`fleet-island-shell${boardShown ? ' is-covered' : lead ? ' comet is-ink' : ''}`}>
        {!boardShown && lead ? <CometLayers glow /> : null}
        <button
          ref={pillRef}
          type="button"
          className={`fleet-island${lead ? ' is-running' : latestUnread ? ' is-unread' : ' is-quiet'}${dropShown ? ' has-drop' : ''}`}
          onClick={() => onOpenChange(!open)}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label={label}
          title="Activité : en cours, à lire et lues récemment (Ctrl Maj L, puis Ctrl Maj L pour changer d'onglet) · Ctrl Tab : conversation précédente, Ctrl maintenu pour parcourir"
        >
          {summary}
        </button>
        {announcement ? (
          <IslandDrop key={announcement.id} announcement={announcement} pillRef={pillRef} hidden={boardShown} onOpen={openAnnouncement} />
        ) : null}
      </span>
      <span className="sr-only" role="status">
        {announcementSummary ? [announcementSummary.lead, announcementSummary.detail, announcementSummary.word].filter(Boolean).join(' · ') : ''}
      </span>
      {boardShown ? (
        <div className="activity-board-frame" style={position ?? undefined}>
          <div ref={boardRef} className={`activity-board${boardClosing ? ' is-closing' : ''}`} role="dialog" aria-label="Activité">
            <button type="button" className="activity-board-head" aria-expanded="true" aria-label={label} onClick={() => onOpenChange(false)}>
              {summary}
              <Icon name="chevron-up" size={14} className="activity-board-chevron" />
            </button>
            <div className="activity-board-bar activity-board-cascade" style={cascade()}>
              <div className="activity-board-tabs" role="tablist" aria-label="Afficher">
                <button type="button" role="tab" aria-selected={tab === 'activity'} onClick={() => setChosenTab('activity')}>
                  Activité{busy ? <> <span>{items.length + unread.length}</span></> : null}
                </button>
                <button type="button" role="tab" aria-selected={tab === 'viewed'} onClick={() => setChosenTab('viewed')}>
                  Lues récemment
                </button>
              </div>
              <kbd className="activity-board-shortcut" title="Passer d'un onglet à l'autre">Ctrl Maj L</kbd>
            </div>
            <div className="activity-board-scroll">
              {tab === 'viewed' ? (
                <section className="activity-board-recent" aria-label="Lues récemment">
                  {recent === null ? <p className="activity-board-empty activity-board-cascade" style={cascade()}>{recentError ? 'Historique indisponible.' : 'Chargement…'}</p>
                    : recent.length === 0 ? <p className="activity-board-empty activity-board-cascade" style={cascade()}>Aucune autre conversation lue.</p>
                    : recent.map((item, index) => (
                      <button
                        key={item.id}
                        type="button"
                        className={`activity-recent activity-board-target activity-board-cascade${index === switchIndex ? ' is-switch-target' : ''}`}
                        style={cascade()}
                        aria-current={index === switchIndex ? 'true' : undefined}
                        onClick={() => { onOpenChange(false); onOpenViewed(item) }}
                      >
                        <ProviderMark provider={item.provider} className="activity-recent-provider" />
                        <span className="activity-recent-text">
                          <strong>{item.title}</strong>
                          <span className="activity-recent-meta">
                            {item.project_name ? <span className="activity-recent-project">{item.project_name}</span> : null}
                            {runningIds.has(item.id) ? <span className="activity-board-viewed-state is-running">en cours</span>
                              : unreadIds.has(item.id) ? <span className="activity-board-viewed-state is-unread">nouvelle réponse</span> : null}
                            {item.summary && item.summary !== item.title ? <> · {item.summary}</> : null}
                          </span>
                        </span>
                        <span className="activity-recent-time">il y a {since(item.viewed_at, now)}</span>
                      </button>
                    ))}
                </section>
              ) : (
                <>
                  <div className="activity-board-label is-running activity-board-cascade" style={cascade()}>
                    <span className="live-dot" aria-hidden="true" />
                    En cours
                  </div>
                  {items.length === 0 ? <p className="activity-board-empty activity-board-cascade" style={cascade()}>Aucun agent ne travaille.</p> : items.map((item) => {
                    const tool = toolLine(item)
                    return (
                      <div key={item.id} className="activity-card-shell comet is-ink activity-board-cascade" style={cascade()}>
                        <CometLayers />
                        <button type="button" className="activity-card is-running activity-board-target" onClick={() => { onOpenChange(false); onOpenRunning(item) }}>
                          <span className="activity-card-meta">
                            <span className="activity-card-project">{item.projectName}</span>
                            <ProviderMark provider={item.provider} className="activity-card-provider" />
                            <span className="activity-card-time">{since(item.startedAt, now)}</span>
                          </span>
                          <span className="activity-card-title">{item.title}</span>
                          <span className="activity-card-tool" title={tool?.detail}>
                            <Icon name={tool ? TOOL_ICONS[tool.category] : 'terminal'} size={14} />
                            <span className="activity-card-tool-text">
                              {tool ? <>{tool.label}{tool.detail ? <span className="activity-card-tool-detail">{tool.detail}</span> : null}</>
                                : `${KIND_LABELS[item.kind]} · ${item.lastEvent}`}
                            </span>
                          </span>
                        </button>
                      </div>
                    )
                  })}
                  <div className="activity-board-label is-unread activity-board-cascade" style={cascade()}>
                    <i className="activity-board-dot" aria-hidden="true" />
                    Terminé, à lire
                    {unread.length > 1 ? (
                      <button type="button" className="activity-board-read-all" disabled={readingAll} onClick={() => {
                        setReadingAll(true)
                        void onReadAll().finally(() => setReadingAll(false))
                      }}>Tout marquer comme lu</button>
                    ) : null}
                  </div>
                  {unread.length === 0 ? <p className="activity-board-empty activity-board-cascade" style={cascade()}>Tout est lu.</p> : unread.map((item) => (
                    <article key={item.id} className="activity-card is-unread activity-board-cascade" style={cascade()}>
                      <span className="activity-card-meta">
                        <span className="activity-card-project">{item.project_name}</span>
                        <ProviderMark provider={item.provider} className="activity-card-provider" />
                        <span className="activity-card-time">il y a {since(item.updated_at, now)}</span>
                      </span>
                      <button type="button" className="activity-card-title activity-board-target" onClick={() => { onOpenChange(false); onOpenUnread(item) }}>
                        {item.title}
                      </button>
                      {item.summary ? <p className="activity-card-summary">{item.summary}</p> : null}
                      <div className="activity-card-actions">
                        <button type="button" className="activity-card-open" onClick={() => { onOpenChange(false); onOpenUnread(item) }}>Lire</button>
                        {onRead ? (
                          <button type="button" className="activity-card-dismiss" disabled={readingId === item.id} onClick={() => readOne(item)}>Marquer lu</button>
                        ) : null}
                      </div>
                    </article>
                  ))}
                </>
              )}
            </div>
            {switching ? (
              <p className="activity-board-foot activity-board-cascade" style={cascade()}>
                <span><kbd>Tab</kbd> suivante · relâcher <kbd>Ctrl</kbd> pour ouvrir · <kbd>Échap</kbd> annuler</span>
              </p>
            ) : (
              <p className="activity-board-foot activity-board-cascade" style={cascade()}>
                <span><kbd>Ctrl Tab</kbd> conversation précédente</span>
                <span>Ctrl maintenu pour parcourir</span>
              </p>
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}
