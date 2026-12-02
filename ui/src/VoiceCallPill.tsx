import { callConversationId, hangUp, isLive, showVoiceCall, useVoiceCall } from './voiceCall'
import { VoiceLevel } from './VoiceLevel'

export function VoiceCallPill({ shownConversationId }: { shownConversationId: string | null }) {
  const conversationId = useVoiceCall(callConversationId)
  const closing = useVoiceCall((call) => call.state?.status === 'closing')
  const level = useVoiceCall((call) => isLive(call) ? call.state?.microphone.level ?? 0 : 0)
  if (conversationId === null || conversationId === shownConversationId) return null

  return (
    <div className="voice-pill" role="region" aria-label="Appel vocal en cours">
      <VoiceLevel level={level} />
      <span className="voice-pill-label">{closing ? 'Fin de l’appel…' : 'Appel en cours'}</span>
      <button type="button" onClick={showVoiceCall}>Revenir</button>
      <button type="button" className="is-stop" disabled={closing} onClick={() => void hangUp()}>Raccrocher</button>
    </div>
  )
}
