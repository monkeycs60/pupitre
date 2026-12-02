/**
 * Pupitre UI : composants déclarés par l'agent dans un bloc ```pupitre-ui
 * (un objet JSON, ou un tableau d'objets) et rendus nativement dans le fil.
 * La lecture tolère les variantes de nom qu'un modèle produit spontanément ;
 * le catalogue de référence est dans sidecar/src/pupitre-ui-catalog.ts.
 */

import type { ImageKind, ImageQuery } from './imageLookup'

export const PUPITRE_UI_LANGUAGE = 'pupitre-ui'

/** Une note et son échelle : 8 sur 10, 4 sur 5, 99 sur 100. */
export interface Score {
  value: number
  max: number
}

export type Tone = 'good' | 'warn' | 'bad' | 'neutral' | 'accent'

export interface Badge {
  label: string
  tone: Tone
}

export interface Link {
  label: string
  href: string
}

/** Note du public sur un site (Babelio, Allociné, Steam, IMDb…), avec le nombre d'avis. */
export interface Rating {
  source: string
  score: Score
  count: string | null
  href: string | null
}

export interface ChoiceOption {
  id: string
  label: string
  detail: string | null
  recommended: boolean
  score: Score | null
  tags: string[]
  image: string | null
  imageQuery: ImageQuery | null
}

export interface ChoiceSpec {
  type: 'choice'
  question: string
  detail: string | null
  multiple: boolean
  options: ChoiceOption[]
}

export interface ListItem {
  title: string
  href: string | null
  subtitle: string | null
  description: string | null
  meta: string[]
  image: string | null
  imageQuery: ImageQuery | null
  ratings: Rating[]
  score: Score | null
  value: string | null
  badge: Badge | null
  bullets: string[]
  pros: string[]
  cons: string[]
  links: Link[]
  shop: string | null
}

export interface ListSpec {
  type: 'list'
  title: string | null
  detail: string | null
  ranked: boolean
  items: ListItem[]
}

export interface GalleryImage {
  src: string
  alt: string
  caption: string | null
}

export interface GallerySpec {
  type: 'gallery'
  title: string | null
  images: GalleryImage[]
}

export interface CompareRow {
  label: string
  href: string | null
  scores: Array<number | null>
}

export interface CompareSpec {
  type: 'compare'
  title: string | null
  detail: string | null
  max: number
  criteria: string[]
  rows: CompareRow[]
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

export type StatTone = Extract<Tone, 'good' | 'bad' | 'neutral'>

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
  image: string | null
  imageQuery: ImageQuery | null
  ratings: Rating[]
  badge: Badge | null
  shop: string | null
}

export interface CardsSpec {
  type: 'cards'
  title: string | null
  items: InfoCard[]
}

export type UiSpec = ChoiceSpec | ListSpec | CardsSpec | GallerySpec | CompareSpec | ChartSpec | StatsSpec

export type UiParse =
  | { ok: true; specs: UiSpec[] }
  | { ok: false; error: string }

export const MAX_CHART_SERIES = 8
const MAX_CHOICE_OPTIONS = 12
const MAX_GALLERY = 12
const MAX_CRITERIA = 8
const MAX_CHART_LABELS = 60
const MAX_ITEMS = 24
const MAX_POINTS = 4
const MAX_PAGES = 5

