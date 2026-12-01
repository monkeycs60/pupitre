/**
 * Pupitre UI : composants déclarés par l'agent dans un bloc ```pupitre-ui
 * (un objet JSON, ou un tableau d'objets) et rendus nativement dans le fil.
 * La lecture tolère les variantes de nom qu'un modèle produit spontanément ;
 * le catalogue de référence est dans sidecar/src/pupitre-ui-catalog.ts.
 */

export const PUPITRE_UI_LANGUAGE = 'pupitre-ui'

export interface ChoiceOption {
  id: string
  label: string
  detail: string | null
  recommended: boolean
  score: number | null
  tags: string[]
}

export interface ChoiceSpec {
  type: 'choice'
  question: string
  detail: string | null
  multiple: boolean
  options: ChoiceOption[]
}

export interface SwipeCard {
  id: string
  title: string
  body: string | null
  meta: string | null
  tags: string[]
  score: number | null
}

export interface SwipeSpec {
  type: 'swipe'
  title: string
  detail: string | null
  cards: SwipeCard[]
}

export type ChartKind = 'bar' | 'hbar' | 'line' | 'area' | 'donut'

export interface ChartSeries {
  name: string
  values: Array<number | null>
}

export interface ChartSpec {
  type: 'chart'
  kind: ChartKind
  title: string
  detail: string | null
  unit: string | null
  labels: string[]
  series: ChartSeries[]
}

export type StatTone = 'good' | 'bad' | 'neutral'

export interface StatItem {
  label: string
  value: string
  delta: string | null
  trend: 'up' | 'down' | 'flat' | null
  tone: StatTone
  hint: string | null
}

export interface StatsSpec {
  type: 'stats'
  title: string | null
  items: StatItem[]
}

export interface InfoCard {
  title: string
  body: string | null
  meta: string | null
  tags: string[]
  href: string | null
}

export interface CardsSpec {
  type: 'cards'
  title: string | null
  items: InfoCard[]
}

export type UiSpec = ChoiceSpec | SwipeSpec | ChartSpec | StatsSpec | CardsSpec

export type UiParse =
  | { ok: true; specs: UiSpec[] }
  | { ok: false; error: string }

export const MAX_CHART_SERIES = 8
const MAX_CHOICE_OPTIONS = 12
const MAX_SWIPE_CARDS = 40
const MAX_CHART_LABELS = 60
const MAX_ITEMS = 24

const TYPE_ALIASES: Record<string, UiSpec['type']> = {
  choice: 'choice', choices: 'choice', select: 'choice', question: 'choice', options: 'choice', choix: 'choice',
  swipe: 'swipe', deck: 'swipe', tinder: 'swipe', tri: 'swipe',
  chart: 'chart', graph: 'chart', graphique: 'chart', plot: 'chart',
  stats: 'stats', stat: 'stats', kpi: 'stats', kpis: 'stats', metrics: 'stats', metric: 'stats',
  cards: 'cards', card: 'cards', grid: 'cards', cartes: 'cards',
}

const CHART_ALIASES: Record<string, ChartKind> = {
  bar: 'bar', bars: 'bar', column: 'bar', columns: 'bar', histogram: 'bar', barres: 'bar',
  hbar: 'hbar', horizontal: 'hbar', barh: 'hbar', ranking: 'hbar', classement: 'hbar',
  line: 'line', lines: 'line', courbe: 'line',
  area: 'area', aire: 'area',
  donut: 'donut', doughnut: 'donut', pie: 'donut', camembert: 'donut', ring: 'donut',
}

type Raw = Record<string, unknown>

