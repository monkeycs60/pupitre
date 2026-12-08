import { openExternal } from './externalLink'
import { Icon } from './Icon'
import type { RemoteControlStatus } from './api'
import type { RemoteControl } from './useRemoteControl'

export function RemoteControlButton({ remote }: { remote: RemoteControl }) {
  const { enabled } = remote.status
  return (
    <button
      type="button"
      className="header-icon-button remote-control-button"
      aria-pressed={enabled}
      aria-label="Suivre sur le téléphone"
      title={enabled
        ? 'Arrêter le suivi sur le téléphone'
        : 'Suivre sur le téléphone : la conversation apparaît dans l’app Claude (Remote Control)'}
      disabled={remote.pending}
      onClick={remote.toggle}
    >
      <Icon name="phone" size={16} />
    </button>
  )
}

function stateLabel(status: RemoteControlStatus, pending: boolean): { label: string; title: string; tone: 'live' | 'idle' | 'error' } {
  if (pending) return { label: 'connexion…', title: 'Inscription de la session sur claude.ai', tone: 'idle' }
  if (status.error) return { label: 'échec', title: status.error, tone: 'error' }
  if (status.live) {
    return {
      label: 'joignable',
      title: 'Ouvrir la session sur claude.ai. Elle reste joignable depuis l’app Claude tant que Pupitre tourne, jusqu’à 4 h sans activité.',
      tone: 'live',
    }
  }
  if (status.url === null) {
    return { label: 'au premier message', title: 'La session s’inscrit sur claude.ai au premier message envoyé.', tone: 'idle' }
  }
  return {
    label: 'hors ligne',
    title: 'Le process Claude est arrêté : la session redevient joignable au prochain message envoyé depuis Pupitre.',
    tone: 'idle',
  }
}

export function RemoteControlChip({ remote }: { remote: RemoteControl }) {
  if (!remote.status.enabled) return null
  const { label, title, tone } = stateLabel(remote.status, remote.pending)
  const url = remote.status.url
  const content = (
    <>
      <span className={`remote-control-dot remote-control-dot-${tone}`} aria-hidden="true" />
      <Icon name="phone" size={13} />
      Téléphone · {label}
    </>
  )
  if (url === null) {
    return <span className="conversation-meta-item remote-control-chip" title={title}>{content}</span>
  }
  return (
    <a
      className="conversation-meta-item remote-control-chip"
      href={url}
      title={title}
      onClick={(event) => {
        event.preventDefault()
        void openExternal(url)
      }}
    >
      {content}
    </a>
  )
}
