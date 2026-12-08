import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, expect, test } from 'bun:test'
import { useRef } from 'react'

if (typeof document === 'undefined') GlobalRegistrator.register()

const { cleanup, render } = await import('@testing-library/react')
const { useRowFlip } = await import('./useRowFlip')

const ROW = 34
const calls: Array<{ id: string; element: HTMLElement; keyframes: Keyframe[] }> = []
const originalAnimate = HTMLElement.prototype.animate
const originalOffsetTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetTop')

function List({ groups }: { groups: Array<[string, string[]]> }) {
  const ref = useRef<HTMLDivElement>(null)
  useRowFlip(ref)
  return (
    <div ref={ref}>
      {groups.map(([key, ids]) => (
        <div key={key} data-group-key={key}>
          <div data-flip-key={`head:${key}`}>{key}</div>
          {ids.map((id) => <div key={id} data-conversation-id={id}>{id}</div>)}
        </div>
      ))}
    </div>
  )
}

function install() {
  Object.defineProperty(HTMLElement.prototype, 'offsetTop', {
    configurable: true,
    get(this: HTMLElement) {
      const rows = [...document.querySelectorAll<HTMLElement>('[data-conversation-id], [data-flip-key]')]
      const index = rows.indexOf(this)
      return index < 0 ? 0 : index * ROW
    },
  })
  HTMLElement.prototype.animate = function (this: HTMLElement, keyframes: Keyframe[] | PropertyIndexedKeyframes | null) {
    calls.push({ id: this.dataset.conversationId ?? this.dataset.flipKey ?? '', element: this, keyframes: keyframes as Keyframe[] })
    return { finished: Promise.resolve(), cancel() {} } as unknown as Animation
  } as typeof HTMLElement.prototype.animate
}

afterEach(() => {
  cleanup()
  calls.length = 0
  HTMLElement.prototype.animate = originalAnimate
  if (originalOffsetTop) Object.defineProperty(HTMLElement.prototype, 'offsetTop', originalOffsetTop)
})

test('une conversation qui change de groupe glisse de son ancienne place, ses voisines suivent', () => {
  install()
  const { rerender } = render(<List groups={[['live', ['a']], ['plain', ['b', 'c', 'd']]]} />)
  expect(calls).toHaveLength(0)

  rerender(<List groups={[['live', ['a', 'c']], ['plain', ['b', 'd']]]} />)
  const moved = calls.find((call) => call.id === 'c')
  expect(moved?.keyframes[0]?.transform).toBe(`translateY(${2 * ROW}px)`)
  expect(moved?.keyframes[1]?.transform).toContain('scale(1.025)')
  expect(calls.find((call) => call.id === 'b')?.keyframes[0]?.transform).toBe(`translateY(${-ROW}px)`)
  expect(calls.find((call) => call.id === 'head:plain')?.keyframes[0]?.opacity).toBe(0)
  expect(calls.map((call) => call.id).sort()).toEqual(['b', 'c', 'head:plain'])
})

test('une conversation restée à sa hauteur se soulève quand même, les en-têtes déplacés apparaissent en fondu', () => {
  install()
  const { rerender } = render(<List groups={[['plain', ['a', 'b']]]} />)
  rerender(<List groups={[['live', ['a']], ['plain', ['b']]]} />)
  const lifted = calls.find((call) => call.id === 'a')
  expect(lifted?.keyframes[0]?.transform).toBe('translateY(0px)')
  expect(lifted?.keyframes[1]?.transform).toContain('scale(1.025)')
  expect(calls.find((call) => call.id === 'head:live')?.keyframes[0]?.opacity).toBe(0)
  expect(calls.find((call) => call.id === 'head:plain')?.keyframes[0]?.opacity).toBe(0)
  expect(calls.find((call) => call.id === 'b')?.keyframes[0]?.transform).toBe(`translateY(${-ROW}px)`)
})

test('un simple tri ou un grand remaniement ne fait rien glisser', () => {
  install()
  const { rerender } = render(<List groups={[['plain', ['a', 'b', 'c', 'd', 'e']]]} />)
  rerender(<List groups={[['plain', ['b', 'a', 'c', 'd', 'e']]]} />)
  expect(calls).toHaveLength(0)
  rerender(<List groups={[['other', ['b', 'a', 'c', 'd', 'e']]]} />)
  expect(calls).toHaveLength(0)
})

test("l'en-tête d'un groupe qui se vide s'efface en fondu puis quitte la page", async () => {
  install()
  const { rerender, container } = render(<List groups={[['live', ['a']], ['plain', ['b']]]} />)
  rerender(<List groups={[['plain', ['a', 'b']]]} />)
  const ghost = calls.find((call) => call.element.textContent === 'live')
  expect(ghost?.keyframes.map((frame) => frame.opacity)).toEqual([1, 0])
  expect(ghost?.element.getAttribute('aria-hidden')).toBe('true')
  expect(container.querySelectorAll('[data-flip-key]')).toHaveLength(1)
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(container.textContent).not.toContain('live')
})
