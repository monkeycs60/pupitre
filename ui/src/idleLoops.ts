import { useSyncExternalStore } from 'react'

const LOOP_PERIOD_MS = 10_000
/** Couvre les boucles montées dans le même rendu que le réveil. */
const AWAKE_MS = 500

/** Attentes déclenchées par l'utilisateur : elles tournent tant que la fenêtre a le focus. */
const CONTINUOUS_LOOPS = new Set([
  'app-restart-spin',
  'g-dots',
  'jarvis-spin',
  'pui-pending',
  'skeleton-pulse',
  'voice-listening',
])

function isLoop(animation: Animation): boolean {
  return animation.effect?.getTiming().iterations === Infinity
}

function nameOf(animation: Animation): string | undefined {
  return (animation as Animation & { animationName?: string }).animationName
}

function restsBetweenWakes(animation: Animation): boolean {
  return isLoop(animation) && !CONTINUOUS_LOOPS.has(nameOf(animation) ?? '')
}

function setLoopsPaused(animations: Animation[], paused: boolean) {
  for (const animation of animations) {
    if (!isLoop(animation)) continue
    if (paused && animation.playState === 'running') animation.pause()
    else if (!paused && animation.playState === 'paused') animation.play()
  }
}

let wake = () => {}

/** Signale du nouveau chez un agent : les boucles au repos rejouent un cycle. */
export function wakeLoops() {
  wake()
}

/**
 * Sous WebKitGTK, une seule animation en boucle, même un carré de 8 px hors de
 * l'app, impose une image complète à chaque rafraîchissement : ≈ 30 % d'un
 * cœur. Sans focus, toutes les boucles se figent. Avec le focus, chacune
 * s'arrête à la fin de son cycle, et `wakeLoops` en rejoue un, au plus une
 * fois par période. Une boucle qui apparaît hors de ce réveil attend le
 * suivant ; seules les CONTINUOUS_LOOPS tournent sans arrêt.
 */
export function restLoops(win: Window = window, periodMs = LOOP_PERIOD_MS) {
  const doc = win.document
  let frozen = false
  let nextWakeAt = 0
  let awakeUntil = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const play = () => {
    timer = undefined
    if (frozen) return
    const now = Date.now()
    nextWakeAt = now + periodMs
    awakeUntil = now + AWAKE_MS
    setLoopsPaused(doc.getAnimations(), false)
  }
  wake = () => {
    if (frozen || timer !== undefined) return
    const wait = nextWakeAt - Date.now()
    if (wait <= 0) play()
    else timer = win.setTimeout(play, wait)
  }
  const sync = () => {
    const nextFrozen = doc.visibilityState === 'hidden' || !doc.hasFocus()
    if (nextFrozen === frozen) return
    frozen = nextFrozen
    if (frozen) {
      win.clearTimeout(timer)
      timer = undefined
      setLoopsPaused(doc.getAnimations(), true)
      return
    }
    nextWakeAt = 0
    wake()
  }
  // Le focus passe d'abord par un état transitoire sans focus quand il entre
  // dans une iframe : `hasFocus()` ne devient vrai qu'à la tâche suivante.
  const syncLater = () => win.setTimeout(sync, 0)
  const pauseEventLoop = (event: AnimationEvent) => {
    const target = event.target
    if (!(target instanceof Element)) return
    const pseudo = event.pseudoElement || null
    for (const animation of target.getAnimations({ subtree: true })) {
      const effect = animation.effect as KeyframeEffect | null
      if (effect?.target !== target || (effect.pseudoElement || null) !== pseudo) continue
      if (nameOf(animation) !== event.animationName || !restsBetweenWakes(animation)) continue
      if (animation.playState === 'running') animation.pause()
    }
  }
  const restStarted = (event: AnimationEvent) => {
    if (frozen && event.target instanceof Element) setLoopsPaused(event.target.getAnimations({ subtree: true }), true)
    else if (Date.now() >= awakeUntil) pauseEventLoop(event)
  }
  win.addEventListener('blur', syncLater)
  win.addEventListener('focus', sync)
  doc.addEventListener('visibilitychange', sync)
  doc.addEventListener('animationstart', restStarted, true)
  doc.addEventListener('animationiteration', pauseEventLoop, true)
  sync()
  wake()
}

function subscribeWindowActive(listener: () => void) {
  window.addEventListener('focus', listener)
  window.addEventListener('blur', listener)
  document.addEventListener('visibilitychange', listener)
  return () => {
    window.removeEventListener('focus', listener)
    window.removeEventListener('blur', listener)
    document.removeEventListener('visibilitychange', listener)
  }
}

function windowActive(): boolean {
  return document.visibilityState !== 'hidden' && document.hasFocus()
}

/** Même règle que `restLoops` sans focus, pour les animations dessinées en canvas. */
export function useWindowActive(): boolean {
  return useSyncExternalStore(subscribeWindowActive, windowActive, () => true)
}
