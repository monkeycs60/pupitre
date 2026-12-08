import { EventView } from './EventView'
import { SubtaskCard } from './SubtaskCard'
import { ToolActivityGroup } from './ToolActivityGroup'
import { DebriefCard } from './DebriefCard'
import { SessionSummaryCard } from './SessionSummaryCard'
import type { DebriefBlock, StreamBlock } from './groupEvents'
import type { Provider, SubtaskStatus } from './types'
import { TestInventoryCard } from './TestInventoryCard'
import { CodeExcerptCard } from './CodeExcerptCard'
import { ForkCard } from './ForkCard'
import { SideQuestionCard } from './SideQuestionCard'
import { dismissSideQuestion } from './sideQuestions'
import { HtmlDocumentCard } from './HtmlDocumentCard'
import { MarkdownReport } from './MarkdownDocument'
import { TurnWorkGroup } from './TurnWorkGroup'
import { foldTurns } from './turnWork'
import { memo } from 'react'
import type { ReactNode } from 'react'
import type { EventBlock } from './eventBlocks'

interface EventStreamProps {
  blocks: StreamBlock[]
  onImageOpen: (src: string, alt: string) => void
  onImageLoad: () => void
  onSubtaskStatusChange?: (subtaskId: string, status: SubtaskStatus | null) => void
  onDebriefQuestion?: (block: DebriefBlock) => void
  turnFooterAction?: ReactNode
  conversationId?: string
  /** Présent quand l'agent accepte une consigne en cours de tour. */
  onSteer?: () => void
  onAskAgain?: () => void
  provider?: Provider
}

/**
 * Rendu d'une liste de blocs. `EventView` couvre les blocs simples ; les blocs
 * `subtask` deviennent des cartes qui, dépliées, re-rendent ce même composant
 * sur le flux de la sous-tâche (récursion volontaire).
 */
export const EventStream = memo(EventStreamImpl)

function EventStreamImpl({
  blocks: streamBlocks,
  onImageOpen,
  onImageLoad,
  onSubtaskStatusChange,
  onDebriefQuestion,
  turnFooterAction,
  conversationId,
  onSteer,
  onAskAgain,
  provider,
}: EventStreamProps) {
  const rendered: ReactNode[] = []
  const blocks = foldTurns(streamBlocks)
  const newestHtmlDocumentId = blocks.findLast((item) => item.kind === 'html-document' && item.documentKind !== 'markdown')?.id
  const newestTurnFooter = blocks.findLast((item) => item.kind === 'turn-footer')
  const newestSideQuestionId = blocks.findLast((item) => item.kind === 'side-question' && item.state === undefined)?.id
  const newestTurnFooterId = newestTurnFooter?.id
  const liveFrom = newestTurnFooter?.kind === 'turn-footer' && newestTurnFooter.status?.state === 'running'
    ? blocks.findLastIndex((item) => item.kind === 'user')
    : blocks.length
  const lastBlock = blocks.findLast((item) => item.kind !== 'turn-footer' && item.kind !== 'side-question' && item.kind !== 'fork')
  const liveReasoningId = liveFrom < blocks.length && lastBlock?.kind === 'reasoning' ? lastBlock.id : undefined
  let index = 0
  let turnFolded = false

  while (index < blocks.length) {
    const block = blocks[index]
    if (block.kind === 'turn-work') {
      turnFolded = true
      rendered.push(
        <TurnWorkGroup
          key={block.id}
          work={block}
          onImageOpen={onImageOpen}
          onImageLoad={onImageLoad}
          onSteer={onSteer}
          conversationId={conversationId}
          provider={provider}
        />,
      )
      index += 1
      continue
    }
    if (block.kind === 'tool') {
      const live = index > liveFrom
      const tools: Array<Extract<EventBlock, { kind: 'tool' }>> = []
      while (index < blocks.length && blocks[index].kind === 'tool') {
        tools.push(blocks[index] as Extract<EventBlock, { kind: 'tool' }>)
        index += 1
      }
      rendered.push(
        <ToolActivityGroup key={`tool-activity-group-${tools[0].id}`} tools={tools} live={live} onImageOpen={onImageOpen} onImageLoad={onImageLoad} />,
      )
      continue
    }
    rendered.push(
      block.kind === 'subtask' ? (
          <SubtaskCard
            key={block.id}
            block={block}
            onImageOpen={onImageOpen}
            onImageLoad={onImageLoad}
            onStatusChange={onSubtaskStatusChange}
          />
        ) : block.kind === 'debrief' ? (
          <DebriefCard key={block.id} block={block} onQuestion={onDebriefQuestion} />
        ) : block.kind === 'session-summary' ? (
          <SessionSummaryCard key={block.id} block={block} />
        ) : block.kind === 'test-inventory' ? (
          <TestInventoryCard
            key={block.id}
            block={block}
            onImageOpen={onImageOpen}
            onImageLoad={onImageLoad}
          />
        ) : block.kind === 'side-question' ? (
          <SideQuestionCard
            key={block.id}
            block={block}
            onAskAgain={block.id === newestSideQuestionId ? onAskAgain : undefined}
            onDismiss={conversationId === undefined ? undefined : () => dismissSideQuestion(conversationId, block.questionId)}
          />
        ) : block.kind === 'fork' ? (
          <ForkCard key={block.id} block={block} />
        ) : block.kind === 'code-excerpt' ? (
          <CodeExcerptCard key={block.id} block={block} />
        ) : block.kind === 'html-document' && block.documentKind === 'markdown' ? (
          <MarkdownReport key={block.id} block={block} />
        ) : block.kind === 'html-document' ? (
          <HtmlDocumentCard
            key={block.id}
            block={block}
            defaultOpen={block.id === newestHtmlDocumentId}
          />
        ) : (
          <EventView
            key={block.id}
            block={block}
            live={block.id === liveReasoningId}
            onImageOpen={onImageOpen}
            onImageLoad={onImageLoad}
            turnFooterAction={block.id === newestTurnFooterId ? turnFooterAction : undefined}
            resendConversationId={block.id === newestTurnFooterId ? conversationId : undefined}
            turnFolded={turnFolded}
          />
      ),
    )
    if (block.kind === 'turn-footer') turnFolded = false
    index += 1
  }
  return <>{rendered}</>
}
