import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { getConversationOutcome, getFleet } from './api'
import { reconnectDelayMs } from './backoff'
import { wakeLoops } from './idleLoops'
import { webSocketUrl } from './transport'
import type { FleetItem } from './types'

const FLEET_HISTORY_KEY = 'pupitre.fleet-history'
export const FLEET_HISTORY_LIMIT = 20

/**
 * Mémoire locale uniquement : le backend ne publie pas encore de résultat
 * final pour un run qui sort du snapshot actif.
 */
export type FleetOutcome = 'done' | 'error' | 'cancelled'

export interface FleetHistoryItem extends FleetItem {
  leftActiveAt: string
  /** Issue lue après la sortie du flux ; absente pour un agent délégué ou si la lecture a échoué. */
  outcome?: FleetOutcome
  outcomeError?: string
}

function isFleetItem(value: unknown): value is FleetItem {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Partial<FleetItem>
  return typeof item.id === 'string'
    && (item.kind === 'turn' || item.kind === 'subtask' || item.kind === 'routine')
    && typeof item.projectId === 'string'
    && typeof item.projectName === 'string'
    && typeof item.conversationId === 'string'
    && typeof item.title === 'string'
    && (item.provider === 'claude' || item.provider === 'codex' || item.provider === 'grok' || item.provider === 'reasonix')
    && typeof item.model === 'string'
    && typeof item.startedAt === 'string'
    && typeof item.lastEvent === 'string'
}

function isFleetHistoryItem(value: unknown): value is FleetHistoryItem {
  const outcome = (value as FleetHistoryItem).outcome
  return isFleetItem(value)
    && typeof (value as FleetHistoryItem).leftActiveAt === 'string'
    && (outcome === undefined || outcome === 'done' || outcome === 'error' || outcome === 'cancelled')

}

function storage(): Storage | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

export function loadFleetHistory(): FleetHistoryItem[] {
  const localStorage = storage()
  if (localStorage === null) return []
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(FLEET_HISTORY_KEY) ?? '[]')
    if (!Array.isArray(parsed)) return []
    const seen = new Set<string>()
    return parsed
      .filter(isFleetHistoryItem)
      .filter((item) => {
        if (seen.has(item.id)) return false
        seen.add(item.id)
        return true
      })
      .slice(0, FLEET_HISTORY_LIMIT)
  } catch {
    return []
  }
}

function persistFleetHistory(history: FleetHistoryItem[]): void {
  const localStorage = storage()
  if (localStorage === null) return
  try {
    localStorage.setItem(FLEET_HISTORY_KEY, JSON.stringify(history.slice(0, FLEET_HISTORY_LIMIT)))
  } catch {
    // Le flux Fleet reste utilisable si le stockage est indisponible ou plein.
  }
}

/**
 * Compare deux snapshots successifs. Seuls les ids réellement sortis du
 * snapshot précédent sont mémorisés ; une reconnexion sans nouveau snapshot
 * ne peut donc pas fabriquer un run terminé.
 */
export function rememberDepartedFleetRuns(
  previous: FleetItem[],
  next: FleetItem[],
  history: FleetHistoryItem[],
  leftActiveAt: string,
): FleetHistoryItem[] {
  const activeIds = new Set(next.map((item) => item.id))
  const retained = history.filter((item) => !activeIds.has(item.id))
  const knownIds = new Set(retained.map((item) => item.id))
  const departed = previous
    .filter((item) => !activeIds.has(item.id) && !knownIds.has(item.id))
    .map((item): FleetHistoryItem => ({
      ...item,
      leftActiveAt,
    }))

  return [...departed.reverse(), ...retained].slice(0, FLEET_HISTORY_LIMIT)
}

function parseFleetSnapshot(value: unknown): FleetItem[] | null {
  if (!Array.isArray(value) || !value.every(isFleetItem)) return null
  return value
}

let liveFleet: FleetItem[] = []
const liveFleetListeners = new Set<() => void>()

function publishLiveFleet(items: FleetItem[]): void {
  liveFleet = items
  for (const listener of liveFleetListeners) listener()
}

function subscribeLiveFleet(listener: () => void): () => void {
  liveFleetListeners.add(listener)
  return () => liveFleetListeners.delete(listener)
}

function readLiveFleet(): FleetItem[] {
  return liveFleet
}

/** Ce que fait chaque agent change presque chaque seconde : `useFleet` ne le
 *  republie pas, seuls les composants qui l'affichent le lisent ici. */
export function useLiveFleetItems(items: FleetItem[]): FleetItem[] {
  const live = useSyncExternalStore(subscribeLiveFleet, readLiveFleet, readLiveFleet)
  return useMemo(() => {
    if (live.length === 0) return items
    const byId = new Map(live.map((item) => [item.id, item]))
    return items.map((item) => byId.get(item.id) ?? item)
  }, [items, live])
}

