import { describe, expect, test } from 'bun:test'
import {
  beforeMuteWord,
  CHIME_LEAD_SAMPLES,
  chimePcm,
  createDiffereEngine,
  heardStopWord,
  heardUnmute,
  VOICE_TURN_FALLBACK,
  speakableText,
  spokenChunks,
  withoutCodeWord,
  type DiffereDeps,
  type DiffereOptions,
} from './voiceDiffere'
import type { VoiceAgent, VoiceTurnLine } from './api'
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

type TurnInput = { conversationId: string | null; text: string; news?: string; closing?: boolean }

type Pending = { onLine: (line: VoiceTurnLine) => void; finish: () => void }

function harness(options: Partial<DiffereOptions> = {}, said: string[] = []) {
  let clock = 0
  let feed: (pcm: Int16Array) => void = () => undefined
  const events: VoiceEngineEvent[] = []
  const turns: TurnInput[] = []
  const cancelled: string[] = []
  const spoken: string[] = []
  const chimes: string[] = []
  const pending: Pending[] = []
  let stops = 0
  let holdPlayback = false
  let releasePlayback: (() => void) | null = null
  let autoReply = true
  let failedRequests = 0
  let agents: VoiceAgent[] = []
  let turnFailure: Error | null = null
  let truncate = false
  let stalled = false
  let transcribed = 0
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
    transcribe: async () => {
      transcribed += 1
      return stalled ? new Promise<never>(() => undefined) : { text: transcripts.shift() ?? '' }
    },
    turn: async (input, onLine) => {
      turns.push(input)
      if (failedRequests > 0) { failedRequests -= 1; throw new Error('réseau indisponible') }
      onLine({ type: 'conversation', projectId: 'maison', conversationId: 'conv-1' })
      if (input.closing) return onLine(done)
      if (input.conversationId === null) {
        onLine({ type: 'say', text: 'Bonjour Clément, quel film ?' })
        return onLine(done)
      }
      if (turnFailure) throw turnFailure
      if (truncate) return
      if (autoReply) {
        onLine({ type: 'say', text: 'Je regarde.' })
        onLine({ type: 'action', tool: 'mcp__vrac__add_items' })
        onLine({ type: 'say', text: `Réponse à « ${input.text} ».\n\n\`\`\`pupitre-ui\n{"kind":"cards"}\n\`\`\`` })
        return onLine(done)
      }
      await new Promise<void>((resolve) => pending.push({ onLine, finish: resolve }))
    },
    agents: async () => agents,
    cancel: async (conversationId) => { cancelled.push(conversationId) },
    speak: (text, voice) => speakImpl(text, voice),
    player: () => ({
      play: () => holdPlayback ? new Promise<void>((resolve) => { releasePlayback = resolve }) : Promise.resolve(),
      chime: (rising) => { chimes.push(rising ? 'montant' : 'descendant') },
      stop: () => {
        stops += 1
        releasePlayback?.()
      },
      close: () => releasePlayback?.(),
    }),
    now: () => clock,
  }
  const engine = createDiffereEngine({ voice: 'phonon', silenceMs: 2000, codeWord: 'à toi', headset: false, stopWordEnabled: false, stopWord: 'stop', muteWord: 'mute', ...options }, (event) => events.push(event), deps)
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
    chimes,
    pending,
    stops: () => stops,
    transcribed: () => transcribed,
    phases: () => events.filter((event) => event.type === 'phase').map((event) => event.phase),
    setAgents: (next: VoiceAgent[]) => { agents = next },
    failTurn: () => { turnFailure = new Error('connexion perdue') },
    truncateTurn: () => { truncate = true },
    stallTranscription: () => { stalled = true },
    manualReplies: () => { autoReply = false },
    failRequests: (count: number) => { failedRequests = count },
    holdPlayback: () => { holdPlayback = true },
    releasePlayback: () => { holdPlayback = false; releasePlayback?.() },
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

