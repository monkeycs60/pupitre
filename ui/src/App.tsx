import { summarizeTurnError } from './turnError'
import { track } from './analytics'
import { useStableHandler } from './useStableHandler'
import { FleetIsland, type BoardTab } from './FleetIsland'
import { mergeRecentConversations, visitOf } from './recentConversations'
import { useConversationSwitcher } from './useConversationSwitcher'
import { useViewedConversations } from './useViewedConversations'
import { ToastHost } from './ToastHost'
import { NudgeStack } from './NudgeStack'
import { useConversationNudges } from './useConversationNudges'
import { archiveWithUndo } from './archiveToast'
import { pushToast } from './toasts'
import { WorkspaceInspector, inspectorGroupOf, storedInspectorWidth, type InspectorView } from './WorkspaceInspector'
import { InactiveProjectResume } from './ProjectResume'
import { TodoList } from './TodoList'
import { WorkflowsView } from './WorkflowsView'
import { linkTodo, useTodos, type TodoItem } from './todos'
import { ticketLinksOf } from './ticketLinks'
import { continueElsewhereDraft, newConversationDraftStorageKey } from './conversationDraft'
import type { ConversationConfig } from './ConfigPanel'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from 'react'
import { Chat, type ThreadTools } from './Chat'
import { Sidebar, ticketTitleWithoutKey } from './Sidebar'
import { Rail } from './Rail'
import { Titlebar, type TitlebarDestination } from './Titlebar'
import { SwitchModelModal } from './SwitchModelModal'
import type { Attachment, Conversation, ConversationContinuation, Project, UnreadConversation, ViewedConversation } from './types'
import { useConversationEvents } from './useConversationEvents'
import { useQuotas } from './useQuotas'
import {
  listProjectConversations,
  setConversationArchived,
  listProjects,
  markConversationRead,
  markConversationViewed,
  setAppVisibility,
} from './api'
import { ActionFormatContext } from './actionHeadings'
import { UserAvatarContext, useUserAvatarSetting } from './UserAvatar'
import { useActionFormat } from './useActionFormat'
import { useAppNotifications } from './useAppNotifications'
import type { ReportTab } from './ActivityReportView'
import { CommandPalette, type PaletteView } from './CommandPalette'
import { createSessionSummary, createTestInventory } from './api'
import type { SkillSummary } from './types'
import type { AppEvent, WorkspaceView } from './types'
import { useTimeTracking } from './useTimeTracking'
import { useFleet, type FleetHistoryItem } from './useFleet'
import { ProjectSettingsDialog } from './ProjectSettingsDialog'
import { branchOfWorktree } from './conversationBranch'
import { ConversationHeader } from './ConversationHeader'
import { Jarvis, type JarvisHandle } from './Jarvis'
import { findProjectConversation } from './projectConversation'
import { VoiceCallPill } from './VoiceCallPill'
import { isCalledAgent } from './voiceCall'
import { isVoiceConversation } from './voiceDefaults'
import { startConversationInProject, type JarvisActionContext } from './jarvisActions'
import { LevelCard } from './LevelCard'
import { useSentryLinks, useTicketLinks } from './ticketLinks'
import { isAppRestartShortcut, restartApp } from './appRestart'
import {
  locationForSelection,
  readLastActiveLocation,
  restoreConversation,
  restoreProject,
  writeLastActiveLocation,
} from './restoreLocation'
import {
  isRecentConversationsShortcut,
  navigationViewForShortcut,
  type NavigationShortcutView,
} from './navigationShortcuts'
import { useInstance } from './useInstance'
import { useUnreadConversations } from './useUnreadConversations'
import { retryUntilAvailable } from './startupRetry'
import { subscribeVisualFeedbackNavigation } from './visualFeedbackNavigation'
import { createToolFileAccess, ToolFileContext } from './toolFiles'
import {
  PROJECT_SECTIONS,
  projectNavigationIndexForShortcut,
  storedProjectSection,
  type ProjectSection,
} from './projectSections'

const SkillsLibrary = lazy(() => import('./SkillsLibrary').then((module) => ({ default: module.SkillsLibrary })))
const RoutinesView = lazy(() => import('./RoutinesView').then((module) => ({ default: module.RoutinesView })))
const MemoryView = lazy(() => import('./MemoryView').then((module) => ({ default: module.MemoryView })))
const SettingsShell = lazy(() => import('./SettingsShell').then((module) => ({ default: module.SettingsShell })))
const DesignView = lazy(() => import('./DesignView').then((module) => ({ default: module.DesignView })))

const MAISON_INTERVIEW_KICKOFF = "Lance l'interview d'accueil décrite dans le CLAUDE.md de la Maison : une phrase d'accueil, puis la première question."
const DashboardView = lazy(() => import('./DashboardView').then((module) => ({ default: module.DashboardView })))
const ActivityReportView = lazy(() => import('./ActivityReportView').then((module) => ({ default: module.ActivityReportView })))

const DEFAULT_SIDEBAR_WIDTH = 318
const MIN_SIDEBAR_WIDTH = 200
/* La borne haute suit la fenêtre au lieu d'un palier fixe : sur un grand
   écran la liste peut occuper la moitié de la surface, la conversation
   gardant toujours de quoi s'afficher. */
const SIDEBAR_WIDTH_RATIO = 0.6
const SIDEBAR_WIDTH_STORAGE_KEY = 'pupitre.sidebar-width'
const CONVERSATION_VIEW_DWELL_MS = 3_000

function maxSidebarWidth(viewport = window.innerWidth): number {
  return Math.max(MIN_SIDEBAR_WIDTH, Math.round(viewport * SIDEBAR_WIDTH_RATIO))
}

function clampSidebarWidth(width: number): number {
  return Math.min(maxSidebarWidth(), Math.max(MIN_SIDEBAR_WIDTH, width))
}

function storedSidebarWidth(): number {
  const stored = window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY)
  const parsed = stored === null ? Number.NaN : Number.parseInt(stored, 10)
  return Number.isFinite(parsed)
    ? clampSidebarWidth(parsed)
    : DEFAULT_SIDEBAR_WIDTH
}

/** Dernier digest reçu dans le flux, ou null si la conversation n'en a pas encore. */
function lastDigest(events: AppEvent[]): Extract<AppEvent, { type: 'conversation-digest' }> | null {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event.type === 'conversation-digest') {
      return event
    }
  }
  return null
}