const TYPE_ALIASES: Record<string, UiSpec['type']> = {
  choice: 'choice', choices: 'choice', select: 'choice', question: 'choice', options: 'choice', choix: 'choice',
  list: 'list', ranking: 'list', rank: 'list', classement: 'list', liste: 'list', entities: 'list', items: 'list',
  cards: 'cards', card: 'cards', grid: 'cards', cartes: 'cards', carousel: 'cards',
  gallery: 'gallery', images: 'gallery', galerie: 'gallery', photos: 'gallery',
  compare: 'compare', comparison: 'compare', matrix: 'compare', heatmap: 'compare', comparatif: 'compare',
  chart: 'chart', graph: 'chart', graphique: 'chart', plot: 'chart',
  stats: 'stats', stat: 'stats', kpi: 'stats', kpis: 'stats', metrics: 'stats', metric: 'stats',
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

/** Accepte 8, "8", "8/10", "4/5", "8,5" et "99 %" ; l'échelle par défaut est sur 10. */
function score(value: unknown, fallbackMax = 10): Score | null {
  if (isRecord(value)) {
    const inner = score(value.value ?? value.score, fallbackMax)
    const max = toNumber(value.max)
    return inner && max !== null && max > 0 ? { value: Math.min(inner.value, max), max } : inner
  }
  if (typeof value === 'string') {
    const ratio = value.match(/^\s*(-?\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)\s*$/u)
    if (ratio) {
      const max = Number(ratio[2].replace(',', '.'))
      const number = Number(ratio[1].replace(',', '.'))
      return max > 0 ? { value: Math.max(0, Math.min(max, number)), max } : null
    }
    if (/%\s*$/u.test(value)) {
      const number = toNumber(value)
      return number === null ? null : { value: Math.max(0, Math.min(100, number)), max: 100 }
    }
  }
  const number = toNumber(value)
  if (number === null) return null
  return { value: Math.max(0, Math.min(fallbackMax, number)), max: fallbackMax }
}

/** Image affichable : https, média Pupitre ou data:image. */
function image(...candidates: unknown[]): string | null {
  for (const candidate of candidates) {
    const value = isRecord(candidate) ? text(candidate.src, candidate.url) : text(candidate)
    if (value === null) continue
    if (/^https:\/\//iu.test(value) || value.startsWith('/media/') || /^data:image\//iu.test(value)) return value
  }
  return null
}

const IMAGE_KINDS: Record<string, ImageKind> = {
  book: 'book', livre: 'book', books: 'book', livres: 'book', bd: 'book', manga: 'book',
  game: 'game', jeu: 'game', games: 'game', jeux: 'game', 'video-game': 'game',
  repo: 'repo', github: 'repo', library: 'repo', framework: 'repo', bibliotheque: 'repo', 'bibliothèque': 'repo', package: 'repo',
  film: 'film', films: 'film', movie: 'film', serie: 'film', 'série': 'film', tv: 'film', series: 'film',
  boardgame: 'boardgame', 'board-game': 'boardgame', 'jeu de société': 'boardgame', 'jeu-de-societe': 'boardgame',
  place: 'place', lieu: 'place', places: 'place', lieux: 'place', restaurant: 'place', hotel: 'place', 'hôtel': 'place', ville: 'place', city: 'place',
  product: 'product', produit: 'product', products: 'product', produits: 'product', objet: 'product', object: 'product', clothing: 'product', 'vêtement': 'product',
  any: 'any', wikipedia: 'any', person: 'any', tool: 'any', true: 'any',
}

function imageKind(value: unknown): ImageKind | null {
  if (value === true) return 'any'
  return typeof value === 'string' ? IMAGE_KINDS[value.toLowerCase()] ?? null : null
}

const GENRE = /^(roman|essai|bd|bande|manga|récit|biographie|polar|policier|thriller|science|fantasy|histoire|édition|poche|traduit|tome|collection|nouvelle|série|film)/iu

/** Auteur ou réalisateur tiré d'un sous-titre « 2024 · 2 h 46 · Denis Villeneuve » : le premier morceau sans chiffre ni genre. */
function creator(value: string | null): string | null {
  return value?.split(/\s*[·,|]\s*/u).find((part) => part && !/\d/u.test(part) && !GENRE.test(part)) ?? null
}

const PLACE_TYPE = /^(restaurant|café|bar|bistrot|brasserie|hôtel|musée|plage|château|parc|jardin|marché|monument|quartier|village|ville|randonnée|site|lieu|boutique|coffee)/iu

/** Ville ou région tirée d'un sous-titre « Restaurant · Bordeaux, France ». */
function locality(value: string | null): string | null {
  return value?.split(/\s*[·,|]\s*/u).find((part) => part && !/\d/u.test(part) && !PLACE_TYPE.test(part)) ?? null
}

function yearOf(value: string | null): number | null {
  const found = value?.match(/(?<!\d)(1[89]\d{2}|20\d{2})(?!\d)/u)
  return found ? Number(found[1]) : null
}

const KIND_HINTS: Array<[ImageKind, RegExp]> = [
  ['book', /babelio|goodreads|booknode|senscritique\.com\/(?:livre|bd)|bdgest|mangacollec/iu],
  ['film', /allocin[ée]|imdb|rotten ?tomatoes|letterboxd|themoviedb|senscritique\.com\/(?:film|serie)/iu],
  ['boardgame', /boardgamegeek|\bbgg\b|philibert|tric ?trac|espritjeu|okkazeo|myludo|ludum\.fr|jeuxdenim/iu],
  ['game', /steam|opencritic|jeuxvideo\.com|metacritic\.com\/game|senscritique\.com\/jeuvideo/iu],
  ['place', /tripadvisor|google (?:maps|avis)|maps\.google|google\.[a-z]+\/maps|thefork|lafourchette|booking\.com|petitfute|routard|yelp|michelin/iu],
  ['product', /amazon|idealo|darty|boulanger|lesnum[ée]riques|les num[ée]riques|backmarket|ldlc|decathlon|trustpilot|rtings|i-run/iu],
]

const BOARD_GAME_TEXT = /jeux? de (?:soci[ée]t[ée]|plateau|cartes)/iu

/** Nature d'un élément que l'agent n'a pas précisée, lue dans sa fiche ou ses notes du public. */
function guessKind(href: string | null, rated: Rating[]): ImageKind | null {
  const sources = [href, ...rated.flatMap((rating) => [rating.source, rating.href])].filter((value): value is string => value !== null)
  return KIND_HINTS.find(([, hint]) => sources.some((source) => hint.test(source)))?.[0] ?? null
}

/**
 * Recherche d'image confiée à Pupitre : {"image":{"find":"Titre Auteur","kind":"book"}}
 * sur un élément, ou "find":"book" sur la liste pour chercher chaque titre. Un
 * élément lié ou noté par le public est cherché même sans find.
 */
function imageQuery(record: Raw, title: string, subtitle: string | null, listKind: ImageKind | null): ImageQuery | null {
  const href = safeHref(record.href ?? record.url ?? record.link)
  const rated = ratings(record.ratings ?? record.audience)
  const raw = record.image ?? record.cover ?? record.img
  const asked = isRecord(raw) ? text(raw.find, raw.query, raw.search) : text(record.find, record.imageQuery)
  const askedKind = imageKind(isRecord(raw) ? raw.kind : record.kind) ?? listKind
  const guessed = guessKind(href, rated)
  const boardGame = guessed === 'boardgame' || BOARD_GAME_TEXT.test([subtitle, ...strings(record.meta ?? record.tags, 5)].filter(Boolean).join(' '))
  const shopped = record.shop === true ? 'product' : null
  const kind = boardGame && (askedKind === null || askedKind === 'any' || askedKind === 'game' || askedKind === 'product')
    ? 'boardgame'
    : askedKind === null || askedKind === 'any' ? guessed ?? shopped ?? askedKind ?? (asked ? 'any' : 'page') : askedKind
  const ownPage = isRecord(raw) ? safeHref(raw.page) : null
  const pages = [...new Set([ownPage, href, ...rated.map((rating) => rating.href), ...links(record.links).map((link) => link.href)])]
    .filter((page): page is string => page !== null)
    .slice(0, MAX_PAGES)
  if (kind === 'page' && pages.length === 0) return null
  return {
    query: asked ?? title,
    kind,
    ...(pages.length > 0 ? { pages } : {}),
    ...(kind === 'book' && !asked ? { author: creator(subtitle) } : {}),
    ...(kind === 'place' ? { near: locality(subtitle) } : {}),
    ...(kind === 'film' || kind === 'any' ? { year: yearOf(subtitle) } : {}),
  }
}

const COUNT = new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 })

