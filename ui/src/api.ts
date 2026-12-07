import type { ActionFormat } from './actionHeadings'
import type {
  AppEvent,
  Conversation,
  ConversationSpeed,
  Debrief,
  DesignReachability,
  DashboardPayload,
  DashboardIntegration,
  GitDiff,
  GitCommitResult,
  GitPushCommit,
  GitSnapshot,
  CodeConversationCommits,
  CodeFile,
  CodeSource,
  FleetItem,
  IntegrationType,
  SearchResult,
  Project,
  ProjectGroup,
  ProjectLaunchConfig,
  ProjectLaunchSlot,
  ProjectIntegration,
  ProjectCostReport,
  MemoryDocument,
  MemoryFile,
  Preset,
  PresetPermissionMode,
  Provider,
  QuotaSnapshot,
  Routine,
  RoutineRun,
  SessionSummary,
  AppNotification,
  AttentionItem,
  ConversationNudge,
  UnreadConversation,
  ViewedConversation,
  ConversationReference,
  SkillDetail,
  SkillSummary,
  StoredEvent,
  SubtaskResult,
  TicketNote,
  TestInventory,
  TestScope,
  Workflow,
  Attachment,
  FilesystemScope,
  TimeSnapshot,
  HtmlDocument,
  SentryInboxPayload,
  SentryIssue,
  Problem,
  ProblemAxisRun,
  ProblemCapture,
  ProblemProjectPayload,
  InstanceHealth,
  PromotionState,
  PromotionMission,
  SidecarJournal,
  JarvisAskInput,
  JarvisJob,
  JarvisMode,
  TriageState,
} from './types'
import type { QuotaThresholds } from './quotaSignals'
import { httpUrl } from './transport'

interface ErrorResponse {
  error?: string
}

export interface CreateProjectInput {
  name: string
  path: string
}

export interface CreateConversationInput {
  projectId: string
  presetId?: string | null
  provider: Provider
  model: string
  effort?: string
  speed?: ConversationSpeed
  permissionMode?: PresetPermissionMode | null
  /** Fait naître la conversation sur cette branche, dans un worktree dédié. */
  branch?: string | null
  /** Dépôt du projet qui porte la branche ; absent = dépôt racine. */
  repositoryPath?: string | null
  workspaces?: Array<{ branch: string; repositoryPath: string }>
  ticketId?: string | null
  /** Sans branche choisie, la conversation reprend le worktree de cette source. */
  continuedFrom?: string | null
  originType?: 'sentry' | 'problem' | null
  originKey?: string | null
  problemPlanIndex?: number | null
  problemIds?: string[]
  problemPlanIndices?: Record<string, number[]>
  missionTitle?: string
  message: string
  images?: string[]
  attachments?: Attachment[]
  /** Le message lance l'agent sans s'afficher : il parle le premier. */
  kickoff?: boolean
  /** Titre de la conversation quand le message n'est pas affiché. */
  title?: string
}

export interface SendMessageInput {
  message: string
  images?: string[]
  attachments?: Attachment[]
}

export interface ModelConfigInput {
  provider: Provider
  model: string
  effort: string | null
  speed: ConversationSpeed | null
}

export interface PresetInput {
  name: string
  provider: Provider
  model: string
  effort: string | null
  speed: ConversationSpeed | null
  permission_mode?: PresetPermissionMode | null
}

export interface WorkflowInput {
  projectId: string
  name: string
  skillId: string
  prompt: string
  presetId: string | null
  provider?: Provider
  model?: string
  effort?: string | null
  speed?: ConversationSpeed | null
}

export interface RoutineInput {
  operation?: 'devlog' | 'health' | 'production' | null
  kind?: 'prompt' | 'workflow' | 'command'
  command?: string | null
  projectId: string
  name: string
  schedule: string
  workflowId: string | null
  prompt: string | null
  presetId: string | null
  provider: Provider
  model: string
  effort: string | null
  speed: ConversationSpeed | null
  enabled: boolean
}

export interface Settings {
  quotaThresholds?: QuotaThresholds
  /** Providers dont la barre latérale affiche le quota. Absent : tous. */
  quotaVisibleProviders?: Provider[]
  /** Ordre des jauges de quota ; les providers absents suivent dans l'ordre par défaut. */
  quotaProviderOrder?: Provider[]
  longTaskThresholdSeconds?: number
  filesystemScope?: FilesystemScope
  actionFormat?: ActionFormat
  integrationTokens?: Record<string, boolean>
  /** Contexte d'un tour à vide, mesuré par « Vérifier en réel ». */
  contextBaseline?: number
  /** Dernière page Claude Design visitée, pour rouvrir la vue dessus. `null`
   *  efface la reprise. Le sidecar refuse toute URL hors `claude.ai/design`. */
  designLastUrl?: string | null
  /** Lecture seule : un jeton d'extension Chrome existe côté sidecar. */
  visualFeedbackPaired?: boolean
  ticketAuditConfig?: {
    provider: Provider
    model: string
    effort: string
    speed: ConversationSpeed
  }
  activityReportHour?: string
  /** Minutes entre deux passes de la veille Haiku ; 0 la coupe. */
  nudgeIntervalMinutes?: number
  droppedFilePaths?: boolean
  userAvatar?: string | null
}

export interface RunningApplication {
  id: string
  name: string
  projectId: string
  projectName: string
  workspace: string
  branch: string | null
  ticket?: { key: string; title: string; url: string | null } | null
  cwd: string
  process: string
  pid: number
  port: number
  url: string
}

export const getRunningApplications = (): Promise<RunningApplication[]> => fetchJson('/api/applications')

export type ActivityEvidence = { motif_id: string; kind: 'conversation' | 'commit' | 'ticket' | 'problem'; ref: string; project_id: string; label: string; day: string }
export type ActivityMotif = { id: string; project_id: string; kind: 'recurrence' | 'stabilize' | 'practice' | 'idea'; title: string; statement: string; status: 'open' | 'stabilized' | 'dismissed' | 'handled'; first_seen_day: string; last_seen_day: string; returned_at: string | null; todo_id: string | null; stars: number | null; stars_previous: number | null; stars_changed_day: string | null; rank: number | null; rank_reason: string | null; evidence: ActivityEvidence[] }
export interface ActivityReportTicket { id: string; key: string; title: string; externalUrl: string | null }
export interface ActivityReportMergeRequest { ref: string; iid: number; project: string; title: string; url: string; state: string; ticketKey: string; createdAt: string }
export interface ActivityReportTicketReady { ticketId: string; key: string; title: string; externalUrl: string | null; toStatus: string; changedAt: string }
export interface ActivityReportCommit { sha: string; repositoryPath: string; branch: string; subject: string; productMessage: string | null; linesAdded: number | null; linesRemoved: number | null; committedAt: string; conversationId: string | null; isMerge: boolean }
export interface AgendaProject { id: string; name: string; color: string; group?: { id: string; name: string; color: string } | null }
export interface AgendaBlock { projectId: string; source: 'presence' | 'agent'; day: string; start: string; end: string; conversationId: string | null }
export interface AgendaRange { from: string; to: string; blocks: AgendaBlock[]; totals: Record<string, Record<string, { totalMs: number; userMs: number; agentMs: number }>>; projects: AgendaProject[] }
export interface AgendaArchive { year: number; years: number[]; weeks: Array<{ week: string; projects: Record<string, { totalMs: number; userMs: number }> }>; projects: AgendaProject[] }
export interface ActivityReportProject {
  personal?: boolean;
  projectId: string; projectName: string; userMs: number; agentMs: number; linesAdded: number; linesRemoved: number; unlinkedCommitCount: number
  topics: Array<{ title: string; detail: string; conversationIds: string[] }>
  conversations: Array<{ id: string; title: string; ticketId: string | null; ticketKey: string | null; startedDay: string; turns: number }>
  commits: ActivityReportCommit[]
  tickets: ActivityReportTicket[]
  mergeRequests: ActivityReportMergeRequest[]
  ticketsReady: ActivityReportTicketReady[]
  todosDone: Array<{ id: string; title: string }>
}
export interface ActivityReport {
  day: string; generatedAt: string; summary: string | null
  totals: { userMs: number; agentMs: number; commits: number; mergeRequests: number; ticketsReady: number; linesAdded: number; linesRemoved: number; conversations: number }
  projects: ActivityReportProject[]
  retro: { created: string[]; updated: string[]; stabilized: string[]; returned: string[]; error: string | null }
}
export interface ActivityReportIndex { days: Array<{ day: string; generated_at: string; projectCount: number; commits: number; mergeRequests: number; ticketsReady: number; userMs: number }>; retro: { motifs: ActivityMotif[]; projects: AgendaProject[] }; run: { running: boolean; runningDay: string | null } }

