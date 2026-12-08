import { expect, test } from 'bun:test'
import { reuseUnchanged, sameContent } from './reuseUnchanged'

test('rend le tableau précédent quand la liste rechargée est identique', () => {
  const previous = [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }]
  const reloaded = [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }]
  expect(reuseUnchanged(previous, reloaded)).toBe(previous)
})

test('garde les objets inchangés et prend les nouveaux pour ceux qui ont bougé', () => {
  const previous = [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }]
  const reloaded = [{ id: 'b', title: 'B2' }, { id: 'a', title: 'A' }, { id: 'c', title: 'C' }]
  const merged = reuseUnchanged(previous, reloaded)
  expect(merged).not.toBe(previous)
  expect(merged[0]).toBe(reloaded[0])
  expect(merged[1]).toBe(previous[0])
  expect(merged[2]).toBe(reloaded[2])
})

test('un réordonnancement seul donne un nouveau tableau aux mêmes objets', () => {
  const previous = [{ id: 'a' }, { id: 'b' }]
  const merged = reuseUnchanged(previous, [{ id: 'b' }, { id: 'a' }])
  expect(merged).not.toBe(previous)
  expect(merged[0]).toBe(previous[1])
  expect(merged[1]).toBe(previous[0])
})

test('sameContent garde la valeur précédente à contenu égal', () => {
  const previous = { a: 1, b: 2 }
  expect(sameContent(previous, { a: 1, b: 2 })).toBe(previous)
  const changed = { a: 1, b: 3 }
  expect(sameContent(previous, changed)).toBe(changed)
})