function isRecord(value: unknown): value is Raw {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(...candidates: unknown[]): string | null {
  for (const value of candidates) {
    if (typeof value === 'string' && value.trim()) return value.trim()
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  }
  return null
}

function list(...candidates: unknown[]): unknown[] {
  return (candidates.find(Array.isArray) as unknown[] | undefined) ?? []
}

function tags(value: unknown): string[] {
  if (typeof value === 'string') return value.split(',').map((tag) => tag.trim()).filter(Boolean).slice(0, 6)
  return list(value).map((tag) => text(tag)).filter((tag): tag is string => tag !== null).slice(0, 6)
}

/** Accepte 8, "8", "8/10" et "8,5". */
function score(value: unknown): number | null {
  const raw = typeof value === 'string' ? value.replace(',', '.').replace(/\/\s*10$/u, '') : value
  const number = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : Number.NaN
  return Number.isFinite(number) ? Math.max(0, Math.min(10, number)) : null
}

/** Accepte les nombres, et les chaînes « 1 234,5 », « 12 % » ou « 3.2k ». */
export function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string') return null
  const compact = value.replace(/[\s  %€$]/gu, '').replace(',', '.')
  const match = compact.match(/^(-?\d+(?:\.\d+)?)([kKmM]?)$/u)
  if (!match) return null
  const factor = match[2].toLowerCase() === 'k' ? 1_000 : match[2].toLowerCase() === 'm' ? 1_000_000 : 1
  return Number(match[1]) * factor
}

function withoutStar(label: string): { label: string; starred: boolean } {
  const starred = label.startsWith('★')
  return { label: starred ? label.replace(/^★\s*/u, '') : label, starred }
}

function uniqueId(base: string, used: Set<string>): string {
  let id = base
  let suffix = 2
  while (used.has(id)) id = `${base} (${suffix++})`
  used.add(id)
  return id
}

function choice(raw: Raw): ChoiceSpec | string {
  const used = new Set<string>()
  const options = list(raw.options, raw.choices, raw.items).flatMap((entry): ChoiceOption[] => {
    const record = isRecord(entry) ? entry : { label: entry }
    const label = text(record.label, record.title, record.text, record.name, record.value)
    if (label === null) return []
    const { label: clean, starred } = withoutStar(label)
    return [{
      id: uniqueId(text(record.id) ?? clean, used),
      label: clean,
      detail: text(record.detail, record.description, record.body, record.hint),
      recommended: starred || record.recommended === true || record.recommande === true,
      score: score(record.score ?? record.confidence),
      tags: tags(record.tags),
    }]
  }).slice(0, MAX_CHOICE_OPTIONS)
  if (options.length < 2) return 'un choix demande au moins deux options'
  return {
    type: 'choice',
    question: text(raw.question, raw.title, raw.prompt, raw.label) ?? 'Choix',
    detail: text(raw.detail, raw.description, raw.subtitle),
    multiple: raw.multiple === true || raw.multi === true || raw.select === 'multiple',
    options,
  }
}

function swipe(raw: Raw): SwipeSpec | string {
  const used = new Set<string>()
  const cards = list(raw.cards, raw.items, raw.options).flatMap((entry): SwipeCard[] => {
    const record = isRecord(entry) ? entry : { title: entry }
    const title = text(record.title, record.label, record.name, record.text)
    if (title === null) return []
    return [{
      id: uniqueId(text(record.id) ?? title, used),
      title,
      body: text(record.body, record.detail, record.description, record.summary),
      meta: text(record.meta, record.kicker, record.subtitle, record.category),
      tags: tags(record.tags),
      score: score(record.score),
    }]
  }).slice(0, MAX_SWIPE_CARDS)
  if (cards.length === 0) return 'un paquet de cartes demande au moins une carte'
  return {
    type: 'swipe',
    title: text(raw.title, raw.question, raw.prompt) ?? 'Cartes à trier',
    detail: text(raw.detail, raw.description, raw.subtitle),
    cards,
  }
}

function chartSeries(raw: Raw): ChartSeries[] {
  const series = list(raw.series, raw.datasets).flatMap((entry, index): ChartSeries[] => {
    if (Array.isArray(entry)) return [{ name: `Série ${index + 1}`, values: entry.map(toNumber) }]
    if (!isRecord(entry)) return []
    const values = list(entry.values, entry.data, entry.points).map((value) => (
      isRecord(value) ? toNumber(value.value ?? value.y) : toNumber(value)
    ))
    return [{ name: text(entry.name, entry.label, entry.title) ?? `Série ${index + 1}`, values }]
  })
  if (series.length > 0) return series
  const flat = list(raw.values, raw.data)
  if (flat.length > 0 && !flat.some(isRecord)) {
    return [{ name: text(raw.unit, raw.title) ?? 'Valeur', values: flat.map(toNumber) }]
  }
  return []
}

