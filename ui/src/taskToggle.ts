import { createContext } from 'react'

/** Les deux blocs actionnables d'une réponse, et les réponses aux composants Pupitre UI. */
export type SectionKind = 'do-this' | 'follow-up' | 'ui'

/** Une ligne cochable, identifiée par sa section et son numéro affiché. */
export interface TaskAction {
  scope: string
  index: number
  label: string
  kind: SectionKind
}

/**
 * Fourni par Chat, consommé par Markdown : évite de faire descendre un callback
 * à travers EventView et tous les composants qui rendent du Markdown.
 * `null` = cases à cocher inertes (aperçus, aide, bibliothèque de skills).
 */
export const TaskToggleContext =
  createContext<((action: TaskAction, checked: boolean) => void) | null>(null)

/** Sélections du composeur, partagées avec chaque message du fil. */
export const TaskSelectionContext = createContext<TaskAction[]>([])

export type StashState = 'busy' | 'done' | { error: string }

/** Mise en pile d'une piste : fourni par Chat quand la conversation existe. */
export interface TaskStash {
  stash: (action: TaskAction) => void
  states: Record<string, StashState>
}

export const stashKey = (action: Pick<TaskAction, 'scope' | 'index' | 'kind'>) =>
  `${action.scope}:${action.kind}:${action.index}`

export const TaskStashContext = createContext<TaskStash | null>(null)

/** Envoie le message du composeur depuis le panneau d'actions ; null pendant un tour. */
export const ActionSendContext = createContext<(() => void) | null>(null)
