import {
  type CSSProperties,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { EventStream } from './EventStream'
import { usePendingSideQuestionEvents } from './sideQuestions'
import { track } from './analytics'
import { useGroupedEvents } from './useGroupedEvents'
import { retryCountdownSeconds } from './backoff'
import { Lightbox } from './Lightbox'
import { isVoiceProject, VoiceAgentCards } from './VoiceAgentCards'
import { callConversationId, useVoiceCall } from './voiceCall'
import { VoiceCallBar } from './VoiceCallBar'
import { VoiceSetup } from './VoiceSetup'
import { Composer, providerCanSteer } from './Composer'
import type { ConversationConfig } from './ConfigPanel'
import { modelLabel } from './modelOptions'
import { createSessionSummary, createTestInventory, listDocuments } from './api'
import type { ComposerAction } from './ComposerPalette'
import type {
  AppEvent,
  Attachment,
  Conversation,
  ConversationContinuation,
  Project,
  QuotaSnapshot,
  SubtaskStatus,
} from './types'
import { ContextGauge } from './ContextGauge'
import type { ConnectionState } from './useConversationEvents'
import { useNow } from './useNow'
import { appendDebriefQuestionPrompt } from './debriefQuestion'
import type { DebriefBlock } from './groupEvents'
import { ActionSendContext, TaskSelectionContext, TaskStashContext, TaskToggleContext, stashKey } from './taskToggle'
import type { StashState, TaskAction, TaskStash } from './taskToggle'
import { addConversationTodo } from './todos'
import { parseSlashDirective } from './slashDirective'
import { toggleAction, withTaskActions } from './taskDraft'
import { newConversationDraftStorageKey } from './conversationDraft'
import { ThreadSearch } from './ThreadSearch'
import { sentMessages } from './composerHistory'
import { ConversationWork } from './ConversationWork'
import { collectConversationAssets } from './conversationAssets'
import type { TodoFinish, TodoItem } from './todos'
import { ConversationAssetsDrawer } from './ConversationAssetsDrawer'
import { readingZoomShortcut, setReadingZoom, stepReadingZoom, useReadingPrefs } from './readingPrefs'
import { Icon } from './Icon'

/** Outils du fil pilotés depuis le head : pièces jointes et recherche. */
export interface ThreadTools {
  assetCount: number
  openAssets: () => void
  openSearch: () => void
  /** Début du tour en cours (ISO, vide si inconnu) ; null au repos. */
  liveSince: string | null
}

interface ChatProps {
  /** Tâches suggérées par la récolte à partir de cette conversation. */
  todoMode?: boolean
  onTodoModeChange?: (todoMode: boolean) => void
  onTodoCreated?: (todo: TodoItem) => void
  editingTodoId?: string | null
  initialFinish?: TodoFinish
  /** Événement à faire défiler et surligner à l’ouverture (retour depuis un fichier partagé). */
  focusEventId?: number | null
  /**
   * Passages trouvés par Jarvis : surlignés jusqu'à ce que l'utilisateur ferme la barre.
   * Chaque nouveau tableau recentre le fil sur le premier passage : un tableau recréé à chaque rendu le recentre à chaque frappe.
   */
  highlightEventIds?: number[] | null
  onClearHighlight?: () => void
  events: AppEvent[]
  connection: ConnectionState
  retryAt: number | null
  conversation: Conversation | null
  project: Project
  quotas: QuotaSnapshot
  onConversationCreated: (conversation: Conversation) => void
  onMessageSent?: () => void
  onOpenConversation: (projectId: string, conversationId: string) => void
  onConversationRead?: () => void
  /** Nombre de sous-tâches en cours dans ce fil (indicateur sidebar). */
  onRunningSubtasksChange?: (count: number) => void
  /** Publie les outils du fil pour que le head de la conversation les porte. */
  onThreadToolsChange?: (tools: ThreadTools | null) => void
  initialMessage?: string
  initialAttachments?: Attachment[]
  initialConfig?: Partial<ConversationConfig>
  ticketId?: string | null
  continuation?: ConversationContinuation | null
  originType?: 'sentry' | 'problem' | null
  originKey?: string | null
  problemPlanIndex?: number | null
  problemIds?: string[]
  problemPlanIndices?: Record<string, number[]>
  missionTitle?: string
  onHandoff: () => void
  onSwitchModel: () => void
}

interface LightboxImage {
  src: string
  alt: string
}

function readDraft(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function contentOffset(viewport: HTMLElement, element: Element): number {
  return element.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop
}

const READABLE_SELECTOR = 'p, li, pre, tr, h1, h2, h3, h4, blockquote, .tool-activity, .tool-activity-summary, .turn-meta'

type ReadingPosition = { eventId: number; rowOffset: number; text: string | null; textOffset: number }

const readingPositions = new Map<string, ReadingPosition>()

function eventRows(viewport: HTMLElement): HTMLElement[] {
  return [...viewport.querySelectorAll<HTMLElement>('[data-event-id]')]
    .filter((row) => Number.isFinite(Number(row.dataset.eventId)))
}

function readableText(element: Element): string {
  return (element.textContent ?? '').trim().slice(0, 120)
}

function readingPositionOf(viewport: HTMLElement): ReadingPosition | null {
  const rows = eventRows(viewport)
  const top = viewport.getBoundingClientRect().top
  let low = 0
  let high = rows.length - 1
  let first = rows.length
  while (low <= high) {
    const middle = (low + high) >> 1
    if (rows[middle]!.getBoundingClientRect().bottom > top) {
      first = middle
      high = middle - 1
    } else {
      low = middle + 1
    }
  }
  const row = rows[first]
  if (row === undefined) return null
  const rowOffset = row.getBoundingClientRect().top - top
  const readable = [...row.querySelectorAll(READABLE_SELECTOR)]
    .find((element) => element.getBoundingClientRect().top >= top && readableText(element) !== '')
  return readable === undefined
    ? { eventId: Number(row.dataset.eventId), rowOffset, text: null, textOffset: 0 }
    : { eventId: Number(row.dataset.eventId), rowOffset, text: readableText(readable), textOffset: readable.getBoundingClientRect().top - top }
}

function lastStatusIsRunning(events: AppEvent[]): boolean {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event.type === 'status') return event.state === 'running'
  }
  return false
}

