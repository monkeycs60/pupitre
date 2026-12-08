import { useCallback, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { niceScale } from './pupitreUiSpec'
import type { ChartSeries, ChartSpec } from './pupitreUiSpec'

const PLAIN = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 })
const COMPACT = new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 })
const PERCENT = new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 1 })

const PLOT_HEIGHT = 200
const MARGIN_TOP = 14
const AXIS_BAND = 26
const CHAR_WIDTH = 6.6
const MAX_BAR = 24
const DONUT_SLICES = 8
const FALLBACK_WIDTH = 560

function formatValue(value: number | null, unit: string | null = null): string {
  if (value === null) return '—'
  return unit ? `${PLAIN.format(value)} ${unit}` : PLAIN.format(value)
}

function tickLabel(value: number, compact: boolean): string {
  return compact ? COMPACT.format(value) : PLAIN.format(value)
}

const color = (index: number) => `var(--viz-${(index % 8) + 1})`

function useWidth(): [(element: HTMLDivElement | null) => (() => void) | undefined, number] {
  const [width, setWidth] = useState(0)
  const ref = useCallback((element: HTMLDivElement | null) => {
    if (element === null) return undefined
    setWidth(element.clientWidth)
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.round(entry.contentRect.width))
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return [ref, width]
}

function numbers(series: ChartSeries[]): number[] {
  return series.flatMap((entry) => entry.values.filter((value): value is number => value !== null))
}

function truncate(label: string, max: number): string {
  return label.length > max ? `${label.slice(0, Math.max(1, max - 1))}…` : label
}

/** Colonne à extrémité arrondie de 4 px côté valeur, carrée sur la ligne de base. */
function barPath(x: number, width: number, base: number, tip: number): string {
  const height = Math.abs(base - tip)
  const radius = Math.min(4, width / 2, height)
  if (tip <= base) {
    return `M${x},${base}V${tip + radius}Q${x},${tip} ${x + radius},${tip}H${x + width - radius}Q${x + width},${tip} ${x + width},${tip + radius}V${base}Z`
  }
  return `M${x},${base}V${tip - radius}Q${x},${tip} ${x + radius},${tip}H${x + width - radius}Q${x + width},${tip} ${x + width},${tip - radius}V${base}Z`
}

const TOOLTIP_WIDTH = 170

/** À droite de la colonne survolée, ou à gauche près du bord : jamais par-dessus la valeur lue. */
function Tooltip({ spec, index, left, gap, width }: { spec: ChartSpec; index: number; left: number; gap: number; width: number }) {
  const flip = left + gap + TOOLTIP_WIDTH > width
  return (
    <div
      className={`pui-chart-tooltip${flip ? ' is-flipped' : ''}`}
      role="status"
      style={{ left: flip ? left - gap : left + gap }}
    >
      <strong>{spec.labels[index]}</strong>
      {spec.series.map((entry, seriesIndex) => (
        <span key={entry.name} className="pui-chart-tooltip-row">
          {spec.series.length > 1 ? <i className="pui-swatch" style={{ background: color(seriesIndex) }} aria-hidden="true" /> : null}
          {spec.series.length > 1 ? <span>{entry.name}</span> : null}
          <b>{formatValue(entry.values[index] ?? null, spec.unit)}</b>
        </span>
      ))}
    </div>
  )
}

function useHover(count: number) {
  const [hover, setHover] = useState<number | null>(null)
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
    event.preventDefault()
    const step = event.key === 'ArrowRight' ? 1 : -1
    setHover((current) => current === null ? (step > 0 ? 0 : count - 1) : (current + step + count) % count)
  }
  return { hover, setHover, onKeyDown }
}

