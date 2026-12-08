export const RATE = 16_000

export const SEGMENTER = {
  startMs: 200,
  preRollMs: 300,
  /** Silence qui clôt une prise de parole. */
  endPauseMs: 600,
  /** Au-delà de cette durée, une respiration suffit à découper. */
  softCutAfterMs: 2500,
  microPauseMs: 200,
  /** Une respiration ou un claquement de langue ne fait pas un morceau : Whisper y invente du texte. */
  minVoicedMs: 300,
  maxPieceMs: 8000,
  quietSearchChunks: 15,
  minDb: -50,
  marginDb: 12,
}

export function levelDb(chunk: Int16Array): number {
  if (chunk.length === 0) return -120
  let sum = 0
  for (const sample of chunk) sum += sample * sample
  const rms = Math.sqrt(sum / chunk.length)
  return rms > 0 ? 20 * Math.log10(rms / 32768) : -120
}

const HIGH_PASS_HZ = 80

export function isDigitalSilence(pcm: Int16Array): boolean {
  return pcm.every((sample) => sample === 0)
}

/** Certains micros ont une composante continue de -25 dB, au-dessus du seuil de parole du Segmenter. */
export class HighPass {
  private last: number | null = null
  private out = 0
  private readonly keep = 1 - (2 * Math.PI * HIGH_PASS_HZ) / RATE

  process(pcm: Int16Array): Int16Array {
    return pcm.map((sample) => {
      this.out = this.keep * (this.out + sample - (this.last ?? sample))
      this.last = sample
      return Math.max(-32768, Math.min(32767, Math.round(this.out)))
    })
  }
}

export function levelSteps(pcm: Int16Array): number {
  return Math.max(0, Math.min(4, Math.ceil((levelDb(pcm) + 48) / 8)))
}

type Chunk = { pcm: Int16Array; level: number; voiced: boolean }

/**
 * Découpe le flux du micro en morceaux courts pendant que Clément parle :
 * à chaque respiration après softCutAfterMs, de force au moment le plus calme
 * avant maxPieceMs, et à la fin de la prise de parole après endPauseMs.
 */
export class Segmenter {
  private floor = -60
  private voicedMs = 0
  private unvoicedMs = 0
  private utteranceMs = 0
  private inSpeech = false
  private current: Chunk[] = []
  private preRoll: Chunk[] = []
  private lastVoicedAt: number | null = null
  private on: { segment(pcm: Int16Array): void }

  constructor(on: { segment(pcm: Int16Array): void }) {
    this.on = on
  }

  get speaking(): boolean {
    return this.inSpeech
  }

  /** Durée de la prise de parole en cours, tous morceaux confondus. */
  get speechMs(): number {
    return this.inSpeech ? this.utteranceMs : 0
  }

  silenceMs(now: number): number {
    return this.lastVoicedAt === null ? Number.POSITIVE_INFINITY : now - this.lastVoicedAt
  }

  push(pcm: Int16Array, now: number) {
    const ms = (pcm.length / RATE) * 1000
    const level = levelDb(pcm)
    const voiced = level > Math.max(SEGMENTER.minDb, this.floor + SEGMENTER.marginDb)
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
    const chunk = { pcm, level, voiced }
    if (!this.inSpeech) {
      this.preRoll.push(chunk)
      while (this.preRoll.length > 1 && duration(this.preRoll) > SEGMENTER.preRollMs + ms) this.preRoll.shift()
      if (this.voicedMs >= SEGMENTER.startMs) {
        this.inSpeech = true
        this.utteranceMs = duration(this.preRoll)
        this.current = this.preRoll
        this.preRoll = []
      }
      return
    }
    this.current.push(chunk)
    this.utteranceMs += ms
    if (this.unvoicedMs >= SEGMENTER.endPauseMs) {
      this.close()
      return
    }
    const length = duration(this.current)
    if (length >= SEGMENTER.softCutAfterMs && this.unvoicedMs >= SEGMENTER.microPauseMs) this.emit(this.current.length)
    else if (length >= SEGMENTER.maxPieceMs) this.emit(this.quietestCut())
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
    this.utteranceMs = 0
    this.lastVoicedAt = null
  }

  private quietestCut(): number {
    const from = Math.max(0, this.current.length - SEGMENTER.quietSearchChunks)
    let quietest = from
    for (let i = from + 1; i < this.current.length; i++) {
      if (this.current[i]!.level < this.current[quietest]!.level) quietest = i
    }
    return quietest + 1
  }

  private emit(count: number) {
    const piece = this.current.slice(0, count)
    this.current = this.current.slice(count)
    if (duration(piece.filter((chunk) => chunk.voiced)) >= SEGMENTER.minVoicedMs) this.on.segment(concat(piece.map((chunk) => chunk.pcm)))
  }

  private close() {
    this.emit(this.current.length)
    this.inSpeech = false
    this.voicedMs = 0
    this.utteranceMs = 0
  }
}

function duration(chunks: Chunk[]): number {
  return (chunks.reduce((total, chunk) => total + chunk.pcm.length, 0) / RATE) * 1000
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