function ratings(value: unknown): Rating[] {
  return list(value).flatMap((entry): Rating[] => {
    if (!isRecord(entry)) return []
    const source = text(entry.source, entry.site, entry.name, entry.label)
    const raw = entry.value ?? entry.score ?? entry.note ?? entry.rating
    const number = toNumber(raw)
    const guessed = number === null ? 10 : number <= 5 ? 5 : number <= 10 ? 10 : 100
    const parsed = score(isRecord(raw) ? raw : entry.max ? { value: raw, max: entry.max } : raw, guessed)
    if (!source || !parsed) return []
    const countValue = entry.count ?? entry.votes ?? entry.reviews
    const count = typeof countValue === 'number' ? `${COUNT.format(countValue)} avis` : text(countValue)
    return [{ source, score: parsed, count, href: safeHref(entry.href ?? entry.url) }]
  }).slice(0, 4)
}

const TONES: Record<string, Tone> = {
  good: 'good', ok: 'good', success: 'good', positive: 'good', bon: 'good', vert: 'good',
  warn: 'warn', warning: 'warn', caution: 'warn', moyen: 'warn', orange: 'warn',
  bad: 'bad', danger: 'bad', error: 'bad', negative: 'bad', mauvais: 'bad', rouge: 'bad',
  accent: 'accent', info: 'accent', highlight: 'accent',
}