describe('mot d’arrêt', () => {
  test('compte quelle que soit sa graphie quand la voix ne le dit pas', () => {
    expect(heardStopWord('Huit, noté. Et Aliens, STOP !', 'stop', 'Huit, noté. Et Aliens, le deuxième ?')).toBe(true)
    expect(heardStopWord('Arrête-toi.', 'arrête toi', 'Je cherche le film.')).toBe(true)
  })

  test('l’écho de la voix seule ne compte pas', () => {
    expect(heardStopWord('Huit, noté. Et Aliens, le deuxième ?', 'stop', 'Huit, noté. Et Aliens, le deuxième ?')).toBe(false)
    expect(heardStopWord('Stoppe', 'stop', '')).toBe(false)
    expect(heardStopWord('stop', '', '')).toBe(false)
  })

  test('dit par la voix, il compte seulement entendu entre d’autres mots qu’elle', () => {
    const read = 'Dis stop pour me couper.'
    expect(heardStopWord('dis stop pour', 'stop', read)).toBe(false)
    expect(heardStopWord('stop pour me couper', 'stop', read)).toBe(false)
    expect(heardStopWord('Stop.', 'stop', read)).toBe(false)
    expect(heardStopWord('Dis stop pour me, stop, attends', 'stop', read)).toBe(true)
  })
})

