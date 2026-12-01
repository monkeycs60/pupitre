import {
  askJarvis,
  cancelConversation,
  getConversationEvents,
  getFleet,
  getJarvisJob,
  sendMessage,
} from './api'
import { startConversationInProject } from './jarvisActions'
import { createVoiceEngine } from './voiceEngines'
import type { VoiceControllerDeps, VoiceRun } from './voiceSession'

const RUNS_KEY = 'pupitre.voice.runs'
const RUNS_KEPT = 20

export const defaultVoiceDeps: VoiceControllerDeps = {
  createEngine: createVoiceEngine,
  askJarvis,
  getJarvisJob: (jobId) => getJarvisJob(jobId),
  getFleet: () => getFleet(),
  getConversationEvents: (conversationId) => getConversationEvents(conversationId),
  startConversation: (projectId, prompt) => startConversationInProject(projectId, prompt),
  sendMessage: (conversationId, message) => sendMessage(conversationId, { message }),
  cancelConversation,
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
