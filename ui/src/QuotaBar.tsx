import { useState, type CSSProperties } from 'react'
import { authenticateQuotaProvider, refreshQuotas } from './api'
import {
  describeWindow,
  formatCountdown,
  formatResetClock,
  msUntilReset,
  quotaFreshness,
  quotaStateFreshness,
  quotaStateSignals,
  quotaSummary,
  quotaWindowSignals,
  windowTitle,
} from './quotaSignals'
import type { Provider, QuotaSnapshot, QuotaState, QuotaWindow } from './types'
import { useNow } from './useNow'
import { HelpLink } from './HelpLink'
import { PROVIDER_LABELS, PROVIDER_SHORT_LABELS } from './modelOptions'
import { QUOTA_PROVIDERS } from './quotaProviders'

/**
 * Nom affiché du provider, pris à la source unique (`modelOptions`) : deux
 * tables finissaient par diverger. La ligne compacte ci-dessous, bornée à
 * 44 px pour ce nom, prend la variante courte.
 */
const PROVIDER_NAMES = PROVIDER_LABELS

/* Seuil réellement critique : la couleur d'alerte n'apparaît qu'à partir
   de 90 % d'usage, jamais avant. */
const CRITICAL_PERCENT = 90

function WindowGauge({ window, now }: { window: QuotaWindow; now: number }) {
  const remaining = msUntilReset(window, now)
  const countdown = remaining === null ? null : formatCountdown(remaining)
  const hasPercent = window.usedPercent !== null
  const isCritical = (window.usedPercent ?? 0) >= CRITICAL_PERCENT

  return (
    <div
      className={`quota-window${isCritical ? ' is-critical' : ''}`}
      title={describeWindow(window, now)}
    >
      <span className="quota-window-label">{windowTitle(window)}</span>
      {hasPercent ? (
        // Jauge remplie : codex publie un pourcentage d'usage.
        <span
          className="quota-gauge"
          role="meter"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(window.usedPercent ?? 0)}
          aria-label={`${windowTitle(window)} — ${Math.round(window.usedPercent ?? 0)}% utilisé`}
        >
          <span
            className="quota-gauge-fill"
            style={{ width: `${Math.min(100, Math.max(0, window.usedPercent ?? 0))}%` }}
          />
        </span>
      ) : null}
      <span className="quota-window-value">
        {hasPercent ? `${Math.round(window.usedPercent ?? 0)}%` : null}
        {hasPercent && countdown !== null ? ' · ' : null}
        {/* Claude ne publie pas d'usage : seul le reset est affichable.
            « imminent » se suffit à lui-même : « reset dans imminent » ne veut rien dire. */}
        {countdown !== null
          ? countdown === 'imminent' ? 'reset imminent' : `reset dans ${countdown}`
          : null}
        {!hasPercent && countdown === null ? 'inconnu' : null}
      </span>
    </div>
  )
}

function ProviderQuota({ provider, state, now }: {
  provider: Provider
  state: QuotaState | null
  now: number
}) {
  const summary = quotaSummary(provider, state, now)
  const hasWindows = state !== null && state.windows.length > 0

  return (
    <div className="quota-provider">
      <span className="quota-provider-name">
        {PROVIDER_NAMES[provider]}
        {/* Ce que le provider ne publie pas se dit, plutôt que de se deviner. */}
        {summary.note !== null ? (
          <span className="quota-caveat" title={summary.note} aria-label={summary.note}>
            ?
          </span>
        ) : null}
      </span>
      {hasWindows ? (
        state.windows.map((window) => (
          <WindowGauge key={window.label} window={window} now={now} />
        ))
      ) : (
        <span className="quota-unknown">{summary.headline}</span>
      )}
    </div>
  )
}