function runningTurnStart(events: AppEvent[]): string {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event.type === 'turn-timing') return event.startedAt
    if (event.type === 'status' && event.state !== 'running') return ''
  }
  return ''
}

/** Des réponses sont arrivées depuis le dernier résumé de session. */
export function hasUnsummarizedWork(events: AppEvent[]): boolean {
  let lastSummary = -1
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (events[index]?.type === 'session-summary-ref') { lastSummary = index; break }
  }
  return events.slice(lastSummary + 1).some((event) => event.type === 'text-final')
}

function SessionSummaryAction({ conversationId, unsummarized }: {
  conversationId: string
  unsummarized: boolean
}) {
  const [isCreating, setIsCreating] = useState(false)

  async function handleClick() {
    if (isCreating) return
    setIsCreating(true)
    try {
      await createSessionSummary(conversationId)
    } catch {
      // Le fil affiche déjà l'erreur du sidecar ; le bouton redevient actif.
    } finally {
      setIsCreating(false)
    }
  }

  return (
    <span className="turn-summary-actions">
      <button
      type="button"
      className={`turn-summary-button${unsummarized ? ' is-catalog' : ''}`}
      onClick={() => void handleClick()}
      disabled={isCreating}
      title="Résumer la session dans le fil"
    >
      <Icon name="file" size={15} />
      {isCreating ? 'Résumé en cours…' : 'Résumé de session'}
      </button>
    </span>
  )
}

function ReconnectBanner({ retryAt }: { retryAt: number | null }) {
  const now = useNow(1_000)
  const retryIn = retryCountdownSeconds(retryAt, now)
  return (
    <p className="connection-banner" role="status">
      Connexion perdue · nouvelle tentative
      {retryIn === null || retryIn === 0 ? ' maintenant' : ` dans ${retryIn} s`}
    </p>
  )
}

const THREAD_ENTER_MS = 900