describe('mot pour couper le micro', () => {
  test('compte où qu’il tombe et garde seulement ce qui le précède', () => {
    expect(beforeMuteWord('Alien, huit. Mute.', 'mute')).toBe('Alien, huit.')
    expect(beforeMuteWord('Mute, bon, je réfléchis', 'mute')).toBe('')
    expect(beforeMuteWord('Lance l’agent, mute, et ensuite', 'mute')).toBe('Lance l’agent')
    expect(beforeMuteWord('Coupe le micro.', 'coupe le micro')).toBe('')
  })

  test('ignore les mots qui le contiennent seulement', () => {
    expect(beforeMuteWord('Ça me muterait', 'mute')).toBeNull()
    expect(beforeMuteWord('Démute', 'mute')).toBeNull()
    expect(beforeMuteWord('mute', '')).toBeNull()
  })

  test('micro coupé, une phrase courte qui le contient le rouvre', () => {
    expect(heardUnmute('Mute.', 'mute')).toBe(true)
    expect(heardUnmute('Unmute', 'mute')).toBe(true)
    expect(heardUnmute('des mutes', 'mute')).toBe(true)
    expect(heardUnmute('Ok, démute.', 'mute')).toBe(true)
  })

  test('micro coupé, une réflexion à voix haute ne le rouvre pas', () => {
    expect(heardUnmute('Il faudrait tester le bouton mute demain', 'mute')).toBe(false)
    expect(heardUnmute('Alors voyons', 'mute')).toBe(false)
    expect(heardUnmute('', 'mute')).toBe(false)
    expect(heardUnmute('mute', '')).toBe(false)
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

    expect(h.turns[1]).toEqual({ conversationId: 'conv-1', text: 'Je mets huit à Alien.' })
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
    expect(h.cancelled).toEqual([])
    h.pending[0]!.onLine({ type: 'say', text: 'Réponse trop tardive.' })
    h.pending[0]!.onLine(h.done)
    h.pending[0]!.finish()
    await h.talk(700)
    await h.pause(2200)

    expect(h.cancelled).toEqual(['conv-1'])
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

  async function speakingWithoutHeadset(options: Partial<DiffereOptions>, said: string[], answer: string) {
    const h = harness(options, ['Alien, huit.', ...said])
    await h.engine.start()
    h.manualReplies()
    h.holdPlayback()
    await h.talk(1500)
    await h.pause(2200)
    h.pending[0]!.onLine({ type: 'say', text: answer })
    await h.settle()
    expect(h.phases().at(-1)).toBe('speaking')
    await h.talk(1500)
    await h.pause(800)
    return h
  }

  test('sans casque, le mot d’arrêt coupe la voix et le tour sans partir comme demande', async () => {
    const h = await speakingWithoutHeadset({ stopWordEnabled: true }, ['Huit noté, et Aliens, stop, attends.'], 'Huit, noté. Et Aliens, le deuxième ?')

    expect(h.stops()).toBe(1)
    expect(h.cancelled).toEqual(['conv-1'])
    expect(h.phases().at(-1)).toBe('listening')
    h.pending[0]!.onLine({ type: 'say', text: 'Trop tard.' })
    h.pending[0]!.onLine({ type: 'done', cancelled: true, error: null })
    h.pending[0]!.finish()
    await h.pause(4000)

    expect(h.spoken).not.toContain('Trop tard.')
    expect(h.spoken.filter((text) => text.includes('cru que tu parlais'))).toEqual([])
    expect(h.turns).toHaveLength(2)
    await h.engine.stop()
  })

  test('sans casque, la voix entendue dans le micro ne se coupe pas elle-même, même en disant le mot', async () => {
    const answer = 'Huit, noté. Dis stop pour me couper.'
    const h = await speakingWithoutHeadset({ stopWordEnabled: true }, [answer], answer)

    expect(h.stops()).toBe(0)
    expect(h.cancelled).toEqual([])
    expect(h.phases().at(-1)).toBe('speaking')
  })

  test.each([
    { label: 'case décochée', options: {} },
    { label: 'mot vide', options: { stopWordEnabled: true, stopWord: '' } },
  ])('sans mot d’arrêt ($label) ni casque, le micro reste ignoré pendant la voix', async ({ options }) => {
    const h = await speakingWithoutHeadset(options, ['Stop.'], 'Huit, noté.')

    expect(h.transcribed()).toBe(1)
    expect(h.stops()).toBe(0)
    expect(h.phases().at(-1)).toBe('speaking')
  })

  test('un mot d’arrêt transcrit après la fin du tour ne coupe rien', async () => {
    const h = harness({ stopWordEnabled: true }, ['Alien, huit.', 'Stop.'])
    await h.engine.start()
    h.manualReplies()
    h.holdPlayback()
    await h.talk(1500)
    await h.pause(2200)
    h.pending[0]!.onLine({ type: 'say', text: 'Huit, noté.' })
    h.pending[0]!.onLine(h.done)
    h.pending[0]!.finish()
    await h.settle()
    await h.talk(1500)
    h.releasePlayback()
    await h.pause(3000)

    expect(h.stops()).toBe(0)
    expect(h.cancelled).toEqual([])
    expect(h.phases().at(-1)).toBe('listening')
    expect(h.turns).toHaveLength(2)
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

    expect(h.turns.at(-1)).toEqual({ conversationId: 'conv-1', text: '', closing: true })
    expect(h.events.at(-1)).toEqual({ type: 'closed' })
  })

  const finished: VoiceAgent = { conversationId: 'agent-1', origin: 'created', projectId: 'p', projectName: 'Affilae', title: 'Export CSV', state: 'done', tool: null, answer: 'Corrigé.', request: null, news: 7 }

  test('un agent qui finit est annoncé quand Clément se tait, puis plus jamais', async () => {
    const h = harness()
    await h.engine.start()
    await h.settle()
    await h.pause(3000)
    expect(h.turns).toHaveLength(1)

    h.setAgents([finished])
    await h.pause(3000)
    h.setAgents([{ ...finished, news: null }])
    await h.pause(6000)

    expect(h.turns.slice(1)).toEqual([{ conversationId: 'conv-1', text: '', news: 'agent-1', newsEventId: 7 }])
    expect(h.events).toContainEqual({ type: 'agents', conversationIds: ['agent-1'] })
    expect(h.events).toContainEqual({ type: 'news', title: 'Export CSV' })
    expect(h.phases().at(-1)).toBe('listening')
  })

  test('un même événement encore présent dans le polling ne repart jamais en double', async () => {
    const h = harness()
    await h.engine.start()
    await h.settle()

    h.setAgents([finished])
    await h.pause(20_000)

    expect(h.turns.filter((turn) => turn.news)).toHaveLength(1)
  })

  test('une nouvelle reste en file jusqu’à la fin du flux et de toute la lecture audio', async () => {
    const h = harness()
    await h.engine.start()
    await h.settle()
    h.manualReplies()
    h.holdPlayback()
    h.engine.say('Continue la réponse à Clément')
    await h.settle()
    h.pending[0]!.onLine({ type: 'say', text: 'Voici la réponse attendue.' })
    h.setAgents([finished])
    await h.pause(3000)
    expect(h.turns.filter((turn) => turn.news)).toHaveLength(0)
    h.pending[0]!.onLine(h.done)
    await h.pause(3000)
    expect(h.turns.filter((turn) => turn.news)).toHaveLength(0)
    h.releasePlayback()
    await h.settle()
    await h.pause(3000)
    // Le flux HTTP peut finir après son marqueur done.
    expect(h.turns.filter((turn) => turn.news)).toHaveLength(0)
    expect(h.events.filter((event) => event.type === 'news')).toHaveLength(0)
    h.pending[0]!.finish()
    await h.settle()
    await h.pause(3000)
    expect(h.turns.filter((turn) => turn.news)).toHaveLength(1)
    expect(h.cancelled).toEqual([])
    expect(h.stops()).toBe(0)
    h.pending[1]!.onLine({ type: 'say', text: 'Nouvelle reçue.' })
    h.pending[1]!.onLine(h.done)
    h.pending[1]!.finish()
    await h.settle()
    await h.engine.stop()
  })

  test('un nouvel événement du même agent est livré une fois après le précédent', async () => {
    const h = harness()
    await h.engine.start()
    await h.settle()
    h.setAgents([finished])
    await h.pause(6000)
    h.setAgents([{ ...finished, news: 8 }])
    await h.pause(6000)
    expect(h.turns.filter((turn) => turn.news)).toHaveLength(2)
    expect(h.cancelled).toEqual([])
    await h.engine.stop()
  })

  test('une nouvelle déjà livrée ignorée par le serveur ne produit aucun repli vocal', async () => {
    const h = harness()
    await h.engine.start()
    await h.settle()
    h.manualReplies()
    h.setAgents([finished])
    await h.pause(3000)
    h.pending[0]!.onLine({ ...h.done, skipped: true })
    h.pending[0]!.finish()
    await h.settle()
    await h.pause(6000)
    expect(h.turns.filter((turn) => turn.news)).toHaveLength(1)
    expect(h.spoken).toEqual(['Bonjour Clément, quel film ?'])
    expect(h.phases().at(-1)).toBe('listening')
    await h.engine.stop()
  })

  test('une panne avant acceptation garde la nouvelle à livrer sans répéter une livraison acceptée', async () => {
    const h = harness()
    await h.engine.start()
    await h.settle()
    h.failRequests(1)
    h.setAgents([finished])
    await h.pause(12_000)
    expect(h.turns.filter((turn) => turn.news)).toHaveLength(2)
    expect(h.cancelled).toEqual([])
    expect(h.events.some((event) => event.type === 'assistant-text' && event.text === VOICE_TURN_FALLBACK)).toBe(false)
    await h.engine.stop()
  })

  test('une nouvelle attend que Clément ait fini de parler', async () => {
    const h = harness({ silenceMs: 5000 }, ['Attends.'])
    await h.engine.start()
    await h.settle()
    await h.talk(1500)
    h.setAgents([finished])

    await h.pause(3000)
    expect(h.turns.some((turn) => turn.news)).toBe(false)

    await h.pause(3000)
    expect(h.turns[1]?.text).toBe('Attends.')
    await h.pause(3000)
    expect(h.turns[2]?.news).toBe('agent-1')
  })

  test('reprendre la parole pendant une nouvelle la coupe', async () => {
    const h = harness({}, ['Stop.'])
    await h.engine.start()
    await h.settle()
    h.manualReplies()
    h.setAgents([finished])
    await h.pause(3000)
    expect(h.turns.at(-1)?.news).toBe('agent-1')

    await h.talk(800)
    await h.pause(1000)
    h.pending[0]?.finish()
    await h.settle()
    await h.pause(2500)

    expect(h.cancelled).toEqual(['conv-1'])
    expect(h.turns.at(-1)).toEqual({ conversationId: 'conv-1', text: 'Stop.' })
  })

  test('une phrase écrite part tout de suite et coupe la voix', async () => {
    const h = harness()
    await h.engine.start()
    await h.settle()
    h.holdPlayback()
    h.engine.say('Première question')
    await h.settle()
    expect(h.phases().at(-1)).toBe('speaking')

    h.engine.say('  Plutôt la seconde ')
    await h.settle()

    expect(h.stops()).toBe(1)
    expect(h.turns.slice(1).map((turn) => turn.text)).toEqual(['Première question', 'Plutôt la seconde'])
  })

  test('une phrase écrite pendant que l’agent réfléchit complète la demande', async () => {
    const h = harness()
    await h.engine.start()
    await h.settle()
    h.manualReplies()
    h.engine.say('Cherche un resto')
    await h.settle()

    h.engine.say('à Pessac')
    h.pending[0]?.finish()
    await h.settle()

    expect(h.cancelled).toEqual(['conv-1'])
    expect(h.turns.at(-1)?.text).toBe('Cherche un resto à Pessac')
  })

  test('changer la fin de réplique prend effet pendant l’appel', async () => {
    const h = harness({ silenceMs: null, codeWord: '' }, ['Bonjour.'])
    await h.engine.start()
    await h.settle()
    await h.talk(1500)
    await h.pause(4000)
    expect(h.turns).toHaveLength(1)

    h.engine.configure({ voice: 'piper', silenceMs: 2000, codeWord: '', headset: false, stopWordEnabled: false, stopWord: 'stop', muteWord: 'mute' })
    await h.pause(300)

    expect(h.turns.at(-1)?.text).toBe('Bonjour.')
  })

  test('muet, une longue prise de parole compte comme du silence : rien n’est transcrit ni envoyé, puis la parole reprend', async () => {
    const h = harness({}, ['Alien, huit.'])
    await h.engine.start()
    await h.settle()

    h.engine.mute(true)
    await h.talk(3000)
    await h.pause(3000)
    expect(h.transcribed()).toBe(0)
    expect(h.turns).toHaveLength(1)
    expect(h.events.filter((event) => event.type === 'microphone' && (event.hearing || event.level > 0))).toEqual([])

    h.engine.mute(false)
    await h.talk(1500)
    await h.pause(2500)
    expect(h.turns.at(-1)).toEqual({ conversationId: 'conv-1', text: 'Alien, huit.' })
  })

  test('dire le mot coupe le micro : ce qui précède part, la suite n’est ni montrée ni envoyée', async () => {
    const h = harness({}, ['Alien, huit. Mute, bon, voyons voir.', 'Je pense à autre chose.'])
    await h.engine.start()
    await h.settle()

    await h.talk(1500)
    await h.talk(1500)
    await h.pause(2500)

    expect(h.turns.at(-1)).toEqual({ conversationId: 'conv-1', text: 'Alien, huit.' })
    expect(h.events.filter((event) => event.type === 'user-text')).toEqual([{ type: 'user-text', text: ' Alien, huit.' }])
    expect(h.events.filter((event) => event.type === 'muted')).toEqual([{ type: 'muted', on: true }])
    expect(h.turns).toHaveLength(2)
  })

  test('muet par le mot, redire le mot seul rouvre le micro, une longue réflexion non', async () => {
    const h = harness({ silenceMs: null }, ['Alien, huit, mute.', 'Démute.', 'Et Aliens, sept. À toi.'])
    await h.engine.start()
    await h.settle()
    await h.talk(1500)
    await h.pause(1000)
    expect(h.turns.at(-1)?.text).toBe('Alien, huit')

    await h.talk(4000)
    await h.pause(1000)
    expect(h.transcribed()).toBe(1)

    await h.talk(600)
    await h.pause(1000)
    expect(h.events.filter((event) => event.type === 'muted')).toEqual([{ type: 'muted', on: true }, { type: 'muted', on: false }])
    expect(h.chimes).toEqual(['descendant', 'montant'])

    await h.talk(1500)
    await h.pause(1000)
    expect(h.turns.at(-1)?.text).toBe('Et Aliens, sept.')
  })

  test('le bouton Muet sonne aussi, une seule fois par changement', async () => {
    const h = harness()
    await h.engine.start()
    h.engine.mute(true)
    h.engine.mute(true)
    h.engine.mute(false)
    expect(h.chimes).toEqual(['descendant', 'montant'])
  })

  test('le mot dit pendant que l’agent travaille coupe le micro sans annuler son tour', async () => {
    const h = harness({}, ['Alien, huit.', 'Mute.'])
    await h.engine.start()
    h.manualReplies()
    await h.talk(1500)
    await h.pause(2200)
    expect(h.turns).toHaveLength(2)

    await h.talk(500)
    await h.pause(1000)
    h.pending[0]!.onLine({ type: 'say', text: 'Huit, noté.' })
    h.pending[0]!.onLine(h.done)
    h.pending[0]!.finish()
    await h.pause(3000)

    expect(h.events.filter((event) => event.type === 'muted')).toEqual([{ type: 'muted', on: true }])
    expect(h.cancelled).toEqual([])
    expect(h.spoken.at(-1)).toBe('Huit, noté.')
    expect(h.turns).toHaveLength(2)
  })

  test('muet, les nouvelles des agents sont annoncées et lues', async () => {
    const h = harness()
    await h.engine.start()
    await h.settle()
    h.engine.mute(true)

    h.setAgents([finished])
    await h.talk(3000)

    expect(h.turns.at(-1)).toEqual({ conversationId: 'conv-1', text: '', news: 'agent-1', newsEventId: 7 })
    expect(h.spoken.at(-1)).toBe('Réponse à « ».')
  })

  test('couper le micro en pleine phrase garde ce qui a été dit avant, envoyé après le silence', async () => {
    const h = harness({}, ['Alien, huit.'])
    await h.engine.start()
    await h.talk(1500)

    h.engine.mute(true)
    await h.talk(2500)

    expect(h.transcribed()).toBe(1)
    expect(h.turns.at(-1)?.text).toBe('Alien, huit.')
  })

  test('muet avec un casque, parler pendant la voix ne la coupe pas', async () => {
    const h = harness({ headset: true }, ['Alien, huit.', 'Bonjour à toi qui entres.'])
    await h.engine.start()
    h.manualReplies()
    h.holdPlayback()
    await h.talk(1500)
    await h.pause(2200)
    h.pending[0]!.onLine({ type: 'say', text: 'Huit, noté. Et Aliens, le deuxième ?' })
    await h.settle()

    h.engine.mute(true)
    await h.talk(1500)

    expect(h.stops()).toBe(0)
    expect(h.cancelled).toEqual([])
    expect(h.phases().at(-1)).toBe('speaking')
    expect(h.transcribed()).toBe(1)
  })

  test('muet sans casque, le mot d’arrêt ne coupe pas la voix', async () => {
    const h = harness({ stopWordEnabled: true }, ['Alien, huit.', 'Stop, attends.'])
    await h.engine.start()
    h.manualReplies()
    h.holdPlayback()
    await h.talk(1500)
    await h.pause(2200)
    h.pending[0]!.onLine({ type: 'say', text: 'Huit, noté. Et Aliens, le deuxième ?' })
    await h.settle()

    h.engine.mute(true)
    await h.talk(1500)
    await h.pause(800)

    expect(h.stops()).toBe(0)
    expect(h.events.filter((event) => event.type === 'muted')).toEqual([{ type: 'muted', on: true }])
    expect(h.phases().at(-1)).toBe('speaking')
  })

  async function whileSpeaking(said: string[], reply = 'Huit, noté. Et Aliens, le deuxième ?') {
    const h = harness({}, ['Alien, huit.', ...said])
    await h.engine.start()
    h.manualReplies()
    h.holdPlayback()
    await h.talk(1500)
    await h.pause(2200)
    h.pending[0]!.onLine({ type: 'say', text: reply })
    await h.settle()
    expect(h.phases().at(-1)).toBe('speaking')
    return h
  }

  test('sans casque, « mute » dit pendant la voix coupe le micro sans couper la voix', async () => {
    const h = await whileSpeaking(['Mute.'])

    await h.talk(600)
    await h.pause(800)

    expect(h.events.filter((event) => event.type === 'muted')).toEqual([{ type: 'muted', on: true }])
    expect(h.chimes).toEqual(['descendant'])
    expect(h.stops()).toBe(0)
    expect(h.cancelled).toEqual([])
    expect(h.phases().at(-1)).toBe('speaking')
  })

  test('sans casque, une longue phrase pendant la voix n’est pas transcrite', async () => {
    const h = await whileSpeaking(['Bon, je mute, voyons voir.'])

    await h.talk(3000)
    await h.pause(800)

    expect(h.transcribed()).toBe(1)
    expect(h.events.filter((event) => event.type === 'muted')).toEqual([])
  })

  test('sans casque, l’écho de la voix qui dit « mute » ne coupe pas le micro', async () => {
    const h = await whileSpeaking(['Mute.'], 'Dis mute pour couper ton micro.')

    await h.talk(600)
    await h.pause(800)

    expect(h.events.filter((event) => event.type === 'muted')).toEqual([])
  })

  test('muet sans casque, redire « mute » pendant la voix rouvre le micro', async () => {
    const h = await whileSpeaking(['Mute.'])
    h.engine.mute(true)
    await h.pause(300)

    await h.talk(600)
    await h.pause(800)

    expect(h.events.filter((event) => event.type === 'muted')).toEqual([{ type: 'muted', on: true }, { type: 'muted', on: false }])
    expect(h.stops()).toBe(0)
  })

  test('muet sans casque, l’écho de la voix qui dit « mute » ne rouvre pas le micro', async () => {
    const h = await whileSpeaking(['Mute.'], 'Redis mute quand tu veux revenir.')
    h.engine.mute(true)
    await h.pause(300)

    await h.talk(600)
    await h.pause(800)

    expect(h.events.filter((event) => event.type === 'muted')).toEqual([{ type: 'muted', on: true }])
  })
})


test.each([
  { type: 'done' as const, cancelled: false, error: null },
  { type: 'done' as const, cancelled: false, error: 'Bash terminé avec le code 137' },
])('un tour muet lit exactement un repli et revient à l’écoute : %j', async (done) => {
  const h = harness()
  await h.engine.start()
  await h.settle()
  h.manualReplies()
  h.engine.say('Vérifie')
  await h.settle()
  h.pending[0]!.onLine({ type: 'say', text: 'Je regarde.' })
  h.pending[0]!.onLine({ type: 'action', tool: 'Bash' })
  h.pending[0]!.onLine(done)
  h.pending[0]!.finish()
  await h.settle()
  expect(h.spoken.filter((text) => VOICE_TURN_FALLBACK.includes(text))).not.toHaveLength(0)
  expect(h.events.filter((event) => event.type === 'assistant-text' && event.text === VOICE_TURN_FALLBACK)).toHaveLength(1)
  expect(h.phases().at(-1)).toBe('listening')
  await h.engine.stop()
})

test.each(['network', 'truncated'] as const)('le repli couvre un flux interrompu : %s', async (failure) => {
  const h = harness()
  await h.engine.start()
  await h.settle()
  if (failure === 'network') h.failTurn()
  else h.truncateTurn()
  h.engine.say('Vérifie')
  await h.settle()
  expect(h.events.filter((event) => event.type === 'assistant-text' && event.text === VOICE_TURN_FALLBACK)).toHaveLength(1)
  expect(h.phases().at(-1)).toBe('listening')
  await h.engine.stop()
})

test('couper volontairement un tour ne lit aucun repli ni réponse tardive', async () => {
  const h = harness()
  await h.engine.start()
  await h.settle()
  h.manualReplies()
  h.holdPlayback()
  h.engine.say('Vérifie')
  await h.settle()
  h.pending[0]!.onLine({ type: 'say', text: 'Je regarde.' })
  await h.settle()
  h.engine.interrupt()
  h.pending[0]!.onLine({ type: 'action', tool: 'Bash' })
  h.pending[0]!.onLine({ type: 'say', text: 'Trop tard.' })
  h.pending[0]!.onLine({ type: 'done', cancelled: true, error: null })
  h.pending[0]!.finish()
  await h.settle()
  expect(h.events.some((event) => event.type === 'assistant-text' && (event.text === VOICE_TURN_FALLBACK || event.text === 'Trop tard.'))).toBe(false)
  await h.engine.stop()
})

const fallbacks = (events: VoiceEngineEvent[]) => events.filter((event) => event.type === 'assistant-text' && event.text === VOICE_TURN_FALLBACK)

async function working(options: Partial<DiffereOptions> = {}, said: string[] = []) {
  const h = harness(options, said)
  await h.engine.start()
  await h.settle()
  h.manualReplies()
  h.engine.say('Cherche les détails')
  await h.settle()
  h.pending[0]!.onLine({ type: 'say', text: 'Je cherche.' })
  h.pending[0]!.onLine({ type: 'action', tool: 'Bash' })
  await h.settle()
  await h.pause(500)
  return h
}

test.each([[200, []], [900, ['']]] as Array<[number, string[]]>)('un bruit de %i ms pendant une commande ne tue pas le tour et la réponse est lue', async (ms, said) => {
  const h = await working({}, said)
  await h.talk(ms)
  await h.pause(400)
  h.pending[0]!.onLine({ type: 'say', text: 'Voici le résultat.' })
  h.pending[0]!.onLine(h.done)
  h.pending[0]!.finish()
  await h.pause(3000)

  expect(h.cancelled).toEqual([])
  expect(h.spoken.at(-1)).toBe('Voici le résultat.')
  expect(fallbacks(h.events)).toEqual([])
  expect(h.phases().at(-1)).toBe('listening')
  expect(h.turns).toHaveLength(2)
  await h.engine.stop()
})

test('des mots dits pendant une commande coupent le tour, sans repli ni réponse tardive', async () => {
  const h = await working({}, ['Non, arrête.'])
  await h.talk(900)
  await h.pause(1000)
  expect(h.cancelled).toEqual(['conv-1'])
  h.pending[0]!.onLine({ type: 'say', text: 'Trop tard.' })
  h.pending[0]!.onLine({ type: 'done', cancelled: true, error: null })
  h.pending[0]!.finish()
  await h.pause(2500)

  expect(h.turns.at(-1)?.text).toBe('Non, arrête.')
  expect(h.spoken).not.toContain('Trop tard.')
  expect(fallbacks(h.events)).toEqual([])
  h.pending[1]!.onLine(h.done)
  h.pending[1]!.finish()
  await h.engine.stop()
})

test('une transcription qui ne répond pas ne retient pas la réponse', async () => {
  const h = await working()
  h.stallTranscription()
  await h.talk(900)
  h.pending[0]!.onLine({ type: 'say', text: 'Voici le résultat.' })
  h.pending[0]!.onLine(h.done)
  h.pending[0]!.finish()
  await h.pause(12_000)

  expect(h.spoken).toContain('Voici le résultat.')
  expect(h.cancelled).toEqual([])
  await h.engine.stop()
})

test('avec un casque, un bruit qui coupe la voix est suivi d’une proposition de reprendre', async () => {
  const h = await working({ headset: true })
  h.holdPlayback()
  h.pending[0]!.onLine({ type: 'say', text: 'Voici une longue réponse.' })
  await h.settle()
  expect(h.phases().at(-1)).toBe('speaking')
  await h.talk(200)
  await h.pause(500)
  expect(h.stops()).toBeGreaterThan(0)
  h.releasePlayback()
  h.pending[0]!.onLine({ type: 'done', cancelled: true, error: null })
  h.pending[0]!.finish()
  await h.pause(6000)

  expect(h.spoken.filter((text) => text.includes('cru que tu parlais'))).toHaveLength(1)
  expect(fallbacks(h.events)).toEqual([])
  expect(h.phases().at(-1)).toBe('listening')
  await h.engine.stop()
})

test('arrêter le tour depuis le fil reste silencieux', async () => {
  const h = await working()
  h.pending[0]!.onLine({ type: 'done', cancelled: true, error: null })
  h.pending[0]!.finish()
  await h.settle()
  expect(fallbacks(h.events)).toEqual([])
  expect(h.phases().at(-1)).toBe('listening')
  await h.engine.stop()
})

test('raccrocher pendant une commande ne lit ni n’affiche de repli', async () => {
  const h = await working()
  const stopping = h.engine.stop()
  h.pending[0]!.onLine({ type: 'done', cancelled: false, error: 'interrompu' })
  h.pending[0]!.finish()
  await stopping
  expect(fallbacks(h.events)).toEqual([])
})

test('une demande jamais partie est annoncée, puis complétée par « oui, réessaie »', async () => {
  const h = harness({}, ['Oui, réessaie.'])
  await h.engine.start()
  await h.settle()
  h.failRequests(1)
  h.engine.say('Vérifie le ticket')
  await h.settle()
  expect(fallbacks(h.events)).toHaveLength(1)
  expect(h.turns).toHaveLength(2)

  await h.pause(1000)
  await h.talk(900)
  await h.pause(3000)
  expect(h.turns.at(-1)?.text).toBe('Vérifie le ticket Oui, réessaie.')
  await h.engine.stop()
})

test('les deux notes du micro montent à la réouverture et descendent à la coupure', () => {
  const zeroCrossings = (pcm: Int16Array) => pcm.reduce((count, sample, i) => count + (i > 0 && (pcm[i - 1]! < 0) !== (sample < 0) ? 1 : 0), 0)
  const rising = chimePcm(true).subarray(CHIME_LEAD_SAMPLES)
  const half = rising.length / 2
  expect(zeroCrossings(rising.subarray(half))).toBeGreaterThan(zeroCrossings(rising.subarray(0, half)) * 1.4)
  const falling = chimePcm(false).subarray(CHIME_LEAD_SAMPLES)
  expect(zeroCrossings(falling.subarray(0, half))).toBeGreaterThan(zeroCrossings(falling.subarray(half)) * 1.4)
  const peak = Math.max(...rising.map(Math.abs))
  expect(peak / 0x7fff).toBeCloseTo(0.12, 2)
  expect(Math.abs(rising[half - 1]!) / 0x7fff).toBeLessThan(0.002)
})
