import { useEffect, useRef, useState } from 'react'
import { listVoicePeople, type VoicePerson } from './api'
import { dollars } from './dollars'
import { Icon } from './Icon'
import {
  defaultVoiceDeps,
  readDiffereOptions,
  readVoiceRuns,
  rememberVoiceConversation,
  saveDiffereOptions,
  saveVoiceRun,
} from './voiceDefaults'
import type { DiffereOptions } from './voiceDiffere'
import type { VoiceScenarioId } from './voiceEngines'
import {
  createVoiceController,
  voiceRunOf,
  type VoiceController,
  type VoiceControllerDeps,
  type VoiceRun,
  type VoiceState,
} from './voiceSession'

const SCENARIO_LABELS: Record<VoiceScenarioId, string> = {
  films: 'Interview films',
  orchestration: 'Conversation libre',
  portrait: 'Portrait d’un proche',
}

const VOICES: Array<{ id: DiffereOptions['voice']; label: string }> = [
  { id: 'phonon', label: 'Voix Phonon (locale)' },
  { id: 'piper', label: 'Voix Piper (locale)' },
  { id: 'google', label: 'Voix Google (payante)' },
]

const SILENCES: Array<{ ms: number | null; label: string }> = [
  { ms: 2000, label: 'Fin après 2 s de silence' },
  { ms: 3000, label: 'Fin après 3 s de silence' },
  { ms: 5000, label: 'Fin après 5 s de silence' },
  { ms: null, label: 'Fin au mot seulement' },
]

const STATUS_LABELS: Record<VoiceState['status'], string> = {
  idle: 'Prêt',
  connecting: 'Démarrage…',
  live: 'À l’écoute',
  closing: 'Fermeture…',
  ended: 'Terminée',
  error: 'Erreur',
}

function statusLabel(state: VoiceState | null): string {
  if (!state) return STATUS_LABELS.idle
  if (state.status !== 'live' || !state.phase) return STATUS_LABELS[state.status]
  if (state.phase === 'speaking') return 'La voix parle'
  if (state.phase === 'listening') return 'À l’écoute'
  return state.lines.some((line) => line.sent) ? 'Envoyé · l’agent réfléchit…' : 'L’agent prépare l’appel…'
}

