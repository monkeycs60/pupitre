import { useImperativeHandle, useLayoutEffect, useRef } from 'react'
import type { ClipboardEvent, KeyboardEvent, Ref } from 'react'
import {
  applyEdit,
  composerDocument,
  coverPills,
  deletionRange,
  pieceSpans,
  tokenEndingAt,
  type ComposerEdit,
  type ComposerPiece,
} from './composerDocument'
import type { ComposerTokenOptions } from './composerTokens'

/**
 * Champ riche du composer : le message reste une chaîne, affichée avec ses
 * commandes en pastilles insécables. Le navigateur ne modifie jamais le DOM
 * lui-même, sauf pendant une composition IME : chaque `beforeinput` est
 * rejoué sur la chaîne, puis le DOM est redessiné à partir d'elle.
 */

export interface ComposerFieldHandle {
  focus: (caret?: number) => void
  /** Sélection courante dans la chaîne, ou null si le champ n'a pas le focus. */
  selection: () => [number, number] | null
  /** Remplace [start, end] par `text`, annulable par Ctrl+Z, curseur après le texte. */
  replace: (start: number, end: number, text: string) => void
}

interface ComposerFieldProps {
  ref?: Ref<ComposerFieldHandle>
  value: string
  tokens: ComposerTokenOptions
  disabled: boolean
  autoFocus: boolean
  placeholder: string | null
  onChange: (value: string, caret: number) => void
  onCaretChange: (caret: number) => void
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void
  onPaste: (event: ClipboardEvent<HTMLDivElement>) => void
  onBlur: () => void
}

interface Snapshot {
  value: string
  caret: number
}

type EditKind = 'insert' | 'delete' | 'other'

const HISTORY_LIMIT = 200
const TYPING_PAUSE_MS = 1200

function rawOf(node: Node): string | null {
  return node instanceof HTMLElement ? node.dataset.raw ?? null : null
}

function isScaffold(node: Node): boolean {
  return node instanceof HTMLElement && (node.classList.contains('composer-tail') || node.classList.contains('composer-separator'))
}

function serialize(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return (node as Text).data
  if (!(node instanceof HTMLElement)) return ''
  const raw = rawOf(node)
  if (raw !== null) return raw
  if (isScaffold(node)) return ''
  if (node.tagName === 'BR') return '\n'
  const inner = Array.from(node.childNodes, serialize).join('')
  return (node.tagName === 'DIV' || node.tagName === 'P') && node.previousSibling !== null ? `\n${inner}` : inner
}

function textOf(root: HTMLElement): string {
  return Array.from(root.childNodes, serialize).join('')
}

function offsetAt(root: HTMLElement, node: Node, offset: number): number {
  let position = 0
  const children = Array.from(root.childNodes)
  if (node === root) {
    for (const child of children.slice(0, offset)) position += serialize(child).length
    return position
  }
  for (const child of children) {
    if (child === node || child.contains(node)) {
      const raw = rawOf(child)
      if (raw !== null) return position + (node === child && offset === 0 ? 0 : raw.length)
      if (child === node && child.nodeType === Node.TEXT_NODE) return position + Math.min(offset, (child as Text).data.length)
      const range = document.createRange()
      range.setStart(child, 0)
      range.setEnd(node, offset)
      return position + range.toString().length
    }
    position += serialize(child).length
  }
  return position
}

function pointAt(root: HTMLElement, target: number): [Node, number] {
  let position = 0
  const children = Array.from(root.childNodes)
  for (const [index, child] of children.entries()) {
    const length = serialize(child).length
    const next = children[index + 1]
    const afterNext = children[index + 2]
    const opensPill = next !== undefined && afterNext !== undefined && isScaffold(next) && rawOf(afterNext) !== null
    if (child.nodeType === Node.TEXT_NODE && (target < position + length || (target === position + length && !opensPill))) {
      return [child, target - position]
    }
    const pill = rawOf(child) !== null
    if (pill && target <= position) return [root, index]
    if (!pill && !isScaffold(child) && child.firstChild !== null && target <= position + length) {
      return [child.firstChild, target - position]
    }
    position += length
    if (pill && target === position) return next?.nodeType === Node.TEXT_NODE ? [next, 0] : [root, index + 1]
  }
  let end = children.length
  while (end > 0 && isScaffold(children[end - 1]!)) end -= 1
  return [root, end]
}

