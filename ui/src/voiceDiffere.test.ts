import { describe, expect, test } from 'bun:test'
import {
  createDiffereEngine,
  speakableText,
  spokenChunks,
  withoutCodeWord,
  type DiffereDeps,
  type DiffereOptions,
} from './voiceDiffere'
import type { VoiceEngineEvent } from './voiceEngines'

const CHUNK = 1600

function voiced(): Int16Array {
  return Int16Array.from({ length: CHUNK }, (_, i) => (i % 2 === 0 ? 3000 : -3000))
}

function quiet(): Int16Array {
  return Int16Array.from({ length: CHUNK }, (_, i) => (i % 2 === 0 ? 10 : -10))
}

const tick = async () => {
  for (let i = 0; i < 8; i++) await new Promise((resolve) => setTimeout(resolve, 0))
}

type TurnInput = { conversationId: string | null; text: string; closing?: boolean }

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

function harness(options: Partial<DiffereOptions> = {}, said: string[] = []) {
  let clock = 0
  let feed: (pcm: Int16Array) => void = () => undefined
  const events: VoiceEngineEvent[] = []
  const turns: TurnInput[] = []
  const cancelled: string[] = []
  const spoken: string[] = []
  const pendingTurns: Array<ReturnType<typeof deferred<{ projectId: string; conversationId: string; text: string; cancelled: boolean }>>> = []
  let autoReply = true
  const transcripts = [...said]
  let speakImpl: DiffereDeps['speak'] = async (text) => {
    spoken.push(text)
    return { audio: 'UklGRg==', usd: 0 }
  }
  const deps: DiffereDeps = {
    openMicrophone: async () => ({ getTracks: () => [] }) as unknown as MediaStream,
    capture: async (_stream, onChunk) => {
      feed = onChunk
      return () => undefined
    },
    transcribe: async () => ({ text: transcripts.shift() ?? '' }),
    turn: async (input) => {
      turns.push(input)
      if (input.closing) return { projectId: 'maison', conversationId: 'conv-1', text: '', cancelled: false }
      if (input.conversationId === null) return { projectId: 'maison', conversationId: 'conv-1', text: 'Bonjour Clément, quel film ?', cancelled: false }
      if (autoReply) return { projectId: 'maison', conversationId: 'conv-1', text: `Réponse à « ${input.text} ».`, cancelled: false }
      const waiting = deferred<{ projectId: string; conversationId: string; text: string; cancelled: boolean }>()
      pendingTurns.push(waiting)
      return waiting.promise
    },
    cancel: async (conversationId) => { cancelled.push(conversationId) },
    speak: (text, voice) => speakImpl(text, voice),
    player: () => ({ play: async () => undefined, stop: () => undefined, close: () => undefined }),
    now: () => clock,
  }
  const engine = createDiffereEngine('films', { voice: 'phonon', silenceMs: 2000, codeWord: 'à toi', ...options }, (event) => events.push(event), deps)
  async function push(chunk: () => Int16Array, ms: number) {
    for (let elapsed = 0; elapsed < ms; elapsed += 100) {
      clock += 100
      feed(chunk())
      await tick()
    }
  }
  return {
    engine,
    events,
    turns,
    cancelled,
    spoken,
    pendingTurns,
    manualReplies: () => { autoReply = false },
    setSpeak: (impl: DiffereDeps['speak']) => { speakImpl = impl },
    talk: (ms: number) => push(voiced, ms),
    pause: (ms: number) => push(quiet, ms),
  }
}

describe('mot de fin', () => {
  test('retire le mot quand il termine la réplique, quelle que soit sa graphie', () => {
    expect(withoutCodeWord('Je lui mets huit. À toi.', 'à toi')).toBe('Je lui mets huit.')
    expect(withoutCodeWord('à toi', 'à toi')).toBe('')
    expect(withoutCodeWord('Pulp Fiction, un sur dix, atoi', 'à toi')).toBe('Pulp Fiction, un sur dix')
    expect(withoutCodeWord('Huit sur dix. À toi. À toi.', 'à toi')).toBe('Huit sur dix.')
  })

  test('ignore le mot au milieu de la phrase ou dans un autre mot', () => {
    expect(withoutCodeWord('Je te le donne à toi aussi', 'à toi')).toBeNull()
    expect(withoutCodeWord("c'est pour toi", 'à toi')).toBeNull()
    expect(withoutCodeWord('Bonjour', '')).toBeNull()
  })
})

