import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { listConversationReferences, listSkills } from './api'
import { Icon } from './Icon'
import type { ConversationReference, Provider, SkillProvenance, SkillSummary } from './types'
import { COMPOSER_DIRECTIVES } from './composerDirectives'
import type { SlashDirective } from './slashDirective'

/**
 * Popover unique du composer, trois déclencheurs : `$` liste les skills,
 * `@` les outils puis les conversations de tous les projets
 * (sélection = insertion de l'invocation dans le message), `/` en tête de
 * message liste les actions de la conversation (sélection = exécution).
 * La palette globale Ctrl K reste une surface distincte : ici on complète le
 * message en cours, on ne navigue pas dans l'application.
 */

export type ComposerPaletteMode = 'skills' | 'actions' | 'tools'

export interface ComposerPaletteTrigger {
  mode: ComposerPaletteMode
  /** Position du caractère déclencheur (`$` ou `/`) dans le message. */
  anchor: number
  query: string
}

export type ComposerAction = 'summary' | 'test' | 'switch-model' | 'handoff'

export type ComposerSlashItem = ComposerAction | SlashDirective['kind']

export interface ComposerActionItem {
  id: ComposerSlashItem
  label: string
  detail: string
}

export interface ComposerToolItem {
  id: string
  label: string
  detail: string
}

export const COMPOSER_TOOLS: ComposerToolItem[] = [
  { id: 'browser', label: 'browser', detail: 'Piloter ton Chrome avec le skill agent-browser' },
  ...COMPOSER_DIRECTIVES,
]

export const COMPOSER_ACTIONS: ComposerActionItem[] = [
  { id: 'summary', label: 'résumé', detail: 'Résumé de session : les changements et les éléments à terminer' },
  { id: 'switch-model', label: 'modèle', detail: 'Changer de provider, de modèle ou d’effort' },
  { id: 'handoff', label: 'continuer-ailleurs', detail: 'Id et consigne dans une nouvelle conversation' },
  { id: 'test', label: 'tester', detail: 'Proposer des vérifications ciblées' },
  { id: 'btw', label: 'btw', detail: 'By the way : une question à part, que l’agent ne garde pas en mémoire' },
  { id: 'fork', label: 'fork', detail: 'Lancer une copie qui a toute la mémoire, dans son propre worktree' },
]

const PROVENANCE_LABELS: Record<SkillProvenance, string> = {
  'claude-global': 'Global',
  'claude-plugin': 'Plugin',
  'claude-project': 'Projet',
  'codex-prompt': 'Codex',
  'agents-global': 'AGENTS',
  'agents-project': 'Projet',
  'grok-global': 'Grok',
  'grok-project': 'Projet',
}

function normalized(value: string): string {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
}

function matches(query: string, ...values: string[]): boolean {
  const needle = normalized(query.trim())
  return !needle || values.some((value) => normalized(value).includes(needle))
}

/**
 * Déclencheur sous le curseur : `$mot` n'importe où (skills), `/mot` seulement
 * en tête de message (actions). Un token avec espace n'est plus un déclencheur.
 */
export function paletteTrigger(message: string, cursor: number): ComposerPaletteTrigger | null {
  const upToCursor = message.slice(0, cursor)
  const tokenStart = Math.max(
    upToCursor.lastIndexOf(' '),
    upToCursor.lastIndexOf('\n'),
    upToCursor.lastIndexOf('\t'),
  ) + 1
  const token = upToCursor.slice(tokenStart)
  if (token.startsWith('$') && token.length <= 48) {
    return { mode: 'skills', anchor: tokenStart, query: token.slice(1) }
  }
  if (token.startsWith('@') && token.length <= 48) {
    return { mode: 'tools', anchor: tokenStart, query: token.slice(1) }
  }
  if (token.startsWith('/') && tokenStart === 0 && token.length <= 48) {
    return { mode: 'actions', anchor: 0, query: token.slice(1) }
  }
  return null
}

/** Skills du projet et favoris d'abord : ce sont eux qu'on invoque le plus. */
export function rankSkills(skills: SkillSummary[], projectId: string): SkillSummary[] {
  return skills
    .filter((skill) => skill.project_id === null || skill.project_id === projectId)
    .sort((left, right) => {
      const leftRank = (left.favorite ? 0 : 2) + (left.project_id === null ? 1 : 0)
      const rightRank = (right.favorite ? 0 : 2) + (right.project_id === null ? 1 : 0)
      return leftRank - rightRank || left.invocation.localeCompare(right.invocation)
    })
}

