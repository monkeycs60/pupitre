import { useSyncExternalStore } from 'react'
import { httpUrl } from './transport'

export type ImageKind = 'book' | 'game' | 'repo' | 'any' | 'page'

export interface ImageQuery {
  query: string
  kind: ImageKind
  /** Page citée par l'agent : son image d'aperçu sert d'affiche ou de visuel. */
  page?: string | null
  /** Auteur d'un livre, cherché avec le titre sur Open Library seulement. */
  author?: string | null
}

interface Entry {
  pending: boolean
  url: string | null
}

const STORAGE_KEY = 'pupitre.image-lookup'
const STORAGE_LIMIT = 400
const entries = new Map<string, Entry>()
const listeners = new Set<() => void>()
let loaded = false

function keyOf(lookup: ImageQuery): string {
  return `${lookup.kind}:${lookup.query.trim().toLocaleLowerCase('fr-FR')}:${lookup.author ?? ''}:${lookup.page ?? ''}`
}

function load() {
  if (loaded) return
  loaded = true
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, string | null>
    for (const [key, url] of Object.entries(stored)) {
      if (url === null || (typeof url === 'string' && url.startsWith('https://'))) entries.set(key, { pending: false, url })
    }
  } catch { /* cache illisible : on redemande */ }
}

function persist() {
  try {
    const done = [...entries].filter(([, entry]) => !entry.pending).slice(-STORAGE_LIMIT)
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(done.map(([key, entry]) => [key, entry.url]))))
  } catch { /* stockage plein ou indisponible */ }
}

function settle(key: string, url: string | null, remember: boolean) {
  entries.set(key, { pending: false, url })
  if (remember) persist()
  for (const listener of listeners) listener()
}

function request(key: string, lookup: ImageQuery) {
  entries.set(key, { pending: true, url: null })
  const params = new URLSearchParams({
    q: lookup.query,
    kind: lookup.kind,
    ...(lookup.author ? { author: lookup.author } : {}),
    ...(lookup.page ? { page: lookup.page } : {}),
  })
  fetch(httpUrl(`/api/image-search?${params}`))
    .then(async (response) => {
      if (!response.ok) return settle(key, null, false)
      const data = await response.json() as { image?: unknown }
      const url = typeof data.image === 'string' && data.image.startsWith('https://') ? data.image : null
      settle(key, url, true)
    })
    .catch(() => settle(key, null, false))
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Image trouvée par le sidecar pour un titre. La première lecture lance la
 * recherche ; le résultat, même vide, est gardé pour ne pas redemander à
 * chaque affichage du fil.
 */
export function useImageLookup(lookup: ImageQuery | null): Entry | null {
  load()
  const key = lookup ? keyOf(lookup) : null
  const entry = useSyncExternalStore(subscribe, () => (key ? entries.get(key) ?? null : null))
  if (key && lookup && !entries.has(key)) request(key, lookup)
  return entry
}

export function resetImageLookup() {
  entries.clear()
  loaded = false
}
