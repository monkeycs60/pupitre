import { cancelConversation, listVoiceAgents, speakVoice, transcribeVoice, voiceTurn, type VoiceAgent, type VoiceSpeechVoice, type VoiceTurnLine } from './api'
import { startPcm16Capture } from './voicePcm'
import { HighPass, isDigitalSilence, levelSteps, RATE, Segmenter, wavOf } from './voiceSegmenter'
import type { VoiceEngine, VoiceEngineEvent } from './voiceEngines'

export interface DiffereOptions {
  voice: VoiceSpeechVoice
  /** null : seul le mot de fin ou le bouton envoie la réplique. */
  silenceMs: number | null
  codeWord: string
  /** Casque sur les oreilles : le micro reste ouvert pendant que la voix parle, et parler la coupe. */
  headset: boolean
  /** Sans casque, le micro n'écoute la voix que pour ce mot, qui la coupe. */
  stopWordEnabled: boolean
  stopWord: string
  /** Coupe le micro où qu'il tombe dans la réplique ; redit seul, il le rouvre. */
  muteWord: string
}

export const DIFFERE_DEFAULTS: DiffereOptions = { voice: 'phonon', silenceMs: 2000, codeWord: 'à toi', headset: false, stopWordEnabled: false, stopWord: 'stop', muteWord: 'mute' }

export const VOICE_TURN_FALLBACK = 'Je n’ai pas pu terminer cette action. On peut réessayer ou continuer autrement.'
const VOICE_CUT_FALLBACK = 'Je me suis arrêtée, j’ai cru que tu parlais. Je reprends ?'

const BARGE_IN_MS = 600
const DOUBT_MAX_MS = 10_000
const CUT_FALLBACK_AFTER_MS = 1500
const LISTEN_AGAIN_MS = 300
const MUTED_AFTER_MS = 2000
const UNMUTE_MAX_SAMPLES = 2 * RATE
const UNMUTE_MAX_WORDS = 4
const CHIME_NOTE_S = 0.09
const CHIME_MS = 250
const MICROPHONE_WATCH_MS = 500
const NEWS_WATCH_MS = 2500
const MIN_SPOKEN_CHUNK = 60
const READ_ALOUD_KEPT = 3
const FIRST_CHUNK_MAX = 70
const FIRST_CHUNK_MIN = 20

function plainWords(text: string): string[] {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').split(' ').filter(Boolean)
}

/** Texte sans le mot de fin s'il termine la réplique, sinon null. Un mot répété en fin de réplique part en entier. */
export function withoutCodeWord(text: string, codeWord: string): string | null {
  const once = codeWordOnce(text, codeWord)
  if (once === null) return null
  let rest = once
  for (let next = codeWordOnce(rest, codeWord); next !== null; next = codeWordOnce(rest, codeWord)) rest = next
  return rest
}

