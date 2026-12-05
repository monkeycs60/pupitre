import { useState } from 'react'
import { cancelConversation } from './api'
import type { EventBlock } from './eventBlocks'
import { EventStream } from './EventStream'
import { ImageGallery, readableOutput, ToolOutput } from './EventView'
import { formatShortDuration } from './formatActiveDuration'
import { Icon } from './Icon'
import Markdown from './Markdown'
import { PROVIDER_SHORT_LABELS } from './modelOptions'
import { toolDiff } from './toolDiff'
import { ToolDiffView } from './ToolDiffView'
import { toolGroupSummary, toolPresentation } from './toolPresentation'
import { turnWorkNoteCount, turnWorkTools, type TurnWorkBlock } from './turnWork'
import type { Provider } from './types'
import { useNow } from './useNow'

type ToolBlock = Extract<EventBlock, { kind: 'tool' }>
type Live = NonNullable<TurnWorkBlock['live']>

const PHASE_ACTS: Record<string, string> = {
  starting: 'Démarre…',
  ticket_context: 'Prépare le tour…',
  compacting: 'Compacte le contexte',
  summarizing: 'Résume',
  retrying: 'Nouvel essai',
  waiting_permission: 'Attend ton autorisation',
  waiting_confirmation: 'Attend ta confirmation',
}

const WAITING_PHASES = new Set(['waiting_permission', 'waiting_confirmation'])

/** Libellés de commande sans description : seule la commande dit ce qui a tourné. */
const GENERIC_COMMAND_LABELS = new Set(['Commande', 'Tests', 'Vérification', 'Git', 'Installation'])

const VISIBLE_STEPS = 5

interface LiveAct {
  label: string
  detail?: string
  waiting?: boolean
}

/** Étape en cours qui n'est pas un outil : phase du provider, rédaction ou réflexion. */
function idleAct(work: TurnWorkBlock, live: Live, runningTool: boolean): LiveAct | null {
  const phase = live.phase ? PHASE_ACTS[live.phase] : undefined
  if (phase) return { label: phase, waiting: WAITING_PHASES.has(live.phase!) }
  if (runningTool) return null
  if (live.activity === 'writing') return { label: 'Rédige' }
  const last = work.blocks.at(-1)
  if (last?.kind === 'reasoning') return { label: 'Réfléchit', detail: reasoningTitle(last.text) }
  return { label: 'Réfléchit…' }
}

function reasoningTitle(text: string): string | undefined {
  const heading = /^\s*\*\*(.+?)\*\*/.exec(text)?.[1]
  if (heading) return heading
  return /^.+?[.!?:](?=\s|$)/.exec(text.replace(/\s+/g, ' ').trim())?.[0]
}

function narration(work: TurnWorkBlock): Extract<EventBlock, { kind: 'assistant' }> | null {
  const note = work.blocks.findLast((block) => block.kind === 'assistant' && block.text.trim() !== '')
  return note?.kind === 'assistant' ? note : null
}

function TurnFilesSummary({ files }: { files: NonNullable<TurnWorkBlock['files']> }) {
  const added = files.reduce((total, file) => total + file.added, 0)
  const removed = files.reduce((total, file) => total + file.removed, 0)
  const names = files.map((file) => `${file.path.split(/[/\\]/).at(-1)} +${file.added} −${file.removed}`).join('\n')
  return (
    <span className="turn-work-files" title={names}>
      {files.length} fichier{files.length > 1 ? 's' : ''}
      {added > 0 ? <span className="turn-file-added">+{added}</span> : null}
      {removed > 0 ? <span className="turn-file-removed">−{removed}</span> : null}
    </span>
  )
}

function LiveElapsed({ live }: { live: Live }) {
  const now = useNow(1000)
  const startedAt = Date.parse(live.timing?.startedAt ?? '')
  return Number.isFinite(startedAt) ? <span className="turn-live-time">{formatShortDuration(now - startedAt)}</span> : null
}