function readSelection(root: HTMLElement): [number, number] | null {
  const selection = document.getSelection()
  if (selection === null || selection.rangeCount === 0) return null
  const { anchorNode, focusNode } = selection
  if (anchorNode === null || focusNode === null || !root.contains(anchorNode) || !root.contains(focusNode)) return null
  const anchor = offsetAt(root, anchorNode, selection.anchorOffset)
  const focus = offsetAt(root, focusNode, selection.focusOffset)
  return anchor <= focus ? [anchor, focus] : [focus, anchor]
}

/**
 * Un même endroit du message a plusieurs positions DOM autour d'une pastille
 * (dedans, avant ou après les nœuds de fin) : le curseur posé sur l'une
 * d'elles coûterait une flèche sans bouger. Il revient sur la position unique.
 */
function strayCaret(root: HTMLElement, offset: number): boolean {
  const selection = document.getSelection()
  const node = selection?.anchorNode ?? null
  if (selection === null || node === null) return false
  const element = node instanceof HTMLElement ? node : node.parentElement
  const insidePill = element !== null && element !== root && element.closest('[data-raw]') !== null
  if (!insidePill && node !== root) return false
  const [expected, expectedOffset] = pointAt(root, offset)
  return node !== expected || selection.anchorOffset !== expectedOffset
}

function placeCaret(root: HTMLElement, start: number, end = start) {
  const selection = document.getSelection()
  if (selection === null) return
  const [anchorNode, anchorOffset] = pointAt(root, start)
  const [focusNode, focusOffset] = end === start ? [anchorNode, anchorOffset] : pointAt(root, end)
  selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset)
  const caret = selection.getRangeAt(0).getClientRects?.()[0]
  if (caret === undefined) return
  const box = root.getBoundingClientRect()
  if (caret.bottom > box.bottom) root.scrollTop += caret.bottom - box.bottom + 4
  else if (caret.top < box.top) root.scrollTop -= box.top - caret.top + 4
}

function pillNode(piece: Extract<ComposerPiece, { kind: 'pill' }>, fresh: boolean): HTMLSpanElement {
  const pill = document.createElement('span')
  pill.className = `${piece.family === 'action' ? 'token' : `token is-${piece.family}`}${fresh ? ' is-new' : ''}`
  pill.contentEditable = 'false'
  pill.dataset.raw = piece.text
  const sigil = document.createElement('span')
  sigil.className = 'composer-pill-sigil'
  sigil.textContent = piece.sigil
  pill.append(sigil, piece.label)
  if (piece.tail !== '') {
    const tail = document.createElement('span')
    tail.className = 'composer-pill-sigil'
    tail.textContent = piece.tail
    pill.append(tail)
  }
  return pill
}

function scaffold(tag: 'br' | 'img', className: string): HTMLElement {
  const node = document.createElement(tag)
  node.className = className
  if (node instanceof HTMLImageElement) node.alt = ''
  return node
}

function signature(pieces: readonly ComposerPiece[]): string {
  return pieces.map((piece) => `${piece.kind}${piece.kind === 'text' ? '' : piece.family}:${piece.text}`).join('\u0000')
}

/** Redessine le champ ; garde les pastilles déjà là pour ne pas rejouer leur entrée. */
function renderPieces(root: HTMLElement, pieces: readonly ComposerPiece[], animate: boolean) {
  const kept = new Map<string, HTMLElement[]>()
  for (const node of Array.from(root.childNodes)) {
    const raw = rawOf(node)
    if (raw !== null && node instanceof HTMLElement) kept.set(raw, [...(kept.get(raw) ?? []), node])
  }
  // WebKit ne pose pas le curseur avant un élément non éditable en début de
  // ligne, ni après lui en fin de champ : l'image vide lui donne une position.
  const nodes = pieces.flatMap<Node>((piece, index) => {
    if (piece.kind === 'text') return [document.createTextNode(piece.text)]
    if (piece.kind === 'pending') {
      const span = document.createElement('span')
      span.className = `composer-pending is-${piece.family}`
      span.textContent = piece.text
      return [span]
    }
    const pill = kept.get(piece.text)?.shift() ?? pillNode(piece, animate)
    const previous = pieces[index - 1]
    return previous === undefined || previous.text.endsWith('\n') ? [scaffold('img', 'composer-separator'), pill] : [pill]
  })
  const last = pieces.at(-1)
  if (last?.kind === 'pill') nodes.push(scaffold('img', 'composer-separator'))
  if (last !== undefined && (last.kind === 'pill' || last.text.endsWith('\n'))) nodes.push(scaffold('br', 'composer-tail'))
  // Une pastille sortie du DOM, même réinsérée aussitôt, rejoue son animation
  // d'entrée : les autres nœuds s'insèrent autour d'elle.
  const wanted = new Set(nodes)
  for (const node of Array.from(root.childNodes)) if (!wanted.has(node)) node.remove()
  nodes.forEach((node, index) => {
    const at = root.childNodes[index] ?? null
    if (at !== node) root.insertBefore(node, at)
  })
}

