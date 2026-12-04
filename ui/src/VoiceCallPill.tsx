import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './Icon'
import { callConversationId, hangUp, isLive, showVoiceCall, useVoiceCall } from './voiceCall'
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
      {confirming ? (
        <HangUpConfirm
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false)
            void hangUp()
          }}
        />
      ) : null}
    </>
  )
}

function HangUpConfirm({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => void }) {
  return createPortal(
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={onCancel}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onCancel()
      }}
    >
      <section
        className="switch-modal voice-hangup-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="voice-hangup-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header>
          <h2 id="voice-hangup-title">Raccrocher l’appel ?</h2>
        </header>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            onConfirm()
          }}
        >
          <p>Les agents lancés pendant l’appel continuent leur travail.</p>
          <footer>
            <button type="button" className="secondary-button" onClick={onCancel} autoFocus>
              Annuler
            </button>
            <button type="submit" className="danger-button">
              Raccrocher
            </button>
          </footer>
        </form>
      </section>
    </div>,
    document.body,
  )
}