export const getSidecarJournal = (): Promise<SidecarJournal> => fetchJson('/api/sidecar-journal')
export const getActivityReportIndex = (): Promise<ActivityReportIndex> => fetchJson('/api/activity-reports')
export const getActivityReport = (day: string): Promise<ActivityReport> => fetchJson(`/api/activity-reports/${routeId(day)}`)
export const getActivityAgenda = (from: string, to: string): Promise<AgendaRange> => fetchJson(`/api/activity-reports/agenda?from=${from}&to=${to}`)
export interface CalendarEvent { id: string; title: string; start: string; end: string; allDay: boolean }
export interface CalendarRange { configured: boolean; events: CalendarEvent[]; error: string | null }
export const getCalendarEvents = (from: string, to: string): Promise<CalendarRange> => fetchJson(`/api/activity-reports/calendar?from=${from}&to=${to}`)
export const getActivityArchive = (year: number): Promise<AgendaArchive> => fetchJson(`/api/activity-reports/archive?year=${year}`)
export const runActivityTriage = (): Promise<{ errors: string[]; retro: ActivityReportIndex['retro'] }> => fetchJson('/api/activity-reports/triage', jsonPost({}))
export const runActivityReport = (day: string): Promise<ActivityReport | null> => fetchJson('/api/activity-reports/run', jsonPost({ day }))
export const dismissActivityMotif = (id: string): Promise<ActivityMotif> => fetchJson(`/api/activity-motifs/${routeId(id)}/dismiss`, jsonPost({}))
export const createActivityMotifTask = (id: string): Promise<{ motif: ActivityMotif }> => fetchJson(`/api/activity-motifs/${routeId(id)}/task`, jsonPost({}))

export interface UiEventPayload { at: string; name: string; projectId?: string | null; props?: Record<string, string | number | boolean> }
export interface UsageReport {
  since: string
  until: string
  catalog: Array<{ feature: string; label: string; area: string; count: number; lastAt: string | null }>
  events: Array<{ name: string; count: number; lastAt: string }>
  daily: Array<{ day: string; count: number }>
  background: Array<{ kind: string; count: number }>
  jarvis: {
    questions: Array<{ path: 'haiku' | 'router' | 'handoff' | 'fast' | 'orchestrate'; count: number; failed: number; medianSeconds: number | null }>
    actions: Array<{ kind: string; proposed: number; done: number; failed: number; ignored: number }>
    costs?: {
      billedUsd: number
      subscriptionUsd: number
      questions: number
      daily: Array<{ day: string; questions: number; billedUsd: number; subscriptionUsd: number }>
      lines: Array<{ label: string; billing: 'api' | 'subscription'; calls: number; usd: number }>
    }
  }
}
export const getUsageReport = (days: number, signal?: AbortSignal): Promise<UsageReport> => fetchJson(`/api/usage?days=${days}`, { signal })
export const postUiEvents = (events: UiEventPayload[], keepalive = false): Promise<void> => fetchVoid('/api/ui-events', { ...jsonPost({ events }), keepalive })

export class ApiError extends Error {
  readonly status: number

