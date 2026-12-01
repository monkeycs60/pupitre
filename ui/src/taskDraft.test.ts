import { describe, expect, test } from 'bun:test'
import { toggleAction, withTaskActions } from './taskDraft'
import { DEFAULT_ACTION_FORMAT } from './actionHeadings'
import type { TaskAction } from './taskToggle'

function action(scope: string, label: string): TaskAction {
  return { scope, label, index: 1, kind: 'follow-up' }
}

describe('toggleAction', () => {
  test('distingue deux actions de même rang provenant de messages différents', () => {
    const first = action('message-1', 'Première piste')
    const second = action('message-2', 'Deuxième piste')

    expect(toggleAction([first], second, true)).toEqual([first, second])
    expect(toggleAction([first, second], second, false)).toEqual([first])
  })
})

describe('withTaskActions', () => {
  const first: TaskAction = { scope: 'm', index: 1, label: 'Relancer les tests', kind: 'do-this' }
  const second: TaskAction = { scope: 'm', index: 2, label: 'Committer', kind: 'do-this' }
  const idea: TaskAction = { scope: 'm', index: 1, label: 'Ajouter un raccourci', kind: 'follow-up' }

  test('garde la note écrite après une action quand une autre case est cochée', () => {
    const draft = `${withTaskActions('Intro', [first])} mais seulement l'UI\net la sidecar aussi`

    expect(withTaskActions(draft, [first, second, idea])).toBe([
      'Intro',
      '',
      'Exécute les actions 1 et 2 du bloc DO THIS :',
      "1) Relancer les tests mais seulement l'UI",
      'et la sidecar aussi',
      '2) Committer',
      '',
      'Réalise la piste 1 du bloc FOLLOW-UP :',
      '1) Ajouter un raccourci',
    ].join('\n'))
  })

  test('retire la note avec la case décochée', () => {
    const draft = withTaskActions('', [first, second]).replace('2) Committer', '2) Committer en squash')

    expect(withTaskActions(draft, [first])).toBe(
      "Exécute l'action 1 du bloc DO THIS :\n1) Relancer les tests",
    )
    expect(withTaskActions(draft, [second])).toBe(
      "Exécute l'action 2 du bloc DO THIS :\n2) Committer en squash",
    )
  })

  test('recompose un brouillon restauré qui porte l\'ancien verbe Explore', () => {
    const restored = 'Note\n\nExplore la piste 1 du bloc FOLLOW-UP :\n1) Ajouter un raccourci en priorité'

    expect(withTaskActions(restored, [idea])).toBe(
      'Note\n\nRéalise la piste 1 du bloc FOLLOW-UP :\n1) Ajouter un raccourci en priorité',
    )
  })
})

describe('réponses aux composants', () => {
  const choice: TaskAction = { scope: 'm', index: 9_001, label: 'Choix « Base » : PostgreSQL', kind: 'ui' }
  const todo: TaskAction = { scope: 'm', index: 1, label: 'Relancer les tests', kind: 'do-this' }

  test('placent les réponses avant les actions, sous leur propre en-tête', () => {
    expect(withTaskActions('Go', [todo, choice])).toBe([
      'Go',
      '',
      'Ma réponse au composant :',
      '1) Choix « Base » : PostgreSQL',
      '',
      "Exécute l'action 1 du bloc DO THIS :",
      '1) Relancer les tests',
    ].join('\n'))
  })

  test('une nouvelle réponse au même composant remplace l’ancienne à sa place', () => {
    const other: TaskAction = { scope: 'm', index: 9_002, label: 'Tri « Pistes » : gardées — A ; écartées — B', kind: 'ui' }
    const changed = { ...choice, label: 'Choix « Base » : SQLite' }
    const selection = toggleAction([choice, other], changed, true)

    expect(selection).toEqual([changed, other])
    const draft = withTaskActions('', [choice, other])
    expect(withTaskActions(draft, selection)).toBe([
      'Mes réponses aux composants :',
      '1) Choix « Base » : SQLite',
      '2) Tri « Pistes » : gardées — A ; écartées — B',
    ].join('\n'))
  })

  test('gardent la note écrite après une réponse inchangée', () => {
    const draft = `${withTaskActions('', [choice])} car déjà en prod`
    expect(withTaskActions(draft, [choice, todo])).toBe([
      'Ma réponse au composant :',
      '1) Choix « Base » : PostgreSQL car déjà en prod',
      '',
      "Exécute l'action 1 du bloc DO THIS :",
      '1) Relancer les tests',
    ].join('\n'))
  })
})
