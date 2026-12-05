import { createContext, memo, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { getDiscussionDocument } from './api'
import { copyText } from './clipboard'
import { contextEstimate, contextSaturationPercent, formatContextWindow } from './contextEstimate'
import { Icon } from './Icon'
import type { AppEvent, Conversation } from './types'

/**
 * Emplacement du bandeau de contexte en haut de la carte du composer. Hors
 * composer (valeur `undefined`), le bandeau se rend à côté de la jauge ; `null`
 * signifie que le composer n'a pas encore monté son emplacement.
 */
export const ComposerBandSlot = createContext<HTMLElement | null | undefined>(undefined)

function warningStorageKey(conversationId: string): string {
  return `pupitre:context-warning-dismissed:${conversationId}`
}

function readWarningDismissed(conversationId: string): boolean {
  try { return localStorage.getItem(warningStorageKey(conversationId)) === '1' } catch { return false }
}

function formatUsedTokens(tokens: number): string {
  return tokens >= 1_000 ? `${Math.round(tokens / 1_000)} k` : String(tokens)
}

function pieStyle(percent: number): CSSProperties {
  return { '--pct': `${percent}%` } as CSSProperties
}

// memo + useMemo : l'estimation parcourt tous les événements du fil, elle ne
// doit tourner qu'à leur changement, pas à chaque re-render du parent.
export const ContextGauge = memo(function ContextGauge({
  conversation,
  events,
  onContinueElsewhere,
}: {
  conversation: Conversation
  events: AppEvent[]
  onContinueElsewhere: () => void
}) {
  const estimate = useMemo(
    () => contextEstimate(events, conversation.provider, conversation.model),
    [events, conversation.provider, conversation.model],
  )
  const bandSlot = useContext(ComposerBandSlot)
  const [copied, setCopied] = useState(false)
  const [copying, setCopying] = useState(false)
  const [copyError, setCopyError] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const chipRef = useRef<HTMLButtonElement>(null)
  const [warning, setWarning] = useState(() => ({
    conversationId: conversation.id,
    dismissed: readWarningDismissed(conversation.id),
  }))
  if (warning.conversationId !== conversation.id) {
    setWarning({ conversationId: conversation.id, dismissed: readWarningDismissed(conversation.id) })
  }
  const formattedWindow = formatContextWindow(estimate.windowTokens)
  const percent = Math.max(0, Math.min(100, estimate.percent))
  const threshold = contextSaturationPercent(conversation.provider)
  const near = estimate.nearSaturation
  const showWarning = near && !warning.dismissed
  const advice = `Au-delà de ${threshold} %, un fil neuf répond mieux.`

  useEffect(() => {
    if (!menuOpen) return
    function closeOutside(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setMenuOpen(false)
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setMenuOpen(false)
      chipRef.current?.focus()
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [menuOpen])

  function dismissWarning() {
    try { localStorage.setItem(warningStorageKey(conversation.id), '1') } catch { /* stockage indisponible */ }
    setWarning({ conversationId: conversation.id, dismissed: true })
  }

  function continueFromWarning() {
    dismissWarning()
    onContinueElsewhere()
  }

  function continueFromMenu() {
    setMenuOpen(false)
    onContinueElsewhere()
  }

  async function copyDiscussion() {
    if (copying) return
    setCopying(true)
    setCopyError(null)
    try {
      await copyText((await getDiscussionDocument(conversation.id)).contentMd)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1_500)
    } catch (error: unknown) {
      setCopyError(error instanceof Error ? error.message : 'Copie impossible.')
    } finally {
      setCopying(false)
    }
  }

  const copyLabel = copied ? 'Discussion copiée' : copying ? 'Copie…' : 'Copier la discussion'

  const band: ReactNode = showWarning ? (
    <div className="context-band" role="status">
      <span className="context-band-ring" style={pieStyle(percent)} aria-hidden="true">
        <span>{estimate.percent}</span>
      </span>
      <p>
        <strong>Contexte à {estimate.percent} %</strong>
        {advice}
      </p>
      <span className="context-band-actions">
        <button type="button" className="context-band-action" onClick={() => void copyDiscussion()} disabled={copying} title="Tout le fil en Markdown">
          <Icon name="copy" size={15} />
          {copyLabel}
        </button>
        <button type="button" className="context-band-action is-primary" onClick={continueFromWarning} title="Id et consigne dans une nouvelle conversation">
          <Icon name="handoff" size={15} />
          Continuer ailleurs
        </button>
      </span>
      <button type="button" className="context-band-close" onClick={dismissWarning} aria-label="Masquer l’alerte de contexte" title="Masquer l’alerte de contexte">
        <Icon name="close" size={14} />
      </button>
      {copyError !== null ? <p className="context-band-error" role="alert">{copyError}</p> : null}
    </div>
  ) : null

  return (
    <div ref={rootRef} className={`context-gauge${near ? ' is-near-limit' : ''}${showWarning ? ' has-warning' : ''}`}>
      {bandSlot === undefined ? band : bandSlot !== null && band !== null ? createPortal(band, bandSlot) : null}
      <button
        ref={chipRef}
        type="button"
        className="context-gauge-chip"
        aria-label={`Contexte ${estimate.percent} %, fenêtre ${formattedWindow} : options`}
        aria-haspopup="dialog"
        aria-expanded={menuOpen}
        title={`Contexte ${estimate.percent} % · fenêtre ${formattedWindow}`}
        onClick={() => setMenuOpen((open) => !open)}
      >
        <span className="context-gauge-pie" style={pieStyle(percent)} aria-hidden="true" />
        {estimate.percent} %<span className="context-gauge-capacity"> · {formattedWindow}</span>
      </button>
      {menuOpen ? (
        <div className="context-gauge-menu" role="dialog" aria-label="Contexte de la conversation">
          <div className="context-gauge-menu-card">
            <div className="context-gauge-menu-head">
              <div className="context-gauge-menu-title">
                <strong>Contexte à {estimate.percent} %</strong>
                <span>{formatUsedTokens(estimate.usedTokens)} / {formattedWindow}</span>
              </div>
              <div
                className="context-gauge-menu-bar"
                role="progressbar"
                aria-label={`Contexte ${estimate.percent} %, fenêtre ${formattedWindow}`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={estimate.percent}
              >
                <span className="context-gauge-menu-fill" style={{ width: `${percent}%` }} />
                <span className="context-gauge-menu-mark" style={{ left: `${threshold}%` }} />
              </div>
              <div className="context-gauge-menu-scale" aria-hidden="true">
                <span>0</span>
                <span style={{ left: `${threshold}%` }}>seuil {threshold} %</span>
                <span>{formattedWindow}</span>
              </div>
              <p>{advice}</p>
            </div>
            <button type="button" className="context-gauge-menu-option" onClick={() => void copyDiscussion()} disabled={copying}>
              <span className="context-gauge-menu-icon" aria-hidden="true">
                <Icon name="copy" size={17} />
              </span>
              <span className="context-gauge-menu-label">{copyLabel}</span>
              <span className="context-gauge-menu-detail">Tout le fil en Markdown</span>
            </button>
            <button type="button" className="context-gauge-menu-option is-continue" onClick={continueFromMenu}>
              <span className="context-gauge-menu-icon" aria-hidden="true">
                <Icon name="handoff" size={17} />
              </span>
              <span className="context-gauge-menu-label">Continuer ailleurs</span>
              <span className="context-gauge-menu-detail">Id et consigne dans une nouvelle conversation</span>
            </button>
            {copyError !== null ? <p className="context-gauge-menu-error" role="alert">{copyError}</p> : null}
          </div>
        </div>
      ) : null}
    </div>
  )
})
