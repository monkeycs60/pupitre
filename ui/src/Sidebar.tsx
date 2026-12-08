import { ProjectLaunch, ProjectLiveLaunches } from './ProjectLaunch'
import { track } from './analytics'
import { memo, startTransition, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type MutableRefObject, type ReactNode } from 'react'
import {
  listProjectConversations,
  markConversationRead,
  renameConversation,
  setConversationArchived,
  purgeTrashedConversations,
  setConversationDeleted,
  setConversationPinned,
  setConversationPermissionMode,
} from './api'
import type { Conversation, ConversationNudge, FleetItem, Project, WorkspaceView } from './types'
import { ArchivedFilterResults } from './ArchivedFilterResults'
import { ConversationTriageBar } from './ConversationTriage'
import { ProjectSettingsDialog } from './ProjectSettingsDialog'
import { shortenHomePath } from './projectInitials'
import { useNow } from './useNow'
import { useLiveFleetItems } from './useFleet'
import { useRowFlip } from './useRowFlip'
import { branchOfWorktree } from './conversationBranch'
import { Icon } from './Icon'
import { applicationsForConversation, PortChip } from './PortChip'
import type { RunningApplication } from './api'
import { ProjectSectionSwitch } from './ProjectSectionSwitch'
import type { ProjectSection } from './projectSections'
import { useRunningApplications } from './runningApplicationsStore'
import { pushArchiveToast } from './archiveToast'
import { reuseUnchanged } from './reuseUnchanged'
import { applyConversationUpdate, subscribeConversationUpdates } from './conversationUpdates'
import { toolPresentation } from './toolPresentation'
import { TicketLinkIcons } from './TicketLinkIcons'
import type { TicketLinks } from './ticketLinks'
import { formatShortDuration } from './formatActiveDuration'
import { PROVIDER_LABELS } from './modelOptions'
import { ConversationListSkeleton } from './ConversationListSkeleton'

declare global {
  interface Window {
    __TAURI__?: Record<string, unknown>
  }
}

interface SidebarProps {
  /** Questions et choix que des agents attendent ; leurs conversations passent dans « À toi ». */
  nudges?: ConversationNudge[]
  activeSection?: ProjectSection | null
  onSectionSelect?: (section: ProjectSection | null) => void
  selectedProject: Project | null
  selectedConversation: Conversation | null
  onProjectSelect: (project: Project) => void
  onConversationSelect: (conversation: Conversation) => void
  onConversationCreate: () => void
  onConversationCreateFromContext?: (seed: { ticketId?: string | null; branch: string | null; ticketKey?: string | null; originType?: 'problem' | null; originKey?: string | null }) => void
  onConversationClosed?: () => void
  onAskJarvis?: (question: string) => void
  /** Composer ouvert pour une conversation qui n'existe pas encore : rien ne
   *  doit alors être restauré à sa place. */
  isCreatingConversation?: boolean
  conversationListVersion: number
  /** Sous-tâches en cours dans la conversation ouverte (cf. App). */
  runningSubtasks: number
  /** Snapshot Fleet global, nécessaire pour marquer les conversations non ouvertes comme live. */
  activeFleet?: FleetItem[]
  workspaceView: WorkspaceView
  /** Liens ClickUp / MR par clé de ticket, pour les groupes contextuels. */
  ticketLinks?: Map<string, TicketLinks>
}

