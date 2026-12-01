import { describe, expect, test } from 'bun:test'
import type { FleetItem, JarvisJob } from './types'
import { gptLiveCost, type VoiceEngine, type VoiceEngineEvent } from './voiceEngines'
import { createVoiceController, interviewPrompt, voiceRunOf, type VoiceControllerDeps, type VoiceState } from './voiceSession'

type Update = { delegationId: string | null; text: string; speak: boolean }

function harness(overrides: Partial<VoiceControllerDeps> = {}, scenario: 'films' | 'orchestration' = 'orchestration') {
  let clock = 1_000
  let emit: (event: VoiceEngineEvent) => void = () => undefined
  const updates: Update[] = []
  const questions: string[] = []
  const started: Array<{ projectId: string; prompt: string }> = []
  let fleet: FleetItem[] = []
  const engine: VoiceEngine = {
    async start() { emit({ type: 'ready' }) },
    update(delegationId, text, speak) { updates.push({ delegationId, text, speak }) },
    async stop() { emit({ type: 'closed' }) },
  }
  const job: JarvisJob = {
    id: 'job-1',
    status: 'done',
    steps: [],
    route: null,
    preview: [],
    answer: {
      text: 'Je lance un agent sur les films de Kubrick.',
      results: [],
      actions: [{ id: 'a1', label: 'Lancer', why: 'demandé', kind: 'new-conversation', projectId: 'maison', prompt: 'Trouve trois films de Kubrick', title: 'Films Kubrick', ticketKey: null }],
      durationMs: 1200,
    },
    error: null,
    startedAt: '',
    finishedAt: null,
  }
  const deps: VoiceControllerDeps = {
    createEngine: (_engine, _scenario, onEvent) => {
      emit = onEvent
      return engine
    },
    askJarvis: async (input) => {
      questions.push(input.question)
      clock += 2_000
      return { jobId: 'job-1' }
    },
    getJarvisJob: async () => job,
    getFleet: async () => fleet,
    getConversationEvents: async () => [
      { id: 1, type: 'text-final', text: 'Voici trois films : Barry Lyndon, Shining, Eyes Wide Shut.' },
    ],
    startConversation: async (projectId, prompt) => {
      started.push({ projectId, prompt })
      return { id: 'conv-1', title: 'Trouve trois films' }
    },
    sendMessage: async () => undefined,
    cancelConversation: async () => undefined,
    now: () => clock,
    wait: async () => undefined,
    ...overrides,
  }
  let state: VoiceState | null = null
  const controller = createVoiceController({ engine: 'gpt-live', scenario, projectId: 'maison', deps, onChange: (next) => { state = next } })
  return {
    controller,
    updates,
    questions,
    started,
    emit: (event: VoiceEngineEvent) => emit(event),
    tick: (ms: number) => { clock += ms },
    setFleet: (items: FleetItem[]) => { fleet = items },
    state: () => state!,
    job,
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('createVoiceController', () => {
  test('une délégation sans texte part avec la dernière phrase de Clément, lance l’agent et le dit', async () => {
    const h = harness()
    await h.controller.start()
    h.emit({ type: 'user-text', text: 'Lance un agent qui cherche ' })
    h.emit({ type: 'user-text', text: 'trois films de Kubrick.' })
    h.emit({ type: 'delegation', id: 'd1', request: null })
    await settle()

    expect(h.questions[0]).toContain('Demande vocale de Clément : Lance un agent qui cherche trois films de Kubrick.')
    expect(h.started).toEqual([{ projectId: 'maison', prompt: 'Trouve trois films de Kubrick' }])
    expect(h.updates).toEqual([{
      delegationId: 'd1',
      text: 'Je lance un agent sur les films de Kubrick.\nFait : agent « Films Kubrick » lancé.',
      speak: true,
    }])
    expect(h.state().agents).toMatchObject([{ conversationId: 'conv-1', title: 'Films Kubrick', status: 'running' }])
    expect(h.state().tasks[0]).toMatchObject({ status: 'done', actions: ['agent « Films Kubrick » lancé'] })
    expect(h.state().metrics.answerLatenciesMs).toEqual([2_000])
  })

  test('suit l’agent en silence pendant son tour puis annonce sa fin avec le début de sa réponse', async () => {
    const h = harness()
    await h.controller.start()
    h.emit({ type: 'delegation', id: 'd1', request: 'Lance un agent Kubrick' })
    await settle()
    h.updates.length = 0

    h.setFleet([{ id: 'f1', kind: 'turn', projectId: 'maison', projectName: 'Maison', conversationId: 'conv-1', title: 'Films', provider: 'claude', model: 'opus-5.5', startedAt: '', lastEvent: 'lit wiki/films.md' }])
    await h.controller.watchAgents()
    expect(h.updates).toEqual([{ delegationId: null, text: 'L’agent « Films Kubrick » travaille depuis 0 s. Dernière étape : lit wiki/films.md.', speak: false }])

    h.setFleet([])
    h.tick(5_000)
    await h.controller.watchAgents()
    expect(h.updates.at(-1)).toEqual({
      delegationId: null,
      text: 'L’agent « Films Kubrick » a terminé. Sa réponse : Voici trois films : Barry Lyndon, Shining, Eyes Wide Shut. Résume-la à Clément ; s’il lui pose une question, délègue sa réponse pour qu’elle soit transmise à cet agent.',
      speak: true,
    })
    expect(h.state().agents[0]!.status).toBe('done')
  })

  test('n’annonce pas la fin d’un agent qui n’est pas encore apparu dans la flotte', async () => {
    const h = harness()
    await h.controller.start()
    h.emit({ type: 'delegation', id: 'd1', request: 'Lance un agent Kubrick' })
    await settle()
    h.updates.length = 0

    h.tick(3_000)
    await h.controller.watchAgents()
    expect(h.updates).toEqual([])
    expect(h.state().agents[0]!.status).toBe('running')
  })

  test('dit l’échec quand Jarvis ne répond pas', async () => {
    const h = harness({ askJarvis: async () => { throw new Error('quota atteint') } })
    await h.controller.start()
    h.emit({ type: 'delegation', id: 'd1', request: 'Lance un agent' })
    await settle()

    expect(h.updates).toEqual([{ delegationId: 'd1', text: 'La demande n’a pas abouti : quota atteint.', speak: true }])
    expect(h.state().tasks[0]).toMatchObject({ status: 'error', answer: 'quota atteint' })
  })

  test('la session terminée donne une ligne de comparatif', async () => {
    const h = harness()
    await h.controller.start()
    h.tick(1_500)
    h.emit({ type: 'assistant-audio' })
    h.emit({ type: 'cost', usd: 0.04 })
    h.tick(48_500)
    await h.controller.stop()

    expect(voiceRunOf(h.state())).toEqual({
      id: '1000',
      engine: 'gpt-live',
      scenario: 'orchestration',
      startedAt: new Date(1000).toISOString(),
      durationS: 50,
      connectMs: 0,
      delegations: 0,
      medianAnswerMs: null,
      costUsd: 0.04,
    })
  })

  test('une note donnée en fragments part à Jarvis avec le titre dit plus haut', async () => {
    const h = harness()
    await h.controller.start()
    h.emit({ type: 'assistant-text', text: 'Est-ce qu’il y a un film que tout le monde adore mais que toi, tu n’aimes pas ?' })
    for (const [role, text] of [
      ['user', 'Bah... Pulp Fiction'], ['assistant', 'Ah.'], ['user', 'Je trouve ça'], ['assistant', 'D’accord.'],
      ['user', 'extrêmement mauvais'], ['assistant', 'Ah ouais'], ['user', 'nul'], ['assistant', 'Tu lui donnerais combien ?'],
      ['user', '1'], ['assistant', 'Ah ouais, d’accord. Qu’est-ce que tu n’aimes pas dans ce film ?'],
      ['user', 'Y a pas d’histoire.'], ['assistant', 'D’accord.'], ['user', 'C’est de la branlette intellectuelle'],
    ] as const) h.emit({ type: role === 'user' ? 'user-text' : 'assistant-text', text })
    h.emit({ type: 'delegation', id: 'd1', request: null })
    await settle()

    expect(h.questions[0]).toContain('Demande vocale de Clément : Y a pas d’histoire. C’est de la branlette intellectuelle')
    expect(h.questions[0]).toContain('Clément : Bah... Pulp Fiction')
    expect(h.questions[0]).toContain('n’écris jamais « c’est noté »')
  })

  test('une interview films confie sa transcription complète à un agent de la Maison en fin d’appel', async () => {
    const prompts: string[] = []
    const h = harness({ recordInterview: async (prompt) => { prompts.push(prompt); return { title: 'Ranger l’interview films' } } }, 'films')
    await h.controller.start()
    h.emit({ type: 'user-text', text: 'Eyes Wide Shut, 10 sur 10.' })
    h.emit({ type: 'assistant-text', text: 'Et Pulp Fiction ?' })
    h.emit({ type: 'user-text', text: '1 sur 10.' })
    await h.controller.stop()

    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toContain('wiki/films.md')
    expect(prompts[0]).toContain('Clément : Eyes Wide Shut, 10 sur 10.\nVoix : Et Pulp Fiction ?\nClément : 1 sur 10.')
    expect(h.state().record).toEqual({ status: 'done', detail: 'Agent « Ranger l’interview films » lancé dans la Maison pour ranger les notes.' })
  })

  test('ne confie rien quand l’appel n’est pas une interview films ou reste vide', async () => {
    const calls: string[] = []
    const recordInterview = async (prompt: string) => { calls.push(prompt); return { title: 'x' } }
    const pilot = harness({ recordInterview })
    await pilot.controller.start()
    pilot.emit({ type: 'user-text', text: 'Lance un agent.' })
    pilot.emit({ type: 'assistant-text', text: 'Je le lance.' })
    pilot.emit({ type: 'user-text', text: 'Merci.' })
    await pilot.controller.stop()
    const empty = harness({ recordInterview }, 'films')
    await empty.controller.start()
    empty.emit({ type: 'user-text', text: 'Bonjour.' })
    await empty.controller.stop()

    expect(calls).toEqual([])
    expect(interviewPrompt('Clément : test', new Date('2026-12-01T20:00:00Z'))).toContain('le 1 décembre 2026')
  })

  test('la veille de GPT-Live s’affiche et se facture au tarif réduit', async () => {
    const h = harness()
    await h.controller.start()
    h.emit({ type: 'standby', on: true })
    expect(h.state().standby).toBe(true)
    h.emit({ type: 'standby', on: false })
    expect(h.state().standby).toBe(false)
    expect(gptLiveCost({ active_seconds: 60, paused_seconds: 60, seconds: 120 })).toBeCloseTo(0.07, 6)
    expect(gptLiveCost({ seconds: 60 })).toBeCloseTo(0.05, 6)
    expect(gptLiveCost(undefined)).toBeNull()
  })
})
