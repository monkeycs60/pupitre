import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { track } from './analytics'
import { applyConversationTriage, getConversationTriage, restoreTriagedConversations } from './api'
import { Icon } from './Icon'
import { pushToast } from './toasts'
import type { TriageArchived, TriageProposal, TriageState } from './types'

const RUNNING_POLL_MS = 10_000

export function ConversationTriageBar({ projectId, version, onChanged }: {
  projectId: string
  version: number
  onChanged: () => void
}) {
  const [state, setState] = useState<TriageState | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [dialog, setDialog] = useState<'review' | 'archived' | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let ignore = false
    getConversationTriage()
      .then((next) => { if (!ignore) setState(next) })
      .catch(() => {})
    return () => { ignore = true }
  }, [projectId, version, refresh])

  useEffect(() => {
    if (!state?.running) return
    const timer = setTimeout(() => setRefresh((value) => value + 1), RUNNING_POLL_MS)
    return () => clearTimeout(timer)
  }, [state])

  const archivedHere = useMemo(
    () => state?.archived.filter((item) => item.projectId === projectId) ?? [],
    [state, projectId],
  )

  if (state === null) return null

  function changed() {
    setRefresh((value) => value + 1)
    onChanged()
  }

  async function restore(items: TriageArchived[]) {
    if (items.length === 0) return
    track('triage.restore', { count: items.length }, projectId)
    setBusy(true)
    try {
      await restoreTriagedConversations(items.map((item) => item.conversationId))
      changed()
    } finally {
      setBusy(false)
    }
  }

  async function apply(archive: string[], keep: string[]) {
    track('triage.apply', { archived: archive.length, kept: keep.length }, projectId)
    setBusy(true)
    try {
      const result = await applyConversationTriage(archive, keep)
      setDialog(null)
      changed()
      pushToast({
        tone: 'ok',
        title: `${result.archived} conversation${result.archived > 1 ? 's' : ''} rangée${result.archived > 1 ? 's' : ''}`,
        detail: 'Le tri range désormais seul chaque matin. Elles restent dans Archives.',
        durationMs: 10_000,
        action: {
          label: 'Annuler',
          run: () => {
            void restoreTriagedConversations(archive).then(changed).catch(() => {})
          },
        },
      })
    } finally {
      setBusy(false)
    }
  }

  let bar = null
  if (state.mode === 'preview' && state.proposals.length > 0) {
    const count = state.proposals.length
    bar = (
      <div className="conversation-tidy" data-flip-key="tidy">
        <Icon name="archive" size={14} />
        <span><strong>{count}</strong> conversation{count > 1 ? 's' : ''} à ranger selon le tri</span>
        <button type="button" onClick={() => { track('triage.review', { count }, projectId); setDialog('review') }}>Relire</button>
      </div>
    )
  } else if (state.mode === 'preview' && state.running) {
    bar = (
      <div className="conversation-tidy" data-flip-key="tidy">
        <Icon name="archive" size={14} />
        <span>Le tri relit les conversations…</span>
      </div>
    )
  } else if (archivedHere.length > 0) {
    const count = archivedHere.length
    bar = (
      <div className="conversation-tidy" data-flip-key="tidy">
        <Icon name="archive" size={14} />
        <span><strong>{count}</strong> rangée{count > 1 ? 's' : ''} par le tri</span>
        <button type="button" onClick={() => setDialog('archived')}>Voir</button>
        <button type="button" disabled={busy} onClick={() => void restore(archivedHere)}>Tout remettre</button>
      </div>
    )
  }

  return (
    <>
      {bar}
      {dialog === 'review' ? createPortal(
        <TriageReviewDialog
          proposals={state.proposals}
          projectId={projectId}
          busy={busy}
          onClose={() => setDialog(null)}
          onApply={(archive, keep) => void apply(archive, keep)}
        />,
        document.body,
      ) : null}
      {dialog === 'archived' ? createPortal(
        <TriageArchivedDialog
          items={archivedHere}
          busy={busy}
          onClose={() => setDialog(null)}
          onRestore={(items) => void restore(items)}
        />,
        document.body,
      ) : null}
    </>
  )
}

function idleLabel(iso: string): string {
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000)
  if (days <= 1) return 'hier'
  if (days < 60) return `il y a ${days} j`
  return `il y a ${Math.round(days / 30)} mois`
}

function byProject<T extends { projectId: string; projectName: string }>(items: T[], firstProjectId: string) {
  const groups = new Map<string, { name: string; items: T[] }>()
  for (const item of items) {
    const group = groups.get(item.projectId) ?? { name: item.projectName, items: [] }
    group.items.push(item)
    groups.set(item.projectId, group)
  }
  return [...groups.entries()]
    .sort(([left], [right]) => Number(right === firstProjectId) - Number(left === firstProjectId))
    .map(([id, group]) => ({ id, ...group }))
}