function normalizeFilterText(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

export function matchesConversationFilter(item: Conversation, terms: string[]): boolean {
  if (terms.length === 0) return true
  const haystack = normalizeFilterText([item.title, item.summary, item.ticket_key, item.ticket_title, item.created_on_branch, ...(item.worktree_paths ?? [])].filter(Boolean).join(' '))
  return terms.every((term) => haystack.includes(term))
}

function pinnedFirst<T extends { pinned: boolean }>(items: T[]): T[] {
  return [...items].sort((left, right) => Number(right.pinned) - Number(left.pinned))
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Une erreur est survenue.'
}

type ConversationRelation = { kind: 'continues' | 'handed-off'; text: string }

function conversationRelation(
  conversation: Conversation,
  conversations: Conversation[],
): ConversationRelation | null {
  if (conversation.continued_from) {
    const source = conversations.find((item) => item.id === conversation.continued_from)
    return { kind: 'continues', text: `suite de ${source?.title ?? 'la conversation précédente'}` }
  }
  const continuation = conversations.find(
    (item) => item.continued_from === conversation.id,
  )
  return continuation ? { kind: 'handed-off', text: `passation vers ${continuation.title}` } : null
}

type ConversationScope = 'active' | 'archived' | 'trash'
type ConversationSortMode = 'context' | 'recent'

const CONVERSATION_SCOPES: Array<[ConversationScope, string]> = [
  ['active', 'Actives'],
  ['archived', 'Archives'],
  ['trash', 'Corbeille'],
]
const CONVERSATION_SORT_MODES: Array<[ConversationSortMode, string]> = [
  ['recent', 'Par jour'],
  ['context', 'Par ticket'],
]

const SCOPE_PLACEHOLDERS: Record<ConversationScope, string> = {
  active: 'Filtrer les conversations…',
  archived: 'Filtrer les archives…',
  trash: 'Filtrer la corbeille…',
}
const conversationListCache = new Map<string, Conversation[]>()
const LAST_CONVERSATION_KEY = 'pupitre:last-conversation:'
const CONVERSATION_SORT_KEY = 'pupitre:conversation-sort'

function readConversationSortMode(projectId: string | null): ConversationSortMode {
  try {
    const stored = (projectId === null ? null : localStorage.getItem(`${CONVERSATION_SORT_KEY}:${projectId}`))
      ?? localStorage.getItem(CONVERSATION_SORT_KEY)
    return stored === 'recent' ? 'recent' : 'context'
  } catch {
    return 'context'
  }
}

function readLastConversationId(projectId: string): string | null {
  try {
    return localStorage.getItem(`${LAST_CONVERSATION_KEY}${projectId}`)
  } catch {
    return null
  }
}

type ConversationRowState = 'live' | 'unread' | 'read'

function conversationRowState(
  conversation: Conversation,
  activeConversationIds: Set<string>,
): ConversationRowState {
  if (activeConversationIds.has(conversation.id)) return 'live'
  return (conversation.answered_turn ?? 0) > (conversation.last_read_turn ?? 0) ? 'unread' : 'read'
}

/** « TECH-25064 » → « 25064 » : à côté du titre du ticket, le préfixe du projet n'apprend rien. */
export function shortTicketKey(label: string): string {
  return /^[A-Z][A-Z0-9]*-\d+$/.test(label) ? label.slice(label.indexOf('-') + 1) : label
}

export function ticketTitleWithoutKey(title: string, ticketKey: string): string {
  return title
    .replace(new RegExp(`^${ticketKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*(?:[-–—:·]\\s*)?`, 'i'), '')
    .trim()
}

/** Horodatage compact aligné à droite de chaque conversation (now / 4 min /
 *  2 h / lun / 08/06), comme dans la maquette. */
const WEEKDAY_FORMAT = new Intl.DateTimeFormat('fr-FR', { weekday: 'short' })
const DAY_MONTH_FORMAT = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit' })

function shortConversationTime(value: string): string {
  const elapsed = Math.max(0, Date.now() - Date.parse(value))
  const minutes = Math.floor(elapsed / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} h`
  const days = Math.floor(hours / 24)
  if (days < 7) {
    return WEEKDAY_FORMAT.format(new Date(value)).replace('.', '')
  }
  return DAY_MONTH_FORMAT.format(new Date(value))
}

type ConversationGroupKind = 'live' | 'asking' | 'unread' | 'pinned' | 'context' | 'plain' | 'day'

type ConversationGroup = {
  kind?: ConversationGroupKind
  key: string
  label: string
  items: Conversation[]
  latestUpdatedAt?: number
  /** Clé du ticket pour les groupes contextuels : porte les liens externes. */
  ticketKey?: string | null
}

function groupConversations(items: Conversation[]): ConversationGroup[] {
  const conversationsByTicket = new Map<string, Conversation[]>()
  for (const conversation of items) {
    if (conversation.ticket_key) {
      const grouped = conversationsByTicket.get(conversation.ticket_key) ?? []
      grouped.push(conversation)
      conversationsByTicket.set(conversation.ticket_key, grouped)
    }
  }
  return [...conversationsByTicket.entries()]
    .map(([key, grouped]) => ({
      key: `ticket-${key}`,
      label: key,
      ticketKey: key,
      items: grouped,
      latestUpdatedAt: Math.max(...grouped.map((conversation) => Date.parse(conversation.updated_at))),
    }))
    .sort((left, right) => right.latestUpdatedAt - left.latestUpdatedAt)
}

function hasContextGroup(conversation: Conversation): boolean {
  return Boolean(conversation.ticket_key)
}

const TRUNK_BRANCHES = ['main', 'master', 'develop', 'dev', 'staging', 'preprod', 'production']

function isTrunkBranch(branch: string, detectedTrunk: string | null | undefined): boolean {
  const name = branch.replace(/^(?:refs\/heads\/|refs\/remotes\/[^/]+\/|origin\/)/, '')
  return TRUNK_BRANCHES.includes(name) || name === detectedTrunk
}

/** Branche de travail affichée sous une conversation ; le tronc n'en est pas une. */
export function workBranchLabel(conversation: Conversation, worktreeBranch: string | null, detectedTrunk?: string | null): { label: string; title: string } | null {
  if (worktreeBranch !== null) {
    if (isTrunkBranch(worktreeBranch, detectedTrunk)) return null
    const paths = conversation.worktree_paths?.length ? conversation.worktree_paths : [conversation.worktree_path]
    return {
      label: `${worktreeBranch}${paths.length > 1 ? ` +${paths.length - 1}` : ''}`,
      title: `Worktrees : ${paths.join(', ')}`,
    }
  }
  if (conversation.created_on_branch === null || isTrunkBranch(conversation.created_on_branch, detectedTrunk)) return null
  return { label: conversation.created_on_branch, title: 'Branche à la création' }
}

const COMPACT_GROUP_LIMIT = 2
const COMPACT_GROUP_WINDOW_MS = 24 * 3_600_000

/** Conversations montrées par un groupe de ticket replié : les trois plus
 *  récentes de moins de 24 h, au moins la plus récente, plus celles qu'on ne
 *  doit jamais masquer (sélectionnée, en cours, non lue). L'ordre du groupe
 *  est gardé. */
export function compactGroupItems(items: Conversation[], alwaysVisible: Set<string>, now = Date.now()): Conversation[] {
  const byRecency = [...items].sort((left, right) => Date.parse(right.updated_at) - Date.parse(left.updated_at))
  const recent = byRecency
    .filter((conversation) => now - Date.parse(conversation.updated_at) < COMPACT_GROUP_WINDOW_MS)
    .slice(0, COMPACT_GROUP_LIMIT)
  const visible = new Set((recent.length > 0 ? recent : byRecency.slice(0, 1)).map((conversation) => conversation.id))
  return items.filter((conversation) => visible.has(conversation.id) || alwaysVisible.has(conversation.id))
}

export const GROUP_REVEAL_STEP = 4

export function revealedGroupItems(items: Conversation[], compact: Conversation[], revealed: number): Conversation[] {
  const compactIds = new Set(compact.map((conversation) => conversation.id))
  let remaining = revealed
  return items.filter((conversation) => {
    if (compactIds.has(conversation.id)) return true
    if (remaining <= 0) return false
    remaining -= 1
    return true
  })
}

const WAITING_UNREAD_LIMIT = 5

export function compactWaitingItems(items: Conversation[], asking: ReadonlySet<string>, selectedId: string | null): Conversation[] {
  const recentUnread = new Set(items
    .filter((conversation) => !asking.has(conversation.id))
    .sort((left, right) => Date.parse(right.updated_at) - Date.parse(left.updated_at))
    .slice(0, WAITING_UNREAD_LIMIT)
    .map((conversation) => conversation.id))
  return items.filter((conversation) => asking.has(conversation.id) || recentUnread.has(conversation.id) || conversation.id === selectedId)
}

const PLAIN_COMPACT_WINDOW_MS = 3 * 86_400_000

export function compactPlainItems(items: Conversation[], alwaysVisible: Set<string>, now = Date.now()): Conversation[] {
  return items.filter((conversation, index) => index === 0
    || alwaysVisible.has(conversation.id)
    || now - Date.parse(conversation.updated_at) < PLAIN_COMPACT_WINDOW_MS)
}

/** Les deux tables donnent le début de l'attente ou du tour, en millisecondes. */
export function groupConversationsByStatus(
  items: Conversation[],
  waitingSince: Map<string, number>,
  liveSince: Map<string, number>,
  asking: ReadonlySet<string> = new Set(),
): ConversationGroup[] {
  const live = items.filter((conversation) => liveSince.has(conversation.id))
    .sort((left, right) => liveSince.get(left.id)! - liveSince.get(right.id)!)
  const waiting = items.filter((conversation) => !liveSince.has(conversation.id) && waitingSince.has(conversation.id))
    .sort((left, right) => waitingSince.get(left.id)! - waitingSince.get(right.id)!)
  const rest = items.filter((conversation) => !liveSince.has(conversation.id) && !waitingSince.has(conversation.id))
  const groups: ConversationGroup[] = []
  if (live.length > 0) groups.push({ kind: 'live', key: 'live', label: 'En cours', items: live })
  const toAnswer = waiting.filter((conversation) => asking.has(conversation.id))
  if (toAnswer.length > 0) groups.push({ kind: 'asking', key: 'asking', label: 'À toi', items: toAnswer })
  const toRead = waiting.filter((conversation) => !asking.has(conversation.id))
  if (toRead.length > 0) groups.push({ kind: 'unread', key: 'unread', label: 'À lire', items: toRead })
  const pinned = rest.filter((conversation) => conversation.pinned)
  if (pinned.length > 0) groups.push({ kind: 'pinned', key: 'pinned', label: 'Épinglées', items: pinned })
  const others = rest.filter((conversation) => !conversation.pinned)
  const contextual = groupConversations(others)
  const plain = others
    .filter((conversation) => !hasContextGroup(conversation))
    .sort((left, right) => Date.parse(right.updated_at) - Date.parse(left.updated_at))
  if (plain.length > 0) groups.push({ kind: 'plain', key: 'plain', label: 'Sans ticket', items: plain })
  groups.push(...contextual.map((group) => ({ ...group, kind: 'context' as const })))
  return groups
}

const DAY_NAME_FORMAT = new Intl.DateTimeFormat('fr-FR', { weekday: 'long' })
const DAY_DATE_FORMAT = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' })
const MONTH_FORMAT = new Intl.DateTimeFormat('fr-FR', { month: 'long' })
const MONTH_YEAR_FORMAT = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' })

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export function groupConversationsByDay(items: Conversation[], now = Date.now()): ConversationGroup[] {
  const startOfToday = new Date(now)
  startOfToday.setHours(0, 0, 0, 0)
  const groups = new Map<string, ConversationGroup>()
  const sorted = [...items].sort((left, right) => Date.parse(right.updated_at) - Date.parse(left.updated_at))
  for (const conversation of sorted) {
    const updated = new Date(conversation.updated_at)
    const day = new Date(updated)
    day.setHours(0, 0, 0, 0)
    const daysAgo = Math.round((startOfToday.getTime() - day.getTime()) / 86_400_000)
    const [key, label] = daysAgo <= 0 ? ['day:today', 'Aujourd’hui']
      : daysAgo === 1 ? ['day:yesterday', 'Hier']
      : daysAgo < 7 ? [`day:${daysAgo}`, capitalized(DAY_NAME_FORMAT.format(updated))]
      : [`month:${updated.getFullYear()}-${updated.getMonth()}`, capitalized(
        (updated.getFullYear() === startOfToday.getFullYear() ? MONTH_FORMAT : MONTH_YEAR_FORMAT).format(updated),
      )]
    const group = groups.get(key) ?? { kind: 'day' as const, key, label, items: [] }
    group.items.push(conversation)
    groups.set(key, group)
  }
  return [...groups.values()]
}

export function dayCardDate(group: ConversationGroup): string | null {
  const first = group.items[0]
  if (!group.key.startsWith('day:') || !first) return null
  return DAY_DATE_FORMAT.format(new Date(first.updated_at))
}

export function conversationSections(
  items: Conversation[],
  waitingSince: Map<string, number>,
  liveSince: Map<string, number>,
  asking: ReadonlySet<string>,
  layout: 'tickets' | 'days',
  now = Date.now(),
): ConversationGroup[] {
  const groups = groupConversationsByStatus(items, waitingSince, liveSince, asking)
  if (layout === 'tickets') return groups
  const statusGroups = groups.filter((group) => group.kind !== 'plain' && group.kind !== 'context')
  const rest = groups.filter((group) => group.kind === 'plain' || group.kind === 'context').flatMap((group) => group.items)
  return [...statusGroups, ...groupConversationsByDay(rest, now)]
}

function activityLabel(item: FleetItem | undefined): string {
  if (!item?.lastTool) return 'écrit la réponse'
  const tool = toolPresentation({ kind: 'tool', id: item.id, toolId: item.id, toolName: item.lastTool.toolName, input: item.lastTool.input, images: [] })
  return tool.detail ? `${tool.label} · ${tool.detail}` : tool.label
}

function providerBadge(conversation: Conversation): ReactNode {
  if (conversation.provider === 'claude') return null
  return (
    <span className={`conv-row-provider is-${conversation.provider}`} title={PROVIDER_LABELS[conversation.provider]}>
      {PROVIDER_LABELS[conversation.provider].replace(/ \(.*\)$/, '')}
    </span>
  )
}

function ticketStateBadge(links: TicketLinks | undefined): ReactNode {
  if (links?.status === 'code review') {
    return (
      <span className="conv-ticket-state is-review" title="Revue demandée">
        {links.mergeRequestOpen ? 'MR en revue' : 'En revue'}
      </span>
    )
  }
  if (links?.mergeRequestOpen) return <span className="conv-ticket-state is-open" title="MR ouverte" />
  return null
}

const PROJECT_ENTER_MS = 700
const FIRST_PAINT_ROW_LIMIT = 30
const ENTER_STAGGER_LIMIT = 12

interface RowActions {
  select: (conversation: Conversation) => void
  pin: (conversation: Conversation) => void
  archive: (conversation: Conversation, from: 'row' | 'menu') => void
  toggleMenu: (conversationId: string) => void
  openMenu: (conversationId: string) => void
  startRename: (conversation: Conversation) => void
  yolo: (conversation: Conversation) => void
  trash: (conversation: Conversation) => void
  submitRename: (conversation: Conversation) => void
  setRenameDraft: (value: string) => void
  closeMenu: () => void
}

function forwardRowActions(latest: MutableRefObject<RowActions | null>): RowActions {
  return {
    select: (conversation) => latest.current?.select(conversation),
    pin: (conversation) => latest.current?.pin(conversation),
    archive: (conversation, from) => latest.current?.archive(conversation, from),
    toggleMenu: (conversationId) => latest.current?.toggleMenu(conversationId),
    openMenu: (conversationId) => latest.current?.openMenu(conversationId),
    startRename: (conversation) => latest.current?.startRename(conversation),
    yolo: (conversation) => latest.current?.yolo(conversation),
    trash: (conversation) => latest.current?.trash(conversation),
    submitRename: (conversation) => latest.current?.submitRename(conversation),
    setRenameDraft: (value) => latest.current?.setRenameDraft(value),
    closeMenu: () => latest.current?.closeMenu(),
  }
}

interface ConversationRowProps {
  conversation: Conversation
  kind: 'flat' | 'ticket' | 'live' | 'asking'
  isSelected: boolean
  state: ConversationRowState
  isLanded: boolean
  time: string
  /** Début du tour d'une carte en cours, en millisecondes ; null pour les autres lignes. */
  liveSince: number | null
  activity: string
  nudge: { title: string; body: string } | null
  relation: ConversationRelation | null
  branch: { label: string; title: string } | null
  ports: RunningApplication[]
  projectName: string
  menuOpen: boolean
  /** Texte en cours de saisie quand cette ligne est renommée, null sinon. */
  renameDraft: string | null
  inTrash: boolean
  enterRank: number | null
  actions: RowActions
}

const LIVE_SWEEP_PERIOD_MS = 4_800

/** Cale la phase du reflet sur l'horloge du document : toutes les cartes en
 *  cours balaient ensemble, quel que soit leur moment d'apparition. */
function liveSweepPhase(): CSSProperties {
  return { '--live-sweep-delay': `${-Math.round(performance.now() % LIVE_SWEEP_PERIOD_MS)}ms` } as CSSProperties
}

/** Le chrono a sa propre horloge : une seconde dans Sidebar redessinerait toute
 *  la liste, ses icônes et ses barres d'outils. */
function LiveElapsed({ since }: { since: number | null }) {
  const now = useNow(1_000)
  return <>{formatShortDuration(now - (since ?? now))}</>
}

function LiveCard({ children }: { children: ReactNode }) {
  const [phase] = useState(liveSweepPhase)
  return (
    <div className="conv-live-comet" style={phase}>
      {children}
      <span className="conv-live-ring" aria-hidden="true"><i /></span>
    </div>
  )
}

const STRUCTURAL_ROW_PROPS = new Set<keyof ConversationRowProps>(['nudge', 'relation', 'branch', 'ports'])

function sameRowProps(previous: ConversationRowProps, next: ConversationRowProps): boolean {
  for (const key of Object.keys(next) as Array<keyof ConversationRowProps>) {
    if (STRUCTURAL_ROW_PROPS.has(key)) {
      if (previous[key] !== next[key] && JSON.stringify(previous[key]) !== JSON.stringify(next[key])) return false
    } else if (!Object.is(previous[key], next[key])) {
      return false
    }
  }
  return true
}

const ConversationRow = memo(function ConversationRow({
  conversation, kind, isSelected, state, isLanded, time, liveSince, activity, nudge, relation, branch, ports,
  projectName, menuOpen, renameDraft, inTrash, enterRank, actions,
}: ConversationRowProps) {
  const portChips = ports.map((application) => (
    <PortChip key={application.port} application={application} projectName={projectName} inert />
  ))
  const relationTitle = relation === null ? undefined : capitalized(relation.text)
  let className: string
  let body: ReactNode
  if (kind === 'live') {
    className = `conv-card-row conv-row-state-live${isSelected ? ' is-selected' : ''}`
    body = (
      <LiveCard>
        <button
          type="button"
          className="navigation-main conv-card"
          aria-current={isSelected || undefined}
          onClick={() => actions.select(conversation)}
        >
          <span className="conv-live-tint" aria-hidden="true"><i /></span>
          <span className="conv-row-line1">
            <span className="conv-row-title">{conversation.title}</span>
            {providerBadge(conversation)}
            <span className="conv-row-time"><LiveElapsed since={liveSince} /></span>
          </span>
          <span className="conv-card-step">
            <span className="conv-row-activity-label">{activity}</span>
          </span>
          {portChips.length > 0 ? <span className="conv-row-line2">{portChips}</span> : null}
        </button>
      </LiveCard>
    )
  } else if (kind === 'asking') {
    className = `conv-card-row is-waiting conv-row-state-${state}${isSelected ? ' is-selected' : ''}`
    body = (
      <button
        type="button"
        className="navigation-main conv-card"
        aria-current={isSelected || undefined}
        onClick={() => actions.select(conversation)}
      >
        <span className="conv-row-line1">
          <span className="conv-row-title">{conversation.title}</span>
          {providerBadge(conversation)}
          <span className="conv-row-time">{time}</span>
        </span>
        {nudge ? (
          <span className="conv-card-todo" title={nudge.body || nudge.title}>
            <span className="conv-card-box" aria-hidden="true" />
            <span className="conv-card-todo-text">{nudge.title}</span>
          </span>
        ) : null}
      </button>
    )
  } else {
    const shownTicketKey = kind === 'flat' ? conversation.ticket_key ?? null : null
    className = `conv-row is-${kind} conv-row-state-${state}${isLanded ? ' is-landed' : ''}${isSelected ? ' is-selected' : ''}`
    body = (
      <>
        {isSelected && kind === 'flat' ? <span className="conv-row-selbg" aria-hidden="true" /> : null}
        <button
          type="button"
          className="navigation-main"
          aria-current={isSelected || undefined}
          title={relation?.kind === 'handed-off' ? relationTitle : undefined}
          onClick={() => actions.select(conversation)}
        >
          <span className="conv-row-line1">
            {conversation.pinned ? <span className="conv-row-pin" title="Épinglée"><Icon name="pin" size={12} /></span> : null}
            <span className="conv-row-title">{conversation.title}</span>
            {providerBadge(conversation)}
            {kind === 'flat' && relation?.kind === 'continues' ? (
              <span className="conv-row-relation" title={relationTitle}><Icon name="corner-down-right" size={13} /></span>
            ) : null}
            {state === 'unread' ? <span className="conv-row-dot" title="Réponse à lire" /> : null}
            <span className="conv-row-time">{time}</span>
          </span>
          {shownTicketKey || branch || portChips.length > 0 ? (
            <span className="conv-row-line2">
              {shownTicketKey ? (
                <span className="conv-row-ticket" title={`${shownTicketKey} · ${conversation.ticket_title ?? ''}`}>{shownTicketKey}</span>
              ) : null}
              {branch ? (
                <span className="conv-row-branch" title={branch.title}>
                  <Icon name="branch" size={12} /><span>{branch.label}</span>
                </span>
              ) : null}
              {portChips}
            </span>
          ) : null}
          {kind === 'ticket' && relation?.kind === 'continues' ? (
            <span className="conversation-link"><Icon name="corner-down-right" size={12} /><span>{relation.text}</span></span>
          ) : null}
        </button>
      </>
    )
  }
  return (
    <div
      className={`navigation-row ${className}${conversation.pinned ? ' is-pinned' : ''}`}
      data-conversation-id={conversation.id}
      style={enterRank === null ? undefined : { '--enter-rank': enterRank } as CSSProperties}
      onContextMenu={(event) => {
        // Les actions de la ligne n'apparaissent qu'au survol : au
        // tactile, l'appui long ouvre leur menu.
        if (!window.matchMedia?.('(hover: none)').matches) return
        event.preventDefault()
        actions.openMenu(conversation.id)
      }}
    >
      {body}
      <div className="conversation-row-actions">
        <button
          type="button"
          className={`pin-button ${conversation.pinned ? 'is-pinned' : ''}`}
          onClick={() => actions.pin(conversation)}
          aria-label={conversation.pinned ? `Désépingler ${conversation.title}` : `Épingler ${conversation.title}`}
          aria-pressed={conversation.pinned}
          title={conversation.pinned ? 'Désépingler' : 'Épingler'}
        >
          <Icon name="pin" size={14} />
        </button>
        {inTrash ? null : (
          <button
            type="button"
            className="pin-button row-archive-button"
            onClick={() => actions.archive(conversation, 'row')}
            aria-label={conversation.archived ? `Désarchiver ${conversation.title}` : `Archiver ${conversation.title}`}
            title={conversation.archived ? 'Désarchiver' : 'Archiver'}
          >
            <Icon name={conversation.archived ? 'unarchive' : 'archive'} size={14} />
          </button>
        )}
        <button
          type="button"
          className="conversation-more-button"
          aria-label={`Actions pour ${conversation.title}`}
          aria-expanded={menuOpen}
          onClick={() => actions.toggleMenu(conversation.id)}
        >
          <Icon name="more" size={15} />
        </button>
        {menuOpen ? (
          <div className="conversation-actions-menu" role="menu">
            <button type="button" role="menuitem" onClick={() => actions.startRename(conversation)}>Renommer</button>
            <button type="button" role="menuitem" onClick={() => actions.yolo(conversation)}>
              {conversation.permission_mode === 'bypassPermissions'
                ? 'Désactiver YOLO'
                : 'Activer YOLO'}
            </button>
            <button type="button" role="menuitem" onClick={() => actions.archive(conversation, 'menu')}>
              {conversation.archived ? 'Désarchiver' : 'Archiver'}
            </button>
            {inTrash ? (
              <button type="button" role="menuitem" onClick={() => actions.trash(conversation)}>Restaurer</button>
            ) : (
              <button type="button" role="menuitem" className="is-danger" onClick={() => actions.trash(conversation)}>Mettre à la corbeille</button>
            )}
          </div>
        ) : null}
      </div>
      {renameDraft === null ? null : (
        <form className="conversation-rename-form" onSubmit={(event) => { event.preventDefault(); actions.submitRename(conversation) }}>
          <input
            value={renameDraft}
            onChange={(event) => actions.setRenameDraft(event.target.value)}
            aria-label={`Nouveau titre pour ${conversation.title}`}
            autoFocus
            onKeyDown={(event) => { if (event.key === 'Escape') actions.closeMenu() }}
          />
          <button type="submit">OK</button>
        </form>
      )}
    </div>
  )
}, sameRowProps)

export const Sidebar = memo(function Sidebar({
  selectedProject,
  nudges = [],
  activeSection = null,
  onSectionSelect,
  selectedConversation,
  onProjectSelect,
  onConversationSelect,
  onConversationCreate,
  onConversationCreateFromContext,
  onAskJarvis,
  onConversationClosed,
  isCreatingConversation = false,
  conversationListVersion,
  runningSubtasks,
  activeFleet: fleetItems = [],
  workspaceView,
  ticketLinks,
}: SidebarProps) {
  const activeFleet = useLiveFleetItems(fleetItems)
  const [conversations, setConversations] = useState<Conversation[]>([])
  const conversationsRef = useRef(conversations)
  conversationsRef.current = conversations
  const [error, setError] = useState<string | null>(null)
  const [conversationScope, setConversationScope] = useState<ConversationScope>('active')
  const projectId = selectedProject?.id ?? null
  const [sortModeVersion, setSortModeVersion] = useState(0)
  const conversationSortMode = useMemo(() => readConversationSortMode(projectId), [projectId, sortModeVersion])
  const [scopeMenuOpen, setScopeMenuOpen] = useState(false)
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set())
  const [revealedByGroup, setRevealedByGroup] = useState<Map<string, number>>(new Map())
  const [filterText, setFilterText] = useState('')
  const [filterOpen, setFilterOpen] = useState(false)
  const filterInputRef = useRef<HTMLInputElement>(null)
  const [openConversationMenu, setOpenConversationMenu] = useState<string | null>(null)
  const [renameConversationId, setRenameConversationId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [projectSettingsProject, setProjectSettingsProject] = useState<Project | null>(null)
  const [localListVersion, setLocalListVersion] = useState(0)
  const applications = useRunningApplications(15_000).items
  const selectedConversationRef = useRef(selectedConversation)
  selectedConversationRef.current = selectedConversation
  const workspaceViewRef = useRef(workspaceView)
  workspaceViewRef.current = workspaceView
  const isCreatingConversationRef = useRef(isCreatingConversation)
  isCreatingConversationRef.current = isCreatingConversation
  /** Armé au changement de projet, consommé au premier chargement de liste
   *  qui suit : fermer une conversation ne doit pas la faire revenir. */
  const restoreProjectIdRef = useRef<string | null>(selectedProject?.id ?? null)
  const now = useNow(30_000)
  const navigationListRef = useRef<HTMLDivElement>(null)
  useRowFlip(navigationListRef)
  const [answeredSnapshot, setAnsweredSnapshot] = useState(conversations)
  const [landedAt, setLandedAt] = useState<ReadonlyMap<string, number>>(() => new Map())
  if (answeredSnapshot !== conversations) {
    const previous = new Map(answeredSnapshot.map((conversation) => [conversation.id, conversation.answered_turn ?? 0]))
    const landed = answeredSnapshot.length === 0 ? [] : conversations.filter((conversation) => {
      const before = previous.get(conversation.id)
      return before !== undefined && (conversation.answered_turn ?? 0) > before
        && (conversation.answered_turn ?? 0) > (conversation.last_read_turn ?? 0)
    })
    setAnsweredSnapshot(conversations)
    if (landed.length > 0) {
      const at = Date.now()
      setLandedAt((current) => new Map([...current, ...landed.map((conversation) => [conversation.id, at] as const)]))
    }
  }
  const activeByConversation = useMemo(() => {
    const byConversation = new Map<string, FleetItem>()
    for (const item of activeFleet) {
      if (!byConversation.has(item.conversationId)) byConversation.set(item.conversationId, item)
    }
    return byConversation
  }, [activeFleet])
  const activeConversationIds = useMemo(() => new Set(activeByConversation.keys()), [activeByConversation])
  /** Entrées et sorties du flottant, à l'exclusion de ce qui s'y passe : un
   *  tour qui se termine écrit `answered_turn` avant de quitter le flottant,
   *  donc la liste rechargée ici voit toujours l'état final. */
  const fleetMembership = useMemo(
    () => activeFleet.map((item) => item.id).sort().join(','),
    [activeFleet],
  )
  const displayedActiveConversationIds = useMemo(() => {
    const ids = new Set(activeConversationIds)
    if (workspaceView === 'conversations' && selectedConversation !== null && runningSubtasks > 0) ids.add(selectedConversation.id)
    return ids
  }, [activeConversationIds, workspaceView, selectedConversation, runningSubtasks])
  const alwaysVisibleConversationIds = useMemo(() => {
    const ids = new Set(displayedActiveConversationIds)
    if (selectedConversation !== null) ids.add(selectedConversation.id)
    for (const conversation of conversations) {
      if (conversationRowState(conversation, displayedActiveConversationIds) === 'unread') ids.add(conversation.id)
    }
    return ids
  }, [conversations, displayedActiveConversationIds, selectedConversation])
  const nudgeByConversation = useMemo(() => {
    const byConversation = new Map<string, ConversationNudge>()
    for (const nudge of nudges) {
      if (nudge.parked === null && !byConversation.has(nudge.conversation_id)) byConversation.set(nudge.conversation_id, nudge)
    }
    return byConversation
  }, [nudges])
  const askingConversationIds = useMemo(() => new Set(nudgeByConversation.keys()), [nudgeByConversation])
  const waitingSince = useMemo(() => {
    const since = new Map<string, number>()
    for (const conversation of conversations) {
      const nudge = nudgeByConversation.get(conversation.id)
      if (nudge) since.set(conversation.id, Date.parse(nudge.created_at))
      else if (conversationRowState(conversation, displayedActiveConversationIds) === 'unread') since.set(conversation.id, Date.parse(conversation.updated_at))
    }
    return since
  }, [conversations, nudgeByConversation, displayedActiveConversationIds])
  const liveSince = useMemo(() => {
    const since = new Map<string, number>()
    for (const id of displayedActiveConversationIds) {
      const startedAt = activeByConversation.get(id)?.startedAt
      since.set(id, startedAt ? Date.parse(startedAt) : Date.now())
    }
    return since
  }, [displayedActiveConversationIds, activeByConversation])
  useEffect(() => subscribeConversationUpdates((update) => {
    for (const [key, list] of conversationListCache) {
      const next = applyConversationUpdate(list, update)
      if (next !== list) conversationListCache.set(key, next)
    }
    setConversations((current) => applyConversationUpdate(current, update))
  }), [])
  useEffect(() => {
    let ignore = false
    if (selectedProject === null) return

    const listKey = `${selectedProject.id}:${conversationScope}`
    const cached = conversationListCache.get(listKey)
    if (cached) setConversations(cached)
    const load = () => listProjectConversations(selectedProject.id, conversationScope)
      .then((items) => {
        if (!ignore) {
          const scopedItems = items
          const currentSelectedConversation = selectedConversationRef.current
          const selectedLoadedConversation = workspaceViewRef.current === 'conversations' && currentSelectedConversation !== null
            ? scopedItems.find((item) => item.id === currentSelectedConversation.id)
            : undefined
          const shouldMarkSelectedRead = selectedLoadedConversation !== undefined
            && (selectedLoadedConversation.answered_turn ?? 0) > (selectedLoadedConversation.last_read_turn ?? 0)
          const nextItems = shouldMarkSelectedRead
            ? scopedItems.map((item) => item.id === selectedLoadedConversation.id
              ? { ...item, last_read_turn: selectedLoadedConversation.answered_turn ?? 0 }
              : item)
            : scopedItems
          const ordered = reuseUnchanged(conversationsRef.current, pinnedFirst(nextItems))
          conversationListCache.set(listKey, ordered)
          setConversations(ordered)
          setListPending(false)
          if (shouldMarkSelectedRead) {
            void markConversationRead(
              selectedLoadedConversation.id,
              selectedLoadedConversation.answered_turn ?? 0,
            ).catch(() => {})
          }
          if (
            restoreProjectIdRef.current === selectedProject.id
            && conversationScope === 'active'
            && currentSelectedConversation === null
            && !isCreatingConversationRef.current
          ) {
            restoreProjectIdRef.current = null
            const storedId = readLastConversationId(selectedProject.id)
            const stored = storedId === null
              ? undefined
              : ordered.find((item) => item.id === storedId)
            if (stored !== undefined) handleConversationSelect(stored)
          }
        }
      })
      .catch((loadError: unknown) => {
        if (ignore) return
        setError(errorMessage(loadError))
        setListPending(false)
      })
    void load()
    const timer = setInterval(() => { void load() }, 60_000)
    return () => {
      ignore = true
      clearInterval(timer)
    }
  }, [selectedProject, conversationListVersion, localListVersion, conversationScope, fleetMembership])

  useEffect(() => {
    restoreProjectIdRef.current = selectedProject?.id ?? null
    setFilterText('')
    setFilterOpen(false)
    setScopeMenuOpen(false)
    try {
      const stored = localStorage.getItem(`pupitre:sidebar-collapsed:${selectedProject?.id ?? ''}`)
      setCollapsedGroups(new Set(stored === null ? [] : JSON.parse(stored) as string[]))
    } catch {
      setCollapsedGroups(new Set())
    }
  }, [selectedProject?.id])

  // Ouvert par l'appui long au tactile, le menu d'une ligne se ferme en
  // touchant ailleurs, comme les autres menus.
  useEffect(() => {
    if (openConversationMenu === null) return
    function closeOnOutsidePointer(event: PointerEvent) {
      if (event.target instanceof Element && event.target.closest('.conversation-row-actions')) return
      setOpenConversationMenu(null)
    }
    document.addEventListener('pointerdown', closeOnOutsidePointer)
    return () => document.removeEventListener('pointerdown', closeOnOutsidePointer)
  }, [openConversationMenu])

  // Revenir sur un projet, c'est reprendre son fil : la dernière conversation
  // ouverte y est retenue par projet.
  useEffect(() => {
    if (selectedProject === null || selectedConversation === null) return
    try {
      localStorage.setItem(`${LAST_CONVERSATION_KEY}${selectedProject.id}`, selectedConversation.id)
    } catch {
      // Le choix reste en mémoire si le stockage local est bloqué.
    }
  }, [selectedProject?.id, selectedConversation?.id])

  function revealGroupItems(groupKey: string, count: number) {
    setRevealedByGroup((current) => new Map(current).set(groupKey, (current.get(groupKey) ?? 0) + count))
  }

  function resetGroupItems(groupKey: string) {
    setRevealedByGroup((current) => {
      const next = new Map(current)
      next.delete(groupKey)
      return next
    })
  }

  function toggleGroupCollapsed(groupKey: string) {
    setCollapsedGroups((current) => {
      const next = new Set(current)
      if (next.has(groupKey)) next.delete(groupKey)
      else next.add(groupKey)
      try {
        localStorage.setItem(`pupitre:sidebar-collapsed:${selectedProject?.id ?? ''}`, JSON.stringify([...next]))
      } catch {
        // La préférence reste en mémoire si le stockage local est bloqué.
      }
      return next
    })
  }

  function handleProjectSettings(project: Project) {
    setProjectSettingsProject(project)
  }

  function handleProjectSettingsUpdated(updated: Project) {
    if (selectedProject?.id === updated.id) onProjectSelect(updated)
  }

  function handleConversationSelect(conversation: Conversation) {
    track('conversation.open', {}, conversation.project_id)
    const lastReadTurn = Math.max(conversation.last_read_turn ?? 0, conversation.answered_turn ?? 0)
    const updated = { ...conversation, last_read_turn: lastReadTurn }
    setConversations((current) => current.map((item) => item.id === conversation.id ? updated : item))
    onConversationSelect(updated)
  }

  async function handleConversationPin(conversation: Conversation) {
    track('conversation.pin', { pinned: !conversation.pinned }, conversation.project_id)
    setError(null)
    try {
      await setConversationPinned(conversation.id, !conversation.pinned)
      const updated = { ...conversation, pinned: !conversation.pinned }
      setConversations((current) =>
        pinnedFirst(
          current.map((item) => (item.id === conversation.id ? updated : item)),
        ),
      )
      if (selectedConversation?.id === conversation.id) {
        onConversationSelect(updated)
      }
    } catch (pinError: unknown) {
      setError(errorMessage(pinError))
    }
  }

  async function handleConversationYolo(conversation: Conversation) {
    const enabling = conversation.permission_mode !== 'bypassPermissions'
    if (enabling && !window.confirm(
      `Activer YOLO pour « ${conversation.title} » ?\n\nL’agent ignorera les demandes de permission pour les tours suivants.`,
    )) return
    setError(null)
    try {
      const updated = await setConversationPermissionMode(
        conversation.id,
        enabling ? 'bypassPermissions' : null,
      )
      setConversations((current) => current.map((item) => item.id === updated.id ? updated : item))
      if (selectedConversation?.id === updated.id) onConversationSelect(updated)
    } catch (permissionError: unknown) {
      setError(errorMessage(permissionError))
    }
  }

  function closeConversationMenu() {
    setOpenConversationMenu(null)
    setRenameConversationId(null)
    setRenameDraft('')
  }

  function startRename(conversation: Conversation) {
    setOpenConversationMenu(null)
    setRenameConversationId(conversation.id)
    setRenameDraft(conversation.title)
  }

  async function handleRenameSubmit(conversation: Conversation) {
    const title = renameDraft.trim()
    if (!title) return
    setError(null)
    try {
      const updated = await renameConversation(conversation.id, title)
      setConversations((current) => current.map((item) => item.id === updated.id ? updated : item))
      if (selectedConversation?.id === updated.id) onConversationSelect(updated)
      closeConversationMenu()
    } catch (renameError: unknown) {
      setError(errorMessage(renameError))
    }
  }

  async function handleArchiveToggle(conversation: Conversation, from: 'row' | 'menu') {
    track('conversation.archive', { archived: !conversation.archived, from }, conversation.project_id)
    setError(null)
    try {
      const updated = await setConversationArchived(conversation.id, !conversation.archived)
      setConversations((current) => conversationScope === 'active' && updated.archived
        ? current.filter((item) => item.id !== updated.id)
        : conversationScope === 'archived' && !updated.archived
          ? current.filter((item) => item.id !== updated.id)
          : current.map((item) => item.id === updated.id ? updated : item))
      const wasOpen = selectedConversation?.id === updated.id
      if (updated.archived && wasOpen) onConversationClosed?.()
      closeConversationMenu()
      pushArchiveToast(updated, () => void undoArchiveToggle(updated, wasOpen))
    } catch (archiveError: unknown) {
      setError(errorMessage(archiveError))
    }
  }

  async function undoArchiveToggle(conversation: Conversation, wasOpen: boolean) {
    track('conversation.archive', { archived: !conversation.archived, from: 'undo' }, conversation.project_id)
    try {
      const restored = await setConversationArchived(conversation.id, !conversation.archived)
      setLocalListVersion((version) => version + 1)
      if (wasOpen && !restored.archived) onConversationSelect(restored)
    } catch (undoError: unknown) {
      setError(errorMessage(undoError))
    }
  }

  async function handleTrashPurge() {
    // Suppression définitive : la conversation, ses événements et ses
    // sous-tâches disparaissent. La confirmation le dit franchement.
    if (!window.confirm(
      `Supprimer définitivement ${conversations.length} conversation(s) ?\n\nLeurs messages et sous-tâches partent avec. C'est irréversible.`,
    )) return
    setError(null)
    try {
      await purgeTrashedConversations()
      setConversations([])
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'La corbeille n’a pas pu être vidée.')
    }
  }

  async function handleTrashToggle(conversation: Conversation) {
    setError(null)
    try {
      const updated = await setConversationDeleted(conversation.id, conversationScope !== 'trash')
      if (conversationScope === 'trash' || updated.deleted_at !== null) {
        setConversations((current) => current.filter((item) => item.id !== updated.id))
      } else {
        setConversations((current) => current.map((item) => item.id === updated.id ? updated : item))
      }
      if (updated.deleted_at !== null && selectedConversation?.id === updated.id) onConversationClosed?.()
      closeConversationMenu()
    } catch (trashError: unknown) {
      setError(errorMessage(trashError))
    }
  }

  const filterExpanded = filterOpen || filterText.trim() !== '' || conversationScope !== 'active' || scopeMenuOpen

  function closeFilter() {
    setFilterText('')
    setFilterOpen(false)
    filterInputRef.current?.blur()
  }

  function collapseFilterOnLeave(event: FocusEvent<HTMLDivElement>) {
    if (event.currentTarget.contains(event.relatedTarget as Node | null) || filterText.trim() !== '') return
    setFilterText('')
    setFilterOpen(false)
  }

  function handleFilterKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter' && filterText.trim() !== '' && onAskJarvis) {
      event.preventDefault()
      track('list.ask-jarvis', {}, selectedProject?.id ?? null)
      onAskJarvis(filterText.trim())
      closeFilter()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      closeFilter()
    }
  }

  function filterFromList(event: KeyboardEvent<HTMLDivElement>) {
    if (event.ctrlKey || event.metaKey || event.altKey || !/^[\p{L}\p{N}]$/u.test(event.key)) return
    if ((event.target as HTMLElement).closest('input, textarea, [contenteditable="true"]')) return
    setFilterOpen(true)
    filterInputRef.current?.focus()
  }

  const filterTerms = useMemo(
    () => normalizeFilterText(filterText).trim().split(/\s+/).filter(Boolean),
    [filterText],
  )
  const projectHasContexts = useMemo(() => conversations.some(hasContextGroup), [conversations])
  const listLayout: 'tickets' | 'days' = projectHasContexts && conversationSortMode === 'context' ? 'tickets' : 'days'
  const conversationGroups = useMemo(() => {
    const filtered = conversations.filter((item) => matchesConversationFilter(item, filterTerms))
    return conversationSections(filtered, waitingSince, liveSince, askingConversationIds, listLayout)
  }, [conversations, filterTerms, listLayout, waitingSince, liveSince, askingConversationIds])

  const archiveLookupKey = selectedProject !== null && conversationScope === 'active' && filterTerms.length > 0 && conversationGroups.length === 0
    ? `${selectedProject.id}:${conversationListVersion}:${localListVersion}`
    : null
  const [archivedForFilter, setArchivedForFilter] = useState<{ key: string; items: Conversation[] } | null>(null)
  useEffect(() => {
    if (archiveLookupKey === null || projectId === null) return
    let ignore = false
    listProjectConversations(projectId, 'archived')
      .then((items) => { if (!ignore) setArchivedForFilter({ key: archiveLookupKey, items }) })
      .catch(() => { if (!ignore) setArchivedForFilter({ key: archiveLookupKey, items: [] }) })
    return () => { ignore = true }
  }, [archiveLookupKey, projectId])
  const archivedMatches = useMemo(
    () => archiveLookupKey !== null && archivedForFilter?.key === archiveLookupKey
      ? archivedForFilter.items.filter((item) => matchesConversationFilter(item, filterTerms))
      : null,
    [archiveLookupKey, archivedForFilter, filterTerms],
  )

  function selectConversationSortMode(mode: ConversationSortMode) {
    if (projectId === null) return
    try {
      localStorage.setItem(`${CONVERSATION_SORT_KEY}:${projectId}`, mode)
    } catch {}
    setSortModeVersion((version) => version + 1)
  }

  // Ouvrir une conversation depuis ailleurs (rapport, motif, ticket) doit la
  // montrer dans la liste : on déplie son groupe puis on l'amène dans la vue,
  // une seule fois par sélection pour ne pas voler le défilement ensuite.
  const conversationListRef = useRef<HTMLElement>(null)
  // Changement de projet : la liste arrive en cascade (lignes qui glissent en
  // place l'une après l'autre), le temps que la nouvelle liste se charge.
  const shownProjectId = selectedProject?.id ?? null
  const [listProjectId, setListProjectId] = useState(shownProjectId)
  const [enteringProjectId, setEnteringProjectId] = useState<string | null>(null)
  const [rowLimit, setRowLimit] = useState<number | null>(null)
  const [listPending, setListPending] = useState(true)
  if (listProjectId !== shownProjectId) {
    setListProjectId(shownProjectId)
    setEnteringProjectId(shownProjectId)
    setRowLimit(FIRST_PAINT_ROW_LIMIT)
    const cachedList = shownProjectId === null ? undefined : conversationListCache.get(`${shownProjectId}:${conversationScope}`)
    setConversations(cachedList ?? [])
    setListPending(cachedList === undefined)
  }
  useEffect(() => {
    if (enteringProjectId === null) return
    const timer = window.setTimeout(() => setEnteringProjectId(null), PROJECT_ENTER_MS)
    return () => window.clearTimeout(timer)
  }, [enteringProjectId])
  const revealedConversationIdRef = useRef<string | null>(null)
  useEffect(() => {
    const id = selectedConversation?.id ?? null
    if (id === null || (workspaceView !== 'conversations' && workspaceView !== 'git')) return
    if (revealedConversationIdRef.current === id) return
    const group = conversationGroups.find((item) => item.items.some((conversation) => conversation.id === id))
    if (!group) return
    if (collapsedGroups.has(group.key)) {
      toggleGroupCollapsed(group.key)
      return
    }
    const row = conversationListRef.current?.querySelector<HTMLElement>(`[data-conversation-id="${CSS.escape(id)}"]`)
    if (!row) return
    revealedConversationIdRef.current = id
    row.scrollIntoView?.({ block: 'nearest' })
  }, [selectedConversation?.id, conversationGroups, collapsedGroups, workspaceView, rowLimit])
  // Un projet de cent conversations bloque l'affichage le temps de monter
  // toutes ses lignes : la première image n'en porte que le haut de la liste,
  // la suite se monte en transition, que React découpe pour laisser passer
  // les images et les clics (150 lignes d'un bloc figent l'écran 250 ms
  // sous WebKitGTK).
  useEffect(() => {
    if (rowLimit === null) return
    let timer: number | undefined
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => startTransition(() => setRowLimit(null)), 0)
    })
    return () => {
      cancelAnimationFrame(frame)
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [rowLimit])

  const isConversationOpen = workspaceView === 'conversations' || workspaceView === 'git'
  const selectedId = isConversationOpen ? selectedConversation?.id ?? null : null

  let enterCount = 0
  let rowBudget = rowLimit ?? Infinity
  function nextEnterRank(): number {
    return Math.min(enterCount++, ENTER_STAGGER_LIMIT)
  }
  function enterStyle(): CSSProperties {
    return { '--enter-rank': nextEnterRank() } as CSSProperties
  }

  const rowHandlers: RowActions = {
    select: handleConversationSelect,
    pin: (conversation) => void handleConversationPin(conversation),
    archive: (conversation, from) => void handleArchiveToggle(conversation, from),
    toggleMenu: (conversationId) => setOpenConversationMenu((current) => current === conversationId ? null : conversationId),
    openMenu: setOpenConversationMenu,
    startRename,
    yolo: (conversation) => void handleConversationYolo(conversation),
    trash: (conversation) => void handleTrashToggle(conversation),
    submitRename: (conversation) => void handleRenameSubmit(conversation),
    setRenameDraft,
    closeMenu: closeConversationMenu,
  }
  const rowHandlersRef = useRef<RowActions | null>(null)
  useLayoutEffect(() => {
    rowHandlersRef.current = rowHandlers
  })
  const rowActions = useMemo(() => forwardRowActions(rowHandlersRef), [])

  function rowElement(conversation: Conversation, kind: ConversationRowProps['kind'], enterRank: number | null) {
    const state = kind === 'live' ? 'live' : conversationRowState(conversation, displayedActiveConversationIds)
    const nudge = kind === 'asking' ? nudgeByConversation.get(conversation.id) : undefined
    return (
      <ConversationRow
        key={conversation.id}
        conversation={conversation}
        kind={kind}
        isSelected={selectedId === conversation.id}
        state={state}
        isLanded={kind !== 'live' && kind !== 'asking' && state === 'unread' && now - (landedAt.get(conversation.id) ?? -Infinity) < 3_000}
        time={kind === 'live' ? '' : shortConversationTime(conversation.updated_at)}
        liveSince={kind === 'live' ? liveSince.get(conversation.id) ?? null : null}
        activity={kind === 'live' ? activityLabel(activeByConversation.get(conversation.id)) : ''}
        nudge={nudge ? { title: nudge.title, body: nudge.body } : null}
        relation={kind === 'flat' || kind === 'ticket' ? conversationRelation(conversation, conversations) : null}
        branch={kind === 'flat' || kind === 'ticket'
          ? workBranchLabel(conversation, branchOfWorktree(conversation.worktree_path), selectedProject?.detected_trunk)
          : null}
        ports={kind === 'asking' ? [] : applicationsForConversation(applications, conversation).slice(0, 2)}
        projectName={selectedProject?.name ?? ''}
        menuOpen={openConversationMenu === conversation.id}
        renameDraft={renameConversationId === conversation.id ? renameDraft : null}
        inTrash={conversationScope === 'trash'}
        enterRank={enterRank}
        actions={rowActions}
      />
    )
  }

  function renderMoreRow(group: ConversationGroup, hiddenCount: number, nextCount: number, isExpanded: boolean) {
    if (hiddenCount === 0 && !isExpanded) return null
    const plural = nextCount > 1 ? 's' : ''
    const moreLabel = group.kind === 'unread' ? `${nextCount} autre${plural} non lue${plural}`
      : hiddenCount > nextCount ? `${nextCount} autres sur ${hiddenCount}`
      : `${nextCount} autre${plural}`
    return (
      <div className="conv-group-more-row" data-flip-key={`more:${group.key}`}>
        {hiddenCount > 0 ? (
          <button
            type="button"
            className="conv-group-more"
            onClick={() => revealGroupItems(group.key, nextCount)}
          >
            + {moreLabel}
          </button>
        ) : null}
        {isExpanded ? (
          <button
            type="button"
            className="conv-group-more"
            aria-expanded
            onClick={() => resetGroupItems(group.key)}
          >
            Réduire
          </button>
        ) : null}
      </div>
    )
  }

  function renderSection(group: ConversationGroup) {
    const isCollapsed = group.kind !== 'day' && collapsedGroups.has(group.key)
    const isFiltering = filterText.trim() !== ''
    const revealed = revealedByGroup.get(group.key) ?? 0
    const isExpanded = revealed > 0
    const compactItems = !isFiltering && group.kind === 'unread'
      ? compactWaitingItems(group.items, askingConversationIds, selectedConversation?.id ?? null)
      : group.items
    const shownItems = isExpanded ? group.items : compactItems
    const hiddenCount = group.items.length - shownItems.length
    rowBudget -= isCollapsed ? 1 : shownItems.length
    const counted = group.kind === 'asking' || group.kind === 'unread'
    const isDay = group.kind === 'day'
    const dayDate = isDay ? dayCardDate(group) : null
    return (
      <div
        className={`conv-section is-${group.kind}${isDay ? ' conv-day-card' : ''}${group.key === 'day:today' ? ' is-today' : ''}`}
        key={group.key}
        data-group-key={group.key}
        style={isDay ? enterStyle() : undefined}
      >
        <div className="conv-section-label" data-flip-key={`head:${group.key}`} style={enterStyle()}>
          {isDay ? (
            <>
              <span className="conv-group-key conv-day-chip">{group.label}</span>
              {dayDate ? <span className="conv-day-date">{dayDate}</span> : null}
              <span className="conv-day-count" aria-label={`${group.items.length} conversation${group.items.length > 1 ? 's' : ''}`}>{group.items.length}</span>
            </>
          ) : (
            <button
              type="button"
              className="conv-group-toggle"
              aria-expanded={!isCollapsed}
              aria-label={`${isCollapsed ? 'Déplier' : 'Replier'} ${group.label}`}
              onClick={() => toggleGroupCollapsed(group.key)}
            >
              {group.kind === 'live' ? <span className="live-dot" aria-hidden="true" /> : null}
              <span className="conv-group-key">{group.label}</span>
              {counted ? <span className="conv-group-count is-waiting">{group.items.length}</span> : null}
              {isCollapsed ? <Icon name="chevron-right" size={12} /> : null}
            </button>
          )}
        </div>
        {isCollapsed ? null : shownItems.map((conversation) => rowElement(
          conversation,
          group.kind === 'live' ? 'live' : group.kind === 'asking' ? 'asking' : 'flat',
          nextEnterRank(),
        ))}
        {isCollapsed ? null : renderMoreRow(group, hiddenCount, hiddenCount, isExpanded)}
      </div>
    )
  }

  function renderScopeMenuItem(label: string, checked: boolean, onSelect: () => void) {
    return (
      <button
        type="button"
        key={label}
        role="menuitemradio"
        aria-checked={checked}
        className={checked ? 'is-selected' : ''}
        onClick={onSelect}
      >
        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          {checked ? (
            <path d="M2.5 8.5 6 12l7.5-8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          ) : null}
        </svg>
        {label}
      </button>
    )
  }

  function renderTicketCard(group: ConversationGroup) {
    const isCollapsed = collapsedGroups.has(group.key)
    const isContextual = group.kind === 'context'
    const groupLinks = group.ticketKey ? ticketLinks?.get(group.ticketKey) : undefined
    const rawTicketTitle = groupLinks?.title ?? group.items.find((conversation) => conversation.ticket_title)?.ticket_title ?? null
    const ticketTitle = group.ticketKey && rawTicketTitle ? ticketTitleWithoutKey(rawTicketTitle, group.ticketKey) : null
    const revealed = revealedByGroup.get(group.key) ?? 0
    const isExpanded = revealed > 0
    const compactItems = filterText.trim() !== '' ? group.items
      : isContextual ? compactGroupItems(group.items, alwaysVisibleConversationIds)
      : compactPlainItems(group.items, alwaysVisibleConversationIds)
    const shownItems = revealedGroupItems(group.items, compactItems, revealed)
    const hiddenCount = group.items.length - shownItems.length
    rowBudget -= isCollapsed ? 1 : shownItems.length
    const nextCount = Math.min(GROUP_REVEAL_STEP, hiddenCount)
    const isActive = selectedId !== null && group.items.some((conversation) => conversation.id === selectedId)
    return (
      <div
        className={`conv-group conv-ticket-card is-${group.kind}${isActive ? ' is-active' : ''}${isCollapsed ? ' is-collapsed' : ''}`}
        key={group.key}
        data-group-key={group.key}
        style={enterStyle()}
      >
        <div className="conv-group-header" data-flip-key={`head:${group.key}`}>
          <button
            type="button"
            className="conv-group-toggle"
            aria-expanded={!isCollapsed}
            aria-label={`${isCollapsed ? 'Déplier' : 'Replier'} ${group.label}`}
            onClick={() => toggleGroupCollapsed(group.key)}
          >
            <span className="conv-group-key">{group.label}</span>
            {isCollapsed ? <Icon name="chevron-right" size={11} /> : null}
          </button>
          {ticketTitle ? <span className="conv-group-ticket-title" title={ticketTitle}>{ticketTitle}</span> : null}
          {groupLinks ? <TicketLinkIcons links={groupLinks} ticketKey={group.ticketKey!} /> : null}
          {ticketStateBadge(groupLinks)}
          {isContextual && onConversationCreateFromContext ? (
            <button
              type="button"
              className="conv-group-create"
              aria-label={`Nouvelle conversation dans ${group.label}`}
              title={`Nouvelle conversation dans ${group.label}`}
              onClick={() => {
                const context = group.items[0]!
                onConversationCreateFromContext({
                  ticketId: context.ticket_id,
                  ticketKey: context.ticket_key,
                  branch: groupLinks?.branch ?? context.ticket_branch ?? null,
                  originType: context.origin_type === 'problem' ? context.origin_type : null,
                  originKey: context.origin_key,
                })
              }}
            ><Icon name="plus" size={13} /></button>
          ) : null}
          <span className="conv-group-count">{group.items.length}</span>
        </div>
        {isCollapsed ? null : shownItems.map((conversation) => rowElement(conversation, 'ticket', null))}
        {isCollapsed ? null : renderMoreRow(group, hiddenCount, nextCount, isExpanded)}
      </div>
    )
  }


  return (
    <aside className={`sidebar${enteringProjectId !== null ? ' is-entering' : ''}`}>
      <div className={`conv-sidebar-header${filterExpanded ? ' is-filtering' : ''}`}>
        <div className="conv-sidebar-project">
          <h2
            className="conv-sidebar-name"
            title={selectedProject ? shortenHomePath(selectedProject.path) : undefined}
            style={{ '--name-chars': (selectedProject?.name ?? 'Aucun projet').length } as CSSProperties}
          >
            <span key={selectedProject?.id ?? 'none'}>{selectedProject ? selectedProject.name : 'Aucun projet'}</span>
          </h2>
          {selectedProject ? null : <div className="conv-sidebar-path">Choisis un projet dans le rail</div>}
        </div>

        {selectedProject && <ProjectLaunch key={selectedProject.id} project={selectedProject} conversationId={selectedConversation?.id} />}
        {selectedProject ? (
          <button
            type="button"
            className="conv-sidebar-icon"
            onClick={() => handleProjectSettings(selectedProject)}
            aria-label={`Paramètres de ${selectedProject.name}`}
            title="Paramètres du projet"
          >
            <Icon name="sliders" size={18} />
          </button>
        ) : null}
        {selectedProject ? (
          <div className="conv-sidebar-filter">
            <div className={`conversation-filter-input${filterExpanded ? ' is-open' : ''}`} onBlur={collapseFilterOnLeave}>
              <button
                type="button"
                className="conversation-filter-open"
                tabIndex={filterExpanded ? -1 : 0}
                aria-label="Filtrer les conversations"
                aria-expanded={filterExpanded}
                title="Filtrer les conversations · tape une lettre dans la liste"
                onClick={() => filterInputRef.current?.focus()}
              >
                <Icon name="search" size={17} />
              </button>
              <input
                ref={filterInputRef}
                type="text"
                value={filterText}
                tabIndex={filterExpanded ? 0 : -1}
                onFocus={() => setFilterOpen(true)}
                onChange={(event) => {
                  if (filterText === '' && event.target.value !== '') track('list.filter', {}, selectedProject.id)
                  setFilterText(event.target.value)
                }}
                onKeyDown={handleFilterKeyDown}
                placeholder={SCOPE_PLACEHOLDERS[conversationScope]}
                aria-label={onAskJarvis ? 'Filtrer les conversations, Entrée pour demander à Jarvis' : 'Filtrer les conversations'}
              />
              {onAskJarvis && filterText.trim() !== '' ? (
                <span className="conversation-filter-hint" title="Entrée pose la question à Jarvis">↵ Jarvis</span>
              ) : null}
              <button
                type="button"
                className={`conversation-scope-toggle${conversationScope !== 'active' ? ' is-active' : ''}`}
                aria-label="Affichage : périmètre et rangement"
                aria-haspopup="menu"
                aria-expanded={scopeMenuOpen}
                title="Affichage"
                onClick={() => setScopeMenuOpen((open) => !open)}
              >
                <Icon name="filter" size={14} />
              </button>
            </div>
          </div>
        ) : null}
        {selectedProject ? (
          <button
            type="button"
            className="conversation-new-button"
            onClick={onConversationCreate}
            title="Nouvelle conversation dans ce projet"
            aria-label="Nouvelle conversation"
          >
            <Icon name="plus" size={18} />
          </button>
        ) : null}
      </div>
      {scopeMenuOpen ? (
        <div className="conversation-scope-anchor">
          <div className="conversation-scope-menu" role="menu" aria-label="Affichage des conversations">
            <span className="conversation-scope-menu-label">Afficher</span>
            {CONVERSATION_SCOPES.map(([scope, label]) => renderScopeMenuItem(label, conversationScope === scope, () => {
              closeConversationMenu()
              setConversationScope(scope)
              setScopeMenuOpen(false)
            }))}
            {projectHasContexts ? (
              <>
                <span className="conversation-scope-menu-label">Ranger</span>
                {CONVERSATION_SORT_MODES.map(([mode, label]) => renderScopeMenuItem(label, conversationSortMode === mode, () => {
                  selectConversationSortMode(mode)
                  setScopeMenuOpen(false)
                }))}
              </>
            ) : null}
          </div>
        </div>
      ) : null}
      {selectedProject ? (
        <ProjectSectionSwitch
          projectId={selectedProject.id}
          activeSection={activeSection}
          onSelect={(section) => onSectionSelect?.(section)}
        />
      ) : null}
      {selectedProject && (
        <ProjectLiveLaunches
          key={selectedProject.id}
          project={selectedProject}
          conversations={conversations}
          onConversationSelect={handleConversationSelect}
        />
      )}

      <section className="sidebar-section conversations" aria-label="Conversations du projet" ref={conversationListRef}>
        <div id="sidebar-conversations-panel" className="conversation-panel">
          {conversationScope === 'trash' && conversations.length > 0 ? (
            <button type="button" className="trash-purge-button" onClick={() => void handleTrashPurge()}>
              Vider la corbeille ({conversations.length})
            </button>
          ) : null}

          <div className={`navigation-list is-${listLayout}`} ref={navigationListRef} onKeyDown={filterFromList}>
            {selectedProject === null ? (
              <p className="list-empty">Sélectionnez un projet</p>
            ) : archiveLookupKey !== null ? (
              <ArchivedFilterResults
                items={archivedMatches}
                selectedConversationId={selectedConversation?.id ?? null}
                onSelect={handleConversationSelect}
              />
            ) : conversations.length === 0 ? (
              listPending ? <ConversationListSkeleton /> : <p className="list-empty">Aucune conversation</p>
            ) : conversationGroups.length === 0 ? (
              <p className="list-empty">Aucune conversation ne correspond</p>
            ) : (
              <>
                {conversationGroups.map((group) => (
                  rowBudget <= 0 ? null
                    : group.kind === 'plain' || group.kind === 'context' ? renderTicketCard(group)
                    : renderSection(group)
                ))}
                {conversationScope === 'active' && selectedProject !== null ? (
                  <ConversationTriageBar
                    projectId={selectedProject.id}
                    version={conversationListVersion + localListVersion}
                    onChanged={() => setLocalListVersion((version) => version + 1)}
                  />
                ) : null}
              </>
            )}
          </div>
        </div>
      </section>

      {error && (
        <p className="sidebar-error" role="alert">
          {error}
        </p>
      )}

      {projectSettingsProject ? (
        <ProjectSettingsDialog
          key={projectSettingsProject.id}
          project={projectSettingsProject}
          onClose={() => setProjectSettingsProject(null)}
          onUpdated={handleProjectSettingsUpdated}
        />
      ) : null}

    </aside>
  )
})