function App() {
  useEffect(() => {
    let ignore = false
    const reportVisibility = () => {
      void setAppVisibility(document.visibilityState === 'visible').catch(() => {})
    }
    // La fenêtre peut être prête avant que le sidecar écoute : le premier
    // rapport est réessayé, sans quoi le rafraîchissement des intégrations
    // resterait éteint jusqu'au prochain changement de focus.
    void retryUntilAvailable(
      () => setAppVisibility(document.visibilityState === 'visible'),
      { cancelled: () => ignore },
    )
    document.addEventListener('visibilitychange', reportVisibility)
    return () => {
      ignore = true
      document.removeEventListener('visibilitychange', reportVisibility)
    }
  }, [])
  const [selectedProject, setSelectedProject] = useState<Project | null>(null)
  const [mobileNavigationOpen, setMobileNavigationOpen] = useState(false)
  const [selectedConversation, setSelectedConversation] =
    useState<Conversation | null>(null)
  const [isCreatingConversation, setIsCreatingConversation] = useState(false)
  const [conversationSeed, setConversationSeed] = useState<{
    ticketId?: string | null
    ticketKey?: string | null
    branch: string | null
    originType?: 'sentry' | 'problem' | null
    originKey?: string | null
    problemPlanIndex?: number | null
    problemIds?: string[]
    problemPlanIndices?: Record<string, number[]>
    missionTitle?: string
    /** Tâche ouverte « dans une conversation » : rattachée dès la création du fil. */
    todoId?: string
    continuation?: ConversationContinuation
    config?: Partial<ConversationConfig>
  } | null>(null)
  const [newConversationDraft, setNewConversationDraft] = useState('')
  const [newConversationAttachments, setNewConversationAttachments] = useState<Attachment[]>([])
  const [conversationListVersion, setConversationListVersion] = useState(0)
  const [railReadVersion, setRailReadVersion] = useState(0)
  const readSyncKeyRef = useRef<string | null>(null)
  const navigationShortcutRef = useRef<(view: NavigationShortcutView) => void>(() => {})
  const recentShortcutRef = useRef<() => void>(() => {})
  const [projectListVersion, setProjectListVersion] = useState(0)
  const [showSwitchModel, setShowSwitchModel] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [helpSlug, setHelpSlug] = useState<string | null>(null)
  const [memoryDirty, setMemoryDirty] = useState(false)
  const [inspector, setInspector] = useState<InspectorView | null>(null)
  const [inspectorWidth, setInspectorWidth] = useState(storedInspectorWidth)
  const [activityOpen, setActivityOpen] = useState(false)
  const [activityTab, setActivityTab] = useState<BoardTab | null>(null)
  const [conversationVisits, setConversationVisits] = useState<{
    current: ViewedConversation | null
    previous: ViewedConversation | null
  }>({ current: null, previous: null })
  if (selectedConversation !== null && selectedConversation.id !== conversationVisits.current?.id) {
    const at = new Date().toISOString()
    const projectName = selectedProject?.id === selectedConversation.project_id ? selectedProject.name : ''
    setConversationVisits({
      current: visitOf(selectedConversation, projectName, at),
      previous: conversationVisits.current === null ? null : { ...conversationVisits.current, viewed_at: at },
    })
  }
  const viewedConversations = useViewedConversations()
  const [jarvisOpen, setJarvisOpen] = useState(false)
  const jarvisRef = useRef<JarvisHandle>(null)
  const [jarvisHighlight, setJarvisHighlight] = useState<{ conversationId: string; eventIds: number[] } | null>(null)
  const [projectSurface, setProjectSurface] = useState<{
    section: ProjectSection
    layout: 'full' | 'docked'
  } | null>(null)
  const [todoPanelRequest, setTodoPanelRequest] = useState(0)
  const [todoMode, setTodoMode] = useState(false)
  const [editingTodo, setEditingTodo] = useState<TodoItem | null>(null)
  const lastInspectorViews = useRef<Partial<Record<string, InspectorView>>>({})
  const [focusEventId, setFocusEventId] = useState<number | null>(null)
  const todos = useTodos(selectedProject?.id ?? null)
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>('conversations')
  const [reportRequest, setReportRequest] = useState<{ tab: ReportTab; nonce: number } | null>(null)
  const [sidebarWidth, setSidebarWidth] = useState(storedSidebarWidth)
  const [threadTools, setThreadTools] = useState<ThreadTools | null>(null)
  const [locationRestored, setLocationRestored] = useState(false)
  // Décision D1 : l'info « sous-tâches en vol » vit dans le fil de la
  // conversation ouverte — la sidebar n'en affiche l'indicateur que pour elle.
  const [runningSubtasks, setRunningSubtasks] = useState(0)
  // Intitulés reconnus pour les blocs d'actions : chargés une fois, diffusés à
  // tout le rendu Markdown.
  const actionFormat = useActionFormat()
  const userAvatar = useUserAvatarSetting()
  /** Configuration du projet ouverte depuis le diagnostic de contexte. */
  const [projectSettingsOpen, setProjectSettingsOpen] = useState(false)
  const [restartStatus, setRestartStatus] = useState<'idle' | 'running' | 'error'>('idle')
  const { events, connection, retryAt } = useConversationEvents(
    workspaceView === 'conversations' ? selectedConversation?.id ?? null : null,
  )
  const quotas = useQuotas()
  const time = useTimeTracking(selectedProject?.id ?? null, selectedConversation?.id ?? null)
  const fleet = useFleet(selectedProject?.id, handleFleetSettled)
  const liveConversationsByProject = useMemo(() => {
    const conversations = new Map<string, Set<string>>()
    for (const item of fleet.items) {
      const ids = conversations.get(item.projectId) ?? new Set<string>()
      ids.add(item.conversationId)
      conversations.set(item.projectId, ids)
    }
    return Object.fromEntries([...conversations].map(([projectId, ids]) => [projectId, ids.size]))
  }, [fleet.items])
  const attention = useUnreadConversations(railReadVersion)
  const nudges = useConversationNudges()
  const instance = useInstance(fleet.connected)
  const ticketLinks = useTicketLinks(selectedProject?.id)
  const sentryLinks = useSentryLinks(selectedProject?.id)
  useAppNotifications()

  useEffect(() => {
    setConversationListVersion((current) => current + 1)
  }, [ticketLinks])

  useEffect(() => subscribeVisualFeedbackNavigation((target) => {
    window.dispatchEvent(new CustomEvent('pupitre:open-conversation', { detail: target }))
  }), [])

  useEffect(() => {
    const openConversation = (event: Event) => {
      const detail = (event as CustomEvent<{ conversationId?: string; fromConversationId?: string }>).detail
      const conversationId = detail?.conversationId
      if (!conversationId) return
      if (detail.fromConversationId && selectedConversation?.id !== detail.fromConversationId) {
        setConversationListVersion((current) => current + 1)
        return
      }
      void listProjects().then(async (projects) => {
        for (const project of projects) {
          const conversations = await listProjectConversations(project.id)
          if (conversations.some((conversation) => conversation.id === conversationId)) {
            await handleRoutineConversationSelect(project.id, conversationId)
            return
          }
        }
      })
    }
    window.addEventListener('pupitre:open-conversation', openConversation)
    return () => window.removeEventListener('pupitre:open-conversation', openConversation)
  })

  useEffect(() => {
    const openReport = (event: Event) => {
      const tab = (event as CustomEvent<{ tab?: ReportTab }>).detail?.tab ?? 'agenda'
      setReportRequest({ tab, nonce: Date.now() })
      handleActivityReportSelect()
    }
    window.addEventListener('pupitre:open-activity-report', openReport)
    return () => window.removeEventListener('pupitre:open-activity-report', openReport)
  })

  useEffect(() => {
    if (workspaceView === 'settings' || !window.location.hash.startsWith('#help/')) return
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`)
  }, [workspaceView])

  useEffect(() => {
    function handleRestartShortcut(event: KeyboardEvent) {
      if (!isAppRestartShortcut(event) || restartStatus === 'running') return
      event.preventDefault()
      setRestartStatus('running')
      void restartApp().catch(() => setRestartStatus('error'))
    }
    window.addEventListener('keydown', handleRestartShortcut)
    return () => window.removeEventListener('keydown', handleRestartShortcut)
  }, [restartStatus])

  useEffect(() => {
    function handleNavigationShortcut(event: KeyboardEvent) {
      if (isRecentConversationsShortcut(event)) {
        event.preventDefault()
        recentShortcutRef.current()
        return
      }
      const view = navigationViewForShortcut(event)
      if (view === null) return
      event.preventDefault()
      navigationShortcutRef.current(view)
    }
    window.addEventListener('keydown', handleNavigationShortcut)
    return () => window.removeEventListener('keydown', handleNavigationShortcut)
  }, [])

  useEffect(() => {
    function handleJarvisShortcut(event: KeyboardEvent) {
      if (!event.ctrlKey || event.shiftKey || event.altKey || event.metaKey || event.code !== 'KeyJ') return
      event.preventDefault()
      track('shortcut', { key: 'Ctrl J' })
      setJarvisOpen((open) => !open)
    }
    window.addEventListener('keydown', handleJarvisShortcut)
    return () => window.removeEventListener('keydown', handleJarvisShortcut)
  }, [])

  useEffect(() => {
    function handleProjectSectionShortcut(event: KeyboardEvent) {
      if (event.defaultPrevented) return
      if (event.key === 'Escape' && projectSurface?.layout === 'full') {
        event.preventDefault()
        closeProjectSurface()
        return
      }
      const index = projectNavigationIndexForShortcut(event)
      if (index === null) return
      event.preventDefault()
      track('shortcut', { key: `Ctrl ${index + 1}` })
      if (index === 0) closeProjectSurface()
      else openProjectSection(PROJECT_SECTIONS[index - 1]!.id)
    }
    window.addEventListener('keydown', handleProjectSectionShortcut)
    return () => window.removeEventListener('keydown', handleProjectSectionShortcut)
  }, [projectSurface, selectedProject?.id, inspector])
  // Le digest est régénéré côté sidecar après un tour : on rafraîchit le titre
  // affiché sans recharger la conversation.
  const digest = lastDigest(events)
  const answeredCount = useMemo(
    () => events.reduce(
      (total, event) => event.type === 'status' && event.state !== 'running' ? total + 1 : total,
      0,
    ),
    [events],
  )
  const digestTitle = digest?.title
  const digestSummary = digest?.summary
  const selectedConversationId = selectedConversation?.id
  const refreshViewedConversations = viewedConversations.refresh
  const onConversationView = workspaceView === 'conversations' && selectedConversation !== null
  const pinnedConversation = onConversationView ? conversationVisits.previous : conversationVisits.current
  const recentConversations = viewedConversations.items === null && pinnedConversation === null
    ? null
    : mergeRecentConversations(viewedConversations.items ?? [], pinnedConversation, onConversationView ? selectedConversationId : null)
  const conversationSwitcher = useConversationSwitcher(recentConversations ?? [], (item) => {
    track('shortcut', { key: 'Ctrl Tab' })
    handleActivityOpenChange(false)
    void handleRoutineConversationSelect(item.project_id, item.id)
  })
  const selectedConversationAnsweredTurn = selectedConversation?.answered_turn ?? 0
  const selectedConversationLastReadTurn = selectedConversation?.last_read_turn ?? 0
  useEffect(() => {
    if (digestTitle === undefined || digestSummary === undefined) return
    setSelectedConversation((current) =>
      current === null
        ? current
        : {
            ...current,
            title: digestTitle,
            summary: digestSummary,
          },
    )
    setConversationListVersion((current) => current + 1)
  }, [digestTitle, digestSummary])

  useEffect(() => {
    if (workspaceView !== 'conversations' || selectedConversationId === undefined) return
    if (selectedConversationAnsweredTurn <= selectedConversationLastReadTurn) return
    setSelectedConversation((current) => current === null
      ? current
      : { ...current, last_read_turn: Math.max(current.last_read_turn ?? 0, selectedConversationAnsweredTurn) })
    void markConversationRead(selectedConversationId, selectedConversationAnsweredTurn)
      .then(() => setRailReadVersion((current) => current + 1))
      .catch(() => {})
  }, [workspaceView, selectedConversationId, selectedConversationAnsweredTurn, selectedConversationLastReadTurn])
  useEffect(() => {
    if (workspaceView !== 'conversations' || selectedConversationId === undefined) return
    const conversationId = selectedConversationId
    let timer: number | undefined
    function armViewTimer() {
      window.clearTimeout(timer)
      if (document.visibilityState !== 'visible') return
      timer = window.setTimeout(() => {
        void markConversationViewed(conversationId).then(refreshViewedConversations).catch(() => {})
      }, CONVERSATION_VIEW_DWELL_MS)
    }
    armViewTimer()
    document.addEventListener('visibilitychange', armViewTimer)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', armViewTimer)
    }
  }, [workspaceView, selectedConversationId, refreshViewedConversations])
  // Un tour qui se termine rend la conversation à lire pour tout le monde ;
  // celui qui l'a sous les yeux, fenêtre au premier plan, l'a justement lue.
  useEffect(() => {
    if (answeredCount === 0 || workspaceView !== 'conversations' || selectedConversationId === undefined) return
    if (!document.hasFocus()) return
    handleConversationRead()
  }, [answeredCount, workspaceView, selectedConversationId])

  useEffect(() => {
    function handleWindowFocus() {
      if (workspaceView !== 'conversations') return
      handleConversationRead()
    }
    window.addEventListener('focus', handleWindowFocus)
    return () => window.removeEventListener('focus', handleWindowFocus)
  }, [workspaceView, selectedConversationId, answeredCount])

  // Le rail agrège les non-lus de TOUS les projets : sans ce rafraîchissement,
  // un tour qui se termine ailleurs restait invisible jusqu'au prochain
  // rechargement de la liste du projet courant.
  const fleetMembership = fleet.items.map((item) => item.id).sort().join(',')
  useEffect(() => {
    setRailReadVersion((current) => current + 1)
  }, [fleetMembership])

  const selectedConversationIdRef = useRef(selectedConversationId)
  selectedConversationIdRef.current = selectedConversationId
  const openFleetConversationRef = useRef(handleRoutineConversationSelect)
  openFleetConversationRef.current = handleRoutineConversationSelect
  const openConversationFromVoice = useStableHandler((projectId: string, conversationId: string) => {
    void handleRoutineConversationSelect(projectId, conversationId)
  })

  function handleFleetSettled(item: FleetHistoryItem) {
    const failed = item.outcome === 'error'
    const cancelled = item.outcome === 'cancelled'
    const inFront = document.hasFocus() && item.conversationId === selectedConversationIdRef.current
    const spoken = isVoiceConversation(item.conversationId) || isCalledAgent(item.conversationId)
    if ((inFront || spoken) && !failed) return
    const noun = item.kind === 'routine' ? 'Routine' : 'Tour'
    const feminine = item.kind === 'routine' ? 'e' : ''
    pushToast({
      tone: failed ? 'danger' : cancelled ? 'info' : 'ok',
      title: failed ? `${noun} en échec` : cancelled ? `${noun} annulé${feminine}` : `${noun} terminé${feminine}`,
      detail: failed && item.outcomeError
        ? `${item.title} · ${summarizeTurnError(item.outcomeError).message}`
        : `${item.projectName} · ${item.title}`,
      durationMs: failed ? 12_000 : undefined,
      onOpen: () => void openFleetConversationRef.current(item.projectId, item.conversationId),
    })
  }

  useEffect(() => {
    window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(sidebarWidth))
  }, [sidebarWidth])

  useEffect(() => {
    function clampToViewport() {
      setSidebarWidth((current) => clampSidebarWidth(current))
    }
    window.addEventListener('resize', clampToViewport)
    return () => window.removeEventListener('resize', clampToViewport)
  }, [])

  useEffect(() => {
    let ignore = false
    const params = new URLSearchParams(window.location.search)
    const linkedProject = params.get('project')
    const linkedConversation = params.get('conversation')
    if (linkedProject && linkedConversation) {
      writeLastActiveLocation(window.localStorage, { projectId: linkedProject, conversationId: linkedConversation })
      params.delete('project')
      params.delete('conversation')
      const query = params.toString()
      window.history.replaceState(window.history.state, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`)
    }
    const savedLocation = readLastActiveLocation(window.localStorage)
    if (savedLocation === null) {
      setLocationRestored(true)
      void retryUntilAvailable(() => listProjects(), { cancelled: () => ignore }).then((projects) => {
        const maison = projects?.find((project) => project.maison && !project.archived_at)
        if (!ignore && maison) setSelectedProject((current) => current ?? maison)
      })
      return () => {
        ignore = true
      }
    }

    void retryUntilAvailable(
      () => listProjects(),
      { cancelled: () => ignore },
    )
      .then(async (projects) => {
        if (ignore || projects === null) return
        const project = restoreProject(projects, savedLocation)
        if (project === null) {
          setLocationRestored(true)
          return
        }

        setSelectedProject(project)
        const rememberedProjectStillExists = project.id === savedLocation.projectId
        try {
          const conversations = await listProjectConversations(project.id)
          if (ignore) return
          setSelectedConversation(restoreConversation(
            conversations,
            rememberedProjectStillExists ? savedLocation.conversationId : null,
          ))
        } catch {
          // La sidebar gère son propre chargement ; le projet reste restauré.
        }
        if (!ignore) setLocationRestored(true)
      })

    return () => {
      ignore = true
    }
  }, [])

  useEffect(() => {
    if (!locationRestored) return
    const location = locationForSelection(selectedProject, selectedConversation)
    if (location !== null) writeLastActiveLocation(window.localStorage, location)
  }, [
    locationRestored,
    selectedProject?.id,
    selectedConversation?.id,
    selectedConversation?.project_id,
  ])

  function handleSidebarResizeStart(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    event.preventDefault()

    const startX = event.clientX
    const startWidth = sidebarWidth
    document.body.classList.add('is-resizing-sidebar')

    function handlePointerMove(moveEvent: PointerEvent) {
      setSidebarWidth(clampSidebarWidth(startWidth + moveEvent.clientX - startX))
    }

    function handlePointerUp() {
      document.body.classList.remove('is-resizing-sidebar')
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', handlePointerUp)
    }

    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', handlePointerUp)
  }

  function handleSidebarResizeKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 32 : 12
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      setSidebarWidth((current) => clampSidebarWidth(current - step))
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      setSidebarWidth((current) => clampSidebarWidth(current + step))
    } else if (event.key === 'Home') {
      event.preventDefault()
      setSidebarWidth(MIN_SIDEBAR_WIDTH)
    } else if (event.key === 'End') {
      event.preventDefault()
      setSidebarWidth(maxSidebarWidth())
    }
  }

  useEffect(() => {
    function syncHelpHash() {
      const match = window.location.hash.match(/^#help\/([a-z0-9-]+)$/)
      if (!match) return
      setHelpSlug(match[1]!)
      setWorkspaceView('settings')
    }
    syncHelpHash()
    window.addEventListener('hashchange', syncHelpHash)
    return () => window.removeEventListener('hashchange', syncHelpHash)
  }, [])

  function openInspector(view: InspectorView) {
    if (view !== inspector && !confirmLeaveMemory()) return
    if (view === 'dashboard') {
      if (selectedProject !== null) openProjectSection(storedProjectSection(selectedProject.id))
      return
    }
    setProjectSurface(null)
    lastInspectorViews.current[inspectorGroupOf(view).title] = view
    setInspector(view)
    setWorkspaceView('conversations')
  }

  function closeInspector() {
    if (!confirmLeaveMemory()) return
    if (inspector === 'dashboard') setProjectSurface(null)
    setInspector(null)
  }

  function openProjectSection(section: ProjectSection) {
    if (selectedProject === null) return
    const layout = section === 'todos' ? 'docked' : 'full'
    window.localStorage.setItem(`pupitre:dashboard-tab:${selectedProject.id}`, section)
    setProjectSurface({ section, layout })
    setInspector(layout === 'docked' ? 'dashboard' : null)
    setWorkspaceView('conversations')
  }

  const selectedProjectId = selectedProject?.id ?? null
  const toolFileAccess = useMemo(() => (
    selectedProjectId === null
      ? null
      : createToolFileAccess(selectedProjectId, selectedConversation?.id ?? null)
  ), [selectedProjectId, selectedConversation?.id])

  function closeProjectSurface() {
    setProjectSurface(null)
    if (inspector === 'dashboard') setInspector(null)
  }

  function handleTodoCreated() {
    setEditingTodo(null)
    setNewConversationDraft('')
    setNewConversationAttachments([])
    todos.refresh()
    openProjectSection('todos')
    setTodoPanelRequest((value) => value + 1)
  }

  /** « Nouvelle tâche » : le composer d'une nouvelle conversation, en mode tâche. */
  function handleTodoCreate(seed?: { ticketId: string; ticketKey: string; branch: string | null }) {
    if (!confirmLeaveMemory() || selectedProject === null) return
    setSelectedConversation(null)
    setConversationSeed(seed ?? null)
    setEditingTodo(null)
    setNewConversationDraft('')
    setNewConversationAttachments([])
    setIsCreatingConversation(true)
    setShowSwitchModel(false)
    openProjectSection('todos')
    setTodoPanelRequest((value) => value + 1)
    setTodoMode(true)
    setWorkspaceView('conversations')
  }

  /** Ouvre la conversation liée, ou une nouvelle conversation préremplie avec
   *  la tâche : message, pièces jointes, modèle, branche et ticket. */
  function handleTodoToConversation(item: TodoItem) {
    if (item.conversation_id) { void handleGitConversationSelect(item.conversation_id); return }
    loadTodoInComposer(item, false)
  }

  /** Recharge la tâche dans le composer en mode Tâche : l'envoi la remplace. */
  function handleTodoEdit(item: TodoItem) {
    loadTodoInComposer(item, true)
  }

  function loadTodoInComposer(item: TodoItem, edit: boolean) {
    if (!confirmLeaveMemory() || selectedProject === null) return
    // Le brouillon local du projet primerait sur le message de la tâche.
    try { localStorage.removeItem(newConversationDraftStorageKey(selectedProject.id, item.ticket_id)) } catch { /* stockage indisponible */ }
    setSelectedConversation(null)
    setEditingTodo(edit ? item : null)
    setConversationSeed({
      todoId: item.id,
      ticketId: item.ticket_id,
      ticketKey: ticketLinks.get(item.ticket_id ?? '')?.ticketKey ?? null,
      branch: item.target_branch || null,
      config: {
        presetId: item.preset_id ?? null,
        provider: item.provider,
        model: item.model,
        effort: item.effort ?? 'high',
        speed: item.speed ?? 'standard',
        permissionMode: item.permission_mode ?? null,
      },
    })
    setNewConversationDraft(item.message)
    setNewConversationAttachments(item.attachments)
    setIsCreatingConversation(true)
    setShowSwitchModel(false)
    setTodoMode(edit)
    setWorkspaceView('conversations')
  }

  function confirmLeaveMemory(): boolean {
    if (inspector !== 'memory' || !memoryDirty) return true
    if (!window.confirm('Abandonner les modifications mémoire non enregistrées ?')) return false
    setMemoryDirty(false)
    return true
  }

  const stableProjectSelect = useStableHandler(handleProjectSelect)
  const stableConversationSelect = useStableHandler(handleConversationSelect)
  const stableConversationCreate = useStableHandler(handleConversationCreate)
  const stableAskJarvis = useStableHandler((question: string) => {
    setJarvisOpen(true)
    jarvisRef.current?.ask(question)
  })
  const stableStartFromContext = useStableHandler(handleStartFromContext)
  const stableConversationClosed = useStableHandler(handleConversationClosed)
  const handleSidebarRead = useStableHandler(() => setRailReadVersion((current) => current + 1))
  const handleRailProjectUpdated = useStableHandler((project: Project) => {
    setSelectedProject((current) => (current?.id === project.id ? project : current))
  })
  const handleRailProjectRemoved = useStableHandler((project: Project, remaining: Project[]) => {
    setProjectListVersion((version) => version + 1)
    if (selectedProject?.id !== project.id) return
    setSelectedConversation(null)
    setIsCreatingConversation(false)
    setConversationSeed(null)
    setInspector(null)
    setSelectedProject(remaining[0] ?? null)
    setWorkspaceView('conversations')
  })

  function handleProjectSelect(project: Project) {
    if (!confirmLeaveMemory()) return
    setTodoPanelRequest(0)
    if (project.id !== selectedProject?.id) {
      setProjectSurface(null)
      if (inspector === 'dashboard') setInspector(null)
      setTodoMode(false)
      setEditingTodo(null)
      setSelectedConversation(null)
      setConversationSeed(null)
      setNewConversationDraft('')
      setNewConversationAttachments([])
      setIsCreatingConversation(false)
      setShowSwitchModel(false)
    }
    // Cliquer un avatar de projet dans le rail ramène toujours à ses
    // conversations, même si le projet était déjà sélectionné.
    setWorkspaceView('conversations')
    setSelectedProject(project)
  }

  function handleConversationSelect(conversation: Conversation) {
    setFocusEventId(null)
    if (!confirmLeaveMemory()) return
    setMobileNavigationOpen(false)
    setSelectedConversation(conversation)
    setEditingTodo(null)
    setConversationSeed(null)
    setNewConversationDraft('')
    setNewConversationAttachments([])
    setIsCreatingConversation(false)
    setShowSwitchModel(false)
    setWorkspaceView('conversations')
  }

  function handleConversationCreate() {
    track('conversation.new', {}, selectedProject?.id ?? null)
    if (!confirmLeaveMemory()) return
    setMobileNavigationOpen(false)
    if (selectedProject === null) return
    setSelectedConversation(null)
    setEditingTodo(null)
    setConversationSeed(null)
    setNewConversationDraft('')
    setNewConversationAttachments([])
    setIsCreatingConversation(true)
    setShowSwitchModel(false)
    closeProjectSurface()
    setWorkspaceView('conversations')
  }

  async function handleMaisonInterview() {
    if (selectedProject === null || !confirmLeaveMemory()) return
    track('maison.interview', {}, selectedProject.id)
    try {
      const conversation = await startConversationInProject(selectedProject.id, MAISON_INTERVIEW_KICKOFF, null, { kickoff: true, title: 'Faire connaissance' })
      closeProjectSurface()
      setWorkspaceView('conversations')
      handleConversationCreated(conversation)
    } catch (error) {
      pushToast({ tone: 'danger', title: 'Interview impossible à lancer', detail: error instanceof Error ? error.message : String(error) })
    }
  }

  function handleStartFromTicket(seed: { ticketId: string; branch: string | null; ticketKey: string }) {
    if (!confirmLeaveMemory()) return
    if (selectedProject === null) return
    setConversationSeed(seed)
    setSelectedConversation(null)
    setNewConversationDraft('')
    setNewConversationAttachments([])
    setIsCreatingConversation(true)
    setShowSwitchModel(false)
    closeProjectSurface()
    setWorkspaceView('conversations')
  }

  function handleStartFromContext(seed: { ticketId?: string | null; branch: string | null; ticketKey?: string | null; originType?: 'sentry' | 'problem' | null; originKey?: string | null }) {
    if (!confirmLeaveMemory() || selectedProject === null) return
    setConversationSeed(seed)
    setSelectedConversation(null)
    setNewConversationDraft('')
    setNewConversationAttachments([])
    setIsCreatingConversation(true)
    setShowSwitchModel(false)
    closeProjectSurface()
    setWorkspaceView('conversations')
  }

  function handleConversationClosed() {
    setSelectedConversation(null)
    setConversationSeed(null)
    setIsCreatingConversation(false)
    setConversationListVersion((current) => current + 1)
  }

  /**
   * Le nombre de tours n'est pas déductible ici : la page d'événements chargée
   * peut ne couvrir que la fin du fil. Le sidecar cale donc lui-même la lecture
   * sur son dernier tour répondu, et c'est ce tour qui rend une conversation
   * à lire — d'où la clé de synchronisation.
   */
  function handleConversationRead() {
    if (selectedConversation === null) return
    const syncKey = `${selectedConversation.id}:${answeredCount}`
    if (readSyncKeyRef.current === syncKey) return
    readSyncKeyRef.current = syncKey
    void markConversationRead(selectedConversation.id)
      .then((updated) => {
        setSelectedConversation((current) => current === null || current.id !== updated.id
          ? current
          : {
              ...current,
              last_read_turn: updated.last_read_turn,
              answered_turn: updated.answered_turn,
              digest_turn: updated.digest_turn,
            })
        setRailReadVersion((current) => current + 1)
      })
      .catch(() => { readSyncKeyRef.current = null })
  }

  function handleConversationCreated(conversation: Conversation) {
    const todoId = conversationSeed?.todoId
    if (todoId) void linkTodo(todoId, conversation.id).then(todos.refresh, todos.refresh)
    setSelectedConversation(conversation)
    setConversationSeed(null)
    setNewConversationDraft('')
    setNewConversationAttachments([])
    setIsCreatingConversation(false)
    setConversationListVersion((current) => current + 1)
  }

  function handleProjectUpdated(project: Project) {
    setSelectedProject(project)
    setProjectListVersion((current) => current + 1)
  }

  function handleConversationSwitched(conversation: Conversation) {
    setSelectedConversation(conversation)
    setShowSwitchModel(false)
    setConversationListVersion((current) => current + 1)
  }

  /** Référence de la conversation posée dans le composer d'une nouvelle conversation, sans envoi. */
  function handleContinueElsewhere(source: Conversation) {
    if (!confirmLeaveMemory() || selectedProject === null) return
    try { localStorage.removeItem(newConversationDraftStorageKey(selectedProject.id, source.ticket_id)) } catch { /* stockage indisponible */ }
    setSelectedConversation(null)
    setEditingTodo(null)
    setConversationSeed({
      ticketId: source.ticket_id,
      ticketKey: source.ticket_key ?? null,
      branch: null,
      continuation: { id: source.id, branchLabel: branchOfWorktree(source.worktree_path) },
      config: {
        provider: source.provider,
        model: source.model,
        effort: source.effort ?? 'high',
        speed: source.speed ?? 'standard',
        permissionMode: source.permission_mode ?? null,
      },
    })
    let pendingMessage: string | null = null
    try { pendingMessage = localStorage.getItem(`pupitre:draft:${source.id}`) } catch { /* stockage indisponible */ }
    setNewConversationDraft(continueElsewhereDraft({ ...source, summary: digest?.summary ?? source.summary }, pendingMessage))
    setNewConversationAttachments([])
    setIsCreatingConversation(true)
    setShowSwitchModel(false)
    setTodoMode(false)
    setWorkspaceView('conversations')
  }

  function handleConversationHandoff(conversation: Conversation) {
    setSelectedConversation(conversation)
    setIsCreatingConversation(false)
    setShowSwitchModel(false)
    setConversationListVersion((current) => current + 1)
  }

  function handleDashboardSelect() {
    if (!confirmLeaveMemory()) return
    if (selectedProject === null) return
    openProjectSection('todos')
    setShowSwitchModel(false)
  }

  function handleConversationsSelect() {
    if (!confirmLeaveMemory()) return
    track('nav.home', {}, selectedProject?.id ?? null)
    setInspector(null)
    setProjectSurface(null)
    setWorkspaceView('conversations')
    setShowSwitchModel(false)
  }

  function handleLibrarySelect() {
    if (!confirmLeaveMemory()) return
    openInspector('library')
    setShowSwitchModel(false)
  }

  function handleRoutinesSelect() {
    if (!confirmLeaveMemory()) return
    openInspector('workflows')
    setShowSwitchModel(false)
  }

  function handleActivityOpenChange(open: boolean, tab: BoardTab | null = null) {
    setActivityOpen(open)
    setActivityTab(open ? tab : null)
  }

  function handleFleetSelect() {
    handleActivityOpenChange(!activityOpen)
  }

  recentShortcutRef.current = () => {
    track('shortcut', { key: 'Ctrl Maj L' })
    handleActivityOpenChange(!(activityOpen && activityTab === 'viewed'), 'viewed')
  }

  function handleRecentOpen(item: ViewedConversation) {
    conversationSwitcher.cancel()
    handleActivityOpenChange(false)
    void handleRoutineConversationSelect(item.project_id, item.id)
  }

  async function handleAttentionOpen(item: UnreadConversation) {
    const opened = await handleRoutineConversationSelect(item.project_id, item.id)
    if (!opened) return
    await attention.read(item)
    setRailReadVersion((current) => current + 1)
  }

  function handleDesignSelect() {
    if (!confirmLeaveMemory()) return
    track('design.open')
    setWorkspaceView('design')
    setShowSwitchModel(false)
  }

  navigationShortcutRef.current = (view) => {
    if (view === 'conversations') handleConversationsSelect()
    else if (view === 'fleet') handleFleetSelect()
    else if (view === 'dashboard') handleDashboardSelect()
    else if (view === 'design') handleDesignSelect()
  }

  function handleMemorySelect() {
    openInspector('memory')
    setShowSwitchModel(false)
  }

  function handleHelpSelect(slug?: string) {
    if (!confirmLeaveMemory()) return
    const nextSlug = slug ?? helpSlug ?? 'conversations'
    setHelpSlug(nextSlug)
    setWorkspaceView('settings')
    window.location.hash = `help/${nextSlug}`
    setShowSwitchModel(false)
  }

  function handleSettingsSelect() {
    if (!confirmLeaveMemory()) return
    track('nav.settings')
    setHelpSlug(null)
    setWorkspaceView('settings')
    setShowSwitchModel(false)
  }

  function handleAppearanceSelect() {
    handleSettingsSelect()
    let attempts = 0
    const reveal = () => {
      const card = document.getElementById('settings-appearance')
      if (card !== null) card.scrollIntoView({ block: 'start', behavior: 'smooth' })
      else if (attempts++ < 20) window.setTimeout(reveal, 50)
    }
    window.setTimeout(reveal, 0)
  }

  function handleActivityReportSelect() {
    if (!confirmLeaveMemory()) return
    track('nav.report')
    setWorkspaceView('activity-report')
    setShowSwitchModel(false)
  }

  function handlePaletteViewSelect(view: PaletteView) {
    track('palette.command', { command: `vue ${view}` })
    if (view === 'dashboard') handleDashboardSelect()
    else if (view === 'report') handleActivityReportSelect()
    else if (view === 'settings') handleSettingsSelect()
    else if (view === 'design') handleDesignSelect()
    else if (view === 'fleet') handleFleetSelect()
    else if (view === 'routines') handleRoutinesSelect()
    else if (view === 'library') handleLibrarySelect()
    else if (view === 'memory') handleMemorySelect()
    else handleHelpSelect()
  }

  function handlePaletteSkillLaunch(skill: SkillSummary) {
    if (!confirmLeaveMemory()) return
    if (!selectedProject) return
    setSelectedConversation(null)
    setConversationSeed(null)
    setNewConversationDraft(`$${skill.invocation} `)
    setNewConversationAttachments([])
    setIsCreatingConversation(true)
    setWorkspaceView('conversations')
  }

  async function handlePaletteAction(action: 'test' | 'summary') {
    if (!selectedConversation) return
    setWorkspaceView('conversations')
    if (action === 'test') await createTestInventory(selectedConversation.id)
    else {
      await createSessionSummary(selectedConversation.id)
    }
  }

  async function handleRoutineConversationSelect(projectId: string, conversationId: string, eventId?: number) {
    const project = selectedProject?.id === projectId
      ? selectedProject
      : listProjects().then((items) => items.find((item) => item.id === projectId) ?? null)
    const resolvedProject = await project
    if (!resolvedProject) return false
    const conversation = await findProjectConversation(projectId, conversationId)
    if (!conversation) return false
    setSelectedProject(resolvedProject)
    handleConversationSelect(conversation)
    setFocusEventId(eventId ?? null)
    return true
  }

  async function handleConversationArchive() {
    const conversation = selectedConversation
    if (conversation === null) return
    track('conversation.archive', { archived: true, from: 'header' }, conversation.project_id)
    try {
      await archiveWithUndo(conversation, {
        onArchived: handleConversationClosed,
        onRestored: (restored) => {
          track('conversation.archive', { archived: false, from: 'undo' }, restored.project_id)
          setConversationListVersion((current) => current + 1)
          handleConversationSelect(restored)
        },
      })
    } catch (error: unknown) {
      pushToast({ tone: 'danger', title: 'Archivage impossible', detail: error instanceof Error ? error.message : String(error) })
    }
  }

  async function handleConversationUnarchive() {
    if (selectedConversation === null) return
    track('conversation.archive', { archived: false, from: 'header' }, selectedConversation.project_id)
    const updated = await setConversationArchived(selectedConversation.id, false)
    setSelectedConversation(updated)
    setConversationListVersion((current) => current + 1)
  }

  function handleConversationResumed() {
    if (!selectedConversation?.archived) return
    setSelectedConversation({ ...selectedConversation, archived: false, archived_at: null, archived_by: null })
    setConversationListVersion((current) => current + 1)
  }

  async function handleGitConversationSelect(conversationId: string) {
    if (selectedProject === null) return
    const conversations = await listProjectConversations(selectedProject.id)
    const conversation = conversations.find((item) => item.id === conversationId)
    if (conversation) handleConversationSelect(conversation)
  }

  function renderProjectDashboard() {
    if (selectedProject === null || projectSurface === null) return null
    return <DashboardView
      embedded={projectSurface.layout === 'docked'}
      sectionOnly
      showSectionNavigation={false}
      key={`${selectedProject.id}-${projectSurface.layout}`}
      project={selectedProject}
      activeSection={projectSurface.section}
      onSectionChange={openProjectSection}
      todoCount={todos.items.filter((item) => item.status !== 'done').length}
      todoPanelRequest={todoPanelRequest}
      onRefreshTodos={todos.refresh}
      onCreateTodoFromTicket={(ticket) => handleTodoCreate({ ticketId: ticket.id, ticketKey: ticket.key, branch: ticketLinksOf(ticket).branch ?? null })}
      todoPanel={() => <div className="project-todos">
        <header className="project-tasks-header"><h2>Tâches du projet</h2><button type="button" className="primary-button" onClick={() => handleTodoCreate()}>+ Nouvelle tâche</button></header>
        <TodoList key={selectedProject.id} projectId={selectedProject.id} {...todos} selectedId={editingTodo?.id ?? conversationSeed?.todoId ?? null} ticketLinks={ticketLinks} onChanged={todos.refresh} onOpenConversation={handleTodoToConversation} onOpenOrigin={(conversationId) => void handleGitConversationSelect(conversationId)} onEdit={handleTodoEdit} />
      </div>}
      onConversationSelect={(conversationId) => void handleGitConversationSelect(conversationId)}
      onStartConversation={handleStartFromTicket}
      onOpenSettings={() => setProjectSettingsOpen(true)}
    />
  }

  const titlebarView = workspaceView === 'conversations'
    ? selectedConversation?.title ?? null
    : {
        git: 'Git',
        documents: 'Fichiers',
        design: 'Claude Design',
        dashboard: 'Projet',
        library: 'Skills',
        routines: 'Automatisations',
        fleet: 'Activité',
        'activity-report': 'Rapport d’activité',
        memory: 'Mémoire',
        settings: 'Paramètres',
      }[workspaceView]

  const railView: WorkspaceView = inspector === 'workflows'
    ? 'routines'
    : inspector ?? workspaceView

  const jarvisContext: JarvisActionContext = {
    openConversation: async (projectId, conversationId, eventIds) => {
      const opened = await handleRoutineConversationSelect(projectId, conversationId, eventIds[0])
      if (opened) setJarvisHighlight(eventIds.length > 0 ? { conversationId, eventIds } : null)
    },
    refreshConversations: () => setConversationListVersion((current) => current + 1),
    resolveTicketId: async (projectId, ticketKey) => {
      const conversations = await listProjectConversations(projectId)
      return conversations.find((conversation) => conversation.ticket_key === ticketKey)?.ticket_id ?? null
    },
  }

  const destinations: TitlebarDestination[] = [
    { icon: 'stats', label: 'Rapport', view: 'activity-report', onClick: handleActivityReportSelect },
    { icon: 'sliders', label: 'Réglages', view: 'settings', onClick: handleSettingsSelect },
  ]

  const pendingContextBadge = selectedConversation !== null ? null
    : conversationSeed?.originType === 'sentry' && conversationSeed.originKey ? (
      <span className="conversation-context-badge" title={`Cette conversation sera rattachée à l'issue Sentry ${conversationSeed.originKey}`}>Pour l'issue Sentry {conversationSeed.originKey}</span>
    ) : conversationSeed?.ticketKey ? (() => {
      const key = conversationSeed.ticketKey
      const title = ticketLinks.get(key)?.title
      const label = title ? `${key} · ${ticketTitleWithoutKey(title, key)}` : key
      return <span className="conversation-context-badge" title={`Cette conversation sera rattachée au ticket ${label}`}>Pour le ticket {label}</span>
    })() : null

  const showSidebar = workspaceView === 'conversations'
  const showMobileNavigation = mobileNavigationOpen && showSidebar

  return (
    <ActionFormatContext.Provider value={actionFormat}>
    <UserAvatarContext.Provider value={userAvatar}>
    {/* Le rail se déplie normalement par-dessus la zone de contenu, sans la
        refluer. Impossible dans la vue Design : le panneau est une webview, une
        surface de l'OS, et elle se dessine au-dessus du DOM, donc le rail déplié
        passerait derrière elle et se retrouverait tronqué. On lui donne sa
        largeur dépliée en dur dans cette vue, et il cesse de déborder. */}
    <main
      className={`app-shell ${showSidebar ? '' : 'app-shell--no-sidebar'}${
        workspaceView === 'design' ? ' app-shell--pinned-rail' : ''
      }${showMobileNavigation ? ' app-shell--mobile-navigation' : ''
      }`}
      style={{ '--sidebar-width': `${sidebarWidth}px` } as CSSProperties}
    >
      <Titlebar
        navigationOpen={showMobileNavigation}
        navigationBadge={attention.items.length}
        onNavigationToggle={() => {
          if (!confirmLeaveMemory()) return
          if (!showMobileNavigation) setWorkspaceView('conversations')
          setMobileNavigationOpen(!showMobileNavigation)
        }}
        crumbs={workspaceView === 'conversations' ? [] : [titlebarView]}
        instance={instance}
        onRestart={restartApp}
        destinations={destinations}
        workspaceView={railView}
        call={<VoiceCallPill
          shownConversationId={workspaceView === 'conversations' && projectSurface?.layout !== 'full' ? selectedConversation?.id ?? null : null}
        />}
        island={<>
        <FleetIsland
          items={fleet.items}
          unread={attention.items}
          recent={recentConversations}
          recentError={viewedConversations.error}
          open={activityOpen}
          requestedTab={activityTab}
          switchIndex={conversationSwitcher.state?.visible ? conversationSwitcher.state.index : null}
          onOpenChange={handleActivityOpenChange}
          onRecentRefresh={refreshViewedConversations}
          onOpenRunning={(item) => void handleRoutineConversationSelect(item.projectId, item.conversationId)}
          onOpenUnread={(item) => void handleAttentionOpen(item)}
          onOpenViewed={handleRecentOpen}
          onRead={async (item) => {
            await attention.read(item)
            setRailReadVersion((current) => current + 1)
          }}
          onReadAll={async () => {
            await attention.readAll()
            setRailReadVersion((current) => current + 1)
          }}
        />
        {/* Jarvis vit à côté de l'île : les contrôles de fenêtre gardent le
            bord droit, et son panneau s'ouvre sous lui. */}
        <Jarvis
          ref={jarvisRef}
          open={jarvisOpen}
          onOpenChange={(open) => {
            if (open) track('jarvis.open')
            setJarvisOpen(open)
          }}
          projectId={selectedProject?.id ?? null}
          conversationId={selectedConversation?.id ?? null}
          context={jarvisContext}
        />
        </>}
      />
      <ToastHost>
        <NudgeStack
          nudges={nudges}
          hiddenConversationId={workspaceView === 'conversations' ? selectedConversationId : null}
          onOpen={(projectId, conversationId) => void handleRoutineConversationSelect(projectId, conversationId)}
        />
      </ToastHost>
      <Rail
        selectedProject={selectedProject}
        projectListVersion={projectListVersion}
        conversationListVersion={conversationListVersion + railReadVersion}
        onProjectSelect={stableProjectSelect}
        onProjectCreated={stableProjectSelect}
        onProjectUpdated={handleRailProjectUpdated}
        onProjectRemoved={handleRailProjectRemoved}
        workspaceView={railView}
        liveConversationsByProject={liveConversationsByProject}
        quotas={quotas.snapshot}
        quotaProviders={quotas.visibleProviders}
      />
      {showSidebar ? (
      <>
      <Sidebar
        selectedProject={selectedProject}
        selectedConversation={selectedConversation}
        nudges={nudges.items}
        activeSection={projectSurface?.section ?? null}
        onSectionSelect={(section) => {
          setMobileNavigationOpen(false)
          track('project.tab', { tab: section === null ? 'conversations' : section === 'todos' ? 'tasks' : section }, selectedProject?.id ?? null)
          if (section === null) handleConversationsSelect()
          else openProjectSection(section)
        }}
        todoCount={todos.items.filter((item) => item.status !== 'done').length}
        onProjectSelect={stableProjectSelect}
        onConversationSelect={stableConversationSelect}
        onConversationCreate={stableConversationCreate}
        onConversationCreateFromContext={stableStartFromContext}
        onAskJarvis={stableAskJarvis}
        onConversationClosed={stableConversationClosed}
        isCreatingConversation={isCreatingConversation}
        onConversationRead={handleSidebarRead}
        conversationListVersion={conversationListVersion}
        runningSubtasks={runningSubtasks}
        workspaceView={workspaceView}
        activeFleet={fleet.items}
        ticketLinks={ticketLinks}
        sentryLinks={sentryLinks}
      />
      <div
        className="sidebar-resize-handle"
        role="separator"
        aria-label="Redimensionner la barre latérale"
        aria-orientation="vertical"
        aria-valuemin={MIN_SIDEBAR_WIDTH}
        aria-valuemax={maxSidebarWidth()}
        aria-valuenow={sidebarWidth}
        tabIndex={0}
        title="Glisser pour redimensionner · double-cliquer pour réinitialiser"
        onPointerDown={handleSidebarResizeStart}
        onKeyDown={handleSidebarResizeKeyDown}
        onDoubleClick={() => setSidebarWidth(DEFAULT_SIDEBAR_WIDTH)}
      >
        <span aria-hidden="true" />
      </div>
      </>
      ) : null}

      <section className="workspace" aria-label={titlebarView ?? 'Conversation'}>
        <div className="workspace-split">
        <div
          className={`conversation-workspace${workspaceView === 'conversations' && inspector ? ' has-inspector' : ''}`}
          style={{ '--inspector-width': `${inspectorWidth}px` } as CSSProperties}
        >
        <Suspense fallback={<div className="empty-state"><p>Chargement…</p></div>}>
        {workspaceView === 'design' ? <DesignView />
        : workspaceView === 'settings' ? <SettingsShell instance={instance} quotas={quotas.snapshot} helpSlug={helpSlug} />
        : workspaceView === 'activity-report' ? (
          <div className="activity-report-shell">
            {time.snapshot ? (
              <div className="activity-report-level">
                <LevelCard snapshot={time.snapshot} mode={time.mode} agentRunning={fleet.items.length > 0} onToggle={time.toggleMode} />
              </div>
            ) : null}
            <ActivityReportView key={reportRequest?.nonce} initialTab={reportRequest?.tab} onOpenConversation={(projectId, conversationId) => void handleRoutineConversationSelect(projectId, conversationId)} />
          </div>
        )
        : selectedProject === null ? <div className="empty-state"><p>Sélectionne un projet pour commencer.</p><button type="button" className="primary-button empty-state-navigation" onClick={() => setMobileNavigationOpen(true)}>Choisir un projet</button></div>
        : projectSurface?.layout === 'full' ? (
          <>
            <header className="conversation-header project-surface-header">
              <div className="conversation-title-block">
                <h1>{PROJECT_SECTIONS.find((section) => section.id === projectSurface.section)?.label}</h1>
              </div>
            </header>
            {renderProjectDashboard()}
          </>
        )
        : selectedConversation === null && !isCreatingConversation ? (
          <div className="empty-state">
            <div className="workspace-welcome"><h1>{selectedProject.name}</h1>{selectedProject.maison
              ? <p>Le point de départ des demandes qui ne relèvent d’aucun projet. Tes agents y notent ce qu’ils apprennent sur toi, dans le dossier wiki, pour ne pas te le redemander.</p>
              : <p>Retrouve les tâches et le suivi dans le panneau projet.</p>}<div className="todo-detail-actions">{selectedProject.maison ? <button className="primary-button" onClick={() => void handleMaisonInterview()} title="Cinq questions, chacune peut être passée">Faire connaissance</button> : null}<button className={selectedProject.maison ? 'secondary-button' : 'primary-button'} onClick={handleConversationCreate}>Nouvelle conversation</button>{selectedProject.maison ? null : <button className="secondary-button" onClick={() => openInspector('dashboard')}>Tâches du projet</button>}</div><InactiveProjectResume key={selectedProject.id} projectId={selectedProject.id} onResume={(conversationId) => void handleGitConversationSelect(conversationId)} /></div>
          </div>
        ) : (
          <>
            <ConversationHeader
              project={selectedProject}
              conversation={selectedConversation}
              pendingContext={pendingContextBadge}
              ticketLinks={ticketLinks}
              sentryLinks={sentryLinks}
              threadTools={threadTools}
              onOpenAppearance={handleAppearanceSelect}
              answeredCount={answeredCount}
              onArchive={() => void handleConversationArchive()}
              onUnarchive={() => void handleConversationUnarchive()}
            />
            <ToolFileContext.Provider value={toolFileAccess}>
            <Chat
              key={selectedConversation === null
                ? `chat-new-${selectedProject.id}-${conversationSeed?.ticketId ?? ''}-${newConversationDraft}`
                : `chat-${selectedConversation.id}`}
              events={selectedConversation === null ? [] : events}
              connection={connection}
              retryAt={retryAt}
              conversation={selectedConversation}
              project={selectedProject}
              quotas={quotas.snapshot}
              onConversationCreated={handleConversationCreated}
              onMessageSent={handleConversationResumed}
              onOpenConversation={openConversationFromVoice}
              focusEventId={focusEventId}
              highlightEventIds={jarvisHighlight !== null && jarvisHighlight.conversationId === selectedConversation?.id ? jarvisHighlight.eventIds : null}
              onClearHighlight={() => setJarvisHighlight(null)}
              todoMode={todoMode}
              onTodoModeChange={(mode) => { setTodoMode(mode); if (!mode) setEditingTodo(null) }}
              onTodoCreated={handleTodoCreated}
              editingTodoId={editingTodo?.id ?? null}
              initialFinish={editingTodo?.finish}
              onConversationRead={handleConversationRead}
              onRunningSubtasksChange={setRunningSubtasks}
              onThreadToolsChange={setThreadTools}
              initialMessage={newConversationDraft}
              initialAttachments={newConversationAttachments}
              initialConfig={conversationSeed
                ? { branch: conversationSeed.branch, ticketKey: conversationSeed.ticketKey, ...conversationSeed.config }
                : undefined}
              ticketId={conversationSeed?.ticketId ?? null}
              continuation={conversationSeed?.continuation ?? null}
              originType={conversationSeed?.originType ?? null}
              originKey={conversationSeed?.originKey ?? null}
              problemPlanIndex={conversationSeed?.problemPlanIndex ?? null}
              problemIds={conversationSeed?.problemIds}
              problemPlanIndices={conversationSeed?.problemPlanIndices}
              missionTitle={conversationSeed?.missionTitle}
              onHandoff={() => { if (selectedConversation !== null) handleContinueElsewhere(selectedConversation) }}
              onSwitchModel={() => setShowSwitchModel(true)}
            />
            </ToolFileContext.Provider>
            {showSwitchModel && selectedConversation !== null ? (
              <SwitchModelModal
                key={`switch-model-${selectedConversation.id}`}
                conversation={selectedConversation}
                events={events}
                project={selectedProject}
                quotas={quotas.snapshot}
                onClose={() => setShowSwitchModel(false)}
                onSwitched={handleConversationSwitched}
                onHandoff={handleConversationHandoff}
              />
            ) : null}
          </>
        )}
        </Suspense>
        <div
          className={`workspace-inspector-slot${workspaceView === 'conversations' && inspector ? ' is-open' : ''}`}
        >
        {workspaceView === 'conversations' && inspector ? <WorkspaceInspector
          view={inspector}
          width={inspectorWidth}
          onWidthChange={setInspectorWidth}
          onViewChange={openInspector}
          onClose={closeInspector}
          title={inspector === 'dashboard' && projectSurface ? PROJECT_SECTIONS.find((section) => section.id === projectSurface.section)?.label : undefined}
        >
          <Suspense fallback={<p className="list-empty">Chargement…</p>}>
        {inspector === 'library' ? (
          <SkillsLibrary project={selectedProject} />
        ) : inspector === 'routines' ? (
          <RoutinesView
            key={selectedProject?.id}
            initialProject={selectedProject}
            onConversationSelect={(projectId, conversationId) => void handleRoutineConversationSelect(projectId, conversationId)}
          />
        ) : inspector === 'memory' ? (
          <MemoryView onDirtyChange={setMemoryDirty} />
        ) : selectedProject === null ? (
          <div className="empty-state">
            <p>Sélectionnez un projet pour commencer.</p>
          </div>
        ) : inspector === 'dashboard' ? (
          renderProjectDashboard()
        ) : inspector === 'workflows' && selectedProject ? (
          <WorkflowsView key={selectedProject.id} project={selectedProject} onConversationSelect={handleConversationSelect} />
        ) : null}
          </Suspense>
        </WorkspaceInspector> : null}
        </div>
        </div>
        </div>
      </section>
      <CommandPalette
        open={paletteOpen}
        onOpenChange={(open) => {
          if (open && !paletteOpen) {
            track('palette.open')
            void refreshViewedConversations()
          }
          setPaletteOpen(open)
        }}
        currentProject={selectedProject}
        currentConversation={selectedConversation}
        onProjectSelect={handleProjectSelect}
        onConversationSelect={async (projectId, conversationId) => { await handleRoutineConversationSelect(projectId, conversationId) }}
        onSkillLaunch={handlePaletteSkillLaunch}
        onViewSelect={handlePaletteViewSelect}
        onAction={handlePaletteAction}
        instance={instance}
        onPromotionSelect={handleSettingsSelect}
        recentConversations={recentConversations ?? []}
      />
      {projectSettingsOpen && selectedProject ? (
        <ProjectSettingsDialog
          project={selectedProject}
          onClose={() => setProjectSettingsOpen(false)}
          onUpdated={handleProjectUpdated}
        />
      ) : null}
      {restartStatus !== 'idle' ? (
        <div className={`app-restart-status ${restartStatus === 'error' ? 'is-error' : ''}`} role={restartStatus === 'error' ? 'alert' : 'status'}>
          <span aria-hidden="true">{restartStatus === 'error' ? '×' : '↻'}</span>
          <span>{restartStatus === 'error' ? 'Redémarrage impossible · réessaie avec Ctrl+Maj+R' : 'Redémarrage de Pupitre…'}</span>
        </div>
      ) : null}
    </main>
    </UserAvatarContext.Provider>
    </ActionFormatContext.Provider>
  )
}

export default App
