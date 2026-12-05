export type Provider = 'claude' | 'codex' | 'grok' | 'reasonix'
export type ConversationSpeed = 'standard' | 'fast'
export type PresetPermissionMode =
  'plan' | 'acceptEdits' | 'dontAsk' | 'bypassPermissions'
export type FilesystemScope = 'project-and-ai-roots' | 'full-system'
export type WorkspaceView = 'conversations' | 'git' | 'documents' | 'design' | 'library' | 'routines' | 'fleet' | 'activity-report' | 'memory' | 'dashboard' | 'settings'

/** Joignabilité de claude.ai, renvoyée par `GET /api/design/reachability`.
 *
 *  Ne dit rien du verdict de la webview : un 403 côté sidecar est normal et
 *  compte comme joignable, Cloudflare refusant tout client non-navigateur.
 *  Voir `sidecar/src/design.ts`. `url` est la cible testée, que le bouton de
 *  repli réutilise plutôt que d'en garder une copie codée en dur. */
export type DesignReachability = { url: string } & (
  | { reachable: true; status: number }
  | { reachable: false; message: string }
)

export interface Attachment {
  name: string
  originalName: string
  mimeType: string
  size: number
}

export interface MemoryFile {
  path: string
  size: number
  modifiedAt: string
}

export interface MemoryDocument extends MemoryFile {
  content: string
}

export interface ModelCost {
  model: string
  tokens: number
}

export interface ConversationCost {
  conversationId: string
  title: string
  parentModel: string
  totalTokens: number
  directTokens: number
  subtaskTokens: number
  models: ModelCost[]
}

export interface ProjectCostReport {
  projectId: string
  month: string
  totalTokens: number
  directTokens: number
  subtaskTokens: number
  conversations: ConversationCost[]
}

export interface FleetItem {
  id: string
  kind: 'turn' | 'subtask' | 'routine'
  projectId: string
  projectName: string
  conversationId: string
  title: string
  provider: Provider
  model: string
  startedAt: string
  lastEvent: string
  lastTool?: { toolName: string; input: unknown }
}


export interface SearchResult {
  kind: 'conversation' | 'event' | 'debrief'
  sourceId: string
  conversationId: string
  projectId: string
  title: string
  excerpt: string
  rank: number
}

export type SkillProvenance =
  | 'claude-global'
  | 'claude-plugin'
  | 'claude-project'
  | 'codex-prompt'
  | 'agents-global'
  | 'agents-project'
  | 'grok-global'
  | 'grok-project'

export interface SkillSummary {
  id: string
  name: string
  invocation: string
  description: string
  triggers: string[]
  provider: Provider
  provenance: SkillProvenance
  path: string
  project_id: string | null
  modified_at: string
  indexed_at: string
  favorite: boolean
}

export interface SkillDetail extends SkillSummary {
  content_md: string
}

export interface SkillSuggestion extends SkillSummary {
  score: number
  reason: string
}

export interface SkillSuggestionResult {
  suggestions: SkillSuggestion[]
  ambiguous: boolean
  resolvedByModel: boolean
}

export interface Workflow {
  id: string
  project_id: string
  name: string
  skill_id: string | null
  skill_name: string
  skill_invocation: string
  prompt: string
  preset_id: string | null
  provider: Provider
  model: string
  effort: string | null
  speed: ConversationSpeed | null
  created_at: string
  updated_at: string
}

export interface Routine {
  operation?: 'devlog' | 'health' | 'production' | null
  kind?: 'prompt' | 'workflow' | 'command'
  command?: string | null
  id: string
  project_id: string
  name: string
  schedule: string
  workflow_id: string | null
  prompt: string | null
  preset_id: string | null
  provider: Provider
  model: string
  effort: string | null
  speed: ConversationSpeed | null
  enabled: boolean
  next_run_at: string | null
  created_at: string
  updated_at: string
}

export interface RoutineRun {
  output?: string | null
  exit_code?: number | null
  duration_ms?: number | null
  id: string
  routine_id: string
  conversation_id: string | null
  status: 'running' | 'done' | 'error'
  error: string | null
  started_at: string
  completed_at: string | null
  tokens: number
}

