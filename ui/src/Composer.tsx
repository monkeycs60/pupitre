import { openVoiceSetup } from './voiceCall'
import { Icon } from './Icon'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { track } from './analytics'
import type {
  ChangeEvent,
  ClipboardEvent,
  DragEvent,
  FormEvent,
  KeyboardEvent,
  ReactNode,
} from 'react'
import {
  ApiError,
  cancelConversation,
  createConversation,
  continueInNewConversation,
  forkConversation,
  getSettings,
  importMediaPath,
  listProjectSentMessages,
  sendMessage,
  uploadMedia,
} from './api'
import { withSlowNotice } from './slowNotice'
import { restartApp, sidecarResponds } from './appRestart'
import { buildCreateConversationInput } from './conversationDraft'
import { buildTodoInput } from './todoDraft'
import { createTodo, updateTodo, type TodoFinish, type TodoItem } from './todos'
import { QuickTodo } from './QuickTodo'
import { TodoFinishMenu } from './TodoFinishMenu'
import { ConfigPanel, type ConversationConfig } from './ConfigPanel'
import { ProviderMark } from './ProviderMark'
import { COMPOSER_TOOLS, ComposerPalette, conversationMention, paletteTrigger, useComposerPaletteItems } from './ComposerPalette'
import { ComposerHighlights } from './ComposerHighlights'
import { ComposerBandSlot } from './ContextGauge'
import { useKnownSkillInvocations } from './useKnownSkillInvocations'
import { composerSegments, hasComposerToken } from './composerTokens'
import type { ComposerAction, ComposerPaletteTrigger, ComposerSlashItem, ComposerToolItem } from './ComposerPalette'
import type { Attachment, Conversation, ConversationContinuation, ConversationReference, Project, Provider, QuotaSnapshot, SkillSummary } from './types'
import { PROVIDER_DEFAULTS, requiresLaunchConfirmation } from './modelOptions'
import { LaunchConfirmModal } from './LaunchConfirmModal'
import { mediaUrl } from './transport'
import { invoke } from '@tauri-apps/api/core'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { parseContinueDirective } from './continueDirective'
import { insertPaths } from './droppedPaths'
import { askSideQuestion } from './sideQuestions'
import { parseSlashDirective, SLASH_DIRECTIVE_KINDS } from './slashDirective'
import { canBrowseOlder, sentMessages, stepHistory, type HistoryBrowse, type HistoryEntry } from './composerHistory'

interface ComposerProps {
  /** Mode tâche d'une nouvelle conversation : le même formulaire alimente la
   *  pile du projet au lieu d'ouvrir un fil. */
  todoMode?: boolean
  onTodoModeChange?: (todoMode: boolean) => void
  onTodoCreated?: (todo: TodoItem) => void
  /** Tâche rechargée dans le composer : l'envoi la remplace au lieu d'en empiler une. */
  editingTodoId?: string | null
  initialFinish?: TodoFinish
  conversationId: string | null
  project: Project
  quotas: QuotaSnapshot
  isRunning: boolean
  onConversationCreated: (conversation: Conversation) => void
  onMessageSent?: () => void
  message: string
  onMessageChange: (message: string) => void
  focusRequest: number
  /** Incrémenté par le panneau d'actions d'une réponse : envoie le message tel qu'il est. */
  sendRequest?: number
  /** Libellé provider · modèle · effort de la conversation ouverte (en-tête du
   *  composer, comme la maquette). Null pour une nouvelle conversation : dérivé
   *  de la config choisie. */
  providerLabel?: string | null
  provider?: Provider | null
  initialConfig?: Partial<ConversationConfig>
  initialAttachments?: Attachment[]
  ticketId?: string | null
  continuation?: ConversationContinuation | null
  originType?: 'sentry' | 'problem' | null
  originKey?: string | null
  problemPlanIndex?: number | null
  problemIds?: string[]
  problemPlanIndices?: Record<string, number[]>
  missionTitle?: string
  /** Actions `/` du popover (résumé, test, review) : exécutées par le parent,
   *  qui tient les callbacks de revue et d'ouverture du code. */
  onAction?: (action: ComposerAction) => void | Promise<void>
  onImageOpen?: (src: string, alt: string) => void
  contextGauge?: ReactNode
  /** Messages déjà envoyés dans la conversation, du plus ancien au plus récent :
   *  les flèches haut et bas les rappellent dans le champ. Une nouvelle
   *  conversation rappelle ceux du projet. */
  history?: readonly HistoryEntry[]
}

interface UploadedAttachment {
  id: string
  attachment: Attachment
}

const IMAGE_EXTENSIONS = new Set(['.gif', '.jpeg', '.jpg', '.png', '.svg', '.webp'])
const COMPOSER_MIN_HEIGHT = 54
const COMPOSER_MAX_HEIGHT = 200

const COMPOSER_TOOL_LABELS = COMPOSER_TOOLS.map((tool) => tool.label)

