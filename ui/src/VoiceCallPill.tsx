import { useState } from 'react'
import { Icon } from './Icon'
import { callConversationId, isLive, showVoiceCall, useVoiceCall } from './voiceCall'
import { VoiceHangUpConfirm } from './VoiceHangUpConfirm'
import { VoiceLevel } from './VoiceLevel'

export function VoiceCallPill({ shownConversationId }: { shownConversationId: string | null }) {
  const conversationId = useVoiceCall(callConversationId)
  const closing = useVoiceCall((call) => call.state?.status === 'closing')
  const muted = useVoiceCall((call) => call.state?.muted ?? false)
  const level = useVoiceCall((call) => isLive(call) ? call.state?.microphone.level ?? 0 : 0)
  const [confirming, setConfirming] = useState(false)
  if (conversationId === null || conversationId === shownConversationId) return null

  return (
    <>
      <div className={`voice-pill${muted ? ' is-muted' : ''}`} role="region" aria-label="Appel vocal en cours" onClick={showVoiceCall}>
        <button type="button" className="voice-pill-open" title="Revenir à l’appel">
          {muted ? <Icon name="mic-off" size={14} /> : <VoiceLevel level={level} />}
          <span className="voice-pill-label">{closing ? 'Fin de l’appel…' : muted ? 'Appel en cours, micro coupé' : 'Appel en cours'}</span>
        </button>
        <button
          type="button"
          className="voice-pill-hangup"
          aria-label="Raccrocher"
          title="Raccrocher"
          disabled={closing}
          onClick={(event) => {
            event.stopPropagation()
            setConfirming(true)
          }}
        >
          <Icon name="hang-up" size={14} />
        </button>
      </div>
      {confirming ? <VoiceHangUpConfirm onClose={() => setConfirming(false)} /> : null}
    </>
  )
}
