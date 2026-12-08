import { useSyncExternalStore } from 'react'

export type AnnouncementTone = 'ok' | 'info' | 'danger'

export interface AnnouncedRun {
  projectId: string
  projectName: string
  conversationId: string
  title: string
  kind: 'turn' | 'routine'
  outcome: 'done' | 'error' | 'cancelled'
  error?: string
}

export interface IslandAnnouncement {
  id: number
  runs: AnnouncedRun[]
  leaving: boolean
}

export interface AnnouncementSummary {
  tone: AnnouncementTone
  lead: string
  detail?: string
  word?: string
}

const listeners = new Set<() => void>()
let current: IslandAnnouncement | null = null
let pending: AnnouncedRun[] = []
let nextId = 1

function publish(next: IslandAnnouncement | null) {
  current = next
  for (const listener of listeners) listener()
}

function withRun(runs: AnnouncedRun[], run: AnnouncedRun): AnnouncedRun[] {
  return [...runs.filter((entry) => entry.conversationId !== run.conversationId), run]
}

export function announceRun(run: AnnouncedRun) {
  if (current === null) return publish({ id: nextId++, runs: [run], leaving: false })
  if (!current.leaving) return publish({ ...current, runs: withRun(current.runs, run) })
  pending = withRun(pending, run)
}

export function leaveAnnouncement(id: number) {
  if (current?.id !== id || current.leaving) return
  publish({ ...current, leaving: true })
}

export function finishAnnouncement(id: number) {
  if (current?.id !== id) return
  const queued = pending
  pending = []
  publish(queued.length > 0 ? { id: nextId++, runs: queued, leaving: false } : null)
}

export function resetAnnouncements() {
  pending = []
  publish(null)
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function getIslandAnnouncement(): IslandAnnouncement | null {
  return current
}

export function useIslandAnnouncement(): IslandAnnouncement | null {
  return useSyncExternalStore(subscribe, getIslandAnnouncement, getIslandAnnouncement)
}

export function summarizeAnnouncement(runs: AnnouncedRun[]): AnnouncementSummary {
  const failed = runs.filter((run) => run.outcome === 'error').length
  const tone: AnnouncementTone = failed > 0 ? 'danger'
    : runs.every((run) => run.outcome === 'cancelled') ? 'info'
    : 'ok'
  if (runs.length === 1) {
    const run = runs[0]!
    const feminine = run.kind === 'routine' ? 'e' : ''
    return {
      tone,
      lead: run.projectName,
      detail: run.title,
      word: run.outcome === 'error' ? 'en échec' : run.outcome === 'cancelled' ? `annulé${feminine}` : undefined,
    }
  }
  const routines = runs.every((run) => run.kind === 'routine')
  return {
    tone,
    lead: routines ? `${runs.length} routines terminées` : `${runs.length} tours terminés`,
    detail: failed > 0 ? `dont ${failed} en échec` : undefined,
  }
}
