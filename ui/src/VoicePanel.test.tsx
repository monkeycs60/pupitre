import { afterEach, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { createElement } from 'react'

if (typeof document === 'undefined') GlobalRegistrator.register()

const { act, cleanup, fireEvent, render, screen } = await import('@testing-library/react')
const { VoicePanel } = await import('./VoicePanel')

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
  expect(screen.queryByRole('radio')).toBeNull()

  await act(async () => {
    fireEvent.change(screen.getByLabelText('Scénario'), { target: { value: 'portrait' } })
  })

  const person = screen.getByLabelText('Personne') as HTMLSelectElement
  expect([...person.options].map((option) => option.textContent)).toEqual([
    'Solenn Toupin · compagne de Clément',
    'Catherine Serizay · mère de Clément',
  ])
  expect(person.value).toBe('solenn-toupin')
  expect((screen.getByRole('button', { name: 'Parler' }) as HTMLButtonElement).disabled).toBe(false)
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

test('l’historique ne garde que les appels en différé', () => {
  localStorage.setItem('pupitre.voice.runs', JSON.stringify([
    { id: '1', engine: 'gpt-live', scenario: 'films', startedAt: '', durationS: 60, connectMs: 100, delegations: 3, medianAnswerMs: 2000, costUsd: 0.3 },
    { id: '2', engine: 'differe', scenario: 'portrait', startedAt: '', durationS: 222, connectMs: 100, delegations: 5, medianAnswerMs: 5800, costUsd: 0 },
  ]))
  render(createElement(VoicePanel, { open: true, onOpenChange: () => undefined }))

  const rows = screen.getAllByRole('row').slice(1).map((row) => row.textContent)
  expect(rows).toEqual(['Portrait d’un proche3 min 4255.8 s0 $'])
})
