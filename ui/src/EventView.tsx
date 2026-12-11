import { CitedFilesAction } from './FileCitation'
import { memo, useContext, useState, type ReactNode } from 'react'
import { ActionFormatContext } from './actionHeadings'
import Markdown from './Markdown'
import { ConversationMentionText } from './ConversationMentionText'
import { eventIdOfBlock, type EventBlock } from './eventBlocks'
import { Icon } from './Icon'
import type { Attachment } from './types'
import { mediaUrl } from './transport'
import { useNow } from './useNow'
import { AttachmentPreview } from './AttachmentPreview'
import { INTERRUPTED_BY_RESTART, summarizeTurnError } from './turnError'
import { sendMessage } from './api'
import { toolPresentation } from './toolPresentation'
import { toolDiff } from './toolDiff'
import { ToolDiffView } from './ToolDiffView'
import { UserAvatar, messageDayTime } from './UserAvatar'

interface EventViewProps {
  block: EventBlock
  live?: boolean
  onImageOpen: (src: string, alt: string) => void
  onImageLoad: () => void
  turnFooterAction?: ReactNode
  /** Conversation du dernier tour : seul lui peut être renvoyé. */
  resendConversationId?: string
  /** Le tour a sa ligne repliée, qui porte déjà l'état et la durée. */
  turnFolded?: boolean
}

const FRESH_MESSAGE_MS = 8000

function isFreshMessage(iso: string | undefined): boolean {
  const sentAt = iso ? Date.parse(iso) : Number.NaN
  return Number.isFinite(sentAt) && Date.now() - sentAt < FRESH_MESSAGE_MS
}

function MessageTime({ iso }: { iso: string }) {
  const label = messageDayTime(iso)
  if (label === null) return null
  return <time className="message-time" dateTime={iso}>{label}</time>
}

export function ImageGallery({
  images,
  label,
  onImageOpen,
  onImageLoad,
}: {
  images: string[]
  label: string
  onImageOpen: (src: string, alt: string) => void
  onImageLoad: () => void
}) {
  if (images.length === 0) return null

  return (
    <div className="event-images">
      {images.map((name, index) => {
        const src = mediaUrl(name)
        const alt = `${label} ${index + 1}`

        return (
          <button
            type="button"
            className="event-image-button"
            key={`${name}-${index}`}
            onClick={() => onImageOpen(src, alt)}
            aria-label={`Agrandir ${alt.toLocaleLowerCase('fr-FR')}`}
          >
            <img src={src} alt={alt} onLoad={onImageLoad} />
          </button>
        )
      })}
    </div>
  )
}

function AttachmentList({ attachments }: { attachments: Attachment[] }) {
  const files = attachments.filter((attachment) => !attachment.mimeType.startsWith('image/'))
  if (files.length === 0) return null

  return (
    <div className="event-attachments" aria-label="Pièces jointes">
      {files.map((attachment) => <AttachmentPreview key={attachment.name} attachment={attachment} />)}
    </div>
  )
}

function formatDuration(ms: number): string {
  const safeMs = Math.max(0, ms)
  if (safeMs < 10_000) {
    return `${(safeMs / 1000).toLocaleString('fr-FR', {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    })} s`
  }
  const seconds = Math.round(safeMs / 1000)
  if (seconds < 60) return `${seconds} s`
  const minutes = Math.floor(seconds / 60)
  return `${minutes} min ${String(seconds % 60).padStart(2, '0')} s`
}

function parsedTime(value: string | undefined): number | null {
  if (value === undefined) return null
  const timestamp = Date.parse(value)
  return Number.isNaN(timestamp) ? null : timestamp
}

function basename(path: string): string {
  const segments = path.split(/[/\\]/)
  return segments.at(-1) || path
}

