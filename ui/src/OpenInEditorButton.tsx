import { useState } from 'react'
import { track } from './analytics'
import { openConversationInEditor } from './api'
import { pushToast } from './toasts'
import { Icon } from './Icon'

export function OpenInEditorButton({ conversationId }: { conversationId: string }) {
  const [opening, setOpening] = useState(false)

  async function open() {
    track('header.vscode')
    setOpening(true)
    try {
      const { folders } = await openConversationInEditor(conversationId)
      pushToast({
        tone: 'ok',
        title: 'VS Code ouvert dans une nouvelle fenêtre',
        detail: folders
          .filter((folder) => folder.branch !== null)
          .map((folder) => `${folder.name} · ${folder.branch}`)
          .join(', '),
      })
    } catch (error) {
      pushToast({
        tone: 'danger',
        title: 'Ouverture de VS Code impossible',
        detail: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setOpening(false)
    }
  }

  return (
    // Icône seule, comme ses voisines de l'en-tête : le nom de l'éditeur vit
    // dans l'infobulle, pas dans un bouton plus large que les autres.
    <button
      type="button"
      className="header-icon-button editor-button"
      onClick={() => void open()}
      disabled={opening}
      title="Ouvrir le worktree de la conversation dans une nouvelle fenêtre VS Code"
      aria-label="Ouvrir dans VS Code"
    >
      <Icon name="code" size={16} />
    </button>
  )
}
