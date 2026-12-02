import { describe, expect, test } from 'bun:test'
import { HighPass, isDigitalSilence, levelDb, levelSteps, Segmenter } from './voiceSegmenter'

const CHUNK = 1600

function voiced(amplitude = 3000): Int16Array {
  return Int16Array.from({ length: CHUNK }, (_, i) => (i % 2 === 0 ? amplitude : -amplitude))
}

function quiet(): Int16Array {
  return Int16Array.from({ length: CHUNK }, (_, i) => (i % 2 === 0 ? 10 : -10))
}

function harness() {
  const pieces: number[] = []
  const segmenter = new Segmenter({ segment: (pcm) => pieces.push(pcm.length / 16_000) })
  let now = 0
  const run = (chunk: () => Int16Array, ms: number) => {
    for (let elapsed = 0; elapsed < ms; elapsed += 100) segmenter.push(chunk(), (now += 100))
  }
  return { pieces, segmenter, run, now: () => now }
}

describe('Segmenter', () => {
  test('une pause de 600 ms clôt la prise de parole, avec le début de la parole', () => {
    const h = harness()
    h.run(quiet, 1000)
    h.run(voiced, 1000)
    h.run(quiet, 1000)
    h.run(voiced, 500)
    h.run(quiet, 1000)

    expect(h.pieces).toHaveLength(2)
    expect(h.pieces[0]).toBeGreaterThanOrEqual(1.7)
    expect(h.segmenter.speaking).toBe(false)
    expect(h.segmenter.silenceMs(h.now())).toBe(1000)
  })

  test('après 2,5 s de parole, une respiration de 200 ms découpe sans clore la prise de parole', () => {
    const h = harness()
    h.run(voiced, 3000)
    h.run(quiet, 200)

    expect(h.pieces).toHaveLength(1)
    expect(h.segmenter.speaking).toBe(true)
    expect(h.segmenter.speechMs).toBeGreaterThanOrEqual(3000)

    h.run(voiced, 1000)
    h.run(quiet, 700)
    expect(h.pieces).toHaveLength(2)
    expect(h.segmenter.speaking).toBe(false)
  })

  test('une parole continue est coupée avant 8 s, au moment le plus calme', () => {
    const h = harness()
    h.run(() => voiced(3000), 7000)
    h.run(() => voiced(1200), 100)
    h.run(() => voiced(3000), 1000)

    expect(h.pieces).toHaveLength(1)
    expect(h.pieces[0]).toBeCloseTo(7.1, 1)
    expect(h.segmenter.speaking).toBe(true)
  })

  test('aucun morceau fait seulement de silence', () => {
    const h = harness()
    h.run(voiced, 3000)
    h.run(quiet, 200)
    h.run(quiet, 600)

    expect(h.pieces).toHaveLength(1)
  })

  test('un bruit bref ne déclenche pas de morceau', () => {
    const h = harness()
    h.run(quiet, 100)
    h.run(voiced, 100)
    h.run(quiet, 1000)

    expect(h.pieces).toHaveLength(0)
  })
})

describe('micro', () => {
  const offset = (pcm: Int16Array) => pcm.map((sample) => sample - 1860)

  test('un décalage constant ne passe pas pour de la parole', () => {
    const pass = new HighPass()
    const h = harness()
    h.run(() => pass.process(offset(quiet())), 3000)
    expect(h.segmenter.speaking).toBe(false)

    h.run(() => pass.process(offset(voiced())), 1000)
    expect(h.segmenter.speaking).toBe(true)
    h.run(() => pass.process(offset(quiet())), 1000)
    expect(h.segmenter.speaking).toBe(false)
    expect(h.pieces).toHaveLength(1)
  })

  test('le filtre garde le niveau de la voix', () => {
    const pass = new HighPass()
    const voice = Int16Array.from({ length: CHUNK }, (_, i) => 3000 * Math.sin((2 * Math.PI * 300 * i) / 16_000) - 1860)
    pass.process(voice)
    expect(Math.abs(levelDb(pass.process(voice)) - 20 * Math.log10(3000 / Math.SQRT2 / 32768))).toBeLessThan(1)
  })

  test('le niveau va de 0 à 4, et seuls des zéros sont un silence numérique', () => {
    expect([quiet(), voiced(200), voiced(1000), voiced()].map(levelSteps)).toEqual([0, 1, 3, 4])
    expect(isDigitalSilence(new Int16Array(CHUNK))).toBe(true)
    expect(isDigitalSilence(quiet())).toBe(false)
  })
})