function chart(raw: Raw): ChartSpec | string {
  const kindName = (text(raw.kind, raw.chart, raw.variant, raw.style) ?? 'bar').toLowerCase()
  const kind = CHART_ALIASES[kindName]
  if (!kind) return `type de graphique inconnu : ${kindName} (bar, hbar, line, area ou donut)`
  let labels = list(raw.labels, raw.categories, raw.x, raw.xLabels).map((label) => text(label) ?? '')
  let series = chartSeries(raw)
  const points = list(raw.data, raw.points, raw.values)
  if (series.length === 0 && points.some(isRecord)) {
    const records = points.filter(isRecord)
    labels = records.map((point) => text(point.label, point.name, point.x, point.category) ?? '')
    series = [{
      name: text(raw.unit, raw.title) ?? 'Valeur',
      values: records.map((point) => toNumber(point.value ?? point.y ?? point.count)),
    }]
  }
  if (series.length === 0) return 'un graphique demande des séries de valeurs'
  const length = Math.min(
    MAX_CHART_LABELS,
    labels.length > 0 ? labels.length : Math.max(...series.map((entry) => entry.values.length)),
  )
  if (length === 0) return 'un graphique demande au moins une valeur'
  const fitted = series.slice(0, MAX_CHART_SERIES).map((entry) => ({
    name: entry.name,
    values: Array.from({ length }, (_, index) => entry.values[index] ?? null),
  }))
  if (fitted.every((entry) => entry.values.every((value) => value === null))) {
    return 'aucune valeur numérique lisible dans le graphique'
  }
  return {
    type: 'chart',
    kind,
    title: text(raw.title, raw.label) ?? 'Graphique',
    detail: text(raw.detail, raw.subtitle, raw.description),
    unit: text(raw.unit, raw.suffix),
    labels: Array.from({ length }, (_, index) => labels[index] || String(index + 1)),
    series: fitted,
  }
}

function tone(value: unknown): StatTone {
  const name = typeof value === 'string' ? value.toLowerCase() : ''
  if (['good', 'ok', 'positive', 'success', 'bon'].includes(name)) return 'good'
  if (['bad', 'danger', 'negative', 'error', 'mauvais', 'warn', 'warning'].includes(name)) return 'bad'
  return 'neutral'
}

function trendOf(delta: string | null, raw: unknown): StatItem['trend'] {
  const name = typeof raw === 'string' ? raw.toLowerCase() : ''
  if (name === 'up' || name === 'down' || name === 'flat') return name
  if (delta === null) return null
  const sign = delta.trim().charAt(0)
  if (sign === '+' || sign === '↑') return 'up'
  if (sign === '-' || sign === '−' || sign === '↓') return 'down'
  const number = toNumber(delta)
  if (number === null) return null
  return number > 0 ? 'up' : number < 0 ? 'down' : 'flat'
}

function stats(raw: Raw): StatsSpec | string {
  const items = list(raw.items, raw.stats, raw.metrics, raw.kpis).flatMap((entry): StatItem[] => {
    if (!isRecord(entry)) return []
    const label = text(entry.label, entry.name, entry.title)
    const value = text(entry.value, entry.figure)
    if (label === null || value === null) return []
    const delta = text(entry.delta, entry.change, entry.variation)
    const trend = trendOf(delta, entry.trend)
    return [{ label, value, delta, trend, tone: tone(entry.tone ?? entry.status), hint: text(entry.hint, entry.detail, entry.description) }]
  }).slice(0, MAX_ITEMS)
  if (items.length === 0) return 'des chiffres clés demandent au moins un élément {label, value}'
  return { type: 'stats', title: text(raw.title), items }
}

function safeHref(value: unknown): string | null {
  const href = text(value)
  return href !== null && /^https?:\/\//iu.test(href) ? href : null
}