  constructor(
    status: number,
    message: string,
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

export function fetchHealth(signal?: AbortSignal): Promise<InstanceHealth> {
  return fetchJson('/api/health', { signal })
}

export function getPromotion(signal?: AbortSignal): Promise<PromotionState> {
  return fetchJson('/api/promotion', { signal })
}

export function getStableHealth(signal?: AbortSignal): Promise<InstanceHealth | { running: false }> {
  return fetchJson('/api/promotion/stable', { signal })
}

export function startPromotion(options: { force?: boolean; timeoutMinutes?: number; skipBuild?: boolean } = {}): Promise<PromotionState> {
  return fetchJson('/api/promotion', jsonPost(options))
}

export function cancelPromotion(): Promise<PromotionState> {
  return fetchJson('/api/promotion', { method: 'DELETE' })
}

export function getPromotionMission(signal?: AbortSignal): Promise<PromotionMission | null> {
  return fetchJson('/api/promotion/mission', { signal })
}

export function startPromotionMission(): Promise<PromotionMission> {
  return fetchJson('/api/promotion/mission', jsonPost({}))
}

// En développement, Vite peut répondre 502/503 pendant que Tauri compile puis
// démarre le sidecar. Les lectures initiales peuvent donc être rejouées sans
// risque ; les écritures restent volontairement en échec immédiat.
const READ_RETRY_DELAYS_MS = [250, 500, 1_000, 2_000, 3_000, 3_000]

function isReadRequest(init?: RequestInit): boolean {
  const method = init?.method?.toUpperCase() ?? 'GET'
  return method === 'GET' || method === 'HEAD'
}

function isRetryableReadFailure(error: unknown): boolean {
  if (error instanceof ApiError) {
    return error.status === 502 || error.status === 503 || error.status === 504
  }
  return error instanceof TypeError
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

async function ensureOk(response: Response): Promise<Response> {
  if (response.ok) return response

  let message = `Erreur HTTP ${response.status}`
  try {
    const body = (await response.json()) as ErrorResponse
    if (body.error) message = body.error
  } catch {
    // La réponse d'erreur ne contient pas de JSON exploitable.
  }
  throw new ApiError(response.status, message)
}

async function fetchJson<T>(
  input: string,
  init?: RequestInit,
): Promise<T> {
  const retryRead = isReadRequest(init)
  let attempt = 0

  while (true) {
    try {
      const response = await ensureOk(await fetch(httpUrl(input), init))
      return response.json() as Promise<T>
    } catch (error) {
      const signalAborted = init?.signal?.aborted === true
      if (
        !retryRead
        || signalAborted
        || isAbortError(error)
        || !isRetryableReadFailure(error)
        || attempt >= READ_RETRY_DELAYS_MS.length
      ) {
        throw error
      }
      await new Promise((resolve) => setTimeout(resolve, READ_RETRY_DELAYS_MS[attempt]))
      attempt += 1
    }
  }
}

async function fetchVoid(
  input: string,
  init?: RequestInit,
): Promise<void> {
  await ensureOk(await fetch(httpUrl(input), init))
}

function jsonPost(body: unknown): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }
}

function jsonPut(body: unknown): RequestInit {
  return {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }
}

function routeId(id: string): string {
  return encodeURIComponent(id)
}

export function getHealth(): Promise<{ ok: true }> {
  return fetchJson('/api/health')
}

export function getHtmlDocument(id: string, signal?: AbortSignal): Promise<HtmlDocument> {
  return fetchJson(`/api/documents/${routeId(id)}`, { signal })
}

export function listDocuments(filters: {
  projectId?: string
  conversationId?: string
  query?: string
  kind?: import('./types').DocumentKind
  state?: 'active' | 'retained' | 'available'
} = {}, signal?: AbortSignal): Promise<HtmlDocument[]> {
  const params = new URLSearchParams()
  if (filters.projectId) params.set('projectId', filters.projectId)
  if (filters.conversationId) params.set('conversationId', filters.conversationId)
  if (filters.query) params.set('q', filters.query)
  if (filters.kind) params.set('kind', filters.kind)
  if (filters.state) params.set('state', filters.state)
  const suffix = params.size > 0 ? `?${params.toString()}` : ''
  return fetchJson(`/api/documents${suffix}`, { signal })
}

export function createHtmlDocumentViewToken(
  id: string,
): Promise<{ token: string; expiresAt: string }> {
  return fetchJson(`/api/documents/${routeId(id)}/view-token`, jsonPost({}))
}

export function retainHtmlDocument(id: string): Promise<HtmlDocument> {
  return fetchJson(`/api/documents/${routeId(id)}/retain`, jsonPost({}))
}

export function deleteHtmlDocument(id: string): Promise<HtmlDocument> {
  return fetchJson(`/api/documents/${routeId(id)}`, { method: 'DELETE' })
}

export function updateDocumentText(id: string, content: string, expectedSha256: string): Promise<HtmlDocument> {
  return fetchJson(`/api/documents/${routeId(id)}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content, expectedSha256 }) })
}

export function exportDocument(id: string, path: string): Promise<{ path: string; sizeBytes: number }> {
  return fetchJson(`/api/documents/${routeId(id)}/export`, jsonPost({ path }))
}

export interface EditorFolder {
  name: string
  path: string
  branch: string | null
}

export interface EditorFileTarget {
  path: string
  line: number | null
}

export function openConversationInEditor(conversationId: string, files: EditorFileTarget[] = []): Promise<{ folders: EditorFolder[] }> {
  return fetchJson(`/api/conversations/${routeId(conversationId)}/editor`, jsonPost({ files }))
}

export interface EditorRevision {
  repositoryPath: string
  commit: string
  path: string
  line: number | null
}

export function openRevisionInEditor(conversationId: string, revision: EditorRevision): Promise<{ path: string }> {
  return fetchJson(`/api/conversations/${routeId(conversationId)}/editor`, jsonPost({ revision }))
}

export interface ChangedFileDiff {
  path: string
  previousPath: string | null
  status: 'added' | 'deleted' | 'renamed' | 'modified'
  added: number
  removed: number
  binary: boolean
  generated: boolean
  diff: string
  truncated: boolean
  absolutePath: string | null
  firstLine: number | null
}

export interface RepositoryChanges {
  repositoryLabel: string
  worktreePath: string
  branch: string | null
  kind: 'commits' | 'uncommitted'
  commits: number
  title: string | null
  files: ChangedFileDiff[]
}

export interface ConversationChanges {
  repositories: RepositoryChanges[]
  truncated: boolean
}

export interface ReviewComment {
  id: string
  conversation_id: string
  repository_label: string
  worktree_path: string
  path: string
  side: 'new' | 'old'
  start_line: number
  end_line: number
  line_text: string
  body: string
  status: 'draft' | 'sent'
  created_at: string
  sent_at: string | null
  head_at_send?: string | null
  /** Avancement d'un commentaire envoyé, d'après le code actuel ; nul pour un brouillon. */
  progress?: ReviewProgress | null
}

export type ReviewProgress = 'treated' | 'file-changed' | 'pending'

export interface ReviewCommentInput {
  repositoryLabel: string
  worktreePath: string
  path: string
  side: 'new' | 'old'
  startLine: number
  endLine: number
  lineText: string
  body: string
}

export function listReviewComments(conversationId: string, signal?: AbortSignal): Promise<ReviewComment[]> {
  return fetchJson(`/api/conversations/${routeId(conversationId)}/review-comments`, { signal })
}

export function createReviewComment(conversationId: string, input: ReviewCommentInput): Promise<ReviewComment> {
  return fetchJson(`/api/conversations/${routeId(conversationId)}/review-comments`, jsonPost(input))
}

export function updateReviewComment(conversationId: string, id: string, body: string): Promise<ReviewComment> {
  return fetchJson(`/api/conversations/${routeId(conversationId)}/review-comments/${routeId(id)}`, {
    method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ body }),
  })
}

export function deleteReviewComment(conversationId: string, id: string): Promise<void> {
  return fetchVoid(`/api/conversations/${routeId(conversationId)}/review-comments/${routeId(id)}`, { method: 'DELETE' })
}

export function sendReviewComments(conversationId: string): Promise<ReviewComment[]> {
  return fetchJson(`/api/conversations/${routeId(conversationId)}/review-comments/send`, jsonPost({}))
}


export function getConversationChanges(conversationId: string, signal?: AbortSignal): Promise<ConversationChanges> {
  return fetchJson(`/api/conversations/${routeId(conversationId)}/changes`, { signal })
}

export function openConversationChangesInEditor(conversationId: string): Promise<{ changed: number; openedFiles: number }> {
  return fetchJson(`/api/conversations/${routeId(conversationId)}/editor`, jsonPost({ changed: true }))
}

export type CitationResolution =
  | { status: 'resolved'; path: string; line: number | null; label: string }
  | { status: 'ambiguous'; line: number | null; candidates: Array<{ path: string; label: string }>; more: number }
  | { status: 'elsewhere'; path: string | null; line: number | null; label: string; branch: string | null }
  | {
    status: 'gone'
    label: string
    change: 'deleted' | 'renamed'
    renamedTo: string | null
    commit: string
    date: string
    repositoryPath: string
    path: string
    line: number | null
  }
  | { status: 'missing' }

export function resolveFileCitations(conversationId: string, texts: string[]): Promise<Record<string, CitationResolution>> {
  return fetchJson(`/api/conversations/${routeId(conversationId)}/editor/citations`, jsonPost({ texts }))
}

export function openDocumentInSystem(id: string): Promise<{ ok: true }> {
  return fetchJson(`/api/documents/${routeId(id)}/open`, jsonPost({}))
}

export function getTimeSnapshot(
  projectId?: string,
  conversationId?: string,
  signal?: AbortSignal,
): Promise<TimeSnapshot> {
  const params = new URLSearchParams()
  if (projectId) params.set('projectId', projectId)
  if (conversationId) params.set('conversationId', conversationId)
  const suffix = params.size > 0 ? `?${params.toString()}` : ''
  return fetchJson(`/api/time${suffix}`, { signal })
}

export function addPresenceSlice(slice: {
  projectId: string
  conversationId?: string | null
  startedAt: string
  endedAt: string
}): Promise<void> {
  return fetchVoid('/api/time/presence', jsonPost(slice))
}

export function getFleet(signal?: AbortSignal): Promise<FleetItem[]> {
  return fetchJson('/api/fleet', { signal })
}

export function getDesignReachability(signal?: AbortSignal): Promise<DesignReachability> {
  return fetchJson('/api/design/reachability', { signal })
}

export function searchGlobal(
  query: string,
  projectId?: string,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  const params = new URLSearchParams({ q: query })
  if (projectId) params.set('projectId', projectId)
  return fetchJson(`/api/search?${params.toString()}`, { signal })
}


export function listMemory(): Promise<MemoryFile[]> {
  return fetchJson('/api/memory')
}

export function createMemory(path: string, content = ''): Promise<MemoryDocument> {
  return fetchJson('/api/memory', {
    ...jsonPost({ path, content }),
  })
}

export function getMemory(path: string, signal?: AbortSignal): Promise<MemoryDocument> {
  return fetchJson(`/api/memory/${routeId(path)}`, { signal })
}

export function updateMemory(path: string, content: string): Promise<MemoryDocument> {
  return fetchJson(`/api/memory/${routeId(path)}`, jsonPut({ content }))
}

export function renameMemory(path: string, newPath: string): Promise<MemoryDocument> {
  return fetchJson(`/api/memory/${routeId(path)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ newPath }),
  })
}

