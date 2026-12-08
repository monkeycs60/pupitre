import { expect, test } from 'bun:test'
import { parseSlashDirective } from './slashDirective'

test('reconnaît /btw et /fork en tête de message, avec un texte sur plusieurs lignes', () => {
  expect(parseSlashDirective('/btw quel port ?')).toEqual({ kind: 'btw', text: 'quel port ?' })
  expect(parseSlashDirective('  /FORK ajoute les tests\net lance-les ')).toEqual({ kind: 'fork', text: 'ajoute les tests\net lance-les' })
  expect(parseSlashDirective('/fork')).toEqual({ kind: 'fork', text: '' })
})

test('laisse passer les autres messages', () => {
  expect(parseSlashDirective('/forkage du dépôt')).toBeNull()
  expect(parseSlashDirective('/btwx')).toBeNull()
  expect(parseSlashDirective('explique /fork')).toBeNull()
  expect(parseSlashDirective('/home/clement/fichier')).toBeNull()
})
