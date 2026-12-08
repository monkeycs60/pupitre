import { useEffect, useRef, useState } from 'react'
import { getProjectDashboard } from './api'
import { reconnectDelayMs } from './backoff'
import { webSocketUrl } from './transport'
import type { DashboardPayload, TicketRow } from './types'

/**
 * Liens externes d'un ticket : la fiche ClickUp et les MR GitLab quand le
 * tableau de bord les connaît. Indexés par clé ET par id de ticket, les
 * conversations portant tantôt l'un, tantôt l'autre.
 */
export interface TicketLinks {
  ticketKey: string
  title: string | null
  externalUrl: string | null
  mergeRequestUrl: string | null
  branch: string | null
  /** Statut ClickUp tel qu'écrit par ClickUp (« code review », « in progress »…). */
  status?: string | null
  mergeRequestOpen?: boolean
}

/** Ce qu'il faut du tableau de bord pour viser le tableau GitLab plutôt qu'un
 *  dépôt : l'hôte vient de la configuration, le pseudo de la relève. */
export interface GitLabContext {
  host: string | null
  username: string | null
}

function textValue(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

export function gitlabContextOf(
  payload: Pick<DashboardPayload, 'integrations' | 'gitlabUsername'>,
): GitLabContext {
  const config = payload.integrations.find((integration) => integration.type === 'gitlab')?.config
  const host = textValue(config?.host)
  return {
    host: host === null ? null : host.replace(/\/+$/, ''),
    username: textValue(payload.gitlabUsername),
  }
}

/**
 * Le travail d'un ticket se répartit entre plusieurs dépôts : la MR relevée
 * par le tableau de bord n'en est qu'une. La recherche du tableau GitLab les
 * rassemble toutes, d'où le lien vers `dashboard/merge_requests` plutôt que
 * vers une MR précise. Sans hôte connu, la MR relevée reste la destination.
 */
export function mergeRequestSearchUrl(ticketKey: string, gitlab: GitLabContext): string | null {
  if (gitlab.host === null) return null
  const query = new URLSearchParams({ scope: 'all', state: 'opened' })
  if (gitlab.username !== null) query.set('assignee_username', gitlab.username)
  query.set('search', /\d+$/.exec(ticketKey)?.[0] ?? ticketKey)
  return `${gitlab.host}/dashboard/merge_requests/search?${query.toString()}`
}

export function ticketLinksOf(ticket: TicketRow, gitlab?: GitLabContext): TicketLinks {
  const mergeRequest = ticket.refs.find((ref) => ref.kind === 'mr')
  const branch = ticket.refs.find((ref) => ref.kind === 'branch')
  const mergeRequestUrl = mergeRequest ? textValue(mergeRequest.payload.url) : null
  return {
    ticketKey: ticket.key,
    title: ticket.source === 'clickup' ? ticket.title : null,
    externalUrl: ticket.external_url,
    mergeRequestUrl: mergeRequestUrl === null || gitlab === undefined
      ? mergeRequestUrl
      : mergeRequestSearchUrl(ticket.key, gitlab) ?? mergeRequestUrl,
    branch: branch?.ref ?? null,
    status: textValue(ticket.status),
    mergeRequestOpen: ticket.refs.some((ref) => ref.kind === 'mr' && ref.payload.state === 'opened'),
  }
}

export function ticketLinksIndex(
  payload: Pick<DashboardPayload, 'tickets' | 'integrations' | 'gitlabUsername'>,
): Map<string, TicketLinks> {
  const index = new Map<string, TicketLinks>()
  const gitlab = gitlabContextOf(payload)
  for (const ticket of payload.tickets) {
    const links = ticketLinksOf(ticket, gitlab)
    if (links.externalUrl === null && links.mergeRequestUrl === null && links.branch === null) continue
    index.set(ticket.key, links)
    index.set(ticket.id, links)
  }
  return index
}

const EMPTY_INDEX = new Map<string, TicketLinks>()

export function sameTicketLinks(left: Map<string, TicketLinks>, right: Map<string, TicketLinks>): boolean {
  if (left.size !== right.size) return false
  for (const [key, links] of right) {
    const other = left.get(key)
    if (other === undefined || JSON.stringify(other) !== JSON.stringify(links)) return false
  }
  return true
}

/** Le tableau de bord se lit en base côté sidecar : l'appel est bon marché,
 *  un chargement par projet suffit. `onChange` ne part que pour un changement
 *  survenu après le premier chargement du projet. */
export function useTicketLinks(projectId: string | undefined, onChange?: () => void): Map<string, TicketLinks> {
  const [index, setIndex] = useState<Map<string, TicketLinks>>(EMPTY_INDEX)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  useEffect(() => {
    setIndex(EMPTY_INDEX)
    if (projectId === undefined) return
    let ignore = false
    let socket: WebSocket | null = null
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    let failedAttempts = 0
    let applied: Map<string, TicketLinks> | null = null
    const controller = new AbortController()
    const apply = (payload: DashboardPayload) => {
      if (ignore) return
      const next = ticketLinksIndex(payload)
      const changed = applied !== null && !sameTicketLinks(applied, next)
      applied = next
      setIndex((current) => (sameTicketLinks(current, next) ? current : next))
      if (changed) onChangeRef.current?.()
    }
    const connect = () => {
      if (ignore) return
      let current: WebSocket
      try {
        current = new WebSocket(
          webSocketUrl(`/ws?channel=tickets&project=${encodeURIComponent(projectId)}`),
        )
      } catch {
        retryTimer = setTimeout(connect, reconnectDelayMs(++failedAttempts))
        return
      }
      socket = current
      current.addEventListener('open', () => { failedAttempts = 0 })
      current.addEventListener('message', (message) => {
        if (ignore || socket !== current) return
        try { apply(JSON.parse(String(message.data)) as DashboardPayload) } catch {}
      })
      const retry = () => {
        if (ignore || socket !== current) return
        socket = null
        current.close()
        retryTimer = setTimeout(connect, reconnectDelayMs(++failedAttempts))
      }
      current.addEventListener('close', retry)
      current.addEventListener('error', retry)
    }
    void getProjectDashboard(projectId, controller.signal)
      .then(apply)
      .catch(() => {
        // Sans tableau de bord (intégrations non configurées), pas de liens.
      })
    connect()
    return () => {
      ignore = true
      controller.abort()
      if (retryTimer !== undefined) clearTimeout(retryTimer)
      socket?.close()
    }
  }, [projectId])

  return index
}
