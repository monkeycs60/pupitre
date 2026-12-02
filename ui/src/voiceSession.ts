import type { DiffereOptions } from './voiceDiffere'
import type { VoiceEngine, VoiceEngineEvent, VoiceEngineFactory, VoiceScenarioId } from './voiceEngines'

export interface VoiceLine {
  role: 'user' | 'assistant'
  text: string
  /** Réplique de Clément partie à l'agent. */
  sent?: boolean
}

export interface VoiceMetrics {
  startedAt: number | null
  readyAt: number | null
  firstAudioAt: number | null
  endedAt: number | null
  costUsd: number | null
  turns: number
  answerLatenciesMs: number[]
}

export interface VoiceState {
  scenario: VoiceScenarioId
  status: 'idle' | 'connecting' | 'live' | 'closing' | 'ended' | 'error'
  error: string | null
  lines: VoiceLine[]
  metrics: VoiceMetrics
  phase: 'listening' | 'thinking' | 'speaking' | null
  /** Conversation Pupitre où l'appel est enregistré. */
  conversation: { projectId: string; conversationId: string } | null
  /** L'agent range l'appel dans la Maison après le raccrochage. */
  filing: boolean
}

export interface VoiceControllerDeps {
  createEngine: VoiceEngineFactory
  now?: () => number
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
  const now = deps.now ?? Date.now
  let engine: VoiceEngine | null = null
  let current: VoiceState = {
    scenario: options.scenario,
    status: 'idle',
    error: null,
    lines: [],
    metrics: { startedAt: null, readyAt: null, firstAudioAt: null, endedAt: null, costUsd: null, turns: 0, answerLatenciesMs: [] },
    phase: null,
    conversation: null,
    filing: false,
  }

  function set(patch: Partial<VoiceState>) {
    current = { ...current, ...patch }
    options.onChange(current)
  }

  function setMetrics(patch: Partial<VoiceMetrics>) {
    set({ metrics: { ...current.metrics, ...patch } })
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
        setMetrics({ readyAt: now() })
        return
      case 'user-text':
        appendText('user', event.text)
        return
      case 'assistant-text':
        appendText('assistant', event.text)
        return
      case 'assistant-audio':
        if (current.metrics.firstAudioAt === null) setMetrics({ firstAudioAt: now() })
        return
      case 'sent':
        markSent()
        return
      case 'conversation':
        set({ conversation: { projectId: event.projectId, conversationId: event.conversationId } })
        return
      case 'cost':
        setMetrics({ costUsd: event.usd })
        return
      case 'phase':
        set({ phase: event.phase })
        return
      case 'turn':
        setMetrics({ turns: current.metrics.turns + 1, answerLatenciesMs: [...current.metrics.answerLatenciesMs, event.latencyMs] })
        return
      case 'error':
        set({ error: event.message })
        return
      case 'closed':
        if (current.status !== 'error') set({ status: 'ended', phase: null })
        if (current.metrics.endedAt === null) setMetrics({ endedAt: now() })
    }
  }

  return {
    async start() {
      set({ status: 'connecting', error: null })
      setMetrics({ startedAt: now() })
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
      if (current.metrics.endedAt === null) setMetrics({ endedAt: now() })
    },
    flush: () => engine?.flush(),
    interrupt: () => engine?.interrupt(),
    state: () => current,
  }
}

export interface VoiceRun {
  id: string
  engine: 'differe'
  scenario: VoiceScenarioId
  startedAt: string
  durationS: number
  connectMs: number | null
  delegations: number
  medianAnswerMs: number | null
  costUsd: number | null
}

export function voiceRunOf(state: VoiceState): VoiceRun | null {
  const { metrics } = state
  if (metrics.startedAt === null || metrics.endedAt === null || metrics.readyAt === null) return null
  const latencies = [...metrics.answerLatenciesMs].sort((a, b) => a - b)
  return {
    id: `${metrics.startedAt}`,
    engine: 'differe',
    scenario: state.scenario,
    startedAt: new Date(metrics.startedAt).toISOString(),
    durationS: Math.round((metrics.endedAt - metrics.readyAt) / 1000),
    connectMs: metrics.readyAt - metrics.startedAt,
    delegations: metrics.turns,
    medianAnswerMs: latencies.length > 0 ? latencies[Math.floor(latencies.length / 2)]! : null,
    costUsd: metrics.costUsd,
  }
}