/** Le sidecar résout `@[Titre]` en id de conversation au moment du tour. */
export function conversationMention(title: string): string {
  return `@[${title.replace(/[\]\n]/g, ' ').trim()}]`
}

const CONVERSATION_SUGGESTIONS = 8

export interface ComposerPaletteItems {
  skills: SkillSummary[]
  actions: ComposerActionItem[]
  tools: ComposerToolItem[]
  conversations: ConversationReference[]
  count: number
  totalSkills: number
}

/** Les items vivent dans le composer : c'est lui qui tient la sélection ⏎. */
export function useComposerPaletteItems(
  trigger: ComposerPaletteTrigger | null,
  projectId: string,
  conversationId: string | null,
  provider: Provider | null = null,
): ComposerPaletteItems {
  const hasConversation = conversationId !== null
  const [skills, setSkills] = useState<SkillSummary[]>([])
  const [conversations, setConversations] = useState<ConversationReference[]>([])
  const open = trigger !== null
  const toolsOpen = trigger?.mode === 'tools'

  useEffect(() => {
    if (!toolsOpen) return
    let ignore = false
    const controller = new AbortController()
    void listConversationReferences('', 500, controller.signal)
      .then((loaded) => { if (!ignore) setConversations(loaded) })
      .catch(() => {})
    return () => {
      ignore = true
      controller.abort()
    }
  }, [toolsOpen])

  useEffect(() => {
    if (!open) return
    let ignore = false
    const controller = new AbortController()
    void listSkills({ favoriteProjectId: projectId, signal: controller.signal })
      .then((loaded) => { if (!ignore) setSkills(loaded) })
      .catch(() => {
        // Le popover affiche « aucun skill » ; l'invocation tapée reste valide.
      })
    return () => {
      ignore = true
      controller.abort()
    }
  }, [open, projectId])

  const ranked = useMemo(() => rankSkills(skills, projectId), [skills, projectId])
  const skillItems = useMemo(
    () => trigger?.mode === 'skills'
      ? ranked.filter((skill) => matches(trigger.query, skill.invocation, skill.name, skill.description, ...skill.triggers))
      : [],
    [ranked, trigger?.mode, trigger?.query],
  )
  const actionItems = useMemo(
    () => trigger?.mode === 'actions' && hasConversation
      ? COMPOSER_ACTIONS.filter((action) => ((action.id !== 'btw' && action.id !== 'fork') || provider === 'claude')
        && matches(trigger.query, action.label, action.detail))
      : [],
    [trigger?.mode, trigger?.query, hasConversation, provider],
  )
  const toolItems = useMemo(
    () => trigger?.mode === 'tools'
      ? COMPOSER_TOOLS.filter((tool) => matches(trigger.query, tool.label, tool.detail))
      : [],
    [trigger?.mode, trigger?.query],
  )
  const conversationItems = useMemo(
    () => trigger?.mode === 'tools'
      ? conversations
        .filter((item) => item.id !== conversationId && matches(trigger.query, item.title, item.project_name))
        .slice(0, CONVERSATION_SUGGESTIONS)
      : [],
    [conversations, conversationId, trigger?.mode, trigger?.query],
  )
  return {
    skills: skillItems,
    actions: actionItems,
    tools: toolItems,
    conversations: conversationItems,
    count: trigger?.mode === 'skills'
      ? skillItems.length
      : trigger?.mode === 'tools' ? toolItems.length + conversationItems.length : actionItems.length,
    totalSkills: ranked.length,
  }
}

const TOKEN_ICONS = { action: 'slash-square', skill: 'sparkle', tool: 'wrench' } as const

export type CommandTokenKind = keyof typeof TOKEN_ICONS

/** Pastille d'une commande : action `/`, skill `$` ou outil `@`, chacune avec
 *  son icône. Le caractère déclencheur ne s'affiche pas : l'icône le porte. */
export function CommandToken({ kind, children }: { kind: CommandTokenKind; children: ReactNode }) {
  return (
    <span className={kind === 'action' ? 'token' : `token is-${kind}`}>
      <Icon name={TOKEN_ICONS[kind]} size={13} />
      {children}
    </span>
  )
}