function CartesianChart({ spec }: { spec: ChartSpec }) {
  const [ref, measured] = useWidth()
  const width = measured || FALLBACK_WIDTH
  const count = spec.labels.length
  const { hover, setHover, onKeyDown } = useHover(count)
  const values = numbers(spec.series)
  const { low, high, ticks } = niceScale(values)
  const compact = Math.max(Math.abs(low), Math.abs(high)) >= 10_000
  const tickWidth = Math.max(...ticks.map((tick) => tickLabel(tick, compact).length)) * CHAR_WIDTH
  const isBar = spec.kind === 'bar'
  const endLabels = !isBar && spec.series.length <= 4
  const lastValues = spec.series.map((entry) => entry.values[count - 1] ?? null)
  const endWidth = endLabels
    ? Math.max(0, ...lastValues.map((value) => formatValue(value).length)) * CHAR_WIDTH + 12
    : 0
  const left = tickWidth + 10
  const right = 10 + endWidth
  const plotWidth = Math.max(40, width - left - right)
  const height = MARGIN_TOP + PLOT_HEIGHT + AXIS_BAND
  const y = (value: number) => MARGIN_TOP + PLOT_HEIGHT * (1 - (value - low) / (high - low))
  const band = plotWidth / count
  const pointX = (index: number) => isBar || count === 1
    ? left + band * index + band / 2
    : left + (plotWidth * index) / (count - 1)
  const baseline = y(0)
  const seriesCount = spec.series.length
  const barWidth = Math.max(2, Math.min(MAX_BAR, (band * 0.72 - (seriesCount - 1) * 2) / seriesCount))
  const groupWidth = seriesCount * barWidth + (seriesCount - 1) * 2
  const longest = Math.max(...spec.labels.map((label) => Math.min(label.length, 16)))
  const every = Math.max(1, Math.ceil((count * (longest * CHAR_WIDTH + 10)) / plotWidth))
  const barValueLabels = isBar && seriesCount === 1 && count <= 12 && band >= 28

  const linePath = (entry: ChartSeries) => entry.values.reduce((path, value, index) => {
    if (value === null) return path
    const previous = index > 0 ? entry.values[index - 1] : null
    return `${path}${previous === null || previous === undefined ? 'M' : 'L'}${pointX(index)},${y(value)}`
  }, '')
  const areaPath = (entry: ChartSeries) => {
    const segments: string[] = []
    let run: number[] = []
    const flush = () => {
      if (run.length > 0) {
        const first = run[0]!
        const last = run[run.length - 1]!
        segments.push(`M${pointX(first)},${baseline}${run.map((index) => `L${pointX(index)},${y(entry.values[index]!)}`).join('')}L${pointX(last)},${baseline}Z`)
      }
      run = []
    }
    entry.values.forEach((value, index) => (value === null ? flush() : run.push(index)))
    flush()
    return segments.join('')
  }

  const ends = endLabels
    ? lastValues
      .map((value, index) => ({ value, index, top: value === null ? 0 : y(value) }))
      .filter((label) => label.value !== null)
      .sort((a, b) => a.top - b.top)
      .filter((label, index, all) => index === 0 || label.top - all[index - 1]!.top >= 13)
    : []

  return (
    <div ref={ref} className="pui-chart-plot">
      <svg
        width={width}
        height={height}
        role="img"
        tabIndex={0}
        aria-label={`${spec.title} : ${seriesCount > 1 ? `${seriesCount} séries, ` : ''}${count} valeurs. Flèches gauche et droite pour parcourir.`}
        onKeyDown={onKeyDown}
        onBlur={() => setHover(null)}
        onPointerLeave={() => setHover(null)}
      >
        {ticks.map((tick) => (
          <g key={tick}>
            <line className={tick === 0 ? 'pui-axis' : 'pui-grid'} x1={left} x2={left + plotWidth} y1={y(tick)} y2={y(tick)} />
            <text className="pui-tick" x={left - 8} y={y(tick)} dy="0.32em" textAnchor="end">{tickLabel(tick, compact)}</text>
          </g>
        ))}
        {spec.labels.map((label, index) => (index % every === 0 ? (
          <text key={`x-${index}`} className="pui-tick" x={pointX(index)} y={MARGIN_TOP + PLOT_HEIGHT + 17} textAnchor="middle">
            {truncate(label, 16)}
          </text>
        ) : null))}
        {hover !== null && !isBar ? (
          <line className="pui-crosshair" x1={pointX(hover)} x2={pointX(hover)} y1={MARGIN_TOP} y2={MARGIN_TOP + PLOT_HEIGHT} />
        ) : null}
        {isBar ? spec.series.map((entry, seriesIndex) => entry.values.map((value, index) => {
          if (value === null) return null
          const x = left + band * index + (band - groupWidth) / 2 + seriesIndex * (barWidth + 2)
          return (
            <path
              key={`${entry.name}-${index}`}
              className={`pui-bar${hover !== null && hover !== index ? ' is-dimmed' : ''}`}
              d={barPath(x, barWidth, baseline, y(value))}
              fill={color(seriesIndex)}
            />
          )
        })) : null}
        {barValueLabels ? spec.series[0]!.values.map((value, index) => value === null ? null : (
          <text
            key={`v-${index}`}
            className="pui-value"
            x={pointX(index)}
            y={value >= 0 ? y(value) - 6 : y(value) + 14}
            textAnchor="middle"
          >
            {COMPACT.format(value)}
          </text>
        )) : null}
        {!isBar ? spec.series.map((entry, seriesIndex) => (
          <g key={entry.name}>
            {spec.kind === 'area' ? <path className="pui-area" d={areaPath(entry)} fill={color(seriesIndex)} /> : null}
            <path className="pui-line" d={linePath(entry)} stroke={color(seriesIndex)} />
            {entry.values.map((value, index) => {
              const visible = value !== null && (index === hover || (index === count - 1 && hover === null) || count === 1)
              return visible ? (
                <circle key={index} className="pui-dot" cx={pointX(index)} cy={y(value)} r={4} fill={color(seriesIndex)} />
              ) : null
            })}
          </g>
        )) : null}
        {ends.map((label) => (
          <text key={`end-${label.index}`} className="pui-value" x={pointX(count - 1) + 9} y={label.top} dy="0.32em">
            {COMPACT.format(label.value!)}
          </text>
        ))}
        {spec.labels.map((label, index) => (
          <rect
            key={`hit-${index}`}
            className="pui-hit"
            x={isBar || count === 1 ? left + band * index : pointX(index) - plotWidth / Math.max(1, count - 1) / 2}
            y={MARGIN_TOP}
            width={isBar || count === 1 ? band : plotWidth / Math.max(1, count - 1)}
            height={PLOT_HEIGHT}
            onPointerEnter={() => setHover(index)}
            aria-label={label}
          />
        ))}
      </svg>
      {hover !== null ? (
        <Tooltip spec={spec} index={hover} left={pointX(hover)} gap={isBar ? groupWidth / 2 + 8 : 10} width={width} />
      ) : null}
    </div>
  )
}

