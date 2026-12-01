const CAPTURE_WORKLET = `
class Capture extends AudioWorkletProcessor {
  constructor() { super(); this.ratio = sampleRate / 16000; this.phase = 0; this.sum = 0; this.count = 0; this.out = [] }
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
  return new Int16Array(bytes.buffer)
}

export async function startPcm16Capture(stream: MediaStream, onChunk: (pcm: ArrayBuffer) => void) {
  const context = new AudioContext()
  const url = URL.createObjectURL(new Blob([CAPTURE_WORKLET], { type: 'application/javascript' }))
  await context.audioWorklet.addModule(url)
  URL.revokeObjectURL(url)
  const source = context.createMediaStreamSource(stream)
  const node = new AudioWorkletNode(context, 'pupitre-pcm16-capture')
  node.port.onmessage = (event: MessageEvent<ArrayBuffer>) => onChunk(event.data)
  source.connect(node)
  return () => {
    node.port.onmessage = null
    source.disconnect()
    node.disconnect()
    void context.close()
  }
}

export class Pcm16Player {
  private context = new AudioContext({ sampleRate: 24000 })
  private sources = new Set<AudioBufferSourceNode>()
  private playhead = 0

  play(pcm: Int16Array) {
    const buffer = this.context.createBuffer(1, pcm.length, 24000)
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
    void this.context.close()
  }
}
