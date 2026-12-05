import { useLayoutEffect, useRef, type RefObject } from 'react'
import type { ComposerSegment } from './composerTokens'

/**
 * Calque posé sous le textarea du composer : il recopie le message en texte
 * transparent et ne dessine que le fond des invocations reconnues. Le texte
 * visible reste celui du textarea (curseur, sélection, correcteur intacts) ;
 * un décalage de calque ne peut donc que déplacer un fond, jamais le texte.
 */

/** Propriétés qui fixent la place de chaque caractère : le calque les copie
 *  du textarea, quel que soit le thème, le zoom de lecture ou la variante. */
const MIRRORED = [
  'boxSizing', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
  'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
  'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariant', 'fontStretch',
  'fontFeatureSettings', 'fontKerning', 'lineHeight', 'letterSpacing', 'wordSpacing',
  'textIndent', 'textTransform', 'tabSize', 'whiteSpace', 'overflowWrap', 'wordBreak',
] as const

function syncMirror(area: HTMLTextAreaElement, mirror: HTMLDivElement) {
  const style = getComputedStyle(area)
  for (const key of MIRRORED) mirror.style[key] = style[key]
  // La barre de défilement du textarea rétrécit sa ligne : même retrait ici.
  const scrollbar = area.offsetWidth - area.clientWidth
    - parseFloat(style.borderLeftWidth || '0') - parseFloat(style.borderRightWidth || '0')
  mirror.style.paddingRight = `${parseFloat(style.paddingRight || '0') + Math.max(0, scrollbar)}px`
  mirror.style.top = `${area.offsetTop}px`
  mirror.style.left = `${area.offsetLeft}px`
  mirror.style.width = `${area.offsetWidth}px`
  mirror.style.height = `${area.offsetHeight}px`
  mirror.scrollTop = area.scrollTop
}

export function ComposerHighlights({ segments, textareaRef }: {
  segments: readonly ComposerSegment[]
  textareaRef: RefObject<HTMLTextAreaElement | null>
}) {
  const mirrorRef = useRef<HTMLDivElement>(null)
  const last = segments.at(-1)?.text ?? ''

  // À chaque rendu : le textarea peut avoir été remonté (focus demandé) ou
  // redimensionné par la frappe ; l'observateur suit ensuite sa hauteur.
  useLayoutEffect(() => {
    const area = textareaRef.current
    const mirror = mirrorRef.current
    if (!area || !mirror) return
    const sync = () => syncMirror(area, mirror)
    sync()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(sync)
    observer?.observe(area)
    area.addEventListener('scroll', sync)
    return () => {
      observer?.disconnect()
      area.removeEventListener('scroll', sync)
    }
  })

  return (
    <div ref={mirrorRef} className="composer-highlights" aria-hidden="true">
      {segments.map((segment, index) => segment.kind === null
        ? segment.text
        : <mark key={index} className={`composer-token is-${segment.kind}`}>{segment.text}</mark>)}
      {/* Un saut de ligne final ouvre une ligne dans le textarea, pas dans un div. */}
      {last.endsWith('\n') ? ' ' : null}
    </div>
  )
}
