import { createDiffereEngine, DIFFERE_DEFAULTS, type DiffereOptions } from './voiceDiffere'

export type VoiceScenarioId = 'films' | 'orchestration' | 'portrait'

export type VoiceEngineEvent =
  | { type: 'ready' }
  | { type: 'user-text'; text: string }
  | { type: 'assistant-text'; text: string }
  | { type: 'sent' }
  | { type: 'conversation'; projectId: string; conversationId: string }
  | { type: 'action'; tool: string }
  | { type: 'phase'; phase: 'listening' | 'thinking' | 'speaking' }
  | { type: 'microphone'; silent: boolean; hearing: boolean; level: number }
  | { type: 'closed' }
  | { type: 'error'; message: string }

export interface VoiceEngine {
  start(): Promise<void>
  stop(): Promise<void>
  /** Envoie tout de suite ce qui a été dit. */
  flush(): void
  /** Coupe la voix en train de parler. */
  interrupt(): void
}

export type VoiceEngineFactory = (
  scenario: VoiceScenarioId,
  emit: (event: VoiceEngineEvent) => void,
  options?: DiffereOptions,
) => VoiceEngine

export const createVoiceEngine: VoiceEngineFactory = (scenario, emit, options = DIFFERE_DEFAULTS) =>
  createDiffereEngine(scenario, options, emit)