function QuotaTooltip({ provider, state, now, id, className = '' }: {
  provider: Provider
  state: QuotaState | null
  now: number
  id: string
  className?: string
}) {
  const summary = quotaSummary(provider, state, now)
  const stale = state !== null && quotaStateFreshness(state, now).stale
  const freshness = quotaStateFreshness(state, now)
  const signals = quotaStateSignals(provider, state, now)

  function resetLabel(window: QuotaWindow): string {
    const remaining = msUntilReset(window, now)
    const clock = formatResetClock(window.resetsAt)
    if (remaining === null) return 'reset non publié'
    const countdown = remaining <= 0 ? 'imminent' : `dans ${formatCountdown(remaining)}`
    return clock === null ? countdown : `${countdown} · ${clock}`
  }

  return (
    <div className={`quota-status-tooltip${className ? ` ${className}` : ''}`} id={id} role="tooltip">
      <div className="quota-status-tooltip-header">
        <strong>{PROVIDER_NAMES[provider]}</strong>
        <span>{stale ? `Dernier relevé ${freshness.label}` : 'Usage et réinitialisation'}</span>
      </div>
      {state === null || state.windows.length === 0 ? (
        <p>{summary.headline}</p>
      ) : (
        <div className="quota-status-tooltip-list">
          {state.windows.map((window) => {
            const windowSignals = quotaWindowSignals(provider, window, now)
            const windowClassName = [
              'quota-status-tooltip-row',
              windowSignals.weeklyEnding ? 'is-weekly-ending' : '',
              windowSignals.lastHour ? 'is-last-hour' : '',
            ].filter(Boolean).join(' ')
            return (
              <div className={windowClassName} key={window.label}>
                <span>{windowTitle(window)}</span>
                <strong>
                  {window.usedPercent === null
                    ? 'usage non publié'
                    : stale
                      ? `${Math.round(window.usedPercent)} % au dernier relevé`
                      : `${Math.round(window.usedPercent)} % utilisé`}
                </strong>
                <span>{resetLabel(window)}</span>
              </div>
            )
          })}
        </div>
      )}
      {signals.lastHour || signals.weeklyEnding ? (
        <div className="quota-status-tooltip-alerts">
          {signals.lastHour ? <span className="is-last-hour">5 h · dernière heure</span> : null}
          {signals.weeklyEnding ? <span className="is-weekly-ending">Hebdo · moins de 2 jours</span> : null}
        </div>
      ) : null}
    </div>
  )
}

function CompactProviderQuota({ provider, state, now, onAuthenticate, authentication }: {
  provider: Provider
  state: QuotaState | null
  now: number
  onAuthenticate: (provider: Provider) => void
  authentication: 'idle' | 'running' | 'error'
}) {
  const summary = quotaSummary(provider, state, now)
  const freshness = quotaStateFreshness(state, now)
  const stale = state !== null && freshness.stale
  const usedPercent = summary.usedPercent === null
    ? null
    : Math.min(100, Math.max(0, summary.usedPercent))
  const detail = [summary.headline, summary.note].filter(Boolean).join(' · ')
  const signals = quotaStateSignals(provider, state, now)
  const tooltipId = `quota-status-${provider}`
  const gaugeClassName = [
    'quota-status-gauge',
    stale ? 'is-stale' : '',
    usedPercent === null ? 'is-unknown' : '',
    signals.weeklyEnding ? 'is-weekly-ending' : '',
    signals.lastHour ? 'is-last-hour' : '',
  ].filter(Boolean).join(' ')

  return (
    <div
      className={`quota-status-row${freshness.stale ? ' can-reconnect' : ''}`}
      tabIndex={0}
      aria-describedby={tooltipId}
      aria-label={`${PROVIDER_NAMES[provider]} — ${stale ? `données périmées, dernier relevé ${freshness.label}` : detail}`}
    >
      {/* La colonne fait 44 px : « OpenCode Go (Reasonix) » y serait tronqué,
          d'où la variante courte — le nom complet reste dans les libellés
          d'accessibilité et dans l'infobulle. */}
      <span className="quota-status-provider">{PROVIDER_SHORT_LABELS[provider]}</span>
      {usedPercent !== null ? (
        <span
          className={`${gaugeClassName}${usedPercent >= CRITICAL_PERCENT ? ' is-critical' : ''}`}
          role="meter"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(usedPercent)}
          aria-label={stale
            ? `${PROVIDER_NAMES[provider]} — dernier relevé périmé : ${Math.round(usedPercent)} % utilisé`
            : `${PROVIDER_NAMES[provider]} — ${Math.round(usedPercent)} % utilisé`}
        >
          <span style={{ width: `${usedPercent}%` }} />
        </span>
      ) : (
        <span className={gaugeClassName} aria-hidden="true" />
      )}
      <span className={`quota-status-value${stale ? ' is-stale' : ''}`} title={stale ? `Données périmées · dernier relevé ${freshness.label}` : undefined}>
        {authentication === 'running'
          ? 'connexion…'
          : authentication === 'error'
            ? 'connexion requise'
            : stale ? (usedPercent === null ? 'périmé' : `${Math.round(usedPercent)} %`) : summary.headline}
      </span>

      {freshness.stale ? (
        <button
          type="button"
          className="quota-status-reconnect"
          onClick={() => onAuthenticate(provider)}
          disabled={authentication === 'running'}
          aria-label={`Reconnecter ${PROVIDER_NAMES[provider]}`}
          title={`Ouvrir ${PROVIDER_NAMES[provider]} dans un terminal pour renouveler la connexion`}
        />
      ) : null}

      <QuotaTooltip provider={provider} state={state} now={now} id={tooltipId} />
    </div>
  )
}