function DialogFrame({ title, subtitle, busy, onClose, children, footer }: {
  title: string
  subtitle: string
  busy: boolean
  onClose: () => void
  children: ReactNode
  footer: ReactNode
}) {
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={() => { if (!busy) onClose() }}
      onKeyDown={(event) => { if (event.key === 'Escape' && !busy) onClose() }}
    >
      <section
        className="review-dialog triage-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="triage-dialog-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="modal-header">
          <div>
            <h2 id="triage-dialog-title">{title}</h2>
            <p>{subtitle}</p>
          </div>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Fermer" disabled={busy}>×</button>
        </header>
        <div className="triage-dialog-body">{children}</div>
        <footer className="triage-dialog-footer">{footer}</footer>
      </section>
    </div>
  )
}

export function TriageReviewDialog({ proposals, projectId, busy, onClose, onApply }: {
  proposals: TriageProposal[]
  projectId: string
  busy: boolean
  onClose: () => void
  onApply: (archive: string[], keep: string[]) => void
}) {
  const [kept, setKept] = useState<Set<string>>(new Set())
  const groups = useMemo(() => byProject(proposals, projectId), [proposals, projectId])
  const archiveCount = proposals.length - kept.size

  function toggle(ids: string[], keep: boolean) {
    setKept((current) => {
      const next = new Set(current)
      for (const id of ids) {
        if (keep) next.add(id)
        else next.delete(id)
      }
      return next
    })
  }

  function renderRow(item: TriageProposal) {
    return (
      <label key={item.conversationId} className="triage-row">
        <input
          type="checkbox"
          checked={!kept.has(item.conversationId)}
          onChange={(event) => toggle([item.conversationId], !event.target.checked)}
        />
        <span className="triage-row-text">
          <span className="triage-row-title">{item.title}</span>
          {item.verdict === 'done' ? <span className="triage-row-reason">{item.reason}</span> : null}
        </span>
        <span className="triage-row-age">{idleLabel(item.lastActivityAt)}</span>
      </label>
    )
  }

  return (
    <DialogFrame
      title="Relire le tri des conversations"
      subtitle="Cochée : rangée maintenant. Décochée : gardée jusqu’à sa prochaine activité. Ensuite, le tri range seul chaque matin."
      busy={busy}
      onClose={onClose}
      footer={<>
        <button type="button" className="secondary-button" onClick={onClose} disabled={busy}>Plus tard</button>
        <button
          type="button"
          className="primary-button"
          disabled={busy}
          onClick={() => onApply(
            proposals.filter((item) => !kept.has(item.conversationId)).map((item) => item.conversationId),
            [...kept],
          )}
        >
          {busy ? 'Rangement…' : `Ranger ${archiveCount} et activer le tri`}
        </button>
      </>}
    >
      {groups.map((group) => {
        const ids = group.items.map((item) => item.conversationId)
        const allKept = ids.every((id) => kept.has(id))
        const staleIds = group.items.filter((item) => item.verdict === 'stale').map((item) => item.conversationId)
        const allStaleKept = staleIds.every((id) => kept.has(id))
        return (
          <section key={group.id} className="triage-group">
            <label className="triage-group-header">
              <input type="checkbox" checked={!allKept} onChange={() => toggle(ids, !allKept)} />
              <strong>{group.name}</strong>
              <span>{ids.filter((id) => !kept.has(id)).length} / {ids.length}</span>
            </label>
            {group.items.filter((item) => item.verdict === 'done').map(renderRow)}
            {staleIds.length > 0 ? (
              <details className="triage-stale">
                <summary>
                  <input
                    type="checkbox"
                    aria-label={`Ranger les ${staleIds.length} conversations inactives de ${group.name}`}
                    checked={!allStaleKept}
                    onClick={(event) => event.stopPropagation()}
                    onChange={() => toggle(staleIds, !allStaleKept)}
                  />
                  <span>{staleIds.length} sans activité depuis 30 jours</span>
                </summary>
                {group.items.filter((item) => item.verdict === 'stale').map(renderRow)}
              </details>
            ) : null}
          </section>
        )
      })}
    </DialogFrame>
  )
}

function TriageArchivedDialog({ items, busy, onClose, onRestore }: {
  items: TriageArchived[]
  busy: boolean
  onClose: () => void
  onRestore: (items: TriageArchived[]) => void
}) {
  return (
    <DialogFrame
      title="Rangées par le tri"
      subtitle="Une conversation remise ne sera plus proposée avant sa prochaine activité."
      busy={busy}
      onClose={onClose}
      footer={<>
        <button type="button" className="secondary-button" onClick={onClose} disabled={busy}>Fermer</button>
        <button type="button" className="primary-button" disabled={busy || items.length === 0} onClick={() => onRestore(items)}>Tout remettre</button>
      </>}
    >
      <section className="triage-group">
        {items.map((item) => (
          <div key={item.conversationId} className="triage-row">
            <span className="triage-row-text">
              <span className="triage-row-title">{item.title}</span>
              <span className="triage-row-reason">{item.reason}</span>
            </span>
            <button type="button" className="secondary-button" disabled={busy} onClick={() => onRestore([item])}>Remettre</button>
          </div>
        ))}
      </section>
    </DialogFrame>
  )
}
