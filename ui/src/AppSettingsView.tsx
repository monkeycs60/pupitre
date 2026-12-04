import { ThemePicker } from './ThemePicker'
import { ReadingSettings } from './ReadingSettings'
import { AvatarSettings } from './UserAvatar'
import { SidecarJournalCard } from './SidecarJournalCard'
import { useEffect, useState } from 'react'
import {
  getPromotionMission,
  getSettings,
  getStableHealth,
  startPromotionMission,
  updateIntegrationTokens,
  updateSettings,
  type IntegrationTokenName,
} from './api'
import type { FilesystemScope, InstanceHealth, PromotionMission, Provider, QuotaSnapshot } from './types'
import {
  QUOTA_PROVIDERS,
  QUOTA_PROVIDERS_EVENT,
  displayedQuotaProviders,
  quotaProviderOrder,
  visibleQuotaProviders,
} from './quotaProviders'
import { quotaSummary } from './quotaSignals'
import { PROVIDER_LABELS } from './modelOptions'
import { ProviderMark } from './ProviderMark'
import { DEFAULT_ACTION_FORMAT } from './actionHeadings'
import type { ActionFormat } from './actionHeadings'
import { VisualFeedbackSettings } from './VisualFeedbackSettings'
import { PromotionChat } from './PromotionChat'
import { ModelConfigSelector } from './ModelConfigSelector'
import type { ConversationConfig } from './ConfigPanel'

const DEFAULT_SCOPE: FilesystemScope = 'project-and-ai-roots'

function splitHeadings(value: string): string[] {
  return value.split(',').map((item) => item.trim()).filter((item) => item.length > 0)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Impossible de charger les paramètres.'
}

function nextActivityRun(hour: string): string {
  const [hours, minutes] = hour.split(':').map(Number)
  const next = new Date()
  next.setHours(hours ?? 18, minutes ?? 0, 0, 0)
  if (next.getTime() <= Date.now()) next.setDate(next.getDate() + 1)
  return next.toLocaleString('fr-FR', { weekday: 'long', hour: '2-digit', minute: '2-digit' })
}

const OTHER_TOKENS: Array<{ name: 'openai' | 'cerebras' | 'typesafe' | 'gemini' | 'brave' | 'googleCalendar'; label: string; help: string }> = [
  { name: 'openai', label: 'OpenAI', help: 'Clé OpenAI : embeddings de la recherche IA' },
  { name: 'gemini', label: 'Gemini', help: 'Clé Google Gemini : voix Google du mode vocal différé' },
  { name: 'cerebras', label: 'Cerebras', help: 'Clé Cerebras : tri des résultats par gpt-oss-120b et réponses de Jarvis par Qwen 3.8 en une à trois secondes' },
  { name: 'typesafe', label: 'TypeSafe', help: 'Clé TypeSafe : Jev trie chaque demande à Jarvis et confie les plans à Opus 5.5 d’emblée' },
  { name: 'brave', label: 'Brave Search', help: 'Clé Brave Search : images des objets et des lieux introuvables dans les catalogues libres, deux mille recherches gratuites par mois' },
  { name: 'googleCalendar', label: 'Google Agenda', help: 'Adresse secrète au format iCal (Google Agenda › Paramètres de l’agenda › Intégrer l’agenda), affichée dans l’agenda des rapports' },
]

function tokenStatus(tokens: Record<string, boolean> | undefined): Record<IntegrationTokenName, boolean> {
  return {
    clickup: tokens?.clickup === true,
    gitlab: tokens?.gitlab === true,
    openai: tokens?.openai === true,
    cerebras: tokens?.cerebras === true,
    typesafe: tokens?.typesafe === true,
    gemini: tokens?.gemini === true,
    brave: tokens?.brave === true,
    googleCalendar: tokens?.googleCalendar === true,
  }
}

const EMPTY_QUOTAS: QuotaSnapshot = { claude: null, codex: null, grok: null, reasonix: null }

