import { useLayoutEffect, useRef, type RefObject } from 'react'

interface Placement {
  top: number
  group: string | null
}

interface Tracked {
  element: HTMLElement
  placement: Placement
}

const MAX_GROUP_CHANGES = 3
const EASING = 'cubic-bezier(0.16, 1, 0.3, 1)'

function layoutTop(element: HTMLElement): number {
  let top = 0
  let current: HTMLElement | null = element
  while (current) {
    top += current.offsetTop
    current = current.offsetParent as HTMLElement | null
  }
  return top
}

function placementsOf(root: HTMLElement): Map<string, Tracked> {
  const placements = new Map<string, Tracked>()
  for (const element of root.querySelectorAll<HTMLElement>('[data-conversation-id], [data-flip-key]')) {
    const id = element.dataset.conversationId
    const group = id ? element.closest<HTMLElement>('[data-group-key]')?.dataset.groupKey ?? null : null
    placements.set(id ?? element.dataset.flipKey!, { element, placement: { top: layoutTop(element), group } })
  }
  return placements
}

export function useRowFlip(rootRef: RefObject<HTMLElement | null>) {
  const previousRef = useRef<Map<string, Placement>>(new Map())

  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    const current = placementsOf(root)
    const previous = previousRef.current
    previousRef.current = new Map([...current].map(([key, { placement }]) => [key, placement]))
    if (typeof root.animate !== 'function' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return

    const moved = new Set([...current]
      .filter(([key, { placement }]) => {
        const before = previous.get(key)
        return before?.group != null && placement.group !== null && before.group !== placement.group
      })
      .map(([key]) => key))
    if (moved.size === 0 || moved.size > MAX_GROUP_CHANGES) return
    const tokens = getComputedStyle(root)
    const raised = tokens.getPropertyValue('--bg-raised').trim() || 'transparent'
    const shadow = tokens.getPropertyValue('--shadow-popover').trim() || 'none'

    for (const [key, { element, placement }] of current) {
      const before = previous.get(key)
      const delta = before ? before.top - placement.top : 0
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
