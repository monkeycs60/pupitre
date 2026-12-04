import { afterEach, expect, mock, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { TriageProposal } from './types'

if (typeof document === 'undefined') GlobalRegistrator.register()

const { cleanup, fireEvent, render, screen } = await import('@testing-library/react')
const { TriageReviewDialog } = await import('./ConversationTriage')

afterEach(() => cleanup())

const proposal = (id: string, projectId: string, projectName: string, verdict: TriageProposal['verdict'] = 'done'): TriageProposal => ({
  conversationId: id,
  projectId,
  projectName,
  title: `Sujet ${id}`,
  lastActivityAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  verdict,
  reason: `Raison ${id}`,
})

test('la relecture range tout par défaut et garde ce que Clément décoche', () => {
  const onApply = mock((_archive: string[], _keep: string[]) => undefined)
  render(<TriageReviewDialog
    proposals={[proposal('a', 'p2', 'Vrac'), proposal('b', 'p1', 'Pupitre'), proposal('c', 'p1', 'Pupitre')]}
    projectId="p1"
    busy={false}
    onClose={() => undefined}
    onApply={onApply}
  />)

  expect([...document.querySelectorAll('.triage-group-header strong')].map((node) => node.textContent)).toEqual(['Pupitre', 'Vrac'])
  expect(screen.getByText('Raison b')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Ranger 3 et activer le tri' })).toBeTruthy()

  fireEvent.click(screen.getByRole('checkbox', { name: /Sujet c/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Ranger 2 et activer le tri' }))

  expect(onApply).toHaveBeenCalledWith(['a', 'b'], ['c'])
})

test('les conversations inactives depuis 30 jours se rangent d’une seule case par projet', () => {
  const onApply = mock((_archive: string[], _keep: string[]) => undefined)
  render(<TriageReviewDialog
    proposals={[proposal('a', 'p1', 'Pupitre'), proposal('old1', 'p1', 'Pupitre', 'stale'), proposal('old2', 'p1', 'Pupitre', 'stale')]}
    projectId="p1"
    busy={false}
    onClose={() => undefined}
    onApply={onApply}
  />)

  expect(document.querySelector('.triage-stale')?.hasAttribute('open')).toBe(false)
  expect(screen.getByText('2 sans activité depuis 30 jours')).toBeTruthy()
  expect(screen.queryByText('Raison old1')).toBeNull()

  fireEvent.click(screen.getByRole('checkbox', { name: 'Ranger les 2 conversations inactives de Pupitre' }))
  fireEvent.click(screen.getByRole('button', { name: 'Ranger 1 et activer le tri' }))

  expect(onApply).toHaveBeenCalledWith(['a'], ['old1', 'old2'])
})