function TurnFiles({ files }: { files: Array<{ path: string; added: number; removed: number }> }) {
  if (files.length === 0) return null

  return (
    <div className="turn-files">
      {files.map((file) => (
        <span className="turn-file-chip" key={file.path}>
          <span className="turn-file-dot" aria-hidden="true" />
          {basename(file.path)}
          {file.added > 0 ? <span className="turn-file-added">+{file.added}</span> : null}
          {file.removed > 0 ? <span className="turn-file-removed">-{file.removed}</span> : null}
        </span>
      ))}
    </div>
  )
}

const ACTIVITY_LABELS = {
  thinking: 'réfléchit…',
  writing: 'écrit…',
  tool: 'agit…',
} as const

const PROVIDER_PHASE_LABELS: Record<string, string> = {
  starting: 'démarrage',
  local_model_starting: 'démarrage du modèle local',
  ticket_context: 'chargement du contexte du ticket',
  planning: 'planification',
  implementing: 'implémentation',
  reading: 'lecture',
  thinking: 'réflexion',
  streaming: 'rédaction',
  executing: 'exécution',
  tool_running: 'outil',
  verifying: 'vérification',
  reviewing: 'relecture',
  compacting: 'compaction du contexte',
  summarizing: 'résumé',
  retrying: 'nouvel essai',
  waiting_permission: 'attente d’autorisation',
  waiting_confirmation: 'attente de confirmation',
}

function providerPhaseLabel(phase: string): string {
  return PROVIDER_PHASE_LABELS[phase] ?? phase.replaceAll('_', ' ')
}

function reasoningTitle(text: string): string {
  const heading = /^\s*\*\*(.+?)\*\*/.exec(text)?.[1]
  if (heading) return heading
  const flat = text.replace(/\s+/g, ' ').trim()
  return /^.+?[.!?:](?=\s|$)/.exec(flat)?.[0] ?? flat
}

function ReasoningView({ block, live }: { block: Extract<EventBlock, { kind: 'reasoning' }>; live: boolean }) {
  const [userOpen, setUserOpen] = useState<boolean | null>(null)
  const open = userOpen ?? live
  const text = block.text.replace(/\*\*(.+?)\*\*/g, '$1').trim()
  if (!text) return null

  return (
    <div className={`reasoning${open ? ' is-open' : ''}${live ? ' is-live' : ''}`}>
      <button
        type="button"
        className="tool-activity-summary reasoning-summary"
        aria-expanded={open}
        onClick={() => setUserOpen(!open)}
      >
        <span className="tool-activity-chevron" aria-hidden="true" />
        <span className="reasoning-label">Réflexion</span>
        {open ? null : <span className="reasoning-title">{reasoningTitle(block.text)}</span>}
      </button>
      {open ? <p className="reasoning-body">{text}</p> : null}
    </div>
  )
}

function ResendPrompt({ conversationId, prompt }: {
  conversationId: string
  prompt: NonNullable<Extract<EventBlock, { kind: 'turn-footer' }>['prompt']>
}) {
  const [state, setState] = useState<'idle' | 'sending' | 'error'>('idle')

  async function resend() {
    setState('sending')
    try {
      await sendMessage(conversationId, { message: prompt.text, images: prompt.images, attachments: prompt.attachments })
    } catch {
      setState('error')
    }
  }

  return (
    <button
      type="button"
      className="turn-error-resend"
      onClick={() => void resend()}
      disabled={state === 'sending'}
    >
      {state === 'sending' ? 'Renvoi…' : state === 'error' ? 'Renvoi impossible, réessayer' : 'Renvoyer ce message'}
    </button>
  )
}

