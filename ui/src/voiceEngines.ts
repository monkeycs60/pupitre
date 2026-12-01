import { createVoiceSession } from './api'
import { webSocketUrl } from './transport'
import { createDiffereEngine, DIFFERE_DEFAULTS, type DiffereOptions } from './voiceDiffere'
import { base64ToInt16, bytesToBase64, Pcm16Player, startPcm16Capture } from './voicePcm'

export type VoiceEngineId = 'gpt-live' | 'gemini-live' | 'differe'
export type VoiceScenarioId = 'films' | 'orchestration' | 'portrait'

/** Les moteurs en direct n'ont pas de portrait : ils retombent sur le pilotage d'agents. */
function liveScenario(scenario: VoiceScenarioId): 'films' | 'orchestration' {
  return scenario === 'portrait' ? 'orchestration' : scenario
}

export const VOICE_ENGINE_LABELS: Record<VoiceEngineId, string> = {
  'gpt-live': 'GPT-Live-1.1',
  'gemini-live': 'Gemini 3.8 Live',
  differe: 'Différé',
}

export type VoiceEngineEvent =
  | { type: 'ready' }
  | { type: 'user-text'; text: string }
  | { type: 'assistant-text'; text: string }
  | { type: 'assistant-audio' }
  | { type: 'delegation'; id: string; request: string | null }
  | { type: 'cost'; usd: number }
  | { type: 'standby'; on: boolean }
  | { type: 'phase'; phase: 'listening' | 'thinking' | 'speaking' }
  | { type: 'turn'; latencyMs: number }
  | { type: 'closed' }
  | { type: 'error'; message: string }

export interface VoiceEngine {
  start(): Promise<void>
  /** `delegationId` null : information de session, rattachée à aucune demande. */
  update(delegationId: string | null, text: string, speak: boolean): void
  stop(): Promise<void>
  /** Envoie tout de suite ce qui a été dit (moteur différé). */
  flush?(): void
  /** Coupe la voix en train de parler (moteur différé). */
  interrupt?(): void
}

export type VoiceEngineFactory = (
  engine: VoiceEngineId,
  scenario: VoiceScenarioId,
  emit: (event: VoiceEngineEvent) => void,
  differe?: DiffereOptions,
) => VoiceEngine

export const createVoiceEngine: VoiceEngineFactory = (engine, scenario, emit, differe = DIFFERE_DEFAULTS) => {
  if (engine === 'differe') return createDiffereEngine(scenario, differe, emit)
  return engine === 'gpt-live' ? createGptLiveEngine(scenario, emit) : createGeminiLiveEngine(scenario, emit)
}

const GPT_LIVE_ACTIVE_USD_PER_SECOND = 0.05 / 60
const GPT_LIVE_STANDBY_USD_PER_SECOND = 0.02 / 60
const GPT_LIVE_RELAY_RATE = 24_000
const UPDATE_MAX_CHARS = 1800

function clip(text: string): string {
  return text.length > UPDATE_MAX_CHARS ? `${text.slice(0, UPDATE_MAX_CHARS - 1)}…` : text
}

