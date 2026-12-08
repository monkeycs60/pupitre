import { useSyncExternalStore } from 'react'
import { listVoiceAgents, type VoiceAgent } from './api'

const BUSY_MS = 2500
const QUIET_MS = 15_000
const NONE: VoiceAgent[] = []

export interface VoiceAgentFeed {
  subscribe: (listener: () => void) => () => void
  snapshot: () => VoiceAgent[]
}

export function createVoiceAgentFeed(
  callId: string,
  isCalling: () => boolean,
  load: (callId: string) => Promise<VoiceAgent[]> = listVoiceAgents,
): VoiceAgentFeed {
  let agents = NONE
  let timer: ReturnType<typeof setTimeout> | null = null
  let session = 0
  const listeners = new Set<() => void>()

  async function poll(mine: number) {
    const next = await load(callId).catch(() => agents)
    if (mine !== session) return
    if (JSON.stringify(next) !== JSON.stringify(agents)) {
      agents = next
      for (const listener of listeners) listener()
    }
    const busy = isCalling() || agents.some((agent) => agent.state === 'running')
    timer = setTimeout(() => void poll(mine), busy ? BUSY_MS : QUIET_MS)
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      if (listeners.size === 1) void poll(++session)
      return () => {
        listeners.delete(listener)
        if (listeners.size > 0) return
        session += 1
        if (timer !== null) clearTimeout(timer)
      }
    },
    snapshot: () => agents,
  }
}

export function useVoiceAgentFeed(feed: VoiceAgentFeed): VoiceAgent[] {
  return useSyncExternalStore(feed.subscribe, feed.snapshot)
}
