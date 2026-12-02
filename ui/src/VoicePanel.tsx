import { useEffect, useRef, useState } from 'react'
import { listVoicePeople, type VoicePerson } from './api'
import { Icon } from './Icon'
import { defaultVoiceDeps, readDiffereOptions, rememberVoiceConversation, saveDiffereOptions } from './voiceDefaults'
import type { DiffereOptions } from './voiceDiffere'
import type { VoiceScenarioId } from './voiceEngines'
import { createVoiceController, type VoiceController, type VoiceControllerDeps, type VoiceState } from './voiceSession'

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

function statusLabel(state: VoiceState): string {
  if (state.status === 'connecting') return 'Démarrage…'
  if (state.status === 'closing') return 'Fin de l’appel…'
  if (state.phase === 'speaking') return 'La voix parle'
  if (state.phase === 'listening' || state.phase === null) {
    if (state.microphone.silent) return 'Aucun son du micro'
    return state.microphone.hearing ? 'Je vous entends' : 'Parlez, je vous écoute'
  }
  if (state.activity) return `L’agent ${state.activity}…`
  return state.lines.some((line) => line.sent) ? 'Envoyé · l’agent réfléchit…' : 'L’agent prépare l’appel…'
}

function sendHint(options: DiffereOptions): string {
  const word = options.codeWord.trim()
  if (options.silenceMs !== null) return `Votre phrase part toute seule après ${options.silenceMs / 1000} s de silence.`
  return word ? `Terminez par « ${word} » pour envoyer votre phrase.` : 'Cliquez sur Envoyer quand vous avez fini.'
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
  const controllerRef = useRef<VoiceController | null>(null)
  const shownRef = useRef<string | null>(null)

  const status = state?.status ?? 'idle'
  const live = status === 'connecting' || status === 'live' || status === 'closing'
  const missingPerson = scenario === 'portrait' && !differe.person

  useEffect(() => () => {
    void controllerRef.current?.stop()
  }, [])

  if (!open) return null

  function onStateChange(next: VoiceState) {
    const conversation = next.conversation
    if (conversation && shownRef.current !== conversation.conversationId) {
      shownRef.current = conversation.conversationId
      rememberVoiceConversation(conversation.conversationId)
      onOpenConversation?.(conversation.projectId, conversation.conversationId)
    }
    setState(next)
  }

  async function handleStart() {
    shownRef.current = null
    const controller = createVoiceController({ scenario, deps, onChange: onStateChange, differe })
    controllerRef.current = controller
    await controller.start()
  }

  async function handleStop() {
    await controllerRef.current?.stop()
  }

  async function handleClose() {
    if (live) await handleStop()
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

  if (live && state) {
    const pending = state.lines.at(-1)
    const heard = pending?.role === 'user' && !pending.sent ? pending.text : null
    return (
      <section className={`voice-panel voice-dock is-${state.phase ?? 'listening'}`} role="region" aria-label="Appel vocal en cours">
        <div className="voice-dock-row">
          <span className="voice-dock-mic" aria-hidden="true"><Icon name="mic" size={15} /></span>
          <span className="voice-dock-level" data-level={state.microphone.level} aria-hidden="true"><i /><i /><i /><i /></span>
          <span className="voice-dock-status" role="status">{statusLabel(state)}</span>
          {status === 'live' && state.phase === 'speaking' ? (
            <button type="button" className="voice-secondary" onClick={() => controllerRef.current?.interrupt()}>
              Couper la voix
            </button>
          ) : status === 'live' && differe.silenceMs === null ? (
            <button type="button" className="voice-secondary" disabled={state.phase !== 'listening'} onClick={() => controllerRef.current?.flush()}>
              Envoyer
            </button>
          ) : null}
          <button type="button" className="voice-primary is-stop" disabled={status === 'closing'} onClick={() => void handleStop()}>
            Raccrocher
          </button>
        </div>
        {heard ? <p className="voice-heard"><span>Vous</span>{heard}</p> : null}
        {!heard && state.phase === 'listening' && !state.microphone.silent ? <p className="voice-hint">{sendHint(differe)}</p> : null}
        {state.microphone.silent ? (
          <p className="voice-error" role="alert">
            Le micro n’envoie aucun son à Pupitre. Vérifiez qu’il n’est pas coupé, puis raccrochez et rappelez.
          </p>
        ) : null}
        {state.error ? <p className="voice-error" role="alert">{state.error}</p> : null}
      </section>
    )
  }

  const conversation = state?.conversation ?? null

  return (
    <section className="voice-panel voice-setup" role="dialog" aria-label="Démarrer un appel vocal">
      <header className="voice-top">
        <Icon name="mic" size={15} />
        <strong>Démarrer un appel vocal ?</strong>
        <button type="button" className="voice-close" aria-label="Fermer" onClick={() => void handleClose()}>
          <Icon name="close" size={14} />
        </button>
      </header>

      <p className="voice-intro">
        L’agent de la Maison vous répond à voix haute. L’appel s’affiche dans le fil d’une conversation, avec ses actions et ses cartes.
      </p>

      {status === 'ended' && conversation ? (
        <div className="voice-saved" role="status">
          <p>{state?.filing ? 'Appel terminé. L’agent range ce qu’il a appris dans la Maison, puis commit et push.' : 'Appel terminé et enregistré.'}</p>
          {onOpenConversation ? (
            <button type="button" className="voice-secondary" onClick={() => onOpenConversation(conversation.projectId, conversation.conversationId)}>
              Ouvrir la conversation
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="voice-controls">
        <select aria-label="Scénario" value={scenario} onChange={(event) => void chooseScenario(event.target.value as VoiceScenarioId)}>
          {(Object.keys(SCENARIO_LABELS) as VoiceScenarioId[]).map((id) => (
            <option key={id} value={id}>{SCENARIO_LABELS[id]}</option>
          ))}
        </select>
        {scenario === 'portrait' ? (
          <select
            className="voice-person"
            aria-label="Personne"
            value={differe.person ?? ''}
            disabled={people === null}
            onChange={(event) => changeDiffere({ person: event.target.value })}
          >
            {people === null ? <option value="">Chargement des fiches…</option> : null}
            {(people ?? []).map((person) => (
              <option key={person.slug} value={person.slug}>{person.link ? `${person.name} · ${person.link}` : person.name}</option>
            ))}
          </select>
        ) : null}
      </div>

      <div className="voice-controls voice-settings" aria-label="Réglages de la voix">
        <select aria-label="Voix" value={differe.voice} onChange={(event) => changeDiffere({ voice: event.target.value as DiffereOptions['voice'] })}>
          {VOICES.map((voice) => <option key={voice.id} value={voice.id}>{voice.label}</option>)}
        </select>
        <select
          aria-label="Fin de réplique"
          value={differe.silenceMs === null ? 'mot' : String(differe.silenceMs)}
          onChange={(event) => changeDiffere({ silenceMs: event.target.value === 'mot' ? null : Number(event.target.value) })}
        >
          {SILENCES.map((silence) => (
            <option key={silence.label} value={silence.ms === null ? 'mot' : String(silence.ms)}>{silence.label}</option>
          ))}
        </select>
        <label className="voice-codeword">
          <span>Mot de fin</span>
          <input type="text" value={differe.codeWord} placeholder="aucun" onChange={(event) => changeDiffere({ codeWord: event.target.value })} />
        </label>
        <label className="voice-headset">
          <input type="checkbox" checked={differe.headset} onChange={(event) => changeDiffere({ headset: event.target.checked })} />
          <span>Casque : parler coupe la voix</span>
        </label>
      </div>

      {peopleError && scenario === 'portrait' ? <p className="voice-error" role="alert">Fiches des proches : {peopleError}</p> : null}
      {state?.error ? <p className="voice-error" role="alert">{state.error}</p> : null}

      <footer className="voice-footer">
        <button type="button" className="voice-secondary" onClick={() => void handleClose()}>Annuler</button>
        <button type="button" className="voice-primary" disabled={missingPerson} onClick={() => void handleStart()}>
          Démarrer
        </button>
      </footer>
    </section>
  )
}
