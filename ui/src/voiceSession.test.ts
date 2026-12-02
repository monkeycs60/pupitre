import { expect, test } from 'bun:test'
import type { VoiceEngine, VoiceEngineEvent } from './voiceEngines'
import { createVoiceController, voiceRunOf, type VoiceState } from './voiceSession'

function harness(startError: Error | null = null) {
  let clock = 1_000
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
  }
  const controller = createVoiceController({
    scenario: 'films',
    deps: {
      createEngine: (_scenario, onEvent) => {
        emit = onEvent
        return engine
      },
      now: () => clock,
    },
    onChange: (state) => states.push(state),
  })
  return {
    controller,
    emit: (event: VoiceEngineEvent) => emit(event),
    tick: (ms: number) => { clock += ms },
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

test('la conversation de l’appel est connue dès le premier tour', async () => {
  const h = harness()
  await h.controller.start()

  h.emit({ type: 'conversation', projectId: 'maison', conversationId: 'conv-1' })

  expect(h.last().conversation).toEqual({ projectId: 'maison', conversationId: 'conv-1' })
})

test('raccrocher après une réplique envoyée annonce le rangement et donne la ligne d’historique', async () => {
  const h = harness()
  await h.controller.start()
  h.emit({ type: 'cost', usd: 0 })
  h.emit({ type: 'user-text', text: ' Alien, huit.' })
  h.emit({ type: 'sent' })
  h.emit({ type: 'turn', latencyMs: 2_900 })
  h.tick(65_000)

  await h.controller.stop()

  expect(h.last().status).toBe('ended')
  expect(h.last().filing).toBe(true)
  expect(voiceRunOf(h.last())).toMatchObject({ engine: 'differe', scenario: 'films', durationS: 65, delegations: 1, medianAnswerMs: 2_900, costUsd: 0 })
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