describe('texte lu', () => {
  test('retire le markdown, les liens et un bloc TODO égaré', () => {
    expect(speakableText('**Eyes Wide Shut**, voir [la fiche](https://x.y).\n\n*TODO*\n1. Noter')).toBe('Eyes Wide Shut, voir la fiche.')
  })

  test('la première phrase part seule, les suivantes sont regroupées', () => {
    expect(spokenChunks('Très bien. Et 2001, tu lui mets combien sur dix ? Dis-moi tout. Et pourquoi.'))
      .toEqual(['Très bien.', 'Et 2001, tu lui mets combien sur dix ? Dis-moi tout. Et pourquoi.'])
    expect(spokenChunks('Tu as dit « Alien. ». Et ensuite ?')).toEqual(['Tu as dit « Alien. ».', 'Et ensuite ?'])
  })

  test('une première phrase longue est coupée à sa première virgule', () => {
    expect(spokenChunks('Huit sur dix pour Alien, c’est noté, et ce huis clos dans le vaisseau, je comprends très bien. Et Aliens ?'))
      .toEqual(['Huit sur dix pour Alien,', 'c’est noté, et ce huis clos dans le vaisseau, je comprends très bien.', 'Et Aliens ?'])
  })
})

describe('moteur différé', () => {
  test('la voix ouvre l’appel, puis la réplique part après le silence choisi', async () => {
    const h = harness({}, ['Je mets huit à Alien.'])
    await h.engine.start()
    expect(h.spoken).toEqual(['Bonjour Clément, quel film ?'])

    await h.talk(1500)
    await h.pause(1500)
    expect(h.turns).toHaveLength(1)
    await h.pause(800)

    expect(h.turns[1]).toEqual({ conversationId: 'conv-1', scenario: 'films', text: 'Je mets huit à Alien.' } as never)
    expect(h.spoken.at(-1)).toBe('Réponse à « Je mets huit à Alien. ».')
    expect(h.events.some((event) => event.type === 'turn')).toBe(true)
    expect(h.events.filter((event) => event.type === 'sent')).toHaveLength(1)
    expect(h.events.find((event) => event.type === 'conversation')).toEqual({ type: 'conversation', projectId: 'maison', conversationId: 'conv-1' })
  })

  test('le mot de fin envoie sans attendre le silence', async () => {
    const h = harness({ silenceMs: null }, ['Pulp Fiction, un sur dix. À toi.'])
    await h.engine.start()

    await h.talk(1500)
    await h.pause(900)

    expect(h.turns.at(-1)?.text).toBe('Pulp Fiction, un sur dix.')
  })

  test('sans mot ni silence, rien ne part', async () => {
    const h = harness({ silenceMs: null }, ['Je réfléchis encore'])
    await h.engine.start()

    await h.talk(1500)
    await h.pause(6000)

    expect(h.turns).toHaveLength(1)
  })

  test('reprendre la parole avant la réponse annule la demande et renvoie la phrase complète', async () => {
    const h = harness({}, ['Inception, je mets trois', 'parce que la narration est confuse.'])
    await h.engine.start()
    h.manualReplies()

    await h.talk(1500)
    await h.pause(2200)
    expect(h.turns.at(-1)?.text).toBe('Inception, je mets trois')

    await h.talk(800)
    expect(h.cancelled).toEqual(['conv-1'])
    h.pendingTurns[0]!.resolve({ projectId: 'maison', conversationId: 'conv-1', text: '', cancelled: true })
    await h.talk(700)
    await h.pause(2200)

    expect(h.turns.at(-1)?.text).toBe('Inception, je mets trois parce que la narration est confuse.')
  })

  test('une voix payante en échec bascule sur la voix locale', async () => {
    const h = harness({ voice: 'google' })
    const tried: string[] = []
    h.setSpeak(async (_text, voice) => {
      tried.push(voice)
      if (voice === 'google') throw new Error('quota dépassé (429)')
      return { audio: 'UklGRg==', usd: 0 }
    })

    await h.engine.start()

    expect(tried).toEqual(['google', 'phonon'])
    expect(h.events.some((event) => event.type === 'error' && event.message.includes('voix Phonon à la place'))).toBe(true)
    expect(h.events.filter((event) => event.type === 'assistant-audio')).toHaveLength(1)
  })

  test('raccrocher sans avoir parlé ne lance aucun rangement', async () => {
    const h = harness()
    await h.engine.start()

    await h.engine.stop()

    expect(h.turns.some((turn) => turn.closing)).toBe(false)
  })

  test('raccrocher fait ranger l’appel par le même agent', async () => {
    const h = harness({}, ['Alien, huit sur dix.'])
    await h.engine.start()
    await h.talk(1500)
    await h.pause(2500)

    await h.engine.stop()

    expect(h.turns.at(-1)).toEqual({ conversationId: 'conv-1', scenario: 'films', text: '', closing: true } as never)
    expect(h.events.at(-1)).toEqual({ type: 'closed' })
  })
})