function resizeComposerTextarea(area: HTMLTextAreaElement) {
  area.style.height = 'auto'
  area.style.height = `${Math.max(COMPOSER_MIN_HEIGHT, Math.min(area.scrollHeight, COMPOSER_MAX_HEIGHT))}px`
  area.style.overflowY = area.scrollHeight > COMPOSER_MAX_HEIGHT ? 'auto' : 'hidden'
}

function imageMimeFromName(name: string): string | null {
  const extension = name.slice(name.lastIndexOf('.')).toLowerCase()
  switch (extension) {
    case '.gif': return 'image/gif'
    case '.jpeg':
    case '.jpg': return 'image/jpeg'
    case '.svg': return 'image/svg+xml'
    case '.webp': return 'image/webp'
    case '.png': return 'image/png'
    default: return null
  }
}

function isImageFile(file: File, itemType = ''): boolean {
  if (file.type.startsWith('image/') || itemType.startsWith('image/')) return true
  const extension = file.name.slice(file.name.lastIndexOf('.')).toLowerCase()
  return IMAGE_EXTENSIONS.has(extension)
}

function filesFromTransfer(dataTransfer: DataTransfer): File[] {
  const itemCandidates: Array<{ file: File; itemType?: string }> = []
  for (const item of Array.from(dataTransfer.items)) {
    if (item.kind !== 'file') continue
    const file = item.getAsFile()
    if (file !== null) itemCandidates.push({ file, itemType: item.type })
  }

  const candidates: Array<{ file: File; itemType?: string }> = itemCandidates.length > 0
    ? itemCandidates
    : Array.from(dataTransfer.files).map((file) => ({ file }))

  const seen = new Set<string>()
  return candidates.flatMap(({ file, itemType }) => {
    const key = `${file.name}:${file.size}:${file.lastModified}:${file.type || itemType || 'image'}`
    if (seen.has(key)) return []
    seen.add(key)
    return [file]
  })
}

function imageFilesFromTransfer(dataTransfer: DataTransfer): File[] {
  return filesFromTransfer(dataTransfer).filter((file) => isImageFile(file))
}

function isImageAttachment(attachment: Attachment): boolean {
  return attachment.mimeType.startsWith('image/')
    || imageMimeFromName(attachment.originalName) !== null
}

function hasTauriRuntime(): boolean {
  return typeof window !== 'undefined'
    && ('__TAURI_INTERNALS__' in window || '__TAURI__' in window)
}

function uploadableImage(file: File): Blob {
  if (file.type.startsWith('image/')) return file
  const mime = imageMimeFromName(file.name)
  return mime === null ? file : file.slice(0, file.size, mime)
}

function imageExtensionFromMime(mime: string): string {
  switch (mime) {
    case 'image/gif': return 'gif'
    case 'image/jpeg': return 'jpg'
    case 'image/svg+xml': return 'svg'
    case 'image/webp': return 'webp'
    default: return 'png'
  }
}

interface NativeClipboardImage {
  mime_type: string
  data: number[]
}

async function readNativeClipboardImages(): Promise<File[]> {
  if (!hasTauriRuntime()) return []

  try {
    const image = await invoke<NativeClipboardImage | null>('read_clipboard_image')
    if (image === null || image.data.length === 0) return []

    return [new File(
      [new Uint8Array(image.data)],
      `capture-${crypto.randomUUID()}.${imageExtensionFromMime(image.mime_type)}`,
      { type: image.mime_type },
    )]
  } catch {
    // Le runtime peut ne pas avoir de lecteur de presse-papiers natif installé.
    return []
  }
}

async function readClipboardImages(): Promise<File[]> {
  if (typeof navigator.clipboard?.read === 'function') {
    try {
      const clipboardItems = await navigator.clipboard.read()
      const files: File[] = []
      for (const item of clipboardItems) {
        const mime = item.types.find((type) => type.startsWith('image/'))
        if (mime === undefined) continue
        const blob = await item.getType(mime)
        files.push(new File(
          [blob],
          `capture-${crypto.randomUUID()}.${imageExtensionFromMime(mime)}`,
          { type: mime },
        ))
      }
      if (files.length > 0) return files
    } catch {
      // La WebView peut refuser la lecture du presse-papiers sans permission.
      // Le lecteur natif prend le relais dans ce cas.
    }
  }

  return readNativeClipboardImages()
}

const SLOW_CREATION_MESSAGE = 'La création prend plus de 10 s, mais le sidecar répond : la conversation devrait s’ouvrir.'
const SLOW_SEND_MESSAGE = 'L’envoi prend plus de 10 s, mais le sidecar répond : le message devrait partir.'

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Une erreur est survenue.'
}

export function providerCanSteer(provider: Provider | null | undefined): boolean {
  return provider === 'codex' || provider === 'claude' || provider === 'reasonix'
}

