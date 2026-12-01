import type { FleetItem, JarvisAction, JarvisAskInput, JarvisJob, StoredEvent } from './types'
import type { VoiceEngine, VoiceEngineEvent, VoiceEngineFactory, VoiceEngineId, VoiceScenarioId } from './voiceEngines'

export interface VoiceLine {
  role: 'user' | 'assistant'
  text: string
}

export interface VoiceTask {
  id: string
  request: string
  status: 'thinking' | 'done' | 'error'
  answer: string | null
  actions: string[]
  startedAt: number
  answeredAt: number | null
}

export interface VoiceAgent {
  conversationId: string
  title: string
  status: 'running' | 'done'
  lastEvent: string | null
  startedAt: number
  seenRunning: boolean
}

export interface VoiceMetrics {
  startedAt: number | null
  readyAt: number | null
  firstAudioAt: number | null
  endedAt: number | null
  costUsd: number | null
  delegations: number
  answerLatenciesMs: number[]
}

export interface VoiceState {
  engine: VoiceEngineId
  scenario: VoiceScenarioId
  status: 'idle' | 'connecting' | 'live' | 'closing' | 'ended' | 'error'
  error: string | null
  lines: VoiceLine[]
  tasks: VoiceTask[]
  agents: VoiceAgent[]
  metrics: VoiceMetrics
}

export interface VoiceControllerDeps {
  createEngine: VoiceEngineFactory
  askJarvis: (input: JarvisAskInput) => Promise<{ jobId: string }>
  getJarvisJob: (jobId: string) => Promise<JarvisJob>
  getFleet: () => Promise<FleetItem[]>
  getConversationEvents: (conversationId: string) => Promise<StoredEvent[]>
  startConversation: (projectId: string, prompt: string) => Promise<{ id: string; title: string }>
  sendMessage: (conversationId: string, message: string) => Promise<void>
  cancelConversation: (conversationId: string) => Promise<void>
  now?: () => number
  wait?: (ms: number) => Promise<void>
}

export interface VoiceController {
  start(): Promise<void>
  stop(): Promise<void>
  /** Relève une fois la flotte ; l'appelant le répète à intervalle régulier. */
  watchAgents(): Promise<void>
  state(): VoiceState
}

const JOB_POLL_MS = 700
const JOB_TIMEOUT_MS = 180_000
const TRANSCRIPT_LINES = 8
const TRANSCRIPT_CHARS = 1500
const PROGRESS_EVERY_MS = 20_000
const LAUNCH_GRACE_MS = 15_000
const AGENT_SUMMARY_CHARS = 400

