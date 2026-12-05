import type { EventBlock } from './eventBlocks'
import { toolDiff } from './toolDiff'
import { WORK_KINDS } from './turnWork'
import type { AppEvent, Provider, TestScope } from './types'

export interface SubtaskBlock {
  kind: 'subtask'
  id: string
  subtaskId: string
  provider: Provider
  model: string
  label?: string
}

export interface DebriefBlock {
  kind: 'debrief'
  id: string
  debriefId: string
  eventIdFrom: number
  eventIdTo: number
  contentMd: string
  createdAt: string
}

export interface SessionSummaryBlock {
  kind: 'session-summary'
  id: string
  summaryId: string
  eventIdFrom: number
  eventIdTo: number
  contentMd: string
  createdAt: string
}

export interface TestInventoryBlock {
  kind: 'test-inventory'
  id: string
  inventoryId: string
  scopes: TestScope[]
  createdAt: string
}

export interface HtmlDocumentBlock {
  kind: 'html-document'
  id: string
  documentId: string
  title: string
  summary?: string
  documentKind?: import('./types').DocumentKind
  mimeType?: string
  originalName?: string
  sizeBytes: number
  createdAt: string
  expiresAt: string | null
}

export interface SideQuestionBlock {
  kind: 'side-question'
  id: string
  questionId: string
  question: string
  answer: string
  state?: 'pending' | 'failed'
  /** Posée pendant un tour : la bulle le signale. */
  duringTurn?: boolean
}

export interface ForkBlock {
  kind: 'fork'
  id: string
  role: 'source' | 'copy'
  conversationId: string
  label: string
  branch: string | null
}

export type CodeExcerptBlock = Omit<Extract<AppEvent, { type: 'code-excerpt' }>, 'type'> & { kind: 'code-excerpt'; id: string }

export type StreamBlock =
  | EventBlock
  | SubtaskBlock
  | DebriefBlock
  | SessionSummaryBlock
  | TestInventoryBlock
  | HtmlDocumentBlock
  | CodeExcerptBlock
  | SideQuestionBlock
  | ForkBlock

function lineCount(text: string): number {
  return text.length === 0 ? 0 : text.split('\n').length
}

/** Extrait le delta de lignes (ajouts/suppressions) d'un tool call d'édition de fichier, si reconnu. */
function fileEditFromTool(
  toolName: string,
  input: unknown,
): { path: string; added: number; removed: number } | null {
  if (input === null || typeof input !== 'object') return null
  const record = input as Record<string, unknown>

  switch (toolName) {
    case 'Edit': {
      const filePath = record.file_path
      const oldString = record.old_string
      const newString = record.new_string
      if (typeof filePath !== 'string' || typeof oldString !== 'string' || typeof newString !== 'string') {
        return null
      }
      return { path: filePath, added: lineCount(newString), removed: lineCount(oldString) }
    }
    case 'Write': {
      const filePath = record.file_path
      const content = record.content
      if (typeof filePath !== 'string' || typeof content !== 'string') return null
      return { path: filePath, added: lineCount(content), removed: 0 }
    }
    case 'MultiEdit': {
      const filePath = record.file_path
      const edits = record.edits
      if (typeof filePath !== 'string' || !Array.isArray(edits)) return null
      let added = 0
      let removed = 0
      for (const edit of edits) {
        if (edit === null || typeof edit !== 'object') continue
        const { old_string: oldString, new_string: newString } = edit as Record<string, unknown>
        if (typeof oldString === 'string') removed += lineCount(oldString)
        if (typeof newString === 'string') added += lineCount(newString)
      }
      return { path: filePath, added, removed }
    }
    case 'NotebookEdit': {
      const notebookPath = record.notebook_path
      if (typeof notebookPath !== 'string') return null
      return { path: notebookPath, added: 0, removed: 0 }
    }
    default:
      return null
  }
}

/**
 * Parse un ou plusieurs blocs `apply_patch` (format Codex) trouvés dans le
 * texte d'une commande shell. Ignore silencieusement le texte s'il ne
 * contient aucun `*** Begin Patch` : on ne devine jamais de fichiers à partir
 * d'une commande shell arbitraire.
 */
