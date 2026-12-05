import { afterEach, describe, expect, mock, test } from 'bun:test'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import Markdown, { taskChoices } from './Markdown'
import { ActionSendContext, TaskSelectionContext, TaskStashContext, TaskToggleContext } from './taskToggle'
import { ActionFormatContext, DEFAULT_ACTION_FORMAT } from './actionHeadings'

afterEach(cleanup)

describe('Markdown code blocks', () => {
  test('copie le contenu brut depuis le bouton en haut du bloc', async () => {
    const writeText = mock(async () => {})
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })

    render(<Markdown>{'```text\nNotice à recopier\n```'}</Markdown>)
    fireEvent.click(screen.getByRole('button', { name: 'Copier le bloc' }))

    await screen.findByRole('button', { name: 'Copié' })
    expect(writeText).toHaveBeenCalledWith('Notice à recopier')
  })
})

describe('Markdown commit block', () => {
  test('présente le bloc ```commit comme une carte avec sujet et corps', () => {
    render(<Markdown>{'Fait.\n\n```commit\nfix(todos): corrige le tri\n\nLe rang était perdu.\n```'}</Markdown>)
    const card = screen.getByRole('complementary', { name: 'Message de commit proposé' })
    expect(card.querySelector('strong')?.textContent).toBe('fix(todos): corrige le tri')
    expect(card.querySelector('p')?.textContent).toBe('Le rang était perdu.')
    expect(screen.getByRole('button', { name: 'Copier le message de commit' })).toBeDefined()
    expect(document.querySelector('pre')).toBeNull()
  })

  test('se masque quand le réglage le demande', () => {
    render(<ActionFormatContext.Provider value={{ ...DEFAULT_ACTION_FORMAT, commitBlock: 'hidden' }}><Markdown>{'Avant\n\n```commit\nfeat: x\n```\n\nAprès'}</Markdown></ActionFormatContext.Provider>)
    expect(screen.queryByRole('complementary')).toBeNull()
    expect(document.querySelector('pre')).toBeNull()
    expect(screen.getByText('Après')).toBeDefined()
  })
})

describe('Markdown callouts', () => {
  test('transforme > [!TIP] Titre en encadré titré, sans le marqueur', () => {
    const { container } = render(<Markdown>{'> [!TIP] Verdict\n> **La chaîne tient.** Huit sur dix.\n>\n> Second paragraphe.'}</Markdown>)
    const callout = container.querySelector('blockquote')!
    expect(callout.className).toBe('markdown-callout is-good')
    expect(callout.querySelector('.markdown-callout-title')?.textContent).toBe('Verdict')
    expect(callout.textContent).not.toContain('[!TIP]')
    expect(callout.querySelectorAll('p')).toHaveLength(3)
    expect(callout.querySelector('strong')?.textContent).toBe('La chaîne tient.')
  })

  test('prend le libellé du type sans titre et laisse une citation ordinaire intacte', () => {
    const { container } = render(<Markdown>{'> [!caution]\n> Crédit épuisé.\n\n> Une citation.'}</Markdown>)
    const [callout, quote] = Array.from(container.querySelectorAll('blockquote'))
    expect(callout.className).toBe('markdown-callout is-bad')
    expect(callout.querySelector('.markdown-callout-title')?.textContent).toBe('Danger')
    expect(callout.querySelectorAll('p')[1]?.textContent).toBe('Crédit épuisé.')
    expect(quote.className).toBe('')
    expect(quote.textContent?.trim()).toBe('Une citation.')
  })
})

