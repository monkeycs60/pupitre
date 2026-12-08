import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type RefObject } from 'react'
import { finishAnnouncement, leaveAnnouncement, summarizeAnnouncement, type AnnouncementTone, type IslandAnnouncement } from './islandAnnouncement'

const HOLD_MS: Record<AnnouncementTone, number> = { ok: 2200, info: 2200, danger: 5000 }
const DROP_LEFT = 6
const DOT = 8

function subscribeVisibility(listener: () => void) {
  document.addEventListener('visibilitychange', listener)
  return () => document.removeEventListener('visibilitychange', listener)
}

const pageVisible = () => document.visibilityState !== 'hidden'

function ToneMark({ tone }: { tone: AnnouncementTone }) {
  const path = tone === 'danger' ? 'M3.4 3.4l5.2 5.2M8.6 3.4 3.4 8.6'
    : tone === 'info' ? 'M3.5 6h5'
    : 'M2.6 6.2 5 8.5l4.4-5'
  return (
    <span className="island-drop-mark" aria-hidden="true">
      <svg width="10" height="10" viewBox="0 0 12 12" fill="none">
        <path d={path} pathLength={1} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  )
}

function describe(announcement: IslandAnnouncement): string {
  if (announcement.runs.length === 1) {
    const run = announcement.runs[0]!
    return run.error ? `${run.projectName} · ${run.title}\n${run.error}` : `${run.projectName} · ${run.title}`
  }
  return announcement.runs
    .map((run) => `${run.projectName} · ${run.title}${run.outcome === 'error' ? ' (en échec)' : ''}`)
    .join('\n')
}

export function IslandDrop({ announcement, pillRef, hidden, onOpen }: {
  announcement: IslandAnnouncement
  pillRef: RefObject<HTMLButtonElement | null>
  hidden: boolean
  onOpen: (announcement: IslandAnnouncement) => void
}) {
  const ref = useRef<HTMLButtonElement>(null)
  const visible = useSyncExternalStore(subscribeVisibility, pageVisible, () => true)
  const summary = summarizeAnnouncement(announcement.runs)
  const hold = HOLD_MS[summary.tone]
  const { id, leaving } = announcement
  const count = announcement.runs.length

  useLayoutEffect(() => {
    const pill = pillRef.current
    const drop = ref.current
    if (!pill || !drop) return
    const badge = pill.querySelector<HTMLElement>('.fleet-island-badge')
    pill.style.minWidth = `${DROP_LEFT + drop.offsetWidth + (badge ? badge.offsetWidth + 20 : 10)}px`
    return () => { pill.style.minWidth = '' }
  }, [pillRef, id, count])

  useEffect(() => {
    if (leaving || !visible) return
    const timer = window.setTimeout(() => leaveAnnouncement(id), hold)
    return () => window.clearTimeout(timer)
  }, [id, count, leaving, visible, hold])

  useLayoutEffect(() => {
    if (!leaving) return
    const drop = ref.current
    const finish = () => finishAnnouncement(id)
    if (!drop || typeof drop.animate !== 'function') return finish()
    let animation: Animation
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      animation = drop.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, fill: 'forwards' })
    } else {
      const pill = pillRef.current
      const badge = pill?.querySelector<HTMLElement>('.fleet-island-badge')
      const target = badge ? badge.offsetLeft + 11 : (pill?.offsetWidth ?? 0) - 14
      const dx = target - (drop.offsetLeft + DOT / 2)
      const dot = { width: `${DOT}px`, height: `${DOT}px` }
      animation = drop.animate([
        { width: `${drop.offsetWidth}px`, height: `${drop.offsetHeight}px`, transform: 'translate(0, -50%)', easing: 'cubic-bezier(0.4, 0, 0.2, 1)' },
        { ...dot, transform: 'translate(0, -50%)', offset: 0.3, easing: 'cubic-bezier(0.6, 0, 0.25, 1)' },
        { ...dot, transform: `translate(${dx}px, -50%)`, opacity: 1, offset: 0.9 },
        { ...dot, transform: `translate(${dx}px, -50%)`, opacity: 0 },
      ], { duration: 900, fill: 'forwards' })
    }
    animation.finished.then(finish, () => {})
    return () => animation.cancel()
  }, [pillRef, id, leaving])

  return (
    <button
      ref={ref}
      type="button"
      className={`island-drop is-${summary.tone}${leaving ? ' is-leaving' : ''}`}
      style={hidden ? { visibility: 'hidden' } : undefined}
      title={describe(announcement)}
      aria-label={[summary.lead, summary.detail, summary.word].filter(Boolean).join(' · ')}
      tabIndex={leaving ? -1 : undefined}
      onClick={() => {
        onOpen(announcement)
        finishAnnouncement(id)
      }}
    >
      <ToneMark tone={summary.tone} />
      <strong>{summary.lead}</strong>
      {summary.detail ? <span className="island-drop-detail">{summary.detail}</span> : null}
      {summary.word ? <span className="island-drop-word">{summary.word}</span> : null}
    </button>
  )
}