const MODE_LABELS: Record<ComposerPaletteMode, string> = {
  actions: 'Actions',
  skills: 'Skills',
  tools: 'Outils',
}

interface ComposerPaletteProps {
  trigger: ComposerPaletteTrigger
  items: ComposerPaletteItems
  selectedIndex: number
  onSelectedIndexChange: (index: number) => void
  onSkillPick: (skill: SkillSummary) => void
  onToolPick: (tool: ComposerToolItem) => void
  onConversationPick: (conversation: ConversationReference) => void
  onAction: (action: ComposerSlashItem) => void
  hasConversation: boolean
}

export function ComposerPalette({
  trigger,
  items,
  selectedIndex,
  onSelectedIndexChange,
  onSkillPick,
  onToolPick,
  onConversationPick,
  onAction,
  hasConversation,
}: ComposerPaletteProps) {
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    listRef.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest' })
  }, [selectedIndex])

  function row(key: string, index: number, pick: () => void, content: ReactNode, extraClass = '') {
    const selected = index === selectedIndex
    return (
      <button
        key={key}
        type="button"
        className={`composer-palette-row${extraClass}${selected ? ' is-selected' : ''}`}
        role="option"
        aria-selected={selected}
        onMouseEnter={() => onSelectedIndexChange(index)}
        // mousedown : le clic ne doit pas voler le focus du textarea.
        onMouseDown={(event) => { event.preventDefault(); pick() }}
      >
        {content}
        {selected ? <kbd className="composer-palette-key">Tab</kbd> : null}
      </button>
    )
  }

  return (
    <div className="composer-palette" role="dialog" aria-label={trigger.mode === 'skills' ? 'Skills disponibles' : trigger.mode === 'tools' ? 'Outils disponibles' : 'Actions de la conversation'}>
      <div className="composer-palette-list" role="listbox" ref={listRef}>
        <p className="composer-palette-section" role="presentation">{MODE_LABELS[trigger.mode]}</p>
        {items.count === 0 ? (
          <p className="composer-palette-empty">
            {trigger.mode === 'skills'
              ? 'Aucun skill ne correspond.'
              : trigger.mode === 'tools' ? 'Aucun outil ni conversation ne correspond.'
              : hasConversation ? 'Aucune action ne correspond.' : 'Les actions demandent une conversation ouverte.'}
          </p>
        ) : null}
        {trigger.mode === 'skills' ? items.skills.map((skill, index) => (
          row(skill.id, index, () => onSkillPick(skill), <>
            <CommandToken kind="skill">{skill.invocation}</CommandToken>
            <span className="composer-palette-description">{skill.description || skill.name}</span>
            <span className="composer-palette-source">{PROVENANCE_LABELS[skill.provenance]}</span>
          </>)
        )) : trigger.mode === 'tools' ? (
          <>
            {items.tools.map((tool, index) => (
              row(tool.id, index, () => onToolPick(tool), <>
                <CommandToken kind="tool">{tool.label}</CommandToken>
                <span className="composer-palette-description">{tool.detail}</span>
              </>)
            ))}
            {items.conversations.length > 0 ? (
              <p className="composer-palette-section" role="presentation">Conversations</p>
            ) : null}
            {items.conversations.map((conversation, offset) => (
              row(conversation.id, items.tools.length + offset, () => onConversationPick(conversation), <>
                <Icon name="conversation" size={14} className="composer-palette-glyph" />
                <span className="composer-palette-description">{conversation.title}</span>
                <span className="composer-palette-source">{conversation.project_name}</span>
              </>, ' is-conversation')
            ))}
          </>
        ) : items.actions.map((action, index) => (
          row(action.id, index, () => onAction(action.id), <>
            <CommandToken kind="action">{action.label}</CommandToken>
            <span className="composer-palette-description">{action.detail}</span>
          </>)
        ))}
      </div>
      <footer className="composer-palette-footer">
        {trigger.mode !== 'actions' ? <span><b className="composer-palette-sigil">/</b> actions</span> : null}
        {trigger.mode !== 'skills' ? <span><b className="composer-palette-sigil is-skill">$</b> skills</span> : null}
        {trigger.mode !== 'tools' ? <span><b className="composer-palette-sigil is-tool">@</b> outils</span> : null}
        <span className="composer-palette-hint">↑ ↓ pour choisir</span>
      </footer>
    </div>
  )
}
