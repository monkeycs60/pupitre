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

const ORIGINS: Record<VoiceAgent['origin'], string> = {
  created: 'Créée par Noémie',
  resumed: 'Reprise par Noémie',
  followed: 'En cours avant l’appel',
}

function detail(agent: VoiceAgent): string | null {
  if (agent.answer !== null) return speakableText(agent.answer)
  return agent.request === null ? null : `Demande : ${speakableText(agent.request)}`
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
    <ul className="voice-agents" aria-label="Conversations suivies pendant l’appel">
      {agents.map((agent) => (
        <li key={agent.conversationId} className={`voice-agent is-${agent.state}`}>
          <div className="voice-agent-head">
            <strong title={agent.title}>{agent.title}</strong>
            <span className="voice-agent-state">{STATES[agent.state]}</span>
            <a className="voice-secondary" href={`?project=${encodeURIComponent(agent.projectId)}&conversation=${encodeURIComponent(agent.conversationId)}`} onClick={(event) => {
              if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
              event.preventDefault()
              onOpen(agent.projectId, agent.conversationId)
            }}>Ouvrir</a>
          </div>
          <div className="voice-agent-meta">
            <span className="voice-agent-project">{agent.projectName}</span>
            <span>{ORIGINS[agent.origin]}</span>
          </div>
          {agent.state === 'running' ? <p className="voice-agent-activity">{agent.tool ? `L’agent ${toolActivity(agent.tool, 'le projet')}…` : 'L’agent réfléchit…'}</p> : null}
          {detail(agent) ? <p>{detail(agent)}</p> : null}
        </li>
      ))}
    </ul>
  )
}