function codeWordOnce(text: string, codeWord: string): string | null {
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

/** Ce qui a été dit avant le mot pour couper le micro, ou null s'il n'y est pas. La suite est abandonnée. */
export function beforeMuteWord(text: string, muteWord: string): string | null {
  const target = plainWords(muteWord)
  if (target.length === 0) return null
  const words = text.trim().split(/\s+/).filter(Boolean)
  for (let i = 0; i < words.length; i++) {
    const said = plainWords(words.slice(i).join(' '))
    if (target.every((word, k) => said[k] === word)) return words.slice(0, i).join(' ').replace(/[\s,;:–-]+$/, '')
  }
  return null
}

/** Micro coupé, une phrase courte qui contient le mot le rouvre : « mute », « unmute », « démute », « des mutes ». */
export function heardUnmute(text: string, muteWord: string): boolean {
  const target = plainWords(muteWord).join('')
  const words = plainWords(text)
  return target !== '' && words.length > 0 && words.length <= UNMUTE_MAX_WORDS && words.join('').includes(target)
}

type Around = [before: string | null, after: string | null]

function aroundEach(words: string[], target: string[]): Around[] {
  const found: Around[] = []
  for (let i = 0; i + target.length <= words.length; i++) {
    if (target.every((word, k) => words[i + k] === word)) found.push([words[i - 1] ?? null, words[i + target.length] ?? null])
  }
  return found
}

/**
 * Le micro capte aussi la voix lue : un mot d'arrêt que le texte lu contient ne compte que si ses voisins
 * entendus diffèrent de ceux du texte. Seul et présent dans le texte, il passe pour de l'écho.
 */
export function heardStopWord(heard: string, stopWord: string, readAloud: string): boolean {
  const target = plainWords(stopWord)
  if (target.length === 0) return false
  const echoes = aroundEach(plainWords(readAloud), target)
  const differs = (word: string | null, echo: string | null) => word === null || word !== echo
  return aroundEach(plainWords(heard), target).some(([before, after]) => echoes.length === 0 || (
    (before !== null || after !== null)
    && echoes.every(([echoBefore, echoAfter]) => differs(before, echoBefore) && differs(after, echoAfter))
  ))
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

/** La première phrase part seule, coupée à sa première virgule si elle est longue : la voix démarre plus tôt. */
export function spokenChunks(text: string): string[] {
  const sentences = text.split(/(?<=[.!?…])\s+(?![»)\]"])/).filter(Boolean)
  const chunks: string[] = []
  for (const sentence of sentences) {
    const last = chunks.at(-1)
    if (chunks.length > 1 && last !== undefined && last.length < MIN_SPOKEN_CHUNK) chunks[chunks.length - 1] = `${last} ${sentence}`
    else chunks.push(sentence)
  }
  const first = chunks[0]
  if (first !== undefined && first.length > FIRST_CHUNK_MAX) {
    const comma = first.indexOf(', ', FIRST_CHUNK_MIN)
    if (comma > 0 && comma < first.length - FIRST_CHUNK_MIN) chunks.splice(0, 1, first.slice(0, comma + 1), first.slice(comma + 2))
  }
  return chunks
}

export interface DiffereDeps {
  openMicrophone: () => Promise<MediaStream>
  capture: (stream: MediaStream, onChunk: (pcm: Int16Array) => void) => Promise<() => void>
  transcribe: (wav: Blob) => Promise<{ text: string }>
  turn: typeof voiceTurn
  agents: (callId: string) => Promise<VoiceAgent[]>
  cancel: (conversationId: string) => Promise<void>
  speak: (text: string, voice: VoiceSpeechVoice) => Promise<{ audio: string }>
  player: () => DiffereAudioPlayer
  now: () => number
}

export interface DiffereAudioPlayer {
  /** Résout quand le son a fini de jouer ou a été coupé. */
  play(wavBase64: string): Promise<void>
  /** Deux notes montantes quand le micro se rouvre, descendantes quand il se coupe. */
  chime(rising: boolean): void
  stop(): void
  close(): void
}

const CHIME_RATE = 44_100
/** Le démarrage d'un élément audio avale une vingtaine de millisecondes : sans ce silence, la première note est tronquée. */
export const CHIME_LEAD_SAMPLES = Math.round(0.03 * CHIME_RATE)

export function chimePcm(rising: boolean): Int16Array {
  const notes = rising ? [440, 660] : [660, 440]
  const length = Math.round(CHIME_NOTE_S * CHIME_RATE)
  const attack = Math.round(0.01 * CHIME_RATE)
  const pcm = new Int16Array(CHIME_LEAD_SAMPLES + length * notes.length)
  notes.forEach((frequency, note) => {
    for (let i = 0; i < length; i++) {
      const gain = i < attack ? 0.12 * i / attack : 0.12 * (0.001 / 0.12) ** ((i - attack) / (length - attack))
      pcm[CHIME_LEAD_SAMPLES + note * length + i] = Math.round(Math.sin(2 * Math.PI * frequency * i / CHIME_RATE) * gain * 0x7fff)
    }
  })
  return pcm
}

/**
 * WebKitGTK sort l'audio d'un AudioContext avec un tampon d'une trentaine de ms : une sortie
 * Bluetooth le rend muet, sans erreur. Un élément audio garde le tampon par défaut.
 */
class ElementAudioPlayer implements DiffereAudioPlayer {
  private voice = new Audio()
  private bell = new Audio()
  private chimes = new Map<boolean, string>()
  private finish: (() => void) | null = null
  private closed = false

  play(wavBase64: string) {
    this.stop()
    if (this.closed) return Promise.resolve()
    const bytes = Uint8Array.from(atob(wavBase64), (char) => char.charCodeAt(0))
    const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }))
    const voice = this.voice
    return new Promise<void>((resolve, reject) => {
      const settle = (error?: Error) => {
        if (this.finish !== finish) return
        this.finish = null
        voice.onended = null
        voice.onerror = null
        URL.revokeObjectURL(url)
        if (error) reject(error)
        else resolve()
      }
      const finish = () => settle()
      this.finish = finish
      voice.onended = finish
      voice.onerror = () => settle(new Error(`lecture impossible (code ${voice.error?.code ?? '?'})`))
      voice.src = url
      voice.play().catch((error: unknown) => settle(error instanceof Error ? error : new Error('lecture refusée')))
    })
  }

  chime(rising: boolean) {
    if (this.closed) return
    let url = this.chimes.get(rising)
    if (!url) {
      url = URL.createObjectURL(wavOf(chimePcm(rising), CHIME_RATE))
      this.chimes.set(rising, url)
    }
    this.bell.src = url
    void this.bell.play().catch(() => undefined)
  }

  stop() {
    this.voice.pause()
    this.finish?.()
  }

  close() {
    this.stop()
    this.closed = true
    for (const element of [this.voice, this.bell]) {
      element.pause()
      element.removeAttribute('src')
      element.load()
    }
    for (const url of this.chimes.values()) URL.revokeObjectURL(url)
    this.chimes.clear()
  }
}

