import { Children, createContext, isValidElement, memo, useContext, useMemo, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import Mermaid from './Mermaid'
import { ActionSendContext, TaskSelectionContext, TaskStashContext, TaskToggleContext, stashKey } from './taskToggle'
import type { SectionKind, StashState } from './taskToggle'
import { ActionFormatContext, headingKind } from './actionHeadings'
import type { ActionFormat } from './actionHeadings'
import { mediaUrl } from './transport'
import { ExternalLink, LocalFileLink, localFilePath } from './externalLink'
import { FileCitation } from './FileCitation'
import PupitreUi from './PupitreUi'
import { OptionMark } from './OptionMark'
import { ScoreGauge } from './ScoreGauge'
import { PUPITRE_UI_LANGUAGE } from './pupitreUiSpec'
import { Icon } from './Icon'

/** GFM : tableaux, listes de tâches, barré, autolinks. */
const REMARK_PLUGINS = [remarkGfm, remarkDetails]

interface TaskContextValue {
  checked: boolean
  label: string
  toggle: () => void
}

interface SectionRange {
  kind: SectionKind
  /** Lignes 1-indexées, bornes incluses, dans la source normalisée. */
  from: number
  to: number
}

const MARKDOWN_SCOPE = createContext('global')
const INSIDE_PRE = createContext(false)
const MARKDOWN_IMAGE_CONTEXT = createContext<{
  onOpen?: (src: string, alt: string) => void
  onLoad?: () => void
}>({})
const TASK_CONTEXT = createContext<TaskContextValue | null>(null)
/** Rang de l'élément dans sa liste, fourni par NumberedList. */
const TASK_INDEX = createContext(1)
/** Nombre d'éléments de la liste, fourni par NumberedList. */
const TASK_COUNT = createContext(1)
const SECTIONS = createContext<SectionRange[]>([])
const STREAMING = createContext(false)
/** Note sur 10 retirée de la fin d'une ligne d'action, par numéro de ligne source. */
const SCORES = createContext<Map<number, number>>(new Map())

function hash(text: string): string {
  let value = 2_166_136_261
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index)
    value = Math.imul(value, 16_777_619)
  }
  return (value >>> 0).toString(36)
}

function nodeText(node: any): string {
  if (!node) return ''
  if (typeof node.value === 'string') return node.value
  if (!Array.isArray(node.children)) return ''
  return node.children.map(nodeText).join('')
}

/**
 * Convertit les listes des blocs DO THIS et FOLLOW-UP en cases à cocher GFM, et
 * retient l'intervalle de lignes de chaque section : c'est ce qui permet
 * ensuite de savoir si une case cochée est une action ou une piste, sans
 * polluer le Markdown d'un marqueur.
 */
const TRAILING_SCORE = /\s+\(?(\d{1,2}(?:[.,]\d)?)\s*\/\s*10\)?\s*$/u

function normalizeActionChecklists(markdown: string, format: ActionFormat): {
  source: string
  sections: SectionRange[]
  scores: Map<number, number>
} {
  const lines = markdown.split('\n')
  const sections: SectionRange[] = []
  const scores = new Map<number, number>()
  let current: SectionRange | null = null
  const withoutScore = (line: string, lineNumber: number) => {
    if (line.includes(' OU ')) return line
    const match = line.match(TRAILING_SCORE)
    if (!match) return line
    const value = Number(match[1].replace(',', '.'))
    if (!(value >= 0 && value <= 10)) return line
    scores.set(lineNumber, value)
    return line.slice(0, match.index)
  }

  const close = (lastLine: number) => {
    if (current) {
      sections.push({ ...current, to: lastLine })
      current = null
    }
  }

  const source = lines.map((line, offset) => {
    const lineNumber = offset + 1
    const heading = headingKind(line, format)
    if (heading) {
      close(lineNumber - 1)
      current = { kind: heading, from: lineNumber, to: lines.length }
      return line
    }
    if (current === null) return line
    // Un titre de niveau quelconque ferme la section en cours.
    if (/^#{1,6}\s/u.test(line.trim())) {
      close(lineNumber - 1)
      return line
    }
    if (current.kind === 'do-this' && /^\s*\d+[.)]\s+/u.test(line)) {
      return withoutScore(line.replace(/^(\s*)\d+[.)]\s+/u, '$1- [ ] '), lineNumber)
    }
    if (current.kind === 'follow-up' && /^\s*(?:[-*]|\d+[.)])\s+(?!\[[ xX]\])/u.test(line)) {
      return withoutScore(line.replace(/^(\s*)(?:[-*]|\d+[.)])\s+/u, '$1- [ ] '), lineNumber)
    }
    return line
  }).join('\n')

  close(lines.length)
  return { source, sections, scores }
}

