import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, expect, mock, test } from 'bun:test'
import type { QuotaSnapshot } from './types'

if (typeof document === 'undefined') GlobalRegistrator.register()

const { cleanup, fireEvent, render, screen, waitFor } = await import('@testing-library/react')
const { QuotaBar, QuotaRings } = await import('./QuotaBar')

afterEach(cleanup)

function staleSnapshot(): QuotaSnapshot {
  return {
    claude: {
      provider: 'claude',
      windows: [{ label: 'seven_day', usedPercent: 37, resetsAt: null, windowDurationMins: 10_080 }],
      updatedAt: '2026-08-22T15:44:37.047Z',
    },
    codex: null,
    grok: null,
  }
}

function freshSnapshot(): QuotaSnapshot {
  return {
    claude: {
      provider: 'claude',
      windows: [{ label: 'seven_day', usedPercent: 92, resetsAt: null, windowDurationMins: 10_080 }],
      updatedAt: new Date().toISOString(),
    },
    codex: null,
    grok: null,
  }
}

test('un anneau périmé affiche son dernier relevé et relance la connexion au clic', async () => {
  const authenticate = mock(async () => staleSnapshot())
  const refresh = mock(async () => staleSnapshot())
  render(<QuotaRings snapshot={staleSnapshot()} providers={['claude']} onRefresh={refresh} onAuthenticate={authenticate} />)

  const ring = screen.getByRole('button', { name: /^Claude — données périmées/ })
  expect(ring.textContent).toBe('37')
  expect(ring.className).toContain('is-stale')
  expect(ring.getAttribute('aria-label')).toContain('reconnecter Claude')
  expect(screen.getByText('37 % au dernier relevé')).toBeTruthy()
  fireEvent.click(ring)

  await waitFor(() => expect(authenticate).toHaveBeenCalledWith('claude'))
  expect(refresh).not.toHaveBeenCalled()
})

test('un anneau à jour relève les quotas au clic et passe en alerte à 90 %', async () => {
  const refresh = mock(async () => freshSnapshot())
  render(<QuotaRings snapshot={freshSnapshot()} providers={['claude']} onRefresh={refresh} />)

  const ring = screen.getByRole('button', { name: /^Claude — 92 % utilisé/ })
  expect(ring.className).toContain('is-critical')
  expect(ring.style.getPropertyValue('--quota-used')).toBe('92%')
  fireEvent.click(ring)

  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
})

test('n’affiche que les providers choisis dans les réglages', () => {
  render(<QuotaRings snapshot={staleSnapshot()} providers={['codex', 'grok']} onRefresh={async () => staleSnapshot()} />)

  const names = [...document.querySelectorAll('.quota-ring-label strong')].map((node) => node.textContent)
  expect(names).toEqual(['Codex', 'Grok'])
})

test('le panneau Quotas n’affiche que les providers retenus dans les réglages', () => {
  const { container } = render(<QuotaBar snapshot={staleSnapshot()} providers={['claude', 'codex']} />)

  const names = [...container.querySelectorAll('.quota-provider-name')].map((node) => node.textContent ?? '')
  expect(names).toHaveLength(2)
  expect(names.some((name) => name.includes('Grok'))).toBe(false)
  expect(names.some((name) => name.includes('OpenCode'))).toBe(false)
})

test('affiche la raison d’une relève refusée sous le provider concerné', async () => {
  const reason = 'Claude limite la lecture de ses quotas : nouvel essai automatique dans 3 min.'
  render(<QuotaRings snapshot={freshSnapshot()} providers={['claude']} onRefresh={async () => { throw new Error(reason) }} />)

  fireEvent.click(screen.getByRole('button', { name: /^Claude — 92 % utilisé/ }))

  expect((await screen.findByRole('status')).textContent).toBe(reason)
  expect(screen.getByTitle(reason)).toBeTruthy()
})
