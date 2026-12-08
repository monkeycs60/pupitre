export interface ComposerDirectiveDefinition {
  id: string
  label: string
  detail: string
}

export const COMPOSER_DIRECTIVES = [
  {
    id: 'code',
    label: 'code',
    detail: 'Expliquer le code avec des fichiers navigables et des lignes surlignées',
  },
  {
    id: 'continue',
    label: 'continue',
    detail: 'Faire rédiger un brief à l’agent, puis poursuivre dans une nouvelle conversation',
  },
] as const satisfies readonly ComposerDirectiveDefinition[]