/**
 * Regroupe les blocs d'actions d'une réponse dans un seul panneau : chaque
 * bloc devient une colonne, son titre un en-tête avec le nombre de lignes.
 */
function rehypeActionPanel(sections: SectionRange[]) {
  return (tree: any) => {
    if (sections.length === 0 || !Array.isArray(tree?.children)) return
    const sectionOf = (node: any) => {
      const line = node?.position?.start?.line
      return typeof line === 'number' ? sections.find((section) => line >= section.from && line <= section.to) : undefined
    }
    const children: any[] = []
    let panel: any = null
    let column: any = null
    for (const child of tree.children) {
      const section = child.type === 'element' ? sectionOf(child) : undefined
      if (!section) {
        if (panel && child.type === 'text' && !child.value.trim()) continue
        panel = null
        column = null
        children.push(child)
        continue
      }
      if (!panel) {
        panel = { type: 'element', tagName: 'div', properties: { className: ['action-panel'] }, children: [] }
        children.push(panel)
      }
      const isHeading = child.position.start.line === section.from
      if (!column || isHeading || column.properties.dataKind !== section.kind) {
        column = { type: 'element', tagName: 'section', properties: { className: ['action-column'], dataKind: section.kind }, children: [] }
        panel.children.push(column)
      }
      column.children.push(isHeading
        ? { type: 'element', tagName: 'header', properties: { className: ['action-column-head'], dataKind: section.kind }, children: [] }
        : child)
    }
    tree.children = children
  }
}

const DETAILS_TOKEN = /<details(\s+open)?\s*>|<\/details\s*>|<summary>([\s\S]*?)<\/summary>/giu

function plainHtmlText(value: string): string {
  return value.replace(/<[^>]*>/gu, '').replace(/\s+/gu, ' ').trim()
}

function remarkDetails() {
  const group = (parent: any) => {
    if (!Array.isArray(parent?.children)) return
    const out: any[] = []
    const stack: any[] = []
    const container = () => (stack.length > 0 ? stack[stack.length - 1].children : out)
    const pushText = (value: string) => {
      const text = plainHtmlText(value)
      if (text) container().push({ type: 'paragraph', children: [{ type: 'text', value: text }] })
    }
    for (const child of parent.children) {
      if (child.type !== 'html' || !/<\/?details\b/iu.test(child.value)) {
        container().push(child)
        continue
      }
      let last = 0
      for (const match of child.value.matchAll(DETAILS_TOKEN)) {
        pushText(child.value.slice(last, match.index))
        last = match.index + match[0].length
        if (match[0].startsWith('</')) {
          stack.pop()
        } else if (match[0].toLowerCase().startsWith('<details')) {
          const details = {
            type: 'details',
            data: { hName: 'details', hProperties: { className: ['markdown-details'], ...(match[1] ? { open: true } : {}) } },
            children: [{ type: 'summary', data: { hName: 'summary' }, children: [{ type: 'text', value: 'Détails' }] }],
          }
          container().push(details)
          stack.push(details)
        } else if (stack.length > 0) {
          stack[stack.length - 1].children[0].children[0].value = plainHtmlText(match[2]) || 'Détails'
        }
      }
      pushText(child.value.slice(last))
    }
    parent.children = out
    for (const child of out) group(child)
  }
  return group
}

const CALLOUTS: Record<string, { tone: string; label: string }> = {
  NOTE: { tone: 'accent', label: 'Note' },
  TIP: { tone: 'good', label: 'Conseil' },
  IMPORTANT: { tone: 'accent', label: 'Important' },
  WARNING: { tone: 'warn', label: 'Attention' },
  CAUTION: { tone: 'bad', label: 'Danger' },
}
const CALLOUT_MARK = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*([^\n]*)\n?/iu

