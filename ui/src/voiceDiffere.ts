import { cancelConversation, speakVoice, transcribeVoice, voiceTurn, type VoiceSpeechVoice } from './api'
import { startPcm16Capture } from './voicePcm'
import type { VoiceEngine, VoiceEngineEvent, VoiceScenarioId } from './voiceEngines'

export interface DiffereOptions {
  voice: VoiceSpeechVoice
  /** null : seul le mot de fin ou le bouton envoie la réplique. */
  silenceMs: number | null
  codeWord: string
}

export const DIFFERE_DEFAULTS: DiffereOptions = { voice: 'phonon', silenceMs: 2000, codeWord: 'à toi' }

const RATE = 16_000
const PAUSE_MS = 700
const MAX_SEGMENT_MS = 25_000
const START_MS = 200
const BARGE_IN_MS = 600
const PRE_ROLL_MS = 300
const MIN_DB = -50
const MARGIN_DB = 12
const LISTEN_AGAIN_MS = 300
const MIN_SPOKEN_CHUNK = 60

export function levelDb(chunk: Int16Array): number {
  if (chunk.length === 0) return -120
  let sum = 0
  for (const sample of chunk) sum += sample * sample
  const rms = Math.sqrt(sum / chunk.length)
  return rms > 0 ? 20 * Math.log10(rms / 32768) : -120
}

/** Découpe le flux du micro en morceaux de parole, à chaque pause de PAUSE_MS. */
export class Segmenter {
  private floor = -60
  private voicedMs = 0
  private unvoicedMs = 0
  private inSpeech = false
  private current: Int16Array[] = []
  private preRoll: Int16Array[] = []
  private lastVoicedAt: number | null = null

  private on: { segment(pcm: Int16Array): void }

  constructor(on: { segment(pcm: Int16Array): void }) {
    this.on = on
  }

  get speaking(): boolean {
    return this.inSpeech
  }

  get speechMs(): number {
    return this.inSpeech ? duration(this.current) : 0
  }

  silenceMs(now: number): number {
    return this.lastVoicedAt === null ? Number.POSITIVE_INFINITY : now - this.lastVoicedAt
  }

  push(chunk: Int16Array, now: number) {
    const ms = (chunk.length / RATE) * 1000
    const level = levelDb(chunk)
    const voiced = level > Math.max(MIN_DB, this.floor + MARGIN_DB)
    if (voiced) {
      this.floor += 0.003 * (level - this.floor)
      this.voicedMs += ms
      this.unvoicedMs = 0
      this.lastVoicedAt = now
    } else {
      this.floor = level < this.floor ? level : this.floor + 0.02 * (level - this.floor)
      this.unvoicedMs += ms
      this.voicedMs = 0
    }
    if (!this.inSpeech) {
      this.preRoll.push(chunk)
      while (this.preRoll.length > 1 && duration(this.preRoll) > PRE_ROLL_MS + ms) this.preRoll.shift()
      if (this.voicedMs >= START_MS) {
        this.inSpeech = true
        this.current = this.preRoll
        this.preRoll = []
      }
      return
    }
    this.current.push(chunk)
    if (this.unvoicedMs >= PAUSE_MS || duration(this.current) >= MAX_SEGMENT_MS) this.close()
  }

  flush() {
    if (this.inSpeech) this.close()
  }

  reset() {
    this.inSpeech = false
    this.current = []
    this.preRoll = []
    this.voicedMs = 0
    this.unvoicedMs = 0
    this.lastVoicedAt = null
  }

  private close() {
    const pcm = concat(this.current)
    this.inSpeech = false
    this.current = []
    this.voicedMs = 0
    this.on.segment(pcm)
  }
}

function duration(chunks: Int16Array[]): number {
  return (chunks.reduce((total, chunk) => total + chunk.length, 0) / RATE) * 1000
}