function duration(seconds: number): string {
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, '0')}`
}

function milliseconds(value: number | null): string {
  return value === null ? '—' : `${(value / 1000).toFixed(1)} s`
}

export function VoicePanel({
  open,
  onOpenChange,
  onOpenConversation,
  deps = defaultVoiceDeps,
  listPeople = listVoicePeople,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onOpenConversation?: (projectId: string, conversationId: string) => void
  deps?: VoiceControllerDeps
  listPeople?: () => Promise<VoicePerson[]>
}) {
  const [scenario, setScenario] = useState<VoiceScenarioId>('films')
  const [differe, setDiffere] = useState<DiffereOptions>(readDiffereOptions)
  const [people, setPeople] = useState<VoicePerson[] | null>(null)
  const [peopleError, setPeopleError] = useState<string | null>(null)
  const [state, setState] = useState<VoiceState | null>(null)
  const [runs, setRuns] = useState<VoiceRun[]>(readVoiceRuns)
  const controllerRef = useRef<VoiceController | null>(null)
  const savedRef = useRef<string | null>(null)
  const transcriptRef = useRef<HTMLOListElement | null>(null)

  const status = state?.status ?? 'idle'
  const busy = status === 'connecting' || status === 'live' || status === 'closing'
  const missingPerson = scenario === 'portrait' && !differe.person

  useEffect(() => {
    const list = transcriptRef.current
    if (list) list.scrollTop = list.scrollHeight
  }, [state?.lines])

  useEffect(() => () => {
    void controllerRef.current?.stop()
  }, [])

  if (!open) return null

  function onStateChange(next: VoiceState) {
    if (next.conversation) rememberVoiceConversation(next.conversation.conversationId)
    if (next.status === 'ended' || next.status === 'error') {
      const run = voiceRunOf(next)
      if (run && savedRef.current !== run.id) {
        savedRef.current = run.id
        setRuns(saveVoiceRun(run))
      }
    }
    setState(next)
  }

  async function handleStart() {
    const controller = createVoiceController({ scenario, deps, onChange: onStateChange, differe })
    controllerRef.current = controller
    await controller.start()
  }

  async function handleStop() {
    await controllerRef.current?.stop()
  }

  async function handleClose() {
    if (busy) await handleStop()
    onOpenChange(false)
  }

  function changeDiffere(patch: Partial<DiffereOptions>) {
    const next = { ...differe, ...patch }
    setDiffere(next)
    saveDiffereOptions(next)
  }

  async function chooseScenario(id: VoiceScenarioId) {
    setScenario(id)
    if (id !== 'portrait' || people !== null) return
    try {
      const list = await listPeople()
      setPeople(list)
      setPeopleError(null)
      if (!list.some((person) => person.slug === differe.person) && list[0]) changeDiffere({ person: list[0].slug })
    } catch (error) {
      setPeopleError(error instanceof Error ? error.message : 'fiches introuvables')
    }
  }

  const conversation = state?.conversation ?? null

  return (
    <section className="voice-panel" role="dialog" aria-label="Conversation vocale">
      <header className="voice-top">
        <Icon name="mic" size={15} />
        <strong>Conversation vocale</strong>
        <span className={`voice-status is-${status}${status === 'live' && state?.phase ? ` is-${state.phase}` : ''}`}>
          {statusLabel(state)}
        </span>
        <button type="button" className="voice-close" aria-label="Fermer" onClick={() => void handleClose()}>
          <Icon name="close" size={14} />
        </button>
      </header>

      <div className="voice-controls">
        <select
          aria-label="Scénario"
          value={scenario}
          disabled={busy}
          onChange={(event) => void chooseScenario(event.target.value as VoiceScenarioId)}
        >
          {(Object.keys(SCENARIO_LABELS) as VoiceScenarioId[]).map((id) => (
            <option key={id} value={id}>{SCENARIO_LABELS[id]}</option>
          ))}
        </select>
        {scenario === 'portrait' ? (
          <select
            className="voice-person"
            aria-label="Personne"
            value={differe.person ?? ''}
            disabled={busy || people === null}
            onChange={(event) => changeDiffere({ person: event.target.value })}
          >
            {people === null ? <option value="">Chargement des fiches…</option> : null}
            {(people ?? []).map((person) => (
              <option key={person.slug} value={person.slug}>{person.link ? `${person.name} · ${person.link}` : person.name}</option>
            ))}
          </select>
        ) : null}
        {status === 'live' ? (
          state?.phase === 'speaking' ? (
            <button type="button" className="voice-secondary" onClick={() => controllerRef.current?.interrupt()}>
              Couper la voix
            </button>
          ) : (
            <button type="button" className="voice-secondary" disabled={state?.phase !== 'listening'} onClick={() => controllerRef.current?.flush()}>
              Envoyer
            </button>
          )
        ) : null}
        {busy ? (
          <button type="button" className="voice-primary is-stop" disabled={status === 'closing'} onClick={() => void handleStop()}>
            Raccrocher
          </button>
        ) : (
          <button type="button" className="voice-primary" disabled={missingPerson} onClick={() => void handleStart()}>
            Parler
          </button>
        )}
      </div>

      <div className="voice-controls voice-settings" aria-label="Réglages de la voix">
        <select
          aria-label="Voix"
          value={differe.voice}
          disabled={busy}
          onChange={(event) => changeDiffere({ voice: event.target.value as DiffereOptions['voice'] })}
        >
          {VOICES.map((voice) => <option key={voice.id} value={voice.id}>{voice.label}</option>)}
        </select>
        <select
          aria-label="Fin de réplique"
          value={differe.silenceMs === null ? 'mot' : String(differe.silenceMs)}
          disabled={busy}
          onChange={(event) => changeDiffere({ silenceMs: event.target.value === 'mot' ? null : Number(event.target.value) })}
        >
          {SILENCES.map((silence) => (
            <option key={silence.label} value={silence.ms === null ? 'mot' : String(silence.ms)}>{silence.label}</option>
          ))}
        </select>
        <label className="voice-codeword">
          <span>Mot de fin</span>
          <input
            type="text"
            value={differe.codeWord}
            disabled={busy}
            placeholder="aucun"
            onChange={(event) => changeDiffere({ codeWord: event.target.value })}
          />
        </label>
      </div>

      {peopleError && scenario === 'portrait' ? <p className="voice-error" role="alert">Fiches des proches : {peopleError}</p> : null}
      {state?.error ? <p className="voice-error" role="alert">{state.error}</p> : null}

      <div className="voice-body">
        <ol className="voice-transcript" ref={transcriptRef} aria-label="Transcription">
          {(state?.lines ?? []).length === 0 ? (
            <li className="voice-empty">
              {status === 'live' ? 'Parlez, la transcription s’affiche ici.' : 'Choisissez un scénario, puis « Parler ».'}
            </li>
          ) : state!.lines.map((line, index) => (
            <li key={index} className={`voice-line is-${line.role}`}>
              <span>{line.role === 'user' ? 'Vous' : 'Voix'}</span>
              <p>
                {line.text}
                {line.sent ? <span className="voice-sent" aria-label="Envoyé à l’agent"><Icon name="check" size={11} /> envoyé</span> : null}
              </p>
            </li>
          ))}
        </ol>

        {conversation ? (
          <div className="voice-saved" role="status">
            <p>
              {status === 'ended' && state?.filing
                ? 'Appel enregistré. L’agent range ce qu’il a appris dans la Maison, puis commit et push.'
                : 'Appel enregistré comme une conversation du projet Maison.'}
            </p>
            {onOpenConversation ? (
              <button type="button" className="voice-secondary" onClick={() => onOpenConversation(conversation.projectId, conversation.conversationId)}>
                Ouvrir la conversation
              </button>
            ) : null}
          </div>
        ) : null}

        {runs.length > 0 ? (
          <section className="voice-section" aria-label="Historique des appels">
            <h3>Historique des appels</h3>
            <table className="voice-runs">
              <thead>
                <tr>
                  <th>Scénario</th>
                  <th>Durée</th>
                  <th>Répliques</th>
                  <th>Réponse médiane</th>
                  <th>Coût voix</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => (
                  <tr key={run.id}>
                    <td>{SCENARIO_LABELS[run.scenario]}</td>
                    <td className="voice-figure">{duration(run.durationS)}</td>
                    <td className="voice-figure">{run.delegations}</td>
                    <td className="voice-figure">{milliseconds(run.medianAnswerMs)}</td>
                    <td className="voice-figure">{run.costUsd === null ? '—' : dollars(run.costUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ) : null}
      </div>
    </section>
  )
}
