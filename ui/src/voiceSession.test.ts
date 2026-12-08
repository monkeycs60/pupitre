import { expect, test } from 'bun:test'
import type { VoiceEngine, VoiceEngineEvent } from './voiceEngines'
import { createVoiceController, toolActivity, type VoiceState } from './voiceSession'

function harness(startError: Error | null = null) {
  let emit: (event: VoiceEngineEvent) => void = () => undefined
  const states: VoiceState[] = []
  const engine: VoiceEngine = {
    async start() {
      if (startError) throw startError
      emit({ type: 'ready' })
    },
    async stop() { emit({ type: 'closed' }) },
    flush() {},
    interrupt() {},
    mute() {},
    say() {},
    configure() {},
  }
  const controller = createVoiceController({
    deps: {
      createEngine: (onEvent) => {
        emit = onEvent
        return engine
      },
    },
    onChange: (state) => states.push(state),
  })
  return {
    controller,
    emit: (event: VoiceEngineEvent) => emit(event),
    last: () => states.at(-1)!,
  }
}

test('une réplique envoyée est marquée, la suivante ouvre une nouvelle ligne', async () => {
  const h = harness()
  await h.controller.start()

  h.emit({ type: 'user-text', text: ' Alien, huit sur dix.' })
  h.emit({ type: 'user-text', text: ' À toi.' })
  h.emit({ type: 'sent' })
  h.emit({ type: 'assistant-text', text: 'Huit, noté.' })
  h.emit({ type: 'user-text', text: ' Blade Runner, sept.' })

  expect(h.last().lines).toEqual([
    { role: 'user', text: 'Alien, huit sur dix. À toi.', sent: true },
    { role: 'assistant', text: 'Huit, noté.' },
    { role: 'user', text: 'Blade Runner, sept.' },
  ])
})

test('le micro coupé par la voix se voit dans l’état de l’appel', async () => {
  const h = harness()
  await h.controller.start()

  h.emit({ type: 'muted', on: true })
  expect(h.last().muted).toBe(true)
  h.emit({ type: 'muted', on: false })
  expect(h.last().muted).toBe(false)
})

test('la conversation de l’appel est connue dès le premier tour', async () => {
  const h = harness()
  await h.controller.start()

  h.emit({ type: 'conversation', projectId: 'maison', conversationId: 'conv-1' })

  expect(h.last().conversation).toEqual({ projectId: 'maison', conversationId: 'conv-1' })
})

test('raccrocher après une réplique envoyée annonce le rangement', async () => {
  const h = harness()
  await h.controller.start()
  h.emit({ type: 'user-text', text: ' Alien, huit.' })
  h.emit({ type: 'sent' })

  await h.controller.stop()

  expect(h.last().status).toBe('ended')
  expect(h.last().filing).toBe(true)
})

test('l’action en cours de l’agent s’affiche, puis s’efface quand la voix rend la main', async () => {
  const h = harness()
  await h.controller.start()

  h.emit({ type: 'phase', phase: 'thinking' })
  h.emit({ type: 'action', tool: 'mcp__vrac__add_items' })
  expect(h.last().activity).toBe('met à jour Vrac')

  h.emit({ type: 'phase', phase: 'listening' })
  expect(h.last().activity).toBeNull()
})

test('les outils courants se disent en mots simples', () => {
  expect(toolActivity('Read')).toBe('lit la Maison')
  expect(toolActivity('mcp__pupitre__find_image')).toBe('cherche des images')
  expect(toolActivity('WebSearch')).toBe('cherche sur le web')
  expect(toolActivity('mcp__clickup__get_task')).toBe('utilise get_task')
  expect(toolActivity('mcp__pupitre__launch_agent')).toBe('lance un agent')
  expect(toolActivity('mcp__pupitre__message_agent')).toBe('répond à un agent')
})

test('raccrocher sans avoir rien envoyé n’annonce aucun rangement', async () => {
  const h = harness()
  await h.controller.start()

  await h.controller.stop()

  expect(h.last().filing).toBe(false)
})

test('un micro refusé met le panneau en erreur', async () => {
  const h = harness(new Error('Permission refusée'))

  await h.controller.start()

  expect(h.last().status).toBe('error')
  expect(h.last().error).toBe('Permission refusée')
})

test('annoncer un agent se voit dans la barre', async () => {
  const h = harness()
  await h.controller.start()

  h.emit({ type: 'news', title: 'Export CSV' })

  expect(h.last().activity).toBe('a des nouvelles de « Export CSV »')
})