function fleetMembershipKey(items: FleetItem[]): string {
  return JSON.stringify(items.map(({ lastEvent: _lastEvent, lastTool: _lastTool, ...stable }) => stable))
}

export interface FleetState {
  items: FleetItem[]
  history: FleetHistoryItem[]
  connected: boolean
}

/** Applique une issue lue à l'entrée d'historique du run concerné. */
export function withFleetOutcome(
  history: FleetHistoryItem[],
  id: string,
  outcome: FleetOutcome,
  error: string | null,
): FleetHistoryItem[] {
  return history.map((item) => item.id === id
    ? { ...item, outcome, ...(error ? { outcomeError: error } : {}) }
    : item)
}

export function useFleet(onSettled?: (item: FleetHistoryItem) => void): FleetState {
  const [items, setItems] = useState<FleetItem[]>([])
  const [history, setHistory] = useState<FleetHistoryItem[]>(loadFleetHistory)
  const [connected, setConnected] = useState(false)
  const activeRef = useRef<FleetItem[]>([])
  const historyRef = useRef(history)
  const onSettledRef = useRef(onSettled)
  onSettledRef.current = onSettled

  useEffect(() => {
    let disposed = false
    let socket: WebSocket | null = null
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    let failedAttempts = 0
    const controller = new AbortController()

    function applySnapshot(snapshot: FleetItem[]) {
      // Un nouvel état dans ce hook re-rend App, donc tout l'arbre : il ne suit
      // que les entrées et sorties d'agents et leurs titres.
      if (JSON.stringify(snapshot) === JSON.stringify(activeRef.current)) return
      wakeLoops()
      publishLiveFleet(snapshot)
      if (fleetMembershipKey(snapshot) === fleetMembershipKey(activeRef.current)) {
        activeRef.current = snapshot
        return
      }
      const nextHistory = rememberDepartedFleetRuns(
        activeRef.current,
        snapshot,
        historyRef.current,
        new Date().toISOString(),
      )
      const known = new Set(historyRef.current.map((item) => item.id))
      const departed = nextHistory.filter((item) => !known.has(item.id) && item.kind !== 'subtask')
      activeRef.current = snapshot
      historyRef.current = nextHistory
      setItems(snapshot)
      setHistory(nextHistory)
      persistFleetHistory(nextHistory)
      for (const item of departed) void settle(item)
    }

    async function settle(item: FleetHistoryItem) {
      const outcome = await getConversationOutcome(item.conversationId, controller.signal).catch(() => null)
      if (disposed) return
      const state = outcome?.state === 'done' || outcome?.state === 'error' || outcome?.state === 'cancelled'
        ? outcome.state
        : null
      if (state === null) {
        onSettledRef.current?.(item)
        return
      }
      const nextHistory = withFleetOutcome(historyRef.current, item.id, state, outcome?.error ?? null)
      historyRef.current = nextHistory
      setHistory(nextHistory)
      persistFleetHistory(nextHistory)
      onSettledRef.current?.(nextHistory.find((entry) => entry.id === item.id) ?? item)
    }

    function connect() {
      let current: WebSocket
      try {
        current = new WebSocket(webSocketUrl('/ws?channel=fleet'))
      } catch (error) {
        setConnected(false)
        failedAttempts += 1
        retryTimer = setTimeout(connect, reconnectDelayMs(failedAttempts))
        console.error('Connexion Fleet refusée', error)
        return
      }
      socket = current
      current.addEventListener('open', () => {
        if (disposed || socket !== current) return
        failedAttempts = 0
        setConnected(true)
      })
      current.addEventListener('message', (message) => {
        if (disposed || socket !== current) return
        try {
          const payload: unknown = JSON.parse(String(message.data))
          const snapshot = parseFleetSnapshot(payload)
          if (snapshot === null) {
            console.error('Snapshot Fleet invalide')
            return
          }
          applySnapshot(snapshot)
        } catch (error) {
          console.error('Snapshot Fleet illisible', error)
        }
      })
      const retry = () => {
        if (disposed || socket !== current) return
        socket = null
        current.close()
        setConnected(false)
        failedAttempts += 1
        retryTimer = setTimeout(connect, reconnectDelayMs(failedAttempts))
      }
      current.addEventListener('close', retry)
      current.addEventListener('error', retry)
    }

    void getFleet(controller.signal)
      .then((snapshot) => {
        if (disposed) return
        const parsed = parseFleetSnapshot(snapshot)
        if (parsed === null) {
          console.error('Snapshot Fleet invalide')
          return
        }
        applySnapshot(parsed)
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) console.error('Fleet indisponible', error)
      })
    connect()
    return () => {
      disposed = true
      controller.abort()
      clearTimeout(retryTimer)
      socket?.close()
      publishLiveFleet([])
    }
  }, [])

  return { items, history, connected }
}