export interface AppNotification {
  id: number
  kind: 'routine' | 'long-task' | 'external' | 'activity'
  title: string
  body: string
  conversation_id: string | null
  created_at: string
}

export interface ConversationNudge {
  id: string
  conversation_id: string
  project_id: string
  project_name: string
  conversation_title: string
  kind: 'choice' | 'validate' | 'blocked' | 'relaunch' | 'review'
  title: string
  body: string
  actions: Array<{ label: string; message: string }>
  created_at: string
  /** `dismissed` : ignorée d'un clic ; `snoozed` : rappelée plus tard. Dans les deux cas l'île la garde. */
  parked: 'dismissed' | 'snoozed' | null
  snoozed_until: string | null
}

export type AttentionTarget =
  | { kind: 'conversation'; projectId: string; conversationId: string }
  | { kind: 'problem-axis'; projectId: string; problemId: string; planIndex: number }

export interface AttentionItem {
  id: string
  type: string
  project_id: string
  source_key: string
  severity: 'info' | 'warning' | 'error'
  title: string
  body: string
  target: AttentionTarget
  condition_version: string
  created_at: string
  updated_at: string
}

/** Nouvelle conversation qui prend la suite d'une autre (handoff). */
export interface ConversationContinuation {
  id: string
  /** Branche affichée tant qu'aucune autre n'est choisie ; null = dépôt principal. */
  branchLabel: string | null
}

export interface ConversationReference {
  id: string
  project_id: string
  project_name: string
  title: string
  updated_at: string
}

export interface UnreadConversation {
  id: string
  project_id: string
  project_name: string
  title: string
  summary: string
  provider: Provider
  model: string
  answered_turn: number
  last_read_turn: number
  updated_at: string
}

export interface ViewedConversation extends UnreadConversation {
  viewed_at: string
}

export interface Project {
  trunk_branch?: string | null
  detected_trunk?: string | null
  id: string
  name: string
  path: string
  permission_mode: PresetPermissionMode
  filesystem_scope: FilesystemScope
  pinned: boolean
  /** Le projet Maison : point de départ des demandes hors projet et mémoire de l'utilisateur. */
  maison?: boolean
  created_at: string
  default_preset_id: string | null
  default_scout_preset_id?: string | null
  /** Preset des nouvelles TODO ; `null` = suivre `default_preset_id`. */
  default_todo_preset_id?: string | null
  default_launch_config?: ProjectLaunchConfig | null
  scout_launch_config?: ProjectLaunchConfig | null
  todo_launch_config?: ProjectLaunchConfig | null
  auto_rescan: boolean
  /** Couleur de la pastille, `#rrggbb`. */
  color?: string
  /** `auto` : logo du dépôt s'il existe, sinon initiales. */
  icon?: 'auto' | 'initials' | 'custom'
  archived_at?: string | null
  group_id?: string | null
  appearance_version?: number
}

export interface ProjectGroup { id: string; name: string; color: string; created_at: string }

export type ProjectLaunchSlot = 'default' | 'scout' | 'todo'

export interface ProjectLaunchConfig {
  provider: Provider
  model: string
  effort: string
  speed: ConversationSpeed
}

export interface Preset {
  id: string
  name: string
  provider: Provider
  model: string
  effort: string | null
  speed: ConversationSpeed | null
  permission_mode: PresetPermissionMode | null
  built_in: boolean
  created_at: string
  updated_at: string
}

