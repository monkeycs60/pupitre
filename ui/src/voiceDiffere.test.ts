import { describe, expect, test } from 'bun:test'
import {
  createDiffereEngine,
  speakableText,
  spokenChunks,
  withoutCodeWord,
  type DiffereDeps,
  type DiffereOptions,
} from './voiceDiffere'
import type { VoiceTurnLine } from './api'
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

type Pending = { onLine: (line: VoiceTurnLine) => void; finish: () => void }

function harness(options: Partial<DiffereOptions> = {}, said: string[] = []) {
  let clock = 0
  let feed: (pcm: Int16Array) => void = () => undefined
  const events: VoiceEngineEvent[] = []
  const turns: TurnInput[] = []
  const cancelled: string[] = []
  const spoken: string[] = []
  const pending: Pending[] = []
  let stops = 0
  let holdPlayback = false
  let releasePlayback: (() => void) | null = null
  let autoReply = true
  const transcripts = [...said]
  let speakImpl: DiffereDeps['speak'] = async (text) => {
    spoken.push(text)
    return { audio: 'UklGRg==' }
  }
  const done: VoiceTurnLine = { type: 'done', cancelled: false, error: null }
  const deps: DiffereDeps = {
    openMicrophone: async () => ({ getTracks: () => [] }) as unknown as MediaStream,
    capture: async (_stream, onChunk) => {
      feed = onChunk
      return () => undefined
    },
    transcribe: async () => ({ text: transcripts.shift() ?? '' }),
    turn: async (input, onLine) => {
      turns.push(input)
      onLine({ type: 'conversation', projectId: 'maison', conversationId: 'conv-1' })
      if (input.closing) return onLine(done)
      if (input.conversationId === null) {
        onLine({ type: 'say', text: 'Bonjour Clément, quel film ?' })
        return onLine(done)
      }
      if (autoReply) {
        onLine({ type: 'say', text: 'Je regarde.' })
        onLine({ type: 'action', tool: 'mcp__vrac__add_items' })
        onLine({ type: 'say', text: `Réponse à « ${input.text} ».\n\n\`\`\`pupitre-ui\n{"kind":"cards"}\n\`\`\`` })
        return onLine(done)
      }
      await new Promise<void>((resolve) => pending.push({ onLine, finish: resolve }))
    },
    cancel: async (conversationId) => { cancelled.push(conversationId) },
    speak: (text, voice) => speakImpl(text, voice),
    player: () => ({
      play: () => holdPlayback ? new Promise<void>((resolve) => { releasePlayback = resolve }) : Promise.resolve(),
      stop: () => {
        stops += 1
        releasePlayback?.()
      },
      close: () => releasePlayback?.(),
    }),
    now: () => clock,
  }
  const engine = createDiffereEngine('films', { voice: 'phonon', silenceMs: 2000, codeWord: 'à toi', person: null, headset: false, ...options }, (event) => events.push(event), deps)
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
    pending,
    stops: () => stops,
    phases: () => events.filter((event) => event.type === 'phase').map((event) => event.phase),
    manualReplies: () => { autoReply = false },
    holdPlayback: () => { holdPlayback = true },
    setSpeak: (impl: DiffereDeps['speak']) => { speakImpl = impl },
    talk: (ms: number) => push(voiced, ms),
    pause: (ms: number) => push(quiet, ms),
    feed: push,
    microphone: () => events.filter((event) => event.type === 'microphone').at(-1),
    settle: tick,
    done,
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
  test('la voix ouvre l’appel, puis lit chaque texte de l’agent dès qu’il arrive, sans le bloc visuel', async () => {
    const h = harness({}, ['Je mets huit à Alien.'])
    await h.engine.start()
    expect(h.spoken).toEqual(['Bonjour Clément, quel film ?'])

    await h.talk(1500)
    await h.pause(1500)
    expect(h.turns).toHaveLength(1)
    await h.pause(800)

    expect(h.turns[1]).toEqual({ conversationId: 'conv-1', scenario: 'films', text: 'Je mets huit à Alien.', person: null } as never)
    expect(h.spoken.slice(1)).toEqual(['Je regarde.', 'Réponse à « Je mets huit à Alien. ».'])
    expect(h.events.filter((event) => event.type === 'sent')).toHaveLength(1)
    expect(h.events.find((event) => event.type === 'action')).toEqual({ type: 'action', tool: 'mcp__vrac__add_items' })
    expect(h.events.find((event) => event.type === 'conversation')).toEqual({ type: 'conversation', projectId: 'maison', conversationId: 'conv-1' })
    expect(h.phases().at(-1)).toBe('listening')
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
    h.pending[0]!.onLine({ type: 'say', text: 'Réponse trop tardive.' })
    h.pending[0]!.onLine({ type: 'done', cancelled: true, error: null })
    h.pending[0]!.finish()
    await h.talk(700)
    await h.pause(2200)

    expect(h.turns.at(-1)?.text).toBe('Inception, je mets trois parce que la narration est confuse.')
    expect(h.spoken).not.toContain('Réponse trop tardive.')
  })

  test('sans casque, le micro se tait pendant que la voix parle', async () => {
    const h = harness({}, ['Alien, huit.'])
    await h.engine.start()
    h.manualReplies()
    h.holdPlayback()
    await h.talk(1500)
    await h.pause(2200)
    h.pending[0]!.onLine({ type: 'say', text: 'Huit, noté.' })
    await h.settle()

    await h.talk(1500)

    expect(h.stops()).toBe(0)
    expect(h.phases().at(-1)).toBe('speaking')
  })

  test('avec un casque, parler pendant la voix la coupe et ouvre une nouvelle demande', async () => {
    const h = harness({ headset: true }, ['Alien, huit.', 'Attends, plutôt neuf.'])
    await h.engine.start()
    h.manualReplies()
    h.holdPlayback()
    await h.talk(1500)
    await h.pause(2200)
    h.pending[0]!.onLine({ type: 'say', text: 'Huit, noté. Et Aliens, le deuxième ?' })
    await h.settle()
    expect(h.phases().at(-1)).toBe('speaking')

    await h.talk(800)
    expect(h.stops()).toBe(1)
    expect(h.cancelled).toEqual(['conv-1'])
    h.pending[0]!.onLine({ type: 'done', cancelled: true, error: null })
    h.pending[0]!.finish()
    await h.talk(400)
    await h.pause(2200)

    expect(h.turns.at(-1)?.text).toBe('Attends, plutôt neuf.')
  })

  test('une voix payante en échec bascule sur la voix locale', async () => {
    const h = harness({ voice: 'google' })
    const tried: string[] = []
    h.setSpeak(async (_text, voice) => {
      tried.push(voice)
      if (voice === 'google') throw new Error('quota dépassé (429)')
      return { audio: 'UklGRg==' }
    })

    await h.engine.start()
    await h.settle()

    expect(tried).toEqual(['google', 'phonon'])
    expect(h.events.some((event) => event.type === 'error' && event.message.includes('voix Phonon à la place'))).toBe(true)
  })

  test('un micro qui n’envoie que des zéros est signalé, puis oublié dès qu’un son arrive', async () => {
    const h = harness()
    await h.engine.start()

    await h.feed(() => new Int16Array(CHUNK), 2500)
    expect(h.microphone()).toEqual({ type: 'microphone', silent: true, hearing: false, level: 0 })

    await h.talk(800)
    expect(h.microphone()).toMatchObject({ silent: false, hearing: true })
    await h.engine.stop()
  })

  test('un micro décalé en continu n’annule pas l’ouverture et laisse la fin de phrase partir', async () => {
    const h = harness({}, ['Bonjour.'])
    await h.engine.start()
    const offset = (chunk: () => Int16Array) => () => chunk().map((sample) => sample - 1860)

    await h.feed(offset(quiet), 2000)
    await h.feed(offset(voiced), 1500)
    await h.feed(offset(quiet), 2500)

    expect(h.cancelled).toEqual([])
    expect(h.turns.at(-1)?.text).toBe('Bonjour.')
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

    expect(h.turns.at(-1)).toEqual({ conversationId: 'conv-1', scenario: 'films', text: '', person: null, closing: true } as never)
    expect(h.events.at(-1)).toEqual({ type: 'closed' })
  })
})