export function Chat({
  events,
  connection,
  retryAt,
  conversation,
  project,
  quotas,
  onConversationCreated,
  onMessageSent,
  onOpenConversation,
  focusEventId = null,
  highlightEventIds = null,
  onClearHighlight,
  todoMode = false,
  onTodoModeChange,
  onTodoCreated,
  editingTodoId = null,
  initialFinish,
  onConversationRead,
  onRunningSubtasksChange,
  onThreadToolsChange,
  initialMessage = '',
  initialAttachments = [],
  initialConfig,
  ticketId = null,
  continuation = null,
  originType = null,
  originKey = null,
  problemPlanIndex = null,
  problemIds,
  problemPlanIndices,
  missionTitle,
  onHandoff,
  onSwitchModel,
}: ChatProps) {
  const draftStorageKey = conversation === null
    ? newConversationDraftStorageKey(project.id, ticketId, originType, originKey, problemPlanIndex, problemIds)
    : `pupitre:draft:${conversation.id}`
  const pendingSideQuestions = usePendingSideQuestionEvents(conversation?.id ?? null, events, jumpToBottom)
  const streamEvents = useMemo(
    () => pendingSideQuestions.length === 0 ? events : [...events, ...pendingSideQuestions],
    [events, pendingSideQuestions],
  )
  const blocks = useGroupedEvents(conversation?.id ?? null, streamEvents)
  const isRunning = lastStatusIsRunning(events)
  const liveSince = isRunning ? runningTurnStart(events) : null
  const inCall = useVoiceCall(callConversationId) === (conversation?.id ?? '')
  const unsummarized = useMemo(() => hasUnsummarizedWork(events), [events])
  const history = useMemo(() => sentMessages(events), [events])
  const viewportRef = useRef<HTMLDivElement>(null)
  // Chat est remonté à chaque changement de conversation (clé dans App) : le
  // fil monte en place pendant un court instant, puis plus rien ne s'anime.
  const [entering, setEntering] = useState(true)
  useEffect(() => {
    const timer = window.setTimeout(() => setEntering(false), THREAD_ENTER_MS)
    return () => window.clearTimeout(timer)
  }, [])
  const pendingPositionRef = useRef(conversation === null || focusEventId !== null
    ? undefined
    : readingPositions.get(conversation.id))
  const followsBottomRef = useRef(pendingPositionRef.current === undefined)
  const manualScrollIntentRef = useRef(false)
  const scrollFrameRef = useRef<number | null>(null)
  const onConversationReadRef = useRef(onConversationRead)
  onConversationReadRef.current = onConversationRead
  const [lightboxImage, setLightboxImage] = useState<LightboxImage | null>(null)
  const [message, setMessage] = useState(() => readDraft(draftStorageKey) ?? initialMessage)

  function addReviewToComposer(review: string) {
    setMessage((draft) => (draft.trim().length > 0 ? `${draft.trimEnd()}\n\n${review}` : review))
    requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.composer-area textarea')?.focus())
  }
  const [searchOpen, setSearchOpen] = useState(false)
  const [assetsOpen, setAssetsOpen] = useState(false)
  const [conversationDocuments, setConversationDocuments] = useState<import('./types').HtmlDocument[]>([])
  const [atBottom, setAtBottom] = useState(pendingPositionRef.current === undefined)
  const reading = useReadingPrefs()
  const [hudZoom, setHudZoom] = useState(reading.zoom)
  const [zoomTouched, setZoomTouched] = useState(false)
  if (hudZoom !== reading.zoom) {
    setHudZoom(reading.zoom)
    setZoomTouched(true)
  }
  const readingAnchorRef = useRef<{ element: Element; offset: number } | null>(null)
  const locatedEventRef = useRef<number | null>(null)
  useEffect(() => {
    if (focusEventId === null || locatedEventRef.current === focusEventId) return
    const target = viewportRef.current?.querySelector(`[data-event-id="${focusEventId}"]`)
    if (!(target instanceof HTMLElement)) return
    locatedEventRef.current = focusEventId
    followsBottomRef.current = false
    target.scrollIntoView({ block: 'center' })
    target.classList.add('is-located')
    window.setTimeout(() => target.classList.remove('is-located'), 2500)
  }, [focusEventId, blocks])
  const [hitIndex, setHitIndex] = useState(0)
  const [hitCount, setHitCount] = useState(0)
  const hitIndexRef = useRef(0)
  hitIndexRef.current = hitIndex
  const centeredHitsRef = useRef<number[] | null>(null)
  useEffect(() => {
    const viewport = viewportRef.current
    if (viewport === null) return
    const marked = [...viewport.querySelectorAll('.is-jarvis-hit')]
    marked.forEach((element) => element.classList.remove('is-jarvis-hit', 'is-jarvis-current'))
    if (!highlightEventIds || highlightEventIds.length === 0) {
      setHitCount(0)
      return
    }
    const rows = [...viewport.querySelectorAll<HTMLElement>('[data-event-id]')]
      .map((element) => ({ element, id: Number(element.dataset.eventId) }))
      .filter((row) => Number.isFinite(row.id))
      .sort((left, right) => left.id - right.id)
    const targets = new Set<HTMLElement>()
    for (const id of highlightEventIds) {
      const owner = [...rows].reverse().find((row) => row.id <= id) ?? rows.find((row) => row.id >= id)
      if (owner) targets.add(owner.element)
    }
    const ordered = rows.filter((row) => targets.has(row.element)).map((row) => row.element)
    ordered.forEach((element) => element.classList.add('is-jarvis-hit'))
    setHitCount(ordered.length)
    if (ordered.length === 0) return
    if (centeredHitsRef.current === highlightEventIds) {
      ordered[Math.min(hitIndexRef.current, ordered.length - 1)]!.classList.add('is-jarvis-current')
      return
    }
    centeredHitsRef.current = highlightEventIds
    setHitIndex(0)
    followsBottomRef.current = false
    ordered[0]!.classList.add('is-jarvis-current')
    ordered[0]!.scrollIntoView({ block: 'center' })
  }, [highlightEventIds, blocks])

  function moveHit(direction: 1 | -1) {
    const viewport = viewportRef.current
    if (viewport === null || hitCount === 0) return
    const hits = [...viewport.querySelectorAll<HTMLElement>('.is-jarvis-hit')]
    const next = (hitIndex + direction + hits.length) % hits.length
    hits.forEach((element, index) => element.classList.toggle('is-jarvis-current', index === next))
    followsBottomRef.current = false
    hits[next]?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    setHitIndex(next)
  }
  const [focusRequest, setFocusRequest] = useState(0)
  const [sendRequest, setSendRequest] = useState(0)
  const sendSelection = useCallback(() => setSendRequest((current) => current + 1), [])
  /** Actions *DO THIS* cochées dans le fil, source de la consigne composée. */
  const [selectedActions, setSelectedActions] = useState<TaskAction[]>([])
  // Le premier rendu ne doit rien recomposer : il effacerait le bloc d'un
  // brouillon restauré depuis le stockage local.
  const actionsSynced = useRef(false)
  const [stashStates, setStashStates] = useState<Record<string, StashState>>({})
  const [subtaskStatuses, setSubtaskStatuses] = useState<
    Record<string, SubtaskStatus>
  >({})
  useEffect(() => {
    const controller = new AbortController()
    if (conversation === null) {
      setConversationDocuments([])
      return () => controller.abort()
    }
    void listDocuments({ conversationId: conversation.id }, controller.signal)
      .then(setConversationDocuments)
      .catch(() => {})
    return () => controller.abort()
  }, [conversation?.id, events.length])

  const conversationAssets = useMemo(() => {
    const collected = collectConversationAssets(events)
    const knownDocuments = new Set(collected.flatMap((asset) => asset.kind === 'document' ? [asset.documentId] : []))
    return [
      ...collected,
      ...conversationDocuments.filter((document) => !knownDocuments.has(document.id)).map((document) => ({
        kind: 'document' as const,
        id: `document-catalog-${document.id}`,
        label: document.title,
        documentId: document.id,
        documentKind: document.kind,
        mimeType: document.mimeType,
        originalName: document.originalName,
        size: document.sizeBytes,
        createdAt: document.createdAt,
        source: 'assistant' as const,
      })),
    ]
  }, [conversationDocuments, events])

  useEffect(() => {
    try {
      if (message.trim().length === 0) localStorage.removeItem(draftStorageKey)
      else localStorage.setItem(draftStorageKey, message)
    } catch {
      // Le brouillon reste disponible en mémoire si le stockage local est bloqué.
    }
  }, [draftStorageKey, message])

  function handleConversationCreated(created: Conversation) {
    try {
      localStorage.removeItem(draftStorageKey)
    } catch {
      // Rien à faire si le stockage local est indisponible.
    }
    onConversationCreated(created)
  }

  // Les cartes remontent leur statut (null = démontée) : le fil est la seule
  // source de vérité sur les sous-tâches en vol, y compris pour la sidebar.
  const handleSubtaskStatusChange = useCallback(
    (subtaskId: string, status: SubtaskStatus | null) => {
      setSubtaskStatuses((current) => {
        if (status === null) {
          if (!(subtaskId in current)) return current
          const { [subtaskId]: _removed, ...rest } = current
          return rest
        }
        if (current[subtaskId] === status) return current
        return { ...current, [subtaskId]: status }
      })
    },
    [],
  )

  const runningSubtasks = Object.values(subtaskStatuses).filter(
    (status) => status === 'running',
  ).length

  useEffect(() => {
    onRunningSubtasksChange?.(runningSubtasks)
    return () => onRunningSubtasksChange?.(0)
  }, [runningSubtasks, onRunningSubtasksChange])

  useEffect(() => {
    onThreadToolsChange?.({
      assetCount: conversationAssets.length,
      openAssets: () => setAssetsOpen(true),
      openSearch: () => setSearchOpen(true),
      liveSince,
    })
    return () => onThreadToolsChange?.(null)
  }, [conversationAssets.length, liveSince, onThreadToolsChange])

  /**
   * WebKitGTK n'ancre pas le défilement : quand un bloc au-dessus de l'écran
   * change de hauteur (historique chargé, image, groupe déplié), le texte lu
   * glisserait d'autant. L'élément lu est remis à sa place avant la peinture.
   */
  const keepReadingPosition = useCallback(() => {
    const viewport = viewportRef.current
    if (viewport === null) return
    if (followsBottomRef.current) {
      viewport.scrollTop = viewport.scrollHeight
      return
    }
    const anchor = readingAnchorRef.current
    if (anchor === null || !anchor.element.isConnected) return
    const offset = contentOffset(viewport, anchor.element)
    const drift = offset - anchor.offset
    if (Math.abs(drift) < 1) return
    viewport.scrollTop += drift
    anchor.offset = offset
  }, [])

  useLayoutEffect(() => {
    const pending = pendingPositionRef.current
    const viewport = viewportRef.current
    if (pending === undefined || viewport === null) return
    const row = eventRows(viewport).findLast((element) => Number(element.dataset.eventId) <= pending.eventId)
    if (row === undefined) return
    pendingPositionRef.current = undefined
    const exact = Number(row.dataset.eventId) === pending.eventId
    const readable = exact && pending.text !== null
      ? [...row.querySelectorAll(READABLE_SELECTOR)].find((element) => readableText(element) === pending.text)
      : undefined
    viewport.scrollTop = readable !== undefined
      ? contentOffset(viewport, readable) - pending.textOffset
      : contentOffset(viewport, row) - (exact ? pending.rowOffset : 0)
    captureReadingAnchor()
    readingAnchorRef.current ??= { element: row, offset: contentOffset(viewport, row) }
  }, [blocks])

  useLayoutEffect(keepReadingPosition, [blocks, keepReadingPosition])

  useEffect(() => {
    const content = viewportRef.current?.firstElementChild
    if (!(content instanceof HTMLElement) || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(keepReadingPosition)
    observer.observe(content)
    return () => observer.disconnect()
  }, [keepReadingPosition])

  const handleImageOpen = useCallback((src: string, alt: string) => {
    setLightboxImage({ src, alt })
  }, [])

  const handleLightboxClose = useCallback(() => {
    setLightboxImage(null)
  }, [])

  useEffect(() => {
    if (!actionsSynced.current) {
      actionsSynced.current = true
      return
    }
    setMessage((draft) => withTaskActions(draft, selectedActions))
    setFocusRequest((current) => current + 1)
  }, [selectedActions])

  function captureReadingAnchor() {
    const viewport = viewportRef.current
    if (viewport === null) return
    const box = viewport.getBoundingClientRect()
    let fallback: Element | null = null
    for (let y = box.top + 16; y < box.top + Math.min(box.height, 320); y += 16) {
      const hit = document.elementFromPoint(box.left + box.width / 2, y)
      if (hit === null || !viewport.contains(hit)) continue
      const element = hit.closest(READABLE_SELECTOR)
      if (element !== null && element.getBoundingClientRect().top >= box.top) {
        readingAnchorRef.current = { element, offset: contentOffset(viewport, element) }
        return
      }
      const block = hit.closest('.message-row, .turn-footer, .events-list > *')
      if (block !== null && block.getBoundingClientRect().top >= box.top) fallback ??= block
    }
    readingAnchorRef.current = fallback === null ? null : { element: fallback, offset: contentOffset(viewport, fallback) }
  }

  useLayoutEffect(keepReadingPosition, [reading.zoom, reading.width, keepReadingPosition])

  useEffect(() => {
    const viewport = viewportRef.current
    if (viewport === null) return
    function handleZoomWheel(event: WheelEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.deltaY === 0) return
      event.preventDefault()
      captureReadingAnchor()
      stepReadingZoom(event.deltaY < 0 ? 1 : -1)
    }
    viewport.addEventListener('wheel', handleZoomWheel, { passive: false })
    return () => viewport.removeEventListener('wheel', handleZoomWheel)
  }, [])

  function handleScroll() {
    if (scrollFrameRef.current !== null) return
    scrollFrameRef.current = requestAnimationFrame(() => {
      scrollFrameRef.current = null
      captureReadingAnchor()
      const viewport = viewportRef.current
      if (viewport === null) return
      const followsBottom = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= 64
      if (followsBottom || manualScrollIntentRef.current) {
        followsBottomRef.current = followsBottom
        setAtBottom((current) => current === followsBottom ? current : followsBottom)
      }
      manualScrollIntentRef.current = false
      if (followsBottom) onConversationReadRef.current?.()
      if (conversation !== null && pendingPositionRef.current === undefined) {
        const position = followsBottomRef.current ? null : readingPositionOf(viewport)
        if (position === null) readingPositions.delete(conversation.id)
        else readingPositions.set(conversation.id, position)
      }
    })
  }

  function handleManualScrollIntent(delta: number) {
    if (delta < 0) manualScrollIntentRef.current = true
  }

  useEffect(() => () => {
    if (scrollFrameRef.current !== null) cancelAnimationFrame(scrollFrameRef.current)
  }, [])

  useEffect(() => {
    function handleSearchShortcut(event: globalThis.KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault()
        track('shortcut', { key: 'Ctrl F' })
        setSearchOpen(true)
        return
      }
      const zoom = readingZoomShortcut(event)
      if (zoom === null) return
      event.preventDefault()
      captureReadingAnchor()
      if (zoom === 0) setReadingZoom(1)
      else stepReadingZoom(zoom)
    }
    window.addEventListener('keydown', handleSearchShortcut)
    return () => window.removeEventListener('keydown', handleSearchShortcut)
  }, [])

  // useCallback obligatoire : une identité instable ici casserait la
  // mémoïsation d'EventStream et annulerait tout le gain.
  const handleDebriefQuestion = useCallback((block: DebriefBlock) => {
    setMessage((current) => appendDebriefQuestionPrompt(current, block))
    setFocusRequest((current) => current + 1)
  }, [])

  const handleAskAgain = useCallback(() => {
    setMessage((current) => parseSlashDirective(current)?.kind === 'btw' ? current : `/btw ${current}`)
    setFocusRequest((current) => current + 1)
  }, [])

  const handleSteer = useCallback(() => setFocusRequest((current) => current + 1), [])

  function jumpToBottom() {
    followsBottomRef.current = true
    setAtBottom(true)
    keepReadingPosition()
    onConversationRead?.()
  }

  /**
   * Case cochée dans un bloc *DO THIS* : la sélection est recomposée en entier
   * pour que l'en-tête du message reste juste (« actions 2 et 4 »).
   */
  const handleTaskToggle = useCallback((action: TaskAction, checked: boolean) => {
    setSelectedActions((current) => toggleAction(current, action, checked))
    onConversationReadRef.current?.()
  }, [])

  const conversationId = conversation?.id ?? null
  const handleStash = useCallback((action: TaskAction) => {
    if (conversationId === null) return
    const key = stashKey(action)
    setStashStates((current) => ({ ...current, [key]: 'busy' }))
    setSelectedActions((current) => toggleAction(current, action, false))
    addConversationTodo(conversationId, action.label.replace(/^★\s*/u, ''), 'follow-up')
      .then(() => setStashStates((current) => ({ ...current, [key]: 'done' })))
      .catch((reason: unknown) => setStashStates((current) => ({
        ...current,
        [key]: { error: reason instanceof Error ? reason.message : 'Ajout impossible' },
      })))
  }, [conversationId])
  const taskStash = useMemo<TaskStash | null>(() => (
    conversationId === null ? null : { stash: handleStash, states: stashStates }
  ), [conversationId, handleStash, stashStates])

  function handleMessageChange(next: string) {
    setMessage(next)
    if (next.length === 0) setSelectedActions([])
  }

  // Identité stable exigée : ce fragment est une prop d'EventStream, et un JSX
  // inline recréé à chaque frappe dans le composer annulait son memo() — le
  // fil entier était reconstruit à chaque touche.
  const turnFooterAction = useMemo(() => (
    conversation !== null && !isRunning ? (
      <SessionSummaryAction
        conversationId={conversation.id}
        unsummarized={unsummarized}
      />
    ) : undefined
  ), [conversation, isRunning, unsummarized])

  async function handleComposerAction(action: ComposerAction) {
    if (!conversation) return
    if (action === 'test') {
      await createTestInventory(conversation.id).catch(() => {})
      return
    }
    if (action === 'switch-model') {
      onSwitchModel()
      return
    }
    if (action === 'handoff') {
      onHandoff()
      return
    }
    await createSessionSummary(conversation.id).catch(() => null)
  }
  return (
    <>
      <div
        className="chat-layout"
        data-reading-width={reading.width}
        style={{ '--reading-zoom': reading.zoom } as CSSProperties}
        onPointerDownCapture={() => onConversationReadRef.current?.()}
        onKeyDownCapture={() => onConversationReadRef.current?.()}
      >
        <div className="chat-main">
          {connection === 'reconnecting' ? (
            <ReconnectBanner retryAt={retryAt} />
          ) : null}

          <div className="events-shell">
            <ThreadSearch
              viewportRef={viewportRef}
              open={searchOpen}
              onOpen={() => setSearchOpen(true)}
              onClose={() => setSearchOpen(false)}
              contentVersion={events.length}
              showTrigger={false}
            />
            <ConversationAssetsDrawer
              assets={conversationAssets}
              open={assetsOpen}
              onOpen={() => setAssetsOpen(true)}
              onClose={() => setAssetsOpen(false)}
              onImageOpen={handleImageOpen}
              showTrigger={false}
            />
            {zoomTouched ? (
              <div className="reading-zoom-hud" key={reading.zoom} aria-live="polite">
                {Math.round(reading.zoom * 100)} %
              </div>
            ) : null}
            {!atBottom ? (
              <button type="button" className="thread-jump" onClick={jumpToBottom} title="Aller au dernier message">
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M8 3v9M4.5 8.5 8 12l3.5-3.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                Dernier message
              </button>
            ) : null}
          <div
            className="events-view"
            ref={viewportRef}
            onScroll={handleScroll}
            onWheel={(event) => handleManualScrollIntent(event.deltaY)}
            onPointerDown={() => { manualScrollIntentRef.current = true }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowUp' || event.key === 'PageUp' || event.key === 'Home') {
                manualScrollIntentRef.current = true
              }
            }}
          >
            {hitCount > 0 ? (
              <div className="jarvis-hits-bar" role="status">
                <span>Jarvis · {hitIndex + 1} / {hitCount} passage{hitCount > 1 ? 's' : ''}</span>
                <button type="button" onClick={() => moveHit(-1)} aria-label="Passage précédent"><Icon name="chevron-up" size={14} /></button>
                <button type="button" onClick={() => moveHit(1)} aria-label="Passage suivant"><Icon name="chevron-down" size={14} /></button>
                <button type="button" onClick={() => onClearHighlight?.()} aria-label="Retirer le surlignage"><Icon name="close" size={13} /></button>
              </div>
            ) : null}
            <div className={`events-list${entering ? ' is-entering' : ''}`} aria-live="polite">
              {blocks.length === 0 ? (
                <p className="events-empty">
                  {conversation === null
                    ? 'Écrivez un premier message pour créer la conversation.'
                    : 'Aucun événement dans cette conversation.'}
                </p>
              ) : (
                <TaskToggleContext.Provider value={handleTaskToggle}>
                  <TaskStashContext.Provider value={taskStash}>
                  <TaskSelectionContext.Provider value={selectedActions}>
                  <ActionSendContext.Provider value={isRunning ? null : sendSelection}>
                    <EventStream
                      blocks={blocks}
                      onImageOpen={handleImageOpen}
                      onImageLoad={keepReadingPosition}
                      onSubtaskStatusChange={handleSubtaskStatusChange}
                      onDebriefQuestion={handleDebriefQuestion}
                      turnFooterAction={turnFooterAction}
                      conversationId={conversation?.id}
                      onSteer={providerCanSteer(conversation?.provider) ? handleSteer : undefined}
                      onAskAgain={conversation?.provider === 'claude' ? handleAskAgain : undefined}
                      provider={conversation?.provider}
                    />
                    {conversation ? <ConversationWork projectId={project.id} conversationId={conversation.id} onSendReview={addReviewToComposer} turnRunning={isRunning} /> : null}
                  </ActionSendContext.Provider>
                  </TaskSelectionContext.Provider>
                  </TaskStashContext.Provider>
                </TaskToggleContext.Provider>
              )}
              {conversation && isVoiceProject(project.path) ? <VoiceAgentCards key={conversation.id} callId={conversation.id} onOpen={onOpenConversation} /> : null}
              {inCall ? <VoiceCallBar /> : null}
            </div>
          </div>
          </div>

          <VoiceSetup onOpenConversation={onOpenConversation} />
          {inCall ? null : <Composer
            conversationId={conversation?.id ?? null}
            project={project}
            quotas={quotas}
            isRunning={isRunning}
            onConversationCreated={handleConversationCreated}
            onMessageSent={onMessageSent}
            todoMode={todoMode}
            onTodoModeChange={onTodoModeChange}
            onTodoCreated={(todo) => {
              try { localStorage.removeItem(draftStorageKey) } catch { /* stockage indisponible */ }
              onTodoCreated?.(todo)
            }}
            editingTodoId={editingTodoId}
            initialFinish={initialFinish}
            message={message}
            onMessageChange={handleMessageChange}
            focusRequest={focusRequest}
            sendRequest={sendRequest}
            providerLabel={conversation
              ? `${modelLabel(conversation.model)} · ${conversation.effort ?? 'default'}${conversation.speed === 'fast' ? ' · rapide' : ''}`
              : null}
            provider={conversation?.provider ?? null}
            initialConfig={initialConfig}
            initialAttachments={initialAttachments}
            ticketId={ticketId}
            continuation={continuation}
            originType={originType}
            originKey={originKey}
            problemPlanIndex={problemPlanIndex}
            problemIds={problemIds}
            problemPlanIndices={problemPlanIndices}
            missionTitle={missionTitle}
            onAction={(action) => void handleComposerAction(action)}
            onImageOpen={handleImageOpen}
            history={history}
            contextGauge={conversation
              ? <ContextGauge conversation={conversation} events={events} onContinueElsewhere={onHandoff} />
              : null}
          />}
        </div>
      </div>

      {lightboxImage !== null ? (
        <Lightbox
          src={lightboxImage.src}
          alt={lightboxImage.alt}
          onClose={handleLightboxClose}
        />
      ) : null}
    </>
  )
}
