import type { DiffereOptions } from './voiceDiffere'
import type { VoiceEngine, VoiceEngineEvent, VoiceEngineFactory } from './voiceEngines'

export interface VoiceLine {
  role: 'user' | 'assistant'
  text: string
  /** Réplique de Clément partie à l'agent. */
  sent?: boolean
}

export interface VoiceState {
  status: 'idle' | 'connecting' | 'live' | 'closing' | 'ended' | 'error'
  error: string | null
  lines: VoiceLine[]
  phase: 'listening' | 'thinking' | 'speaking' | null
  microphone: { silent: boolean; hearing: boolean; level: number }
  muted: boolean
  /** Conversation Pupitre où l'appel est enregistré. */
  conversation: { projectId: string; conversationId: string } | null
  /** L'agent range l'appel dans la Maison après le raccrochage. */
  filing: boolean
  /** Dernière action de l'agent pendant le tour en cours. */
  activity: string | null
  agentIds: string[]
}

export interface VoiceControllerDeps {
  createEngine: VoiceEngineFactory
}

export interface VoiceController {
  start(): Promise<void>
  stop(): Promise<void>
  flush(): void
  interrupt(): void
  mute(on: boolean): void
  say(text: string): void
  configure(options: DiffereOptions): void
  state(): VoiceState
}

export function createVoiceController(options: {
  deps: VoiceControllerDeps
  onChange: (state: VoiceState) => void
  differe?: DiffereOptions
}): VoiceController {
  const { deps } = options
  let engine: VoiceEngine | null = null
  let current: VoiceState = {
    status: 'idle',
    error: null,
    lines: [],
    phase: null,
    microphone: { silent: false, hearing: false, level: 0 },
    muted: false,
    conversation: null,
    filing: false,
    activity: null,
    agentIds: [],
  }

  function set(patch: Partial<VoiceState>) {
    current = { ...current, ...patch }
    options.onChange(current)
  }

  function appendText(role: VoiceLine['role'], text: string) {
    if (text === '') return
    const last = current.lines.at(-1)
    const lines = last?.role === role && !last.sent
      ? [...current.lines.slice(0, -1), { role, text: last.text + text }]
      : [...current.lines, { role, text: text.trimStart() }]
    set({ lines })
  }

  function markSent() {
    const index = current.lines.findLastIndex((line) => line.role === 'user')
    if (index === -1) return
    set({ lines: current.lines.map((line, i) => (i === index ? { ...line, sent: true } : line)) })
  }

  function handle(event: VoiceEngineEvent) {
    switch (event.type) {
      case 'ready':
        set({ status: 'live' })
        return
      case 'user-text':
        appendText('user', event.text)
        return
      case 'assistant-text':
        appendText('assistant', event.text)
        return
      case 'sent':
        markSent()
        return
      case 'conversation':
        set({ conversation: { projectId: event.projectId, conversationId: event.conversationId } })
        return
      case 'phase':
        set(event.phase === 'listening' ? { phase: event.phase, activity: null } : { phase: event.phase })
        return
      case 'microphone':
        set({ microphone: { silent: event.silent, hearing: event.hearing, level: event.level } })
        return
      case 'muted':
        if (current.muted !== event.on) set({ muted: event.on })
        return
      case 'action':
        set({ activity: toolActivity(event.tool) })
        return
      case 'agents':
        if (event.conversationIds.join() !== current.agentIds.join()) set({ agentIds: event.conversationIds })
        return
      case 'news':
        set({ activity: `a des nouvelles de « ${event.title} »` })
        return
      case 'error':
        set({ error: event.message })
        return
      case 'closed':
        if (current.status !== 'error') set({ status: 'ended', phase: null })
    }
  }

  return {
    async start() {
      set({ status: 'connecting', error: null })
      engine = deps.createEngine(handle, options.differe)
      try {
        await engine.start()
      } catch (error) {
        set({ status: 'error', error: error instanceof Error ? error.message : 'micro ou agent indisponible' })
        await engine.stop().catch(() => undefined)
      }
    },
    async stop() {
      if (!engine || current.status === 'ended') return
      set({ status: 'closing', filing: current.lines.some((line) => line.role === 'user' && line.sent) })
      await engine.stop()
      set({ status: 'ended', phase: null })
    },
    flush: () => engine?.flush(),
    interrupt: () => engine?.interrupt(),
    mute(on) {
      if (!engine || current.muted === on) return
      engine.mute(on)
      set({ muted: on })
    },
    say: (text) => engine?.say(text),
    configure: (next) => engine?.configure(next),
    state: () => current,
  }
}

/** Ce que fait l'agent, dit en quelques mots à partir du nom de son outil. */
export function toolActivity(tool: string, place = 'la Maison'): string {
  const name = tool.replace(/^mcp__/, '').toLowerCase()
  if (name.includes('launch_agent')) return 'lance un agent'
  if (name.includes('list_agents')) return 'regarde où en sont les agents'
  if (name.includes('message_agent')) return 'répond à un agent'
  if (name.includes('stop_agent')) return 'arrête un agent'
  if (name.startsWith('vrac')) return 'met à jour Vrac'
  if (name.includes('find_image')) return 'cherche des images'
  if (name.includes('search') || name.includes('fetch') || name === 'websearch') return 'cherche sur le web'
  if (name === 'read' || name === 'grep' || name === 'glob') return `lit ${place}`
  if (name === 'edit' || name === 'write' || name === 'multiedit') return `écrit dans ${place}`
  if (name === 'bash') return 'lance une commande'
  if (name === 'agent' || name === 'task') return 'lance un sous-agent'
  return `utilise ${tool.replace(/^mcp__[^_]+__/, '')}`
}
