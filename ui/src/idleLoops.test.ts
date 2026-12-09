import { afterEach, expect, setSystemTime, test } from 'bun:test'
import { restLoops, wakeLoops } from './idleLoops'

function fakeAnimation(iterations: number, animationName = 'live-dot-wave', target: Element | null = null) {
  const animation = {
    animationName,
    playState: 'running' as AnimationPlayState,
    effect: { getTiming: () => ({ iterations }), target, pseudoElement: null },
    pause() { animation.playState = 'paused' },
    play() { animation.playState = 'running' },
  }
  return animation
}

function fakeWindow(animations: ReturnType<typeof fakeAnimation>[]) {
  const listeners = new Map<string, (event?: unknown) => void>()
  const timers: Array<() => void> = []
  const doc = {
    focused: true,
    visibilityState: 'visible',
    hasFocus: () => doc.focused,
    getAnimations: () => animations,
    addEventListener: (type: string, listener: () => void) => listeners.set(`doc:${type}`, listener),
    removeEventListener: () => {},
  }
  const win = {
    document: doc,
    setTimeout: (callback: () => void, delay?: number) => {
      if (!delay) callback()
      else timers.push(callback)
      return timers.length
    },
    clearTimeout: () => { timers.length = 0 },
    addEventListener: (type: string, listener: () => void) => listeners.set(type, listener),
    removeEventListener: () => {},
  } as unknown as Window
  return {
    win,
    doc,
    fire: (type: string, event?: unknown) => listeners.get(type)!(event),
    runTimers: () => timers.splice(0).forEach((callback) => callback()),
  }
}

function cycleEnd(animation: ReturnType<typeof fakeAnimation>) {
  const target = animation.effect.target as Element
  return { target, animationName: animation.animationName, pseudoElement: '' }
}

function loopOn(name?: string) {
  const element = document.createElement('i')
  const animation = fakeAnimation(Infinity, name, element)
  element.getAnimations = () => [animation as unknown as Animation]
  return animation
}

test('fige les boucles sans focus et les relance au retour, sans toucher aux animations finies', () => {
  const loop = fakeAnimation(Infinity)
  const entrance = fakeAnimation(1)
  const { win, doc, fire } = fakeWindow([loop, entrance])
  restLoops(win)
  expect(loop.playState).toBe('running')

  doc.focused = false
  fire('blur')
  expect(loop.playState).toBe('paused')
  expect(entrance.playState).toBe('running')

  doc.focused = true
  fire('focus')
  expect(loop.playState).toBe('running')
})

test('garde les boucles actives quand le focus passe dans une iframe de la page', () => {
  const loop = fakeAnimation(Infinity)
  const { win, fire } = fakeWindow([loop])
  restLoops(win)
  fire('blur')
  expect(loop.playState).toBe('running')
})

afterEach(() => setSystemTime())

test('une boucle s’arrête au bout de son cycle et un réveil lui en fait rejouer un', () => {
  const loop = loopOn()
  const { win, fire } = fakeWindow([loop])
  restLoops(win, 0)

  fire('doc:animationiteration', cycleEnd(loop))
  expect(loop.playState).toBe('paused')

  wakeLoops()
  expect(loop.playState).toBe('running')
})

test('un réveil pendant la période attend sa fin au lieu de relancer aussitôt', () => {
  const loop = loopOn()
  const { win, fire, runTimers } = fakeWindow([loop])
  restLoops(win, 10_000)
  fire('doc:animationiteration', cycleEnd(loop))

  wakeLoops()
  wakeLoops()
  expect(loop.playState).toBe('paused')

  runTimers()
  expect(loop.playState).toBe('running')
})

test('une attente lancée par l’utilisateur tourne sans s’arrêter au bout du cycle', () => {
  const spinner = loopOn('jarvis-spin')
  const { win, fire } = fakeWindow([spinner])
  restLoops(win)

  fire('doc:animationiteration', cycleEnd(spinner))
  expect(spinner.playState).toBe('running')
})

test('une boucle qui apparaît hors du réveil attend le suivant', () => {
  setSystemTime(new Date('2026-12-09T22:00:00Z'))
  const early = loopOn()
  const late = loopOn()
  const { win, fire, runTimers } = fakeWindow([early, late])
  restLoops(win, 10_000)

  fire('doc:animationstart', cycleEnd(early))
  expect(early.playState).toBe('running')

  setSystemTime(new Date('2026-12-09T22:00:04Z'))
  fire('doc:animationstart', cycleEnd(late))
  expect(late.playState).toBe('paused')

  wakeLoops()
  runTimers()
  expect(late.playState).toBe('running')
})
