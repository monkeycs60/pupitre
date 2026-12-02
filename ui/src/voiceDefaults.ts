import { DIFFERE_DEFAULTS, type DiffereOptions } from './voiceDiffere'
import { createVoiceEngine } from './voiceEngines'
import type { VoiceControllerDeps } from './voiceSession'

const DIFFERE_KEY = 'pupitre.voice.differe'

export const defaultVoiceDeps: VoiceControllerDeps = { createEngine: createVoiceEngine }

const voiceConversations = new Set<string>()

/** Les tours d'un appel vocal se suivent dans le panneau : leurs notifications le recouvriraient. */
export function rememberVoiceConversation(conversationId: string) {
  voiceConversations.add(conversationId)
}

export function isVoiceConversation(conversationId: string): boolean {
  return voiceConversations.has(conversationId)
}

export function readDiffereOptions(): DiffereOptions {
  try {
    const saved = JSON.parse(localStorage.getItem(DIFFERE_KEY) ?? '{}') as Partial<DiffereOptions>
    return {
      voice: saved.voice === 'piper' || saved.voice === 'google' ? saved.voice : DIFFERE_DEFAULTS.voice,
      silenceMs: saved.silenceMs === null || typeof saved.silenceMs === 'number' ? saved.silenceMs : DIFFERE_DEFAULTS.silenceMs,
      codeWord: typeof saved.codeWord === 'string' ? saved.codeWord : DIFFERE_DEFAULTS.codeWord,
      person: typeof saved.person === 'string' ? saved.person : DIFFERE_DEFAULTS.person,
      headset: saved.headset === true,
    }
  } catch {
    return DIFFERE_DEFAULTS
  }
}

export function saveDiffereOptions(options: DiffereOptions) {
  try {
    localStorage.setItem(DIFFERE_KEY, JSON.stringify(options))
  } catch {
    return
  }
}
