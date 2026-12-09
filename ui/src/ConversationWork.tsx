import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  acknowledgeConversationPush,
  getCodeConversationCommits,
  getProjectGitDiff,
  listConversationPushes,
  openConversationChangesInEditor,
} from './api'
import { pushToast } from './toasts'
import { ConversationChangesView, DiffFileList } from './ConversationChangesView'
import { relativeCodeDate } from './codeFormat'
import { splitUnifiedDiff } from './unifiedDiff'
import { ExternalLink } from './externalLink'
import { VscodeGlyph } from './Icon'
import type { CodeConversationCommits, GitPushCommit } from './types'

const PUSHES_REFRESH_MS = 5_000
const COMMITS_REFRESH_MS = 30_000
const REVEAL_IN = { duration: 420, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
const REVEAL_OUT = { duration: 200, easing: 'cubic-bezier(0.4, 0, 1, 1)' }

interface ConversationWorkProps {
  projectId: string
  conversationId: string
  onSendReview?: (message: string) => void
  turnRunning?: boolean
}

interface WorkEntry {
  sha: string
  subject: string
  authoredAt: string
  repository: string
  push: GitPushCommit | null
}

type RevealState = 'closed' | 'open' | 'closing'

function repositoryName(label: string): string {
  return label.split('/').pop() || label
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count > 1 ? 's' : ''}`
}

function ticketTitle(key: string, commits: number, linked: number): string {
  const detail = linked === 0
    ? 'aucun relié à une conversation'
    : `dont ${linked} relié${linked > 1 ? 's' : ''} à ${linked > 1 ? 'des conversations' : 'une conversation'}`
  return `${key} : ${plural(commits, 'commit')}, ${detail}`
}

function authorsLabel(titles: string[]): string {
  if (titles.length === 0) return 'Travail du ticket'
  const [first, ...others] = titles
  if (others.length === 0) return `Commité par ${first}`
  const s = others.length > 1 ? 's' : ''
  return `Commité par ${first} et ${others.length} autre${s} conversation${s}`
}

function sameCommit(left: string, right: string): boolean {
  return left === right || (Math.min(left.length, right.length) >= 7 && (left.startsWith(right) || right.startsWith(left)))
}

function timeOf(iso: string): number {
  const time = Date.parse(iso)
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time
}

function mergeWork(repositories: CodeConversationCommits['repositories'], pushes: GitPushCommit[]): WorkEntry[] {
  const entries: WorkEntry[] = repositories.flatMap((repository) => repository.commits.map((commit) => ({
    sha: commit.sha,
    subject: commit.subject,
    authoredAt: commit.authoredAt,
    repository: repositoryName(repository.repositoryLabel),
    push: null,
  })))
  for (const push of pushes) {
    const known = entries.find((entry) => sameCommit(entry.sha, push.sha))
    if (known) known.push = push
    else entries.push({ sha: push.sha, subject: push.subject, authoredAt: push.authoredAt, repository: repositoryName(push.repositoryPath), push })
  }
  return entries.sort((left, right) => timeOf(right.authoredAt) - timeOf(left.authoredAt))
}

async function openChangesInEditor(conversationId: string) {
  try {
    const { changed, openedFiles } = await openConversationChangesInEditor(conversationId)
    pushToast({
      tone: 'ok',
      title: 'VS Code ouvert sur le worktree',
      detail: openedFiles > 0
        ? `${plural(openedFiles, 'fichier modifié')} ouvert${openedFiles > 1 ? 's' : ''}`
        : changed > 0
          ? `${plural(changed, 'fichier modifié')} : trop pour les ouvrir tous`
          : 'Aucun fichier modifié à ouvrir',
    })
  } catch (error) {
    pushToast({ tone: 'danger', title: 'Ouverture de VS Code impossible', detail: error instanceof Error ? error.message : String(error) })
  }
}

function reveal(element: HTMLElement, direction: 'in' | 'out'): Animation | null {
  if (typeof element.animate !== 'function' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return null
  const folded = { clipPath: 'inset(0px 0px 100% 0px)', opacity: 0.4 }
  const unfolded = { clipPath: 'inset(0px 0px 0% 0px)', opacity: 1 }
  const content = [...element.children].map((child) => child.animate(
    direction === 'in' ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }],
    direction === 'in' ? { duration: 220, delay: 120, fill: 'backwards' } : { duration: 120, fill: 'forwards' },
  ))
  const frame = direction === 'in'
    ? element.animate([folded, unfolded], REVEAL_IN)
    : element.animate([unfolded, folded], { ...REVEAL_OUT, fill: 'forwards' })
  frame.addEventListener('cancel', () => content.forEach((animation) => animation.cancel()))
  return frame
}

function useReveal() {
  const [state, setState] = useState<RevealState>('closed')
  const element = useRef<HTMLDivElement | null>(null)
  const animation = useRef<Animation | null>(null)
  const ref = useCallback((node: HTMLDivElement | null) => {
    element.current = node
    animation.current?.cancel()
    animation.current = node ? reveal(node, 'in') : null
  }, [])

  const toggle = useCallback(() => {
    animation.current?.cancel()
    animation.current = null
    if (state === 'closed') {
      setState('open')
      return
    }
    if (state === 'closing') {
      setState('open')
      if (element.current) animation.current = reveal(element.current, 'in')
      return
    }
    const out = element.current ? reveal(element.current, 'out') : null
    if (!out) {
      setState('closed')
      return
    }
    animation.current = out
    setState('closing')
    out.finished.then(() => setState((current) => current === 'closing' ? 'closed' : current), () => {})
  }, [state])

  return { state, open: state === 'open', shown: state !== 'closed', ref, toggle }
}

export function ConversationWork({ projectId, conversationId, onSendReview, turnRunning = false }: ConversationWorkProps) {
  const [commits, setCommits] = useState<CodeConversationCommits | null>(null)
  const [pushes, setPushes] = useState<GitPushCommit[]>([])
  const [opened, setOpened] = useState<{ sha: string, repositoryPath: string, diff: string } | null>(null)
  const [loadingSha, setLoadingSha] = useState<string | null>(null)
  const [acknowledging, setAcknowledging] = useState<Set<string>>(() => new Set())
  const list = useReveal()
  const changes = useReveal()

  useEffect(() => {
    const controller = new AbortController()
    const load = () => {
      getCodeConversationCommits(projectId, conversationId, controller.signal).then(setCommits).catch(() => {})
    }
    load()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') load()
    }, COMMITS_REFRESH_MS)
    return () => {
      controller.abort()
      window.clearInterval(timer)
    }
  }, [projectId, conversationId, turnRunning])

  useEffect(() => {
    const controller = new AbortController()
    const load = () => {
      listConversationPushes(conversationId, controller.signal)
        .then((items) => setPushes(Array.isArray(items) ? items : []))
        .catch(() => {})
    }
    load()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') load()
    }, PUSHES_REFRESH_MS)
    return () => {
      controller.abort()
      window.clearInterval(timer)
    }
  }, [conversationId])

  const own = commits !== null && commits.total > 0
  const ticket = !own && commits?.ticket && (commits.ticket.total > 0 || commits.ticket.branchCommits > 0) ? commits.ticket : null
  const repositories = useMemo(
    () => (own ? commits!.repositories : ticket?.repositories ?? []).filter((repository) => repository.commits.length > 0),
    [commits, own, ticket],
  )
  const entries = useMemo(() => mergeWork(repositories, pushes), [repositories, pushes])
  const openedFiles = useMemo(() => (opened ? splitUnifiedDiff(opened.diff, opened.repositoryPath) : []), [opened])

  async function toggleDiff(push: GitPushCommit) {
    if (!push.parent) return
    if (opened?.sha === push.sha) {
      setOpened(null)
      return
    }
    setLoadingSha(push.sha)
    try {
      const result = await getProjectGitDiff(projectId, push.parent, push.sha, conversationId)
      setOpened({ sha: push.sha, repositoryPath: push.repositoryPath, diff: result.diff })
    } catch {
      pushToast({ tone: 'danger', title: 'Diff indisponible', detail: push.subject })
    } finally {
      setLoadingSha(null)
    }
  }

  async function acknowledge(items: GitPushCommit[]) {
    const shas = items.map((item) => item.sha)
    setAcknowledging((current) => new Set([...current, ...shas]))
    try {
      const results = await Promise.allSettled(shas.map((sha) => acknowledgeConversationPush(conversationId, sha)))
      const done = new Set(shas.filter((_, index) => results[index]!.status === 'fulfilled'))
      setPushes((current) => current.filter((item) => !done.has(item.sha)))
      if (opened && done.has(opened.sha)) setOpened(null)
    } finally {
      setAcknowledging((current) => new Set([...current].filter((sha) => !shas.includes(sha))))
    }
  }

  if (!own && !ticket && pushes.length === 0) return null

  const title = own
    ? plural(commits!.total, 'commit')
    : ticket
      ? ticketTitle(ticket.key, Math.max(ticket.branchCommits, ticket.total), ticket.total)
      : null
  const scope = own
    ? ` sur ${repositories.length === 1 ? repositoryName(repositories[0]!.repositoryLabel) : plural(repositories.length, 'dépôt')}`
    : null
  const detail = ticket ? authorsLabel(ticket.conversations.map((item) => item.title)) : null
  const pending = pushes.length
  const multiRepository = new Set(entries.map((entry) => entry.repository)).size > 1

  return (
    <section
      className={`conversation-work${list.shown ? ' is-open' : ''}`}
      aria-label={own || !ticket ? 'Travail de la conversation' : 'Travail du ticket'}
    >
      <div className="conversation-work-bar">
        <button type="button" className="conversation-work-toggle" aria-expanded={list.open} onClick={list.toggle}>
          <span className={`conversation-work-glyph${ticket ? ' is-ticket' : ''}`} aria-hidden="true">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none"><g stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"><circle cx="4.5" cy="3.5" r="1.5" /><circle cx="4.5" cy="12.5" r="1.5" /><circle cx="11.5" cy="5.5" r="1.5" /><path d="M4.5 5v6M11.5 7c0 3-7 2-7 4" /></g></svg>
          </span>
          {title ? <strong>{title}{scope ? <span className="conversation-work-scope">{scope}</span> : null}</strong> : null}
          {pending > 0 ? (
            <span className="conversation-work-pending">
              {title ? '· ' : ''}{pending} <span className="conversation-work-pending-noun">{pending > 1 ? 'pushes' : 'push'} </span>à relire
            </span>
          ) : null}
          {detail ? <span className="conversation-work-detail">{detail}</span> : null}
          <span className="conversation-work-chevron" aria-hidden="true" />
        </button>
        {list.open && pending > 1 ? (
          <button type="button" className="conversation-work-action" disabled={acknowledging.size > 0} onClick={() => void acknowledge(pushes)}>
            Tout acquitter
          </button>
        ) : null}
        <button
          type="button"
          className="conversation-work-action is-editor"
          onClick={() => void openChangesInEditor(conversationId)}
          title="Ouvrir le worktree dans VS Code, avec les fichiers modifiés s'ils sont 10 ou moins"
          aria-label="Ouvrir dans VS Code"
        >
          <VscodeGlyph />
          VS Code
        </button>
        {own || ticket ? (
          <button type="button" className="conversation-work-action" aria-expanded={changes.open} onClick={changes.toggle}>
            Changements
          </button>
        ) : null}
      </div>
      {list.shown ? (
        <div ref={list.ref} className="conversation-work-body" inert={!list.open}>
          <ul className={`conversation-work-commits${opened ? ' has-diff' : ''}`}>
            {entries.map((entry) => {
              const push = entry.push
              const isOpened = push !== null && opened?.sha === push.sha
              const content = (
                <>
                  <span className="conversation-work-mark" aria-hidden="true" />
                  {multiRepository ? <span className="conversation-work-repo">{entry.repository}</span> : null}
                  <span className="conversation-work-subject">{entry.subject}</span>
                  <code>{entry.sha.slice(0, 8)}</code>
                  {entry.authoredAt ? <time dateTime={entry.authoredAt}>{relativeCodeDate(entry.authoredAt)}</time> : null}
                </>
              )
              return (
                <Fragment key={entry.sha}>
                  <li className={`conversation-work-row${push ? ' is-pending' : ''}`}>
                    {push ? (
                      <button
                        type="button"
                        className="conversation-work-row-main"
                        onClick={() => void toggleDiff(push)}
                        disabled={!push.parent || loadingSha === push.sha}
                        aria-expanded={isOpened}
                        title={entry.subject}
                      >
                        {content}
                        <span className="conversation-work-diff">{loadingSha === push.sha ? 'Chargement…' : isOpened ? 'Masquer le diff' : 'Diff'}</span>
                      </button>
                    ) : (
                      <span className="conversation-work-row-main" title={entry.subject}>{content}</span>
                    )}
                    {push?.remoteUrl ? <ExternalLink href={push.remoteUrl} className="conversation-work-link">Remote</ExternalLink> : null}
                    {push ? (
                      <button
                        type="button"
                        className="conversation-work-ack"
                        aria-label={`Acquitter le push ${entry.subject}`}
                        title="Marquer ce push comme relu"
                        disabled={acknowledging.has(push.sha)}
                        onClick={() => void acknowledge([push])}
                      >✓</button>
                    ) : null}
                  </li>
                  {isOpened ? (
                    <li className="conversation-work-diff-files">
                      <DiffFileList
                        files={openedFiles}
                        group={{ repositoryLabel: entry.repository, worktreePath: push.repositoryPath }}
                        idPrefix={`push-${push.sha}`}
                      />
                    </li>
                  ) : null}
                </Fragment>
              )
            })}
          </ul>
        </div>
      ) : null}
      {changes.shown ? (
        <div ref={changes.ref} className="conversation-work-changes" inert={!changes.open}>
          <ConversationChangesView conversationId={conversationId} onSendReview={onSendReview} />
        </div>
      ) : null}
    </section>
  )
}
