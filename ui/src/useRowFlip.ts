import { useLayoutEffect, useRef, type RefObject } from 'react'

interface Placement {
  element: HTMLElement
  top: number
  left: number
  width: number
  group: string | null
}

const MAX_GROUP_CHANGES = 3
const EASING = 'cubic-bezier(0.16, 1, 0.3, 1)'

function layoutOffset(element: HTMLElement): { top: number; left: number } {
  let top = 0
  let left = 0
  let current: HTMLElement | null = element
  while (current) {
    top += current.offsetTop
    left += current.offsetLeft
    current = current.offsetParent as HTMLElement | null
  }
  return { top, left }
}

function placementsOf(root: HTMLElement): Map<string, Placement> {
  const placements = new Map<string, Placement>()
  for (const element of root.querySelectorAll<HTMLElement>('[data-conversation-id], [data-flip-key]')) {
    const id = element.dataset.conversationId
    const group = id ? element.closest<HTMLElement>('[data-group-key]')?.dataset.groupKey ?? null : null
    placements.set(id ?? element.dataset.flipKey!, { element, ...layoutOffset(element), width: element.offsetWidth, group })
  }
  return placements
}

function fadeOutGhost(root: HTMLElement, placement: Placement) {
  const source = placement.element
  const group = source.parentElement?.closest<HTMLElement>('[data-group-key]')
  const shell = group ? group.cloneNode(false) as HTMLElement : document.createElement('div')
  const ghost = source.cloneNode(true) as HTMLElement
  shell.removeAttribute('data-group-key')
  ghost.removeAttribute('data-flip-key')
  shell.append(ghost)
  shell.setAttribute('aria-hidden', 'true')
  shell.inert = true
  Object.assign(shell.style, {
    position: 'absolute', top: '0px', left: '0px', width: `${placement.width}px`,
    margin: '0', padding: '0', pointerEvents: 'none',
  })
  root.append(shell)
  const origin = layoutOffset(shell)
  shell.style.top = `${placement.top - origin.top}px`
  shell.style.left = `${placement.left - origin.left}px`
  const fade = shell.animate(
    [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-4px)' }],
    { duration: 160, easing: EASING, fill: 'forwards' },
  )
  const remove = () => shell.remove()
  fade.finished.then(remove, remove)
}

export function useRowFlip(rootRef: RefObject<HTMLElement | null>) {
  const previousRef = useRef<Map<string, Placement>>(new Map())

  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    const current = placementsOf(root)
    const previous = previousRef.current
    previousRef.current = current
    if (typeof root.animate !== 'function' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return

    const moved = new Set([...current]
      .filter(([key, placement]) => {
        const before = previous.get(key)
        return before?.group != null && placement.group !== null && before.group !== placement.group
      })
      .map(([key]) => key))
    if (moved.size === 0 || moved.size > MAX_GROUP_CHANGES) return
    const tokens = getComputedStyle(root)
    const raised = tokens.getPropertyValue('--bg-raised').trim() || 'transparent'
    const shadow = tokens.getPropertyValue('--shadow-popover').trim() || 'none'

    for (const [key, placement] of previous) {
      if (!current.has(key) && !placement.element.dataset.conversationId && !placement.element.isConnected) fadeOutGhost(root, placement)
    }

    for (const [key, { element, top }] of current) {
      const before = previous.get(key)
      const delta = before ? before.top - top : 0
      if (!before || (!element.dataset.conversationId && Math.abs(delta) >= 1)) {
        element.animate(
          [{ opacity: 0, transform: 'translateY(-6px)' }, { opacity: 1, transform: 'none' }],
          { duration: 320, delay: 120, easing: EASING, fill: 'backwards' },
        )
        continue
      }
      if (!moved.has(key)) {
        if (Math.abs(delta) >= 1) element.animate([{ transform: `translateY(${delta}px)` }, { transform: 'none' }], { duration: 380, easing: EASING })
        continue
      }
      const resting = getComputedStyle(element).backgroundColor
      element.style.zIndex = '6'
      const lift = element.animate([
        { transform: `translateY(${delta}px)`, backgroundColor: resting, boxShadow: 'none' },
        { transform: `translateY(${delta * 0.45}px) scale(1.025)`, backgroundColor: raised, boxShadow: shadow, offset: 0.4 },
        { transform: 'none', backgroundColor: resting, boxShadow: 'none' },
      ], { duration: 560, easing: EASING })
      const release = () => { element.style.zIndex = '' }
      lift.finished.then(release, release)
    }
  })
}
