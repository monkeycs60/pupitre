import { useMemo, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { BranchIcon } from './BranchIcon'
import { TicketLinkIcons } from './TicketLinkIcons'
import { gitlabContextOf, ticketLinksOf } from './ticketLinks'
import { refreshProjectDashboard, updateTicketInstruction } from './api'
import type {
  DashboardIntegration,
  Project,
  ReviewRequest,
  TicketConversationSummary,
  TicketRef,
  TicketRow,
} from './types'
import { useDashboard } from './useDashboard'
import { ExternalLink } from './externalLink'
import { PROJECT_SECTIONS, hasTicketIntegration, projectSectionStorageKey, type ProjectSection } from './projectSections'

interface DashboardViewProps {
  embedded?: boolean
  project: Project
  onConversationSelect: (conversationId: string) => void
  onStartConversation: (seed: { ticketId: string; branch: string | null; ticketKey: string }) => void
  onOpenSettings?: () => void
  activeSection?: ProjectSection
  onSectionChange?: (section: ProjectSection) => void
  showSectionNavigation?: boolean
  sectionOnly?: boolean
}

type DashboardTab = ProjectSection

const DASHBOARD_TABS: ReadonlyArray<{ id: DashboardTab; label: string }> = [
  { id: 'tickets', label: 'Mes tickets' },
]

const PROJECT_PANEL_LABELS: Record<DashboardTab, string> = { tickets: 'Tickets' }

const PROJECT_SECTION_ICONS: Record<DashboardTab, ReactNode> = {
  tickets: <><rect x="2" y="4" width="12" height="8" rx="1.5" /><path d="M2 7h12" /></>,
}

const INTEGRATION_LABEL: Record<string, string> = {
  clickup: 'ClickUp',
  gitlab: 'GitLab',
  github: 'GitHub',
  notion: 'Notion',
}

function ClickUpIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#ff02f0" d="M2.4 8.3 12.1 0l9.5 8.3-3.1 3.5-6.5-5.7-6.6 5.7Z" />
      <path fill="#7b68ee" d="m2 18.4 3.7-2.8c2 2.6 4 3.8 6.4 3.8 2.3 0 4.3-1.2 6.2-3.7l3.7 2.7c-2.7 3.7-6.1 5.6-10 5.6-3.8 0-7.2-1.9-10-5.6Z" />
    </svg>
  )
}

type TicketSortKey = 'ticket' | 'status' | 'updated' | 'conversation'

const TICKET_SORTS: ReadonlyArray<{ key: TicketSortKey; label: string; hint: string }> = [
  { key: 'ticket', label: 'Numéro', hint: 'Trier par numéro de ticket' },
  { key: 'updated', label: 'Mise à jour', hint: 'Trier par date de mise à jour du ticket' },
  { key: 'conversation', label: 'Conversation', hint: 'Trier par date de la dernière conversation créée' },
]

function ticketUpdatedAt(ticket: TicketRow): number {
  return Date.parse(textValue(ticket.payload.updatedAt) ?? ticket.updated_at) || 0
}

/** Le sidecar antérieur à la colonne `created_at` ne sert que `updated_at`. */
function lastConversationAt(ticket: TicketRow): number {
  return ticket.conversations.reduce(
    (latest, conversation) => Math.max(latest, Date.parse(conversation.created_at ?? conversation.updated_at) || 0),
    0,
  )
}

/** Les statuts arrivent tels que ClickUp les écrit, en minuscules. */
function statusLabel(status: string): string {
  return status ? status.charAt(0).toUpperCase() + status.slice(1) : '—'
}

function refOf(ticket: TicketRow, kind: TicketRef['kind']): TicketRef | undefined {
  return ticket.refs.find((ref) => ref.kind === kind)
}

function textValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

interface StatusPresentation {
  label: string
  tone: 'is-ok' | 'is-danger' | 'is-warn' | 'is-info' | 'is-neutral'
  explanation: string
}