function toCallout(quote: any): void {
  const paragraph = quote.children?.find((child: any) => child.type === 'element')
  const first = paragraph?.tagName === 'p' ? paragraph.children?.[0] : null
  const mark = first?.type === 'text' ? CALLOUT_MARK.exec(first.value) : null
  if (!mark) return
  const callout = CALLOUTS[mark[1].toUpperCase()]
  first.value = first.value.slice(mark[0].length)
  if (!first.value) paragraph.children.shift()
  if (paragraph.children.length === 0) quote.children.splice(quote.children.indexOf(paragraph), 1)
  quote.properties = { ...quote.properties, className: ['markdown-callout', `is-${callout.tone}`] }
  quote.children.unshift({
    type: 'element',
    tagName: 'p',
    properties: { className: ['markdown-callout-title'] },
    children: [{ type: 'text', value: mark[2].trim() || callout.label }],
  })
}

/** Balises dont le texte doit rester un seul nœud (code, formules, images). */
const NO_REVEAL = new Set(['code', 'pre', 'kbd', 'samp', 'svg', 'math', 'script', 'style', 'img'])

/**
 * Pendant l'écriture, chaque mot du bloc en cours naît dans son propre span
 * et sort du flou à son arrivée (`.md-word`). Seul le dernier bloc est
 * découpé : ceux déjà écrits restent du texte brut, et les clés des spans
 * (`span-0`, `span-1`…) ne bougent pas quand un mot s'ajoute au bout, donc
 * seuls les nouveaux mots s'animent.
 */
function rehypeRevealWords() {
  const wrap = (node: any) => {
    if (!Array.isArray(node?.children)) return
    node.children = node.children.flatMap((child: any) => {
      if (child?.type === 'element') {
        if (!NO_REVEAL.has(child.tagName)) wrap(child)
        return [child]
      }
      if (child?.type !== 'text' || typeof child.value !== 'string' || child.value.trim() === '') return [child]
      return child.value.split(/(\s+)/u).filter(Boolean).map((part: string) => /^\s+$/u.test(part)
        ? { type: 'text', value: part }
        : { type: 'element', tagName: 'span', properties: { className: ['md-word'] }, children: [{ type: 'text', value: part }] })
    })
  }
  return (tree: any) => {
    const blocks = Array.isArray(tree?.children) ? tree.children.filter((child: any) => child?.type === 'element') : []
    const last = blocks.at(-1)
    if (last && !NO_REVEAL.has(last.tagName)) wrap(last)
  }
}

function rehypeCallouts() {
  const visit = (node: any) => {
    if (!Array.isArray(node?.children)) return
    for (const child of node.children) {
      if (child.type !== 'element') continue
      if (child.tagName === 'blockquote') toCallout(child)
      if (child.tagName === 'p') markMediaRow(child)
      visit(child)
    }
  }
  return visit
}

function markMediaRow(paragraph: any): void {
  const elements = paragraph.children.filter((child: any) => child.type === 'element')
  const onlyMedia = elements.length > 1
    && elements.every((child: any) => child.tagName === 'img')
    && paragraph.children.every((child: any) => child.type === 'element' || !String(child.value ?? '').trim())
  if (onlyMedia) paragraph.properties = { ...paragraph.properties, className: ['markdown-media-row'] }
}

/** Section d'appartenance d'un élément, d'après sa ligne dans la source. */
function sectionAt(sections: SectionRange[], line: number): SectionKind {
  return sections.find((section) => line >= section.from && line <= section.to)?.kind
    ?? 'do-this'
}

/** Sépare la case à cocher du corps : sans ça, chaque nœud inline du texte
 *  devient une colonne de la grille et la phrase part en morceaux. */
function splitCheckbox(children: any): { checkbox: any; body: any[] } {
  const items = Children.toArray(children)
  const isCheckbox = (child: any) => isValidElement(child)
    && (child.type === MarkdownTaskInput || child.type === 'input')
  return {
    checkbox: items.find(isCheckbox) ?? null,
    body: items.filter((child) => !isCheckbox(child)),
  }
}

/** Un clic sur un lien, ou une simple sélection de texte, ne doit rien cocher. */
function isPassiveClick(event: any): boolean {
  if (event.target?.closest?.('a, button, code')) return true
  const selection = window.getSelection()
  return selection !== null && !selection.isCollapsed
}

