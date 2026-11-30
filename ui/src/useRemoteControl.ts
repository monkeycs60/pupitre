import { useEffect, useState } from 'react'
import { track } from './analytics'
import { getConversationRemoteControl, setConversationRemoteControl, type RemoteControlStatus } from './api'
import { pushToast } from './toasts'
import type { Conversation } from './types'

const REFRESH_MS = 60_000

export interface RemoteControl {
  status: RemoteControlStatus
  pending: boolean
  toggle: () => void
}

/** `refreshKey` change à chaque fin de tour : la session a pu s'inscrire ou tomber. */
export function useRemoteControl(conversation: Conversation | null, refreshKey: number): RemoteControl | null {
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

  useEffect(() => {
    if (conversationId === null) return
    let ignore = false
    const load = () => {
      void getConversationRemoteControl(conversationId)
        .then((next) => { if (!ignore) setLoaded({ id: conversationId, status: next }) })
        .catch(() => {})
    }
    load()
    const timer = enabled ? window.setInterval(load, REFRESH_MS) : undefined
    return () => {
      ignore = true
      window.clearInterval(timer)
    }
  }, [conversationId, refreshKey, enabled])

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