function badge(value: unknown, toneValue?: unknown): Badge | null {
  if (isRecord(value)) return badge(value.label ?? value.text, value.tone ?? value.status)
  const label = text(value)
  if (label === null) return null
  const name = typeof toneValue === 'string' ? toneValue.toLowerCase() : ''
  return { label, tone: TONES[name] ?? 'neutral' }
}

function links(value: unknown): Link[] {
  return list(value).flatMap((entry): Link[] => {
    if (typeof entry === 'string') {
      const href = safeHref(entry)
      return href ? [{ label: new URL(href).hostname.replace(/^www\./u, ''), href }] : []
    }
    if (!isRecord(entry)) return []
    const href = safeHref(entry.href ?? entry.url)
    return href ? [{ label: text(entry.label, entry.title, entry.text) ?? new URL(href).hostname, href }] : []
  }).slice(0, 4)
}

function strings(value: unknown, limit: number): string[] {
  if (typeof value === 'string') return value.split(/\s*[·|]\s*/u).filter(Boolean).slice(0, limit)
  return list(value).map((entry) => text(entry)).filter((entry): entry is string => entry !== null).slice(0, limit)
}

/** Recherche marchande d'un produit : une chaîne, ou true pour reprendre le titre. */
function shop(value: unknown, title: string, subtitle: string | null): string | null {
  if (value === true) return [title, subtitle?.replace(/[\s,·-]*\b\d{4}\b/gu, '').trim()].filter(Boolean).join(' ')
  if (isRecord(value)) return text(value.query, value.search)
  return text(value)
}

export const SHOPS = [
  { name: 'Amazon', url: (query: string) => `https://www.amazon.fr/s?k=${encodeURIComponent(query)}` },
  { name: 'Vinted', url: (query: string) => `https://www.vinted.fr/catalog?search_text=${encodeURIComponent(query)}` },
] as const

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
      score: score(record.score ?? record.confidence ?? record.rating),
      tags: tags(record.tags),
      image: image(record.image, record.img, record.cover, record.thumbnail, record.thumb),
      imageQuery: imageQuery(record, clean, null, imageKind(raw.find)),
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
  const found = TONES[typeof value === 'string' ? value.toLowerCase() : '']
  return found === 'good' ? 'good' : found === 'bad' || found === 'warn' ? 'bad' : 'neutral'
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

const IMAGE_KEYS = (record: Raw) => image(record.image, record.img, record.cover, record.thumbnail, record.thumb, record.poster, record.photo)

function cards(raw: Raw): CardsSpec | string {
  const items = list(raw.items, raw.cards).flatMap((entry): InfoCard[] => {
    const record = isRecord(entry) ? entry : { title: entry }
    const title = text(record.title, record.label, record.name)
    if (title === null) return []
    return [{
      title,
      body: text(record.body, record.detail, record.description, record.text, record.caption),
      meta: text(record.meta, record.kicker, record.subtitle),
      tags: tags(record.tags),
      href: safeHref(record.href ?? record.url ?? record.link),
      image: IMAGE_KEYS(record),
      imageQuery: imageQuery(record, title, text(record.subtitle, record.meta), imageKind(raw.find)),
      ratings: ratings(record.ratings ?? record.audience),
      badge: badge(record.badge, record.tone),
      shop: shop(record.shop ?? record.buy, title, null),
    }]
  }).slice(0, MAX_ITEMS)
  if (items.length === 0) return 'des cartes demandent au moins un élément {title}'
  return { type: 'cards', title: text(raw.title), items }
}