export function AppSettingsView({ instance = null, quotas = EMPTY_QUOTAS }: {
  instance?: InstanceHealth | null
  quotas?: QuotaSnapshot
}) {
  const [scope, setScope] = useState<FilesystemScope>(DEFAULT_SCOPE)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [format, setFormat] = useState<ActionFormat>(DEFAULT_ACTION_FORMAT)
  const [todoDraft, setTodoDraft] = useState(DEFAULT_ACTION_FORMAT.todoHeadings.join(', '))
  const [followUpDraft, setFollowUpDraft] = useState(
    DEFAULT_ACTION_FORMAT.followUpHeadings.join(', '),
  )
  const [lengthDraft, setLengthDraft] = useState(String(DEFAULT_ACTION_FORMAT.lengthTargetWords))
  const [tokenSaving, setTokenSaving] = useState(false)
  const [tokenSaved, setTokenSaved] = useState(false)
  const [integrationTokens, setIntegrationTokens] = useState<Record<IntegrationTokenName, boolean>>(() => tokenStatus(undefined))
  const [tokenDrafts, setTokenDrafts] = useState<Record<IntegrationTokenName, string>>({
    clickup: '',
    gitlab: '',
    openai: '',
    cerebras: '',
    typesafe: '',
    gemini: '',
    brave: '',
    googleCalendar: '',
  })
  const [promotionMission, setPromotionMission] = useState<PromotionMission | null>(null)
  const [stableHealth, setStableHealth] = useState<InstanceHealth | null>(null)
  const [longTaskThreshold, setLongTaskThreshold] = useState(120)
  const [activityReportHour, setActivityReportHour] = useState('18:00')
  const [nudgeInterval, setNudgeInterval] = useState(10)
  const [droppedFilePaths, setDroppedFilePaths] = useState(false)
  const [visualFeedbackPaired, setVisualFeedbackPaired] = useState(false)
  const [quotaProviders, setQuotaProviders] = useState<Provider[]>(() => [...QUOTA_PROVIDERS])
  const [quotaOrder, setQuotaOrder] = useState<Provider[]>(() => [...QUOTA_PROVIDERS])
  const [ticketAuditConfig, setTicketAuditConfig] = useState<ConversationConfig>({
    provider: 'codex', model: 'gpt-6.1-sol', effort: 'high', speed: 'standard', permissionMode: null,
  })

  useEffect(() => {
    let ignore = false
    void getSettings()
      .then((settings) => {
        if (ignore) return
        setScope(settings.filesystemScope ?? DEFAULT_SCOPE)
        setLongTaskThreshold(settings.longTaskThresholdSeconds ?? 120)
        setActivityReportHour(settings.activityReportHour ?? '18:00')
        setNudgeInterval(settings.nudgeIntervalMinutes ?? 10)
        setDroppedFilePaths(settings.droppedFilePaths === true)
        setVisualFeedbackPaired(settings.visualFeedbackPaired === true)
        setQuotaProviders(visibleQuotaProviders(settings.quotaVisibleProviders))
        setQuotaOrder(quotaProviderOrder(settings.quotaProviderOrder))
        if (settings.ticketAuditConfig) {
          setTicketAuditConfig({ ...settings.ticketAuditConfig, permissionMode: null })
        }
        const stored = { ...DEFAULT_ACTION_FORMAT, ...(settings.actionFormat ?? {}) }
        setFormat(stored)
        setTodoDraft(stored.todoHeadings.join(', '))
        setFollowUpDraft(stored.followUpHeadings.join(', '))
        setLengthDraft(String(stored.lengthTargetWords))
        setIntegrationTokens(tokenStatus(settings.integrationTokens))
      })
      .catch((loadError: unknown) => {
        if (!ignore) setError(errorMessage(loadError))
      })
      .finally(() => {
        if (!ignore) setLoading(false)
      })
    return () => {
      ignore = true
    }
  }, [])

  useEffect(() => {
    if (instance?.instance !== 'dev') return
    let ignore = false
    async function refresh() {
      const [nextPromotion, nextStable] = await Promise.all([getPromotionMission(), getStableHealth()])
      if (ignore) return
      setPromotionMission(nextPromotion)
      setStableHealth('running' in nextStable ? null : nextStable)
    }
    void refresh().catch((loadError: unknown) => {
      if (!ignore) setError(errorMessage(loadError))
    })
    const timer = setInterval(() => void refresh().catch((loadError: unknown) => {
      if (!ignore) setError(errorMessage(loadError))
    }), 1_000)
    return () => {
      ignore = true
      clearInterval(timer)
    }
  }, [instance?.instance])

  async function startAgentPromotion() {
    setError(null)
    try {
      setPromotionMission(await startPromotionMission())
    } catch (promotionError: unknown) {
      setError(errorMessage(promotionError))
    }
  }

  async function handleScopeChange(next: FilesystemScope) {
    if (next === scope) return
    if (next === 'full-system') {
      const confirmed = window.confirm(
        'Autoriser les nouveaux projets à modifier des fichiers sur tout le système ?'
          + '\n\nLes projets existants conservent leur réglage propre.',
      )
      if (!confirmed) return
    }
    setSaving(true)
    setError(null)
    setSaved(false)
    try {
      const settings = await updateSettings({ filesystemScope: next })
      setScope(settings.filesystemScope ?? next)
      setSaved(true)
    } catch (saveError: unknown) {
      setError(errorMessage(saveError))
    } finally {
      setSaving(false)
    }
  }

  async function handleFormatChange(patch: Partial<ActionFormat>) {
    const next = { ...format, ...patch }
    setSaving(true)
    setError(null)
    setSaved(false)
    try {
      const settings = await updateSettings({ actionFormat: next })
      const stored = { ...DEFAULT_ACTION_FORMAT, ...(settings.actionFormat ?? next) }
      setFormat(stored)
      // Le serveur normalise (liste vide, doublons, casse) : on réaligne les
      // champs sur ce qu'il a réellement retenu.
      setTodoDraft(stored.todoHeadings.join(', '))
      setFollowUpDraft(stored.followUpHeadings.join(', '))
      setLengthDraft(String(stored.lengthTargetWords))
      setSaved(true)
    } catch (saveError: unknown) {
      setError(errorMessage(saveError))
    } finally {
      setSaving(false)
    }
  }

  async function handleTokenSave(name: IntegrationTokenName) {
    setTokenSaving(true)
    setTokenSaved(false)
    setError(null)
    try {
      const settings = await updateIntegrationTokens({ [name]: tokenDrafts[name].trim() || undefined })
      setIntegrationTokens(tokenStatus(settings.integrationTokens))
      setTokenDrafts((current) => ({ ...current, [name]: '' }))
      setTokenSaved(true)
    } catch (saveError: unknown) {
      setError(errorMessage(saveError))
    } finally {
      setTokenSaving(false)
    }
  }

  async function handleTokenClear(name: IntegrationTokenName) {
    setTokenSaving(true)
    setTokenSaved(false)
    setError(null)
    try {
      const settings = await updateIntegrationTokens({ [name]: null })
      setIntegrationTokens(tokenStatus(settings.integrationTokens))
      setTokenDrafts((current) => ({ ...current, [name]: '' }))
      setTokenSaved(true)
    } catch (saveError: unknown) {
      setError(errorMessage(saveError))
    } finally {
      setTokenSaving(false)
    }
  }

  async function handleLongTaskThresholdSave() {
    setSaving(true)
    setError(null)
    setSaved(false)
    try {
      const settings = await updateSettings({ longTaskThresholdSeconds: longTaskThreshold })
      setLongTaskThreshold(settings.longTaskThresholdSeconds ?? longTaskThreshold)
      setSaved(true)
    } catch (saveError: unknown) {
      setError(errorMessage(saveError))
    } finally {
      setSaving(false)
    }
  }

  async function handleActivityReportHourSave() {
    setSaving(true); setError(null); setSaved(false)
    try {
      const settings = await updateSettings({ activityReportHour })
      setActivityReportHour(settings.activityReportHour ?? activityReportHour)
      setSaved(true)
    } catch (saveError: unknown) { setError(errorMessage(saveError)) } finally { setSaving(false) }
  }

  async function handleNudgeIntervalSave() {
    setSaving(true); setError(null); setSaved(false)
    try {
      const settings = await updateSettings({ nudgeIntervalMinutes: nudgeInterval })
      setNudgeInterval(settings.nudgeIntervalMinutes ?? nudgeInterval)
      setSaved(true)
    } catch (saveError: unknown) { setError(errorMessage(saveError)) } finally { setSaving(false) }
  }

  async function handleDroppedFilePaths(next: boolean) {
    setDroppedFilePaths(next)
    setError(null)
    try {
      const settings = await updateSettings({ droppedFilePaths: next })
      setDroppedFilePaths(settings.droppedFilePaths === true)
    } catch (saveError: unknown) {
      setDroppedFilePaths(!next)
      setError(errorMessage(saveError))
    }
  }

  async function saveQuotaDisplay(order: Provider[], visible: Provider[]) {
    const previousOrder = quotaOrder
    const previousVisible = quotaProviders
    setQuotaOrder(order)
    setQuotaProviders(visible)
    setError(null)
    try {
      const settings = await updateSettings({ quotaProviderOrder: order, quotaVisibleProviders: visible })
      const stored = {
        quotaProviderOrder: settings.quotaProviderOrder ?? order,
        quotaVisibleProviders: settings.quotaVisibleProviders ?? visible,
      }
      setQuotaOrder(quotaProviderOrder(stored.quotaProviderOrder))
      setQuotaProviders(visibleQuotaProviders(stored.quotaVisibleProviders))
      window.dispatchEvent(new CustomEvent(QUOTA_PROVIDERS_EVENT, { detail: displayedQuotaProviders(stored) }))
    } catch (saveError: unknown) {
      setQuotaOrder(previousOrder)
      setQuotaProviders(previousVisible)
      setError(errorMessage(saveError))
    }
  }

  function handleQuotaProviderToggle(provider: Provider, visible: boolean) {
    const next = QUOTA_PROVIDERS.filter((candidate) => candidate === provider ? visible : quotaProviders.includes(candidate))
    void saveQuotaDisplay(quotaOrder, next)
  }

  function handleQuotaProviderMove(index: number, offset: -1 | 1) {
    const order = [...quotaOrder]
    const target = index + offset
    if (target < 0 || target >= order.length) return
    ;[order[index], order[target]] = [order[target]!, order[index]!]
    void saveQuotaDisplay(order, quotaProviders)
  }

  async function handleTicketAuditConfig(next: ConversationConfig) {
    setTicketAuditConfig(next)
    setSaving(true)
    setError(null)
    setSaved(false)
    try {
      const settings = await updateSettings({ ticketAuditConfig: {
        provider: next.provider, model: next.model, effort: next.effort, speed: next.speed,
      } })
      if (settings.ticketAuditConfig) setTicketAuditConfig({ ...settings.ticketAuditConfig, permissionMode: null })
      setSaved(true)
    } catch (saveError: unknown) {
      setError(errorMessage(saveError))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="settings-view" aria-labelledby="app-settings-title">
      <header className="settings-view-header">
        <div>
          <p className="eyebrow">Application</p>
          <h1 id="app-settings-title">Paramètres globaux</h1>
          <p>Les valeurs ici servent de défaut aux nouveaux projets.</p>
        </div>
      </header>

      <div className="settings-card" id="settings-appearance">
        <div>
          <h2>Apparence</h2>
          <p>Thème, taille du texte, largeur du fil et photo de profil, appliqués tout de suite sur cet ordinateur.</p>
        </div>
        <ThemePicker />
        <ReadingSettings />
        <AvatarSettings />
      </div>

      {instance?.instance === 'stable' ? (
        <div className="settings-card" id="settings-about">
          <div>
            <h2>À propos</h2>
            <p>Version stable <code>{instance.build.sha}{instance.build.dirty ? '*' : ''}</code>, sidecar démarré à {new Date(instance.startedAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}.</p>
          </div>
        </div>
      ) : null}

      {instance?.instance === 'dev' ? (
        <div className="settings-card" id="settings-instance">
          <div>
            <h2>Instance</h2>
            <p>Cette instance (dev) : <code>{instance.build.sha}{instance.build.dirty ? '*' : ''}</code></p>
            <p>
              Instance stable : {stableHealth
                ? <><code>{stableHealth.build.sha}</code> · démarrée le {new Date(stableHealth.startedAt).toLocaleString('fr-FR')}</>
                : 'non lancée'}
            </p>
          </div>
          <div className="settings-token-actions">
            <button
              type="button"
              className="primary-button"
              disabled={promotionMission?.state === 'running' || promotionMission?.state === 'waiting_user'}
              onClick={() => void startAgentPromotion()}
            >
              {promotionMission?.state === 'succeeded' || promotionMission?.state === 'failed'
                ? 'Confier une nouvelle promotion à Luna'
                : 'Confier la promotion à Luna'}
            </button>
          </div>
          <p className="settings-help">
            Luna committe l’état courant, teste, promeut, vérifie la stable et répare seule les incidents techniques.
          </p>
          {promotionMission ? (
            <PromotionChat
              mission={promotionMission}
              onMissionChange={setPromotionMission}
              onError={(message) => setError(message || null)}
            />
          ) : null}
        </div>
      ) : null}

      <div className="settings-card" id="settings-dropped-files">
        <div>
          <h2>Fichiers déposés</h2>
          <p>
            Un fichier glissé dans la fenêtre est joint au message avec son aperçu. L’agent reçoit alors une copie.
            Avec son chemin dans le message, il sait aussi où se trouve l’original.
          </p>
        </div>
        <label className="settings-checkbox-label">
          <input
            type="checkbox"
            checked={droppedFilePaths}
            disabled={loading}
            onChange={(event) => void handleDroppedFilePaths(event.target.checked)}
          />
          Ajouter aussi le chemin du fichier dans le message
        </label>
      </div>

      <SidecarJournalCard />

      <div className="settings-card" id="settings-ticket-audit">
        <div>
          <h2>Relecture de ticket</h2>
          <p>Modèle utilisé pour l’audit automatique au passage en « code review ».</p>
        </div>
        <ModelConfigSelector
          config={ticketAuditConfig}
          quotas={{ codex: null, claude: null, grok: null }}
          isBusy={saving}
          showConversationSettings={false}
          onConfigChange={(next) => void handleTicketAuditConfig(next)}
          placement="bottom"
        />
      </div>

      <div className="settings-card" id="settings-quota-providers" role="group" aria-labelledby="settings-quota-providers-title">
        <div>
          <h2 id="settings-quota-providers-title">Quotas affichés</h2>
          <p>Cochez les abonnements dont la jauge reste visible sous la liste des conversations, et rangez-les dans l’ordre d’affichage.</p>
        </div>
        <ol className="settings-quota-providers">
          {quotaOrder.map((provider, index) => {
            const label = PROVIDER_LABELS[provider]
            const used = quotaSummary(provider, quotas[provider] ?? null).usedPercent
            const usedPercent = used === null ? null : Math.round(Math.min(100, Math.max(0, used)))
            return (
              <li className="settings-quota-provider" key={provider}>
                <label>
                  <input
                    type="checkbox"
                    checked={quotaProviders.includes(provider)}
                    disabled={loading}
                    onChange={(event) => handleQuotaProviderToggle(provider, event.target.checked)}
                  />
                  <span className="settings-quota-provider-mark" aria-hidden="true"><ProviderMark provider={provider} /></span>
                  <span className="settings-quota-provider-name">{label}</span>
                </label>
                <span className="settings-quota-provider-usage">
                  <span className="settings-quota-provider-gauge" aria-hidden="true">
                    {usedPercent !== null ? (
                      <i className={usedPercent >= 90 ? 'is-critical' : ''} style={{ width: `${usedPercent}%` }} />
                    ) : null}
                  </span>
                  {usedPercent === null ? 'usage inconnu' : `${usedPercent} % utilisé`}
                </span>
                <span className="settings-quota-provider-moves">
                  <button
                    type="button"
                    className="settings-quota-move"
                    aria-label={`Monter ${label}`}
                    disabled={loading || index === 0}
                    onClick={() => handleQuotaProviderMove(index, -1)}
                  >
                    <svg viewBox="0 0 12 12" width="12" height="12" fill="none" aria-hidden="true"><path d="m3 7.5 3-3 3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  </button>
                  <button
                    type="button"
                    className="settings-quota-move"
                    aria-label={`Descendre ${label}`}
                    disabled={loading || index === quotaOrder.length - 1}
                    onClick={() => handleQuotaProviderMove(index, 1)}
                  >
                    <svg viewBox="0 0 12 12" width="12" height="12" fill="none" aria-hidden="true"><path d="m3 4.5 3 3 3-3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  </button>
                </span>
              </li>
            )
          })}
        </ol>
        {quotaProviders.length === 0 ? (
          <p className="settings-help">Aucune jauge ne s’affiche dans la barre latérale.</p>
        ) : null}
      </div>

      <VisualFeedbackSettings initialPaired={visualFeedbackPaired} />

      <div className="settings-card">
        <div><h2>Rapport d’activité quotidien</h2><p>La passe s’exécute une fois par jour après l’heure choisie. Une journée sans activité ne crée aucun rapport.</p><p className="settings-help">Prochaine passe : {nextActivityRun(activityReportHour)}.</p></div>
        <label className="settings-select-label" htmlFor="activity-report-hour">Heure de la passe<input id="activity-report-hour" type="time" value={activityReportHour} disabled={loading || saving} onChange={(event) => setActivityReportHour(event.target.value)} /></label>
        <button type="button" className="secondary-button" disabled={loading || saving} onClick={() => void handleActivityReportHourSave()}>Enregistrer l’heure</button>
      </div>

      <div className="settings-card">
        <div>
          <h2>Veille des conversations</h2>
          <p>
            Haiku relit les conversations qui viennent de finir et signale celles qui attendent un choix,
            une validation ou une relance, avec des boutons qui répondent sans quitter la conversation
            ouverte. Une réponse restée non lue une heure est aussi signalée.
          </p>
          <p className="settings-help">Un seul appel par passe, et aucun quand rien n’a changé. 0 coupe la veille.</p>
        </div>
        <label className="settings-select-label" htmlFor="app-nudge-interval">
          Intervalle en minutes
          <input
            id="app-nudge-interval"
            type="number"
            min={0}
            max={240}
            value={nudgeInterval}
            disabled={loading || saving}
            onChange={(event) => setNudgeInterval(Number(event.target.value))}
          />
        </label>
        <button type="button" className="secondary-button" disabled={loading || saving} onClick={() => void handleNudgeIntervalSave()}>
          Enregistrer l’intervalle
        </button>
      </div>

      <div className="settings-card">
        <div>
          <h2>Accès filesystem par défaut</h2>
          <p>
            Ce réglage s’applique aux projets créés ensuite. Un projet peut ensuite
            définir sa propre portée depuis son bouton de configuration.
          </p>
        </div>
        <label className="settings-select-label" htmlFor="app-filesystem-scope">
          Portée par défaut
          <select
            id="app-filesystem-scope"
            value={scope}
            disabled={loading || saving}
            onChange={(event) => void handleScopeChange(event.target.value as FilesystemScope)}
          >
            <option value="project-and-ai-roots">Projet + racines IA</option>
            <option value="full-system">Tout le système</option>
          </select>
        </label>
        <p className="settings-help">
          Les racines <code>~/.claude</code>, <code>~/.codex</code> et <code>~/.grok</code> restent accessibles
          dans les deux modes.
        </p>
        {saved ? <p className="settings-success" role="status">Paramètre enregistré.</p> : null}
        {error ? <p className="modal-error" role="alert">{error}</p> : null}
      </div>

      <div className="settings-card">
        <div>
          <h2>Notifications de fin de tâche</h2>
          <p>Notifier quand une tâche interactive dépasse cette durée.</p>
        </div>
        <label className="settings-select-label" htmlFor="app-long-task-threshold">
          Seuil en secondes
          <input
            id="app-long-task-threshold"
            type="number"
            min={10}
            max={86400}
            value={longTaskThreshold}
            disabled={loading || saving}
            onChange={(event) => setLongTaskThreshold(Number(event.target.value))}
          />
        </label>
        <button
          type="button"
          className="secondary-button"
          disabled={loading || saving}
          onClick={() => void handleLongTaskThresholdSave()}
        >
          Enregistrer le seuil
        </button>
      </div>

      <div className="settings-card">
        <div>
          <h2>Blocs d’actions</h2>
          <p>
            Pupitre demande à l’agent de terminer ses réponses par un bloc d’actions et
            un bloc de propositions, puis les transforme en cases à cocher. Cocher une
            ligne compose la consigne correspondante dans le champ de message.
          </p>
        </div>
        <label className="settings-checkbox-label">
          <input
            type="checkbox"
            checked={format.enabled}
            disabled={loading || saving}
            onChange={(event) => void handleFormatChange({ enabled: event.target.checked })}
          />
          Demander ce format à l’agent
        </label>
        <label className="settings-select-label" htmlFor="app-todo-headings">
          Intitulés du bloc d’actions
          <input
            id="app-todo-headings"
            value={todoDraft}
            disabled={loading || saving}
            onChange={(event) => setTodoDraft(event.target.value)}
            onBlur={() => void handleFormatChange({ todoHeadings: splitHeadings(todoDraft) })}
          />
        </label>
        <label className="settings-select-label" htmlFor="app-followup-headings">
          Intitulés du bloc de propositions
          <input
            id="app-followup-headings"
            value={followUpDraft}
            disabled={loading || saving}
            onChange={(event) => setFollowUpDraft(event.target.value)}
            onBlur={() => void handleFormatChange({ followUpHeadings: splitHeadings(followUpDraft) })}
          />
        </label>
        <p className="settings-help">
          Séparés par des virgules. Le premier intitulé est celui demandé à l’agent, les
          suivants restent reconnus à l’affichage. Une liste vide rétablit les défauts.
        </p>
        <label className="settings-select-label" htmlFor="app-commit-block">
          Bloc de message de commit des tâches
          <select
            id="app-commit-block"
            value={format.commitBlock}
            disabled={loading || saving}
            onChange={(event) => void handleFormatChange({ commitBlock: event.target.value as ActionFormat['commitBlock'] })}
          >
            <option value="styled">Carte « Message de commit » dans le fil</option>
            <option value="hidden">Masqué dans le fil</option>
          </select>
        </label>
        <p className="settings-help">
          Quand une tâche se termine par un commit, l’agent propose son message dans un
          bloc <code>```commit</code> que la file reprend tel quel.
        </p>
        <label className="settings-checkbox-label">
          <input
            type="checkbox"
            checked={format.lengthReminder}
            disabled={loading || saving}
            onChange={(event) => void handleFormatChange({ lengthReminder: event.target.checked })}
          />
          Rappeler une longueur cible à chaque message
        </label>
        <label className="settings-select-label" htmlFor="app-length-target">
          Mots visés pour le corps de la réponse
          <input
            id="app-length-target"
            type="number"
            min={40}
            max={600}
            step={10}
            value={lengthDraft}
            disabled={loading || saving || !format.lengthReminder}
            onChange={(event) => setLengthDraft(event.target.value)}
            onBlur={() => void handleFormatChange({ lengthTargetWords: Number(lengthDraft) })}
          />
        </label>
        <p className="settings-help">
          Ajoute à chaque message une consigne de longueur pour le corps de la réponse,
          hors blocs d’actions, tableaux et code. L’agent ne la dépasse du double que si
          on lui demande une explication ou un texte long.
        </p>
      </div>

      <div className="settings-card">
        <div>
          <h2>Tokens d’intégration</h2>
          <p>
            Les valeurs restent écrites côté sidecar. L’interface n’affiche ensuite
            qu’un statut « défini » ou « non défini ».
          </p>
        </div>

        <div className="settings-token-list">
          <div className="settings-token-row">
            <div className="settings-token-heading">
              <strong>ClickUp</strong>
              <span aria-label="Statut token ClickUp">
                {integrationTokens.clickup ? 'défini' : 'non défini'}
              </span>
            </div>
            <label className="settings-select-label" htmlFor="app-clickup-token">
              Token ClickUp
              <input
                id="app-clickup-token"
                type="password"
                value={tokenDrafts.clickup}
                disabled={loading || tokenSaving}
                onChange={(event) => setTokenDrafts((current) => ({
                  ...current,
                  clickup: event.target.value,
                }))}
              />
            </label>
            <div className="settings-token-actions">
              <button
                type="button"
                className="primary-button"
                disabled={loading || tokenSaving}
                onClick={() => void handleTokenSave('clickup')}
              >
                Enregistrer les tokens
              </button>
              <button
                type="button"
                className="secondary-button"
                disabled={loading || tokenSaving}
                onClick={() => void handleTokenClear('clickup')}
              >
                Effacer le token ClickUp
              </button>
            </div>
          </div>

          <div className="settings-token-row">
            <div className="settings-token-heading">
              <strong>GitLab</strong>
              <span aria-label="Statut token GitLab">
                {integrationTokens.gitlab ? 'défini' : 'non défini'}
              </span>
            </div>
            <label className="settings-select-label" htmlFor="app-gitlab-token">
              Token GitLab (optionnel si glab est connecté)
              <input
                id="app-gitlab-token"
                type="password"
                value={tokenDrafts.gitlab}
                disabled={loading || tokenSaving}
                onChange={(event) => setTokenDrafts((current) => ({
                  ...current,
                  gitlab: event.target.value,
                }))}
              />
            </label>
            <div className="settings-token-actions">
              <button
                type="button"
                className="primary-button"
                disabled={loading || tokenSaving}
                onClick={() => void handleTokenSave('gitlab')}
              >
                Enregistrer le token GitLab
              </button>
              <button
                type="button"
                className="secondary-button"
                disabled={loading || tokenSaving}
                onClick={() => void handleTokenClear('gitlab')}
              >
                Effacer le token GitLab
              </button>
            </div>
          </div>
          {OTHER_TOKENS.map(({ name, label, help }) => (
            <div className="settings-token-row" key={name}>
              <div className="settings-token-heading">
                <strong>{label}</strong>
                <span aria-label={`Statut token ${label}`}>
                  {integrationTokens[name] ? 'défini' : 'non défini'}
                </span>
              </div>
              <label className="settings-select-label" htmlFor={`app-${name}-token`}>
                {help}
                <input
                  id={`app-${name}-token`}
                  type="password"
                  value={tokenDrafts[name]}
                  disabled={loading || tokenSaving}
                  onChange={(event) => setTokenDrafts((current) => ({
                    ...current,
                    [name]: event.target.value,
                  }))}
                />
              </label>
              <div className="settings-token-actions">
                <button
                  type="button"
                  className="primary-button"
                  disabled={loading || tokenSaving}
                  onClick={() => void handleTokenSave(name)}
                >
                  Enregistrer le token {label}
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={loading || tokenSaving}
                  onClick={() => void handleTokenClear(name)}
                >
                  Effacer le token {label}
                </button>
              </div>
            </div>
          ))}
        </div>

        {tokenSaved ? <p className="settings-success" role="status">Tokens enregistrés.</p> : null}
        {error ? <p className="modal-error" role="alert">{error}</p> : null}
      </div>
    </section>
  )
}