function InterruptButton({ conversationId }: { conversationId: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'error'>('idle')

  async function interrupt() {
    setState('busy')
    try {
      await cancelConversation(conversationId)
    } catch {
      setState('error')
    }
  }

  return (
    <button
      type="button"
      className="turn-live-stop"
      onClick={() => void interrupt()}
      disabled={state === 'busy'}
      title={state === 'error' ? 'L’interruption a échoué : réessayer' : 'Arrêter le tour en cours'}
    >
      <span className="turn-live-stop-mark" aria-hidden="true" />
      {state === 'busy' ? 'Interruption…' : state === 'error' ? 'Réessayer' : 'Interrompre'}
    </button>
  )
}

const TOOL_ELAPSED_VISIBLE_MS = 3000

function StepElapsed() {
  const [startedAt] = useState(Date.now)
  const elapsed = useNow(1000) - startedAt
  return elapsed >= TOOL_ELAPSED_VISIBLE_MS ? <span className="turn-step-elapsed">{Math.floor(elapsed / 1000)} s</span> : null
}

function ToolStep({ block, onImageOpen, onImageLoad }: {
  block: ToolBlock
  onImageOpen: (src: string, alt: string) => void
  onImageLoad: () => void
}) {
  const [open, setOpen] = useState(false)
  const presentation = toolPresentation(block)
  const running = block.output === undefined
  const failed = !running && block.isError === true
  const output = readableOutput(block.output)
  const diff = failed ? null : toolDiff(block)
  const expandable = !running && (diff !== null || output !== '' || block.images.length > 0)
  const command = presentation.category === 'command' ? presentation.detail : undefined
  const detail = presentation.detail && presentation.detail !== presentation.label
    && (presentation.category !== 'command' || (!running && GENERIC_COMMAND_LABELS.has(presentation.label)))
    ? presentation.detail
    : undefined
  const state = running ? 'is-running' : failed ? 'is-error' : 'is-done'

  return (
    <li className={`turn-step ${state}`} role={running ? 'status' : undefined}>
      <span className="turn-step-mark" aria-hidden="true">
        {failed ? <Icon name="close" size={11} /> : running ? null : <Icon name="check" size={11} />}
      </span>
      <span className="turn-step-body">
        <span className="turn-step-line">
          <span className={`turn-step-label${running ? ' shimmer-text' : ''}`}>{presentation.label}</span>
          {detail ? <span className="turn-step-detail" title={detail}>{detail}</span> : null}
          {failed ? <span className="tool-activity-failed">échec</span> : null}
          {running ? <StepElapsed /> : null}
          {expandable ? (
            <button type="button" className={`turn-step-toggle${diff ? '' : ' is-output'}`} aria-expanded={open} onClick={() => setOpen(!open)}>
              {diff ? (open ? 'Masquer le diff' : 'Voir le diff') : open ? 'Masquer la sortie' : 'Voir la sortie'}
            </button>
          ) : null}
        </span>
        {running && command ? <code className="turn-step-command">$ {command}</code> : null}
        {open && diff ? <ToolDiffView files={diff} /> : null}
        {open && !diff && output ? <ToolOutput output={output} /> : null}
        {open && block.images.length > 0 ? (
          <ImageGallery images={block.images} label="Image de l’outil" onImageOpen={onImageOpen} onImageLoad={onImageLoad} />
        ) : null}
      </span>
    </li>
  )
}

function LiveTurn({ work, live, provider, conversationId, onImageOpen, onImageLoad, onSteer }: {
  work: TurnWorkBlock
  live: Live
  provider?: Provider
  conversationId?: string
  onImageOpen: (src: string, alt: string) => void
  onImageLoad: () => void
  onSteer?: () => void
}) {
  const [showAll, setShowAll] = useState(false)
  const tools = turnWorkTools(work)
  const failedCount = tools.filter((tool) => tool.output !== undefined && tool.isError === true).length
  const hidden = showAll ? 0 : Math.max(0, tools.length - VISIBLE_STEPS)
  const act = idleAct(work, live, tools.some((tool) => tool.output === undefined))
  const note = narration(work)

  return (
    <>
      {note ? (
        <div className="message-bubble assistant-message turn-live-narration" role="status">
          <Markdown scope={note.id} onImageOpen={onImageOpen} onImageLoad={onImageLoad}>{note.text}</Markdown>
        </div>
      ) : null}
      <section className="turn-live-card" aria-label="Travail en cours">
        <header className="turn-live-head">
          <span className="live-dot" aria-hidden="true" />
          <span className="turn-live-title">{provider ? PROVIDER_SHORT_LABELS[provider] : 'L’agent'} travaille</span>
          <LiveElapsed live={live} />
          {failedCount > 0 ? <span className="tool-activity-failed">{failedCount} en échec</span> : null}
          <span className="turn-live-actions">
            {onSteer ? (
              <button type="button" className="turn-live-steer" onClick={onSteer} title="Glisser une consigne sans arrêter l’agent">
                Orienter
              </button>
            ) : null}
            {conversationId ? <InterruptButton conversationId={conversationId} /> : null}
          </span>
        </header>
        <ol className="turn-live-steps">
          {hidden > 0 ? (
            <li className="turn-step-more">
              <button type="button" onClick={() => setShowAll(true)}>
                {hidden} étape{hidden > 1 ? 's' : ''} précédente{hidden > 1 ? 's' : ''}
              </button>
            </li>
          ) : null}
          {tools.slice(hidden).map((tool) => (
            <ToolStep key={tool.id} block={tool} onImageOpen={onImageOpen} onImageLoad={onImageLoad} />
          ))}
          {act ? (
            <li className={`turn-step is-running${act.waiting ? ' is-waiting' : ''}`} role="status">
              <span className="turn-step-mark" aria-hidden="true" />
              <span className="turn-step-body">
                <span className="turn-step-line">
                  <span className={`turn-step-label${act.waiting ? '' : ' shimmer-text'}`}>{act.label}</span>
                  {act.detail ? <span className="turn-step-detail is-prose">{act.detail}</span> : null}
                </span>
              </span>
            </li>
          ) : null}
        </ol>
      </section>
    </>
  )
}

export function TurnWorkGroup({ work, onImageOpen, onImageLoad, onSteer, conversationId, provider }: {
  work: TurnWorkBlock
  onImageOpen: (src: string, alt: string) => void
  onImageLoad: () => void
  onSteer?: () => void
  /** Conversation du fil : sans elle, le tour en cours ne propose pas de l'interrompre. */
  conversationId?: string
  provider?: Provider
}) {
  const [open, setOpen] = useState(false)
  const [mounted, setMounted] = useState(false)
  const [mountedLive] = useState(work.live !== undefined)
  const live = work.live

  if (live) {
    return (
      <div className="turn-work is-live">
        <LiveTurn
          work={work}
          live={live}
          provider={provider}
          conversationId={conversationId}
          onImageOpen={onImageOpen}
          onImageLoad={onImageLoad}
          onSteer={onSteer}
        />
      </div>
    )
  }

  const tools = turnWorkTools(work)
  const notes = turnWorkNoteCount(work)
  const failedCount = tools.filter((tool) => tool.output !== undefined && tool.isError === true).length
  const summarizedTools = work.files?.length ? tools.filter((tool) => toolPresentation(tool).category !== 'edit') : tools
  const expandable = work.blocks.length > 0
  const label = [
    work.durationMs === undefined ? 'Fait' : `Fait en ${formatShortDuration(work.durationMs)}`,
    summarizedTools.length > 0 ? toolGroupSummary(summarizedTools) : null,
    notes > 0 ? `${notes} ${notes > 1 ? 'messages intermédiaires' : 'message intermédiaire'}` : null,
  ].filter((part) => part !== null).join(' · ')
  const summary = (
    <>
      <span className={`turn-done-mark${mountedLive ? ' is-fresh' : ''}`} aria-hidden="true">
        <Icon name="check" size={11} />
      </span>
      <span>{label}</span>
      {work.files && work.files.length > 0 ? <TurnFilesSummary files={work.files} /> : null}
      {failedCount > 0 ? <span className="tool-activity-failed">{failedCount} en échec</span> : null}
    </>
  )

  return (
    <div className={`tool-activity-group turn-work${open ? ' is-open' : ''}`}>
      {expandable ? (
        <button
          type="button"
          className="tool-activity-summary turn-work-summary"
          aria-expanded={open}
          onClick={() => {
            setMounted(true)
            setOpen(!open)
          }}
        >
          {summary}
          <Icon name="chevron-right" size={14} className="turn-work-chevron" />
        </button>
      ) : (
        <div className="tool-activity-summary turn-work-summary">{summary}</div>
      )}
      {expandable ? (
        <div className="tool-activity-body" inert={!open}>
          <div className="tool-activity-list turn-work-list">
            {mounted ? <EventStream blocks={work.blocks} onImageOpen={onImageOpen} onImageLoad={onImageLoad} /> : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}
