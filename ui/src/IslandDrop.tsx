import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { finishAnnouncement, leaveAnnouncement, summarizeAnnouncement, type AnnouncementSummary, type AnnouncementTone, type IslandAnnouncement } from './islandAnnouncement'

const HOLD_MS: Record<AnnouncementTone, number> = { ok: 2200, info: 2200, danger: 5000 }
const DROP_LEFT = 6
const DOT = 8

function subscribeVisibility(listener: () => void) {
  document.addEventListener('visibilitychange', listener)
  return () => document.removeEventListener('visibilitychange', listener)
}

const pageVisible = () => document.visibilityState !== 'hidden'
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true

function SummaryText({ summary, phase, onAnimationEnd }: { summary: AnnouncementSummary; phase?: 'in' | 'out'; onAnimationEnd?: () => void }) {
  return (
    <span className={`island-drop-text${phase ? ` is-${phase}` : ''}`} aria-hidden={phase === 'out' ? 'true' : undefined} onAnimationEnd={onAnimationEnd}>
      <strong>{summary.lead}</strong>
      {summary.detail ? <span className="island-drop-detail">{summary.detail}</span> : null}
      {summary.word ? <span className="island-drop-word">{summary.word}</span> : null}
    </span>
  )
}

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
  const summaryKey = [summary.tone, summary.lead, summary.detail, summary.word].join('|')
  const [label, setLabel] = useState({ key: summaryKey, summary, outgoing: null as AnnouncementSummary | null, swaps: 0 })
  if (label.key !== summaryKey) setLabel({ key: summaryKey, summary, outgoing: label.summary, swaps: label.swaps + 1 })
  const lastWidth = useRef(0)
  const widthAnimation = useRef<Animation | null>(null)

  useLayoutEffect(() => {
    const pill = pillRef.current
    const drop = ref.current
    if (!pill || !drop) return
    const running = widthAnimation.current?.playState === 'running' ? widthAnimation.current : null
    const from = running ? drop.offsetWidth : lastWidth.current
    running?.cancel()
    const to = drop.offsetWidth
    lastWidth.current = to
    const badge = pill.querySelector<HTMLElement>('.fleet-island-badge')
    pill.style.minWidth = `${DROP_LEFT + to + (badge ? badge.offsetWidth + 20 : 10)}px`
    if (from > 0 && from !== to && typeof drop.animate === 'function' && !reducedMotion()) {
      widthAnimation.current = drop.animate([{ width: `${from}px` }, { width: `${to}px` }], { duration: 380, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' })
    }
  }, [pillRef, summaryKey])

  useLayoutEffect(() => {
    const pill = pillRef.current
    return () => { if (pill) pill.style.minWidth = '' }
  }, [pillRef])

  useEffect(() => {
    if (leaving || !visible) return
    const timer = window.setTimeout(() => leaveAnnouncement(id), hold)
    return () => window.clearTimeout(timer)
  }, [id, summaryKey, leaving, visible, hold])

  useLayoutEffect(() => {
    if (!leaving) return
    const drop = ref.current
    const finish = () => finishAnnouncement(id)
    if (!drop || typeof drop.animate !== 'function') return finish()
    widthAnimation.current?.cancel()
    let animation: Animation
    if (reducedMotion()) {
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
      <ToneMark key={summary.tone} tone={summary.tone} />
      {label.outgoing ? (
        <SummaryText
          key={`out-${label.swaps}`}
          summary={label.outgoing}
          phase="out"
          onAnimationEnd={() => setLabel((current) => current.swaps === label.swaps ? { ...current, outgoing: null } : current)}
        />
      ) : null}
      <SummaryText key={`in-${label.swaps}`} summary={summary} phase={label.swaps > 0 ? 'in' : undefined} />
    </button>
  )
}
