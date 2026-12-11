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
import { PROVIDER_LABELS } from './modelOptions'
import { QUOTA_PROVIDERS } from './quotaProviders'

// Une jauge mesure l'abonnement, pas le harnais : sous `reasonix`, c'est le quota OpenCode Go.
const PROVIDER_NAMES: Record<Provider, string> = { ...PROVIDER_LABELS, reasonix: 'OpenCode Go' }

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

function QuotaTooltip({ provider, state, now, id }: {
  provider: Provider
  state: QuotaState | null
  now: number
  id: string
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
    <div className="quota-status-tooltip" id={id} role="tooltip">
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

function QuotaRing({ provider, state, now, status, error, onActivate }: {
  provider: Provider
  state: QuotaState | null
  now: number
  status: 'idle' | 'running' | 'error'
  error: string | null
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
      ? (error ?? (freshness.stale ? 'connexion requise' : 'relève impossible'))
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
        title={status === 'error' && error !== null ? error : undefined}
      >
        <span className="quota-ring-value" aria-hidden="true">{used === null ? '–' : Math.round(used)}</span>
      </button>
      <span className="quota-ring-label">
        <strong aria-hidden="true">{PROVIDER_NAMES[provider]}</strong>
        <span role={status === 'error' ? 'status' : undefined} aria-hidden={status === 'error' ? undefined : true}>{detail}</span>
      </span>
      <QuotaTooltip provider={provider} state={state} now={now} id={tooltipId} />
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
  const [failed, setFailed] = useState<{ provider: Provider; message: string | null } | null>(null)

  async function activate(provider: Provider, reconnect: boolean) {
    if (running !== null) return
    setRunning(provider)
    setFailed(null)
    try {
      await (reconnect ? onAuthenticate(provider) : onRefresh())
    } catch (error: unknown) {
      setFailed({ provider, message: error instanceof Error && error.message ? error.message : null })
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
          status={running === provider ? 'running' : failed?.provider === provider ? 'error' : 'idle'}
          error={failed?.provider === provider ? failed.message : null}
          onActivate={(reconnect) => void activate(provider, reconnect)}
        />
      ))}
    </div>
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