describe('Markdown details', () => {
  test('replie une section <details> avec son résumé et garde le Markdown dedans', () => {
    const { container } = render(<Markdown>{'Avant.\n\n<details>\n<summary>Méthode <b>complète</b></summary>\n\n| Moteur | Statut |\n|---|---|\n| Exa | répond |\n\n</details>\n\nAprès.'}</Markdown>)
    const details = container.querySelector('details.markdown-details')!
    expect(details.hasAttribute('open')).toBe(false)
    expect(details.querySelector(':scope > summary')?.textContent).toBe('Méthode complète')
    expect(details.querySelector('td')?.textContent).toBe('Exa')
    expect(container.textContent).not.toContain('</details>')
    expect(details.nextElementSibling?.textContent).toBe('Après.')
  })

  test('accepte open, un titre absent et deux sections imbriquées', () => {
    const { container } = render(<Markdown>{'<details open>\n\nDonnées.\n\n<details>\n<summary>Journal</summary>\n\nligne\n\n</details>\n</details>'}</Markdown>)
    const [outer, inner] = Array.from(container.querySelectorAll('details'))
    expect(outer.hasAttribute('open')).toBe(true)
    expect(outer.querySelector(':scope > summary')?.textContent).toBe('Détails')
    expect(inner.parentElement).toBe(outer)
    expect(inner.querySelector(':scope > summary')?.textContent).toBe('Journal')
  })
})

describe('Markdown media', () => {
  test('rend une vidéo, une légende et place deux captures côte à côte', () => {
    const onOpen = mock(() => {})
    const { container } = render(<Markdown onImageOpen={onOpen}>{'![Avant](/media/avant.png) ![Après](/media/apres.mp4 "Même parcours, même données")'}</Markdown>)
    const row = container.querySelector('p.markdown-media-row')!
    expect(row.children).toHaveLength(2)
    const video = row.querySelector('video')!
    expect(video.getAttribute('src')).toContain('/media/apres.mp4')
    expect(video.hasAttribute('controls')).toBe(true)
    expect(row.querySelector('.markdown-figure-caption')?.textContent).toBe('Même parcours, même données')
    fireEvent.click(screen.getByRole('button', { name: 'Agrandir après' }))
    expect(onOpen).toHaveBeenCalledWith(video.getAttribute('src'), 'Après')
  })

  test('laisse une image seule dans un paragraphe de texte hors de la rangée', () => {
    const { container } = render(<Markdown>{'Voir ![capture](/media/a.png) ici.'}</Markdown>)
    expect(container.querySelector('.markdown-media-row')).toBeNull()
  })
})

describe('Markdown images', () => {
  test('sert les images importées par la route média du sidecar', () => {
    render(<Markdown>{'![Capture](/media/capture.png)'}</Markdown>)

    expect(screen.getByRole('img', { name: 'Capture' }).getAttribute('src')).toBe('/media/capture.png')
  })

  test('affiche une capture de réponse comme une vignette agrandissable', () => {
    const onImageOpen = mock(() => {})
    render(<Markdown onImageOpen={onImageOpen}>{'![Écran vérifié](/media/capture.png)'}</Markdown>)

    fireEvent.click(screen.getByRole('button', { name: 'Agrandir écran vérifié' }))

    expect(onImageOpen).toHaveBeenCalledWith('/media/capture.png', 'Écran vérifié')
  })
})

