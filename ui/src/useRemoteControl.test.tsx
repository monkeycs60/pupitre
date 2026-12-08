import { afterEach, expect, mock, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { createElement } from 'react'
import type { Conversation } from './types'

if (typeof document === 'undefined') GlobalRegistrator.register()

const { cleanup, render, waitFor } = await import('@testing-library/react')
const { useRemoteControl } = await import('./useRemoteControl')

const defaultFetch = globalThis.fetch

afterEach(() => {
  cleanup()
  globalThis.fetch = defaultFetch
})

function Probe({ conversation }: { conversation: Conversation }) {
  const remote = useRemoteControl(conversation)
  return createElement('span', null, remote?.status.enabled ? 'suivie' : 'locale')
}

test('l’état du suivi se lit à l’ouverture puis après chaque tour terminé en direct, pas à chaque rendu', async () => {
  const reads: string[] = []
  globalThis.fetch = mock(async (input: RequestInfo | URL) => {
    reads.push(String(input))
    return Response.json({ enabled: false, url: null, live: false })
  }) as unknown as typeof fetch
  const conversation = { id: 'conv-suivi', provider: 'claude', remote_control: false } as Conversation

  const { rerender } = render(createElement(Probe, { conversation }))
  await waitFor(() => expect(reads).toHaveLength(1))
  rerender(createElement(Probe, { conversation: { ...conversation, answered_turn: 3 } }))
  window.dispatchEvent(new CustomEvent('pupitre:turn-complete', { detail: { conversationId: 'autre' } }))
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(reads).toHaveLength(1)

  window.dispatchEvent(new CustomEvent('pupitre:turn-complete', { detail: { conversationId: 'conv-suivi' } }))
  await waitFor(() => expect(reads).toHaveLength(2))
  expect(reads[0]).toBe('/api/conversations/conv-suivi/remote-control')
})