export function parseApplyPatch(command: string): Array<{ path: string; added: number; removed: number }> {
  if (!command.includes('*** Begin Patch')) return []

  const totals = new Map<string, { added: number; removed: number }>()
  let currentPath: string | null = null
  let inPatch = false

  const bump = (path: string, added: number, removed: number) => {
    const existing = totals.get(path) ?? { added: 0, removed: 0 }
    totals.set(path, { added: existing.added + added, removed: existing.removed + removed })
  }

  for (const line of command.split('\n')) {
    if (line.startsWith('*** Begin Patch')) {
      inPatch = true
      currentPath = null
      continue
    }
    if (line.startsWith('*** End Patch')) {
      inPatch = false
      currentPath = null
      continue
    }
    if (!inPatch) continue

    const updateMatch = /^\*\*\* Update File: (.+)$/.exec(line)
    const addMatch = /^\*\*\* Add File: (.+)$/.exec(line)
    const deleteMatch = /^\*\*\* Delete File: (.+)$/.exec(line)
    if (updateMatch || addMatch || deleteMatch) {
      const path = (updateMatch ?? addMatch ?? deleteMatch)![1].trim()
      currentPath = path
      if (!totals.has(path)) totals.set(path, { added: 0, removed: 0 })
      continue
    }
    if (line.startsWith('*** ')) {
      // Autre marqueur (Move to, End of File, etc.) : pas un fichier suivi.
      continue
    }
    if (currentPath === null) continue

    if (line.startsWith('+++') || line.startsWith('---')) continue
    if (line.startsWith('+')) bump(currentPath, 1, 0)
    else if (line.startsWith('-')) bump(currentPath, 0, 1)
  }

  return Array.from(totals, ([path, delta]) => ({ path, ...delta }))
}

/** Types d'action `commandExecution` de Codex qui ne modifient pas le fichier :
 *  ils ne doivent pas produire de chip d'édition. */
const READ_ONLY_CODEX_ACTIONS = new Set(['read', 'list', 'search'])

/** Fichiers édités par un outil `shell`.
 *  Deux sources réelles, sans rien inventer :
 *  1. un `apply_patch` en heredoc dans la commande bash (chemins + deltas exacts) ;
 *  2. les `commandActions` structurées de Codex app-server (type + path), dont on
 *     retient tout ce qui n'est pas une lecture — sans compte de lignes fiable. */
function shellApplyPatchEdits(
  toolName: string,
  input: unknown,
): Array<{ path: string; added: number; removed: number }> {
  if (toolName !== 'shell') return []
  if (input === null || typeof input !== 'object') return []
  const record = input as Record<string, unknown>
  const edits: Array<{ path: string; added: number; removed: number }> = []

  if (typeof record.command === 'string') {
    edits.push(...parseApplyPatch(record.command))
  }

  if (Array.isArray(record.actions)) {
    for (const raw of record.actions) {
      if (raw === null || typeof raw !== 'object') continue
      const action = raw as Record<string, unknown>
      const path = action.path
      const type = typeof action.type === 'string' ? action.type : ''
      if (typeof path !== 'string' || READ_ONLY_CODEX_ACTIONS.has(type)) continue
      edits.push({ path, added: 0, removed: 0 })
    }
  }

  return edits
}