describe('Markdown actions', () => {
  test('réserve OU en majuscules aux choix des TODO', () => {
    expect(taskChoices('Qui réalise le commit : je le fais OU tu le fais', 'do-this')).toEqual({
      prompt: 'Qui réalise le commit',
      choices: ['je le fais', 'tu le fais'],
    })
    expect(taskChoices('Je le fais ou tu le fais', 'do-this')).toBeNull()
    expect(taskChoices('Piste A OU piste B', 'follow-up')).toBeNull()
  })

  test('garde la recommandation et les notes dans le libellé des boutons', () => {
    expect(taskChoices('Quel correctif : ★ patch minimal 8/10 OU refonte du module 4/10', 'do-this')).toEqual({
      prompt: 'Quel correctif',
      choices: ['★ patch minimal 8/10', 'refonte du module 4/10'],
    })
  })

  test('nettoie le préfixe Choisis des anciennes réponses sans question séparée', () => {
    expect(taskChoices('Choisis Section A OU Section B', 'do-this')).toEqual({
      prompt: null,
      choices: ['Section A', 'Section B'],
    })
  })

  test('met en avant l\'option ★ et isole sa note sans la retirer du choix envoyé', () => {
    const toggle = mock(() => {})
    render(
      <TaskToggleContext.Provider value={toggle}>
        <TaskSelectionContext.Provider value={[]}>
          <Markdown scope="message-7">{'TODO\n\n1. Quel correctif : ★ patch minimal 8/10 OU refonte du module 4/10'}</Markdown>
        </TaskSelectionContext.Provider>
      </TaskToggleContext.Provider>,
    )

    const recommended = screen.getByRole('button', { name: '★ patch minimal 8/10' })
    const other = screen.getByRole('button', { name: 'refonte du module 4/10' })
    expect(recommended.className).toBe('is-recommended')
    expect(other.className).toBe('')
    expect(recommended.querySelector('.markdown-task-choice-score')?.textContent).toBe('8/10')
    fireEvent.click(recommended)
    expect(toggle).toHaveBeenCalledWith({
      scope: 'message-7',
      index: 1,
      kind: 'do-this',
      label: 'Réponse à « Quel correctif » : ★ patch minimal 8/10',
    }, true)
  })

  test('marque l\'option retenue et la piste cochée, et efface les autres options', () => {
    const { container } = render(
      <TaskToggleContext.Provider value={mock(() => {})}>
        <TaskSelectionContext.Provider value={[
          { scope: 'message-8', index: 1, kind: 'do-this', label: 'Réponse à « Quel correctif » : refonte 4/10' },
          { scope: 'message-8', index: 2, kind: 'follow-up', label: 'Ajouter un export' },
        ]}>
          <Markdown scope="message-8">{'*TODO*\n\n1. Quel correctif : ★ patch 8/10 OU refonte 4/10\n\n*FOLLOW-UP*\n\n- ★ Mettre en cache\n- Ajouter un export'}</Markdown>
        </TaskSelectionContext.Provider>
      </TaskToggleContext.Provider>,
    )

    expect(container.querySelector('.markdown-task-choice-options')?.classList.contains('has-selection')).toBe(true)
    expect([...container.querySelectorAll('.markdown-task-choice-options button')].map((button) => button.className)).toEqual(['is-recommended', 'is-selected'])
    expect(container.querySelectorAll('.markdown-task-choice-options .option-mark')).toHaveLength(2)
    expect([...container.querySelectorAll('.is-follow-up .markdown-task-item')].map((item) => item.classList.contains('is-checked'))).toEqual([false, true])
  })

  test('met une piste dans la pile sans cocher la ligne, puis affiche qu\'elle y est', () => {
    const toggle = mock(() => {})
    const stash = mock(() => {})
    const source = 'FOLLOW-UP\n\n- Ajouter un export\n- ★ Mettre en cache le rendu'
    const view = (states: Record<string, 'done'>) => (
      <TaskToggleContext.Provider value={toggle}>
        <TaskStashContext.Provider value={{ stash, states }}>
          <TaskSelectionContext.Provider value={[]}>
            <Markdown scope="message-9">{source}</Markdown>
          </TaskSelectionContext.Provider>
        </TaskStashContext.Provider>
      </TaskToggleContext.Provider>
    )
    const { rerender } = render(view({}))

    expect(screen.getAllByRole('listitem').map((item) => item.classList.contains('is-recommended'))).toEqual([false, true])
    fireEvent.click(screen.getByRole('button', { name: 'Mettre dans la pile : ★ Mettre en cache le rendu' }))
    expect(stash).toHaveBeenCalledWith({ scope: 'message-9', index: 2, label: '★ Mettre en cache le rendu', kind: 'follow-up' })
    expect(toggle).not.toHaveBeenCalled()

    rerender(view({ 'message-9:follow-up:2': 'done' }))
    expect((screen.getByRole('button', { name: 'Dans la pile : ★ Mettre en cache le rendu' }) as HTMLButtonElement).disabled).toBe(true)
  })

  test('ne propose pas la pile sur les actions du bloc TODO', () => {
    render(
      <TaskStashContext.Provider value={{ stash: () => {}, states: {} }}>
        <Markdown scope="message-10">{'TODO\n\n1. Relancer les tests'}</Markdown>
      </TaskStashContext.Provider>,
    )
    expect(screen.queryByRole('button', { name: /Mettre dans la pile/u })).toBeNull()
  })

  test('affiche les alternatives comme boutons et remonte le choix', () => {
    const toggle = mock(() => {})
    render(
      <TaskToggleContext.Provider value={toggle}>
        <TaskSelectionContext.Provider value={[]}>
          <Markdown scope="message-42">{'TODO\n\n1. Qui réalise le commit : je committe OU tu le fais'}</Markdown>
        </TaskSelectionContext.Provider>
      </TaskToggleContext.Provider>,
    )

    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.getByText('Qui réalise le commit')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'tu le fais' }))
    expect(toggle).toHaveBeenCalledWith({
      scope: 'message-42',
      index: 1,
      kind: 'do-this',
      label: 'Réponse à « Qui réalise le commit » : tu le fais',
    }, true)
  })
})

