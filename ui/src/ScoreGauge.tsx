import { useState } from 'react'
import type { CSSProperties } from 'react'
import { mediaUrl } from './transport'
import { useImageLookup } from './imageLookup'
import type { ImageQuery } from './imageLookup'

function formatScore(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toLocaleString('fr-FR', { maximumFractionDigits: 1 })
}

/**
 * Note sur une échelle : des segments jusqu'à 10, une barre continue au-delà.
 * La valeur reste écrite à côté, la jauge n'en est que la lecture rapide.
 */
export function ScoreGauge({ value, max = 10, emphasis = false, labelClassName = 'score-gauge-label' }: {
  value: number
  max?: number
  emphasis?: boolean
  labelClassName?: string
}) {
  const ratio = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0
  const segmented = Number.isInteger(max) && max <= 10
  const label = max === 100 ? `${formatScore(value)} %` : `${formatScore(value)}/${formatScore(max)}`
  return (
    <span className={`score-gauge${emphasis ? ' is-emphasis' : ''}`} title={label}>
      {segmented ? (
        <span className="score-gauge-segments" aria-hidden="true">
          {Array.from({ length: max }, (_, index) => {
            const fill = Math.max(0, Math.min(1, value - index))
            return <i key={index} style={fill > 0 && fill < 1 ? { '--fill': fill } as CSSProperties : undefined} className={fill >= 1 ? 'is-full' : fill > 0 ? 'is-part' : undefined} />
          })}
        </span>
      ) : (
        <span className="score-gauge-bar" aria-hidden="true"><i style={{ width: `${ratio * 100}%` }} /></span>
      )}
      <span className={labelClassName}>{label}</span>
    </span>
  )
}

const WHOLE_KINDS = new Set<ImageQuery['kind']>(['product', 'boardgame'])

/**
 * Image distante ou média Pupitre. Un objet se montre en entier. Sans URL, ou si elle ne charge pas, le
 * sidecar cherche une image à partir du titre quand l'agent l'a demandé ; à
 * défaut, l'initiale du titre prend la place.
 */
export function UiImage({ src, alt, className, onOpen, lookup }: {
  src: string | null
  alt: string
  className?: string
  onOpen?: (src: string, alt: string) => void
  lookup?: ImageQuery | null
}) {
  const [broken, setBroken] = useState<string[]>([])
  const [shape, setShape] = useState<'portrait' | 'landscape' | null>(null)
  const direct = src?.startsWith('/media/') ? mediaUrl(decodeURIComponent(src.slice('/media/'.length))) : src
  const usable = direct && !broken.includes(direct) ? direct : null
  const found = useImageLookup(usable ? null : lookup ?? null)
  const resolved = usable ?? (found?.url && !broken.includes(found.url) ? found.url : null)
  const frame = lookup && WHOLE_KINDS.has(lookup.kind) ? `${className ?? ''} is-whole`.trim() : className
  if (!resolved) {
    const initial = alt.trim().charAt(0).toLocaleUpperCase('fr-FR') || '·'
    return <span className={`${frame ?? ''} ui-image-fallback${found?.pending ? ' is-loading' : ''}`.trim()} aria-hidden="true">{initial}</span>
  }
  const image = (
    <img
      key={resolved}
      className={frame}
      src={resolved}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      draggable={false}
      data-shape={shape ?? undefined}
      onLoad={(event) => {
        const { naturalWidth, naturalHeight } = event.currentTarget
        if (naturalWidth > 0) setShape(naturalHeight > naturalWidth * 1.15 ? 'portrait' : 'landscape')
      }}
      onError={() => setBroken((current) => [...current, resolved])}
    />
  )
  if (!onOpen) return image
  return (
    <button type="button" className="ui-image-button" aria-label={`Agrandir ${alt}`} onClick={() => onOpen(resolved, alt)}>
      {image}
    </button>
  )
}
