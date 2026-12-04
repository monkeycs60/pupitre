import { createPortal } from 'react-dom'
import { hangUp } from './voiceCall'

export function VoiceHangUpConfirm({ onClose }: { onClose: () => void }) {
  return createPortal(
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={onClose}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose()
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
            onClose()
            void hangUp()
          }}
        >
          <p>Les agents lancés pendant l’appel continuent leur travail.</p>
          <footer>
            <button type="button" className="secondary-button" onClick={onClose} autoFocus>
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
