import { useEffect, useRef, useState, type ReactNode } from 'react'
import { track } from './analytics'
import type { ThreadTools } from './Chat'
import { branchOfWorktree } from './conversationBranch'
import { ConversationInstruction } from './ConversationInstruction'
import { formatShortDuration } from './formatActiveDuration'
import { Icon } from './Icon'
import { modelLabel } from './modelOptions'
import { OpenInEditorButton } from './OpenInEditorButton'
import { applicationsForConversation, PortChip } from './PortChip'
import { ProviderMark } from './ProviderMark'
import { RemoteControlButton, RemoteControlChip } from './RemoteControl'
import { useNow } from './useNow'
import { useRemoteControl } from './useRemoteControl'
import { useRunningApplications } from './runningApplicationsStore'
import { ticketTitleWithoutKey } from './Sidebar'
import { SentryLinkIcon, TicketLinkIcons } from './TicketLinkIcons'
import type { TicketLinks } from './ticketLinks'
import type { Conversation, Project } from './types'

interface ConversationHeaderProps {
  project: Project
  conversation: Conversation | null
  /** Contexte d'une conversation pas encore créée (« Pour le ticket … »). */
  pendingContext?: ReactNode
  ticketLinks: Map<string, TicketLinks>
  sentryLinks: Map<string, string>
  threadTools: ThreadTools | null
  onOpenAppearance: () => void
  /** Nombre de tours terminés : relit l'état du suivi sur le téléphone. */
  answeredCount?: number
  onArchive?: () => void
  onUnarchive?: () => void
}