export interface TaskChoiceGroup {
  prompt: string | null
  choices: string[]
}

export function taskChoices(label: string, kind: SectionKind): TaskChoiceGroup | null {
  if (kind !== 'do-this' || !label.includes(' OU ')) return null
  const separator = label.lastIndexOf(':')
  const prompt = separator === -1 ? null : label.slice(0, separator).trim()
  const choiceSource = separator === -1 ? label : label.slice(separator + 1)
  const choices = choiceSource.split(' OU ').map((choice) => choice.trim()).filter(Boolean)
  if (choices.length < 2) return null
  if (prompt === null) choices[0] = choices[0].replace(/^Choisis\s+/iu, '')
  return { prompt, choices }
}

function choiceScore(choice: string): { text: string; score: number | null } {
  const match = choice.match(/^(.*\S)\s+\(?(\d{1,2}(?:[.,]\d)?)\/10\)?$/u)
  const text = (match ? match[1] : choice).replace(/^★\s*/u, '')
  const score = match ? Number(match[2].replace(',', '.')) : null
  return { text, score: score !== null && score <= 10 ? score : null }
}

function Star() {
  return <svg className="markdown-task-star" width="11" height="11" viewBox="0 0 16 16" aria-hidden="true"><path d="m8 1.5 1.9 4.1 4.5.5-3.4 3 1 4.4L8 11.2 4 13.5l1-4.4-3.4-3 4.5-.5Z" fill="currentColor" /></svg>
}

function MarkdownTaskItem({ node, children, props }: { node: any; children: any; props: any }) {
  const scope = useContext(MARKDOWN_SCOPE)
  const index = useContext(TASK_INDEX)
  const single = useContext(TASK_COUNT) === 1
  const kind = sectionAt(useContext(SECTIONS), node?.position?.start?.line ?? 0)
  const label = nodeText(node).trim()
  const choiceGroup = taskChoices(label, kind)
  const input = node.children.find((child: any) => child.tagName === 'input')
  const onToggle = useContext(TaskToggleContext)
  const stash = useContext(TaskStashContext)
  const selections = useContext(TaskSelectionContext)
  const selected = selections.find((action) => (
    action.scope === scope && action.kind === kind && action.index === index
  ))
  const [localChecked, setLocalChecked] = useState(Boolean(input.properties?.checked))
  const checked = onToggle ? selected !== undefined : localChecked
  const toggle = () => {
    const next = !checked
    if (!onToggle) setLocalChecked(next)
    onToggle?.({ scope, index, label, kind }, next)
  }
  const { checkbox, body } = splitCheckbox(children)
  const itemScore = useContext(SCORES).get(node?.position?.start?.line ?? 0)
  const recommended = kind === 'follow-up' && label.startsWith('★')
  if (choiceGroup !== null) {
    return (
      <li {...props} className={`${props.className ?? ''} markdown-task-item markdown-task-choice`.trim()}>
        <span className="markdown-task-number" aria-hidden="true">{index}</span>
        <span className="markdown-task-choice-content">
          {choiceGroup.prompt ? <span className="markdown-task-choice-prompt">{choiceGroup.prompt}</span> : null}
          <span className={`markdown-task-choice-options${selected ? ' has-selection' : ''}`}>
            {choiceGroup.choices.map((choice) => {
              const choiceLabel = choiceGroup.prompt
                ? `Réponse à « ${choiceGroup.prompt} » : ${choice}`
                : `Réponse choisie : ${choice}`
              const isSelected = selected?.label === choiceLabel
              const { text, score } = choiceScore(choice)
              const className = [
                choice.startsWith('★') ? 'is-recommended' : '',
                isSelected ? 'is-selected' : '',
              ].filter(Boolean).join(' ')
              return (
                <button
                  key={choice}
                  type="button"
                  className={className}
                  aria-pressed={isSelected}
                  aria-label={choice}
                  onClick={() => onToggle?.({ scope, index, label: choiceLabel, kind }, !isSelected)}
                >
                  <OptionMark />
                  <span className="markdown-task-choice-text">
                    {choice.startsWith('★') ? <Star /> : null}
                    {text}
                  </span>
                  {score !== null ? (
                    <ScoreGauge value={score} emphasis={choice.startsWith('★')} labelClassName="markdown-task-choice-score" />
                  ) : null}
                </button>
              )
            })}
          </span>
        </span>
      </li>
    )
  }
  return (
    <TASK_CONTEXT.Provider value={{ checked, label, toggle }}>
      <li
        {...props}
        className={`${props.className ?? ''} markdown-task-item${single ? ' is-single' : ''}${recommended ? ' is-recommended' : ''}${itemScore !== undefined ? ' has-score' : ''}${checked ? ' is-checked' : ''}`.trim()}
        // Toute la ligne est cliquable ; la case garde son propre onChange, d'où
        // le filtre sur la cible pour ne pas basculer deux fois.
        onClick={(event: any) => {
          if (event.target?.tagName === 'INPUT' || isPassiveClick(event)) return
          toggle()
        }}
      >
        {checkbox}
        {single ? null : <span className="markdown-task-number" aria-hidden="true">{index}</span>}
        <span className="markdown-task-body">{body}</span>
        {itemScore !== undefined ? <ScoreGauge value={itemScore} emphasis={recommended} /> : null}
        {kind === 'follow-up' && stash ? <StashButton state={stash.states[stashKey({ scope, index, kind })]} label={label} onStash={() => stash.stash({ scope, index, label, kind })} /> : null}
      </li>
    </TASK_CONTEXT.Provider>
  )
}