export function deleteMemory(path: string): Promise<void> {
  return fetchVoid(`/api/memory/${routeId(path)}`, { method: 'DELETE' })
}

export function listProjects(): Promise<Project[]> {
  return fetchJson('/api/projects')
}

export function listSkills(filters: {
  query?: string
  provider?: Provider
  projectId?: string
  favoriteProjectId?: string
  signal?: AbortSignal
} = {}): Promise<SkillSummary[]> {
  const query = new URLSearchParams()
  if (filters.query?.trim()) query.set('q', filters.query.trim())
  if (filters.provider) query.set('provider', filters.provider)
  if (filters.projectId) query.set('projectId', filters.projectId)
  if (filters.favoriteProjectId) query.set('favoriteProjectId', filters.favoriteProjectId)
  const suffix = query.size > 0 ? `?${query.toString()}` : ''
  return fetchJson(`/api/skills${suffix}`, { signal: filters.signal })
}

export function getSkill(
  skillId: string,
  projectId?: string,
  signal?: AbortSignal,
): Promise<SkillDetail> {
  const query = new URLSearchParams()
  if (projectId) query.set('projectId', projectId)
  const suffix = query.size > 0 ? `?${query.toString()}` : ''
  return fetchJson(`/api/skills/${routeId(skillId)}${suffix}`, { signal })
}

export function refreshSkills(): Promise<{ count: number }> {
  return fetchJson('/api/skills/refresh', jsonPost({}))
}

export function setSkillFavorite(
  projectId: string,
  skillId: string,
  favorite: boolean,
): Promise<void> {
  return fetchVoid(
    `/api/projects/${routeId(projectId)}/skills/${routeId(skillId)}/favorite`,
    jsonPut({ favorite }),
  )
}

export function composeSkill(input: {
  projectId: string
  description: string
  scope: 'project' | 'global'
}): Promise<SkillDetail> {
  return fetchJson('/api/skills/generate', jsonPost(input))
}

export function listProjectWorkflows(projectId: string): Promise<Workflow[]> {
  return fetchJson(`/api/projects/${routeId(projectId)}/workflows`)
}

export function createWorkflow(input: WorkflowInput): Promise<Workflow> {
  return fetchJson('/api/workflows', jsonPost(input))
}

export function updateWorkflow(id: string, input: WorkflowInput): Promise<Workflow> {
  return fetchJson(`/api/workflows/${routeId(id)}`, jsonPut(input))
}

export function deleteWorkflow(id: string): Promise<void> {
  return fetchVoid(`/api/workflows/${routeId(id)}`, { method: 'DELETE' })
}

export function runWorkflow(id: string): Promise<Conversation> {
  return fetchJson(`/api/workflows/${routeId(id)}/run`, jsonPost({}))
}

export function listRoutines(projectId?: string): Promise<Routine[]> {
  const suffix = projectId ? `?projectId=${routeId(projectId)}` : ''
  return fetchJson(`/api/routines${suffix}`)
}

export function createRoutine(input: RoutineInput): Promise<Routine> {
  return fetchJson('/api/routines', jsonPost(input))
}

export function updateRoutine(id: string, input: RoutineInput): Promise<Routine> {
  return fetchJson(`/api/routines/${routeId(id)}`, jsonPut(input))
}

export function deleteRoutine(id: string): Promise<void> {
  return fetchVoid(`/api/routines/${routeId(id)}`, { method: 'DELETE' })
}

export function listRoutineRuns(id: string): Promise<RoutineRun[]> {
  return fetchJson(`/api/routines/${routeId(id)}/runs`)
}

export function runRoutine(id: string): Promise<RoutineRun> {
  return fetchJson(`/api/routines/${routeId(id)}/run`, jsonPost({}))
}

export function listNotifications(after = 0): Promise<AppNotification[]> {
  return fetchJson(`/api/notifications?after=${after}`)
}

export function getNotificationCursor(): Promise<{ cursor: number }> {
  return fetchJson('/api/notifications/cursor')
}

export function listAttentionItems(projectId?: string | null, signal?: AbortSignal): Promise<AttentionItem[]> {
  const query = projectId ? `?projectId=${routeId(projectId)}` : ''
  return fetchJson(`/api/attention${query}`, { signal })
}

export function acknowledgeAttentionItem(id: string): Promise<AttentionItem> {
  return fetchJson(`/api/attention/${routeId(id)}/acknowledge`, jsonPost({}))
}

export function listConversationNudges(signal?: AbortSignal): Promise<ConversationNudge[]> {
  return fetchJson('/api/nudges', { signal })
}

export function closeConversationNudge(id: string): Promise<void> {
  return fetchVoid(`/api/nudges/${routeId(id)}/close`, jsonPost({}))
}

export function snoozeConversationNudge(id: string, minutes: number): Promise<void> {
  return fetchVoid(`/api/nudges/${routeId(id)}/snooze`, jsonPost({ minutes }))
}

export function restoreConversationNudge(id: string): Promise<void> {
  return fetchVoid(`/api/nudges/${routeId(id)}/restore`, jsonPost({}))
}

export function createProject(input: CreateProjectInput): Promise<Project> {
  return fetchJson('/api/projects', jsonPost(input))
}

export function setProjectPinned(id: string, pinned: boolean): Promise<void> {
  return fetchVoid(`/api/projects/${routeId(id)}/pin`, jsonPost({ pinned }))
}

export function setProjectLaunchConfig(
  id: string,
  slot: ProjectLaunchSlot,
  config: ProjectLaunchConfig | null,
): Promise<Project> {
  return fetchJson(`/api/projects/${routeId(id)}/launch-config`, jsonPut({ slot, config }))
}

export function setProjectFilesystemScope(
  id: string,
  scope: FilesystemScope,
): Promise<Project> {
  return fetchJson(
    `/api/projects/${routeId(id)}/filesystem-scope`,
    jsonPut({ scope }),
  )
}

export function setProjectPermissionMode(
  id: string,
  permissionMode: PresetPermissionMode,
): Promise<Project> {
  return fetchJson(
    `/api/projects/${routeId(id)}/permission-mode`,
    jsonPut({ permission_mode: permissionMode }),
  )
}

export function setProjectAutoRescan(
  id: string,
  enabled: boolean,
): Promise<Project> {
  return fetchJson(`/api/projects/${routeId(id)}/auto-rescan`, jsonPut({ enabled }))
}

