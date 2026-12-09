import { afterEach, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { createElement, useState } from 'react'

if (typeof document === 'undefined') GlobalRegistrator.register()

const { cleanup, fireEvent, render, screen } = await import('@testing-library/react')
const { ComposerField } = await import('./ComposerField')

afterEach(cleanup)

const tokens = {
  skills: new Set(['message-humain', 'deploy']),
  tools: ['browser'],
  directives: ['btw', 'fork'],
  actionPending: false,
}

let current = ''

function Harness({ initial = '' }: { initial?: string }) {
  const [value, setValue] = useState(initial)
  current = value
  return createElement(ComposerField, {
    value,
    tokens,
    disabled: false,
    autoFocus: true,
    placeholder: 'Réponds',
    onChange: setValue,
    onCaretChange: () => undefined,
    onKeyDown: () => undefined,
    onPaste: () => undefined,
    onBlur: () => undefined,
  })
}

function field(): HTMLElement {
  return screen.getByRole('textbox', { name: 'Message' })
}

function caretAtEnd() {
  const selection = document.getSelection()!
  selection.selectAllChildren(field())
  selection.collapseToEnd()
}

function input(inputType: string, data: string | null = null) {
  fireEvent(field(), new InputEvent('beforeinput', { inputType, data, bubbles: true, cancelable: true }))
}

function type(text: string) {
  for (const character of text) input('insertText', character)
}

test('une chaîne s’affiche en pastilles insécables qui gardent leur texte', () => {
  render(createElement(Harness, { initial: '$message-humain rédige, puis @browser et $HOME' }))
  const pills = Array.from(field().querySelectorAll('.token'))
  expect(pills.map((pill) => [pill.className, pill.getAttribute('contenteditable'), pill.textContent])).toEqual([
    ['token is-skill', 'false', '$message-humain'],
    ['token is-tool', 'false', '@browser'],
  ])
  expect(field().textContent).toBe('$message-humain rédige, puis @browser et $HOME')
})

test('le jeton tapé reste du texte jusqu’à l’espace, puis devient une pastille', () => {
  render(createElement(Harness))
  type('relis $deploy')
  expect(field().querySelector('.composer-pending')?.textContent).toBe('$deploy')
  expect(field().querySelector('.token')).toBeNull()
  type(' ')
  expect(current).toBe('relis $deploy ')
  expect(field().querySelector('.token.is-skill')?.textContent).toBe('$deploy')
})

test('une pastille posée reste dans le DOM pendant la frappe, son entrée ne se rejoue pas', async () => {
  render(createElement(Harness))
  type('relis $deploy ')
  const pill = field().querySelector('.token.is-skill')
  expect(pill?.className).toContain('is-new')
  const removed: Node[] = []
  const observer = new MutationObserver((records) => records.forEach((record) => removed.push(...record.removedNodes)))
  observer.observe(field(), { childList: true })
  type('puis @browser et la suite')
  input('deleteContentBackward')
  await Promise.resolve()
  observer.disconnect()
  expect(current).toBe('relis $deploy puis @browser et la suit')
  expect(field().querySelector('.token.is-skill')).toBe(pill)
  expect(removed).not.toContain(pill)
  expect(removed.filter((node) => node instanceof HTMLElement && node.classList.contains('token'))).toEqual([])
})

test('Tab valide le jeton en cours sans quitter le champ', () => {
  render(createElement(Harness))
  type('/btw')
  fireEvent.keyDown(field(), { key: 'Tab' })
  expect(current).toBe('/btw ')
  expect(field().querySelector('.token')?.textContent).toBe('/btw')
})

test('Retour arrière efface la pastille d’un coup, Ctrl+Z la rend, Ctrl+Maj+Z la reprend', () => {
  render(createElement(Harness, { initial: 'dis $deploy' }))
  caretAtEnd()
  input('deleteContentBackward')
  expect(current).toBe('dis ')
  expect(field().querySelector('.token')).toBeNull()
  fireEvent.keyDown(field(), { key: 'z', ctrlKey: true })
  expect(current).toBe('dis $deploy')
  expect(field().querySelector('.token')?.textContent).toBe('$deploy')
  fireEvent.keyDown(field(), { key: 'Z', ctrlKey: true, shiftKey: true })
  expect(current).toBe('dis ')
})

test('Ctrl+Z annule la frappe mot par mot', () => {
  render(createElement(Harness, { initial: 'un ' }))
  caretAtEnd()
  type('deux trois')
  expect(current).toBe('un deux trois')
  fireEvent.keyDown(field(), { key: 'z', ctrlKey: true })
  expect(current).toBe('un deux ')
  fireEvent.keyDown(field(), { key: 'z', ctrlKey: true })
  expect(current).toBe('un ')
})

test('Entrée et Maj+Entrée insèrent un saut de ligne, jamais un bloc', () => {
  render(createElement(Harness, { initial: 'ligne' }))
  caretAtEnd()
  input('insertLineBreak')
  expect(current).toBe('ligne\n')
  expect(field().querySelector('br.composer-tail')).not.toBeNull()
  input('insertParagraph')
  expect(current).toBe('ligne\n\n')
  expect(field().querySelector('div, p')).toBeNull()
})

test('le collage entre en texte brut et forme les pastilles qu’il contient', () => {
  render(createElement(Harness, { initial: 'avant ' }))
  caretAtEnd()
  const clipboardData = {
    items: [{ type: 'text/plain' }, { type: 'text/html' }],
    getData: (type: string) => type === 'text/plain' ? '$deploy\r\nsur <b>prod</b>' : '<b>gras</b>',
  }
  fireEvent.paste(field(), { clipboardData })
  expect(current).toBe('avant $deploy\nsur <b>prod</b>')
  expect(field().querySelector('b')).toBeNull()
  expect(field().querySelector('.token.is-skill')).not.toBeNull()
})

test('copier une pastille copie la commande telle qu’elle partira', () => {
  render(createElement(Harness, { initial: '/btw quel port' }))
  document.getSelection()!.selectAllChildren(field())
  let copied = ''
  fireEvent.copy(field(), { clipboardData: { setData: (_type: string, text: string) => { copied = text } } })
  expect(copied).toBe('/btw quel port')
})

test('une valeur posée de l’extérieur remplace le contenu et oublie l’historique', () => {
  const view = render(createElement(ComposerField, {
    value: 'brouillon', tokens, disabled: false, autoFocus: false, placeholder: null,
    onChange: () => undefined, onCaretChange: () => undefined, onKeyDown: () => undefined,
    onPaste: () => undefined, onBlur: () => undefined,
  }))
  view.rerender(createElement(ComposerField, {
    value: '@browser ouvre la page', tokens, disabled: false, autoFocus: false, placeholder: null,
    onChange: () => undefined, onCaretChange: () => undefined, onKeyDown: () => undefined,
    onPaste: () => undefined, onBlur: () => undefined,
  }))
  expect(field().textContent).toBe('@browser ouvre la page')
  expect(field().querySelector('.token.is-tool')).not.toBeNull()
})
