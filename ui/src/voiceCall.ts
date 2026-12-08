import { useSyncExternalStore } from 'react'
import { track } from './analytics'
import { prepareVoiceCall } from './api'
import { defaultVoiceDeps, readDiffereOptions, rememberVoiceConversation, saveDiffereOptions } from './voiceDefaults'
import type { DiffereOptions } from './voiceDiffere'
import { createVoiceController, type VoiceController, type VoiceControllerDeps, type VoiceState } from './voiceSession'

export interface VoiceCall {
  setupOpen: boolean
  options: DiffereOptions
  state: VoiceState | null
}

type OpenConversation = (projectId: string, conversationId: string) => void

const listeners = new Set<() => void>()
let call: VoiceCall = { setupOpen: false, options: readDiffereOptions(), state: null }
let controller: VoiceController | null = null
let openConversation: OpenConversation | null = null

function update(patch: Partial<VoiceCall>) {
  call = { ...call, ...patch }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useVoiceCall<T>(select: (current: VoiceCall) => T): T {
  return useSyncExternalStore(subscribe, () => select(call))
}

export function isLive({ state }: VoiceCall): boolean {
  return state?.status === 'connecting' || state?.status === 'live' || state?.status === 'closing'
}

export function callConversationId(current: VoiceCall): string | null {
  return isLive(current) ? current.state?.conversation?.conversationId ?? null : null
}

export function isCalling(conversationId: string): boolean {
  return callConversationId(call) === conversationId
}

export function isCalledAgent(conversationId: string): boolean {
  return isLive(call) && call.state !== null && call.state.agentIds.includes(conversationId)
}

export function openVoiceSetup() {
  if (isLive(call)) {
    showVoiceCall()
    return
  }
  track('voice.open')
  update({ setupOpen: true, options: readDiffereOptions(), state: null })
  void prepareVoiceCall().catch(() => undefined)
}

export async function closeVoiceSetup() {
  update({ setupOpen: false })
  if (isLive(call)) await hangUp()
}

export async function startVoiceCall(onOpenConversation: OpenConversation, deps: VoiceControllerDeps = defaultVoiceDeps) {
  if (isLive(call)) return
  openConversation = onOpenConversation
  let shown: string | null = null
  controller = createVoiceController({
    deps,
    differe: call.options,
    onChange: (state) => {
      const conversation = state.conversation
      const opened = conversation !== null && conversation.conversationId !== shown
      update(opened ? { state, setupOpen: false } : { state })
      if (!opened) return
      shown = conversation.conversationId
      rememberVoiceConversation(conversation.conversationId)
      showVoiceCall()
    },
  })
  await controller.start()
}

export function showVoiceCall() {
  const conversation = call.state?.conversation
  if (conversation) openConversation?.(conversation.projectId, conversation.conversationId)
}

export function openVoiceAgent(projectId: string, conversationId: string) {
  openConversation?.(projectId, conversationId)
}

export async function hangUp() {
  await controller?.stop()
}

export function interruptVoice() {
  controller?.interrupt()
}

export function toggleMute() {
  controller?.mute(!call.state?.muted)
}

export function flushVoice() {
  controller?.flush()
}

export function sayInCall(text: string) {
  controller?.say(text)
}

export function changeVoiceOptions(patch: Partial<DiffereOptions>) {
  const options = { ...call.options, ...patch }
  saveDiffereOptions(options)
  controller?.configure(options)
  update({ options })
}
