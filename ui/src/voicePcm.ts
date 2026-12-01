const CAPTURE_WORKLET = `
class Capture extends AudioWorkletProcessor {
  constructor(options) { super(); this.ratio = sampleRate / options.processorOptions.rate; this.phase = 0; this.sum = 0; this.count = 0; this.out = [] }
  process(inputs) {
    const channel = inputs[0] && inputs[0][0]
    if (!channel) return true
    for (let i = 0; i < channel.length; i++) {
      this.sum += channel[i]; this.count += 1; this.phase += 1
      if (this.phase >= this.ratio) {
        this.phase -= this.ratio
        this.out.push(this.sum / this.count)
        this.sum = 0; this.count = 0
      }
    }
    if (this.out.length >= 1600) {
      const pcm = new Int16Array(this.out.length)
      for (let i = 0; i < this.out.length; i++) pcm[i] = Math.max(-1, Math.min(1, this.out[i])) * 0x7fff
      this.port.postMessage(pcm.buffer, [pcm.buffer])
      this.out = []
    }
    return true
  }
}
registerProcessor('pupitre-pcm16-capture', Capture)
`

export function bytesToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

export function base64ToInt16(data: string): Int16Array {
  const binary = atob(data)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Int16Array(bytes.buffer, 0, bytes.length >> 1)
}

export async function startPcm16Capture(stream: MediaStream, rate: number, onChunk: (pcm: ArrayBuffer) => void) {
  const context = new AudioContext()
  const url = URL.createObjectURL(new Blob([CAPTURE_WORKLET], { type: 'application/javascript' }))
  await context.audioWorklet.addModule(url)
  URL.revokeObjectURL(url)
  const source = context.createMediaStreamSource(stream)
  const node = new AudioWorkletNode(context, 'pupitre-pcm16-capture', { processorOptions: { rate } })
  node.port.onmessage = (event: MessageEvent<ArrayBuffer>) => onChunk(event.data)
  source.connect(node)
  return () => {
    node.port.onmessage = null
    source.disconnect()
    node.disconnect()
    if (context.state !== 'closed') void context.close().catch(() => undefined)
  }
}

export class Pcm16Player {
  private context = new AudioContext()
  private sources = new Set<AudioBufferSourceNode>()
  private playhead = 0
  private rate: number

  constructor(rate: number) {
    this.rate = rate
  }

  play(pcm: Int16Array) {
    if (pcm.length === 0) return
    const buffer = this.context.createBuffer(1, pcm.length, this.rate)
    const channel = buffer.getChannelData(0)
    for (let i = 0; i < pcm.length; i++) channel[i] = pcm[i] / 0x8000
    const source = this.context.createBufferSource()
    source.buffer = buffer
    source.connect(this.context.destination)
    this.playhead = Math.max(this.playhead, this.context.currentTime)
    source.start(this.playhead)
    this.playhead += buffer.duration
    this.sources.add(source)
    source.onended = () => this.sources.delete(source)
  }

  flush() {
    for (const source of this.sources) source.stop()
    this.sources.clear()
    this.playhead = 0
  }

  close() {
    this.flush()
    if (this.context.state !== 'closed') void this.context.close().catch(() => undefined)
  }
}