export function createVoiceController(options: {
  engine: VoiceEngineId
  scenario: VoiceScenarioId
  projectId: string | null
  deps: VoiceControllerDeps
  onChange: (state: VoiceState) => void
}): VoiceController {
  const { deps } = options
  const now = deps.now ?? Date.now
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const history: JarvisAskInput['history'] = []
  const lastProgress = new Map<string, number>()
  let engine: VoiceEngine | null = null
  let current: VoiceState = {
    engine: options.engine,
    scenario: options.scenario,
    status: 'idle',
    error: null,
    lines: [],
    tasks: [],
    agents: [],
    metrics: { startedAt: null, readyAt: null, firstAudioAt: null, endedAt: null, costUsd: null, delegations: 0, answerLatenciesMs: [] },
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
    const lines = last?.role === role
      ? [...current.lines.slice(0, -1), { role, text: last.text + text }]
      : [...current.lines, { role, text: text.trimStart() }]
    set({ lines })
  }

  function updateTask(id: string, patch: Partial<VoiceTask>) {
    set({ tasks: current.tasks.map((task) => task.id === id ? { ...task, ...patch } : task) })
  }

  function updateAgent(conversationId: string, patch: Partial<VoiceAgent>) {
    set({ agents: current.agents.map((agent) => agent.conversationId === conversationId ? { ...agent, ...patch } : agent) })
  }

  function track(conversationId: string, title: string) {
    const known = current.agents.find((agent) => agent.conversationId === conversationId)
    if (known) {
      updateAgent(conversationId, { status: 'running', startedAt: now(), seenRunning: false })
      return
    }
    set({ agents: [...current.agents, { conversationId, title, status: 'running', lastEvent: null, startedAt: now(), seenRunning: false }] })
  }

  function transcript(): string {
    const text = current.lines.slice(-TRANSCRIPT_LINES)
      .map((line) => `${line.role === 'user' ? 'Clément' : 'Voix'} : ${line.text.trim()}`)
      .join('\n')
    return text.length > TRANSCRIPT_CHARS ? `…${text.slice(-TRANSCRIPT_CHARS)}` : text
  }

  function agentsSummary(): string {
    if (current.agents.length === 0) return 'Aucun agent lancé depuis la voix pour l’instant.'
    return `Agents lancés depuis la voix : ${current.agents
      .map((agent) => `« ${agent.title} » (${agent.status === 'running' ? 'en cours' : 'terminé'}, conversation ${agent.conversationId})`)
      .join(' ; ')}.`
  }

  async function execute(action: JarvisAction): Promise<string | null> {
    switch (action.kind) {
      case 'new-conversation': {
        const conversation = await deps.startConversation(action.projectId, action.prompt)
        const title = action.title ?? conversation.title
        track(conversation.id, title)
        return `agent « ${title} » lancé`
      }
      case 'send-message': {
        await deps.sendMessage(action.conversationId, action.message)
        const title = current.agents.find((agent) => agent.conversationId === action.conversationId)?.title ?? action.label
        track(action.conversationId, title)
        return `consigne transmise à « ${title} »`
      }
      case 'stop':
        await deps.cancelConversation(action.conversationId)
        updateAgent(action.conversationId, { status: 'done' })
        return 'agent arrêté'
      default:
        return null
    }
  }

  async function waitForJob(jobId: string): Promise<JarvisJob> {
    const deadline = now() + JOB_TIMEOUT_MS
    while (true) {
      const job = await deps.getJarvisJob(jobId)
      if (job.status !== 'running') return job
      if (now() > deadline) throw new Error('Jarvis ne répond pas')
      await wait(JOB_POLL_MS)
    }
  }

  async function delegate(id: string, request: string | null) {
    const lastUser = [...current.lines].reverse().find((line) => line.role === 'user')?.text.trim() ?? ''
    const ask = request?.trim() || lastUser || 'Demande inaudible'
    const startedAt = now()
    set({ tasks: [...current.tasks, { id, request: ask, status: 'thinking', answer: null, actions: [], startedAt, answeredAt: null }] })
    setMetrics({ delegations: current.metrics.delegations + 1 })
    try {
      const question = [
        `Demande vocale de Clément : ${ask}`,
        `Extrait récent de la conversation vocale :\n${transcript()}`,
        agentsSummary(),
        'Ta réponse sera lue à voix haute : une à trois phrases simples, sans liste ni markdown.',
        'Les actions que tu proposes (lancer une conversation, écrire à un agent, l’arrêter) sont exécutées aussitôt, sans autre confirmation : propose-les seulement si Clément les a demandées.',
      ].join('\n\n')
      const { jobId } = await deps.askJarvis({ question, projectId: options.projectId, conversationId: null, history: history.slice(-6), mode: 'auto' })
      const job = await waitForJob(jobId)
      if (job.status !== 'done' || !job.answer) throw new Error(job.error ?? 'Jarvis n’a pas répondu')
      const done: string[] = []
      for (const action of job.answer.actions) {
        try {
          const outcome = await execute(action)
          if (outcome) done.push(outcome)
        } catch (error) {
          done.push(`échec : ${action.label} (${error instanceof Error ? error.message : 'erreur'})`)
        }
      }
      const spoken = done.length > 0 ? `${job.answer.text}\nFait : ${done.join(' ; ')}.` : job.answer.text
      history.push({ role: 'user', text: ask }, { role: 'jarvis', text: job.answer.text })
      engine?.update(id, spoken, true)
      updateTask(id, { status: 'done', answer: job.answer.text, actions: done, answeredAt: now() })
      setMetrics({ answerLatenciesMs: [...current.metrics.answerLatenciesMs, now() - startedAt] })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'erreur inconnue'
      engine?.update(id, `La demande n’a pas abouti : ${message}.`, true)
      updateTask(id, { status: 'error', answer: message, answeredAt: now() })
    }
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
      case 'delegation':
        void delegate(event.id, event.request)
        return
      case 'cost':
        setMetrics({ costUsd: event.usd })
        return
      case 'error':
        set({ error: event.message })
        return
      case 'closed':
        if (current.status !== 'error') set({ status: 'ended' })
        if (current.metrics.endedAt === null) setMetrics({ endedAt: now() })
    }
  }

  return {
    async start() {
      set({ status: 'connecting', error: null })
      setMetrics({ startedAt: now() })
      engine = deps.createEngine(options.engine, options.scenario, handle)
      try {
        await engine.start()
      } catch (error) {
        set({ status: 'error', error: error instanceof Error ? error.message : 'connexion impossible' })
        await engine.stop().catch(() => undefined)
      }
    },
    async stop() {
      if (!engine || current.status === 'ended') return
      set({ status: 'closing' })
      await engine.stop()
      set({ status: 'ended' })
      if (current.metrics.endedAt === null) setMetrics({ endedAt: now() })
    },
    async watchAgents() {
      const running = current.agents.filter((agent) => agent.status === 'running')
      if (running.length === 0 || current.status !== 'live') return
      const fleet = await deps.getFleet()
      for (const agent of running) {
        const item = fleet.find((entry) => entry.conversationId === agent.conversationId && entry.kind === 'turn')
        if (item) {
          updateAgent(agent.conversationId, { seenRunning: true, lastEvent: item.lastEvent })
          const last = lastProgress.get(agent.conversationId)
          if (last === undefined || now() - last >= PROGRESS_EVERY_MS) {
            lastProgress.set(agent.conversationId, now())
            const seconds = Math.round((now() - agent.startedAt) / 1000)
            engine?.update(null, `L’agent « ${agent.title} » travaille depuis ${seconds} s. Dernière étape : ${item.lastEvent}.`, false)
          }
          continue
        }
        if (!agent.seenRunning && now() - agent.startedAt < LAUNCH_GRACE_MS) continue
        updateAgent(agent.conversationId, { status: 'done' })
        const events = await deps.getConversationEvents(agent.conversationId).catch(() => [])
        const final = events.filter((event) => event.type === 'text-final').at(-1)
        const text = final && 'text' in final ? final.text.replace(/\s+/g, ' ').trim() : ''
        const summary = text.length > AGENT_SUMMARY_CHARS ? `${text.slice(0, AGENT_SUMMARY_CHARS)}…` : text
        engine?.update(null, `L’agent « ${agent.title} » a terminé.${summary ? ` Sa réponse commence par : ${summary}` : ''}`, true)
      }
    },
    state: () => current,
  }
}

export interface VoiceRun {
  id: string
  engine: VoiceEngineId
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
    engine: state.engine,
    scenario: state.scenario,
    startedAt: new Date(metrics.startedAt).toISOString(),
    durationS: Math.round((metrics.endedAt - metrics.readyAt) / 1000),
    connectMs: metrics.readyAt - metrics.startedAt,
    delegations: metrics.delegations,
    medianAnswerMs: latencies.length > 0 ? latencies[Math.floor(latencies.length / 2)]! : null,
    costUsd: metrics.costUsd,
  }
}
