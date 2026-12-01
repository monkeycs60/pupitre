import { describe, expect, test } from 'bun:test'
import { choiceReply, niceScale, parseUi, swipeReply, toNumber } from './pupitreUiSpec'
import type { ChartSpec, ChoiceSpec, SwipeSpec } from './pupitreUiSpec'

function only<T>(source: string): T {
  const parsed = parseUi(source)
  if (!parsed.ok) throw new Error(parsed.error)
  expect(parsed.specs).toHaveLength(1)
  return parsed.specs[0] as T
}

describe('parseUi', () => {
  test('lit un choix et retire l’étoile du libellé en la gardant comme recommandation', () => {
    const spec = only<ChoiceSpec>(JSON.stringify({
      type: 'choice',
      question: 'Quelle base ?',
      options: ['★ PostgreSQL', { title: 'SQLite', description: 'Zéro serveur', score: '6/10' }],
    }))
    expect(spec.multiple).toBe(false)
    expect(spec.options.map((option) => [option.label, option.recommended, option.score, option.detail]))
      .toEqual([['PostgreSQL', true, null, null], ['SQLite', false, 6, 'Zéro serveur']])
  })

  test('refuse un choix à une seule option, avec une raison lisible', () => {
    expect(parseUi('{"type":"choice","options":["Seule"]}')).toEqual({
      ok: false,
      error: 'un choix demande au moins deux options',
    })
  })

  test('tolère une virgule finale, l’erreur la plus fréquente d’un modèle', () => {
    const spec = only<SwipeSpec>('{"type":"deck","title":"Pistes","cards":[{"title":"A"},{"title":"B"},],}')
    expect(spec.type).toBe('swipe')
    expect(spec.cards.map((card) => card.title)).toEqual(['A', 'B'])
  })

  test('donne deux identifiants distincts à deux cartes de même titre', () => {
    const spec = only<SwipeSpec>('{"type":"swipe","cards":["Idée","Idée"]}')
    expect(new Set(spec.cards.map((card) => card.id)).size).toBe(2)
  })

  test('accepte un graphique décrit par points {label, value}', () => {
    const spec = only<ChartSpec>('{"type":"chart","kind":"pie","title":"Sources","data":[{"label":"SEO","value":"1 200"},{"label":"Ads","value":300}]}')
    expect(spec.kind).toBe('donut')
    expect(spec.labels).toEqual(['SEO', 'Ads'])
    expect(spec.series).toEqual([{ name: 'Sources', values: [1200, 300] }])
  })

  test('aligne chaque série sur les libellés, les trous devenant null', () => {
    const spec = only<ChartSpec>('{"type":"chart","kind":"line","labels":["a","b","c"],"series":[{"name":"x","values":[1,"n/a"]}]}')
    expect(spec.series[0]!.values).toEqual([1, null, null])
  })

  test('rejette un type de graphique inconnu en listant ceux qui existent', () => {
    const parsed = parseUi('{"type":"chart","kind":"radar","series":[[1,2]]}')
    expect(parsed.ok).toBe(false)
    expect(!parsed.ok && parsed.error).toContain('bar, hbar, line, area ou donut')
  })

  test('rend plusieurs composants d’un même bloc', () => {
    const parsed = parseUi('[{"type":"stats","items":[{"label":"Tours","value":12,"delta":"-3"}]},{"type":"cards","items":["Une"]}]')
    expect(parsed.ok && parsed.specs.map((spec) => spec.type)).toEqual(['stats', 'cards'])
    expect(parsed.ok && parsed.specs[0]!.type === 'stats' && parsed.specs[0].items[0]!.trend).toBe('down')
  })

  test('signale un JSON tronqué au lieu de planter', () => {
    const parsed = parseUi('{"type":"choice","options":[')
    expect(parsed.ok).toBe(false)
    expect(!parsed.ok && parsed.error.startsWith('JSON illisible')).toBe(true)
  })

  test('n’accepte un lien de carte qu’en http(s)', () => {
    const parsed = parseUi('{"type":"cards","items":[{"title":"A","href":"javascript:alert(1)"},{"title":"B","url":"https://x.dev"}]}')
    expect(parsed.ok && parsed.specs[0]!.type === 'cards' && parsed.specs[0].items.map((item) => item.href))
      .toEqual([null, 'https://x.dev'])
  })
})

describe('réponses', () => {
  const choice = only<ChoiceSpec>('{"type":"choice","question":"Q","multiple":true,"options":["A","B","C"]}')
  const deck = only<SwipeSpec>('{"type":"swipe","title":"Pistes","cards":["A","B","C"]}')

  test('un choix multiple suit l’ordre des options, pas celui des clics', () => {
    expect(choiceReply(choice, ['C', 'A'])).toBe('Choix « Q » : A · C')
    expect(choiceReply(choice, [])).toBeNull()
  })

  test('un tri partiel dit combien de cartes restent', () => {
    expect(swipeReply(deck, { A: 'keep', B: 'drop' }))
      .toBe('Tri « Pistes » : gardées — A ; écartées — B ; 1 pas encore triée')
    expect(swipeReply(deck, { A: 'drop', B: 'drop', C: 'drop' }))
      .toBe('Tri « Pistes » : gardées — aucune ; écartées — A · B · C')
    expect(swipeReply(deck, {})).toBeNull()
  })
})

describe('chiffres', () => {
  test('lit les écritures françaises et abrégées', () => {
    expect(toNumber('1 234,5')).toBe(1234.5)
    expect(toNumber('12 %')).toBe(12)
    expect(toNumber('3.2k')).toBe(3200)
    expect(toNumber('n/a')).toBeNull()
  })

  test('l’échelle part de zéro et tombe sur des valeurs rondes', () => {
    expect(niceScale([12, 47, 33])).toEqual({ low: 0, high: 50, ticks: [0, 10, 20, 30, 40, 50] })
    expect(niceScale([-8, 15]).ticks).toEqual([-10, -5, 0, 5, 10, 15])
  })
})