describe('jauges des blocs d’actions', () => {
  test('la note d’une option de décision devient une jauge, l’étoile une icône', () => {
    render(
      <TaskToggleContext.Provider value={mock(() => {})}>
        <TaskSelectionContext.Provider value={[]}>
          <Markdown scope="message-gauge">{'TODO\n\n1. Quel correctif : ★ patch minimal 8/10 OU refonte du module 4/10'}</Markdown>
        </TaskSelectionContext.Provider>
      </TaskToggleContext.Provider>,
    )
    const recommended = screen.getByRole('button', { name: '★ patch minimal 8/10' })
    expect(recommended.querySelector('.markdown-task-choice-text')?.textContent).toBe('patch minimal')
    expect(recommended.querySelector('.markdown-task-star')).not.toBeNull()
    expect(recommended.querySelectorAll('.score-gauge-segments i.is-full')).toHaveLength(8)
    expect(recommended.querySelector('.score-gauge')?.classList.contains('is-emphasis')).toBe(true)
  })

  test('une piste notée perd sa note du texte et la montre en jauge', () => {
    const toggle = mock(() => {})
    render(
      <TaskToggleContext.Provider value={toggle}>
        <TaskSelectionContext.Provider value={[]}>
          <Markdown scope="message-follow">{'FOLLOW-UP\n\n- ★ Mettre en cache le rendu 8/10\n- Ajouter un export 5/10'}</Markdown>
        </TaskSelectionContext.Provider>
      </TaskToggleContext.Provider>,
    )
    const items = screen.getAllByRole('listitem')
    expect(items.map((item) => item.querySelector('.markdown-task-body')?.textContent?.trim())).toEqual(['★ Mettre en cache le rendu', 'Ajouter un export'])
    expect(items.map((item) => item.querySelector('.score-gauge-label')?.textContent)).toEqual(['8/10', '5/10'])
    expect(items[0]!.classList.contains('is-recommended')).toBe(true)
    fireEvent.click(items[0]!)
    expect(toggle).toHaveBeenCalledWith({ scope: 'message-follow', index: 1, label: '★ Mettre en cache le rendu', kind: 'follow-up' }, true)
  })

  test('une piste numérotée se coche comme une piste à puce', () => {
    const toggle = mock(() => {})
    render(
      <TaskToggleContext.Provider value={toggle}>
        <TaskSelectionContext.Provider value={[]}>
          <Markdown scope="message-num">{'*FOLLOW-UP*\n\n1. ★ Mettre en cache le rendu 8/10\n2) Ajouter un export 5/10'}</Markdown>
        </TaskSelectionContext.Provider>
      </TaskToggleContext.Provider>,
    )
    const items = screen.getAllByRole('listitem')
    expect(screen.getAllByRole('checkbox')).toHaveLength(2)
    expect(items.map((item) => item.querySelector('.score-gauge-label')?.textContent)).toEqual(['8/10', '5/10'])
    expect(items[0]!.classList.contains('is-recommended')).toBe(true)
    fireEvent.click(items[1]!)
    expect(toggle).toHaveBeenCalledWith({ scope: 'message-num', index: 2, label: 'Ajouter un export', kind: 'follow-up' }, true)
  })
})

