import { DIFFERE_DEFAULTS, type DiffereOptions } from './voiceDiffere'
import { createVoiceEngine } from './voiceEngines'
import type { VoiceControllerDeps, VoiceRun } from './voiceSession'

const RUNS_KEY = 'pupitre.voice.runs'
const RUNS_KEPT = 20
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

export function readVoiceRuns(): VoiceRun[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(RUNS_KEY) ?? '[]') as unknown
    return Array.isArray(parsed) ? (parsed as VoiceRun[]).filter((run) => run.engine === 'differe') : []
  } catch {
    return []
  }
}

export function saveVoiceRun(run: VoiceRun): VoiceRun[] {
  const runs = [run, ...readVoiceRuns().filter((entry) => entry.id !== run.id)].slice(0, RUNS_KEPT)
  try {
    localStorage.setItem(RUNS_KEY, JSON.stringify(runs))
  } catch {
    return runs
  }
  return runs
}
