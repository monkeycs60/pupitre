import { listProjectConversations } from './api'
import type { Conversation } from './types'

export async function findProjectConversation(projectId: string, conversationId: string): Promise<Conversation | null> {
  for (const scope of ['active', 'archived'] as const) {
    const conversation = (await listProjectConversations(projectId, scope)).find((item) => item.id === conversationId)
    if (conversation) return conversation
  }
  return null
}
