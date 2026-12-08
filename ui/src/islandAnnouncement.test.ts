import { afterEach, expect, test } from 'bun:test'
import { announceRun, finishAnnouncement, getIslandAnnouncement as current, leaveAnnouncement, resetAnnouncements, summarizeAnnouncement, type AnnouncedRun } from './islandAnnouncement'

afterEach(() => resetAnnouncements())

function run(index: number, overrides: Partial<AnnouncedRun> = {}): AnnouncedRun {
  return {
    projectId: 'p1', projectName: 'affilae-mono', conversationId: `c${index}`,
    title: `Conversation ${index}`, kind: 'turn', outcome: 'done', ...overrides,
  }
}

test('les fins rapprochées se regroupent dans l’annonce affichée', () => {
  announceRun(run(1))
  announceRun(run(2))
  announceRun(run(3))
  expect(current()?.runs.map((entry) => entry.conversationId)).toEqual(['c1', 'c2', 'c3'])
})

test('une conversation qui finit deux fois ne compte qu’une fois', () => {
  announceRun(run(1))
  announceRun(run(1, { outcome: 'error' }))
  expect(current()?.runs).toHaveLength(1)
  expect(current()?.runs[0]?.outcome).toBe('error')
})

test('une fin pendant le départ de la goutte attend l’annonce suivante', () => {
  announceRun(run(1))
  const first = current()!
  leaveAnnouncement(first.id)
  announceRun(run(2))
  announceRun(run(3))
  expect(current()?.runs).toHaveLength(1)
  finishAnnouncement(first.id)
  const next = current()!
  expect(next.id).not.toBe(first.id)
  expect(next.leaving).toBe(false)
  expect(next.runs.map((entry) => entry.conversationId)).toEqual(['c2', 'c3'])
  finishAnnouncement(next.id)
  expect(current()).toBeNull()
})

test('le résumé nomme le projet seul, ou compte les tours et les échecs', () => {
  expect(summarizeAnnouncement([run(1)])).toEqual({ tone: 'ok', lead: 'affilae-mono', detail: 'Conversation 1', word: undefined })
  expect(summarizeAnnouncement([run(1, { outcome: 'error' })]).word).toBe('en échec')
  expect(summarizeAnnouncement([run(1, { outcome: 'cancelled', kind: 'routine' })])).toMatchObject({ tone: 'info', word: 'annulée' })
  expect(summarizeAnnouncement([run(1), run(2), run(3)])).toEqual({ tone: 'ok', lead: '3 tours terminés', detail: undefined })
  expect(summarizeAnnouncement([run(1), run(2, { outcome: 'error' })])).toEqual({ tone: 'danger', lead: '2 tours terminés', detail: 'dont 1 en échec' })
  expect(summarizeAnnouncement([run(1, { kind: 'routine' }), run(2, { kind: 'routine' })]).lead).toBe('2 routines terminées')
})