function concat(chunks: Int16Array[]): Int16Array {
  const out = new Int16Array(chunks.reduce((total, chunk) => total + chunk.length, 0))
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

export function wavOf(pcm: Int16Array, rate = RATE): Blob {
  const header = new DataView(new ArrayBuffer(44))
  const ascii = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) header.setUint8(offset + i, value.charCodeAt(i))
  }
  ascii(0, 'RIFF')
  header.setUint32(4, 36 + pcm.byteLength, true)
  ascii(8, 'WAVE')
  ascii(12, 'fmt ')
  header.setUint32(16, 16, true)
  header.setUint16(20, 1, true)
  header.setUint16(22, 1, true)
  header.setUint32(24, rate, true)
  header.setUint32(28, rate * 2, true)
  header.setUint16(32, 2, true)
  header.setUint16(34, 16, true)
  ascii(36, 'data')
  header.setUint32(40, pcm.byteLength, true)
  return new Blob([header.buffer, pcm.slice().buffer], { type: 'audio/wav' })
}

function plainWords(text: string): string[] {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').split(' ').filter(Boolean)
}

/** Texte sans le mot de fin s'il termine la réplique, sinon null. */
export function withoutCodeWord(text: string, codeWord: string): string | null {
  const target = plainWords(codeWord).join('')
  if (!target) return null
  const words = text.trim().split(/\s+/).filter(Boolean)
  for (let take = 1; take <= Math.min(words.length, 4); take++) {
    const tail = plainWords(words.slice(-take).join(' ')).join('')
    if (tail === target) return words.slice(0, -take).join(' ').replace(/[\s,;:–-]+$/, '')
    if (tail.length > target.length) return null
  }
  return null
}

export function speakableText(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s*\*?(TODO|FOLLOW-UP)\*?[\s\S]*$/m, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_#>`|]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.])/g, '$1')
    .trim()
}

export function spokenChunks(text: string): string[] {
  const sentences = text.split(/(?<=[.!?…])\s+/).filter(Boolean)
  const chunks: string[] = []
  for (const sentence of sentences) {
    const last = chunks.at(-1)
    if (last !== undefined && last.length < MIN_SPOKEN_CHUNK) chunks[chunks.length - 1] = `${last} ${sentence}`
    else chunks.push(sentence)
  }
  return chunks
}

export interface DiffereDeps {
  openMicrophone: () => Promise<MediaStream>
  capture: (stream: MediaStream, onChunk: (pcm: Int16Array) => void) => Promise<() => void>
  transcribe: (wav: Blob) => Promise<{ text: string }>
  turn: typeof voiceTurn
  cancel: (conversationId: string) => Promise<void>
  speak: (text: string, voice: VoiceSpeechVoice) => Promise<{ audio: string; usd: number }>
  player: () => DiffereAudioPlayer
  now: () => number
}

export interface DiffereAudioPlayer {
  /** Résout quand le son a fini de jouer ou a été coupé. */
  play(wavBase64: string): Promise<void>
  stop(): void
  close(): void
}

class WebAudioPlayer implements DiffereAudioPlayer {
  private context = new AudioContext()
  private sources = new Set<AudioBufferSourceNode>()

  async play(wavBase64: string) {
    if (this.context.state === 'suspended') await this.context.resume()
    const bytes = Uint8Array.from(atob(wavBase64), (char) => char.charCodeAt(0))
    const buffer = await this.context.decodeAudioData(bytes.buffer)
    const source = this.context.createBufferSource()
    source.buffer = buffer
    source.connect(this.context.destination)
    this.sources.add(source)
    await new Promise<void>((resolve) => {
      source.onended = () => {
        this.sources.delete(source)
        resolve()
      }
      source.start()
    })
  }

  stop() {
    for (const source of this.sources) source.stop()
  }

  close() {
    this.stop()
    if (this.context.state !== 'closed') void this.context.close().catch(() => undefined)
  }
}