function createGptLiveEngine(scenario: VoiceScenarioId, emit: (event: VoiceEngineEvent) => void): VoiceEngine {
  let sendRaw: (data: string) => void = () => undefined
  let isOpen = () => false
  let cleanup = () => undefined as void
  let player: Pcm16Player | null = null
  let counter = 0
  let onClosed: (() => void) | null = null

  function send(event: Record<string, unknown>) {
    if (isOpen()) sendRaw(JSON.stringify({ event_id: `pupitre_${++counter}`, ...event }))
  }

  function closedByTransport() {
    cleanup()
    emit({ type: 'closed' })
  }

  function handle(event: Record<string, unknown>) {
    switch (event.type) {
      case 'session.started':
        emit({ type: 'ready' })
        return
      case 'session.input_transcript.delta':
        emit({ type: 'user-text', text: String(event.delta ?? '') })
        return
      case 'session.output_transcript.delta':
        emit({ type: 'assistant-audio' })
        emit({ type: 'assistant-text', text: String(event.delta ?? '') })
        return
      case 'session.output_audio.delta':
        emit({ type: 'assistant-audio' })
        player?.play(base64ToInt16(String(event.delta ?? '')))
        return
      case 'session.delegation.created': {
        const delegation = event.delegation as { id: string; target?: string }
        // GPT-Live n'envoie pas le texte de la demande : le contrôleur le reprend dans la transcription.
        if (delegation.target !== 'responses') emit({ type: 'delegation', id: delegation.id, request: null })
        return
      }
      case 'session.paused':
        emit({ type: 'standby', on: true })
        return
      case 'session.resumed':
        emit({ type: 'standby', on: false })
        return
      case 'session.usage.updated':
      case 'session.closed': {
        const usd = gptLiveCost(event.usage)
        if (usd !== null) emit({ type: 'cost', usd })
        if (event.type === 'session.closed') onClosed?.()
        return
      }
      case 'error':
        emit({ type: 'error', message: (event.error as { message?: string } | undefined)?.message ?? 'Erreur GPT-Live' })
    }
  }

  async function startWebRtc() {
    const peer = new RTCPeerConnection()
    const audio = new Audio()
    audio.autoplay = true
    peer.addEventListener('track', (event) => {
      audio.srcObject = new MediaStream([event.track])
    })
    const microphone = await navigator.mediaDevices.getUserMedia({ audio: true })
    for (const track of microphone.getAudioTracks()) peer.addTrack(track, microphone)
    const channel = peer.createDataChannel('oai-events')
    sendRaw = (data) => channel.send(data)
    isOpen = () => channel.readyState === 'open'
    cleanup = () => {
      microphone.getTracks().forEach((track) => track.stop())
      peer.close()
      audio.srcObject = null
    }
    channel.addEventListener('message', ({ data }) => handle(JSON.parse(String(data)) as Record<string, unknown>))
    channel.addEventListener('close', closedByTransport)
    await peer.setLocalDescription(await peer.createOffer())
    await iceGathered(peer)
    const offer = peer.localDescription?.sdp
    if (!offer) throw new Error('Offre WebRTC manquante')
    const grant = await createVoiceSession({ engine: 'gpt-live', scenario: liveScenario(scenario), sdp: offer })
    if (grant.engine !== 'gpt-live') throw new Error('Réponse inattendue du sidecar')
    await peer.setRemoteDescription({ type: 'answer', sdp: grant.sdp })
  }

  async function startRelay() {
    const microphone = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
    })
    player = new Pcm16Player(GPT_LIVE_RELAY_RATE)
    const socket = new WebSocket(webSocketUrl(`/ws?channel=voice&scenario=${liveScenario(scenario)}`))
    let stopCapture: (() => void) | null = null
    sendRaw = (data) => socket.send(data)
    isOpen = () => socket.readyState === WebSocket.OPEN
    cleanup = () => {
      stopCapture?.()
      microphone.getTracks().forEach((track) => track.stop())
      player?.close()
      player = null
      if (socket.readyState === WebSocket.OPEN) socket.close(1000)
    }
    socket.addEventListener('message', ({ data }) => {
      const event = JSON.parse(String(data)) as Record<string, unknown>
      if (event.type === 'session.started' && !stopCapture) {
        void startPcm16Capture(microphone, GPT_LIVE_RELAY_RATE, (pcm) => {
          if (isOpen()) sendRaw(JSON.stringify({ type: 'session.input_audio.append', audio: bytesToBase64(pcm) }))
        }).then((stop) => { stopCapture = stop })
      }
      handle(event)
    })
    socket.addEventListener('close', closedByTransport)
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve(), { once: true })
      socket.addEventListener('error', () => reject(new Error('Relais GPT-Live injoignable : vérifier la clé OpenAI dans les réglages')), { once: true })
    })
  }

  return {
    start: () => typeof RTCPeerConnection === 'function' ? startWebRtc() : startRelay(),
    update(delegationId, text, speak) {
      send({
        type: speak ? 'session.commentary.append' : 'session.thinking.append',
        delegation_id: delegationId,
        content: clip(text),
      })
    },
    async stop() {
      if (!isOpen()) {
        cleanup()
        return
      }
      await new Promise<void>((resolve) => {
        const timeout = window.setTimeout(resolve, 15_000)
        onClosed = () => {
          window.clearTimeout(timeout)
          resolve()
        }
        send({ type: 'session.close' })
      })
      cleanup()
    },
  }
}

export function gptLiveCost(usage: unknown): number | null {
  if (typeof usage !== 'object' || usage === null) return null
  const { active_seconds: active, paused_seconds: paused, seconds } = usage as Record<string, unknown>
  if (typeof active === 'number') {
    return active * GPT_LIVE_ACTIVE_USD_PER_SECOND + (typeof paused === 'number' ? paused : 0) * GPT_LIVE_STANDBY_USD_PER_SECOND
  }
  return typeof seconds === 'number' ? seconds * GPT_LIVE_ACTIVE_USD_PER_SECOND : null
}

function iceGathered(peer: RTCPeerConnection): Promise<void> {
  if (peer.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => reject(new Error('Négociation WebRTC trop longue')), 10_000)
    peer.addEventListener('icegatheringstatechange', () => {
      if (peer.iceGatheringState !== 'complete') return
      window.clearTimeout(timeout)
      resolve()
    })
  })
}

const GEMINI_ENDPOINT =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained'

const GEMINI_USD_PER_TOKEN: Record<string, { input: number; output: number }> = {
  AUDIO: { input: 3 / 1e6, output: 12 / 1e6 },
  TEXT: { input: 0.75 / 1e6, output: 4.5 / 1e6 },
}