export function ConversationHeader({
  project,
  conversation,
  pendingContext,
  ticketLinks,
  sentryLinks,
  threadTools,
  onOpenAppearance,
  answeredCount = 0,
  onArchive,
  onUnarchive,
}: ConversationHeaderProps) {
  const applications = useRunningApplications(15_000).items
  const remote = useRemoteControl(conversation, answeredCount)
  const ticketKey = conversation?.ticket_key ?? null
  const links = conversation === null
    ? undefined
    : (ticketKey !== null ? ticketLinks.get(ticketKey) : undefined)
      ?? (conversation.ticket_id !== null ? ticketLinks.get(conversation.ticket_id) : undefined)
  const shownTicketKey = ticketKey ?? links?.ticketKey ?? null
  const ticketTitle = shownTicketKey && links?.title ? ticketTitleWithoutKey(links.title, shownTicketKey) : null
  const sentryKey = conversation?.origin_type === 'sentry' ? conversation.origin_key ?? null : null
  const sentryUrl = sentryKey !== null ? sentryLinks.get(sentryKey) : undefined
  const branch = conversation ? branchOfWorktree(conversation.worktree_path) : null
  const extraWorktrees = (conversation?.worktree_paths?.length ?? 0) > 1 ? conversation!.worktree_paths!.length - 1 : 0
  const ports = conversation ? applicationsForConversation(applications, conversation) : []
  const canArchive = conversation !== null && !conversation.archived && conversation.deleted_at === null && onArchive !== undefined
  const hasToolButtons = remote !== null || conversation !== null || canArchive
  const liveSince = threadTools?.liveSince ?? null
  const turns = Math.max(answeredCount, conversation?.answered_turn ?? 0)

  return (
    <header className="conversation-header">
      <div className="conversation-title-block">
        <h1 key={conversation?.id ?? 'new'}><RevealedWords text={conversation?.title ?? 'Nouvelle conversation'} /></h1>
        <div className="conversation-meta" key={`meta-${conversation?.id ?? 'new'}`}>
          {pendingContext}
          {conversation !== null && liveSince !== null ? <LiveChip since={liveSince} /> : null}
          {conversation ? (
            <span className={`conversation-meta-chip is-${conversation.provider}`}>
              <ProviderMark provider={conversation.provider} className="conversation-meta-mark" />
              {modelLabel(conversation.model)}
              {conversation.effort ? ` · ${conversation.effort}` : ''}
            </span>
          ) : null}
          {conversation !== null && liveSince === null ? <RestMeta updatedAt={conversation.updated_at} turns={turns} /> : null}
          {shownTicketKey && links ? (
            <span className="conversation-meta-ticket">
              <TicketLinkIcons links={links} ticketKey={shownTicketKey} />
              <strong>{shownTicketKey}</strong>
              {ticketTitle ? <span className="conversation-meta-ticket-title" title={ticketTitle}>{ticketTitle}</span> : null}
            </span>
          ) : null}
          {sentryKey !== null && sentryUrl !== undefined ? (
            <span className="conversation-meta-ticket">
              <SentryLinkIcon url={sentryUrl} issueKey={sentryKey} />
              <strong>{sentryKey}</strong>
            </span>
          ) : null}
          {branch !== null ? (
            <span
              className="conversation-meta-item"
              title={`Worktrees dédiés : ${(conversation!.worktree_paths?.length ? conversation!.worktree_paths : [conversation!.worktree_path]).join(', ')}`}
            >
              <Icon name="branch" size={13} />
              {branch}
              {extraWorktrees > 0 ? ` +${extraWorktrees}` : ''}
            </span>
          ) : null}
          {ports.map((application) => (
            <PortChip key={application.port} application={application} projectName={project.name} />
          ))}
          {remote !== null ? <RemoteControlChip remote={remote} /> : null}
          {conversation?.archived ? (
            <span className="conversation-meta-item conversation-archived-chip">
              <Icon name="archive" size={13} />
              Archivée
            </span>
          ) : null}
        </div>
        {conversation?.ticket_instruction ? <ConversationInstruction instruction={conversation.ticket_instruction} /> : null}
      </div>
      <div className="header-actions">
        {conversation?.archived && onUnarchive ? (
          <button type="button" className="header-text-button" onClick={onUnarchive}>
            <Icon name="unarchive" size={14} />
            Désarchiver
          </button>
        ) : null}
        {hasToolButtons || threadTools !== null ? (
          <div className="header-action-group" role="toolbar" aria-label="Outils de la conversation">
            {remote !== null ? <RemoteControlButton remote={remote} /> : null}
            {conversation !== null ? <OpenInEditorButton conversationId={conversation.id} /> : null}
            {canArchive ? (
              <button
                type="button"
                className="header-icon-button"
                aria-label="Archiver la conversation"
                title="Archiver la conversation"
                onClick={onArchive}
              >
                <Icon name="archive" size={17} />
              </button>
            ) : null}
            {threadTools !== null ? (
              <>
                {hasToolButtons ? <span className="header-action-divider" aria-hidden="true" /> : null}
                <ConversationMenu threadTools={threadTools} onOpenAppearance={onOpenAppearance} />
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    </header>
  )
}

/** Au changement de conversation, le titre sort du flou mot à mot (le h1 est
 *  remonté par sa clé) : le même effet que le texte qui s'écrit dans le fil. */
function RevealedWords({ text }: { text: string }) {
  let word = 0
  return (
    <>
      {text.split(/(\s+)/u).map((part, index) => {
        if (/^\s+$/u.test(part) || part === '') return part
        const delay = Math.min(word, 16) * 40
        word += 1
        return <span key={index} className="title-word" style={{ animationDelay: `${delay}ms` }}>{part}</span>
      })}
    </>
  )
}

function LiveChip({ since }: { since: string }) {
  const now = useNow(1_000)
  const startedAt = Date.parse(since)
  return (
    <span className="conversation-meta-live" role="status">
      <span className="live-dot" aria-hidden="true" />
      En cours{Number.isFinite(startedAt) ? ` · ${formatShortDuration(now - startedAt)}` : ''}
    </span>
  )
}

function sinceLabel(iso: string, now: number): string | null {
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return null
  const minutes = Math.floor(Math.max(0, now - at) / 60_000)
  if (minutes < 1) return 'à l’instant'
  if (minutes < 60) return `il y a ${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `il y a ${hours} h`
  const days = Math.floor(hours / 24)
  return days < 60 ? `il y a ${days} j` : `il y a ${Math.floor(days / 30)} mois`
}

function RestMeta({ updatedAt, turns }: { updatedAt: string; turns: number }) {
  const since = sinceLabel(updatedAt, useNow())
  const parts = [since, turns > 0 ? `${turns} tour${turns > 1 ? 's' : ''}` : null].filter((part) => part !== null)
  return parts.flatMap((part, index) => [
    ...(index > 0 ? [<span key={`sep-${part}`} aria-hidden="true">·</span>] : []),
    <span key={part}>{part}</span>,
  ])
}

function ConversationMenu({ threadTools, onOpenAppearance }: { threadTools: ThreadTools; onOpenAppearance: () => void }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function handlePointer(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    function handleKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', handlePointer)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('pointerdown', handlePointer)
      document.removeEventListener('keydown', handleKey)
    }
  }, [open])

  function run(action: () => void) {
    setOpen(false)
    action()
  }

  return (
    <div className="conversation-menu" ref={rootRef}>
      <button
        type="button"
        className="header-icon-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Actions de la conversation"
        title="Rechercher dans le fil, pièces jointes, affichage"
        onClick={() => {
          if (!open) track('header.menu')
          setOpen((current) => !current)
        }}
      >
        <Icon name="more" size={17} />
      </button>
      {open ? (
        <div className="conversation-menu-list" role="menu">
          <button type="button" role="menuitem" onClick={() => { track('thread.search'); run(threadTools.openSearch) }}>
            <Icon name="search" size={17} />
            <span>Rechercher dans le fil</span>
            <kbd>Ctrl F</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={threadTools.assetCount === 0}
            onClick={() => { track('thread.attachments'); run(threadTools.openAssets) }}
          >
            <Icon name="attachment" size={17} />
            <span>Pièces jointes</span>
            <span className="conversation-menu-count">{threadTools.assetCount}</span>
          </button>
          <button type="button" role="menuitem" onClick={() => run(onOpenAppearance)}>
            <Icon name="text" size={17} />
            <span>Taille du texte</span>
            <kbd>Ctrl + / −</kbd>
          </button>
        </div>
      ) : null}
    </div>
  )
}