const defaultDeps: DiffereDeps = {
  openMicrophone: () => navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
  }),
  capture: (stream, onChunk) => startPcm16Capture(stream, RATE, (buffer) => onChunk(new Int16Array(buffer))),
  transcribe: transcribeVoice,
  turn: voiceTurn,
  agents: (callId) => listVoiceAgents(callId, true),
  cancel: cancelConversation,
  speak: speakVoice,
  player: () => new ElementAudioPlayer(),
  now: () => Date.now(),
}

export type DiffereEvent = VoiceEngineEvent

type Phase = 'opening' | 'listening' | 'thinking' | 'speaking' | 'closed'

export function createDiffereEngine(
  initialOptions: DiffereOptions,
  emit: (event: DiffereEvent) => void,
  deps: DiffereDeps = defaultDeps,
): VoiceEngine {
  let options = initialOptions
  let phase: Phase = 'opening'
  let conversationId: string | null = null
  let microphone: MediaStream | null = null
  let stopCapture: (() => void) | null = null
  let player: DiffereAudioPlayer | null = null
  let parts: Array<{ text: string | null }> = []
  let segments = 0
  /** Les morceaux jusqu'à ce numéro encore en transcription quand le mot a coupé le micro sont abandonnés. */
  let droppedSegments = 0
  let carry = ''
  let token = 0
  /** Les tours jusqu'à ce numéro sont abandonnés : leurs textes ne sont plus lus. */
  let droppedUpTo = 0
  let openTurn: number | null = null
  let settledChain: Promise<void> = Promise.resolve()
  let transcriptions: Promise<void> = Promise.resolve()
  let speech: Promise<void> = Promise.resolve()
  let pendingSpeech = 0
  let resumeAt = 0
  let doubt: { since: number; held: Array<() => void> } | null = null
  let cutByVoice = false
  let voice = options.voice
  let sentTurns = 0
  let newsCheckedAt = 0
  let newsPending = false
  const pendingNews = new Map<string, VoiceAgent>()
  const deliveredNews = new Set<string>()
  const segmenter = new Segmenter({ segment: onSegment })
  const stopWatch = new Segmenter({ segment: onStopSegment })
  let stopChecks: Promise<void> = Promise.resolve()
  const unmuteWatch = new Segmenter({ segment: onMutedSegment })
  let unmuteChecks: Promise<void> = Promise.resolve()
  let readAloud: string[] = []
  const highPass = new HighPass()
  let lastSoundAt = 0
  let muted = false
  let watch: ReturnType<typeof setInterval> | null = null
  let shown = { silent: false, hearing: false, level: 0 }

  function showMicrophone(level: number) {
    const next = { silent: deps.now() - lastSoundAt >= MUTED_AFTER_MS, hearing: segmenter.speaking, level }
    if (next.silent === shown.silent && next.hearing === shown.hearing && next.level === shown.level) return
    shown = next
    emit({ type: 'microphone', ...next })
  }

  function setPhase(next: Phase) {
    phase = next
    if (next === 'listening' || next === 'thinking' || next === 'speaking') emit({ type: 'phase', phase: next })
  }

  function heard(): string {
    return [carry, ...parts.map((part) => part.text ?? '')].filter(Boolean).join(' ').trim()
  }

  function onSegment(pcm: Int16Array) {
    const part: { text: string | null } = { text: null }
    const id = ++segments
    parts.push(part)
    const wav = wavOf(pcm)
    transcriptions = transcriptions
      .then(() => deps.transcribe(wav))
      .then(({ text }) => {
        if (id <= droppedSegments) {
          part.text = ''
          return
        }
        const kept = options.muteWord.trim() ? beforeMuteWord(text, options.muteWord) : null
        part.text = kept ?? text
        if (part.text) {
          emit({ type: 'user-text', text: ` ${part.text}` })
          if (doubt) dropTurn()
        }
        if (kept !== null) muteByWord()
      })
      .catch((error: unknown) => {
        part.text = ''
        emit({ type: 'error', message: `Transcription : ${error instanceof Error ? error.message : 'échec'}` })
      })
      .finally(() => {
        settleDoubt()
        check()
      })
  }

  function stopWordOn(): boolean {
    return options.stopWordEnabled && options.stopWord.trim() !== ''
  }

  /** Pendant la voix sans casque, le micro n'écoute que le mot d'arrêt et le mot pour couper le micro. */
  function onStopSegment(pcm: Int16Array) {
    if (!stopWordOn() && pcm.length > UNMUTE_MAX_SAMPLES) return
    const during = token
    const wav = wavOf(pcm)
    stopChecks = stopChecks
      .then(() => deps.transcribe(wav))
      .then(({ text }) => {
        const echo = readAloud.join(' ')
        if (options.muteWord.trim() && heardStopWord(text, options.muteWord, echo)) {
          if (phase !== 'closed') setMuted(true, false)
          return
        }
        if (during !== token || during <= droppedUpTo || (phase !== 'speaking' && phase !== 'thinking')) return
        if (stopWordOn() && heardStopWord(text, options.stopWord, echo)) silence()
      })
      .catch(() => undefined)
  }

  function onMutedSegment(pcm: Int16Array) {
    if (pcm.length > UNMUTE_MAX_SAMPLES) return
    const echo = phase === 'speaking' && !options.headset ? readAloud.join(' ') : ''
    const wav = wavOf(pcm)
    unmuteChecks = unmuteChecks
      .then(() => deps.transcribe(wav))
      .then(({ text }) => {
        if (!muted || !heardUnmute(text, options.muteWord)) return
        // Sans casque, le micro capte la voix : si elle vient de dire le mot, ce peut être son écho.
        if (plainWords(echo).join('').includes(plainWords(options.muteWord).join(''))) return
        setMuted(false)
      })
      .catch(() => undefined)
  }

  function setMuted(on: boolean, keepSpeech = true) {
    if (on === muted) return
    muted = on
    emit({ type: 'muted', on })
    player?.chime(!on)
    resumeAt = Math.max(resumeAt, deps.now() + CHIME_MS)
    unmuteWatch.reset()
    if (!on) {
      segmenter.reset()
      return
    }
    if (keepSpeech) segmenter.flush()
    else segmenter.reset()
    stopWatch.reset()
    showMicrophone(0)
  }

  /** Le mot coupe le micro : ce qui précède part comme avec le mot de fin, ce qui suit n'est ni montré ni envoyé. */
  function muteByWord() {
    droppedSegments = segments
    cutByVoice = false
    setMuted(true, false)
    if (phase === 'listening') void send(heard())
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
    if (phase !== 'listening' && !doubt) return
    segmenter.flush()
    const wait = () => {
      if (parts.some((part) => part.text === null)) window.setTimeout(wait, 100)
      else if (phase === 'listening') void send(heard())
    }
    wait()
  }

  function releaseDoubt() {
    const held = doubt?.held ?? []
    doubt = null
    for (const resume of held) resume()
  }

  function settleDoubt() {
    if (!doubt) return
    const pending = segmenter.speaking || parts.some((part) => part.text === null)
    if (pending && deps.now() - doubt.since < DOUBT_MAX_MS) return
    parts = []
    releaseDoubt()
  }

  function offerAfterCut() {
    if (!cutByVoice || phase !== 'listening' || pendingSpeech > 0 || segmenter.speaking) return
    if (parts.some((part) => part.text === null) || segmenter.silenceMs(deps.now()) < CUT_FALLBACK_AFTER_MS) return
    cutByVoice = false
    if (heard() !== '') return
    parts = []
    enqueueSay(VOICE_CUT_FALLBACK, ++token)
  }

  function silence() {
    carry = ''
    cutByVoice = false
    dropTurn()
  }

  /** Abandonne le tour en cours : sa voix se tait, ses textes restants ne seront pas lus. */
  function dropTurn() {
    droppedUpTo = token
    player?.stop()
    if (openTurn !== null && conversationId) void deps.cancel(conversationId).catch(() => undefined)
    openTurn = null
    setPhase('listening')
    releaseDoubt()
  }

  function afterSpeech() {
    if (phase === 'closed' || pendingSpeech > 0) return
    if (openTurn !== null) {
      setPhase('thinking')
      return
    }
    if (phase === 'speaking') resumeAt = deps.now() + LISTEN_AGAIN_MS
    if (phase !== 'listening') setPhase('listening')
  }

  function enqueueSay(raw: string, mine: number) {
    const text = speakableText(raw)
    if (!text) return
    emit({ type: 'assistant-text', text })
    pendingSpeech += 1
    speech = speech
      .then(() => speakText(text, mine))
      .catch((error: unknown) => emit({ type: 'error', message: `Voix : ${error instanceof Error ? error.message : 'échec'}` }))
      .finally(() => {
        pendingSpeech -= 1
        afterSpeech()
      })
  }

  async function speakText(text: string, mine: number) {
    if (mine <= droppedUpTo || phase === 'closed') return
    setPhase('speaking')
    readAloud = [...readAloud, text].slice(-READ_ALOUD_KEPT)
    if (!options.headset) {
      segmenter.reset()
      parts = []
    }
    const chunks = spokenChunks(text)
    let next = chunks.length > 0 ? speakChunk(chunks[0]!) : null
    for (let i = 0; i < chunks.length && next; i++) {
      const spoken = await next
      next = i + 1 < chunks.length ? speakChunk(chunks[i + 1]!) : null
      next?.catch(() => undefined)
      if (mine <= droppedUpTo || phase !== 'speaking') return
      await player?.play(spoken.audio)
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

  async function runTurn(text: string, news?: string, newsEventId?: number) {
    const mine = ++token
    openTurn = mine
    const current = () => mine > droppedUpTo && phase !== 'closed'
    let accepted = false
    let answered = false
    let completed = false
    const fallback = () => {
      if (answered || !current() || (news && !accepted)) return
      answered = true
      if (accepted) carry = ''
      enqueueSay(VOICE_TURN_FALLBACK, mine)
    }
    const handle = (line: VoiceTurnLine) => {
      if (mine <= droppedUpTo) return
      if (line.type === 'say') {
        // L'agent a commencé à répondre : une reprise de parole sera une nouvelle demande.
        carry = ''
        if (speakableText(line.text)) answered = true
        enqueueSay(line.text, mine)
      } else if (line.type === 'action') {
        answered = false
        emit({ type: 'action', tool: line.tool })
      } else if (line.type === 'done') {
        completed = true
        carry = ''
        if (!line.skipped && !line.cancelled) fallback()
        if (line.error) emit({ type: 'error', message: line.error })
        afterSpeech()
      }
    }
    const undoubted = async () => {
      while (doubt) {
        const { held } = doubt
        await new Promise<void>((resolve) => { held.push(resolve) })
      }
    }
    let release!: () => void
    const previous = settledChain
    settledChain = new Promise<void>((resolve) => { release = resolve })
    try {
      await previous
      if (!current()) return
      await deps.turn({ conversationId, text, ...(news ? { news, newsEventId } : {}) }, (line) => {
        if (line.type === 'conversation' || line.type === 'done') accepted = true
        if (line.type === 'conversation') {
          if (conversationId === null) emit({ type: 'conversation', projectId: line.projectId, conversationId: line.conversationId })
          conversationId = line.conversationId
        } else if (doubt) doubt.held.push(() => handle(line))
        else handle(line)
      })
      await undoubted()
      if (!completed && current()) {
        openTurn = null
        fallback()
        afterSpeech()
      }
    } catch (error) {
      await undoubted()
      if (current()) {
        openTurn = null
        fallback()
        emit({ type: 'error', message: error instanceof Error ? error.message : 'réponse impossible' })
        afterSpeech()
      }
    } finally {
      if (openTurn === mine) openTurn = null
      if (news && !accepted) deliveredNews.delete(`${news} ${newsEventId}`)
      release()
      afterSpeech()
    }
  }

  async function send(text: string) {
    parts = []
    carry = text
    cutByVoice = false
    if (!text) return
    setPhase('thinking')
    emit({ type: 'sent' })
    sentTurns += 1
    await runTurn(text)
  }

  function say(text: string) {
    const typed = text.trim()
    if (!typed || phase === 'closed' || conversationId === null) return
    const before = phase === 'speaking' ? '' : heard()
    if (phase !== 'listening') dropTurn()
    segmenter.reset()
    emit({ type: 'user-text', text: ` ${typed}` })
    void send([before, typed].filter(Boolean).join(' '))
  }

  function free(): boolean {
    return phase === 'listening' && openTurn === null && pendingSpeech === 0 && deps.now() >= resumeAt && segmenter.silenceMs(deps.now()) >= BARGE_IN_MS && !segmenter.speaking && parts.length === 0 && carry === ''
  }

  async function checkNews() {
    if (conversationId === null || newsPending || deps.now() - newsCheckedAt < NEWS_WATCH_MS) return
    newsPending = true
    try {
      const agents = await deps.agents(conversationId)
      emit({ type: 'agents', conversationIds: agents.map((agent) => agent.conversationId) })
      const current = new Set(agents.map((agent) => agent.conversationId))
      for (const id of pendingNews.keys()) if (!current.has(id)) pendingNews.delete(id)
      for (const agent of agents) {
        if (agent.news === null || deliveredNews.has(`${agent.conversationId} ${agent.news}`)) pendingNews.delete(agent.conversationId)
        else pendingNews.set(agent.conversationId, agent)
      }
    } catch {
      return
    } finally {
      newsPending = false
      newsCheckedAt = deps.now()
      deliverNews()
    }
  }

  function deliverNews() {
    if (!free()) return
    const agent = pendingNews.values().next().value
    if (!agent) return
    pendingNews.delete(agent.conversationId)
    deliveredNews.add(`${agent.conversationId} ${agent.news}`)
    setPhase('thinking')
    emit({ type: 'news', title: agent.title })
    void runTurn('', agent.conversationId, agent.news!)
  }

  function onChunk(raw: Int16Array) {
    if (phase === 'closed') return
    if (!isDigitalSilence(raw)) lastSoundAt = deps.now()
    const pcm = highPass.process(raw)
    if (muted) {
      if (options.muteWord.trim() && deps.now() >= resumeAt) unmuteWatch.push(pcm, deps.now())
      showMicrophone(0)
      afterChunk()
      return
    }
    if (phase === 'speaking' && !options.headset && (stopWordOn() || options.muteWord.trim())) stopWatch.push(pcm, deps.now())
    else stopWatch.flush()
    if (deps.now() < resumeAt || (phase === 'speaking' && !options.headset)) {
      showMicrophone(0)
      void checkNews()
      return
    }
    segmenter.push(pcm, deps.now())
    showMicrophone(levelSteps(pcm))
    if (segmenter.speechMs >= BARGE_IN_MS) {
      // Clément reprend la parole : avant la réponse, sa demande repart complétée dès que ses mots sont transcrits ; pendant la voix, elle se tait.
      if (phase === 'thinking' && openTurn !== null && conversationId) doubt ??= { since: deps.now(), held: [] }
      else if (phase === 'speaking') {
        carry = ''
        dropTurn()
        cutByVoice = true
      }
    }
    afterChunk()
  }

  function afterChunk() {
    settleDoubt()
    offerAfterCut()
    check()
    void checkNews()
    deliverNews()
  }

  return {
    async start() {
      player = deps.player()
      microphone = await deps.openMicrophone()
      lastSoundAt = deps.now()
      stopCapture = await deps.capture(microphone, onChunk)
      watch = setInterval(() => showMicrophone(shown.level), MICROPHONE_WATCH_MS)
      emit({ type: 'ready' })
      setPhase('thinking')
      await runTurn('')
      if (phase === 'thinking' && openTurn === null && pendingSpeech === 0) setPhase('listening')
    },
    flush,
    say,
    configure(next) {
      if (next.voice !== options.voice) voice = next.voice
      options = next
    },
    interrupt() {
      if (phase === 'speaking') silence()
    },
    mute(on) {
      setMuted(on)
    },
    async stop() {
      const wasOpen = openTurn !== null
      const pending = settledChain
      phase = 'closed'
      releaseDoubt()
      if (watch !== null) clearInterval(watch)
      stopCapture?.()
      microphone?.getTracks().forEach((track) => track.stop())
      player?.close()
      if (conversationId && wasOpen) {
        await deps.cancel(conversationId).catch(() => undefined)
        await pending
      }
      if (conversationId && sentTurns > 0) {
        await deps.turn({ conversationId, text: '', closing: true }, () => undefined).catch(() => undefined)
      }
      emit({ type: 'closed' })
    },
  }
}