export function Composer({
  conversationId,
  project,
  quotas,
  isRunning,
  onConversationCreated,
  onMessageSent,
  todoMode = false,
  onTodoModeChange,
  onTodoCreated,
  editingTodoId = null,
  initialFinish = 'none',
  message,
  onMessageChange,
  focusRequest,
  sendRequest = 0,
  providerLabel = null,
  provider = null,
  initialConfig,
  initialAttachments = [],
  ticketId = null,
  continuation = null,
  originType = null,
  originKey = null,
  problemPlanIndex = null,
  problemIds,
  problemPlanIndices,
  missionTitle,
  onAction,
  onImageOpen,
  contextGauge,
  history = [],
}: ComposerProps) {
  const isNewConversation = conversationId === null
  const [config, setConfig] = useState<ConversationConfig>({
    presetId: null,
    provider: 'claude',
    model: PROVIDER_DEFAULTS.claude.model,
    effort: PROVIDER_DEFAULTS.claude.effort,
    speed: 'standard',
    permissionMode: null,
    ...initialConfig,
  })
  const [attachments, setAttachments] = useState<UploadedAttachment[]>(() =>
    initialAttachments.map((attachment) => ({ id: crypto.randomUUID(), attachment })),
  )
  const [pendingUploads, setPendingUploads] = useState(0)
  const [isDragActive, setIsDragActive] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isCancelling, setIsCancelling] = useState(false)
  const [confirmingLaunch, setConfirmingLaunch] = useState(false)
  const [configReady, setConfigReady] = useState(!isNewConversation)
  const [finish, setFinish] = useState<TodoFinish>(initialFinish)
  const isTodoMode = isNewConversation && todoMode && onTodoModeChange !== undefined
  const [toast, setToast] = useState<string | null>(null)
  const [queuedContinueFor, setQueuedContinueFor] = useState<string | null>(null)
  if (queuedContinueFor !== null && (!isRunning || queuedContinueFor !== conversationId)) setQueuedContinueFor(null)
  const [sidecarStalled, setSidecarStalled] = useState<'stalled' | 'restarting' | null>(null)
  const restartingSidecarRef = useRef(false)
  const [trigger, setTrigger] = useState<ComposerPaletteTrigger | null>(null)
  const [paletteIndex, setPaletteIndex] = useState(0)
  /** Échap sur un token : le popover reste fermé tant que ce `$`/`/` vit. */
  const dismissedAnchorRef = useRef<number | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const importPathsRef = useRef<(paths: string[]) => void>(() => {})
  const messageRef = useRef(message)
  messageRef.current = message
  const historyBrowseRef = useRef<{ scope: string; browse: HistoryBrowse; entries: readonly HistoryEntry[] } | null>(null)
  const canSteer = conversationId !== null && isRunning && providerCanSteer(provider)
  const continuesElsewhere = parseContinueDirective(message) !== null
  const slash = isTodoMode ? null : parseSlashDirective(message)
  const canSubmit =
    (message.trim().length > 0 || attachments.length > 0) &&
    pendingUploads === 0 &&
    !isSubmitting &&
    (!isRunning || canSteer) &&
    configReady
  const paletteItems = useComposerPaletteItems(trigger, project.id, conversationId, provider)
  const knownSkills = useKnownSkillInvocations(project.id, message.includes('$'))
  const tokenSegments = useMemo(() => composerSegments(message, {
    skills: knownSkills,
    tools: COMPOSER_TOOL_LABELS,
    directives: SLASH_DIRECTIVE_KINDS,
    actionPending: trigger?.mode === 'actions',
  }), [message, knownSkills, trigger?.mode])

  useLayoutEffect(() => {
    const area = textareaRef.current
    if (area !== null) resizeComposerTextarea(area)
  }, [message])

  useEffect(() => {
    const area = textareaRef.current
    if (area === null || document.activeElement !== area) return
    area.setSelectionRange(area.value.length, area.value.length)
    area.scrollTop = area.scrollHeight
  }, [focusRequest])

  useEffect(() => {
    if (sendRequest > 0) void handleSubmit()
  }, [sendRequest])

  function syncPaletteTrigger(value: string, cursor: number) {
    const next = paletteTrigger(value, cursor)
    if (next === null) {
      dismissedAnchorRef.current = null
      setTrigger(null)
      return
    }
    if (dismissedAnchorRef.current === next.anchor) {
      setTrigger(null)
      return
    }
    if (trigger === null || trigger.anchor !== next.anchor || trigger.mode !== next.mode) {
      setPaletteIndex(0)
    }
    setTrigger(next)
  }

  function handleCaretSync() {
    const area = textareaRef.current
    if (area !== null) syncPaletteTrigger(message, area.selectionStart)
  }

  function handleSkillPick(skill: SkillSummary) {
    if (trigger === null) return
    const cursor = textareaRef.current?.selectionStart ?? message.length
    const inserted = `$${skill.invocation} `
    onMessageChange(`${message.slice(0, trigger.anchor)}${inserted}${message.slice(cursor)}`)
    setTrigger(null)
    dismissedAnchorRef.current = null
    const caret = trigger.anchor + inserted.length
    requestAnimationFrame(() => {
      const area = textareaRef.current
      if (area !== null) {
        area.focus()
        area.setSelectionRange(caret, caret)
      }
    })
  }

  function handleToolPick(tool: ComposerToolItem) {
    insertMention(`@${tool.label} `)
  }

  function handleConversationPick(conversation: ConversationReference) {
    insertMention(`${conversationMention(conversation.title)} `)
  }

  function insertMention(inserted: string) {
    if (trigger === null) return
    const cursor = textareaRef.current?.selectionStart ?? message.length
    onMessageChange(`${message.slice(0, trigger.anchor)}${inserted}${message.slice(cursor)}`)
    setTrigger(null)
    dismissedAnchorRef.current = null
    focusAt(trigger.anchor + inserted.length)
  }

  function focusAt(caret: number) {
    requestAnimationFrame(() => {
      const area = textareaRef.current
      if (area !== null) {
        area.focus()
        area.setSelectionRange(caret, caret)
      }
    })
  }

  function handlePaletteAction(action: ComposerSlashItem) {
    if (trigger === null) return
    if (action === 'btw' || action === 'fork') {
      insertMention(`/${action} `)
      return
    }
    const cursor = textareaRef.current?.selectionStart ?? message.length
    onMessageChange(`${message.slice(0, trigger.anchor)}${message.slice(cursor)}`)
    setTrigger(null)
    dismissedAnchorRef.current = null
    void onAction?.(action)
  }

  async function importFiles(files: File[]) {
    if (files.length === 0 || (isRunning && !canSteer)) return

    setToast(null)
    setPendingUploads((current) => current + files.length)

    const results = await Promise.allSettled(
      files.map((file) => uploadMedia(uploadableImage(file), file.name)),
    )
    const uploaded = results.flatMap((result) =>
      result.status === 'fulfilled'
        ? [{ id: crypto.randomUUID(), attachment: result.value }]
        : [],
    )

    if (uploaded.length > 0) {
      setAttachments((current) => [...current, ...uploaded])
    }
    if (uploaded.length !== files.length) {
      setToast('Impossible de téléverser une pièce jointe.')
    }
    setPendingUploads((current) => current - files.length)
  }

  async function addDroppedPaths(paths: string[]) {
    const settings = await getSettings().catch(() => null)
    if (settings?.droppedFilePaths !== true) return
    const area = textareaRef.current
    const current = messageRef.current
    const caret = area !== null && document.activeElement === area ? area.selectionStart : current.length
    const next = insertPaths(current, caret, paths)
    onMessageChange(next.message)
    focusAt(next.caret)
  }

  async function importPaths(paths: string[]) {
    if (paths.length === 0 || (isRunning && !canSteer)) return

    void addDroppedPaths(paths)
    setToast(null)
    setPendingUploads((current) => current + paths.length)
    const results = await Promise.allSettled(paths.map(importMediaPath))
    const uploaded = results.flatMap((result) =>
      result.status === 'fulfilled'
        ? [{ id: crypto.randomUUID(), attachment: result.value }]
        : [],
    )
    if (uploaded.length > 0) {
      setAttachments((current) => [...current, ...uploaded])
    }
    if (uploaded.length !== paths.length) {
      const rejected = results.find((result) => result.status === 'rejected')
      const reason = rejected?.status === 'rejected' ? errorMessage(rejected.reason) : null
      setToast(reason === null
        ? 'Impossible d’importer un ou plusieurs fichiers.'
        : `Impossible d’importer un ou plusieurs fichiers : ${reason}`)
    }
    setPendingUploads((current) => current - paths.length)
  }

  async function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const hasImageItem = Array.from(event.clipboardData.items)
      .some((item) => item.type.startsWith('image/'))
    const imageFiles = imageFilesFromTransfer(event.clipboardData)
    if (hasImageItem) event.preventDefault()
    const clipboardImages = imageFiles.length > 0 ? imageFiles : await readClipboardImages()
    if (clipboardImages.length === 0) return

    event.preventDefault()
    await importFiles(clipboardImages)
  }

  function handleDragEnter(event: DragEvent<HTMLFormElement>) {
    if ((isRunning && !canSteer) || filesFromTransfer(event.dataTransfer).length === 0) return
    event.preventDefault()
    setIsDragActive(true)
  }

  function handleDragOver(event: DragEvent<HTMLFormElement>) {
    if ((isRunning && !canSteer) || filesFromTransfer(event.dataTransfer).length === 0) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    setIsDragActive(true)
  }

  function handleDragLeave(event: DragEvent<HTMLFormElement>) {
    const nextTarget = event.relatedTarget
    if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) return
    setIsDragActive(false)
  }

  async function handleDrop(event: DragEvent<HTMLFormElement>) {
    event.preventDefault()
    setIsDragActive(false)
    if (isRunning && !canSteer) return

    const droppedFiles = Array.from(event.dataTransfer.files)
    await importFiles(droppedFiles)
  }

  async function handleFileInputChange(event: ChangeEvent<HTMLInputElement>) {
    const selectedFiles = Array.from(event.target.files ?? [])
    event.target.value = ''
    await importFiles(selectedFiles)
  }

  importPathsRef.current = importPaths

  useEffect(() => {
    if (!hasTauriRuntime()) return

    let disposed = false
    let unlisten: (() => void) | undefined
    void getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type === 'enter' || event.payload.type === 'over') {
        setIsDragActive(true)
        return
      }
      if (event.payload.type === 'leave') {
        setIsDragActive(false)
        return
      }
      setIsDragActive(false)
      void importPathsRef.current(event.payload.paths)
    }).then((cleanup) => {
      if (disposed) cleanup()
      else unlisten = cleanup
    }).catch(() => {
      // Le runtime navigateur n'expose pas l'événement Tauri en mode dev web.
    })

    return () => {
      disposed = true
      unlisten?.()
    }
  }, [])

  function watchSidecar<T>(pending: Promise<T>, slowMessage: string): Promise<T> {
    let settled = false
    return withSlowNotice(pending, () => void sidecarResponds().then((responds) => {
      if (settled) return
      if (responds) setToast(slowMessage)
      else setSidecarStalled('stalled')
    })).finally(() => { settled = true })
  }

  async function launchFork(sourceId: string, instruction: string) {
    track('composer.fork')
    setIsSubmitting(true)
    setToast(null)
    const attachmentInputs = attachments.map((item) => item.attachment)
    try {
      await forkConversation(sourceId, {
        message: instruction,
        images: attachmentInputs.filter(isImageAttachment).map((attachment) => attachment.name),
        attachments: attachmentInputs,
      })
      onMessageChange('')
      setAttachments([])
    } catch (error: unknown) {
      setToast(errorMessage(error))
    } finally {
      setIsSubmitting(false)
    }
  }

  const [launchTick, setLaunchTick] = useState(0)

  async function handleSubmit(event?: FormEvent<HTMLFormElement>, launchConfirmed = false) {
    event?.preventDefault()
    const trimmedMessage = message.trim()
    if ((!trimmedMessage && attachments.length === 0) || !canSubmit) return
    historyBrowseRef.current = null
    setLaunchTick((tick) => tick + 1)
    if (slash !== null) {
      if (conversationId === null || provider !== 'claude') {
        setToast(`/${slash.kind} demande une conversation Claude déjà commencée.`)
      } else if (slash.text === '') {
        setToast(slash.kind === 'btw' ? 'Ajoute ta question après /btw.' : 'Ajoute ta consigne après /fork.')
      } else if (slash.kind === 'btw') {
        track('composer.btw')
        setToast(null)
        onMessageChange('')
        void askSideQuestion(conversationId, slash.text, isRunning)
      } else {
        await launchFork(conversationId, slash.text)
      }
      return
    }
    track('composer.send', { nouvelle: isNewConversation })
    if (isNewConversation && !launchConfirmed && requiresLaunchConfirmation(config.model)) {
      setConfirmingLaunch(true)
      return
    }

    setIsSubmitting(true)
    setToast(null)
    const attachmentInputs = attachments.map((item) => item.attachment)
    const imageNames = attachmentInputs
      .filter(isImageAttachment)
      .map((attachment) => attachment.name)

    try {
      if (isTodoMode) {
        const input = buildTodoInput(config, { message: trimmedMessage, ticketId, finish, attachments: attachmentInputs })
        const todo = editingTodoId
          ? await updateTodo(editingTodoId, { ...input, title: input.message.split('\n').map((line) => line.trim()).find(Boolean)?.slice(0, 80) })
          : await createTodo(project.id, { ...input, status: 'backlog' })
        onMessageChange('')
        setAttachments([])
        setToast(null)
        onTodoCreated?.(todo)
      } else if (conversationId === null) {
        const conversation = await watchSidecar(createConversation(buildCreateConversationInput({
          projectId: project.id,
          ...config,
          ticketId,
          continuedFrom: continuation?.id ?? null,
          originType,
          originKey,
          problemPlanIndex,
          problemIds,
          problemPlanIndices,
          missionTitle,
          message: trimmedMessage,
          images: imageNames,
          attachments: attachmentInputs,
        })), SLOW_CREATION_MESSAGE)
        setToast(null)
        setSidecarStalled(null)
        onConversationCreated(conversation)
      } else {
        const continuation = parseContinueDirective(trimmedMessage)
        if (continuation) {
          const { delivery } = await continueInNewConversation(conversationId, {
            instruction: continuation.instruction,
            images: imageNames,
            attachments: attachmentInputs,
          })
          setQueuedContinueFor(delivery === 'queued' ? conversationId : null)
          onMessageChange('')
          setAttachments([])
          return
        }
        await watchSidecar(sendMessage(conversationId, {
          message: trimmedMessage,
          images: imageNames,
          attachments: attachmentInputs,
        }), SLOW_SEND_MESSAGE)
        setToast(null)
        setSidecarStalled(null)
        onMessageChange('')
        setAttachments([])
        onMessageSent?.()
      }
    } catch (error: unknown) {
      if (restartingSidecarRef.current) return
      setSidecarStalled(null)
      if (error instanceof ApiError && error.status === 409) {
        setToast('un tour est déjà en cours')
      } else {
        setToast(errorMessage(error))
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // WebKitGTK ouvre son sélecteur d'emoji natif sur Ctrl+; et Ctrl+. — ce
    // raccourci est réservé à la dictée vocale, on le neutralise ici.
    if (event.ctrlKey && (event.key === ';' || event.key === '.' || event.key === ':')) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (trigger !== null) {
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setPaletteIndex((current) => paletteItems.count ? (current + 1) % paletteItems.count : 0)
        return
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        setPaletteIndex((current) => paletteItems.count ? (current - 1 + paletteItems.count) % paletteItems.count : 0)
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        dismissedAnchorRef.current = trigger.anchor
        setTrigger(null)
        return
      }
      if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey && paletteItems.count > 0) {
        event.preventDefault()
        const index = Math.min(paletteIndex, paletteItems.count - 1)
        if (trigger.mode === 'skills') handleSkillPick(paletteItems.skills[index]!)
        else if (trigger.mode === 'tools') {
          if (index < paletteItems.tools.length) handleToolPick(paletteItems.tools[index]!)
          else handleConversationPick(paletteItems.conversations[index - paletteItems.tools.length]!)
        }
        else handlePaletteAction(paletteItems.actions[index]!.id)
        return
      }
    }
    if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && recallHistory(event)) return
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) {
      return
    }

    event.preventDefault()
    void handleSubmit()
  }

  function recallHistory(event: KeyboardEvent<HTMLTextAreaElement>): boolean {
    const area = event.currentTarget
    if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return false
    if (area.selectionStart !== area.selectionEnd) return false
    const older = event.key === 'ArrowUp'
    const scope = conversationId ?? `project:${project.id}`
    const session = historyBrowseRef.current?.scope === scope ? historyBrowseRef.current : null
    const current: HistoryEntry = { text: area.value, attachments: attachments.map((item) => item.attachment) }
    if (session === null && conversationId === null) {
      if (!older || !canBrowseOlder(null, current.text, area.selectionStart)) return false
      event.preventDefault()
      void listProjectSentMessages(project.id).then((events) => {
        if (historyBrowseRef.current !== null || messageRef.current !== current.text) return
        applyHistoryStep(area, scope, sentMessages(events), null, current, true)
      }).catch(() => undefined)
      return true
    }
    if (!applyHistoryStep(area, scope, session?.entries ?? history, session?.browse ?? null, current, older)) return false
    event.preventDefault()
    return true
  }

  function applyHistoryStep(
    area: HTMLTextAreaElement,
    scope: string,
    entries: readonly HistoryEntry[],
    browse: HistoryBrowse | null,
    current: HistoryEntry,
    older: boolean,
  ): boolean {
    const step = stepHistory(entries, browse, older ? 'older' : 'newer', current, area.selectionStart)
    if (step === null) return false
    historyBrowseRef.current = step.browse === null ? null : { scope, browse: step.browse, entries }
    onMessageChange(step.entry.text)
    setAttachments(step.entry.attachments.map((attachment) => ({ id: crypto.randomUUID(), attachment })))
    const caret = older ? 0 : step.entry.text.length
    requestAnimationFrame(() => {
      area.setSelectionRange(caret, caret)
      area.scrollTop = older ? 0 : area.scrollHeight
    })
    return true
  }

  async function handleCancel() {
    if (conversationId === null || isCancelling) return

    setIsCancelling(true)
    setToast(null)
    try {
      await cancelConversation(conversationId)
    } catch (error: unknown) {
      setToast(errorMessage(error))
    } finally {
      setIsCancelling(false)
    }
  }

  const composerModel = isNewConversation ? null : providerLabel
  const [bandSlot, setBandSlot] = useState<HTMLDivElement | null>(null)
  const inputLocked = isRunning && !canSteer
  const showHints = message === '' && !isTodoMode && conversationId !== null && !inputLocked
  const placeholder = inputLocked ? null
    : isTodoMode ? (editingTodoId ? 'Modifie la tâche : la première ligne sert de titre' : 'Décris la tâche à empiler : la première ligne sert de titre')
    : canSteer ? 'L’agent travaille. Oriente-le sans l’arrêter : ta consigne lui arrive à sa prochaine étape.'
    : isNewConversation ? 'Décris la tâche, ou tape $ pour un skill, @ pour un outil…'
    : 'Réponds, ou lance la suite…'
  const sendLabel = isSubmitting
    ? isTodoMode ? (editingTodoId ? 'Enregistrement…' : 'Ajout…') : isNewConversation ? 'Création…' : 'Envoi…'
    : isTodoMode ? (editingTodoId ? 'Enregistrer' : 'Empiler')
    : slash !== null ? (slash.kind === 'btw' ? 'Demander à part avec /btw' : 'Copier la conversation avec /fork')
    : canSteer ? (continuesElsewhere ? 'Mettre en file' : 'Orienter')
    : 'Envoyer'
  const sendText = isSubmitting ? null
    : slash !== null ? `/${slash.kind}`
    : isTodoMode || canSteer ? sendLabel
    : null

  async function handleSidecarRestart() {
    setSidecarStalled('restarting')
    restartingSidecarRef.current = true
    try {
      await restartApp()
    } catch (error: unknown) {
      restartingSidecarRef.current = false
      setSidecarStalled('stalled')
      setToast(errorMessage(error))
    }
  }

  return (
    <div className="composer-area">
      {sidecarStalled !== null && toast === null ? (
        <div className="composer-toast is-stalled" role="alert">
          <span>
            Le sidecar ne répond plus depuis 10 s. Le relancer interrompt les tours en cours.
          </span>
          <button
            type="button"
            className="composer-toast-action"
            onClick={() => void handleSidecarRestart()}
            disabled={sidecarStalled === 'restarting'}
          >
            {sidecarStalled === 'restarting' ? 'Relance…' : 'Relancer le sidecar'}
          </button>
        </div>
      ) : null}
      {queuedContinueFor !== null && toast === null ? (
        <div className="composer-toast is-info" role="status">
          <span>@continue en file : à la fin du tour, l’agent rédige le brief puis ouvre la suite.</span>
        </div>
      ) : null}
      {toast !== null ? (
        <div className="composer-toast" role="alert">
          <span>{toast}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Fermer la notification"
          >
            ×
          </button>
        </div>
      ) : null}

      <form
        className={`composer${isDragActive ? ' is-drag-active' : ''}${isTodoMode ? ' is-todo' : ''}`}
        onSubmit={(event) => void handleSubmit(event)}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={(event) => void handleDrop(event)}
      >
        {launchTick > 0 ? <span className="composer-launch" key={launchTick} aria-hidden="true" /> : null}
        <div ref={setBandSlot} className="composer-band-slot" />
        {trigger !== null ? (
          <ComposerPalette
            trigger={trigger}
            items={paletteItems}
            selectedIndex={Math.min(paletteIndex, Math.max(0, paletteItems.count - 1))}
            onSelectedIndexChange={setPaletteIndex}
            onSkillPick={handleSkillPick}
            onToolPick={handleToolPick}
            onConversationPick={handleConversationPick}
            onAction={handlePaletteAction}
            hasConversation={conversationId !== null}
          />
        ) : null}
        <div className="composer-body">
          {isNewConversation && onTodoModeChange ? (
            <div className="composer-topbar">
              {isTodoMode ? <TodoFinishMenu value={finish} onChange={setFinish} /> : null}
              <div className="composer-mode" role="group" aria-label="Destination du message">
                <button type="button" className={!todoMode ? 'is-active' : ''} aria-pressed={!todoMode} onClick={() => onTodoModeChange(false)}>
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" /></svg>
                  Conversation
                </button>
                <button type="button" className={todoMode ? 'is-active' : ''} aria-pressed={todoMode} onClick={() => onTodoModeChange(true)}>
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m2.5 4 1.2 1.2L6 2.9M8 4h5.5M2.5 8.3l1.2 1.2L6 7.2M8 8.3h5.5M2.5 12.6l1.2 1.2L6 11.5M8 12.6h5.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  Tâche
                </button>
              </div>
            </div>
          ) : null}
          {attachments.length > 0 || pendingUploads > 0 ? (
            <div className="composer-attachments" aria-label="Pièces jointes">
              {attachments.map(({ id, attachment }) => (
                isImageAttachment(attachment) ? (
                  <div className="composer-image" key={id}>
                    <button
                      type="button"
                      className="composer-image-preview"
                      onClick={() => onImageOpen?.(mediaUrl(attachment.name), attachment.originalName)}
                      aria-label={`Agrandir ${attachment.originalName}`}
                    >
                      <img src={mediaUrl(attachment.name)} alt="" />
                    </button>
                    <button
                      type="button"
                      className="composer-image-remove"
                      onClick={() => setAttachments((current) => current.filter((item) => item.id !== id))}
                      aria-label={`Retirer ${attachment.originalName}`}
                      title="Retirer la pièce jointe"
                    >
                      ×
                    </button>
                  </div>
                ) : (
                  <div className="composer-file" key={id}>
                    <span className="composer-file-kind" aria-hidden="true">
                      {attachment.originalName.split('.').pop()?.toUpperCase() ?? 'FICHIER'}
                    </span>
                    <span className="composer-file-name" title={attachment.originalName}>
                      {attachment.originalName}
                    </span>
                    <button
                      type="button"
                      onClick={() => setAttachments((current) => current.filter((item) => item.id !== id))}
                      aria-label={`Retirer ${attachment.originalName}`}
                      title="Retirer la pièce jointe"
                    >
                      ×
                    </button>
                  </div>
                )
              ))}
              {pendingUploads > 0 ? (
                <span className="composer-uploading">Import en cours…</span>
              ) : null}
            </div>
          ) : null}

          <div className="composer-input-wrap">
            {hasComposerToken(tokenSegments) ? <ComposerHighlights segments={tokenSegments} textareaRef={textareaRef} /> : null}
            <textarea
              key={`composer-message-${focusRequest}`}
              ref={textareaRef}
              value={message}
              onChange={(event) => {
                historyBrowseRef.current = null
                onMessageChange(event.target.value)
                syncPaletteTrigger(event.target.value, event.target.selectionStart)
              }}
              onKeyDown={handleKeyDown}
              onKeyUp={(event) => {
                if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) handleCaretSync()
              }}
              onClick={handleCaretSync}
              onBlur={() => setTrigger(null)}
              onPaste={(event) => void handlePaste(event)}
              placeholder={inputLocked ? 'tour en cours…' : ''}
              aria-label="Message"
              rows={2}
              disabled={inputLocked}
              autoFocus={isNewConversation || focusRequest > 0}
            />
            {message === '' && placeholder !== null ? (
              <div className="composer-placeholder" aria-hidden="true">{placeholder}</div>
            ) : null}
          </div>

          {isDragActive ? (
            <div className="composer-drop-hint" aria-live="polite">
              Déposez vos fichiers ici
            </div>
          ) : null}

          <div className="composer-actions">
            <div className="composer-tools">
              {isNewConversation ? (
                <ConfigPanel
                  project={project}
                  quotas={quotas}
                  config={config}
                  memoryKey={project.id}
                  applyProjectDefault={initialConfig?.provider === undefined}
                  includeNestedRepositories={!isTodoMode}
                  onConfigChange={setConfig}
                  onReady={setConfigReady}
                  inheritedBranch={continuation?.branchLabel ?? null}
                />
              ) : null}
              <input
                ref={fileInputRef}
                className="composer-file-input"
                type="file"
                accept="image/*,.csv,.doc,.docx,.json,.md,.pdf,.txt,.xls,.xlsx,.xml,.zip"
                multiple
                onChange={(event) => void handleFileInputChange(event)}
                tabIndex={-1}
              />
              <button
                type="button"
                className="composer-icon-button"
                onClick={() => fileInputRef.current?.click()}
                disabled={inputLocked || pendingUploads > 0 || isSubmitting}
                title="Joindre une ou plusieurs pièces jointes"
                aria-label="Joindre"
              >
                <Icon name="attachment" size={17} />
              </button>
              <button
                type="button"
                className="composer-icon-button"
                onClick={openVoiceSetup}
                title="Conversation vocale avec l’agent de la Maison"
                aria-label="Conversation vocale"
              >
                <Icon name="mic" size={17} />
              </button>
              {conversationId !== null ? <QuickTodo conversationId={conversationId} /> : null}
              {conversationId !== null && onAction ? (
                <button
                  type="button"
                  className="composer-icon-button"
                  onClick={() => void onAction('handoff')}
                  title="Passer la main : id et consigne dans une nouvelle conversation"
                  aria-label="Passer la main"
                >
                  <Icon name="swap" size={17} />
                </button>
              ) : null}
              {composerModel && provider ? (
                onAction ? (
                  <button
                    type="button"
                    className={`composer-model is-${provider}`}
                    onClick={() => void onAction('switch-model')}
                    title="Changer de provider, de modèle ou d’effort"
                  >
                    <ProviderMark provider={provider} />
                    {composerModel}
                  </button>
                ) : (
                  <span className={`composer-model is-${provider}`} title={composerModel}>
                    <ProviderMark provider={provider} />
                    {composerModel}
                  </span>
                )
              ) : null}
            </div>
            {showHints ? (
              <div className="composer-hints" aria-hidden="true">
                <span className="token">/ action</span>
                <span className="token is-skill">$ skill</span>
                <span className="token is-tool">@ outil</span>
              </div>
            ) : null}
            <div className="composer-send-group">
              <ComposerBandSlot value={bandSlot}>{contextGauge}</ComposerBandSlot>
              {isRunning && conversationId !== null ? (
                <button
                  type="button"
                  className="composer-icon-button cancel-button"
                  onClick={() => void handleCancel()}
                  disabled={isCancelling}
                  title="Annuler le tour"
                  aria-label={isCancelling ? 'Annulation…' : 'Annuler le tour'}
                >
                  <Icon name="stop" size={15} />
                </button>
              ) : null}
              <button
                type="submit"
                className={`send-button${sendText !== null ? ' has-label' : ''}${isRunning ? ' is-running' : ''}${isTodoMode ? ' is-todo' : ''}`}
                disabled={!canSubmit}
                aria-label={sendLabel}
                title={`${sendLabel} · Entrée`}
              >
                {sendText}
                <Icon name="arrow-up" size={sendText !== null ? 16 : 18} />
                {launchTick > 0 ? <span className="send-ripple" key={launchTick} aria-hidden="true" /> : null}
              </button>
            </div>
          </div>
        </div>
      </form>
      {confirmingLaunch ? (
        <LaunchConfirmModal
          provider={config.provider}
          model={config.model}
          quota={quotas[config.provider] ?? null}
          isTodo={isTodoMode}
          onCancel={() => {
            setConfirmingLaunch(false)
            textareaRef.current?.focus()
          }}
          onConfirm={() => {
            setConfirmingLaunch(false)
            void handleSubmit(undefined, true)
          }}
        />
      ) : null}
    </div>
  )
}
