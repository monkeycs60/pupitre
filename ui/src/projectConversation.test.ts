import { afterEach, expect, test } from 'bun:test'
import { findProjectConversation } from './projectConversation'

const defaultFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = defaultFetch
})

function stubScopes(scopes: Record<string, Array<{ id: string; archived: boolean }>>) {
  const requested: string[] = []
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const scope = new URL(String(input), 'http://localhost').searchParams.get('scope') ?? 'active'
    requested.push(scope)
    return new Response(JSON.stringify(scopes[scope] ?? []), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  return requested
}

test('une conversation archivée trouvée par Jarvis s’ouvre quand même', async () => {
  const requested = stubScopes({ active: [{ id: 'c1', archived: false }], archived: [{ id: 'c2', archived: true }] })
  const found = await findProjectConversation('p1', 'c2')
  expect(found?.id).toBe('c2')
  expect(found?.archived).toBe(true)
  expect(requested).toEqual(['active', 'archived'])
})

test('une conversation active ne déclenche pas la lecture des archives', async () => {
  const requested = stubScopes({ active: [{ id: 'c1', archived: false }] })
  expect((await findProjectConversation('p1', 'c1'))?.id).toBe('c1')
  expect(requested).toEqual(['active'])
})

test('une conversation introuvable rend null', async () => {
  stubScopes({})
  expect(await findProjectConversation('p1', 'absente')).toBeNull()
})