export function listPresets(signal?: AbortSignal): Promise<Preset[]> {
  return fetchJson('/api/presets', { signal })
}

export function createPreset(input: PresetInput): Promise<Preset> {
  return fetchJson('/api/presets', jsonPost(input))
}

export function updatePreset(id: string, input: PresetInput): Promise<Preset> {
  return fetchJson(`/api/presets/${routeId(id)}`, jsonPut(input))
}

export function deletePreset(id: string): Promise<void> {
  return fetchVoid(`/api/presets/${routeId(id)}`, { method: 'DELETE' })
}

/** Remet un preset intégré à sa configuration d'usine. */
export function restorePreset(id: string): Promise<Preset> {
  return fetchJson(`/api/presets/${routeId(id)}/restore`, { method: 'POST' })
}

/**
 * Relève forcée des quotas. Côté codex c'est une lecture, côté claude un tour
 * minimal : c'est pour ça que l'appel est explicite et jamais périodique.
 */
export function refreshQuotas(): Promise<QuotaSnapshot> {
  return fetchJson('/api/quotas/refresh', { method: 'POST' })
}

export function authenticateQuotaProvider(provider: Provider): Promise<QuotaSnapshot> {
  return fetchJson('/api/quotas/auth', jsonPost({ provider }))
}

export interface McpServerRef {
  name: string
  provider: Provider
  scope: 'global' | 'projet'
}

export interface McpServerWeight {
  name: string
  /** Tokens des définitions d'outils, `null` si la mesure a échoué. */
  tokens: number | null
  toolCount: number
  error?: string
}

export interface ContextProfile {
  /** CLAUDE.md, AGENTS.md et fichiers mémoire, global et projet. */
  instructionsTokens: number
  /** Somme mesurée des serveurs MCP effectivement chargés. */
  mcpTokens: number
}

export function getProjectContextProfile(
  projectId: string,
  signal?: AbortSignal,
): Promise<ContextProfile> {
  return fetchJson(`/api/projects/${routeId(projectId)}/context-profile`, { signal })
}

export interface ProjectMcpConfig {
  servers: McpServerRef[]
  /** `null` = aucun filtre, tous les serveurs configurés sont chargés. */
  enabled: string[] | null
  /** Dernière mesure connue, par nom de serveur. */
  weights: Record<string, McpServerWeight>
  /** Serveurs réellement appelés dans l'historique du projet. */
  used: string[]
}

export interface McpContextProbe {
  withServers: number
  without: number
  /** Coût réel de la sélection, mesuré par deux tours CLI. */
  cost: number
  error?: string
}

/** Vérité terrain : deux tours CLI minimaux, avec et sans les serveurs. */
export function verifyProjectMcpCost(projectId: string): Promise<McpContextProbe> {
  return fetchJson(`/api/projects/${routeId(projectId)}/mcp-servers/verify`, { method: 'POST' })
}

/** Relance la mesure : lance chaque serveur et pèse ses définitions d'outils. */
export function measureProjectMcpServers(projectId: string): Promise<McpServerWeight[]> {
  return fetchJson(`/api/projects/${routeId(projectId)}/mcp-servers/measure`, { method: 'POST' })
}

/** Serveurs MCP configurés par l'utilisateur — noms seulement, jamais les clés. */
export function listProjectMcpServers(
  projectId: string,
  signal?: AbortSignal,
): Promise<ProjectMcpConfig> {
  return fetchJson(`/api/projects/${routeId(projectId)}/mcp-servers`, { signal })
}

export function updateProjectMcpServers(
  projectId: string,
  enabled: string[] | null,
): Promise<ProjectMcpConfig> {
  return fetchJson(`/api/projects/${routeId(projectId)}/mcp-servers`, jsonPut({ enabled }))
}

export function getSettings(signal?: AbortSignal): Promise<Settings> {
  return fetchJson('/api/settings', { signal })
}

export function updateSettings(settings: Settings): Promise<Settings> {
  return fetchJson('/api/settings', jsonPut(settings))
}

export function rotateVisualFeedbackPairing(): Promise<{ token: string }> {
  return fetchJson('/api/visual-feedback/pairing/rotate', jsonPost({}))
}

export function getProjectDashboard(
  projectId: string,
  signal?: AbortSignal,
): Promise<DashboardPayload> {
  return fetchJson(`/api/projects/${routeId(projectId)}/dashboard`, { signal })
}

export function refreshProjectDashboard(projectId: string): Promise<void> {
  return fetchVoid(`/api/projects/${routeId(projectId)}/dashboard/refresh`, jsonPost({}))
}

export function createProblemCapture(projectId: string, text: string): Promise<ProblemCapture> {
  return fetchJson(`/api/projects/${routeId(projectId)}/problem-captures`, jsonPost({ text }))
}

export function listProjectProblems(
  projectId: string,
  status: 'open' | 'closed' | 'all' = 'open',
  signal?: AbortSignal,
): Promise<ProblemProjectPayload> {
  return fetchJson(`/api/projects/${routeId(projectId)}/problems?status=${status}`, { signal })
}

export function retryProblemCapture(captureId: string): Promise<ProblemCapture> {
  return fetchJson(`/api/problem-captures/${routeId(captureId)}/retry`, jsonPost({}))
}

export function updateProblemTicket(problemId: string, ticketId: string | null): Promise<Problem> {
  return fetchJson(`/api/problems/${routeId(problemId)}/ticket`, jsonPut({ ticketId }))
}

export function closeProblem(problemId: string): Promise<Problem> {
  return fetchJson(`/api/problems/${routeId(problemId)}/close`, jsonPost({}))
}

export function reopenProblem(problemId: string): Promise<Problem> {
  return fetchJson(`/api/problems/${routeId(problemId)}/reopen`, jsonPost({}))
}

export function validateProblemAxisRun(runId: string): Promise<ProblemAxisRun> {
  return fetchJson(`/api/problem-axis-runs/${routeId(runId)}/validate`, jsonPost({}))
}

export function abandonProblemAxisRun(runId: string): Promise<ProblemAxisRun> {
  return fetchJson(`/api/problem-axis-runs/${routeId(runId)}/abandon`, jsonPost({}))
}

export function deleteProblem(problemId: string): Promise<void> {
  return fetchVoid(`/api/problems/${routeId(problemId)}`, { method: 'DELETE' })
}

export function getSentryInbox(projectId: string, signal?: AbortSignal): Promise<SentryInboxPayload> {
  return fetchJson(`/api/projects/${routeId(projectId)}/sentry`, { signal })
}

export function refreshSentryInbox(projectId: string): Promise<SentryInboxPayload> {
  return fetchJson(`/api/projects/${routeId(projectId)}/sentry/refresh`, jsonPost({}))
}

export function getSentryIssue(issueId: string, signal?: AbortSignal): Promise<SentryIssue> {
  return fetchJson(`/api/sentry/issues/${routeId(issueId)}`, { signal })
}

export function startSentryScout(issueId: string): Promise<Conversation> {
  return fetchJson(`/api/sentry/issues/${routeId(issueId)}/scout`, jsonPost({}))
}

export function createSentryFix(issueId: string): Promise<Conversation> {
  return fetchJson(`/api/sentry/issues/${routeId(issueId)}/create-fix`, jsonPost({ confirmed: true }))
}

export function listProjectIntegrations(
  projectId: string,
  signal?: AbortSignal,
): Promise<DashboardIntegration[]> {
  return fetchJson(`/api/projects/${routeId(projectId)}/integrations`, { signal })
}

