import { afterEach, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { createElement } from 'react'

if (typeof document === 'undefined') GlobalRegistrator.register()

const { act, cleanup, render, screen } = await import('@testing-library/react')
const { VoiceAgentCards } = await import('./VoiceAgentCards')
type VoiceAgent = import('./api').VoiceAgent

afterEach(() => cleanup())

test('une conversation en cours avant l’appel ne passe ni pour créée ni pour reprise par Noémie', async () => {
  const agent: VoiceAgent = { conversationId: 'a1', origin: 'followed', projectId: 'affilae', projectName: 'affilae-mono', title: 'Export CSV', state: 'question', tool: null, answer: 'Quel format ?', request: null, news: 4 }
  render(createElement(VoiceAgentCards, { callId: 'conv-1', onOpen: () => undefined, load: async () => [agent] }))
  await act(async () => { await Promise.resolve() })

  expect(screen.getByText('En cours avant l’appel')).toBeTruthy()
  expect(screen.queryByText('Reprise par Noémie')).toBeNull()
  expect(screen.queryByText('Créée par Noémie')).toBeNull()
})
