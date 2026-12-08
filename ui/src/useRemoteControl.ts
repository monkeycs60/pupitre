import { useEffect, useState } from 'react'
import { track } from './analytics'
import { getConversationRemoteControl, setConversationRemoteControl, type RemoteControlStatus } from './api'
import { pushToast } from './toasts'
import { useLiveTurnCount } from './useConversationEvents'
import type { Conversation } from './types'

const REFRESH_MS = 60_000

export interface RemoteControl {
  status: RemoteControlStatus
  pending: boolean
  toggle: () => void
}

/** Relu à chaque tour terminé en direct : la session a pu s'inscrire ou tomber. */
export function useRemoteControl(conversation: Conversation | null): RemoteControl | null {
  const conversationId = conversation?.provider === 'claude' ? conversation.id : null
  const fallback: RemoteControlStatus = {
    enabled: conversation?.remote_control ?? false,
    url: conversation?.remote_control_url ?? null,
    live: false,
  }
  const [loaded, setLoaded] = useState<{ id: string; status: RemoteControlStatus } | null>(null)
  const [pending, setPending] = useState(false)
  const status = loaded !== null && loaded.id === conversationId ? loaded.status : fallback
  const enabled = status.enabled
  const liveTurns = useLiveTurnCount(conversationId)
  const [polls, setPolls] = useState(0)

  useEffect(() => {
    if (conversationId === null) return
    let ignore = false
    void getConversationRemoteControl(conversationId)
      .then((next) => { if (!ignore) setLoaded({ id: conversationId, status: next }) })
      .catch(() => {})
    return () => { ignore = true }
  }, [conversationId, liveTurns, polls])

  useEffect(() => {
    if (conversationId === null || !enabled) return
    const timer = window.setInterval(() => setPolls((count) => count + 1), REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [conversationId, enabled])

  if (conversationId === null) return null

  function toggle() {
    if (conversationId === null || pending) return
    const next = !status.enabled
    track('header.remote-control', { enabled: next })
    setPending(true)
    setConversationRemoteControl(conversationId, next)
      .then((updated) => {
        setLoaded({ id: conversationId, status: updated })
        if (updated.error) {
          pushToast({ tone: 'danger', title: 'Inscription sur claude.ai impossible', detail: updated.error })
        }
      })
      .catch((error: unknown) => {
        pushToast({
          tone: 'danger',
          title: next ? 'Suivi sur le téléphone impossible' : 'Arrêt du suivi impossible',
          detail: error instanceof Error ? error.message : String(error),
        })
      })
      .finally(() => setPending(false))
  }

  return { status, pending, toggle }
}