export function saveProjectIntegration(
  projectId: string,
  type: IntegrationType,
  input: { config: Record<string, unknown>; branchPattern?: string | null; token?: string | null },
): Promise<ProjectIntegration> {
  return fetchJson(`/api/projects/${routeId(projectId)}/integrations/${type}`, jsonPut(input))
}

export function setAppVisibility(active: boolean): Promise<void> {
  return fetchVoid('/api/activity/visibility', jsonPost({ active }))
}

export function deleteProjectIntegration(
  projectId: string,
  type: IntegrationType,
): Promise<void> {
  return fetchVoid(`/api/projects/${routeId(projectId)}/integrations/${type}`, { method: 'DELETE' })
}

export function listTicketNotes(ticketId: string): Promise<TicketNote[]> {
  return fetchJson(`/api/tickets/${routeId(ticketId)}/notes`)
}

export function createTicketNote(ticketId: string, body: string): Promise<TicketNote> {
  return fetchJson(`/api/tickets/${routeId(ticketId)}/notes`, jsonPost({ body }))
}

export function deleteTicketNote(noteId: string): Promise<void> {
  return fetchVoid(`/api/ticket-notes/${routeId(noteId)}`, { method: 'DELETE' })
}

export function updateTicketInstruction(ticketId: string, instruction: string): Promise<void> {
  return fetchVoid(
    `/api/tickets/${routeId(ticketId)}/instruction`,
    { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ instruction }) },
  )
}

export type IntegrationTokenName = 'clickup' | 'gitlab' | 'openai' | 'cerebras' | 'typesafe' | 'gemini' | 'brave' | 'googleCalendar'

export function updateIntegrationTokens(
  tokens: Partial<Record<IntegrationTokenName, string | null>>,
): Promise<Settings> {
  return fetchJson('/api/settings', jsonPut({ integrationTokens: tokens }))
}

export function setConversationPermissionMode(
  id: string,
  permissionMode: PresetPermissionMode | null,
): Promise<Conversation> {
  return fetchJson(
    `/api/conversations/${routeId(id)}/permission-mode`,
    jsonPut({ permission_mode: permissionMode }),
  )
}

export interface AiConversationSearch {
  results: Array<{ conversation: Conversation; reason: string; match: 'strong' | 'partial' }>
  reranked: boolean
}

export function searchConversationsWithAi(projectId: string, query: string, signal?: AbortSignal): Promise<AiConversationSearch> {
  return fetchJson(`/api/projects/${routeId(projectId)}/conversations/ai-search`, { ...jsonPost({ query }), signal })
}

export function listProjectConversations(
  projectId: string,
  scope: 'active' | 'archived' | 'trash' = 'active',
): Promise<Conversation[]> {
  return fetchJson(`/api/projects/${routeId(projectId)}/conversations?scope=${scope}`)
}

export function getUnreadConversationCounts(): Promise<Record<string, number>> {
  return fetchJson('/api/conversations/unread-counts')
}

export function listUnreadConversations(signal?: AbortSignal): Promise<UnreadConversation[]> {
  return fetchJson('/api/conversations/unread', { signal })
}

export function listViewedConversations(limit: number, signal?: AbortSignal): Promise<ViewedConversation[]> {
  return fetchJson(`/api/conversations/viewed?limit=${limit}`, { signal })
}

export function markConversationViewed(conversationId: string): Promise<{ ok: true }> {
  return fetchJson(`/api/conversations/${routeId(conversationId)}/viewed`, jsonPost({}))
}

export function listConversationReferences(
  query: string,
  limit: number,
  signal?: AbortSignal,
): Promise<ConversationReference[]> {
  const params = new URLSearchParams({ q: query, limit: String(limit) })
  return fetchJson(`/api/conversation-references?${params}`, { signal })
}

export function listProjectSentMessages(projectId: string, limit = 60): Promise<AppEvent[]> {
  return fetchJson(`/api/projects/${routeId(projectId)}/sent-messages?limit=${limit}`)
}

export function getProjectCosts(
  projectId: string,
  month: string,
  signal?: AbortSignal,
): Promise<ProjectCostReport> {
  return fetchJson(`/api/projects/${routeId(projectId)}/costs?month=${encodeURIComponent(month)}`, { signal })
}

export function createConversation(
  input: CreateConversationInput,
): Promise<Conversation> {
  return fetchJson('/api/conversations', jsonPost(input))
}

export function forkConversation(
  sourceConversationId: string,
  input: SendMessageInput,
): Promise<{ conversation: Conversation }> {
  return fetchJson(`/api/conversations/${routeId(sourceConversationId)}/fork`, jsonPost(input))
}

export function continueInNewConversation(
  sourceConversationId: string,
  input: { instruction: string; images: string[]; attachments: Attachment[] },
): Promise<{ delivery: 'started' | 'queued' }> {
  return fetchJson(`/api/conversations/${routeId(sourceConversationId)}/continue`, jsonPost(input))
}

export function sendMessage(
  conversationId: string,
  input: SendMessageInput,
): Promise<void> {
  return fetchVoid(
    `/api/conversations/${routeId(conversationId)}/messages`,
    jsonPost(input),
  )
}

export function switchConversationModel(
  conversationId: string,
  input: ModelConfigInput,
): Promise<{ conversation: Conversation; estimatedReingestionTokens: number }> {
  return fetchJson(
    `/api/conversations/${routeId(conversationId)}/model`,
    jsonPut(input),
  )
}

export function handoffConversation(
  conversationId: string,
  input: ModelConfigInput,
): Promise<Conversation> {
  return fetchJson(
    `/api/conversations/${routeId(conversationId)}/handoff`,
    jsonPost(input),
  )
}

export function createDebrief(conversationId: string): Promise<Debrief> {
  return fetchJson(
    `/api/conversations/${routeId(conversationId)}/debrief`,
    jsonPost({}),
  )
}

export function createSessionSummary(conversationId: string): Promise<SessionSummary> {
  return fetchJson(
    `/api/conversations/${routeId(conversationId)}/session-summary`,
    jsonPost({}),
  )
}



export interface DiscussionDocument {
  filename: string
  contentMd: string
  createdAt: string
}

export function getDiscussionDocument(conversationId: string): Promise<DiscussionDocument> {
  return fetchJson(`/api/conversations/${routeId(conversationId)}/discussion-document`)
}

export function createTestInventory(conversationId: string): Promise<TestInventory> {
  return fetchJson(
    `/api/conversations/${routeId(conversationId)}/test-inventory`,
    jsonPost({}),
  )
}

export function runTestScope(scopeId: string): Promise<TestScope> {
  return fetchJson(`/api/test-scopes/${routeId(scopeId)}/run`, jsonPost({}))
}

export function listDebriefs(conversationId: string): Promise<Debrief[]> {
  return fetchJson(`/api/conversations/${routeId(conversationId)}/debriefs`)
}

export function getDebrief(debriefId: string): Promise<Debrief> {
  return fetchJson(`/api/debriefs/${routeId(debriefId)}`)
}

export function cancelConversation(conversationId: string): Promise<void> {
  return fetchVoid(
    `/api/conversations/${routeId(conversationId)}/cancel`,
    jsonPost({}),
  )
}

export function askConversationSideQuestion(
  id: string,
  input: { questionId: string; question: string; duringTurn: boolean },
): Promise<{ answer: string }> {
  return fetchJson(`/api/conversations/${routeId(id)}/side-question`, jsonPost(input))
}