const defaultDeps: DiffereDeps = {
  openMicrophone: () => navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
  }),
  capture: (stream, onChunk) => startPcm16Capture(stream, RATE, (buffer) => onChunk(new Int16Array(buffer))),
  transcribe: transcribeVoice,
  turn: voiceTurn,
  cancel: cancelConversation,
  speak: speakVoice,
  player: () => new WebAudioPlayer(),
  now: () => Date.now(),
}

export type DiffereEvent = VoiceEngineEvent

type Phase = 'opening' | 'listening' | 'thinking' | 'speaking' | 'closed'

export function createDiffereEngine(
  scenario: VoiceScenarioId,
  options: DiffereOptions,
  emit: (event: DiffereEvent) => void,
  deps: DiffereDeps = defaultDeps,
): VoiceEngine & { flush(): void; interrupt(): void } {
  let phase: Phase = 'opening'
  let conversationId: string | null = null
  let microphone: MediaStream | null = null
  let stopCapture: (() => void) | null = null
  let player: DiffereAudioPlayer | null = null
  let parts: Array<{ text: string | null }> = []
  let carry = ''
  let inflight: number | null = null
  let settledChain: Promise<void> = Promise.resolve()
  let transcriptions: Promise<void> = Promise.resolve()
  let token = 0
  let spokeAt: number | null = null
  let costUsd = 0
  let resumeAt = 0
  let voice = options.voice
  let sentTurns = 0
  const segmenter = new Segmenter({ segment: onSegment })

  function setPhase(next: Phase) {
    phase = next
    if (next === 'listening' || next === 'thinking' || next === 'speaking') emit({ type: 'phase', phase: next })
  }

  function heard(): string {
    return [carry, ...parts.map((part) => part.text ?? '')].filter(Boolean).join(' ').trim()
  }

  function resumeSpeech() {
    if (inflight === null || !conversationId) return
    inflight = null
    void deps.cancel(conversationId).catch(() => undefined)
    setPhase('listening')
  }

  function onSegment(pcm: Int16Array) {
    const part: { text: string | null } = { text: null }
    parts.push(part)
    const wav = wavOf(pcm)
    transcriptions = transcriptions
      .then(() => deps.transcribe(wav))
      .then(({ text }) => {
        part.text = text
        if (text) emit({ type: 'user-text', text: ` ${text}` })
      })
      .catch((error: unknown) => {
        part.text = ''
        emit({ type: 'error', message: `Transcription : ${error instanceof Error ? error.message : 'échec'}` })
      })
      .finally(check)
  }

  function check() {
    if (phase !== 'listening' || segmenter.speaking) return
    if (parts.length === 0 || parts.some((part) => part.text === null)) return
    const said = heard()
    const stripped = options.codeWord ? withoutCodeWord(said, options.codeWord) : null
    if (stripped !== null) {
      void send(stripped)
      return
    }
    if (options.silenceMs !== null && segmenter.silenceMs(deps.now()) >= options.silenceMs) void send(said)
  }

  function flush() {
    if (phase !== 'listening') return
    segmenter.flush()
    const wait = () => parts.some((part) => part.text === null) ? window.setTimeout(wait, 100) : void send(heard())
    wait()
  }

  async function send(text: string) {
    const endedAt = deps.now() - (Number.isFinite(segmenter.silenceMs(deps.now())) ? segmenter.silenceMs(deps.now()) : 0)
    parts = []
    carry = text
    if (!text) return
    setPhase('thinking')
    sentTurns += 1
    const mine = ++token
    let release!: () => void
    const previous = settledChain
    settledChain = new Promise<void>((resolve) => { release = resolve })
    inflight = mine
    try {
      await previous
      const result = await deps.turn({ conversationId, scenario, text })
      conversationId = result.conversationId
      if (inflight !== mine) {
        if (!result.cancelled) carry = ''
        return
      }
      inflight = null
      carry = ''
      if (result.cancelled) {
        setPhase('listening')
        return
      }
      if (segmenter.speaking || parts.length > 0) {
        setPhase('listening')
        return
      }
      await say(result.text, endedAt)
    } catch (error) {
      if (inflight === mine) inflight = null
      emit({ type: 'error', message: error instanceof Error ? error.message : 'réponse impossible' })
      setPhase('listening')
    } finally {
      release()
    }
  }

  async function say(reply: string, endedAt: number | null) {
    const text = speakableText(reply)
    if (!text) {
      setPhase('listening')
      return
    }
    emit({ type: 'assistant-text', text })
    setPhase('speaking')
    segmenter.reset()
    parts = []
    const chunks = spokenChunks(text)
    let next = chunks.length > 0 ? speakChunk(chunks[0]!) : null
    for (let i = 0; i < chunks.length && next; i++) {
      const spoken = await next
      next = i + 1 < chunks.length ? speakChunk(chunks[i + 1]!) : null
      next?.catch(() => undefined)
      costUsd += spoken.usd
      if (spoken.usd > 0) emit({ type: 'cost', usd: costUsd })
      if (phase !== 'speaking') break
      emit({ type: 'assistant-audio' })
      if (i === 0 && endedAt !== null) {
        spokeAt = deps.now()
        emit({ type: 'turn', latencyMs: spokeAt - endedAt })
      }
      await player?.play(spoken.audio)
    }
    if (phase === 'speaking') {
      resumeAt = deps.now() + LISTEN_AGAIN_MS
      setPhase('listening')
    }
  }

  async function speakChunk(text: string) {
    try {
      return await deps.speak(text, voice)
    } catch (error) {
      if (voice === 'phonon') throw error
      emit({ type: 'error', message: `Voix ${voice === 'google' ? 'Google' : 'Piper'} indisponible, voix Phonon à la place (${error instanceof Error ? error.message.slice(0, 120) : 'erreur'})` })
      voice = 'phonon'
      return deps.speak(text, voice)
    }
  }

  function onChunk(pcm: Int16Array) {
    if (phase === 'speaking' || phase === 'closed' || deps.now() < resumeAt) return
    segmenter.push(pcm, deps.now())
    // Clément reprend la parole avant la réponse : la demande en cours repart, complétée par la suite.
    if (phase === 'thinking' && segmenter.speechMs >= BARGE_IN_MS) resumeSpeech()
    check()
  }

  return {
    async start() {
      player = deps.player()
      microphone = await deps.openMicrophone()
      stopCapture = await deps.capture(microphone, onChunk)
      emit({ type: 'ready' })
      emit({ type: 'cost', usd: 0 })
      setPhase('thinking')
      let release!: () => void
      settledChain = new Promise<void>((resolve) => { release = resolve })
      try {
        const opening = await deps.turn({ conversationId: null, scenario, text: '' })
        conversationId = opening.conversationId
        if (parts.length > 0 || segmenter.speaking) setPhase('listening')
        else await say(opening.text, null)
      } catch (error) {
        emit({ type: 'error', message: error instanceof Error ? error.message : 'agent injoignable' })
        setPhase('listening')
      } finally {
        release()
      }
    },
    update() {},
    flush,
    interrupt() {
      if (phase !== 'speaking') return
      player?.stop()
      setPhase('listening')
    },
    async stop() {
      const wasThinking = phase === 'thinking' && inflight !== null
      const pending = settledChain
      phase = 'closed'
      stopCapture?.()
      microphone?.getTracks().forEach((track) => track.stop())
      player?.close()
      if (conversationId && wasThinking) {
        await deps.cancel(conversationId).catch(() => undefined)
        await pending
      }
      if (conversationId && sentTurns > 0) {
        await deps.turn({ conversationId, scenario, text: '', closing: true }).catch(() => undefined)
      }
      emit({ type: 'closed' })
    },
  }
}
