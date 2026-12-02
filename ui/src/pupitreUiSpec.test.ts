import { describe, expect, test } from 'bun:test'
import { choiceReply, niceScale, parseUi, toNumber } from './pupitreUiSpec'
import type { CardsSpec, ChartSpec, ChoiceSpec, CompareSpec, GallerySpec, ListSpec } from './pupitreUiSpec'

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
      .toEqual([['PostgreSQL', true, null, null], ['SQLite', false, { value: 6, max: 10 }, 'Zéro serveur']])
  })

  test('refuse un choix à une seule option, avec une raison lisible', () => {
    expect(parseUi('{"type":"choice","options":["Seule"]}')).toEqual({
      ok: false,
      error: 'un choix demande au moins deux options',
    })
  })

  test('tolère une virgule finale, l’erreur la plus fréquente d’un modèle', () => {
    const spec = only<ListSpec>('{"type":"list","items":[{"title":"A"},{"title":"B"},],}')
    expect(spec.items.map((item) => item.title)).toEqual(['A', 'B'])
  })

  test('donne deux identifiants distincts à deux options de même libellé', () => {
    const spec = only<ChoiceSpec>('{"type":"choice","options":["Idée","Idée"]}')
    expect(new Set(spec.options.map((option) => option.id)).size).toBe(2)
  })

  test('lit les notes sur toute échelle', () => {
    const spec = only<ChoiceSpec>('{"type":"choice","options":[{"label":"A","score":"4/5"},{"label":"B","score":"99 %"},{"label":"C","score":7.5}]}')
    expect(spec.options.map((option) => option.score)).toEqual([
      { value: 4, max: 5 }, { value: 99, max: 100 }, { value: 7.5, max: 10 },
    ])
  })

  test('une liste classée garde image, lien, méta et puces de chaque fiche', () => {
    const spec = only<ListSpec>(JSON.stringify({
      type: 'ranking',
      items: [{ title: 'Arma 3', year: '2013', cover: 'https://img.dev/a.jpg', url: 'https://store.dev/a', tags: 'Simulation · Mods', bullets: ['Antistasi'], links: [{ label: 'Explorer les mods', href: 'https://mods.dev' }], badge: { label: 'Manette moyenne', tone: 'warn' } }],
    }))
    expect(spec.ranked).toBe(true)
    expect(spec.items[0]).toMatchObject({
      title: 'Arma 3', subtitle: '2013', image: 'https://img.dev/a.jpg', href: 'https://store.dev/a',
      meta: ['Simulation', 'Mods'], bullets: ['Antistasi'], badge: { label: 'Manette moyenne', tone: 'warn' },
      links: [{ label: 'Explorer les mods', href: 'https://mods.dev' }],
    })
  })

  test('refuse une image hors https, sans refuser la carte', () => {
    const spec = only<CardsSpec>('{"type":"cards","items":[{"title":"A","image":"http://x.dev/a.png"},{"title":"B","image":"javascript:alert(1)"}]}')
    expect(spec.items.map((item) => item.image)).toEqual([null, null])
  })

  test('une galerie sans image https est refusée', () => {
    expect(parseUi('{"type":"gallery","images":["ftp://x/a.png"]}')).toEqual({ ok: false, error: 'une galerie demande au moins une image https' })
    const spec = only<GallerySpec>('{"type":"gallery","images":[{"src":"https://x.dev/a.png","caption":"Carte"}]}')
    expect(spec.images).toEqual([{ src: 'https://x.dev/a.png', alt: 'Carte', caption: 'Carte' }])
  })

  test('un comparatif lit les notes par nom de critère et déduit l’échelle', () => {
    const spec = only<CompareSpec>('{"type":"compare","rows":[{"label":"Arma","scores":{"Bots":5,"Manette":2}},{"label":"Halo","scores":{"Bots":4}}]}')
    expect(spec.criteria).toEqual(['Bots', 'Manette'])
    expect(spec.max).toBe(5)
    expect(spec.rows.map((row) => row.scores)).toEqual([[5, 2], [4, null]])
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

describe('points forts et faibles', () => {
  test('leur nombre varie d’une fiche à l’autre, jusqu’à six', () => {
    const spec = only<ListSpec>(JSON.stringify({ type: 'list', items: [
      { title: 'A', pros: ['1', '2', '3', '4', '5', '6', '7'], cons: ['x'] },
      { title: 'B', pros: ['1'], cons: ['x', 'y', 'z'] },
    ] }))
    expect(spec.items.map((item) => [item.pros.length, item.cons.length])).toEqual([[6, 1], [1, 3]])
  })
})

describe('réponses', () => {
  const choice = only<ChoiceSpec>('{"type":"choice","question":"Q","multiple":true,"options":["A","B","C"]}')

  test('un choix multiple suit l’ordre des options, pas celui des clics', () => {
    expect(choiceReply(choice, ['C', 'A'])).toBe('Choix « Q » : A · C')
    expect(choiceReply(choice, [])).toBeNull()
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