function QuotaRing({ provider, state, now, status, onActivate }: {
  provider: Provider
  state: QuotaState | null
  now: number
  status: 'idle' | 'running' | 'error'
  onActivate: (reconnect: boolean) => void
}) {
  const summary = quotaSummary(provider, state, now)
  const freshness = quotaStateFreshness(state, now)
  const stale = state !== null && freshness.stale
  const signals = quotaStateSignals(provider, state, now)
  const used = summary.usedPercent === null ? null : Math.min(100, Math.max(0, summary.usedPercent))
  const tooltipId = `quota-ring-${provider}`
  const name = PROVIDER_NAMES[provider]
  const className = [
    'quota-ring',
    used === null ? 'is-unknown' : '',
    used === 0 ? 'is-empty' : '',
    used !== null && used >= CRITICAL_PERCENT ? 'is-critical' : '',
    stale ? 'is-stale' : '',
    signals.weeklyEnding ? 'is-weekly-ending' : '',
    signals.lastHour ? 'is-last-hour' : '',
    status === 'running' ? 'is-running' : '',
  ].filter(Boolean).join(' ')
  const reading = stale
    ? `données périmées, dernier relevé ${freshness.label}`
    : used === null ? summary.headline : `${Math.round(used)} % utilisé`
  const action = freshness.stale ? `reconnecter ${name}` : 'actualiser les quotas'
  const detail = status === 'running'
    ? (freshness.stale ? 'connexion…' : 'relève…')
    : status === 'error'
      ? (freshness.stale ? 'connexion requise' : 'relève impossible')
      : stale ? `relevé ${freshness.label}` : summary.headline

  return (
    <div className="quota-ring-row">
      <button
        type="button"
        className={className}
        style={{ '--quota-used': `${used ?? 0}%` } as CSSProperties}
        onClick={() => onActivate(freshness.stale)}
        disabled={status === 'running'}
        aria-describedby={tooltipId}
        aria-label={`${name} — ${reading}. Cliquer pour ${action}`}
      >
        <span className="quota-ring-value" aria-hidden="true">{used === null ? '–' : Math.round(used)}</span>
      </button>
      <span className="quota-ring-label" aria-hidden="true">
        <strong>{PROVIDER_SHORT_LABELS[provider]}</strong>
        <span>{detail}</span>
      </span>
      <QuotaTooltip provider={provider} state={state} now={now} id={tooltipId} className="quota-ring-tooltip" />
    </div>
  )
}

/** Anneaux d'usage en pied du rail : un clic relève les quotas, ou relance
 *  la connexion d'un provider dont les données sont périmées. */
export function QuotaRings({
  snapshot,
  providers = QUOTA_PROVIDERS,
  onRefresh = refreshQuotas,
  onAuthenticate = authenticateQuotaProvider,
}: {
  snapshot: QuotaSnapshot
  providers?: readonly Provider[]
  onRefresh?: () => Promise<QuotaSnapshot>
  onAuthenticate?: (provider: Provider) => Promise<QuotaSnapshot>
}) {
  const now = useNow()
  const [running, setRunning] = useState<Provider | null>(null)
  const [failed, setFailed] = useState<Provider | null>(null)

  async function activate(provider: Provider, reconnect: boolean) {
    if (running !== null) return
    setRunning(provider)
    setFailed(null)
    try {
      await (reconnect ? onAuthenticate(provider) : onRefresh())
    } catch {
      setFailed(provider)
    } finally {
      setRunning(null)
    }
  }

  return (
    <div className="rail-quotas" role="group" aria-label="Usage des quotas">
      {providers.map((provider) => (
        <QuotaRing
          key={provider}
          provider={provider}
          state={snapshot[provider] ?? null}
          now={now}
          status={running === provider ? 'running' : failed === provider ? 'error' : 'idle'}
          onActivate={(reconnect) => void activate(provider, reconnect)}
        />
      ))}
    </div>
  )
}