function pipelinePresentation(ref: TicketRef | undefined): StatusPresentation | null {
  const status = textValue(ref?.payload.status)
  if (!status) return null
  if (status === 'success') return { label: 'Réussi', tone: 'is-ok', explanation: 'Le pipeline s’est terminé avec succès.' }
  if (status === 'failed') return { label: 'Échec', tone: 'is-danger', explanation: 'Le pipeline a échoué.' }
  if (status === 'running') return { label: 'En cours', tone: 'is-info', explanation: 'Le pipeline est en cours d’exécution.' }
  if (status === 'manual') return { label: 'Action requise', tone: 'is-warn', explanation: 'Une action manuelle est nécessaire pour poursuivre le pipeline.' }
  if (status === 'pending' || status === 'created' || status === 'preparing') return { label: 'En attente', tone: 'is-warn', explanation: 'Le pipeline attend son exécution.' }
  if (status === 'canceled' || status === 'skipped') return { label: status === 'canceled' ? 'Annulé' : 'Ignoré', tone: 'is-neutral', explanation: `Pipeline ${status === 'canceled' ? 'annulé' : 'ignoré'}.` }
  return { label: status, tone: 'is-neutral', explanation: `État GitLab : ${status}.` }
}

function relative(value: string | null | undefined): string {
  if (!value) return '—'
  const timestamp = Date.parse(value)
  if (!Number.isFinite(timestamp)) return '—'
  const deltaMinutes = Math.max(0, Math.round((Date.now() - timestamp) / 60_000))
  if (deltaMinutes < 60) return `${deltaMinutes} min`
  const deltaHours = Math.round(deltaMinutes / 60)
  if (deltaHours < 48) return `${deltaHours} h`
  return `${Math.round(deltaHours / 24)} j`
}

function deploymentLabel(ref: TicketRef | undefined): string {
  if (!ref) return '—'
  const environment = textValue(ref.payload.environment)
  const user = textValue(ref.payload.user)
  if (environment && user) return `${environment} · ${user}`
  return environment ?? user ?? ref.ref
}

function mrPresentation(ref: TicketRef | undefined): StatusPresentation | null {
  if (!ref) return null
  const mergeStatus = textValue(ref.payload.mergeStatus)
  if (ref.payload.hasConflicts === true || mergeStatus === 'conflict') {
    return { label: 'Conflits', tone: 'is-danger', explanation: 'La branche contient des conflits à résoudre avant la fusion.' }
  }
  if (mergeStatus === 'mergeable') return { label: 'Fusionnable', tone: 'is-ok', explanation: 'GitLab autorise la fusion de cette MR.' }
  if (mergeStatus === 'unchecked' || mergeStatus === 'checking') {
    return { label: 'Vérification en attente', tone: 'is-neutral', explanation: 'GitLab n’a pas encore calculé si cette MR peut être fusionnée.' }
  }
  if (mergeStatus === 'ci_still_running') return { label: 'CI en cours', tone: 'is-info', explanation: 'La fusion attend la fin de la CI.' }
  if (mergeStatus === 'not_approved' || mergeStatus === 'approvals_syncing') return { label: 'Approbation requise', tone: 'is-warn', explanation: 'La MR attend une approbation.' }
  const state = textValue(ref.payload.state)
  return { label: mergeStatus ?? state ?? ref.ref, tone: 'is-neutral', explanation: `État GitLab : ${mergeStatus ?? state ?? ref.ref}.` }
}

function reviewLabel(review: ReviewRequest): string {
  return `${review.project}!${review.iid}`
}

function conversationSummary(conversation: TicketConversationSummary): string {
  const branch = conversation.worktree_path?.split(/[\\/]/).pop() ?? null
  return branch ? `${conversation.provider} · ${branch}` : conversation.provider
}

function bannerTone(integration: DashboardIntegration): string {
  if (integration.status === 'ok') return ''
  if (integration.status === 'hors ligne' || integration.status === 'à reconfigurer') return ' is-danger'
  return ' is-warn'
}

