import { afterEach, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { createElement } from 'react'

if (typeof document === 'undefined') GlobalRegistrator.register()

const { act, cleanup, fireEvent, render, screen } = await import('@testing-library/react')
const { VoicePanel } = await import('./VoicePanel')
type VoiceEngineEvent = import('./voiceEngines').VoiceEngineEvent

afterEach(() => {
  cleanup()
  localStorage.clear()
})

const people = [
  { slug: 'solenn-toupin', name: 'Solenn Toupin', link: 'compagne de Clément' },
  { slug: 'catherine-serizay', name: 'Catherine Serizay', link: 'mère de Clément' },
]

function scenarioOptions() {
  return [...(screen.getByLabelText('Scénario') as HTMLSelectElement).options].map((option) => option.value)
}

test('le portrait choisit d’emblée le proche le plus documenté, sans recharger la liste', async () => {
  let calls = 0
  render(createElement(VoicePanel, {
    open: true,
    onOpenChange: () => undefined,
    listPeople: async () => {
      calls += 1
      return people
    },
  }))
  expect(scenarioOptions()).toEqual(['films', 'orchestration', 'portrait'])

  await act(async () => {
    fireEvent.change(screen.getByLabelText('Scénario'), { target: { value: 'portrait' } })
  })

  const person = screen.getByLabelText('Personne') as HTMLSelectElement
  expect([...person.options].map((option) => option.textContent)).toEqual([
    'Solenn Toupin · compagne de Clément',
    'Catherine Serizay · mère de Clément',
  ])
  expect(person.value).toBe('solenn-toupin')
  expect((screen.getByRole('button', { name: 'Démarrer' }) as HTMLButtonElement).disabled).toBe(false)
  expect(JSON.parse(localStorage.getItem('pupitre.voice.differe') ?? '{}').person).toBe('solenn-toupin')

  await act(async () => {
    fireEvent.change(screen.getByLabelText('Scénario'), { target: { value: 'films' } })
  })
  expect(screen.queryByLabelText('Personne')).toBeNull()
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Scénario'), { target: { value: 'portrait' } })
  })
  expect(calls).toBe(1)
})

test('démarrer bascule sur la barre d’appel et ouvre la conversation dans le fil', async () => {
  let emit: (event: VoiceEngineEvent) => void = () => undefined
  const opened: string[] = []
  render(createElement(VoicePanel, {
    open: true,
    onOpenChange: () => undefined,
    onOpenConversation: (projectId: string, conversationId: string) => opened.push(`${projectId}/${conversationId}`),
    deps: {
      createEngine: (_scenario, onEvent) => {
        emit = onEvent
        return {
          async start() {
            onEvent({ type: 'ready' })
            onEvent({ type: 'conversation', projectId: 'maison', conversationId: 'conv-1' })
            onEvent({ type: 'phase', phase: 'listening' })
          },
          async stop() { onEvent({ type: 'closed' }) },
          flush() {},
          interrupt() {},
        }
      },
    },
  }))
  expect(screen.getByRole('dialog', { name: 'Démarrer un appel vocal' })).toBeTruthy()

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Démarrer' }))
  })

  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByRole('region', { name: 'Appel vocal en cours' })).toBeTruthy()
  expect(opened).toEqual(['maison/conv-1'])

  expect(screen.queryByRole('button', { name: 'Envoyer' })).toBeNull()
  expect(screen.getByRole('status').textContent).toBe('Parlez, je vous écoute')
  expect(screen.getByText('Votre phrase part toute seule après 2 s de silence.')).toBeTruthy()
  act(() => emit({ type: 'microphone', silent: false, hearing: true, level: 3 }))
  expect(screen.getByRole('status').textContent).toBe('Je vous entends')
  act(() => emit({ type: 'microphone', silent: true, hearing: false, level: 0 }))
  expect(screen.getByRole('alert').textContent).toContain('aucun son')
  act(() => emit({ type: 'microphone', silent: false, hearing: false, level: 0 }))
  expect(screen.queryByRole('alert')).toBeNull()

  act(() => emit({ type: 'user-text', text: ' Alien, huit sur dix' }))
  expect(screen.getByText('Alien, huit sur dix')).toBeTruthy()
  act(() => {
    emit({ type: 'sent' })
    emit({ type: 'phase', phase: 'thinking' })
  })
  expect(screen.getByRole('status').textContent).toBe('Envoyé · l’agent réfléchit…')
  expect(screen.queryByText('Alien, huit sur dix')).toBeNull()
})