function TurnFooter({ block, action, resendConversationId, folded }: {
  block: Extract<EventBlock, { kind: 'turn-footer' }>
  action?: ReactNode
  resendConversationId?: string
  folded: boolean
}) {
  const isRunning = block.status?.state === 'running'
  const isDone = block.status?.state === 'done'
  const isError = block.status?.state === 'error'
  const [mountedRunning] = useState(isRunning)
  // Synchronisation avec l'horloge système : seul effet nécessaire au compteur.
  // 100 ms en cours de tour : le dixième de seconde de formatDuration vit.
  const now = useNow(isRunning && !folded ? 100 : 30_000)
  const startedAt = parsedTime(block.timing?.startedAt)
  const completedAt = parsedTime(block.timing?.completedAt)
  const endAt = completedAt ?? (isRunning ? now : null)
  const totalMs = startedAt !== null && endAt !== null ? endAt - startedAt : null
  const turnError = isError
    ? summarizeTurnError(block.status?.error ?? 'Une erreur est survenue.')
    : null
  const runningLabel = block.phase === 'ticket_context'
    ? 'prépare le tour…'
    : ACTIVITY_LABELS[block.activity ?? 'thinking']
  const showState = !folded
  const hasMeta = showState || block.origin !== undefined || block.subtaskCount !== undefined || action != null
  if ((!block.files || folded) && !isError && !hasMeta) return null

  return (
    <footer className="turn-footer">
      {block.files && !folded ? <TurnFiles files={block.files} /> : null}
      {isError ? (
        <div className="turn-error" role="alert">
          <div>
            <span className="turn-error-label">Erreur</span>{' '}
            {turnError?.message}
          </div>
          {turnError?.details ? (
            <details className="turn-error-details">
              <summary>Détails techniques</summary>
              <pre>{turnError.details}</pre>
            </details>
          ) : null}
          {resendConversationId && block.prompt && block.status?.error === INTERRUPTED_BY_RESTART ? (
            <ResendPrompt conversationId={resendConversationId} prompt={block.prompt} />
          ) : null}
        </div>
      ) : null}
      {hasMeta ? <div className={`turn-meta${isDone ? ' turn-meta-done' : ''}`}>
        {block.origin ? (
          <span className="turn-origin" title="Tour ouvert par l’agent, sans message de ta part">
            {block.origin === 'background-task' ? 'Réaction à une tâche de fond' : 'Lancé par l’agent'}
          </span>
        ) : null}
        {showState && isRunning ? (
          <span className="running-indicator" role="status">
            <span className="running-dots" aria-hidden="true"><i /><i /><i /></span>
            <span className="running-label" key={runningLabel}>{runningLabel}</span>
            {block.phase ? (
              <span className="running-phase" key={block.phase}>{providerPhaseLabel(block.phase)}</span>
            ) : null}
          </span>
        ) : null}
        {showState && isDone ? (
          <span className={`done-indicator${mountedRunning ? ' is-fresh' : ''}`}>
            <svg className="done-indicator-ring" width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.5" />
              <path d="M5 8.2 7 10l4-4.2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            terminé
          </span>
        ) : null}
        {showState && totalMs !== null ? (
          <span className="turn-timing" title="Durée du run">
            {formatDuration(totalMs)}
          </span>
        ) : null}
        {block.subtaskCount !== undefined ? (
          <span className="turn-subtasks" title="Agents délégués lancés depuis ce tour, un par tâche ou signalement">
            {block.subtaskCount} agent{block.subtaskCount > 1 ? 's' : ''} délégué{block.subtaskCount > 1 ? 's' : ''}
          </span>
        ) : null}
        {action}
      </div> : null}
    </footer>
  )
}

const TOOL_ELAPSED_VISIBLE_MS = 3000

const TOOL_OUTPUT_TAIL_LINES = 20

