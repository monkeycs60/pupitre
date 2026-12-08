import { changeVoiceOptions, useVoiceCall } from './voiceCall'
import type { DiffereOptions } from './voiceDiffere'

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

export function VoiceSettings() {
  const options = useVoiceCall((call) => call.options)
  const stopWord = options.stopWord.trim()
  return (
    <div className="voice-settings" role="group" aria-label="Réglages de la voix">
      <select aria-label="Voix" value={options.voice} onChange={(event) => changeVoiceOptions({ voice: event.target.value as DiffereOptions['voice'] })}>
        {VOICES.map((voice) => <option key={voice.id} value={voice.id}>{voice.label}</option>)}
      </select>
      <select
        aria-label="Fin de réplique"
        value={options.silenceMs === null ? 'mot' : String(options.silenceMs)}
        onChange={(event) => changeVoiceOptions({ silenceMs: event.target.value === 'mot' ? null : Number(event.target.value) })}
      >
        {SILENCES.map((silence) => (
          <option key={silence.label} value={silence.ms === null ? 'mot' : String(silence.ms)}>{silence.label}</option>
        ))}
      </select>
      <label className="voice-codeword">
        <span>Mot de fin</span>
        <input type="text" value={options.codeWord} placeholder="aucun" onChange={(event) => changeVoiceOptions({ codeWord: event.target.value })} />
      </label>
      <label className="voice-codeword">
        <span>Mot pour couper le micro</span>
        <input type="text" value={options.muteWord} placeholder="aucun" onChange={(event) => changeVoiceOptions({ muteWord: event.target.value })} />
      </label>
      <div className="voice-toggles">
        <label className="voice-headset">
          <input type="checkbox" checked={options.headset} onChange={(event) => changeVoiceOptions({ headset: event.target.checked })} />
          <span>Casque : parler coupe la voix</span>
        </label>
        <label className="voice-headset">
          <input type="checkbox" checked={options.stopWordEnabled} onChange={(event) => changeVoiceOptions({ stopWordEnabled: event.target.checked })} />
          <span>{stopWord ? `Activer « ${stopWord} » pour interrompre l’agent` : 'Activer un mot pour interrompre l’agent'}</span>
        </label>
        {options.stopWordEnabled ? (
          <label className="voice-codeword">
            <span>Mot d’arrêt</span>
            <input type="text" value={options.stopWord} placeholder="aucun" onChange={(event) => changeVoiceOptions({ stopWord: event.target.value })} />
          </label>
        ) : null}
      </div>
    </div>
  )
}