/** Résumé permanent et compact affiché sous la liste des conversations. */
export function QuotaStatus({
  snapshot,
  providers = QUOTA_PROVIDERS,
  onRefresh = refreshQuotas,
  onAuthenticate = authenticateQuotaProvider,
}: {
  snapshot: QuotaSnapshot
  providers?: readonly Provider[]
  onRefresh?: () => Promise<QuotaSnapshot>
  onAuthenticate?: (provider: Provider) => Promise<QuotaSnapshot>
}) {
  const now = useNow()
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState<string | null>(null)
  const [authenticating, setAuthenticating] = useState<Provider | null>(null)
  const [authenticationError, setAuthenticationError] = useState<Provider | null>(null)

  async function handleAuthenticate(provider: Provider) {
    if (authenticating !== null) return
    setAuthenticating(provider)
    setAuthenticationError(null)
    try {
      await onAuthenticate(provider)
    } catch {
      setAuthenticationError(provider)
    } finally {
      setAuthenticating(null)
    }
  }

  async function handleRefresh() {
    if (isRefreshing) return
    setIsRefreshing(true)
    setRefreshError(null)
    try {
      await onRefresh()
    } catch (error: unknown) {
      setRefreshError(error instanceof Error && error.message ? error.message : 'Relève impossible.')
    } finally {
      setIsRefreshing(false)
    }
  }

  return (
    <section className="quota-status" aria-label="Usage des quotas">
      {providers.map((provider) => (
        <CompactProviderQuota
          key={provider}
          provider={provider}
          state={snapshot[provider] ?? null}
          now={now}
          onAuthenticate={(selected) => void handleAuthenticate(selected)}
          authentication={authenticating === provider
            ? 'running'
            : authenticationError === provider ? 'error' : 'idle'}
        />
      ))}
      <div className="quota-status-actions">
        {refreshError !== null && !isRefreshing && (
          <span className="quota-refresh-error" role="status">{refreshError}</span>
        )}
        <button
          type="button"
          className={`quota-refresh-icon${isRefreshing ? ' is-running' : ''}${refreshError !== null ? ' is-failed' : ''}`}
          onClick={() => void handleRefresh()}
          disabled={isRefreshing}
          aria-label={isRefreshing
            ? 'Relève des quotas en cours'
            : refreshError !== null ? `${refreshError} Réessayer` : 'Actualiser les quotas'}
          title={refreshError ?? 'Actualiser les quotas'}
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <g stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" />
              <path d="M13.5 2.5V5H11" />
            </g>
          </svg>
        </button>
      </div>
    </section>
  )
}

/**
 * Détail des quotas, affiché à la demande dans le menu des outils.
 *
 * Claude, Codex et Grok répondent à une lecture d'état gratuite, relevée au
 * démarrage puis périodiquement. Quand une donnée manque quand même (session
 * expirée, app-server éteint), la barre nomme la cause au lieu d'afficher
 * « inconnu » — qui se lirait comme une panne de Pupitre.
 */
export function QuotaBar({
  snapshot,
  providers = QUOTA_PROVIDERS,
}: {
  snapshot: QuotaSnapshot
  providers?: readonly Provider[]
}) {
  const now = useNow()
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const freshness = quotaFreshness(snapshot, now)

  async function handleRefresh() {
    if (isRefreshing) return
    setIsRefreshing(true)
    setError(null)
    try {
      // Le WS `channel=quotas` diffuse le nouvel état : rien à replacer ici.
      await refreshQuotas()
    } catch (refreshError: unknown) {
      setError(
        refreshError instanceof Error ? refreshError.message : 'Relève impossible.',
      )
    } finally {
      setIsRefreshing(false)
    }
  }

  return (
    <section className="quota-bar" aria-label="Quotas">
      {providers.map((provider) => (
        <ProviderQuota key={provider} provider={provider} state={snapshot[provider as keyof QuotaSnapshot] ?? null} now={now} />
      ))}

      <div className="quota-bar-footer">
        {freshness !== null ? <span className="quota-freshness">{freshness}</span> : null}
        <button
          type="button"
          className="quota-refresh"
          onClick={() => void handleRefresh()}
          disabled={isRefreshing}
          title="Relever les quotas maintenant. Lectures gratuites : aucun quota consommé."
        >
          {isRefreshing ? 'Relève…' : 'Actualiser'}
        </button>
      </div>
      {error !== null ? (
        <p className="quota-error" role="alert">{error}</p>
      ) : null}
      <HelpLink slug="quotas" label="Comprendre les quotas" />
    </section>
  )
}