export interface Conversation {
  id: string
  project_id: string
  title: string
  summary: string
  provider: Provider
  model: string
  effort: string | null
  speed: ConversationSpeed | null
  permission_mode?: PresetPermissionMode | null
  continued_from: string | null
  routine_id: string | null
  /** Worktree git dédié ; null = dossier principal du projet (ADR 0001). */
  worktree_path: string | null
  worktree_paths?: string[]
  /** Branche courante du projet au moment de la création. */
  created_on_branch: string | null
  ticket_id: string | null
  ticket_key?: string | null
  ticket_backlog_count?: number
  ticket_title?: string | null
  /** Dernière branche vue du ticket : celle où le sidecar crée le worktree d'une conversation sans branche. */
  ticket_branch?: string | null
  ticket_instruction: string | null
  origin_type?: 'sentry' | 'problem' | 'promotion' | 'documents' | null
  origin_key?: string | null
  remote_control?: boolean
  remote_control_url?: string | null
  cli_session_id: string | null
  preset_id?: string | null
  pinned: boolean
  /** Renommée à la main : le digest automatique ne l'écrase plus. */
  title_locked: boolean
  digest_turn: number
  message_count?: number
  /** Dernier tour dont la réponse est arrivée à son terme ; au-delà de
   *  `last_read_turn`, la conversation est à lire. */
  answered_turn?: number
  last_read_turn?: number
  archived: boolean
  archived_at?: string | null
  archived_by?: string | null
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export type IntegrationType = 'clickup' | 'gitlab' | 'github' | 'notion' | 'sentry'
export type IntegrationStatus = 'ok' | 'dégradée' | 'hors ligne' | 'non configurée' | 'à reconfigurer'

export interface ProjectIntegration {
  id: string
  project_id: string
  type: IntegrationType
  config: Record<string, unknown>
  branch_pattern: string | null
  status: IntegrationStatus
  last_ok_at: string | null
  last_error: string | null
  created_at: string
  updated_at: string
}

export interface DashboardIntegration {
  id: string
  type: IntegrationType
  status: IntegrationStatus
  last_ok_at: string | null
  last_error: string | null
  branch_pattern: string | null
  config: Record<string, unknown>
}

export type TicketSource = 'clickup' | 'notion' | 'git'
export type TicketRefKind = 'branch' | 'mr' | 'pipeline' | 'deployment' | 'sentry_issue'

export interface TicketRef {
  id: string
  ticket_id: string
  kind: TicketRefKind
  ref: string
  payload: Record<string, unknown>
  seen_at: string
}

export interface TicketNote {
  id: string
  ticket_id: string
  body: string
  created_at: string
}

export interface TicketConversationSummary {
  id: string
  title: string
  summary: string
  provider: Provider
  /** Absent tant que le sidecar en service précède la colonne. */
  created_at?: string
  updated_at: string
  worktree_path: string | null
}

export interface TicketRow {
  id: string
  project_id: string
  key: string
  source: TicketSource
  title: string
  status: string
  external_url: string | null
  instruction: string
  payload: Record<string, unknown>
  last_seen_at: string
  archived_at: string | null
  created_at: string
  updated_at: string
  refs: TicketRef[]
  conversations: TicketConversationSummary[]
  notes_count: number
}

export interface EnvironmentState {
  project: string
  name: string
  missing?: boolean
  branch: string | null
  key: string | null
  mergeRequestIid: number | null
  user: string | null
  deployedAt: string | null
  status: string | null
  jobUrl: string | null
}

export interface ReviewRequest {
  project: string
  iid: number
  title: string
  sourceBranch: string
  url: string
  updatedAt: string
  author: string
  draft: boolean
}

export type ProblemCaptureStatus = 'queued' | 'processing' | 'done' | 'error'
export type ProblemStatus = 'open' | 'closed'

export interface ProblemPlan {
  title: string
  instruction: string
}

export type ProblemAxisStatus = 'pending' | 'running' | 'interrupted' | 'failed' | 'awaiting_validation' | 'completed' | 'abandoned'
export type ProblemProgressStatus = 'open' | Exclude<ProblemAxisStatus, 'pending'>

export interface ProblemAxisRun {
  id: string
  problem_id: string
  plan_index: number
  mission_id: string | null
  conversation_id: string | null
  status: Exclude<ProblemAxisStatus, 'pending'>
  error: string | null
  created_at: string
  updated_at: string
}

export interface ProblemAxisState {
  plan_index: number
  status: ProblemAxisStatus
  run: ProblemAxisRun | null
}

export interface ProblemCapture {
  id: string
  project_id: string
  raw_text: string
  status: ProblemCaptureStatus
  error: string | null
  created_at: string
  updated_at: string
}

export interface Problem {
  id: string
  public_id: string
  capture_id: string
  project_id: string
  ticket_id: string | null
  ticket_key?: string | null
  ticket_backlog_count?: number
  ticket_title?: string | null
  ticket_branch?: string | null
  title: string
  context: string
  resolution: string
  plans: ProblemPlan[]
  status: ProblemStatus
  closed_at: string | null
  closed_commit_sha: string | null
  conversation_count: number
  axis_states?: ProblemAxisState[]
  progress_status?: ProblemProgressStatus
  created_at: string
  updated_at: string
}

export interface ProblemProjectPayload {
  projectId: string
  captures: ProblemCapture[]
  problems: Problem[]
}

export interface DashboardPayload {
  projectId: string
  refreshedAt: string
  integrations: DashboardIntegration[]
  tickets: TicketRow[]
  gitlabUsername?: string | null
  environments: EnvironmentState[]
  toReview: ReviewRequest[]
  problems?: ProblemProjectPayload
}

export type SentryLifecycle = 'new' | 'active' | 'quiet' | 'resolved_remote'
export type SentryVerdict = 'real_fixable' | 'real_investigate' | 'noise' | 'uncertain'

export interface SentryRelevance {
  matched: boolean
  reasons: Array<{ ticket: string; signal: string }>
}

export interface SentryTriage {
  issue_id: string
  conversation_id: string | null
  correction_conversation_id: string | null
  ticket_id: string | null
  status: 'idle' | 'running' | 'done' | 'error'
  verdict: SentryVerdict | null
  report: Record<string, unknown>
  created_at: string
  updated_at: string
}

export interface SentryIssue {
  id: string
  integration_id: string
  project_id: string
  sentry_issue_id: string
  payload: Record<string, unknown>
  relevance: SentryRelevance
  lifecycle: SentryLifecycle
  first_seen_at: string
  last_seen_at: string
  last_scanned_at: string
  triage?: SentryTriage | null
}

export interface SentryInboxPayload {
  projectId: string
  issues: SentryIssue[]
  integration: {
    status: IntegrationStatus
    lastOkAt: string | null
    lastError: string | null
    tokenConfigured: boolean
  } | null
}

export interface TimeCounter {
  ms: number
  level: number
  levelMs: number
  progress: number
  todayMs: number
}

export interface TimeProjectSummary {
  projectId: string
  name: string
  user: TimeCounter
  agent: TimeCounter
  nextMilestone: number | null
  msToNextMilestone: number | null
}

export interface TimeMilestone {
  hours: number
  reached: boolean
  reachedOn: string | null
}

export interface TimeSnapshot {
  scope: 'project' | 'global'
  projectId: string | null
  projectCount: number
  user: TimeCounter
  agent: TimeCounter
  supervisionMs: number
  writingMs: number
  agentAloneMs: number
  weekUserMs: number
  weekAgentMs: number
  previousWeekUserMs: number
  activeDays: number
  commits: number
  turnCount: number
  backfilledMs: number
  nextMilestone: number | null
  msToNextMilestone: number | null
  milestones: TimeMilestone[]
  projects: TimeProjectSummary[]
  conversations: Record<string, { userMs: number; agentMs: number }>
  /** Temps humain par tour, clé = horodatage de départ. Rempli à la demande. */
  turns: Record<string, number>
}

/** Compteur lu dans le pied de sidebar. Mémorisé par projet. */
export type TimeMode = 'user' | 'agent'

export interface Debrief {
  id: string
  conversation_id: string
  event_id_from: number
  event_id_to: number
  content_md: string
  created_at: string
}

export interface SessionSummary {
  id: string
  conversation_id: string
  event_id_from: number
  event_id_to: number
  content_md: string
  created_at: string
}

export interface ProjectChangelogEntry {
  project_id: string
  repository_path: string
  commit_sha: string
  branch: string
  subject: string
  committed_at: string
  product_message: string | null
  enrichment_status: 'pending' | 'enriched'
  imported_at: string
  enriched_at: string | null
  lines_added: number | null
  lines_removed: number | null
  is_merge?: number
}

export interface ProjectChangelogState {
  project_id: string
  status: 'idle' | 'running' | 'error'
  last_started_at: string | null
  last_refreshed_at: string | null
  next_refresh_at: string | null
  error: string | null
  backfill_version: number
}

export interface ProjectChangelogPayload {
  entries: ProjectChangelogEntry[]
  state: ProjectChangelogState
}

// Miroir de sidecar/src/quotas.ts : forme normalisée des providers.
export interface QuotaWindow {
  label: string
  /** null = le provider ne publie pas de pourcentage pour cette fenêtre. */
  usedPercent: number | null
  /** Date ISO 8601 de remise à zéro, ou null si inconnue. */
  resetsAt: string | null
  windowDurationMins: number | null
}

export interface QuotaState {
  provider: Provider
  windows: QuotaWindow[]
  updatedAt: string
}

export interface QuotaSnapshot {
  claude: QuotaState | null
  codex: QuotaState | null
  grok: QuotaState | null
  reasonix?: QuotaState | null
}

// Miroir de sidecar/src/subtasks.ts : une sous-tâche déléguée par une
// conversation à un autre modèle (le Conductor de la phase D).
export type SubtaskStatus = 'running' | 'done' | 'error'

export interface Subtask {
  id: string
  conversation_id: string
  provider: Provider
  model: string
  effort: string | null
  speed: ConversationSpeed | null
  prompt: string
  label: string | null
  status: SubtaskStatus
  created_at: string
  updated_at: string
}

export interface SubtaskResult {
  status: SubtaskStatus
  /** Concaténation des `text-final` de la sous-tâche. */
  resultText: string
  /**
   * Message du dernier événement terminal en erreur, null sinon. C'est la seule
   * source de la cause d'un échec pour une carte repliée (donc non abonnée).
   */
  error: string | null
  subtask: Subtask
}
export interface GitCommit {
  sha: string
  parents: string[]
  refs: string[]
  author: string
  authoredAt: string
  subject: string
  conversations: Array<{ id: string; title: string }>
}

export interface GitPushCommit {
  sha: string
  subject: string
  authoredAt: string
  parent: string | null
  remoteUrl: string | null
  repositoryPath: string
}

export interface GitBranch {
  name: string
  fullName: string
  sha: string
  current: boolean
  remote: boolean
}

export interface GitBranchOption extends GitBranch {
  repositoryPath: string
  repositoryLabel: string
}

export interface GitWorkspaceSelection {
  branch: string
  repositoryPath: string
  repositoryLabel: string
}

export interface GitWorktree {
  path: string
  head: string | null
  branch: string | null
  detached: boolean
  bare: boolean
}

export type GitFileStatus = 'M' | 'A' | 'D' | '?'

export interface GitDirtyFile {
  path: string
  status: GitFileStatus
  added: number
  removed: number
  staged: boolean
}

export interface GitIncomingCommit {
  sha: string
  subject: string
  author: string
  authoredAt: string
}

export interface GitConflictPath {
  path: string
}

export interface GitSnapshot {
  head: string | null
  headParents: string[]
  currentBranch: string | null
  commits: GitCommit[]
  branchCommitShas?: string[]
  branchBase?: string | null
  branches: GitBranch[]
  branchOptions?: GitBranchOption[]
  worktrees: GitWorktree[]
  dirtyFiles?: GitDirtyFile[]
  filePaths?: string[]
  ahead?: number
  behind?: number
  incoming?: GitIncomingCommit[]
  conflicts?: GitConflictPath[]
}

export interface GitDiff {
  base: string
  head: string
  diff: string
}

export interface GitFileContent {
  path: string
  ref: string
  content: string
  sha: string | null
  readonly: boolean
}

export interface GitCommitResult {
  sha: string
  message: string
  paths: string[]
}

export interface CodeConversationLink {
  id: string
  title: string
  provider: Provider
}

export interface CodeAgent {
  provider: Provider
  name: string
}

export interface CodeSource {
  path: string
  repositoryPath: string
  repositoryLabel: string
  branch: string | null
  head: string | null
  detached: boolean
  main: boolean
  conversations: CodeConversationLink[]
  /** Référence lue en lecture seule quand aucun worktree ne porte la branche. */
  ref: string | null
  updatedAt: string | null
}

export type CodeDirtyStatus = 'M' | 'A' | 'D' | 'R' | '?'

export interface CodeFileList {
  paths: string[]
  submodules: string[]
  dirty: Array<{ path: string, status: CodeDirtyStatus }>
  truncated: boolean
}

export interface CodeFile {
  path: string
  ref: string
  content: string | null
  size: number
  binary: boolean
  tooLarge: boolean
}

export interface CodeCommitSummary {
  sha: string
  parents: string[]
  refs: string[]
  author: string
  authoredAt: string
  subject: string
  conversations: CodeConversationLink[]
  agent: CodeAgent | null
}

export interface CodeCommitFile {
  path: string
  previousPath: string | null
  status: string
  added: number | null
  removed: number | null
}

export interface CodeConversationRepository {
  repositoryPath: string
  repositoryLabel: string
  commits: CodeCommitSummary[]
}

export interface CodeTicketConversation {
  id: string
  title: string
  commits: number
}

export interface CodeTicketCommits {
  key: string
  branchCommits: number
  total: number
  repositories: CodeConversationRepository[]
  conversations: CodeTicketConversation[]
}

export interface CodeConversationCommits {
  conversationId: string
  total: number
  repositories: CodeConversationRepository[]
  ticket: CodeTicketCommits | null
}

export interface CodeBranchChanges {
  base: string | null
  from: string | null
  head: string | null
  files: CodeCommitFile[]
  filesTruncated: boolean
}

export type TestScopeStatus = 'pending' | 'running' | 'passed' | 'failed'

export interface TestMethod {
  kind: 'unit' | 'browser' | 'manual'
  label: string
  instructions: string
}

export interface TestScope {
  id: string
  inventory_id?: string
  title: string
  description: string
  methods: TestMethod[]
  status: TestScopeStatus
  subtask_id?: string | null
  subtaskId?: string | null
  evidence_md?: string | null
  evidenceMd?: string | null
  images: string[]
  error: string | null
}

export interface TestInventory {
  id: string
  conversation_id: string
  event_id_from: number
  event_id_to: number
  created_at: string
  scopes: TestScope[]
}

export type AppEvent =
  | { type: 'session'; provider: Provider; cliSessionId: string; model: string }
  // Titre et résumé régénérés après un tour : met la sidebar à jour, ne s'affiche
  // pas dans le fil.
  | { type: 'conversation-digest'; title: string; summary: string }
  | { type: 'user-message'; text: string; images: string[]; attachments?: Attachment[]; steering?: boolean; queued?: boolean; remote?: boolean; kickoff?: boolean }
  | { type: 'text-delta'; text: string }
  | { type: 'text-final'; text: string }
  | { type: 'reply-superseded'; reason: string }
  | { type: 'reasoning-delta'; text: string }
  | { type: 'turn-phase'; phase: string }
  | { type: 'background-task'; status: string; summary: string }
  | { type: 'tool-start'; toolId: string; toolName: string; input: unknown }
  | { type: 'tool-end'; toolId: string; output: string; images: string[]; isError?: boolean }
  | {
      type: 'turn-timing'
      phase: 'started' | 'first-response' | 'completed'
      startedAt: string
      firstResponseAt?: string
      completedAt?: string
    }
  | {
      type: 'usage'
      inputTokens: number
      outputTokens: number
      contextTokens?: number
      contextWindowTokens?: number
    }
  // Appendé à la conversation PARENTE au lancement d'une sous-tâche : l'UI en
  // fait une carte de sub-agent, dont le flux vit sous l'id de la sous-tâche.
  | {
      type: 'subtask-ref'
      subtaskId: string
      provider: Provider
      model: string
      label?: string
    }
  | {
      type: 'side-question'
      questionId: string
      question: string
      answer: string
      createdAt: string
      duringTurn?: boolean
      /** Question pas encore enregistrée par le sidecar : seule l'interface la produit. */
      state?: 'pending' | 'failed'
    }
  | {
      type: 'fork-ref'
      role: 'source' | 'copy'
      conversationId: string
      label: string
      branch: string | null
      createdAt: string
    }
  | {
      type: 'debrief-ref'
      debriefId: string
      eventIdFrom: number
      eventIdTo: number
      contentMd: string
      createdAt: string
    }
  | {
      type: 'session-summary-ref'
      summaryId: string
      eventIdFrom: number
      eventIdTo: number
      contentMd: string
      createdAt: string
    }
  | {
      type: 'code-excerpt'
      excerptId: string
      path: string
      absolutePath?: string
      title: string
      explanation: string
      content: string
      startLine: number
      endLine: number
      highlights: Array<{ startLine: number; endLine: number }>
      sha256: string
      createdAt: string
    }
  | {
      type: 'html-document-ref'
      documentId: string
      title: string
      summary?: string
      kind?: 'html'
      mimeType?: 'text/html'
      originalName?: string
      sizeBytes: number
      createdAt: string
      expiresAt: string | null
    }
  | {
      type: 'document-ref'
      documentId: string
      title: string
      summary?: string
      kind: 'html' | 'pdf' | 'csv' | 'tsv' | 'xlsx' | 'docx' | 'markdown' | 'text' | 'json'
      mimeType: string
      originalName: string
      sizeBytes: number
      createdAt: string
      expiresAt: string | null
    }
  | {
      type: 'test-inventory-ref'
      inventoryId: string
      scopes: TestScope[]
      createdAt: string
    }
  | {
      type: 'test-scope-started'
      inventoryId: string
      scopeId: string
      subtaskId: string
      startedAt: string
    }
  | {
      type: 'test-scope-result'
      inventoryId: string
      scopeId: string
      status: 'passed' | 'failed'
      evidenceMd: string
      images: string[]
      completedAt: string
      error?: string
    }
  // Introspection de quota native du provider (payload brut, interprété côté
  // sidecar par le QuotaTracker — cf. sidecar/src/events.ts).
  | { type: 'rate-limit'; provider: Provider; payload: unknown }
  | { type: 'status'; state: 'running' | 'done' | 'error'; error?: string }

// Tout événement venant du sidecar (replay HTTP ou WS) porte l'id de sa ligne :
// c'est la clé de dédup du raccord replay/live.
export type StoredEvent = AppEvent & { id: number; createdAt?: string }

export type HtmlDocumentState = 'available' | 'retained' | 'expired' | 'deleted'

export type DocumentKind = 'html' | 'pdf' | 'csv' | 'tsv' | 'xlsx' | 'docx' | 'markdown' | 'text' | 'json'

export interface HtmlDocument {
  id: string
  conversationId: string
  conversationTitle: string | null
  projectId: string | null
  projectName: string | null
  title: string
  summary: string | null
  kind: DocumentKind
  mimeType: string
  originalName: string
  sizeBytes: number
  sha256: string
  createdAt: string
  expiresAt: string | null
  retainedAt: string | null
  expiredAt: string | null
  deletedAt: string | null
  state: HtmlDocumentState
  searchSnippet: string | null
  matchCount: number
}

export interface InstanceHealth {
  ok: true
  instance: 'stable' | 'dev'
  port: number
  pid: number
  appPid: number
  startedAt: string
  build: { sha: string; dirty: boolean; source: 'build' | 'git' }
  staleSources: number
}

export type PromotionStepStatus = 'running' | 'done' | 'failed'
export interface PromotionEvent {
  step: string
  status: PromotionStepStatus
  message: string
  at?: string
  activity?: Record<string, unknown>
}
export interface PromotionState {
  state: 'idle' | 'running' | 'done' | 'failed'
  sha: string | null
  startedAt: string | null
  finishedAt: string | null
  steps: Record<string, PromotionStepStatus>
  events: PromotionEvent[]
}

export type PromotionMissionState = 'running' | 'waiting_user' | 'succeeded' | 'failed'

export interface PromotionMission {
  conversationId: string
  projectId: string
  state: PromotionMissionState
  startedAt: string
  finishedAt: string | null
}

export type DocumentArtifact = HtmlDocument

export interface SidecarLifecycleEntry {
  at: string
  kind: 'start' | 'stop' | 'crash' | 'rejection' | 'unexplained'
  detail: string
}

export interface SidecarJournal {
  instances: Array<{
    name: 'stable' | 'dev'
    current: boolean
    path: string
    entries: SidecarLifecycleEntry[]
  }>
}

/* --- Jarvis : contrat de /api/jarvis ------------------------------------ */

export type JarvisMode = 'auto' | 'fast' | 'orchestrate'

export interface JarvisStep {
  id: string
  label: string
  detail: string | null
  state: 'running' | 'done' | 'skipped' | 'error'
  at: string
}

export interface JarvisRoute {
  model: 'qwen-3.8' | 'haiku-5.5' | 'opus-5.5'
  effort: 'high'
  label: string
  reason: string
  escalated: boolean
  by: 'mode' | 'fast' | 'router'
}

/** Conversation trouvée par la recherche sémantique, avant la réponse du modèle. */
export interface JarvisPreview {
  conversationId: string
  projectId: string
  projectName: string
  title: string
  reason: string
  /** Certitude de 0 à 100. */
  score: number | null
}

export interface JarvisResult {
  conversationId: string
  projectId: string
  projectName: string
  title: string
  status: 'waiting' | 'running' | 'unread' | 'idle'
  archived: boolean
  ticketKey: string | null
  branch: string | null
  updatedAt: string
  reason: string
  score: number | null
  events: Array<{ id: number; at: string; excerpt: string }>
}

export type JarvisAction = { id: string; label: string; why: string } & (
  | { kind: 'open'; conversationId: string; projectId: string; eventIds: number[] }
  | { kind: 'send-message'; conversationId: string; projectId: string; message: string }
  | { kind: 'new-conversation'; projectId: string; prompt: string; title: string | null; ticketKey: string | null }
  | { kind: 'archive'; conversationIds: string[] }
  | { kind: 'pin'; conversationId: string; pinned: boolean }
  | { kind: 'stop'; conversationId: string }
  | { kind: 'open-url'; url: string }
)

export interface JarvisAnswer {
  text: string
  results: JarvisResult[]
  actions: JarvisAction[]
  durationMs: number
}

export interface JarvisCost {
  label: string
  inputTokens: number
  outputTokens: number
  usd: number
  billing: 'api' | 'subscription'
}

export interface JarvisJob {
  id: string
  status: 'running' | 'done' | 'error' | 'cancelled'
  steps: JarvisStep[]
  route: JarvisRoute | null
  preview: JarvisPreview[]
  costs?: JarvisCost[]
  answer: JarvisAnswer | null
  error: string | null
  startedAt: string
  finishedAt: string | null
}

export interface JarvisAskInput {
  question: string
  projectId: string | null
  conversationId: string | null
  history: Array<{ role: 'user' | 'jarvis'; text: string }>
  mode: JarvisMode
}

export interface TriageProposal {
  conversationId: string
  projectId: string
  projectName: string
  title: string
  lastActivityAt: string
  verdict: 'done' | 'stale'
  reason: string
}

export interface TriageArchived {
  conversationId: string
  projectId: string
  projectName: string
  title: string
  archivedAt: string
  reason: string
}

export interface TriageState {
  mode: 'preview' | 'auto'
  running: boolean
  lastPassAt: string | null
  proposals: TriageProposal[]
  archived: TriageArchived[]
}
