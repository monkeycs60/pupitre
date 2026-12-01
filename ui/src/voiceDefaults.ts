import {
  askJarvis,
  cancelConversation,
  getConversationEvents,
  getFleet,
  getJarvisJob,
  listProjects,
  sendMessage,
} from './api'
import { startConversationInProject } from './jarvisActions'
import { DIFFERE_DEFAULTS, type DiffereOptions } from './voiceDiffere'
import { createVoiceEngine } from './voiceEngines'
import { fullTranscript, type VoiceControllerDeps, type VoiceLine, type VoiceRun } from './voiceSession'

const RUNS_KEY = 'pupitre.voice.runs'
const RUNS_KEPT = 20
const TRANSCRIPT_KEY = 'pupitre.voice.lastTranscript'
const DIFFERE_KEY = 'pupitre.voice.differe'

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

async function recordInterview(prompt: string) {
  const maison = (await listProjects()).find((project) => /\/maison\/?$/.test(project.path))
  if (!maison) throw new Error('projet Maison introuvable dans Pupitre')
  const conversation = await startConversationInProject(maison.id, prompt)
  return { title: conversation.title }
}

export function saveLastTranscript(lines: VoiceLine[]) {
  if (lines.length === 0) return
  try {
    localStorage.setItem(TRANSCRIPT_KEY, JSON.stringify({ savedAt: new Date().toISOString(), text: fullTranscript(lines) }))
  } catch {
    return
  }
}

export const defaultVoiceDeps: VoiceControllerDeps = {
  createEngine: createVoiceEngine,
  askJarvis,
  getJarvisJob: (jobId) => getJarvisJob(jobId),
  getFleet: () => getFleet(),
  getConversationEvents: (conversationId) => getConversationEvents(conversationId),
  startConversation: (projectId, prompt) => startConversationInProject(projectId, prompt),
  sendMessage: (conversationId, message) => sendMessage(conversationId, { message }),
  cancelConversation,
  recordInterview,
}

export function readVoiceRuns(): VoiceRun[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(RUNS_KEY) ?? '[]') as unknown
    return Array.isArray(parsed) ? parsed as VoiceRun[] : []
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
