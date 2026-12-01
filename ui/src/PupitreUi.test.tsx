import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import Markdown from './Markdown'
import { TaskSelectionContext, TaskToggleContext } from './taskToggle'
import type { TaskAction } from './taskToggle'

const fence = (value: unknown) => `Voici.\n\n\`\`\`pupitre-ui\n${JSON.stringify(value)}\n\`\`\``

function renderWithComposer(source: string, scope = 'message-1') {
  const toggle = mock((_action: TaskAction, _checked: boolean) => {})
  render(
    <TaskToggleContext.Provider value={toggle}>
      <TaskSelectionContext.Provider value={[]}>
        <Markdown scope={scope}>{source}</Markdown>
      </TaskSelectionContext.Provider>
    </TaskToggleContext.Provider>,
  )
  return toggle
}

beforeEach(() => {
  localStorage.clear()
  window.matchMedia = ((query: string) => ({
    matches: query.includes('reduce'),
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia
})

afterEach(cleanup)

describe('bloc pupitre-ui', () => {
  test('un choix simple envoie l’option cliquée, puis la remplace par la suivante', () => {
    const toggle = renderWithComposer(fence({
      type: 'choice',
      question: 'Quelle base ?',
      options: [{ label: 'PostgreSQL', recommended: true, score: 8 }, { label: 'SQLite' }],
    }))

    expect(document.querySelector('pre')).toBeNull()
    expect(screen.getByText('Recommandé')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: /PostgreSQL/u }))
    fireEvent.click(screen.getByRole('button', { name: /SQLite/u }))

    const calls = toggle.mock.calls.map(([action, checked]) => [action.label, checked, action.kind])
    expect(calls).toEqual([
      ['Choix « Quelle base ? » : PostgreSQL', true, 'ui'],
      ['Choix « Quelle base ? » : SQLite', true, 'ui'],
    ])
    expect(screen.getByRole('button', { name: /SQLite/u }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: /PostgreSQL/u }).getAttribute('aria-pressed')).toBe('false')
  })

  test('un choix multiple cumule, et décocher tout retire la réponse du message', () => {
    const toggle = renderWithComposer(fence({ type: 'choice', question: 'Q', multiple: true, options: ['A', 'B'] }))
    fireEvent.click(screen.getByRole('button', { name: 'A' }))
    fireEvent.click(screen.getByRole('button', { name: 'B' }))
    fireEvent.click(screen.getByRole('button', { name: 'A' }))
    fireEvent.click(screen.getByRole('button', { name: 'B' }))

    expect(toggle.mock.calls.map(([action, checked]) => [action.label, checked])).toEqual([
      ['Choix « Q » : A', true],
      ['Choix « Q » : A · B', true],
      ['Choix « Q » : B', true],
      ['', false],
    ])
  })

  test('deux clics dans la même image cumulent leurs choix', () => {
    const toggle = renderWithComposer(fence({ type: 'choice', question: 'Q', multiple: true, options: ['A', 'B'] }))
    act(() => {
      screen.getByRole('button', { name: 'A' }).click()
      screen.getByRole('button', { name: 'B' }).click()
    })
    expect(toggle.mock.calls.at(-1)?.[0].label).toBe('Choix « Q » : A · B')
  })

  test('le tri de cartes n’écrit dans le message qu’une fois le paquet fini', () => {
    const toggle = renderWithComposer(fence({ type: 'swipe', title: 'Pistes', cards: ['Cache', 'Index', 'Refonte'] }))

    fireEvent.click(screen.getByRole('button', { name: 'Garder Cache' }))
    fireEvent.click(screen.getByRole('button', { name: 'Écarter Index' }))
    expect(toggle).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Garder Refonte' }))

    expect(toggle.mock.calls.map(([action]) => action.label))
      .toEqual(['Tri « Pistes » : gardées — Cache · Refonte ; écartées — Index'])
    fireEvent.click(screen.getByRole('button', { name: 'Index' }))
    expect(toggle.mock.calls.at(-1)?.[0].label)
      .toBe('Tri « Pistes » : gardées — Cache · Index · Refonte ; écartées — aucune')
  })

  test('les flèches du clavier trient la carte du dessus, retour arrière annule', () => {
    renderWithComposer(fence({ type: 'swipe', title: 'Pistes', cards: ['Cache', 'Index'] }))
    const deck = screen.getByRole('region', { name: 'Pistes' })

    fireEvent.keyDown(deck, { key: 'ArrowLeft' })
    expect(screen.getByRole('button', { name: 'Garder Index' })).toBeDefined()
    fireEvent.keyDown(deck, { key: 'Backspace' })
    expect(screen.getByRole('button', { name: 'Garder Cache' })).toBeDefined()
  })

  test('le tri survit au démontage du message par le fil virtualisé', () => {
    const source = fence({ type: 'swipe', title: 'Pistes', cards: ['Cache', 'Index'] })
    renderWithComposer(source)
    fireEvent.click(screen.getByRole('button', { name: 'Écarter Cache' }))
    cleanup()

    renderWithComposer(source)
    expect(screen.getByRole('button', { name: 'Garder Index' })).toBeDefined()
  })

  test('un histogramme dessine une colonne par valeur et bascule en tableau', () => {
    render(<Markdown>{fence({ type: 'chart', kind: 'bar', title: 'CA', labels: ['janv.', 'févr.', 'mars'], series: [{ name: 'CA', values: [12, 15, null] }] })}</Markdown>)

    expect(document.querySelectorAll('path.pui-bar')).toHaveLength(2)
    expect(document.querySelector('.pui-legend')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Tableau' }))
    expect([...document.querySelectorAll('.pui-chart-table tbody td')].map((cell) => cell.textContent))
      .toEqual(['12', '15', '—'])
  })

  test('deux séries ont une légende, et un donut regroupe au-delà de huit parts', () => {
    render(<Markdown>{fence({ type: 'chart', kind: 'line', title: 'T', labels: ['a', 'b'], series: [{ name: 'x', values: [1, 2] }, { name: 'y', values: [2, 1] }] })}</Markdown>)
    expect([...document.querySelectorAll('.pui-legend li')].map((item) => item.textContent)).toEqual(['x', 'y'])
    expect(document.querySelectorAll('path.pui-line')).toHaveLength(2)
    cleanup()

    const labels = Array.from({ length: 10 }, (_, index) => `p${index}`)
    render(<Markdown>{fence({ type: 'chart', kind: 'donut', title: 'Parts', labels, series: [{ name: 'n', values: labels.map((_, index) => index + 1) }] })}</Markdown>)
    expect(document.querySelectorAll('path.pui-slice')).toHaveLength(8)
    expect([...document.querySelectorAll('.pui-legend-label')].at(-1)?.textContent).toBe('Autres')
  })

  test('un bloc incomplet attend pendant l’écriture puis s’explique une fois la réponse finie', () => {
    const source = '```pupitre-ui\n{"type":"choice","options":['
    const { rerender } = render(<Markdown streaming>{source}</Markdown>)
    expect(screen.getByText('Composant en préparation…')).toBeDefined()

    rerender(<Markdown>{source}</Markdown>)
    expect(screen.getByText('Composant illisible')).toBeDefined()
    expect(screen.getByText(/JSON illisible/u)).toBeDefined()
  })

  test('hors d’une conversation, un choix reste cliquable sans rien envoyer', () => {
    render(<Markdown>{fence({ type: 'choice', question: 'Q', options: ['A', 'B'] })}</Markdown>)
    fireEvent.click(screen.getByRole('button', { name: 'A' }))
    expect(screen.getByRole('button', { name: 'A' }).getAttribute('aria-pressed')).toBe('true')
  })
})