export function ToolOutput({ output }: { output: string }) {
  const [full, setFull] = useState(false)
  const lines = output.replace(/\x1b\[[0-9;]*m/g, '').replace(/\s+$/, '').split('\n')
  const hidden = full ? 0 : Math.max(0, lines.length - TOOL_OUTPUT_TAIL_LINES)
  const s = hidden > 1 ? 's' : ''
  return (
    <div className="tool-output">
      {hidden > 0 ? (
        <button type="button" className="tool-output-more" onClick={() => setFull(true)}>
          {hidden} ligne{s} précédente{s}
        </button>
      ) : null}
      <pre>{lines.slice(hidden).join('\n')}</pre>
    </div>
  )
}

export function readableOutput(output: string | undefined): string {
  const trimmed = output?.trim() ?? ''
  if (!trimmed.startsWith('[{')) return trimmed
  try {
    const parts: unknown = JSON.parse(trimmed)
    const onlyImages = Array.isArray(parts) && parts.every((part) => (part as { type?: unknown } | null)?.type === 'image')
    return onlyImages ? '' : trimmed
  } catch {
    return trimmed
  }
}

function ToolActivity({ block, onImageOpen, onImageLoad }: {
  block: Extract<EventBlock, { kind: 'tool' }>
  onImageOpen: (src: string, alt: string) => void
  onImageLoad: () => void
}) {
  const presentation = toolPresentation(block)
  const running = block.output === undefined
  const [startedAt] = useState(Date.now)
  const [open, setOpen] = useState(false)
  const now = useNow(running ? 1000 : 60_000)
  const elapsed = running ? now - startedAt : 0
  const failed = !running && block.isError === true
  const output = readableOutput(block.output)
  const diff = failed ? null : toolDiff(block)
  const expandable = !running && (diff !== null || output !== '' || block.images.length > 0)
  const state = `${running ? ' is-running' : failed ? ' is-error' : ' is-done'}${expandable ? ' is-expandable' : ''}${open ? ' is-open' : ''}`
  const content = (
    <>
      <span className="tool-activity-state" aria-hidden="true">
        {failed ? (
          <svg width="10" height="10" viewBox="0 0 12 12" fill="none">
            <path d="M3.5 3.5l5 5M8.5 3.5l-5 5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        ) : null}
      </span>
      <span className="tool-activity-label">{presentation.label}</span>
      {presentation.detail ? <span className="tool-activity-detail" title={presentation.detail}>{presentation.detail}</span> : null}
      {failed ? <span className="tool-activity-failed">échec</span> : null}
      {elapsed >= TOOL_ELAPSED_VISIBLE_MS ? <span className="tool-activity-elapsed">{Math.floor(elapsed / 1000)} s</span> : null}
    </>
  )
  if (!expandable) {
    return <div className={`tool-activity${state}`} role={running ? 'status' : undefined}>{content}</div>
  }
  return (
    <div className="tool-entry">
      <button type="button" className={`tool-activity${state}`} aria-expanded={open} onClick={() => setOpen(!open)}>
        {content}
      </button>
      {open && diff ? <ToolDiffView files={diff} /> : null}
      {open && !diff && output ? <ToolOutput output={output} /> : null}
      {open && block.images.length > 0 ? (
        <div className="tool-output-images">
          <ImageGallery images={block.images} label="Image de l’outil" onImageOpen={onImageOpen} onImageLoad={onImageLoad} />
        </div>
      ) : null}
    </div>
  )
}

function SupersededReply({ block, onImageOpen, onImageLoad }: {
  block: Extract<EventBlock, { kind: 'assistant' }>
  onImageOpen: EventViewProps['onImageOpen']
  onImageLoad: EventViewProps['onImageLoad']
}) {
  const format = useContext(ActionFormatContext)
  return (
    <article className="message-row message-row-assistant" data-event-id={eventIdOfBlock(block.id)}>
      <details className="superseded-reply">
        <summary>Première version, remplacée par la réponse suivante</summary>
        {block.supersededReason ? <p className="superseded-reply-reason">{block.supersededReason}</p> : null}
        <ActionFormatContext.Provider value={{ ...format, todoHeadings: [], followUpHeadings: [] }}>
          <div className="message-bubble assistant-message">
            <Markdown scope={block.id} onImageOpen={onImageOpen} onImageLoad={onImageLoad}>{block.text}</Markdown>
          </div>
        </ActionFormatContext.Provider>
      </details>
    </article>
  )
}

function backgroundTaskStatusLabel(status: string, plural: boolean): string {
  const s = plural ? 's' : ''
  switch (status) {
    case 'completed': return `terminée${s}`
    case 'failed': return 'en échec'
    case 'killed':
    case 'stopped': return `arrêtée${s}`
    default: return `signalée${s}`
  }
}

/**
 * Mémoïsé : la frappe dans le composeur re-rend `Chat`, et sans ce garde-fou
 * chaque touche re-parsait le Markdown de TOUS les messages du fil.
 */
export const EventView = memo(EventViewImpl)

function EventViewImpl({ block, live = false, onImageOpen, onImageLoad, turnFooterAction, resendConversationId, turnFolded = false }: EventViewProps) {
  switch (block.kind) {
    case 'user': {
      if (block.kickoff) return null
      const caption = block.remote
        ? (block.steering ? 'Depuis l’app Claude · envoyé pendant le tour' : 'Depuis l’app Claude')
        : block.steering ? (block.queued ? 'En file : traité après l’étape en cours' : 'Envoyé pendant le tour') : null
      return (
        <article className={`message-row message-row-user${isFreshMessage(block.createdAt) ? ' is-fresh' : ''}`} data-event-id={eventIdOfBlock(block.id)}>
          <div className="message-stack">
            <div className="message-bubble user-message">
              {block.createdAt && caption === null ? <MessageTime iso={block.createdAt} /> : null}
              {block.text ? <ConversationMentionText text={block.text} /> : null}
              <ImageGallery
                images={block.images}
                label="Image jointe"
                onImageOpen={onImageOpen}
                onImageLoad={onImageLoad}
              />
              <AttachmentList attachments={block.attachments} />
            </div>
            {caption !== null ? (
              <span className="message-caption">
                {block.createdAt ? <MessageTime iso={block.createdAt} /> : null}
                {block.remote ? (
                  <span className="message-remote-label" title="Envoyé depuis claude.ai ou l’app mobile Claude">
                    <Icon name="phone" size={12} />
                    {caption}
                  </span>
                ) : <span>{caption}</span>}
              </span>
            ) : null}
          </div>
          <UserAvatar />
        </article>
      )
    }

    case 'assistant':
      if (block.supersededReason !== undefined) {
        return <SupersededReply block={block} onImageOpen={onImageOpen} onImageLoad={onImageLoad} />
      }
      return (
        <article className="message-row message-row-assistant" data-event-id={eventIdOfBlock(block.id)}>
          {/* Le caret de streaming est un ::after du dernier bloc rendu : il
              suit le texte au caractère près au lieu de flotter dessous. */}
          <div className={`message-bubble assistant-message${block.streaming ? ' is-streaming' : ''}`}>
            <Markdown scope={block.id} onImageOpen={onImageOpen} onImageLoad={onImageLoad} streaming={block.streaming === true}>{block.text}</Markdown>
            {block.streaming ? null : <CitedFilesAction text={block.text} />}
          </div>
        </article>
      )

    case 'tool':
      return <ToolActivity block={block} onImageOpen={onImageOpen} onImageLoad={onImageLoad} />

    case 'reasoning':
      return <ReasoningView block={block} live={live} />

    case 'background-task': {
      const statuses = new Set(block.tasks.map((task) => task.status))
      const status = statuses.size === 1 ? block.tasks[0].status : 'mixed'
      const count = block.tasks.length
      const label = count === 1
        ? `Tâche de fond ${backgroundTaskStatusLabel(status, false)}`
        : `${count} tâches de fond ${backgroundTaskStatusLabel(status, true)}`
      const detail = block.tasks
        .map((task) => /"([^"]+)"/.exec(task.summary)?.[1] ?? task.summary)
        .join(' · ')
      return (
        <div className="tool-activity background-task-notice" data-status={status}>
          <svg className="tool-activity-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="8" cy="8" r="5.25" stroke="currentColor" strokeWidth="1.15" />
            <path d="M8 5.25V8l1.75 1.25" stroke="currentColor" strokeWidth="1.15" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>{label}</span>
          <span className="tool-activity-detail" title={block.tasks.map((task) => task.summary).join('\n')}>{detail}</span>
        </div>
      )
    }

    case 'turn-footer': {
      return <TurnFooter block={block} action={turnFooterAction} resendConversationId={resendConversationId} folded={turnFolded} />
    }
  }
}
