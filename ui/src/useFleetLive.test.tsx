import { afterEach, beforeEach, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'

if (typeof document === 'undefined') GlobalRegistrator.register()

const { act, cleanup, renderHook, waitFor } = await import('@testing-library/react')
const { useFleet, useLiveFleetItems } = await import('./useFleet')
import type { FleetItem } from './types'

const originalFetch = globalThis.fetch
const originalSocket = globalThis.WebSocket
const sockets: FakeSocket[] = []

class FakeSocket {
  listeners = new Map<string, Array<(event: { data?: string }) => void>>()
  constructor() { sockets.push(this) }
  addEventListener(type: string, listener: (event: { data?: string }) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener])
  }
  close() {}
  emit(snapshot: FleetItem[]) {
    for (const listener of this.listeners.get('message') ?? []) listener({ data: JSON.stringify(snapshot) })
  }
}

function agent(lastEvent: string, overrides: Partial<FleetItem> = {}): FleetItem {
  return {
    id: 'turn:c1',
    kind: 'turn',
    projectId: 'p1',
    projectName: 'Pupitre',
    conversationId: 'c1',
    title: 'Optimisation',
    provider: 'claude',
    model: 'opus',
    startedAt: '2026-12-08T10:00:00.000Z',
    lastEvent,
    ...overrides,
  }
}

beforeEach(() => {
  localStorage.clear()
  sockets.length = 0
  globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket
  globalThis.fetch = (() => new Promise<Response>(() => {})) as unknown as typeof fetch
})

afterEach(() => {
  cleanup()
  globalThis.fetch = originalFetch
  globalThis.WebSocket = originalSocket
})

test("ce que fait un agent rafraîchit ses lecteurs sans republier la flotte d'App", async () => {
  let fleetRenders = 0
  const fleet = renderHook(() => {
    fleetRenders += 1
    return useFleet()
  })
  await waitFor(() => expect(sockets).toHaveLength(1))
  act(() => sockets[0].emit([agent('outil · Read')]))
  expect(fleet.result.current.items.map((item) => item.lastEvent)).toEqual(['outil · Read'])
  const items = fleet.result.current.items
  const rendersBefore = fleetRenders

  const live = renderHook(() => useLiveFleetItems(items))
  act(() => sockets[0].emit([agent('réponse du modèle', { lastTool: { toolName: 'Bash', input: { command: 'ls' } } })]))

  expect(fleetRenders).toBe(rendersBefore)
  expect(fleet.result.current.items).toBe(items)
  expect(live.result.current[0].lastEvent).toBe('réponse du modèle')
  expect(live.result.current[0].lastTool?.toolName).toBe('Bash')

  act(() => sockets[0].emit([agent('réponse du modèle', { title: 'Nouveau titre' })]))
  expect(fleet.result.current.items[0].title).toBe('Nouveau titre')
})