function HorizontalBars({ spec }: { spec: ChartSpec }) {
  const max = Math.max(...numbers(spec.series).map(Math.abs), 0) || 1
  const single = spec.series.length === 1
  return (
    <div className="pui-hbar" role="list">
      {spec.labels.map((label, index) => (
        <div
          key={`${label}-${index}`}
          className="pui-hbar-row"
          role="listitem"
          title={`${label} : ${spec.series.map((entry) => `${single ? '' : `${entry.name} `}${formatValue(entry.values[index] ?? null, spec.unit)}`).join(' · ')}`}
        >
          <span className="pui-hbar-label">{label}</span>
          <span className="pui-hbar-bars">
            {spec.series.map((entry, seriesIndex) => {
              const value = entry.values[index] ?? null
              return (
                <span key={entry.name} className="pui-hbar-track">
                  <i
                    className="pui-hbar-fill"
                    style={{ width: `${value === null ? 0 : Math.max(0.5, (Math.abs(value) / max) * 100)}%`, background: color(seriesIndex) }}
                  />
                  {single ? <span className="pui-hbar-value">{formatValue(value, spec.unit)}</span> : null}
                </span>
              )
            })}
          </span>
        </div>
      ))}
    </div>
  )
}

interface Slice { label: string; value: number }

function donutSlices(spec: ChartSpec): Slice[] {
  const slices = spec.labels
    .map((label, index) => ({ label, value: spec.series[0]?.values[index] ?? 0 }))
    .filter((slice): slice is Slice => slice.value !== null && slice.value > 0)
  if (slices.length <= DONUT_SLICES) return slices
  const sorted = [...slices].sort((a, b) => b.value - a.value)
  const kept = sorted.slice(0, DONUT_SLICES - 1)
  const rest = sorted.slice(DONUT_SLICES - 1).reduce((sum, slice) => sum + slice.value, 0)
  return [...kept, { label: 'Autres', value: rest }]
}

function arc(start: number, end: number, outer: number, inner: number, center: number): string {
  const point = (angle: number, radius: number) => [
    center + radius * Math.sin(angle),
    center - radius * Math.cos(angle),
  ]
  const sweep = Math.min(end - start, Math.PI * 2 - 0.0001)
  const large = sweep > Math.PI ? 1 : 0
  const [x1, y1] = point(start, outer)
  const [x2, y2] = point(start + sweep, outer)
  const [x3, y3] = point(start + sweep, inner)
  const [x4, y4] = point(start, inner)
  return `M${x1},${y1}A${outer},${outer} 0 ${large} 1 ${x2},${y2}L${x3},${y3}A${inner},${inner} 0 ${large} 0 ${x4},${y4}Z`
}