function StashButton({ state, label, onStash }: { state: StashState | undefined; label: string; onStash: () => void }) {
  const done = state === 'done'
  const error = typeof state === 'object' ? state.error : null
  return (
    <button
      type="button"
      className={`markdown-task-stash${done ? ' is-done' : ''}${error ? ' is-error' : ''}`}
      disabled={state === 'busy' || done}
      title={error ?? (done ? 'Dans la pile de tâches' : 'Garder pour plus tard dans la pile de tâches')}
      aria-label={done ? `Dans la pile : ${label}` : `Mettre dans la pile : ${label}`}
      onClick={onStash}
    >
      {done
        ? <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
        : <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m2.5 4 1.2 1.2L6 2.9M8 4h5.5M2.5 9.3l1.2 1.2L6 8.2M8 9.3h2.5M12.5 9v5M10 11.5h5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" /></svg>}
      <span>{done ? 'Dans la pile' : 'Plus tard'}</span>
    </button>
  )
}

/**
 * Numérote les éléments d'une liste : la conversion en cases à cocher perd la
 * numérotation d'origine, alors que c'est elle qu'on référence ensuite dans le
 * message (« Exécute les actions 2 et 4 »).
 */
function NumberedList({ ordered, children, props }: { ordered: boolean; children: any; props: any }) {
  let position = 0
  const count = Children.toArray(children).filter(isValidElement).length
  const items = Children.map(children, (child) => {
    if (!isValidElement(child)) return child
    position += 1
    return <TASK_INDEX.Provider value={position}>{child}</TASK_INDEX.Provider>
  })
  return (
    <TASK_COUNT.Provider value={count}>
      {ordered ? <ol {...props}>{items}</ol> : <ul {...props}>{items}</ul>}
    </TASK_COUNT.Provider>
  )
}

function MarkdownTaskInput({ node: _node, ...props }: any) {
  const task = useContext(TASK_CONTEXT)
  if (!task) return <input {...props} />
  return (
    <input
      {...props}
      type="checkbox"
      checked={task.checked}
      disabled={false}
      aria-label={task.label ? `Reprendre dans le message : ${task.label}` : 'Reprendre dans le message'}
      onChange={task.toggle}
    />
  )
}

const VIDEO_SOURCE = /\.(?:mp4|m4v|mov|webm)(?:[?#]|$)/iu

function MarkdownImage({ node: _node, src, alt, title, ...props }: any) {
  const { onOpen, onLoad } = useContext(MARKDOWN_IMAGE_CONTEXT)
  const mediaName = typeof src === 'string' && src.startsWith('/media/')
    ? decodeURIComponent(src.slice('/media/'.length))
    : null
  const resolvedSrc = mediaName === null ? src : mediaUrl(mediaName)
  const label = typeof alt === 'string' && alt.trim() ? alt.trim() : 'image'
  const caption = typeof title === 'string' && title.trim() ? title.trim() : null
  const isVideo = typeof src === 'string' && VIDEO_SOURCE.test(src)
  const zoom = onOpen && typeof resolvedSrc === 'string' ? () => onOpen(resolvedSrc, label) : null
  const media = isVideo
    ? <video className="markdown-media" src={resolvedSrc} aria-label={label} title={caption ?? label} controls muted playsInline preload="metadata" onLoadedData={onLoad} />
    : <img {...props} className="markdown-media" src={resolvedSrc} alt={alt} onLoad={onLoad} />
  const body = zoom === null ? media : isVideo ? (
    <span className="markdown-video">
      {media}
      <button type="button" className="markdown-video-zoom" aria-label={`Agrandir ${label.toLocaleLowerCase('fr-FR')}`} title="Agrandir" onClick={zoom}>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
    </span>
  ) : (
    <button
      type="button"
      className="event-image-button markdown-image-button"
      aria-label={`Agrandir ${label.toLocaleLowerCase('fr-FR')}`}
      onClick={zoom}
    >
      {media}
    </button>
  )
  if (caption === null) return body
  return <span className="markdown-figure">{body}<span className="markdown-figure-caption">{caption}</span></span>
}

/** Texte brut d'un bloc ```<language>, ou null si ce n'en est pas un. */
function fencedSource(node: any, language: string): string | null {
  const code = node?.children?.[0]
  if (code?.tagName !== 'code') return null
  const classes = code.properties?.className
  if (!Array.isArray(classes) || !classes.includes(`language-${language}`)) return null
  return code.children?.[0]?.value ?? null
}

const mermaidSource = (node: any) => fencedSource(node, 'mermaid')

function PupitreUiFence({ source }: { source: string }) {
  const { onOpen } = useContext(MARKDOWN_IMAGE_CONTEXT)
  return <PupitreUi source={source} scope={useContext(MARKDOWN_SCOPE)} streaming={useContext(STREAMING)} onImageOpen={onOpen} />
}

/** Bloc ```commit d'une tâche : le message que la file reprend pour le commit. */
function CommitBlock({ message }: { message: string }) {
  const format = useContext(ActionFormatContext)
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle')
  if (format.commitBlock === 'hidden') return null
  const [subject = '', ...rest] = message.trim().split('\n')
  const body = rest.join('\n').trim()
  const label = copyState === 'copied' ? 'Copié' : copyState === 'error' ? 'Copie impossible' : 'Copier le message de commit'
  return (
    <aside className="markdown-commit" aria-label="Message de commit proposé">
      <header>
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="2.6" stroke="currentColor" strokeWidth="1.4" /><path d="M1.5 8h4M10.5 8h4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>
        <span>Message de commit</span>
        <button type="button" className={`markdown-code-copy${copyState === 'copied' ? ' is-copied' : ''}`} aria-label={label} title={label} onClick={() => { void copyText(message.trim()).then(() => setCopyState('copied')).catch(() => setCopyState('error')) }}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="5.25" y="5.25" width="7.5" height="7.5" rx="1.25" stroke="currentColor" strokeWidth="1.2" /><path d="M10.5 5.25V4.5A1.25 1.25 0 0 0 9.25 3.25H4.5A1.25 1.25 0 0 0 3.25 4.5v4.75A1.25 1.25 0 0 0 4.5 10.5h.75" stroke="currentColor" strokeWidth="1.2" /></svg>
        </button>
      </header>
      <strong>{subject}</strong>
      {body ? <p>{body}</p> : null}
    </aside>
  )
}

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }
  const input = document.createElement('textarea')
  input.value = text
  input.style.position = 'fixed'
  input.style.opacity = '0'
  document.body.appendChild(input)
  input.select()
  const copied = document.execCommand('copy')
  input.remove()
  if (!copied) throw new Error('copie refusée')
}

function CopyablePre({ node, children, ...props }: any) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle')
  const source = nodeText(node).replace(/\n$/, '')
  const label = copyState === 'copied' ? 'Copié' : copyState === 'error' ? 'Copie impossible' : 'Copier le bloc'

  return (
    <div className="markdown-code-block">
      <button
        type="button"
        className={`markdown-code-copy${copyState === 'copied' ? ' is-copied' : ''}`}
        aria-label={label}
        title={label}
        onClick={() => {
          void copyText(source)
            .then(() => setCopyState('copied'))
            .catch(() => setCopyState('error'))
        }}
      >
        {copyState === 'copied' ? (
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M3.5 8.5 6.5 11.5 12.5 5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : (
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <rect x="5.25" y="5.25" width="7.5" height="7.5" rx="1.25" stroke="currentColor" strokeWidth="1.2" />
            <path d="M10.5 5.25V4.5A1.25 1.25 0 0 0 9.25 3.25H4.5A1.25 1.25 0 0 0 3.25 4.5v4.75A1.25 1.25 0 0 0 4.5 10.5h.75" stroke="currentColor" strokeWidth="1.2" />
          </svg>
        )}
      </button>
      <pre {...props}>{children}</pre>
    </div>
  )
}

function InlineCode({ node: _node, children, ...props }: any) {
  const insidePre = useContext(INSIDE_PRE)
  if (insidePre || typeof children !== 'string') return <code {...props}>{children}</code>
  return <FileCitation text={children}>{children}</FileCitation>
}

const COLUMN_LABELS: Record<SectionKind, string> = {
  'do-this': 'À toi',
  'follow-up': "L'agent peut enchaîner",
  ui: 'Réponses',
}

function countItems(node: any): number {
  if (!node || !Array.isArray(node.children)) return 0
  return node.children.reduce((total: number, child: any) => (
    total + (child.tagName === 'li' ? 1 : child.tagName === 'ul' || child.tagName === 'ol' ? countItems(child) : 0)
  ), 0)
}

function columnCount(kind: SectionKind, count: number): string {
  const s = count > 1 ? 's' : ''
  if (kind === 'do-this') return `${count} action${s} pour finir`
  if (kind === 'follow-up') return `${count} piste${s}`
  return `${count} réponse${s}`
}

function ActionColumnHead({ kind, count }: { kind: SectionKind; count: number }) {
  return (
    <header className={`action-column-head is-${kind}`}>
      <span className="action-column-mark" aria-hidden="true">
        <Icon name={kind === 'do-this' ? 'exclamation' : 'arrow-right'} size={15} />
      </span>
      <span className="action-column-title">{COLUMN_LABELS[kind]}</span>
      {count > 0 ? <span className="action-column-count">{columnCount(kind, count)}</span> : null}
    </header>
  )
}

const COLUMN_COUNT = createContext(0)

function ActionColumnHeadFor({ kind }: { kind: SectionKind }) {
  return <ActionColumnHead kind={kind} count={useContext(COLUMN_COUNT)} />
}

function ActionPanel({ node, children }: { node: any; children: any }) {
  const scope = useContext(MARKDOWN_SCOPE)
  const selections = useContext(TaskSelectionContext)
  const send = useContext(ActionSendContext)
  const onToggle = useContext(TaskToggleContext)
  const kinds = new Set((node?.children ?? []).map((child: any) => child.properties?.dataKind))
  const chosen = selections.filter((action) => action.scope === scope && action.kind !== 'ui')
  const answers = chosen.filter((action) => action.kind === 'do-this').length
  const ideas = chosen.filter((action) => action.kind === 'follow-up').length
  const summary = [
    answers ? `${answers} action${answers > 1 ? 's' : ''}` : null,
    ideas ? `${ideas} piste${ideas > 1 ? 's' : ''}` : null,
  ].filter(Boolean).join(' · ')
  return (
    <div className={`action-panel${kinds.size > 1 ? ' is-split' : ''}${kinds.has('do-this') ? ' has-do-this' : ''}`}>
      <div className="action-panel-columns">{children}</div>
      {onToggle ? (
        <footer className="action-panel-foot">
          <span>{summary ? `${summary} dans le message` : 'Coche ou choisis : le message se compose tout seul.'}</span>
          {summary && send ? <button type="button" className="action-panel-send" onClick={send}>Envoyer la sélection</button> : null}
        </footer>
      ) : null}
    </div>
  )
}

const COMPONENTS = {
  img: MarkdownImage,
  div: ({ node, className, children, ...props }: any) => (
    typeof className === 'string' && className.split(' ').includes('action-panel')
      ? <ActionPanel node={node}>{children}</ActionPanel>
      : <div className={className} {...props}>{children}</div>
  ),
  section: ({ node, className, children, ...props }: any) => (
    typeof className === 'string' && className.split(' ').includes('action-column')
      ? <COLUMN_COUNT.Provider value={countItems(node)}><section className={`action-column is-${node?.properties?.dataKind}`}>{children}</section></COLUMN_COUNT.Provider>
      : <section className={className} {...props}>{children}</section>
  ),
  header: ({ node, className, children, ...props }: any) => {
    if (typeof className !== 'string' || !className.split(' ').includes('action-column-head')) {
      return <header className={className} {...props}>{children}</header>
    }
    return <ActionColumnHeadFor kind={node?.properties?.dataKind} />
  },
  a: ({ node: _node, href, children, ...props }: any) => {
    const path = typeof href === 'string' ? localFilePath(href) : null
    if (path !== null) {
      return <LocalFileLink path={path} className={props.className} title={props.title} ariaLabel={props['aria-label']}>{children}</LocalFileLink>
    }
    if (typeof href === 'string' && /^https?:\/\//i.test(href)) {
      return <ExternalLink href={href} title={props.title}>{children}</ExternalLink>
    }
    return <a href={href} {...props}>{children}</a>
  },
  /** Les tableaux larges défilent au lieu de déborder de la bulle. */
  table: ({ node: _node, ...props }: any) => (
    <div className="markdown-table-wrap">
      <table {...props} />
    </div>
  ),
  ul: ({ node: _node, children, ...props }: any) => (
    <NumberedList ordered={false} props={props}>{children}</NumberedList>
  ),
  ol: ({ node: _node, children, ...props }: any) => (
    <NumberedList ordered props={props}>{children}</NumberedList>
  ),
  li: ({ node, children, ...props }: any) => {
    const input = node?.children?.find((child: any) => child.tagName === 'input')
    if (!input) return <li {...props}>{children}</li>
    return <MarkdownTaskItem node={node} props={props}>{children}</MarkdownTaskItem>
  },
  input: MarkdownTaskInput,
  pre: ({ node, children, ...props }: any) => {
    const chart = mermaidSource(node)
    if (chart !== null) return <Mermaid chart={chart} />
    const ui = fencedSource(node, PUPITRE_UI_LANGUAGE)
    if (ui !== null) return <PupitreUiFence source={ui} />
    const commit = fencedSource(node, 'commit')
    if (commit !== null) return <CommitBlock message={commit} />
    return <INSIDE_PRE.Provider value><CopyablePre node={node} {...props}>{children}</CopyablePre></INSIDE_PRE.Provider>
  },
  code: InlineCode,
}

/** Rendu Markdown unique de l'app : tout passe par ici pour rester cohérent. */
export default memo(MarkdownImpl)

function MarkdownImpl({
  children,
  scope,
  onImageOpen,
  onImageLoad,
  streaming = false,
}: {
  children: string
  scope?: string
  onImageOpen?: (src: string, alt: string) => void
  onImageLoad?: () => void
  /** Réponse encore en cours d'écriture : un bloc incomplet n'est pas une erreur. */
  streaming?: boolean
}) {
  const format = useContext(ActionFormatContext)
  const { source, sections, scores, rehypePlugins } = useMemo(() => {
    const normalized = normalizeActionChecklists(children, format)
    const plugins: any[] = [rehypeCallouts, [rehypeActionPanel, normalized.sections]]
    if (streaming) plugins.push(rehypeRevealWords)
    return { ...normalized, rehypePlugins: plugins as any }
  }, [children, format, streaming])
  return (
    // `scope` identifie le message : l'état des cases survit alors à une
    // reformulation du texte, là où un hash du contenu le réinitialisait.
    <MARKDOWN_SCOPE.Provider value={scope ?? hash(source)}>
      <MARKDOWN_IMAGE_CONTEXT.Provider value={{ onOpen: onImageOpen, onLoad: onImageLoad }}>
        <SECTIONS.Provider value={sections}>
          <SCORES.Provider value={scores}>
          <STREAMING.Provider value={streaming}>
            <ReactMarkdown remarkPlugins={REMARK_PLUGINS} rehypePlugins={rehypePlugins} components={COMPONENTS}>
              {source}
            </ReactMarkdown>
          </STREAMING.Provider>
          </SCORES.Provider>
        </SECTIONS.Provider>
      </MARKDOWN_IMAGE_CONTEXT.Provider>
    </MARKDOWN_SCOPE.Provider>
  )
}