/** Regroupe les événements bruts d'une conversation en blocs affichables. */
export function groupEvents(
  events: ReadonlyArray<AppEvent & { id?: number; createdAt?: string }>,
  initialTurnNumber = 0,
): StreamBlock[] {
  const blocks: StreamBlock[] = []
  const tools = new Map<string, Extract<EventBlock, { kind: 'tool' }>>()
  const testInventories = new Map<string, TestInventoryBlock>()
  let assistant: Extract<EventBlock, { kind: 'assistant' }> | null = null
  let lastReply: Extract<EventBlock, { kind: 'assistant' }> | null = null
  let turnNumber = initialTurnNumber
  let turnFooter: Extract<EventBlock, { kind: 'turn-footer' }> | null = null
  let turnFooterId: string | null = null
  let turnFiles = new Map<string, { added: number; removed: number }>()
  let asides: Array<SideQuestionBlock | ForkBlock> = []
  let turnStart: number | null = null
  let turnPrompt: Extract<EventBlock, { kind: 'turn-footer' }>['prompt'] | null = null

  function ensureTurnFooter() {
    turnFooter ??= {
      kind: 'turn-footer',
      id: turnFooterId ?? `turn-footer-${turnNumber}`,
      ...(turnPrompt ? { prompt: turnPrompt } : {}),
    }
    return turnFooter
  }

  function flushTurnFooter() {
    if (turnFooter !== null) blocks.push(turnFooter)
    turnFooter = null
    blocks.push(...asides)
    asides = []
  }

  function placeAboveWork(block: StreamBlock) {
    const start = turnStart
    const firstWork = start === null ? -1 : blocks.findIndex((item, index) => index >= start && WORK_KINDS.has(item.kind))
    blocks.splice(firstWork === -1 ? blocks.length : firstWork, 0, block)
  }

  function placeAside(aside: SideQuestionBlock | ForkBlock, duringTurn: boolean) {
    if (turnStart === null || !duringTurn) asides.push(aside)
    else placeAboveWork(aside)
  }

  const turnOpen = () => turnFooter?.status === undefined || turnFooter.status.state === 'running'

  events.forEach((event, index) => {
    const eventKey = event.id ?? index
    switch (event.type) {
      case 'session':
        break
      case 'user-message': {
        if (!event.steering) {
          flushTurnFooter()
          turnNumber += 1
          turnFooterId = null
          turnFiles = new Map()
          turnPrompt = event.kickoff ? null : { text: event.text, images: event.images, attachments: event.attachments ?? [] }
        }
        assistant = null
        lastReply = null
        const userBlock: Extract<EventBlock, { kind: 'user' }> = {
          kind: 'user',
          id: `user-${eventKey}`,
          text: event.text,
          images: event.images,
          attachments: event.attachments ?? [],
          ...(event.createdAt ? { createdAt: event.createdAt } : {}),
          ...(event.steering ? { steering: true } : {}),
          ...(event.queued ? { queued: true } : {}),
          ...(event.remote ? { remote: true } : {}),
          ...(event.kickoff ? { kickoff: true } : {}),
        }
        if (event.steering) {
          placeAboveWork(userBlock)
        } else {
          blocks.push(userBlock)
          turnStart = blocks.length
        }
        break
      }
      case 'reasoning-delta': {
        ensureTurnFooter().activity = 'thinking'
        assistant = null
        const previous = blocks.at(-1)
        if (previous?.kind === 'reasoning') previous.text += event.text
        else blocks.push({ kind: 'reasoning', id: `reasoning-${eventKey}`, text: event.text })
        break
      }
      case 'turn-phase':
        ensureTurnFooter().phase = event.phase
        break
      case 'background-task': {
        assistant = null
        if (turnFooter?.origin === 'agent') turnFooter.origin = 'background-task'
        const task = { status: event.status, summary: event.summary }
        const previous = blocks.at(-1)
        if (previous?.kind === 'background-task') previous.tasks.push(task)
        else blocks.push({ kind: 'background-task', id: `background-task-${eventKey}`, tasks: [task] })
        break
      }
      case 'text-delta':
        ensureTurnFooter().activity = 'writing'
        if (assistant === null) {
          assistant = {
            kind: 'assistant',
            id: `assistant-${eventKey}`,
            text: '',
            streaming: true,
          }
          blocks.push(assistant)
          lastReply = assistant
        }
        assistant.text += event.text
        assistant.streaming = true
        break
      case 'text-final':
        if (assistant === null) {
          assistant = {
            kind: 'assistant',
            id: `assistant-${eventKey}`,
            text: event.text,
            streaming: false,
          }
          blocks.push(assistant)
          lastReply = assistant
        } else {
          assistant.text = event.text
          assistant.streaming = false
        }
        assistant = null
        break
      case 'reply-superseded': {
        assistant = null
        if (lastReply !== null) lastReply.supersededReason = event.reason
        break
      }
      case 'tool-start': {
        assistant = null
        ensureTurnFooter().activity = 'tool'
        const tool: Extract<EventBlock, { kind: 'tool' }> = {
          kind: 'tool',
          id: `tool-${eventKey}-${event.toolId}`,
          toolId: event.toolId,
          toolName: event.toolName,
          input: event.input,
          images: [],
        }
        tools.set(event.toolId, tool)
        blocks.push(tool)
        const fileEdit = fileEditFromTool(event.toolName, event.input)
        const fileEdits = fileEdit !== null ? [fileEdit]
          : event.toolName === 'file_change' ? (toolDiff(tool) ?? []).map((file) => ({
            path: file.path,
            added: file.lines.filter((line) => line.kind === 'added').length,
            removed: file.lines.filter((line) => line.kind === 'removed').length,
          }))
          : shellApplyPatchEdits(event.toolName, event.input)
        if (fileEdits.length > 0) {
          for (const edit of fileEdits) {
            const existing = turnFiles.get(edit.path) ?? { added: 0, removed: 0 }
            turnFiles.set(edit.path, {
              added: existing.added + edit.added,
              removed: existing.removed + edit.removed,
            })
          }
          ensureTurnFooter().files = Array.from(turnFiles, ([path, delta]) => ({ path, ...delta }))
        }
        break
      }
      case 'tool-end': {
        assistant = null
        const tool = tools.get(event.toolId)
        if (tool !== undefined) {
          tool.output = event.output
          tool.images = event.images
          if (event.isError) tool.isError = true
        }
        break
      }
      case 'subtask-ref': {
        assistant = null
        const footer = ensureTurnFooter()
        footer.subtaskCount = (footer.subtaskCount ?? 0) + 1
        blocks.push({
          kind: 'subtask',
          id: `subtask-${eventKey}-${event.subtaskId}`,
          subtaskId: event.subtaskId,
          provider: event.provider,
          model: event.model,
          ...(event.label === undefined ? {} : { label: event.label }),
        })
        break
      }
      case 'side-question': {
        const duringTurn = event.duringTurn ?? turnOpen()
        placeAside({
          kind: 'side-question',
          id: `side-question-${event.questionId}`,
          questionId: event.questionId,
          question: event.question,
          answer: event.answer,
          ...(event.state === undefined ? {} : { state: event.state }),
          ...(duringTurn && turnStart !== null ? { duringTurn: true } : {}),
        }, duringTurn)
        break
      }
      case 'fork-ref':
        placeAside({
          kind: 'fork',
          id: `fork-${eventKey}`,
          role: event.role,
          conversationId: event.conversationId,
          label: event.label,
          branch: event.branch,
        }, turnOpen())
        break
      case 'debrief-ref':
        assistant = null
        blocks.push({
          kind: 'debrief',
          id: `debrief-${eventKey}-${event.debriefId}`,
          debriefId: event.debriefId,
          eventIdFrom: event.eventIdFrom,
          eventIdTo: event.eventIdTo,
          contentMd: event.contentMd,
          createdAt: event.createdAt,
        })
        break
      case 'session-summary-ref':
        assistant = null
        blocks.push({
          kind: 'session-summary',
          id: `session-summary-${eventKey}-${event.summaryId}`,
          summaryId: event.summaryId,
          eventIdFrom: event.eventIdFrom,
          eventIdTo: event.eventIdTo,
          contentMd: event.contentMd,
          createdAt: event.createdAt,
        })
        break
      case 'code-excerpt': {
        assistant = null
        const { type: _type, ...excerpt } = event
        blocks.push({ ...excerpt, kind: 'code-excerpt', id: `code-excerpt-${eventKey}-${event.excerptId}` })
        break
      }
      case 'html-document-ref':
      case 'document-ref':
        assistant = null
        blocks.push({
          kind: 'html-document',
          id: `html-document-${eventKey}-${event.documentId}`,
          documentId: event.documentId,
          title: event.title,
          ...(event.summary === undefined ? {} : { summary: event.summary }),
          ...(event.type === 'document-ref' ? {
            documentKind: event.kind,
            mimeType: event.mimeType,
            originalName: event.originalName,
          } : {}),
          sizeBytes: event.sizeBytes,
          createdAt: event.createdAt,
          expiresAt: event.expiresAt,
        })
        break
      case 'test-inventory-ref': {
        assistant = null
        const inventory: TestInventoryBlock = {
          kind: 'test-inventory',
          id: `test-inventory-${eventKey}-${event.inventoryId}`,
          inventoryId: event.inventoryId,
          scopes: event.scopes.map((scope) => ({
            ...scope,
            images: scope.images ?? [],
          })),
          createdAt: event.createdAt,
        }
        testInventories.set(event.inventoryId, inventory)
        blocks.push(inventory)
        break
      }
      case 'test-scope-started': {
        const inventory = testInventories.get(event.inventoryId)
        const scope = inventory?.scopes.find((item) => item.id === event.scopeId)
        if (scope) {
          scope.status = 'running'
          scope.subtaskId = event.subtaskId
          scope.evidenceMd = null
          scope.error = null
        }
        break
      }
      case 'test-scope-result': {
        const inventory = testInventories.get(event.inventoryId)
        const scope = inventory?.scopes.find((item) => item.id === event.scopeId)
        if (scope) {
          scope.status = event.status
          scope.evidenceMd = event.evidenceMd
          scope.images = event.images ?? []
          scope.error = event.error ?? null
        }
        break
      }
      case 'usage': {
        const footer = ensureTurnFooter()
        footer.usage = {
          inputTokens: (footer.usage?.inputTokens ?? 0) + event.inputTokens,
          outputTokens: (footer.usage?.outputTokens ?? 0) + event.outputTokens,
        }
        break
      }
      case 'turn-timing': {
        // Un tour ouvert par l'agent lui-même n'a pas de message utilisateur
        // pour clore le tour précédent.
        if (event.phase === 'started' && turnFooter?.status && turnFooter.status.state !== 'running') {
          flushTurnFooter()
          turnStart = blocks.length
          assistant = null
          turnFooterId = `turn-footer-${turnNumber}-${eventKey}`
          turnFiles = new Map()
          turnPrompt = null
          ensureTurnFooter().origin = 'agent'
        }
        const footer = ensureTurnFooter()
        footer.timing = {
          startedAt: event.startedAt,
          ...(event.firstResponseAt === undefined
            ? {}
            : { firstResponseAt: event.firstResponseAt }),
          ...(event.completedAt === undefined
            ? {}
            : { completedAt: event.completedAt }),
        }
        break
      }
      case 'status':
        ensureTurnFooter().status = event
        if (event.state !== 'running') assistant = null
        break
    }
  })

  flushTurnFooter()
  return blocks
}