function cards(raw: Raw): CardsSpec | string {
  const items = list(raw.items, raw.cards).flatMap((entry): InfoCard[] => {
    const record = isRecord(entry) ? entry : { title: entry }
    const title = text(record.title, record.label, record.name)
    if (title === null) return []
    return [{
      title,
      body: text(record.body, record.detail, record.description, record.text),
      meta: text(record.meta, record.kicker, record.subtitle),
      tags: tags(record.tags),
      href: safeHref(record.href ?? record.url ?? record.link),
    }]
  }).slice(0, MAX_ITEMS)
  if (items.length === 0) return 'des cartes demandent au moins un élément {title}'
  return { type: 'cards', title: text(raw.title), items }
}

const BUILDERS: Record<UiSpec['type'], (raw: Raw) => UiSpec | string> = {
  choice, swipe, chart, stats, cards,
}

function component(raw: unknown): UiSpec | string {
  if (!isRecord(raw)) return 'chaque composant est un objet JSON'
  const name = (text(raw.type, raw.component, raw.kind) ?? '').toLowerCase()
  const type = TYPE_ALIASES[name]
  if (!type) return name ? `composant inconnu : ${name}` : 'champ "type" manquant'
  return BUILDERS[type](raw)
}

function parseJson(source: string): unknown {
  try {
    return JSON.parse(source)
  } catch (error) {
    // Virgule finale avant } ou ] : l'erreur la plus fréquente d'un modèle.
    const relaxed = source.replace(/,(\s*[}\]])/gu, '$1')
    if (relaxed !== source) {
      try { return JSON.parse(relaxed) } catch { /* message d'origine ci-dessous */ }
    }
    throw error
  }
}

export function parseUi(source: string): UiParse {
  if (!source.trim()) return { ok: false, error: 'bloc vide' }
  let value: unknown
  try {
    value = parseJson(source)
  } catch (error) {
    return { ok: false, error: `JSON illisible (${error instanceof Error ? error.message : String(error)})` }
  }
  const entries = Array.isArray(value) ? value : isRecord(value) && Array.isArray(value.components) ? value.components : [value]
  const specs: UiSpec[] = []
  for (const entry of entries) {
    const result = component(entry)
    if (typeof result === 'string') return { ok: false, error: result }
    specs.push(result)
  }
  return specs.length > 0 ? { ok: true, specs } : { ok: false, error: 'aucun composant' }
}

/** Ligne ajoutée au message suivant pour un choix, ou null sans sélection. */
export function choiceReply(spec: ChoiceSpec, selected: string[]): string | null {
  const labels = spec.options.filter((option) => selected.includes(option.id)).map((option) => option.label)
  if (labels.length === 0) return null
  return `Choix « ${spec.question} » : ${labels.join(' · ')}`
}

export type SwipeDecision = 'keep' | 'drop'

/** Ligne ajoutée au message suivant pour un tri de cartes, ou null s'il n'a pas commencé. */
export function swipeReply(spec: SwipeSpec, decisions: Record<string, SwipeDecision>): string | null {
  const kept = spec.cards.filter((card) => decisions[card.id] === 'keep').map((card) => card.title)
  const dropped = spec.cards.filter((card) => decisions[card.id] === 'drop').map((card) => card.title)
  if (kept.length + dropped.length === 0) return null
  const pending = spec.cards.length - kept.length - dropped.length
  return [
    `Tri « ${spec.title} » : gardées — ${kept.length > 0 ? kept.join(' · ') : 'aucune'}`,
    `écartées — ${dropped.length > 0 ? dropped.join(' · ') : 'aucune'}`,
    ...(pending > 0 ? [`${pending} pas encore triée${pending > 1 ? 's' : ''}`] : []),
  ].join(' ; ')
}

function niceStep(span: number, count: number): number {
  const raw = span / count
  const power = 10 ** Math.floor(Math.log10(raw))
  const fraction = raw / power
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10
  return nice * power
}

export function niceScale(values: number[]): { low: number; high: number; ticks: number[] } {
  const low = Math.min(0, ...values)
  const high = Math.max(0, ...values)
  if (low === high) return { low: 0, high: 1, ticks: [0, 1] }
  const step = niceStep(high - low, 5)
  const start = Math.floor(low / step) * step
  const end = Math.ceil(high / step) * step
  const ticks: number[] = []
  for (let tick = start; tick <= end + step / 2; tick += step) ticks.push(Number(tick.toPrecision(12)))
  return { low: start, high: end, ticks }
}
