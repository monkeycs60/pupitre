import { useSyncExternalStore } from 'react'
import { httpUrl } from './transport'

export type ImageKind = 'book' | 'film' | 'game' | 'boardgame' | 'place' | 'product' | 'repo' | 'any' | 'page'

export interface ImageQuery {
  query: string
  kind: ImageKind
  /** Pages citées par l'agent, la fiche de l'élément d'abord : leur image d'aperçu sert d'affiche ou de visuel. */
  pages?: string[]
  /** Auteur d'un livre, cherché avec le titre dans les catalogues. */
  author?: string | null
  /** Année d'une œuvre : départage les homonymes. */
  year?: number | null
  /** Ville ou région d'un lieu. */
  near?: string | null
}

interface Entry {
  pending: boolean
  url: string | null
  at: number
}

const STORAGE_KEY = 'pupitre.image-lookup'
const STORAGE_LIMIT = 400
const MAX_PARALLEL = 3
const RETRY_MISS_MS = 5 * 60 * 1000
const MAX_RETRIES = 4
const KEEP_LOADING_MS = 5_000
const entries = new Map<string, Entry>()
const listeners = new Set<() => void>()
const waiting: Array<() => void> = []
let running = 0
let loaded = false

function keyOf(lookup: ImageQuery): string {
  return `${lookup.kind}:${lookup.query.trim().toLocaleLowerCase('fr-FR')}:${lookup.author ?? ''}:${lookup.year ?? ''}:${lookup.near ?? ''}:${lookup.pages?.join(' ') ?? ''}`
}

function load() {
  if (loaded) return
  loaded = true
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, string | null>
    for (const [key, url] of Object.entries(stored)) {
      if (typeof url === 'string' && url.startsWith('https://')) entries.set(key, { pending: false, url, at: 0 })
    }
  } catch { /* cache illisible : on redemande */ }
}

function persist() {
  try {
    const done = [...entries].filter(([, entry]) => entry.url !== null).slice(-STORAGE_LIMIT)
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(done.map(([key, entry]) => [key, entry.url]))))
  } catch { /* stockage plein ou indisponible */ }
}

function settle(key: string, url: string | null) {
  entries.set(key, { pending: false, url, at: Date.now() })
  if (url !== null) persist()
  for (const listener of listeners) listener()
}

function drain() {
  while (running < MAX_PARALLEL) {
    const next = waiting.shift()
    if (!next) return
    running += 1
    next()
  }
}

function release() {
  running -= 1
  drain()
}

async function ask(lookup: ImageQuery): Promise<{ url: string | null; retryInMs: number | null }> {
  const params = new URLSearchParams({
    q: lookup.query,
    kind: lookup.kind,
    ...(lookup.author ? { author: lookup.author } : {}),
    ...(lookup.year ? { year: String(lookup.year) } : {}),
    ...(lookup.near ? { near: lookup.near } : {}),
  })
  for (const page of lookup.pages ?? []) params.append('page', page)
  const response = await fetch(httpUrl(`/api/image-search?${params}`))
  if (!response.ok) return { url: null, retryInMs: null }
  const data = await response.json() as { image?: unknown; retryInMs?: unknown }
  const url = typeof data.image === 'string' && data.image.startsWith('https://') ? data.image : null
  return { url, retryInMs: typeof data.retryInMs === 'number' ? data.retryInMs : null }
}

function request(key: string, lookup: ImageQuery, retries = 0) {
  entries.set(key, { pending: true, url: null, at: Date.now() })
  waiting.push(() => {
    ask(lookup)
      .then(({ url, retryInMs }) => {
        const again = url === null && retryInMs !== null && retries < MAX_RETRIES
        if (!again || retryInMs > KEEP_LOADING_MS) settle(key, url)
        if (again) setTimeout(() => request(key, lookup, retries + 1), retryInMs)
      })
      .catch(() => settle(key, null))
      .finally(release)
  })
  drain()
}

function needsRequest(entry: Entry | undefined): boolean {
  return !entry || (!entry.pending && entry.url === null && Date.now() - entry.at > RETRY_MISS_MS)
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Image trouvée par le sidecar pour un titre. La première lecture lance la
 * recherche ; une image trouvée est gardée, un échec se retente au bout de cinq
 * minutes.
 */
export function useImageLookup(lookup: ImageQuery | null): Entry | null {
  load()
  const key = lookup ? keyOf(lookup) : null
  const entry = useSyncExternalStore(subscribe, () => (key ? entries.get(key) ?? null : null))
  if (key && lookup && needsRequest(entries.get(key))) request(key, lookup)
  return entry
}

export function resetImageLookup() {
  entries.clear()
  waiting.length = 0
  loaded = false
}
