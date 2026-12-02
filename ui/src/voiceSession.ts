import type { DiffereOptions } from './voiceDiffere'
import type { VoiceEngine, VoiceEngineEvent, VoiceEngineFactory, VoiceScenarioId } from './voiceEngines'

export interface VoiceLine {
  role: 'user' | 'assistant'
  text: string
  /** Réplique de Clément partie à l'agent. */
  sent?: boolean
}

export interface VoiceState {
  scenario: VoiceScenarioId
  status: 'idle' | 'connecting' | 'live' | 'closing' | 'ended' | 'error'
  error: string | null
  lines: VoiceLine[]
  phase: 'listening' | 'thinking' | 'speaking' | null
  microphone: { silent: boolean; hearing: boolean; level: number }
  /** Conversation Pupitre où l'appel est enregistré. */
  conversation: { projectId: string; conversationId: string } | null
  /** L'agent range l'appel dans la Maison après le raccrochage. */
  filing: boolean
  /** Dernière action de l'agent pendant le tour en cours. */
  activity: string | null
}

export interface VoiceControllerDeps {
  createEngine: VoiceEngineFactory
}

export interface VoiceController {
  start(): Promise<void>
  stop(): Promise<void>
  flush(): void
  interrupt(): void
  state(): VoiceState
}

export function createVoiceController(options: {
  scenario: VoiceScenarioId
  deps: VoiceControllerDeps
  onChange: (state: VoiceState) => void
  differe?: DiffereOptions
}): VoiceController {
  const { deps } = options
  let engine: VoiceEngine | null = null
  let current: VoiceState = {
    scenario: options.scenario,
    status: 'idle',
    error: null,
    lines: [],
    phase: null,
    microphone: { silent: false, hearing: false, level: 0 },
    conversation: null,
    filing: false,
    activity: null,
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
      case 'action':
        set({ activity: toolActivity(event.tool) })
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
      engine = deps.createEngine(options.scenario, handle, options.differe)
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
    state: () => current,
  }
}

/** Ce que fait l'agent, dit en quelques mots à partir du nom de son outil. */
export function toolActivity(tool: string): string {
  const name = tool.replace(/^mcp__/, '').toLowerCase()
  if (name.startsWith('vrac')) return 'met à jour Vrac'
  if (name.includes('find_image')) return 'cherche des images'
  if (name.includes('search') || name.includes('fetch') || name === 'websearch') return 'cherche sur le web'
  if (name === 'read' || name === 'grep' || name === 'glob') return 'lit la Maison'
  if (name === 'edit' || name === 'write' || name === 'multiedit') return 'écrit dans la Maison'
  if (name === 'bash') return 'lance une commande'
  if (name === 'agent' || name === 'task') return 'lance un sous-agent'
  return `utilise ${tool.replace(/^mcp__[^_]+__/, '')}`
}