function Donut({ spec }: { spec: ChartSpec }) {
  const slices = donutSlices(spec)
  const total = slices.reduce((sum, slice) => sum + slice.value, 0)
  const { hover, setHover, onKeyDown } = useHover(slices.length)
  const size = 168
  const center = size / 2
  let angle = 0
  const percentages = spec.unit === '%'
  const largest = slices.reduce<Slice | null>((best, slice) => (best === null || slice.value > best.value ? slice : best), null)
  const focus = hover === null ? (percentages ? largest : null) : slices[hover]
  if (total === 0) return <p className="pui-empty">Aucune valeur positive à représenter.</p>
  return (
    <div className="pui-donut">
      <div className="pui-donut-ring">
        <svg
          width={size}
          height={size}
          role="img"
          tabIndex={0}
          aria-label={`${spec.title} : ${slices.length} parts, total ${formatValue(total, spec.unit)}`}
          onKeyDown={onKeyDown}
          onBlur={() => setHover(null)}
          onPointerLeave={() => setHover(null)}
        >
          {slices.map((slice, index) => {
            const start = angle
            angle += (slice.value / total) * Math.PI * 2
            return (
              <path
                key={slice.label}
                className={`pui-slice${hover !== null && hover !== index ? ' is-dimmed' : ''}`}
                d={arc(start, angle, center - 4, center - 26, center)}
                fill={color(index)}
                onPointerEnter={() => setHover(index)}
              />
            )
          })}
        </svg>
        <div className="pui-donut-center" aria-hidden="true">
          <strong>{focus ? formatValue(focus.value, percentages ? '%' : null) : COMPACT.format(total)}</strong>
          <span>{focus ? truncate(focus.label, 14) : spec.unit ? `Total en ${spec.unit}` : 'Total'}</span>
        </div>
      </div>
      <ul className={`pui-legend is-vertical${percentages ? ' is-percent' : ''}`}>
        {slices.map((slice, index) => (
          <li key={slice.label} className={hover === index ? 'is-active' : undefined} onPointerEnter={() => setHover(index)} onPointerLeave={() => setHover(null)}>
            <i className="pui-swatch" style={{ background: color(index) }} aria-hidden="true" />
            <span className="pui-legend-label">{slice.label}</span>
            <span className="pui-legend-value">{formatValue(slice.value, spec.unit)}</span>
            {percentages ? null : <span className="pui-legend-share">{PERCENT.format(slice.value / total)}</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}

function ChartTable({ spec }: { spec: ChartSpec }) {
  return (
    <div className="pui-chart-table">
      <table>
        <thead>
          <tr>
            <th scope="col">{spec.kind === 'donut' ? 'Part' : 'Libellé'}</th>
            {spec.series.map((entry) => <th key={entry.name} scope="col">{entry.name}</th>)}
          </tr>
        </thead>
        <tbody>
          {spec.labels.map((label, index) => (
            <tr key={`${label}-${index}`}>
              <th scope="row">{label}</th>
              {spec.series.map((entry) => <td key={entry.name}>{formatValue(entry.values[index] ?? null, spec.unit)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function UiChart({ spec }: { spec: ChartSpec }) {
  const [table, setTable] = useState(false)
  const hasNegative = numbers(spec.series).some((value) => value < 0)
  const kind = spec.kind === 'hbar' && hasNegative ? 'bar' : spec.kind
  const shown = kind === spec.kind ? spec : { ...spec, kind }
  return (
    <section className="pui pui-chart" aria-label={spec.title}>
      <header className="pui-head">
        <div>
          <h4 className="pui-title">{spec.title}</h4>
          {spec.detail || spec.unit ? (
            <p className="pui-detail">{[spec.detail, spec.unit ? `Unité : ${spec.unit}` : null].filter(Boolean).join(' · ')}</p>
          ) : null}
        </div>
        <button type="button" className="pui-ghost" aria-pressed={table} onClick={() => setTable((current) => !current)}>
          {table ? 'Graphique' : 'Tableau'}
        </button>
      </header>
      {table ? <ChartTable spec={shown} /> : (
        <>
          {kind === 'donut' ? <Donut spec={shown} /> : kind === 'hbar' ? <HorizontalBars spec={shown} /> : <CartesianChart spec={shown} />}
          {kind !== 'donut' && shown.series.length > 1 ? (
            <ul className="pui-legend">
              {shown.series.map((entry, index) => (
                <li key={entry.name}>
                  <i className={`pui-swatch${kind === 'line' ? ' is-line' : ''}`} style={{ background: color(index) }} aria-hidden="true" />
                  <span className="pui-legend-label">{entry.name}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </section>
  )
}
