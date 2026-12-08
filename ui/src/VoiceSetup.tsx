import { useState } from 'react'
import { Icon } from './Icon'
import { closeVoiceSetup, isLive, startVoiceCall, useVoiceCall } from './voiceCall'
import { defaultVoiceDeps } from './voiceDefaults'
import type { VoiceControllerDeps } from './voiceSession'
import { VoiceSettings } from './VoiceSettings'

export function VoiceSetup({ onOpenConversation, deps = defaultVoiceDeps }: {
  onOpenConversation: (projectId: string, conversationId: string) => void
  deps?: VoiceControllerDeps
}) {
  const open = useVoiceCall((call) => call.setupOpen)
  const starting = useVoiceCall(isLive)
  const error = useVoiceCall((call) => call.state?.error ?? null)
  const [settings, setSettings] = useState(false)
  if (!open) return null

  return (
    <div className="voice-setup-area">
      <section className="voice-setup" role="dialog" aria-label="Démarrer un appel vocal">
        <div className="voice-row">
          <span className="voice-mic" aria-hidden="true"><Icon name="mic" size={15} /></span>
          <strong>{starting ? 'Démarrage de l’appel…' : 'Démarrer un appel vocal ?'}</strong>
          <button type="button" className="voice-quiet" aria-expanded={settings} onClick={() => setSettings(!settings)}>
            <Icon name="settings" size={14} />
            Voix
          </button>
          <button type="button" className="voice-secondary" onClick={() => void closeVoiceSetup()}>Annuler</button>
          <button type="button" className="voice-primary" disabled={starting} onClick={() => void startVoiceCall(onOpenConversation, deps)}>
            Démarrer
          </button>
        </div>
        {settings ? <VoiceSettings /> : null}
        {error ? <p className="voice-error" role="alert">{error}</p> : null}
      </section>
    </div>
  )
}