type GeminiTokenCount = { modality?: string; tokenCount?: number }
export type GeminiUsage = {
  promptTokensDetails?: GeminiTokenCount[]
  responseTokensDetails?: GeminiTokenCount[]
  thoughtsTokenCount?: number
}

export function geminiUsageCost(usage: GeminiUsage): number {
  const price = (modality: string | undefined) => GEMINI_USD_PER_TOKEN[modality ?? 'TEXT'] ?? GEMINI_USD_PER_TOKEN.TEXT!
  let usd = 0
  for (const part of usage.promptTokensDetails ?? []) usd += (part.tokenCount ?? 0) * price(part.modality).input
  for (const part of usage.responseTokensDetails ?? []) usd += (part.tokenCount ?? 0) * price(part.modality).output
  return usd + (usage.thoughtsTokenCount ?? 0) * GEMINI_USD_PER_TOKEN.TEXT!.output
}

type GeminiMessage = {
  setupComplete?: unknown
  serverContent?: {
    modelTurn?: { parts?: Array<{ inlineData?: { data: string } }> }
    inputTranscription?: { text?: string }
    outputTranscription?: { text?: string }
    interrupted?: boolean
  }
  toolCall?: { functionCalls?: Array<{ id: string; name: string; args?: { demande?: string } }> }
  usageMetadata?: GeminiUsage
}

function createGeminiLiveEngine(scenario: VoiceScenarioId, emit: (event: VoiceEngineEvent) => void): VoiceEngine {
  let socket: WebSocket | null = null
  let microphone: MediaStream | null = null
  let stopCapture: (() => void) | null = null
  let player: Pcm16Player | null = null
  let usd = 0
  const pendingCalls = new Map<string, string>()

  function send(message: Record<string, unknown>) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
  }

  function cleanup() {
    stopCapture?.()
    microphone?.getTracks().forEach((track) => track.stop())
    player?.close()
    stopCapture = null
    microphone = null
    player = null
  }

  async function handle(message: GeminiMessage) {
    if (message.setupComplete !== undefined) {
      emit({ type: 'ready' })
      if (microphone) {
        stopCapture = await startPcm16Capture(microphone, 16_000, (pcm) =>
          send({ realtimeInput: { audio: { data: bytesToBase64(pcm), mimeType: 'audio/pcm;rate=16000' } } }))
      }
    }
    const content = message.serverContent
    if (content?.interrupted) player?.flush()
    for (const part of content?.modelTurn?.parts ?? []) {
      if (!part.inlineData) continue
      emit({ type: 'assistant-audio' })
      player?.play(base64ToInt16(part.inlineData.data))
    }
    if (content?.inputTranscription?.text) emit({ type: 'user-text', text: content.inputTranscription.text })
    if (content?.outputTranscription?.text) emit({ type: 'assistant-text', text: content.outputTranscription.text })
    for (const call of message.toolCall?.functionCalls ?? []) {
      pendingCalls.set(call.id, call.name)
      emit({ type: 'delegation', id: call.id, request: call.args?.demande ?? null })
    }
    if (message.usageMetadata) {
      usd += geminiUsageCost(message.usageMetadata)
      emit({ type: 'cost', usd })
    }
  }

  return {
    async start() {
      microphone = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
      })
      player = new Pcm16Player(24_000)
      const grant = await createVoiceSession({ engine: 'gemini-live', scenario: liveScenario(scenario) })
      if (grant.engine !== 'gemini-live') throw new Error('Réponse inattendue du sidecar')
      socket = new WebSocket(`${GEMINI_ENDPOINT}?access_token=${encodeURIComponent(grant.token)}`)
      socket.addEventListener('open', () => send({ setup: grant.setup }))
      socket.addEventListener('message', (event) => {
        const data = event.data as string | Blob
        void (typeof data === 'string' ? Promise.resolve(data) : data.text())
          .then((raw) => handle(JSON.parse(raw) as GeminiMessage))
      })
      socket.addEventListener('close', (event) => {
        if (event.code !== 1000) emit({ type: 'error', message: event.reason || `Connexion Gemini fermée (${event.code})` })
        cleanup()
        emit({ type: 'closed' })
      })
    },
    update(delegationId, text, speak) {
      const name = delegationId ? pendingCalls.get(delegationId) : undefined
      if (delegationId && name && speak) {
        pendingCalls.delete(delegationId)
        send({ toolResponse: { functionResponses: [{ id: delegationId, name, response: { result: clip(text), scheduling: 'WHEN_IDLE' } }] } })
        return
      }
      send({
        clientContent: {
          turns: [{ role: 'user', parts: [{ text: `[Pupitre${speak ? ', à dire à Clément' : ''}] ${clip(text)}` }] }],
          turnComplete: speak,
        },
      })
    },
    async stop() {
      socket?.close(1000)
      cleanup()
    },
  }
}
