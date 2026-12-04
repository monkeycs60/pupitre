const MORPH_IN = { duration: 460, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
const MORPH_OUT = { duration: 220, easing: 'cubic-bezier(0.4, 0, 1, 1)' }

export function morphFromTrigger(
  panel: HTMLElement,
  trigger: HTMLElement,
  direction: 'in' | 'out',
  originX = 1,
): Animation | null {
  if (typeof panel.animate !== 'function' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return null
  const from = trigger.getBoundingClientRect()
  const to = panel.getBoundingClientRect()
  const left = Math.max(0, Math.round((to.width - from.width) * originX))
  const right = Math.max(0, Math.round(to.width - from.width - left))
  const bottom = Math.max(0, Math.round(to.height - from.height))
  const triggerFrame = {
    transform: `translate(${Math.round(from.left - to.left - left)}px, ${Math.round(from.top - to.top)}px)`,
    clipPath: `inset(0px ${right}px ${bottom}px ${left}px round ${from.height / 2}px)`,
    opacity: 0.4,
  }
  const radius = getComputedStyle(panel).borderTopLeftRadius || '14px'
  const panelFrame = { transform: 'translate(0px, 0px)', clipPath: `inset(-60px -60px -60px -60px round ${radius})`, opacity: 1 }
  const content = [...panel.children].map((child) => child.animate(
    direction === 'in' ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }],
    direction === 'in' ? { duration: 220, delay: 120, fill: 'backwards' } : { duration: 120, fill: 'forwards' },
  ))
  const frame = direction === 'in'
    ? panel.animate([triggerFrame, panelFrame], MORPH_IN)
    : panel.animate([panelFrame, triggerFrame], { ...MORPH_OUT, fill: 'forwards' })
  frame.addEventListener('cancel', () => content.forEach((animation) => animation.cancel()))
  return frame
}
