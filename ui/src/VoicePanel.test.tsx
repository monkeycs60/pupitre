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

test('le portrait n’existe qu’en mode Différé et choisit d’emblée le proche le plus documenté', async () => {
  let calls = 0
  render(createElement(VoicePanel, {
    open: true,
    onOpenChange: () => undefined,
    projectId: null,
    listPeople: async () => {
      calls += 1
      return people
    },
  }))
  expect(scenarioOptions()).toEqual(['films', 'orchestration'])

  fireEvent.click(screen.getByRole('radio', { name: 'Différé' }))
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
  expect((screen.getByRole('button', { name: 'Parler' }) as HTMLButtonElement).disabled).toBe(false)
  expect(JSON.parse(localStorage.getItem('pupitre.voice.differe') ?? '{}').person).toBe('solenn-toupin')

  fireEvent.click(screen.getByRole('radio', { name: 'GPT-Live-1.1' }))
  expect((screen.getByLabelText('Scénario') as HTMLSelectElement).value).toBe('films')
  expect(screen.queryByLabelText('Personne')).toBeNull()
  expect(calls).toBe(1)
})
