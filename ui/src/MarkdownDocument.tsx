import { useCallback, useEffect, useRef, useState } from 'react'
import Markdown from './Markdown'
import { MediaLightbox, type MediaGallery, type ZoomedMedia } from './DocumentMediaZoom'
import { createHtmlDocumentViewToken } from './api'
import { eventIdOfBlock } from './eventBlocks'
import type { HtmlDocumentBlock } from './groupEvents'
import { htmlDocumentContentUrl } from './transport'

function galleryAround(article: HTMLElement | null, src: string, alt: string): MediaGallery {
  const items: ZoomedMedia[] = [...(article?.querySelectorAll<HTMLImageElement | HTMLVideoElement>('.markdown-media') ?? [])]
    .map((element) => element instanceof HTMLVideoElement
      ? { kind: 'video' as const, src: element.getAttribute('src') ?? '', alt: element.getAttribute('aria-label') ?? '', time: element.currentTime }
      : { kind: 'image' as const, src: element.getAttribute('src') ?? '', alt: element.alt, time: 0 })
    .filter((item) => item.src)
  const index = items.findIndex((item) => item.src === src)
  return index >= 0 ? { items, index } : { items: [{ kind: 'image', src, alt, time: 0 }], index: 0 }
}

function MarkdownArticle({ source, scope, className }: { source: string; scope: string; className: string }) {
  const [gallery, setGallery] = useState<MediaGallery | null>(null)
  const articleRef = useRef<HTMLDivElement>(null)
  const openMedia = useCallback((src: string, alt: string) => {
    setGallery(galleryAround(articleRef.current, src, alt))
  }, [])
  const closeMedia = useCallback(() => setGallery(null), [])
  return (
    <>
      <div ref={articleRef} className={className}>
        <Markdown scope={scope} onImageOpen={openMedia}>{source}</Markdown>
      </div>
      {gallery ? <MediaLightbox gallery={gallery} onClose={closeMedia} /> : null}
    </>
  )
}

export function MarkdownDocument({ url, scope }: { url: string; scope: string }) {
  const [source, setSource] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    setError(null)
    void fetch(url, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error('Chargement impossible')
        return response.text()
      })
      .then(setSource)
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Document illisible')
      })
    return () => controller.abort()
  }, [url])

  if (error !== null && source === null) return <p role="alert">{error}</p>
  if (source === null) return <p>Préparation de l’aperçu…</p>
  return (
    <div className="markdown-document-scroll">
      <MarkdownArticle className="markdown-document assistant-message" source={source} scope={scope} />
    </div>
  )
}

const reportSources = new Map<string, string>()

export function MarkdownReport({ block }: { block: HtmlDocumentBlock }) {
  const [source, setSource] = useState(() => reportSources.get(block.documentId) ?? null)
  const [missing, setMissing] = useState(false)

  useEffect(() => {
    if (source !== null) return
    const controller = new AbortController()
    void createHtmlDocumentViewToken(block.documentId)
      .then((grant) => fetch(htmlDocumentContentUrl(block.documentId, grant.token), { signal: controller.signal }))
      .then((response) => {
        if (!response.ok) throw new Error(String(response.status))
        return response.text()
      })
      .then((text) => {
        reportSources.set(block.documentId, text)
        setSource(text)
      })
      .catch(() => {
        if (!controller.signal.aborted) setMissing(true)
      })
    return () => controller.abort()
  }, [block.documentId, source])

  if (missing) return <p className="markdown-report-missing">Rapport « {block.title} » indisponible</p>
  if (source === null) return null
  return (
    <article className="message-row message-row-assistant" data-event-id={eventIdOfBlock(block.id)}>
      <MarkdownArticle className="message-bubble assistant-message markdown-report" source={source} scope={block.documentId} />
    </article>
  )
}
