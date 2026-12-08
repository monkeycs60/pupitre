import { createDiffereEngine, DIFFERE_DEFAULTS, type DiffereOptions } from './voiceDiffere'

export type VoiceEngineEvent =
  | { type: 'ready' }
  | { type: 'user-text'; text: string }
  | { type: 'assistant-text'; text: string }
  | { type: 'sent' }
  | { type: 'conversation'; projectId: string; conversationId: string }
  | { type: 'action'; tool: string }
  | { type: 'agents'; conversationIds: string[] }
  | { type: 'news'; title: string }
  | { type: 'phase'; phase: 'listening' | 'thinking' | 'speaking' }
  | { type: 'microphone'; silent: boolean; hearing: boolean; level: number }
  | { type: 'muted'; on: boolean }
  | { type: 'closed' }
  | { type: 'error'; message: string }

export interface VoiceEngine {
  start(): Promise<void>
  stop(): Promise<void>
  /** Envoie tout de suite ce qui a été dit. */
  flush(): void
  /** Coupe la voix en train de parler. */
  interrupt(): void
  /** Micro coupé : ce qu'il capte compte comme du silence, sauf le mot qui le rouvre ; la voix et les nouvelles continuent. */
  mute(on: boolean): void
  say(text: string): void
  configure(options: DiffereOptions): void
}

export type VoiceEngineFactory = (
  emit: (event: VoiceEngineEvent) => void,
  options?: DiffereOptions,
) => VoiceEngine

export const createVoiceEngine: VoiceEngineFactory = (emit, options = DIFFERE_DEFAULTS) =>
  createDiffereEngine(options, emit)
