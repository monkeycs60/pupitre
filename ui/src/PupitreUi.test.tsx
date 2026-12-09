import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import Markdown from './Markdown'
import { resetImageLookup } from './imageLookup'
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
  resetImageLookup()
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

  test('le choix survit au démontage du message par le fil virtualisé', () => {
    const source = fence({ type: 'choice', question: 'Q', multiple: true, options: ['A', 'B'] })
    renderWithComposer(source)
    fireEvent.click(screen.getByRole('button', { name: 'B' }))
    cleanup()

    renderWithComposer(source)
    expect(screen.getByRole('button', { name: 'B' }).getAttribute('aria-pressed')).toBe('true')
  })

  test('la note d’une option se lit en jauge, la recommandée en accent', () => {
    renderWithComposer(fence({ type: 'choice', question: 'Q', options: [{ label: 'A', score: 8, recommended: true }, { label: 'B', score: '2/5' }] }))
    const [first, second] = [...document.querySelectorAll('.pui-option .score-gauge')]
    expect(first!.classList.contains('is-emphasis')).toBe(true)
    expect(first!.querySelectorAll('.score-gauge-segments i.is-full')).toHaveLength(8)
    expect(first!.querySelectorAll('.score-gauge-segments i')).toHaveLength(10)
    expect(second!.querySelectorAll('.score-gauge-segments i')).toHaveLength(5)
    expect(second!.textContent).toBe('2/5')
  })

  test('une liste illustrée montre vignette, lien, rang et puces ; une image morte laisse l’initiale', () => {
    render(<Markdown>{fence({ type: 'list', ranked: true, items: [
      { title: 'Arma 3', subtitle: '(2013)', image: 'https://img.dev/arma.jpg', href: 'https://store.dev/arma', description: 'Le roi du modding.', bullets: ['Antistasi', 'ALiVE'], links: [{ label: 'Explorer les mods', href: 'https://mods.dev' }] },
      { title: 'Halo Infinite', description: 'Forge gratuit.' },
    ] })}</Markdown>)

    expect(document.querySelectorAll('.pui-item')).toHaveLength(2)
    expect([...document.querySelectorAll('.pui-rank')].map((rank) => rank.className)).toEqual(['pui-rank is-gold', 'pui-rank is-silver'])
    expect(screen.getByRole('link', { name: 'Arma 3' }).getAttribute('href')).toBe('https://store.dev/arma')
    expect(screen.getByRole('link', { name: 'Explorer les mods ↗' })).toBeDefined()
    expect(document.querySelectorAll('.pui-item-bullets li')).toHaveLength(2)
    const image = document.querySelector('img.pui-item-image') as HTMLImageElement
    expect(image.getAttribute('referrerpolicy')).toBe('no-referrer')
    expect(document.querySelectorAll('.ui-image-fallback')).toHaveLength(1)
    fireEvent.error(image)
    expect([...document.querySelectorAll('.ui-image-fallback')].map((tile) => tile.textContent)).toEqual(['A', 'H'])
  })

  test('une liste sans image ni description reste compacte, avec valeur alignée', () => {
    render(<Markdown>{fence({ type: 'list', ranked: true, items: [{ title: 'Vampire Survivors', subtitle: '2022', value: '97,19', href: 'https://store.dev/vs' }, { title: 'Hades', value: '96,91' }] })}</Markdown>)
    expect(document.querySelector('.pui-list')!.classList.contains('is-compact')).toBe(true)
    expect([...document.querySelectorAll('.pui-item-value')].map((value) => value.textContent)).toEqual(['97,19', '96,91'])
    expect(document.querySelector('img')).toBeNull()
  })

  test('une galerie montre trois tuiles, le reste en compteur, et ouvre la visionneuse', () => {
    const opened = mock((_src: string, _alt: string) => {})
    const images = Array.from({ length: 5 }, (_, index) => ({ src: `https://img.dev/${index}.jpg`, alt: `Capture ${index}` }))
    render(<Markdown onImageOpen={opened}>{fence({ type: 'gallery', images })}</Markdown>)

    expect(document.querySelectorAll('.pui-tile')).toHaveLength(3)
    expect(document.querySelector('.pui-more')?.textContent).toBe('+2')
    fireEvent.click(screen.getByRole('button', { name: 'Agrandir Capture 1' }))
    expect(opened).toHaveBeenCalledWith('https://img.dev/1.jpg', 'Capture 1')
  })

  test('un comparatif montre chaque note en jauge et souligne la meilleure par critère', () => {
    render(<Markdown>{fence({ type: 'compare', max: 5, criteria: ['Bots', 'Manette'], rows: [{ label: 'Arma 3', scores: [5, 1] }, { label: 'Halo', scores: [4, 5] }] })}</Markdown>)
    const cells = [...document.querySelectorAll('.pui-compare-table td')]
    expect(cells.map((cell) => cell.querySelector('.score-gauge-label')?.textContent)).toEqual(['5/5', '1/5', '4/5', '5/5'])
    expect(cells.map((cell) => cell.classList.contains('is-best'))).toEqual([true, false, false, true])
    expect(cells[0]!.querySelectorAll('.score-gauge-segments i.is-full')).toHaveLength(5)
  })

  test('cocher une option n’ajoute rien au composant et part dans la réponse', () => {
    const toggle = renderWithComposer(fence({ type: 'choice', question: 'Lesquels ?', multiple: true, options: ['Dune', 'Klara'] }))
    const nodes = document.querySelectorAll('.pui-choice *').length
    fireEvent.click(screen.getByRole('button', { name: 'Dune' }))
    fireEvent.click(screen.getByRole('button', { name: 'Klara' }))
    expect(document.querySelectorAll('.pui-choice *').length).toBe(nodes)
    expect(toggle.mock.calls.at(-1)?.[0].label).toBe('Choix « Lesquels ? » : Dune · Klara')
  })

  test('la photo d’un objet ou d’un jeu de société se montre en entier, pas une affiche', () => {
    render(<Markdown>{fence({ type: 'list', items: [
      { title: 'Asics Novablast 5', description: 'Chaussure.', image: { find: 'Asics Novablast 5', kind: 'product' } },
      { title: 'Sky Team', description: 'Jeu.', image: { find: 'Sky Team', kind: 'boardgame' } },
      { title: 'Dune', description: 'Film.', image: { find: 'Dune', kind: 'film' } },
    ] })}</Markdown>)
    expect([...document.querySelectorAll('.pui-item-image')].map((image) => image.classList.contains('is-whole'))).toEqual([true, true, false])
  })

  test('une fiche produit montre points forts, points faibles et liens Amazon et Vinted', () => {
    render(<Markdown>{fence({ type: 'list', items: [{ title: 'Dune', subtitle: 'Frank Herbert, 1965', description: 'Un classique.', pros: ['Univers immense'], cons: ['Début lent'], shop: true }] })}</Markdown>)
    expect([...document.querySelectorAll('.pui-pros li')].map((item) => item.textContent)).toEqual(['Univers immense'])
    expect([...document.querySelectorAll('.pui-cons li')].map((item) => item.textContent)).toEqual(['Début lent'])
    expect(screen.getByRole('link', { name: 'Amazon' }).getAttribute('href')).toBe('https://www.amazon.fr/s?k=Dune%20Frank%20Herbert')
    expect(screen.getByRole('link', { name: 'Vinted' }).getAttribute('href')).toBe('https://www.vinted.fr/catalog?search_text=Dune%20Frank%20Herbert')
  })

  test('un bouton compte points forts et faibles et les déplie sur un écran étroit', () => {
    render(<Markdown>{fence({ type: 'list', items: [{ title: 'Dune', description: 'Un classique.', pros: ['Univers immense', 'Personnages'], cons: ['Début lent'] }] })}</Markdown>)
    const toggle = screen.getByRole('button', { name: /Points forts et faibles/u })
    expect(toggle.textContent).toBe('+2−1Points forts et faibles')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(toggle.closest('.pui-proscons')?.classList.contains('is-open')).toBe(true)
  })

  test('« Lire la suite » apparaît seulement quand la description dépasse, et la déplie', () => {
    const scrollHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight')
    const clientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight')
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get() { return this.textContent === 'Long texte.' ? 200 : 60 } })
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get() { return 60 } })
    try {
      render(<Markdown>{fence({ type: 'list', items: [{ title: 'Dune', description: 'Long texte.' }, { title: 'Hyperion', description: 'Court.' }] })}</Markdown>)
      const more = screen.getByRole('button', { name: 'Lire la suite' })
      expect(screen.getAllByRole('button', { name: 'Lire la suite' })).toHaveLength(1)
      fireEvent.click(more)
      expect(more.textContent).toBe('Réduire')
      expect(more.getAttribute('aria-expanded')).toBe('true')
      expect(screen.getByText('Long texte.').classList.contains('is-open')).toBe(true)
    } finally {
      if (scrollHeight) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', scrollHeight)
      if (clientHeight) Object.defineProperty(HTMLElement.prototype, 'clientHeight', clientHeight)
    }
  })

  test('le bouton nomme seulement les points présents', () => {
    render(<Markdown>{fence({ type: 'list', items: [{ title: 'Dune', description: 'Un classique.', cons: ['Début lent'] }] })}</Markdown>)
    expect(screen.getByRole('button', { name: /Points faibles/u }).textContent).toBe('−1Points faibles')
  })

  test('des cartes illustrées ouvrent leur lien et gardent leur badge', () => {
    render(<Markdown>{fence({ type: 'cards', items: [{ title: 'X4: Foundations', body: 'Pour bâtir un empire.', image: 'https://img.dev/x4.jpg', href: 'https://store.dev/x4', badge: 'Coup de cœur' }] })}</Markdown>)
    const card = screen.getByRole('link', { name: /X4: Foundations/u })
    expect(card.getAttribute('href')).toBe('https://store.dev/x4')
    expect(card.querySelector('.pui-info-cover .pui-chip')?.textContent).toBe('Coup de cœur')
    expect(card.querySelector('.pui-info-text .pui-card-badge')?.textContent).toBe('Coup de cœur')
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

  test('les notes du public affichent chaque site et leur moyenne ramenée sur 5', () => {
    render(<Markdown>{fence({ type: 'list', items: [{ title: 'Kenshi', description: 'Survie.', ratings: [{ source: 'Steam', value: '92 %', count: 48000 }, { source: 'SensCritique', value: '7/10', count: '3 200 avis' }] }] })}</Markdown>)
    const chips = [...document.querySelectorAll('.pui-rating')].map((chip) => chip.textContent?.replace(/\s/gu, ' '))
    expect(chips).toEqual(['4,1moyenne', 'Steam92 %48 k avis', 'SensCritique7/103 200 avis'])
    expect((document.querySelector('.pui-rating.is-average .pui-stars i') as HTMLElement).style.width).toBe('81%')
  })

  test('find sur la liste fait chercher par Pupitre l’image de chaque titre sans image', async () => {
    const requests: string[] = []
    const original = globalThis.fetch
    globalThis.fetch = (async (input: string | URL | Request) => {
      requests.push(String(input))
      return new Response(JSON.stringify({ image: 'https://covers.dev/dune.jpg' }), { headers: { 'content-type': 'application/json' } })
    }) as typeof fetch
    try {
      render(<Markdown>{fence({ type: 'list', find: 'book', items: [{ title: 'Dune', subtitle: 'Frank Herbert, 1965', description: 'SF.' }, { title: 'Germinal', image: 'https://covers.dev/germinal.jpg', description: 'Zola.' }] })}</Markdown>)
      expect(document.querySelector('.ui-image-fallback.is-loading')).not.toBeNull()
      const found = await screen.findByAltText('Dune')
      expect(found.getAttribute('src')).toBe('https://covers.dev/dune.jpg')
      expect(requests).toEqual(['/api/image-search?q=Dune&kind=book&author=Frank+Herbert'])
    } finally {
      globalThis.fetch = original
    }
  })

  test('des notes Babelio sans find font chercher une couverture, avec toutes les pages citées', async () => {
    const requests: string[] = []
    const original = globalThis.fetch
    globalThis.fetch = (async (input: string | URL | Request) => {
      requests.push(String(input))
      return new Response(JSON.stringify({ image: 'https://covers.dev/snyder.jpg' }), { headers: { 'content-type': 'application/json' } })
    }) as typeof fetch
    try {
      render(<Markdown>{fence({ type: 'list', items: [{ title: 'Terres de sang', subtitle: 'Roman historique, Timothy Snyder', href: 'https://babelio.dev/a', description: 'Histoire.', ratings: [{ source: 'Babelio', value: '4,4/5' }, { source: 'Goodreads', value: '4,4/5', href: 'https://goodreads.dev/b' }], links: [{ label: 'Vinted', href: 'https://vinted.dev/c' }] }] })}</Markdown>)
      await screen.findByAltText('Terres de sang')
      const params = new URL(requests[0], 'http://pupitre.test').searchParams
      expect([params.get('kind'), params.get('author')]).toEqual(['book', 'Timothy Snyder'])
      expect(params.getAll('page')).toEqual(['https://babelio.dev/a', 'https://goodreads.dev/b', 'https://vinted.dev/c'])
    } finally {
      globalThis.fetch = original
    }
  })

  test('un échec n’est jamais gardé : un ancien échec enregistré est recherché à nouveau', async () => {
    const original = globalThis.fetch
    let answer: unknown = { image: 'https://covers.dev/trouvee.jpg' }
    globalThis.fetch = (async () => new Response(JSON.stringify(answer), { headers: { 'content-type': 'application/json' } })) as typeof fetch
    try {
      localStorage.setItem('pupitre.image-lookup', JSON.stringify({ 'book:germinal::::': null }))
      resetImageLookup()
      render(<Markdown>{fence({ type: 'list', find: 'book', items: [{ title: 'Germinal', description: 'Zola.' }] })}</Markdown>)
      expect((await screen.findByAltText('Germinal')).getAttribute('src')).toBe('https://covers.dev/trouvee.jpg')
      answer = { image: null }
      render(<Markdown>{fence({ type: 'list', find: 'book', items: [{ title: 'Introuvable', description: 'Rien.' }] })}</Markdown>)
      await waitFor(() => expect(document.querySelector('.ui-image-fallback:not(.is-loading)')).not.toBeNull())
      expect(Object.keys(JSON.parse(localStorage.getItem('pupitre.image-lookup') ?? '{}'))).toEqual(['book:germinal::::'])
    } finally {
      globalThis.fetch = original
    }
  })

  test('un jeu de société, un lieu et un objet sont cherchés selon leur nature', async () => {
    const asked: string[] = []
    const original = globalThis.fetch
    globalThis.fetch = (async (input: string | URL | Request) => {
      const params = new URL(String(input), 'http://pupitre.test').searchParams
      asked.push([params.get('q'), params.get('kind'), params.get('near')].join('|'))
      return new Response(JSON.stringify({ image: `https://img.dev/${asked.length}.jpg` }), { headers: { 'content-type': 'application/json' } })
    }) as typeof fetch
    try {
      render(<Markdown>{fence([
        { type: 'list', find: 'game', items: [{ title: 'Sky Team', subtitle: 'Luc Rémond · 2023', meta: ['Jeu de société'], description: 'À deux.' }] },
        { type: 'list', find: 'place', items: [{ title: 'La Tupina', subtitle: 'Restaurant · Bordeaux, France', description: 'Sud-Ouest.' }] },
        { type: 'list', items: [{ title: 'Hario V60', description: 'Filtre.', shop: true }, { title: 'Café Piha', description: 'Café.', ratings: [{ source: 'Google Maps', value: '4,7/5' }], href: 'https://piha.dev' }] },
      ])}</Markdown>)
      await screen.findByAltText('Café Piha')
      expect(asked.sort()).toEqual(['Café Piha|place|', 'Hario V60|product|', 'La Tupina|place|Bordeaux', 'Sky Team|boardgame|'])
    } finally {
      globalThis.fetch = original
    }
  })

  test('quand une source demande d’attendre, la recherche est relancée après le délai', async () => {
    let calls = 0
    const original = globalThis.fetch
    globalThis.fetch = (async () => {
      calls += 1
      return new Response(JSON.stringify(calls === 1 ? { image: null, retryInMs: 20 } : { image: 'https://img.dev/ok.jpg' }), { headers: { 'content-type': 'application/json' } })
    }) as typeof fetch
    try {
      render(<Markdown>{fence({ type: 'list', find: 'place', items: [{ title: 'Alhambra', description: 'Palais.' }] })}</Markdown>)
      expect((await screen.findByAltText('Alhambra')).getAttribute('src')).toBe('https://img.dev/ok.jpg')
      expect(calls).toBe(2)
    } finally {
      globalThis.fetch = original
    }
  })

  test('une image donnée par l’agent qui ne charge pas est remplacée par une recherche sur le titre', async () => {
    const original = globalThis.fetch
    globalThis.fetch = (async () => new Response(JSON.stringify({ image: 'https://covers.dev/vraie.jpg' }), { headers: { 'content-type': 'application/json' } })) as typeof fetch
    try {
      render(<Markdown>{fence({ type: 'list', find: 'book', items: [{ title: 'Harry Quebert', image: 'https://covers.dev/inventee.jpg', description: 'Dicker.' }] })}</Markdown>)
      fireEvent.error(screen.getByAltText('Harry Quebert'))
      await screen.findByAltText('Harry Quebert')
      expect((await screen.findByAltText('Harry Quebert')).getAttribute('src')).toBe('https://covers.dev/vraie.jpg')
    } finally {
      globalThis.fetch = original
    }
  })
})