export function ComposerField({
  ref,
  value,
  tokens,
  disabled,
  autoFocus,
  placeholder,
  onChange,
  onCaretChange,
  onKeyDown,
  onPaste,
  onBlur,
}: ComposerFieldProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const stateRef = useRef({
    value,
    caret: value.length,
    open: null as number | null,
    composing: false,
    native: false,
    rendered: null as string | null,
    undo: [] as Snapshot[],
    redo: [] as Snapshot[],
    typing: null as { kind: EditKind; at: number; caret: number } | null,
    beforeComposition: null as Snapshot | null,
    pointer: false,
  })
  const latestRef = useRef({ tokens, onChange, onCaretChange })
  latestRef.current = { tokens, onChange, onCaretChange }

  function pieces(): ComposerPiece[] {
    const state = stateRef.current
    return composerDocument(state.value, latestRef.current.tokens, state.open)
  }

  function focused(): boolean {
    return rootRef.current !== null && document.activeElement === rootRef.current
  }

  function render(force = false, animate = false) {
    const root = rootRef.current
    const state = stateRef.current
    if (root === null || state.composing) return
    const next = pieces()
    const key = signature(next)
    if (!force && key === state.rendered) return
    renderPieces(root, next, animate && focused())
    state.rendered = key
    if (focused()) placeCaret(root, state.caret)
  }

  function remember(before: Snapshot, kind: EditKind, caretAfter: number) {
    const state = stateRef.current
    const now = Date.now()
    const last = state.typing
    const merges = kind !== 'other' && last !== null && last.kind === kind
      && now - last.at < TYPING_PAUSE_MS && last.caret === before.caret
    if (!merges) {
      state.undo.push(before)
      if (state.undo.length > HISTORY_LIMIT) state.undo.shift()
    }
    state.redo = []
    state.typing = kind === 'other' ? null : { kind, at: now, caret: caretAfter }
  }

  function commit(edit: ComposerEdit, kind: EditKind, open: number | null) {
    const state = stateRef.current
    const root = rootRef.current
    if (edit.value === state.value && edit.caret === state.caret && open === state.open) return
    if (edit.value !== state.value) remember({ value: state.value, caret: state.caret }, kind, edit.caret)
    const changed = edit.value !== state.value
    state.value = edit.value
    state.caret = edit.caret
    state.open = open
    render(false, true)
    if (root !== null && focused()) placeCaret(root, edit.caret)
    if (changed) latestRef.current.onChange(edit.value, edit.caret)
  }

  function restore(snapshot: Snapshot) {
    const state = stateRef.current
    state.typing = null
    state.value = snapshot.value
    state.caret = snapshot.caret
    state.open = null
    render(false, true)
    const root = rootRef.current
    if (root !== null && focused()) placeCaret(root, snapshot.caret)
    latestRef.current.onChange(snapshot.value, snapshot.caret)
  }

  function undo() {
    const state = stateRef.current
    const previous = state.undo.pop()
    if (previous === undefined) return
    state.redo.push({ value: state.value, caret: state.caret })
    restore(previous)
  }

  function redo() {
    const state = stateRef.current
    const next = state.redo.pop()
    if (next === undefined) return
    state.undo.push({ value: state.value, caret: state.caret })
    restore(next)
  }

  function currentRange(): [number, number] {
    const root = rootRef.current
    const state = stateRef.current
    const range = root === null ? null : readSelection(root)
    if (range === null) return coverPills(pieces(), state.caret, state.caret)
    // selectionchange arrive après la touche suivante quand on tape vite.
    if (range[0] !== state.caret || range[1] !== state.caret) {
      state.caret = range[0]
      state.typing = null
      if (state.open !== null && tokenEndingAt(state.value, latestRef.current.tokens, range[0]) !== state.open) state.open = null
    }
    return coverPills(pieces(), ...range)
  }

  /** Relit le DOM après une modification que le navigateur a faite lui-même (IME). */
  function reconcile() {
    const root = rootRef.current
    const state = stateRef.current
    if (root === null || state.composing) return
    const text = textOf(root)
    const caret = readSelection(root)?.[1] ?? text.length
    const before = state.beforeComposition ?? { value: state.value, caret: state.caret }
    state.beforeComposition = null
    state.native = false
    if (text !== before.value) remember(before, 'other', caret)
    const changed = text !== state.value
    state.value = text
    state.caret = caret
    state.open = tokenEndingAt(text, latestRef.current.tokens, caret)
    render(true, true)
    if (changed) latestRef.current.onChange(text, caret)
  }

  function handleBeforeInput(event: InputEvent) {
    const state = stateRef.current
    if (state.composing || event.inputType.includes('Composition')) return
    event.preventDefault()
    if (state.native) reconcile()
    const type = event.inputType
    if (type === 'historyUndo') return undo()
    if (type === 'historyRedo') return redo()
    if (type.startsWith('format')) return
    const doc = pieces()
    const tokens = latestRef.current.tokens
    const [start, end] = currentRange()
    if (type.startsWith('delete')) {
      const [from, to] = start !== end ? [start, end] : deletionRange(
        state.value, doc, start, type.includes('Backward'),
        type.includes('Word') ? 'word' : type.includes('Line') ? 'line' : 'char',
      )
      if (from === to) return
      const edit = applyEdit(state.value, doc, tokens, from, to, '')
      const open = state.open === null ? null : tokenEndingAt(edit.value, tokens, edit.caret)
      const removesPill = pieceSpans(doc).some((span) => span.piece.kind === 'pill' && span.start >= from && span.end <= to)
      return commit(edit, removesPill ? 'other' : 'delete', open === state.open ? open : null)
    }
    if (type === 'insertParagraph' || type === 'insertLineBreak') {
      return commit(applyEdit(state.value, doc, tokens, start, end, '\n'), 'other', null)
    }
    const text = (event.data ?? event.dataTransfer?.getData('text/plain') ?? '').replace(/\r\n?/g, '\n')
    if (type === 'insertReplacementText') {
      const target = event.getTargetRanges?.()[0]
      const root = rootRef.current
      const [from, to] = target !== undefined && root !== null
        ? coverPills(doc, offsetAt(root, target.startContainer, target.startOffset), offsetAt(root, target.endContainer, target.endOffset))
        : [start, end]
      return commit(applyEdit(state.value, doc, tokens, from, to, text), 'other', null)
    }
    if (text === '') return
    const edit = applyEdit(state.value, doc, tokens, start, end, text)
    const typed = type === 'insertText' && !/\s/u.test(text)
    commit(edit, 'insert', typed ? tokenEndingAt(edit.value, tokens, edit.caret) : null)
    if (/\s/u.test(text)) state.typing = null
  }

  function handleInput() {
    const root = rootRef.current
    const state = stateRef.current
    if (root === null) return
    state.native = true
    if (!state.composing) return reconcile()
    const text = textOf(root)
    if (text === state.value) return
    state.value = text
    state.caret = readSelection(root)?.[1] ?? text.length
    latestRef.current.onChange(text, state.caret)
  }

  function handleSelectionChange() {
    const root = rootRef.current
    const state = stateRef.current
    if (root === null || state.composing || !focused()) return
    const range = readSelection(root)
    if (range === null) return
    const [start, end] = range
    if (start !== end) return
    if (strayCaret(root, start)) placeCaret(root, start)
    if (start === state.caret) return
    state.caret = start
    state.typing = null
    if (state.open !== null && tokenEndingAt(state.value, latestRef.current.tokens, start) !== state.open) {
      state.open = null
      render(false, true)
    }
    latestRef.current.onCaretChange(start)
  }

  useLayoutEffect(() => {
    const state = stateRef.current
    if (value !== state.value && !state.composing) {
      state.value = value
      state.caret = value.length
      state.open = null
      state.undo = []
      state.redo = []
      state.typing = null
      render(true)
      return
    }
    render()
  })

  useLayoutEffect(() => {
    const root = rootRef.current
    if (root === null) return
    const compositionStart = () => {
      const state = stateRef.current
      state.beforeComposition = { value: state.value, caret: state.caret }
      state.composing = true
    }
    const compositionEnd = () => {
      const state = stateRef.current
      state.composing = false
      state.native = true
      // WebKit peut finir d'écrire le texte composé après compositionend.
      setTimeout(() => { if (stateRef.current.native) reconcile() }, 0)
    }
    root.addEventListener('beforeinput', handleBeforeInput)
    root.addEventListener('input', handleInput)
    root.addEventListener('compositionstart', compositionStart)
    root.addEventListener('compositionend', compositionEnd)
    document.addEventListener('selectionchange', handleSelectionChange)
    return () => {
      root.removeEventListener('beforeinput', handleBeforeInput)
      root.removeEventListener('input', handleInput)
      root.removeEventListener('compositionstart', compositionStart)
      root.removeEventListener('compositionend', compositionEnd)
      document.removeEventListener('selectionchange', handleSelectionChange)
    }
  }, [])

  useLayoutEffect(() => {
    const root = rootRef.current
    if (!autoFocus || root === null) return
    root.focus({ preventScroll: true })
    placeCaret(root, stateRef.current.value.length)
  }, [autoFocus])

  useImperativeHandle(ref, () => ({
    focus(caret) {
      const root = rootRef.current
      const state = stateRef.current
      if (root === null) return
      root.focus({ preventScroll: true })
      state.caret = Math.min(caret ?? state.value.length, state.value.length)
      placeCaret(root, state.caret)
      if (state.caret === 0) root.scrollTop = 0
      else if (state.caret === state.value.length) root.scrollTop = root.scrollHeight
    },
    selection() {
      const root = rootRef.current
      return root !== null && focused() ? readSelection(root) : null
    },
    replace(start, end, text) {
      const root = rootRef.current
      const state = stateRef.current
      root?.focus({ preventScroll: true })
      commit(applyEdit(state.value, pieces(), latestRef.current.tokens, start, end, text), 'other', null)
    },
  }), [])

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    onKeyDown(event)
    if (event.defaultPrevented) return
    const state = stateRef.current
    const key = event.key.toLowerCase()
    const root = rootRef.current
    if (root !== null) {
      const range = readSelection(root)
      if (range !== null && range[0] === range[1] && strayCaret(root, range[0])) placeCaret(root, range[0])
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !state.composing && (key === 'z' || (key === 'y' && !event.shiftKey))) {
      event.preventDefault()
      if (key === 'z' && !event.shiftKey) undo()
      else redo()
      return
    }
    if (event.key === 'Tab' && !event.shiftKey && state.open !== null) {
      event.preventDefault()
      const caret = currentRange()[1]
      if (/\s/u.test(state.value[caret] ?? '')) commit({ value: state.value, caret: caret + 1 }, 'other', null)
      else commit(applyEdit(state.value, pieces(), latestRef.current.tokens, caret, caret, ' '), 'other', null)
    }
  }

  function copySelection(event: ClipboardEvent<HTMLDivElement>): [number, number] | null {
    const [start, end] = currentRange()
    if (start === end) return null
    event.preventDefault()
    event.clipboardData.setData('text/plain', stateRef.current.value.slice(start, end))
    return [start, end]
  }

  function handleCut(event: ClipboardEvent<HTMLDivElement>) {
    const range = copySelection(event)
    if (range === null) return
    const state = stateRef.current
    commit(applyEdit(state.value, pieces(), latestRef.current.tokens, range[0], range[1], ''), 'other', null)
  }

  function handlePaste(event: ClipboardEvent<HTMLDivElement>) {
    event.preventDefault()
    const hasImage = Array.from(event.clipboardData.items).some((item) => item.type.startsWith('image/'))
    const text = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n')
    if (!hasImage && text !== '') {
      const state = stateRef.current
      const [start, end] = currentRange()
      commit(applyEdit(state.value, pieces(), latestRef.current.tokens, start, end, text), 'other', null)
    }
    onPaste(event)
  }

  /** Un focus donné par script ou au clavier reprend le curseur là où il était. */
  function handleFocus() {
    const root = rootRef.current
    const state = stateRef.current
    if (root !== null && !state.pointer) placeCaret(root, state.caret)
    state.pointer = false
  }

  function handleBlur() {
    const state = stateRef.current
    if (state.open !== null) {
      state.open = null
      render()
    }
    onBlur()
  }

  return (
    <div
      ref={rootRef}
      className={`composer-field${disabled ? ' is-disabled' : ''}`}
      role="textbox"
      aria-multiline="true"
      aria-label="Message"
      aria-placeholder={placeholder ?? undefined}
      aria-disabled={disabled || undefined}
      contentEditable={!disabled}
      tabIndex={disabled ? -1 : 0}
      spellCheck
      onKeyDown={handleKeyDown}
      onCopy={(event) => { copySelection(event) }}
      onCut={handleCut}
      onPaste={handlePaste}
      onMouseDown={() => { stateRef.current.pointer = !focused() }}
      onFocus={handleFocus}
      onBlur={handleBlur}
    />
  )
}