function listSpec(raw: Raw): ListSpec | string {
  const items = list(raw.items, raw.entries, raw.rows).flatMap((entry): ListItem[] => {
    const record = isRecord(entry) ? entry : { title: entry }
    const title = text(record.title, record.label, record.name)
    if (title === null) return []
    return [{
      title,
      href: safeHref(record.href ?? record.url ?? record.link),
      subtitle: text(record.subtitle, record.year, record.author, record.kicker),
      description: text(record.description, record.body, record.detail, record.summary, record.text),
      meta: strings(record.meta ?? record.tags, 5),
      image: IMAGE_KEYS(record),
      imageQuery: imageQuery(record, title, text(record.subtitle, record.author), imageKind(raw.find)),
      ratings: ratings(record.ratings ?? record.audience),
      score: score(record.score ?? record.rating ?? record.match),
      value: text(record.value, record.figure),
      badge: badge(record.badge ?? record.status, record.tone),
      bullets: strings(record.bullets ?? record.points, 6),
      pros: strings(record.pros ?? record.plus ?? record.strengths, MAX_POINTS),
      cons: strings(record.cons ?? record.minus ?? record.weaknesses, MAX_POINTS),
      links: links(record.links),
      shop: shop(record.shop ?? record.buy, title, text(record.subtitle, record.author)),
    }]
  }).slice(0, MAX_ITEMS)
  if (items.length === 0) return 'une liste demande au moins un élément {title}'
  return {
    type: 'list',
    title: text(raw.title),
    detail: text(raw.detail, raw.subtitle, raw.description),
    ranked: raw.ranked === true || raw.numbered === true || ['ranking', 'classement', 'rank'].includes((text(raw.type) ?? '').toLowerCase()),
    items,
  }
}

function gallery(raw: Raw): GallerySpec | string {
  const images = list(raw.images, raw.items, raw.photos).flatMap((entry): GalleryImage[] => {
    const record = isRecord(entry) ? entry : { src: entry }
    const src = image(record.src, record.url, record.image)
    if (src === null) return []
    const caption = text(record.caption, record.title, record.label)
    return [{ src, alt: text(record.alt) ?? caption ?? 'image', caption }]
  }).slice(0, MAX_GALLERY)
  if (images.length === 0) return 'une galerie demande au moins une image https'
  return { type: 'gallery', title: text(raw.title), images }
}

function compare(raw: Raw): CompareSpec | string {
  let criteria = strings(raw.criteria ?? raw.columns ?? raw.headers, MAX_CRITERIA)
  const records = list(raw.rows, raw.items).filter(isRecord)
  if (criteria.length === 0) {
    const first = records.find((record) => isRecord(record.scores))
    if (first) criteria = Object.keys(first.scores as Raw).slice(0, MAX_CRITERIA)
  }
  if (criteria.length === 0) return 'une comparaison demande des critères'
  const rows = records.flatMap((record): CompareRow[] => {
    const label = text(record.label, record.name, record.title)
    if (label === null) return []
    const source = record.scores ?? record.values
    const values = isRecord(source)
      ? criteria.map((criterion) => toNumber(source[criterion]))
      : criteria.map((_, index) => toNumber(list(source)[index]))
    return [{ label, href: safeHref(record.href ?? record.url), scores: values }]
  }).slice(0, MAX_ITEMS)
  if (rows.length === 0) return 'une comparaison demande au moins une ligne {label, scores}'
  const highest = Math.max(...rows.flatMap((row) => row.scores.filter((value): value is number => value !== null)), 0)
  const declared = toNumber(raw.max ?? raw.scale)
  const max = declared !== null && declared > 0 ? declared : highest <= 5 ? 5 : highest <= 10 ? 10 : 100
  return { type: 'compare', title: text(raw.title), detail: text(raw.detail, raw.subtitle, raw.description), max, criteria, rows }
}

const BUILDERS: Record<UiSpec['type'], (raw: Raw) => UiSpec | string> = {
  choice, list: listSpec, cards, gallery, compare, chart, stats,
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

export const DESIRE_STEPS = 5

/** Ligne ajoutée au message suivant pour un choix, ou null sans sélection. L'envie notée par l'utilisateur suit l'option. */
export function choiceReply(spec: ChoiceSpec, selected: string[], desire: Record<string, number> = {}): string | null {
  const labels = spec.options
    .filter((option) => selected.includes(option.id))
    .map((option) => (desire[option.id] ? `${option.label} (envie ${desire[option.id]}/${DESIRE_STEPS})` : option.label))
  if (labels.length === 0) return null
  return `Choix « ${spec.question} » : ${labels.join(' · ')}`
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
