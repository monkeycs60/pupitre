import { useEffect, useRef, useState } from 'react'
import { listVoicePeople, type VoicePerson } from './api'
import { dollars } from './dollars'
import { Icon } from './Icon'
import { defaultVoiceDeps, readDiffereOptions, readVoiceRuns, saveDiffereOptions, saveLastTranscript, saveVoiceRun } from './voiceDefaults'
import type { DiffereOptions } from './voiceDiffere'
import { VOICE_ENGINE_LABELS, type VoiceEngineId, type VoiceScenarioId } from './voiceEngines'
import {
  createVoiceController,
  voiceRunOf,
  type VoiceController,
  type VoiceControllerDeps,
  type VoiceRun,
  type VoiceState,
} from './voiceSession'

const WATCH_MS = 4000

const SCENARIO_LABELS: Record<VoiceScenarioId, string> = {
  films: 'Interview films',
  orchestration: 'Pilotage d’agents',
  portrait: 'Portrait d’un proche',
}

const DIFFERE_VOICES: Array<{ id: DiffereOptions['voice']; label: string }> = [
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

const PHASE_LABELS: Record<NonNullable<VoiceState['phase']>, string> = {
  listening: 'À l’écoute',
  thinking: 'L’agent réfléchit…',
  speaking: 'La voix parle',
}

const STATUS_LABELS: Record<VoiceState['status'], string> = {
  idle: 'Prêt',
  connecting: 'Connexion…',
  live: 'En direct',
  closing: 'Fermeture…',
  ended: 'Terminée',
  error: 'Erreur',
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
  projectId,
  deps = defaultVoiceDeps,
  listPeople = listVoicePeople,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  projectId: string | null
  deps?: VoiceControllerDeps
  listPeople?: () => Promise<VoicePerson[]>
}) {
  const [engine, setEngine] = useState<VoiceEngineId>('gpt-live')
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

  useEffect(() => {
    if (status !== 'live') return
    const timer = window.setInterval(() => {
      void controllerRef.current?.watchAgents().catch(() => undefined)
    }, WATCH_MS)
    return () => window.clearInterval(timer)
  }, [status])

  useEffect(() => {
    if (!state || (state.status !== 'ended' && state.status !== 'error')) return
    const run = voiceRunOf(state)
    if (!run || savedRef.current === run.id) return
    savedRef.current = run.id
    setRuns(saveVoiceRun(run))
    saveLastTranscript(state.lines)
  }, [state])

  useEffect(() => {
    const list = transcriptRef.current
    if (list) list.scrollTop = list.scrollHeight
  }, [state?.lines])

  useEffect(() => () => {
    void controllerRef.current?.stop()
  }, [])

  if (!open) return null

  async function handleStart() {
    const controller = createVoiceController({ engine, scenario, projectId, deps, onChange: setState, differe })
    controllerRef.current = controller
    await controller.start()
  }

  async function handleStop() {
    await controllerRef.current?.stop()
  }

  function changeDiffere(patch: Partial<DiffereOptions>) {
    const next = { ...differe, ...patch }
    setDiffere(next)
    saveDiffereOptions(next)
  }

  function chooseEngine(id: VoiceEngineId) {
    setEngine(id)
    if (id !== 'differe' && scenario === 'portrait') setScenario('films')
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

  const scenarios = (Object.keys(SCENARIO_LABELS) as VoiceScenarioId[]).filter((id) => id !== 'portrait' || engine === 'differe')
  const missingPerson = scenario === 'portrait' && !differe.person

  const statusLabel = status === 'live' && state?.phase
    ? PHASE_LABELS[state.phase]
    : state?.standby && status === 'live' ? 'En veille' : STATUS_LABELS[status]

  async function handleClose() {
    if (busy) await handleStop()
    onOpenChange(false)
  }

  return (
    <section className="voice-panel" role="dialog" aria-label="Conversation vocale">
      <header className="voice-top">
        <Icon name="mic" size={15} />
        <strong>Conversation vocale</strong>
        <span className={`voice-status is-${status}${state?.standby && status === 'live' ? ' is-standby' : ''}${status === 'live' && state?.phase ? ` is-${state.phase}` : ''}`}>
          {statusLabel}
        </span>
        <button type="button" className="voice-close" aria-label="Fermer" onClick={() => void handleClose()}>
          <Icon name="close" size={14} />
        </button>
      </header>

      <div className="voice-controls">
        <div className="voice-engines" role="radiogroup" aria-label="Moteur vocal">
          {(Object.keys(VOICE_ENGINE_LABELS) as VoiceEngineId[]).map((id) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={engine === id}
              className={engine === id ? 'is-active' : ''}
              disabled={busy}
              onClick={() => chooseEngine(id)}
            >
              {VOICE_ENGINE_LABELS[id]}
            </button>
          ))}
        </div>
        <select
          aria-label="Scénario"
          value={scenario}
          disabled={busy}
          onChange={(event) => void chooseScenario(event.target.value as VoiceScenarioId)}
        >
          {scenarios.map((id) => (
            <option key={id} value={id}>{SCENARIO_LABELS[id]}</option>
          ))}
        </select>
        {busy && engine === 'differe' && status === 'live' ? (
          <>
            {state?.phase === 'speaking' ? (
              <button type="button" className="voice-secondary" onClick={() => controllerRef.current?.interrupt()}>
                Couper la voix
              </button>
            ) : (
              <button type="button" className="voice-secondary" disabled={state?.phase !== 'listening'} onClick={() => controllerRef.current?.flush()}>
                Envoyer
              </button>
            )}
          </>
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

      {engine === 'differe' ? (
        <div className="voice-controls voice-differe" aria-label="Réglages du mode différé">
          {scenario === 'portrait' ? (
            <select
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
          <select
            aria-label="Voix"
            value={differe.voice}
            disabled={busy}
            onChange={(event) => changeDiffere({ voice: event.target.value as DiffereOptions['voice'] })}
          >
            {DIFFERE_VOICES.map((voice) => <option key={voice.id} value={voice.id}>{voice.label}</option>)}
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
      ) : null}

      {peopleError && scenario === 'portrait' ? <p className="voice-error" role="alert">Fiches des proches : {peopleError}</p> : null}
      {state?.error ? <p className="voice-error" role="alert">{state.error}</p> : null}
      {state?.record ? <p className={`voice-record is-${state.record.status}`} role="status">{state.record.detail}</p> : null}

      <div className="voice-body">
        <ol className="voice-transcript" ref={transcriptRef} aria-label="Transcription">
          {(state?.lines ?? []).length === 0 ? (
            <li className="voice-empty">
              {status === 'live' ? 'Parlez, la transcription s’affiche ici.' : 'Choisissez un moteur et un scénario, puis « Parler ».'}
            </li>
          ) : state!.lines.map((line, index) => (
            <li key={index} className={`voice-line is-${line.role}`}>
              <span>{line.role === 'user' ? 'Vous' : 'Voix'}</span>
              <p>{line.text}</p>
            </li>
          ))}
        </ol>

        {(state?.tasks.length ?? 0) > 0 ? (
          <section className="voice-section" aria-label="Demandes à Jarvis">
            <h3>Demandes à Jarvis</h3>
            <ul>
              {state!.tasks.map((task) => (
                <li key={task.id} className={`voice-task is-${task.status}`}>
                  <p className="voice-task-request">{task.request}</p>
                  {task.status === 'thinking' ? (
                    <p className="voice-task-answer is-thinking"><span className="jarvis-spinner" aria-hidden="true" />Jarvis réfléchit…</p>
                  ) : (
                    <p className="voice-task-answer">
                      {task.answer}
                      {task.answeredAt ? <span className="voice-figure"> · {milliseconds(task.answeredAt - task.startedAt)}</span> : null}
                    </p>
                  )}
                  {task.actions.map((action) => <p key={action} className="voice-task-action">{action}</p>)}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {(state?.agents.length ?? 0) > 0 ? (
          <section className="voice-section" aria-label="Agents suivis">
            <h3>Agents suivis</h3>
            <ul>
              {state!.agents.map((agent) => (
                <li key={agent.conversationId} className={`voice-agent is-${agent.status}`}>
                  <span className="voice-agent-dot" aria-hidden="true" />
                  <strong>{agent.title}</strong>
                  <span>{agent.status === 'running' ? agent.lastEvent ?? 'démarre…' : 'terminé'}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {runs.length > 0 ? (
          <section className="voice-section" aria-label="Comparatif des sessions">
            <h3>Comparatif des sessions</h3>
            <table className="voice-runs">
              <thead>
                <tr>
                  <th>Moteur</th>
                  <th>Scénario</th>
                  <th>Durée</th>
                  <th>Connexion</th>
                  <th>Demandes</th>
                  <th>Réponse médiane</th>
                  <th>Coût voix</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => (
                  <tr key={run.id}>
                    <td>{VOICE_ENGINE_LABELS[run.engine]}</td>
                    <td>{SCENARIO_LABELS[run.scenario]}</td>
                    <td className="voice-figure">{duration(run.durationS)}</td>
                    <td className="voice-figure">{milliseconds(run.connectMs)}</td>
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
