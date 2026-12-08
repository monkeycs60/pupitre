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