export interface RemoteControlStatus {
  enabled: boolean
  url: string | null
  live: boolean
  error?: string
}

export function getConversationRemoteControl(id: string): Promise<RemoteControlStatus> {
  return fetchJson(`/api/conversations/${routeId(id)}/remote-control`)
}

export function setConversationRemoteControl(id: string, enabled: boolean): Promise<RemoteControlStatus> {
  return fetchJson(`/api/conversations/${routeId(id)}/remote-control`, jsonPut({ enabled }))
}

export function setConversationPinned(
  conversationId: string,
  pinned: boolean,
): Promise<void> {
  return fetchVoid(
    `/api/conversations/${routeId(conversationId)}/pin`,
    jsonPost({ pinned }),
  )
}

/** Sans `lastReadTurn`, le sidecar marque lu jusqu'au digest courant. */
export function markConversationRead(
  conversationId: string,
  lastReadTurn?: number,
): Promise<Conversation> {
  return fetchJson(
    `/api/conversations/${routeId(conversationId)}/read`,
    jsonPost({ lastReadTurn: lastReadTurn ?? null }),
  )
}

export function renameConversation(
  conversationId: string,
  title: string,
): Promise<Conversation> {
  return fetchJson(
    `/api/conversations/${routeId(conversationId)}/rename`,
    jsonPost({ title }),
  )
}

export function getConversationTriage(projectId: string | null = null): Promise<TriageState> {
  return fetchJson(`/api/conversation-triage${projectId === null ? '' : `?projectId=${encodeURIComponent(projectId)}`}`)
}

export function applyConversationTriage(archive: string[], keep: string[]): Promise<{ archived: number; kept: number }> {
  return fetchJson('/api/conversation-triage/apply', jsonPost({ archive, keep }))
}

export function restoreTriagedConversations(conversationIds: string[]): Promise<{ restored: number }> {
  return fetchJson('/api/conversation-triage/restore', jsonPost({ conversationIds }))
}

export function setConversationArchived(
  conversationId: string,
  archived: boolean,
): Promise<Conversation> {
  return fetchJson(
    `/api/conversations/${routeId(conversationId)}/archive`,
    jsonPost({ archived }),
  )
}

export function purgeTrashedConversations(): Promise<{ purged: number }> {
  return fetchJson('/api/conversations/trash/purge', jsonPost({}))
}

export function setConversationDeleted(
  conversationId: string,
  deleted: boolean,
): Promise<Conversation> {
  return fetchJson(
    `/api/conversations/${routeId(conversationId)}/trash`,
    jsonPost({ deleted }),
  )
}

export function getConversationEvents(
  conversationId: string,
  signal?: AbortSignal,
): Promise<StoredEvent[]> {
  return fetchJson(
    `/api/conversations/${routeId(conversationId)}/events`,
    { signal },
  )
}

export interface EventPage {
  events: StoredEvent[]
  nextBefore: number | null
}

export interface ConversationOutcome {
  state: 'running' | 'done' | 'error' | 'cancelled' | null
  error: string | null
}

export async function getConversationOutcome(conversationId: string, signal?: AbortSignal): Promise<ConversationOutcome> {
  return fetchJson(`/api/conversations/${routeId(conversationId)}/outcome`, { signal })
}

export async function getConversationEventPage(
  conversationId: string,
  before: number | null,
  signal?: AbortSignal,
): Promise<EventPage> {
  const cursor = before === null ? '' : `&before=${before}`
  const page = await fetchJson<EventPage | StoredEvent[]>(
    `/api/conversations/${routeId(conversationId)}/events?limit=400${cursor}`,
    { signal },
  )
  return Array.isArray(page) ? { events: page, nextBefore: null } : page
}

/** Le diff de travail associé à cette conversation. */
export function getConversationDiff(
  conversationId: string,
  signal?: AbortSignal,
): Promise<GitDiff> {
  return fetchJson(`/api/conversations/${routeId(conversationId)}/diff`, { signal })
}

export function listConversationPushes(conversationId: string, signal?: AbortSignal): Promise<GitPushCommit[]> {
  return fetchJson(`/api/conversations/${routeId(conversationId)}/pushes`, { signal })
}

export function acknowledgeConversationPush(conversationId: string, sha: string): Promise<{ ok: true }> {
  return fetchJson(`/api/conversations/${routeId(conversationId)}/pushes/${routeId(sha)}/ack`, jsonPost({}))
}


export function getProjectGit(
  projectId: string,
  conversationId?: string | null,
  signal?: AbortSignal,
): Promise<GitSnapshot> {
  const query = conversationId ? `?${new URLSearchParams({ conversationId })}` : ''
  return fetchJson(`/api/projects/${routeId(projectId)}/git${query}`, { signal })
}

export function getProjectGitDiff(
  projectId: string,
  base: string,
  head: string,
  conversationId?: string | null,
  signal?: AbortSignal,
): Promise<GitDiff> {
  const query = new URLSearchParams({ base, head })
  if (conversationId) query.set('conversationId', conversationId)
  return fetchJson(
    `/api/projects/${routeId(projectId)}/git/diff?${query.toString()}`,
    { signal },
  )
}

export function commitProjectGit(
  projectId: string,
  input: { conversationId: string, paths: string[], message: string },
): Promise<GitCommitResult> {
  return fetchJson(
    `/api/projects/${routeId(projectId)}/git/commit`,
    jsonPost(input),
  )
}

function codeUrl(
  projectId: string,
  action: string,
  params: Record<string, string | number | null | undefined>,
): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== '') query.set(key, String(value))
  }
  const suffix = query.toString()
  return `/api/projects/${routeId(projectId)}/code/${action}${suffix ? `?${suffix}` : ''}`
}

export function listCodeSources(projectId: string, signal?: AbortSignal): Promise<CodeSource[]> {
  return fetchJson(codeUrl(projectId, 'sources', {}), { signal })
}


export function getCodeFile(
  projectId: string,
  source: string,
  path: string,
  signal?: AbortSignal,
): Promise<CodeFile> {
  return fetchJson(codeUrl(projectId, 'file', { source, path }), { signal })
}










export function getCodeConversationCommits(
  projectId: string,
  conversationId: string,
  signal?: AbortSignal,
): Promise<CodeConversationCommits> {
  return fetchJson(codeUrl(projectId, 'conversation', { conversationId }), { signal })
}


interface PendingSubtaskRequest {
  id: string
  signal?: AbortSignal
  resolve: (result: SubtaskResult) => void
  reject: (error: unknown) => void
}

let pendingSubtasks: PendingSubtaskRequest[] = []
let subtaskBatchScheduled = false

function flushSubtaskBatch(): void {
  subtaskBatchScheduled = false
  const pending = pendingSubtasks
  pendingSubtasks = []
  const active = pending.filter((request) => !request.signal?.aborted)
  for (const request of pending) {
    if (request.signal?.aborted) request.reject(new DOMException('Aborted', 'AbortError'))
  }
  if (active.length === 0) return
  const ids = [...new Set(active.map((request) => request.id))]
  void fetchJson<Record<string, SubtaskResult>>(
    `/api/subtasks/batch?ids=${ids.map(routeId).join(',')}`,
  ).then((results) => {
    for (const request of active) {
      const result = results[request.id]
      if (result) request.resolve(result)
      else request.reject(new ApiError(404, 'sous-tâche inconnue'))
    }
  }).catch((error: unknown) => {
    for (const request of active) request.reject(error)
  })
}