export function DashboardView({
  project,
  onConversationSelect,
  onStartConversation,
  onOpenSettings,
  embedded = false,
  activeSection,
  onSectionChange,
  showSectionNavigation = embedded,
  sectionOnly = false,
}: DashboardViewProps) {
  const { data, connected, error } = useDashboard(project.id)
  const [openConversations, setOpenConversations] = useState<Record<string, boolean>>({})
  const [instructionTicket, setInstructionTicket] = useState<TicketRow | null>(null)
  const [instructionDraft, setInstructionDraft] = useState('')
  const [instructionSaving, setInstructionSaving] = useState(false)
  const [instructionError, setInstructionError] = useState<string | null>(null)
  const [sort, setSort] = useState<{ key: TicketSortKey; direction: 'asc' | 'desc' }>({ key: 'ticket', direction: 'asc' })
  const hasGitlab = data?.integrations.some((integration) => integration.type === 'gitlab') ?? false
  const visibleTabs = DASHBOARD_TABS.filter((tab) => tab.id !== 'tickets' || hasTicketIntegration(data?.integrations))
  const activeTab: DashboardTab = activeSection ?? 'tickets'
  const degradedIntegrations = data?.integrations.filter((integration) => integration.status !== 'ok') ?? []
  const tableClassName = useMemo(
    () => `dashboard-table${hasGitlab ? ' dashboard-table--with-gitlab' : ''}`,
    [hasGitlab],
  )
  const sortedTickets = useMemo(() => {
    const byKey = (left: TicketRow, right: TicketRow) => left.key.localeCompare(right.key, 'fr', { numeric: true })
    return [...(data?.tickets ?? [])].sort((left, right) => {
      let comparison: number
      if (sort.key === 'status') comparison = left.status.localeCompare(right.status, 'fr', { sensitivity: 'base' }) || byKey(left, right)
      else if (sort.key === 'updated') comparison = ticketUpdatedAt(left) - ticketUpdatedAt(right) || byKey(left, right)
      else if (sort.key === 'conversation') comparison = lastConversationAt(left) - lastConversationAt(right) || byKey(left, right)
      else comparison = byKey(left, right)
      return sort.direction === 'asc' ? comparison : -comparison
    })
  }, [data?.tickets, sort])

  async function handleRefresh() {
    try {
      await refreshProjectDashboard(project.id)
    } catch {}
  }

  function selectTab(tab: DashboardTab) {
    onSectionChange?.(tab)
    window.localStorage.setItem(projectSectionStorageKey(project.id), tab)
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, tab: DashboardTab) {
    const index = visibleTabs.findIndex((candidate) => candidate.id === tab)
    let nextIndex: number | null = null
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % visibleTabs.length
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + visibleTabs.length) % visibleTabs.length
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = visibleTabs.length - 1
    if (nextIndex === null) return
    event.preventDefault()
    const nextTab = visibleTabs[nextIndex]!
    event.currentTarget.parentElement
      ?.querySelector<HTMLButtonElement>(`#${embedded ? 'project-section' : 'dashboard-tab'}-${nextTab.id}`)
      ?.focus()
    selectTab(nextTab.id)
  }

  function handleSort(key: TicketSortKey) {
    setSort((current) => current.key === key
      ? { key, direction: current.direction === 'asc' ? 'desc' : 'asc' }
      : { key, direction: key === 'ticket' || key === 'status' ? 'asc' : 'desc' })
  }

  function openInstruction(ticket: TicketRow) {
    setInstructionTicket(ticket)
    setInstructionDraft(ticket.instruction)
    setInstructionError(null)
  }

  async function handleSaveInstruction() {
    if (!instructionTicket || instructionSaving) return
    setInstructionSaving(true)
    setInstructionError(null)
    try {
      await updateTicketInstruction(instructionTicket.id, instructionDraft)
      setInstructionTicket(null)
    } catch (saveError) {
      setInstructionError(saveError instanceof Error ? saveError.message : 'Impossible d’enregistrer l’instruction.')
    } finally {
      setInstructionSaving(false)
    }
  }

  const gitlab = gitlabContextOf({ integrations: data?.integrations ?? [], gitlabUsername: data?.gitlabUsername ?? null })
  const sectionCounts: Record<DashboardTab, number> = {
    tickets: data?.tickets.length ?? 0,
  }

  return (
    <section
      className={`dashboard-view${embedded ? ' is-sectioned' : ''}`}
      aria-label={embedded || sectionOnly ? 'Suivi du projet' : undefined}
      aria-labelledby={embedded || sectionOnly ? undefined : 'dashboard-title'}
    >
      {showSectionNavigation ? (
        <nav className="project-sections" aria-label="Sections du projet">
          <div className="project-sections-list" role="tablist" aria-orientation="horizontal" aria-label="Sections du projet">
            {(activeSection === undefined ? visibleTabs : PROJECT_SECTIONS).map((section) => {
              const count = sectionCounts[section.id]
              return (
                <button
                  key={section.id}
                  id={`project-section-${section.id}`}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === section.id}
                  aria-controls={`dashboard-panel-${section.id}`}
                  tabIndex={activeTab === section.id ? 0 : -1}
                  className={activeTab === section.id ? 'is-selected' : ''}
                  title={PROJECT_PANEL_LABELS[section.id]}
                  aria-label={`${PROJECT_PANEL_LABELS[section.id]}${count > 0 ? ` ${count}` : ''}`}
                  onClick={() => selectTab(section.id)}
                  onKeyDown={(event) => handleTabKeyDown(event, section.id)}
                >
                  <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <g stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
                      {PROJECT_SECTION_ICONS[section.id]}
                    </g>
                  </svg>
                  <span>{PROJECT_PANEL_LABELS[section.id]}</span>
                  {count > 0 ? <span className="project-section-count">{count}</span> : null}
                </button>
              )
            })}
          </div>
          <button
            type="button"
            className="project-sections-refresh"
            aria-label="Actualiser"
            onClick={() => void handleRefresh()}
          >
            <span>Actualiser</span>
          </button>
        </nav>
      ) : null}
      <div key={sectionOnly ? activeTab : undefined} className={`dashboard-scroll${sectionOnly ? ' project-section-body' : ''}`}>
        {embedded || sectionOnly ? null : <header className="dashboard-header">
          <div className="dashboard-heading">
            <h1 id="dashboard-title">Tableau de bord</h1>
            <p className="dashboard-baseline">{project.name}</p>
          </div>
          <div className="dashboard-header-actions">
            <span className={`dashboard-connection ${connected ? 'is-live' : ''}`}>
              <i aria-hidden="true" /> {connected ? 'temps réel' : 'reconnexion'}
            </span>
            <button type="button" className="secondary-button" onClick={() => void handleRefresh()}>
              Rafraîchir
            </button>
          </div>
        </header>}

        {error ? <p className="dashboard-banner is-danger">Tableau indisponible : {error}</p> : null}

        {degradedIntegrations.map((integration) => (
          <p key={integration.id} className={`dashboard-banner${bannerTone(integration)}`}>
            {INTEGRATION_LABEL[integration.type] ?? integration.type}
            {` : ${integration.status}`}
            {integration.last_error ? ` — ${integration.last_error}` : ''}
            {integration.status !== 'ok' && integration.last_ok_at ? ` · dernière relève réussie le ${new Date(integration.last_ok_at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ''}
            {integration.status === 'non configurée' && onOpenSettings ? (
              <>
                {' '}
                <button type="button" className="text-button" onClick={onOpenSettings}>Configurer</button>
              </>
            ) : null}
          </p>
        ))}

        {!embedded && !sectionOnly ? <div className="dashboard-tabs" role="tablist" aria-label="Sections du tableau de bord">
          {visibleTabs.map((tab) => (
            <button
              key={tab.id}
              id={`dashboard-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              aria-controls={`dashboard-panel-${tab.id}`}
              tabIndex={activeTab === tab.id ? 0 : -1}
              onKeyDown={(event) => handleTabKeyDown(event, tab.id)}
              onClick={() => selectTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div> : null}

        <section id="dashboard-panel-tickets" role="tabpanel" aria-label={sectionOnly ? 'Tickets' : undefined} aria-labelledby={sectionOnly ? undefined : embedded ? 'project-section-tickets' : 'dashboard-tab-tickets'} className="dashboard-section">
          <div className="dashboard-section-head">
            {embedded ? (
              <>
                <p className="project-ticket-caption">Tickets synchronisés avec ce projet</p>
                <div className="project-ticket-sort" role="group" aria-label="Trier les tickets">
                  {TICKET_SORTS.map((option) => (
                    <button
                      key={option.key}
                      type="button"
                      className={sort.key === option.key ? 'is-active' : ''}
                      aria-pressed={sort.key === option.key}
                      title={option.hint}
                      onClick={() => handleSort(option.key)}
                    >
                      {option.label}
                      {sort.key === option.key ? <i aria-hidden="true">{sort.direction === 'asc' ? '↑' : '↓'}</i> : null}
                    </button>
                  ))}
                </div>
              </>
            ) : <h2 className="dashboard-section-title">Mes tickets</h2>}
          </div>

          {data === null ? null : data.tickets.length === 0 ? (
            <div className="dashboard-empty">
              <strong>Aucun ticket pour ce projet</strong>
              <p>Les tickets de tes intégrations apparaîtront ici.</p>
            </div>
          ) : embedded ? <div className="project-ticket-list">{sortedTickets.map((ticket) => {
            const links = ticketLinksOf(ticket, gitlab)
            const mergeRequestStatus = mrPresentation(refOf(ticket, 'mr'))
            const statusColor = textValue(ticket.payload.statusColor) ?? 'var(--text-faint)'
            return <article className="project-ticket" key={ticket.id} style={{ '--ticket-status': statusColor } as CSSProperties}>
              <div className="project-ticket-head">
                <strong>{ticket.key}</strong>
                <TicketLinkIcons links={links} ticketKey={ticket.key} />
                <span className="project-ticket-status" title={ticket.status}>{statusLabel(ticket.status)}</span>
              </div>
              <p className="project-ticket-title">{ticket.title}</p>
              {links.branch || mergeRequestStatus || ticket.conversations.length > 0 ? (
                <div className="project-ticket-refs">
                  {links.branch ? <span className="project-ticket-branch"><BranchIcon /> {links.branch}</span> : null}
                  {mergeRequestStatus ? <span className={`dashboard-state ${mergeRequestStatus.tone}`} title={mergeRequestStatus.explanation}>{mergeRequestStatus.label}</span> : null}
                  {ticket.conversations.length > 0 ? (
                    <button
                      type="button"
                      className="project-ticket-toggle"
                      aria-expanded={Boolean(openConversations[ticket.id])}
                      aria-controls={`project-ticket-${ticket.id}-conversations`}
                      onClick={() => setOpenConversations((current) => ({ ...current, [ticket.id]: !current[ticket.id] }))}
                    >
                      {ticket.conversations.length} conversation{ticket.conversations.length > 1 ? 's' : ''}
                      <svg viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="m3 4.5 3 3 3-3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
                    </button>
                  ) : null}
                </div>
              ) : null}
              {ticket.instruction ? (
                <button
                  type="button"
                  className="project-ticket-instruction"
                  title="Instruction injectée dans chaque nouvelle conversation reliée à ce ticket."
                  onClick={() => openInstruction(ticket)}
                >
                  {ticket.instruction}
                </button>
              ) : null}
              <div className="project-ticket-actions">
                <button
                  type="button"
                  className="project-ticket-action is-primary"
                  onClick={() => onStartConversation({ ticketId: ticket.id, ticketKey: ticket.key, branch: links.branch })}
                >
                  Nouvelle conversation
                </button>
                <button
                  type="button"
                  className="project-ticket-action"
                  title="Instruction injectée dans chaque nouvelle conversation reliée à ce ticket."
                  onClick={() => openInstruction(ticket)}
                >
                  {ticket.instruction ? 'Modifier l’instruction' : 'Ajouter une instruction'}
                </button>
              </div>
              {openConversations[ticket.id] ? (
                <div className="project-ticket-conversations" id={`project-ticket-${ticket.id}-conversations`}>
                  {ticket.conversations.map((conversation) => <button key={conversation.id} type="button" className="project-ticket-conversation" onClick={() => onConversationSelect(conversation.id)}>{conversation.title} →</button>)}
                </div>
              ) : null}
            </article>
          })}</div> : (
            <div className={tableClassName} role="region" aria-label="Mes tickets">
              <div className="dashboard-row dashboard-head">
                <span aria-sort={sort.key === 'ticket' ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}>
                  <button type="button" className="dashboard-sort-button" onClick={() => handleSort('ticket')}>Ticket <i aria-hidden="true">{sort.key === 'ticket' ? (sort.direction === 'asc' ? '↑' : '↓') : '↕'}</i></button>
                </span>
                <span aria-sort={sort.key === 'status' ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}>
                  <button type="button" className="dashboard-sort-button" onClick={() => handleSort('status')}>Statut <i aria-hidden="true">{sort.key === 'status' ? (sort.direction === 'asc' ? '↑' : '↓') : '↕'}</i></button>
                </span>
                <span>Branche</span>
                <span>MR</span>
                <span>Pipeline</span>
                {hasGitlab ? <span>Déployé</span> : null}
                <span>Conversations</span>
                <span>Actions</span>
              </div>

              {sortedTickets.map((ticket) => {
                const branch = refOf(ticket, 'branch')
                const mergeRequest = refOf(ticket, 'mr')
                const pipeline = refOf(ticket, 'pipeline')
                const deployment = refOf(ticket, 'deployment')
                const pipelineStatus = pipelinePresentation(pipeline)
                const mergeRequestStatus = mrPresentation(mergeRequest)
                const pipelineUrl = textValue(pipeline?.payload.url)
                const mergeRequestUrl = textValue(mergeRequest?.payload.url)
                const externalUrl = ticket.external_url

                return (
                  <div className="dashboard-row" key={ticket.id}>
                      <span className="dashboard-ticket">
                        <span className="dashboard-ticket-heading">
                          <strong className="dashboard-key">{ticket.key}</strong>
                          {externalUrl ? (
                            <ExternalLink className="dashboard-ticket-link" href={externalUrl} ariaLabel={`Ouvrir ${ticket.key} dans ClickUp`} title="Ouvrir dans ClickUp"><ClickUpIcon /></ExternalLink>
                          ) : null}
                        </span>
                        <small>{ticket.title}</small>
                      </span>

                      <span className="dashboard-status">
                        <i
                          className="dashboard-status-dot"
                          aria-hidden="true"
                          style={{ background: textValue(ticket.payload.statusColor) ?? 'var(--text-faint)' }}
                        />
                        {statusLabel(ticket.status)}
                      </span>

                      <span className="dashboard-branch">
                        {branch ? (
                          <>
                            <BranchIcon />
                            <span>{branch.ref}</span>
                          </>
                        ) : '—'}
                      </span>

                      <span className="dashboard-link">
                        {mergeRequest && mergeRequestUrl ? (
                          <ExternalLink
                            href={mergeRequestUrl}
                            ariaLabel={`MR ${mergeRequest.ref}`}
                          >
                            <span>{mergeRequest.ref}</span>
                            {mergeRequestStatus ? <small className={`dashboard-state ${mergeRequestStatus.tone}`} title={mergeRequestStatus.explanation}>{mergeRequestStatus.label}</small> : null}
                          </ExternalLink>
                        ) : '—'}
                      </span>

                      <span className="dashboard-pipeline">
                        {pipeline && pipelineUrl && pipelineStatus ? (
                          <ExternalLink className={`dashboard-state ${pipelineStatus.tone}`} href={pipelineUrl} title={pipelineStatus.explanation}>{pipelineStatus.label}</ExternalLink>
                        ) : (
                          pipelineStatus ? <span className={`dashboard-state ${pipelineStatus.tone}`} title={pipelineStatus.explanation}>{pipelineStatus.label}</span> : '—'
                        )}
                      </span>

                      {hasGitlab ? <span>{deploymentLabel(deployment)}</span> : null}

                      <span>
                        {ticket.conversations.length === 0 ? (
                          <span className="dashboard-conversation-count">0</span>
                        ) : (
                          <div className="dashboard-conversations">
                            <button
                              type="button"
                              className="text-button"
                              aria-label={`Conversations (${ticket.conversations.length})`}
                              aria-expanded={Boolean(openConversations[ticket.id])}
                              aria-controls={`ticket-${ticket.id}-conversations`}
                              onClick={() => setOpenConversations((current) => ({
                                ...current,
                                [ticket.id]: !current[ticket.id],
                              }))}
                            >
                              {ticket.conversations.length}
                            </button>
                            {openConversations[ticket.id] ? (
                              <ul id={`ticket-${ticket.id}-conversations`} className="dashboard-conversation-list">
                                {ticket.conversations.map((conversation) => (
                                  <li key={conversation.id}>
                                    <button
                                      type="button"
                                      className="text-button"
                                      onClick={() => onConversationSelect(conversation.id)}
                                    >
                                      <span>{conversation.title}</span>
                                      <small>{conversationSummary(conversation)}</small>
                                    </button>
                                  </li>
                                ))}
                              </ul>
                            ) : null}
                          </div>
                        )}
                      </span>

                      <span className="dashboard-actions">
                        <button
                          type="button"
                          className="dashboard-action is-leading"
                          onClick={() => onStartConversation({
                            ticketId: ticket.id,
                            branch: branch?.ref ?? null,
                            ticketKey: ticket.key,
                          })}
                        >
                          Nouvelle conv.
                        </button>
                        <button
                          type="button"
                          className={`dashboard-action dashboard-instruction-button${ticket.instruction ? ' is-active' : ''}`}
                          onClick={() => openInstruction(ticket)}
                        >
                          {ticket.instruction ? 'Instruction' : '+ Instruction'}
                        </button>
                      </span>
                  </div>
                )
              })}
            </div>
          )}
        </section>

        {data && data.toReview.length > 0 ? (
          <section className="dashboard-section">
            <div className="dashboard-section-head">
              <h2 className="dashboard-section-title">À relire</h2>
            </div>
            <ul className="dashboard-review">
              {data.toReview.map((review) => (
                <li key={`${review.project}!${review.iid}`}>
                  <div className="dashboard-review-main">
                    <ExternalLink className="dashboard-card-link" href={review.url}>
                      <strong>{reviewLabel(review)}</strong>
                      <span>{review.title}</span>
                    </ExternalLink>
                    {review.draft ? <span className="dashboard-pill is-warn">draft</span> : null}
                  </div>
                  <small>{review.author} · {relative(review.updatedAt)}</small>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
      {instructionTicket ? (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setInstructionTicket(null)} onKeyDown={(event) => { if (event.key === 'Escape') setInstructionTicket(null) }}>
          <section className="modal review-dialog dashboard-instruction-dialog" role="dialog" aria-modal="true" aria-labelledby="ticket-instruction-title" onMouseDown={(event) => event.stopPropagation()}>
            <header className="modal-header">
              <div><h2 id="ticket-instruction-title">Instruction · {instructionTicket.key}</h2><p>Injectée dans chaque nouvelle conversation reliée à ce ticket.</p></div>
              <button type="button" className="modal-close" onClick={() => setInstructionTicket(null)} aria-label="Fermer">×</button>
            </header>
            <form className="review-dialog-form dashboard-instruction-form" onSubmit={(event) => { event.preventDefault(); void handleSaveInstruction() }}>
              <label htmlFor="ticket-instruction">Instruction</label>
              <textarea id="ticket-instruction" autoFocus rows={8} value={instructionDraft} onChange={(event) => setInstructionDraft(event.target.value)} placeholder="Ex. Vérifier la rétrocompatibilité de l’API avant toute modification…" />
              {instructionError ? <p className="modal-error" role="alert">{instructionError}</p> : null}
              <footer className="modal-actions"><button type="button" className="secondary-button" onClick={() => setInstructionTicket(null)}>Annuler</button><button type="submit" className="primary-button" disabled={instructionSaving}>{instructionSaving ? 'Enregistrement…' : 'Enregistrer'}</button></footer>
            </form>
          </section>
        </div>
      ) : null}
    </section>
  )
}