describe('panneau de fin de réponse', () => {
  const source = 'Fait.\n\n*TODO*\n\n1. Quand promouvoir : ★ après un essai 7/10 OU tout de suite 5/10\n2. Relire le rapport\n\n*FOLLOW-UP*\n\n- ★ Ajouter Grok 6/10\n- Mesurer WebKit 4/10'

  test('range TODO et FOLLOW-UP en deux colonnes titrées avec leur nombre de lignes', () => {
    render(<Markdown scope="message-panel">{source}</Markdown>)
    const panel = document.querySelector('.action-panel')!
    expect(panel.classList.contains('is-split')).toBe(true)
    expect([...panel.querySelectorAll('.action-column-head')].map((head) => head.textContent)).toEqual(['À toi2 actions pour finir', 'L’agent peut enchaîner2 pistes'.replace('’', "'")])
    expect(panel.querySelectorAll('.action-column.is-do-this .markdown-task-item')).toHaveLength(2)
    expect(panel.querySelectorAll('.action-column.is-follow-up .markdown-task-item')).toHaveLength(2)
    expect(document.querySelector('p')?.textContent).toBe('Fait.')
    expect(screen.queryByText('TODO')).toBeNull()
  })

  test('le pied compte les lignes cochées du message et envoie la sélection', () => {
    const send = mock(() => {})
    render(
      <TaskToggleContext.Provider value={mock(() => {})}>
        <TaskSelectionContext.Provider value={[{ scope: 'message-panel', index: 1, label: 'Ajouter Grok', kind: 'follow-up' }, { scope: 'autre', index: 2, label: 'x', kind: 'do-this' }]}>
          <ActionSendContext.Provider value={send}>
            <Markdown scope="message-panel">{source}</Markdown>
          </ActionSendContext.Provider>
        </TaskSelectionContext.Provider>
      </TaskToggleContext.Provider>,
    )
    expect(document.querySelector('.action-panel-foot span')?.textContent).toBe('1 piste dans le message')
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer la sélection' }))
    expect(send).toHaveBeenCalledTimes(1)
  })

  test('un seul bloc occupe toute la largeur', () => {
    render(<Markdown>{'*FOLLOW-UP*\n\n- Ajouter Grok 6/10'}</Markdown>)
    expect(document.querySelector('.action-panel')!.classList.contains('is-split')).toBe(false)
  })
})

describe('Markdown en cours d’écriture', () => {
  test('seuls les mots du bloc en cours deviennent des spans qui s’animent, le code reste entier', () => {
    const { container, rerender } = render(<Markdown streaming>{'Premier bloc déjà écrit.\n\nLe second **arrive** avec `du_code`'}</Markdown>)
    const paragraphs = container.querySelectorAll('p')
    expect(paragraphs[0]!.querySelectorAll('.md-word')).toHaveLength(0)
    expect([...paragraphs[1]!.querySelectorAll('.md-word')].map((word) => word.textContent)).toEqual(['Le', 'second', 'arrive', 'avec'])
    expect(paragraphs[1]!.textContent).toBe('Le second arrive avec du_code')

    rerender(<Markdown>{'Premier bloc déjà écrit.\n\nLe second **arrive** avec `du_code`'}</Markdown>)
    expect(container.querySelectorAll('.md-word')).toHaveLength(0)
  })
})
