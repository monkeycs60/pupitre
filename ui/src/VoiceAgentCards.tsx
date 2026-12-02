import { useState } from 'react'
import { listVoiceAgents, type VoiceAgent } from './api'
import { isCalling } from './voiceCall'
import { createVoiceAgentFeed, useVoiceAgentFeed } from './voiceAgentFeed'
import { speakableText } from './voiceDiffere'
import { toolActivity } from './voiceSession'

const STATES: Record<VoiceAgent['state'], string> = {
  running: 'Travaille',
  question: 'Attend une réponse',
  done: 'Terminé',
  error: 'En échec',
  stopped: 'Arrêté',
}

function detail(agent: VoiceAgent): string | null {
  if (agent.state === 'running') return agent.tool ? `L’agent ${toolActivity(agent.tool, 'le projet')}…` : 'L’agent réfléchit…'
  return agent.answer === null ? null : speakableText(agent.answer)
}

export function isVoiceProject(path: string): boolean {
  return /\/maison\/?$/.test(path)
}

export function VoiceAgentCards({ callId, onOpen, load = listVoiceAgents }: {
  callId: string
  onOpen: (projectId: string, conversationId: string) => void
  load?: (callId: string) => Promise<VoiceAgent[]>
}) {
  const [feed] = useState(() => createVoiceAgentFeed(callId, () => isCalling(callId), load))
  const agents = useVoiceAgentFeed(feed)
  if (agents.length === 0) return null

  return (
    <ul className="voice-agents" aria-label="Agents lancés pendant l’appel">
      {agents.map((agent) => (
        <li key={agent.conversationId} className={`voice-agent is-${agent.state}`}>
          <div className="voice-agent-head">
            <span className="voice-agent-project">{agent.projectName}</span>
            <strong>{agent.title}</strong>
            <span className="voice-agent-state">{STATES[agent.state]}</span>
            <button type="button" className="voice-secondary" onClick={() => onOpen(agent.projectId, agent.conversationId)}>Ouvrir</button>
          </div>
          {detail(agent) ? <p>{detail(agent)}</p> : null}
        </li>
      ))}
    </ul>
  )
}