export function getSubtask(
  subtaskId: string,
  signal?: AbortSignal,
): Promise<SubtaskResult> {
  return new Promise((resolve, reject) => {
    pendingSubtasks.push({ id: subtaskId, signal, resolve, reject })
    if (!subtaskBatchScheduled) {
      subtaskBatchScheduled = true
      queueMicrotask(flushSubtaskBatch)
    }
  })
}

// Les events d'une sous-tâche vivent dans la même table que ceux d'une
// conversation, mais sous une route distincte : `/api/conversations/:id/events`
// refuse un id de sous-tâche.
export function getSubtaskEvents(
  subtaskId: string,
  signal?: AbortSignal,
): Promise<StoredEvent[]> {
  return fetchJson(`/api/subtasks/${routeId(subtaskId)}/events`, { signal })
}

export async function getSubtaskEventPage(
  subtaskId: string,
  before: number | null,
  signal?: AbortSignal,
): Promise<EventPage> {
  const cursor = before === null ? '' : `&before=${before}`
  const page = await fetchJson<EventPage | StoredEvent[]>(
    `/api/subtasks/${routeId(subtaskId)}/events?limit=400${cursor}`,
    { signal },
  )
  return Array.isArray(page) ? { events: page, nextBefore: null } : page
}

export function cancelSubtask(subtaskId: string): Promise<void> {
  return fetchVoid(`/api/subtasks/${routeId(subtaskId)}/cancel`, jsonPost({}))
}

export function getQuotas(signal?: AbortSignal): Promise<QuotaSnapshot> {
  return fetchJson('/api/quotas', { signal })
}

export function uploadMedia(file: Blob, originalName = ''): Promise<Attachment> {
  const headers: Record<string, string> = {
    'content-type': file.type || 'application/octet-stream',
  }
  if (originalName) headers['x-file-name'] = encodeURIComponent(originalName)
  return fetchJson('/api/media', {
    method: 'POST',
    headers,
    body: file,
  })
}

export function importMediaPath(path: string): Promise<Attachment> {
  return fetchJson('/api/media/import', jsonPost({ path }))
}

export function getMediaPath(name: string): Promise<{ path: string }> {
  return fetchJson(`/api/media/${routeId(name)}/path`)
}

export async function fetchMedia(name: string): Promise<Blob> {
  const response = await ensureOk(await fetch(httpUrl(`/media/${routeId(name)}`)))
  return response.blob()
}

export function reorderProjects(ids: string[]): Promise<Project[]> {
  return fetchJson('/api/projects/order', jsonPut({ ids }))
}

export interface ProjectAppearancePatch {
  name?: string
  color?: string
  /** `auto`, `initials` ou une image en data URL. */
  icon?: string
  archived?: boolean
  groupId?: string | null
}

export const listProjectGroups = (): Promise<ProjectGroup[]> => fetchJson('/api/project-groups')
export const createProjectGroup = (name: string, projectIds: string[]): Promise<ProjectGroup> => fetchJson('/api/project-groups', jsonPost({ name, projectIds }))
export const updateProjectGroup = (id: string, patch: { name?: string; color?: string }): Promise<ProjectGroup> => fetchJson(`/api/project-groups/${routeId(id)}`, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(patch),
})
export const deleteProjectGroup = (id: string): Promise<{ ok: true }> => fetchJson(`/api/project-groups/${routeId(id)}`, { method: 'DELETE' })

export function updateProject(projectId: string, patch: ProjectAppearancePatch): Promise<Project> {
  return fetchJson(`/api/projects/${routeId(projectId)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
  })
}

export function projectIconUrl(project: Pick<Project, 'id' | 'appearance_version'>, source?: 'logo'): string {
  const query = new URLSearchParams({ v: String(project.appearance_version ?? 0) })
  if (source) query.set('source', source)
  return httpUrl(`/api/projects/${routeId(project.id)}/icon?${query}`)
}

export function removeProject(projectId: string): Promise<void> {
  return fetchVoid(`/api/projects/${routeId(projectId)}`, { method: 'DELETE' })
}

export function setProjectTrunk(projectId: string, branch: string | null): Promise<Project> {
  return fetchJson(`/api/projects/${routeId(projectId)}/trunk`, { method: 'PUT', body: JSON.stringify({ branch }) })
}

export function launchRequest<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  return fetchJson(path, { method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })
}

export type VoiceSpeechVoice = 'phonon' | 'piper' | 'google'

export async function prepareVoiceCall(): Promise<void> {
  await fetchJson('/api/voice/prepare', jsonPost({}))
}

export function transcribeVoice(wav: Blob): Promise<{ text: string; ms: number }> {
  return fetchJson('/api/voice/transcribe', { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: wav })
}

export function speakVoice(text: string, voice: VoiceSpeechVoice): Promise<{ audio: string; seconds: number; usd: number }> {
  return fetchJson('/api/voice/speak', jsonPost({ text, voice }))
}

export type VoiceTurnLine =
  | { type: 'conversation'; projectId: string; conversationId: string }
  | { type: 'say'; text: string }
  | { type: 'action'; tool: string }
  | { type: 'done'; cancelled: boolean; error: string | null; skipped?: boolean }

export interface VoiceTurnInput {
  conversationId: string | null
  text: string
  news?: string
  newsEventId?: number
  closing?: boolean
}

/** Le tour arrive ligne à ligne : chaque texte de l'agent dès qu'il l'écrit, puis la fin du tour. */
export async function voiceTurn(input: VoiceTurnInput, onLine: (line: VoiceTurnLine) => void): Promise<void> {
  const response = await ensureOk(await fetch(httpUrl('/api/voice/turn'), jsonPost(input)))
  if (!response.body) throw new ApiError(502, 'réponse vocale vide')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  while (true) {
    const { done, value } = await reader.read()
    buffer += decoder.decode(value, { stream: !done })
    let newline = buffer.indexOf('\n')
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim()
      buffer = buffer.slice(newline + 1)
      if (line) onLine(JSON.parse(line) as VoiceTurnLine)
      newline = buffer.indexOf('\n')
    }
    if (done) return
  }
}

export interface VoiceAgent {
  conversationId: string
  origin: 'created' | 'resumed' | 'followed'
  projectId: string
  projectName: string
  title: string
  state: 'running' | 'question' | 'done' | 'error' | 'stopped'
  tool: string | null
  answer: string | null
  request: string | null
  news: number | null
}

/** follow : l'appel en cours rattache à son suivi les agents qui travaillent, même lancés à la main. */
export function listVoiceAgents(callId: string, follow = false): Promise<VoiceAgent[]> {
  return fetchJson(`/api/voice/agents?call=${encodeURIComponent(callId)}${follow ? '&follow=1' : ''}`)
}

export function askJarvis(input: JarvisAskInput): Promise<{ jobId: string }> {
  return fetchJson('/api/jarvis/ask', jsonPost(input))
}

export function getJarvisJob(jobId: string, signal?: AbortSignal): Promise<JarvisJob> {
  return fetchJson(`/api/jarvis/jobs/${routeId(jobId)}`, { signal })
}

/** Lance d'avance le process du modèle qui répondra : la question suivante gagne son démarrage. */
export function warmJarvis(projectId: string | null, mode: JarvisMode): Promise<void> {
  return fetchVoid('/api/jarvis/warm', jsonPost({ projectId, mode }))
}

export function cancelJarvisJob(jobId: string): Promise<void> {
  return fetchVoid(`/api/jarvis/jobs/${routeId(jobId)}/cancel`, jsonPost({}))
}
