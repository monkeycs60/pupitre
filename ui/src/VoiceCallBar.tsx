import { useState, type FormEvent } from 'react'
import { Icon } from './Icon'
import { flushVoice, interruptVoice, openVoiceAgent, sayInCall, toggleMute, useVoiceCall } from './voiceCall'
import type { DiffereOptions } from './voiceDiffere'
import { VoiceAgentCards } from './VoiceAgentCards'
import { VoiceHangUpConfirm } from './VoiceHangUpConfirm'
import { VoiceLevel } from './VoiceLevel'
import { VoiceSettings } from './VoiceSettings'
import type { VoiceState } from './voiceSession'

function statusLabel(state: VoiceState): string {
  if (state.status === 'connecting') return 'Démarrage…'
  if (state.status === 'closing') return 'Fin de l’appel…'
  if (state.phase === 'speaking') return 'Noémie parle'
  if (state.phase === 'listening' || state.phase === null) {
    if (state.muted) return 'Micro coupé'
    if (state.microphone.silent) return 'Aucun son du micro'
    return state.microphone.hearing ? 'Je vous entends' : 'Parlez, je vous écoute'
  }
  if (state.microphone.hearing) return 'Je vous entends'
  if (state.activity) return `Noémie ${state.activity}…`
  return state.lines.some((line) => line.sent) ? 'Noémie réfléchit…' : 'Noémie prépare l’appel…'
}

function mutedHint(options: DiffereOptions): string {
  const word = options.muteWord.trim()
  return word ? `Noémie ne vous entend plus. Redites « ${word} » ou recliquez sur Muet pour lui parler.` : 'Noémie ne vous entend plus. Recliquez sur Muet pour lui parler.'
}

function sendHint(options: DiffereOptions): string {
  const word = options.codeWord.trim()
  if (options.silenceMs !== null) return `Votre phrase part toute seule après ${options.silenceMs / 1000} s de silence.`
  return word ? `Terminez par « ${word} » pour envoyer votre phrase.` : 'Cliquez sur Envoyer quand vous avez fini.'
}

function stopHint(options: DiffereOptions): string | null {
  const word = options.stopWord.trim()
  return word && options.stopWordEnabled && !options.headset ? `Dites « ${word} » pour couper la voix.` : null
}

export function VoiceCallBar() {
  const state = useVoiceCall((call) => call.state)
  const options = useVoiceCall((call) => call.options)
  const [settings, setSettings] = useState(false)
  const [draft, setDraft] = useState<string | null>(null)
  const [hangingUp, setHangingUp] = useState(false)
  if (state === null) return null

  const live = state.status === 'live'
  const last = state.lines.at(-1)
  const heard = last?.role === 'user' && !last.sent ? last.text : null
  const hint = state.muted ? mutedHint(options) : state.phase === 'listening' && !state.microphone.silent ? sendHint(options) : state.phase === 'speaking' ? stopHint(options) : null

  function handleWrite(event: FormEvent) {
    event.preventDefault()
    if (!draft?.trim()) return
    sayInCall(draft)
    setDraft(null)
  }

  return (
    <section className={`voice-call is-${state.phase ?? 'listening'}${state.muted ? ' is-muted' : ''}`} role="region" aria-label="Appel vocal en cours">
      <div className="voice-row">
        <span className="voice-mic" aria-hidden="true"><Icon name={state.muted ? 'mic-off' : 'mic'} size={15} /></span>
        <VoiceLevel level={state.microphone.level} />
        <span className="voice-status" role="status">{statusLabel(state)}</span>
        {live && state.phase === 'speaking' ? (
          <button type="button" className="voice-secondary" onClick={interruptVoice}>Couper la voix</button>
        ) : live && options.silenceMs === null ? (
          <button type="button" className="voice-secondary" disabled={state.phase !== 'listening'} onClick={flushVoice}>Envoyer</button>
        ) : null}
        <button
          type="button"
          className="voice-quiet voice-mute"
          aria-pressed={state.muted}
          title={state.muted ? 'Réactiver le micro' : 'Couper le micro sans raccrocher'}
          disabled={!live}
          onClick={toggleMute}
        >
          <Icon name={state.muted ? 'mic-off' : 'mic'} size={14} />
          Muet
        </button>
        <button type="button" className="voice-quiet" aria-expanded={settings} onClick={() => setSettings(!settings)}>
          <Icon name="settings" size={14} />
          Voix
        </button>
        <button type="button" className="voice-quiet" aria-expanded={draft !== null} onClick={() => setDraft(draft === null ? '' : null)}>
          <Icon name="text" size={14} />
          Écrire
        </button>
        <button type="button" className="voice-primary is-stop" disabled={state.status === 'closing'} onClick={() => setHangingUp(true)}>Raccrocher</button>
      </div>
      {heard ? <p className="voice-heard"><span>Vous</span>{heard}</p> : null}
      {(state.muted || !heard) && draft === null && hint ? <p className="voice-hint">{hint}</p> : null}
      {draft !== null ? (
        <form className="voice-write" onSubmit={handleWrite}>
          <input
            type="text"
            autoFocus
            aria-label="Écrire pendant l’appel"
            placeholder="La voix vous répondra"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Escape') setDraft(null) }}
          />
          <button type="submit" className="voice-secondary" disabled={!draft.trim() || !live}>Envoyer</button>
        </form>
      ) : null}
      {state.conversation && state.agentIds.length > 0 ? (
        <details className="voice-agent-panel">
          <summary>Conversations suivies ({state.agentIds.length})</summary>
          <VoiceAgentCards callId={state.conversation.conversationId} onOpen={openVoiceAgent} />
        </details>
      ) : null}
      {settings ? <VoiceSettings /> : null}
      {state.microphone.silent ? (
        <p className="voice-error" role="alert">
          Le micro n’envoie aucun son à Pupitre. Vérifiez qu’il n’est pas coupé, puis raccrochez et rappelez.
        </p>
      ) : null}
      {state.error ? <p className="voice-error" role="alert">{state.error}</p> : null}
      {hangingUp ? <VoiceHangUpConfirm onClose={() => setHangingUp(false)} /> : null}
    </section>
  )
}
