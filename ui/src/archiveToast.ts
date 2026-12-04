import { setConversationArchived } from './api'
import { pushToast } from './toasts'
import type { Conversation } from './types'

export function pushArchiveToast(conversation: Conversation, undo: () => void) {
  pushToast({
    tone: 'ok',
    title: conversation.archived ? 'Conversation archivée' : 'Conversation désarchivée',
    detail: conversation.title,
    action: { label: 'Annuler', run: undo },
  })
}

export async function archiveWithUndo(
  conversation: Conversation,
  { onArchived, onRestored }: { onArchived: (archived: Conversation) => void; onRestored: (restored: Conversation) => void },
): Promise<void> {
  const archived = await setConversationArchived(conversation.id, true)
  onArchived(archived)
  pushArchiveToast(archived, () => {
    void setConversationArchived(conversation.id, false).then(onRestored).catch(() => {})
  })
}
