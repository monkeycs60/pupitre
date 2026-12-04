import { useCallback, useEffect, useRef, useState } from 'react'
import Markdown from './Markdown'
import { MediaLightbox, type MediaGallery, type ZoomedMedia } from './DocumentMediaZoom'

function galleryAround(article: HTMLElement | null, src: string, alt: string): MediaGallery {
  const items: ZoomedMedia[] = [...(article?.querySelectorAll<HTMLImageElement | HTMLVideoElement>('.markdown-media') ?? [])]
    .map((element) => element instanceof HTMLVideoElement
      ? { kind: 'video' as const, src: element.getAttribute('src') ?? '', alt: element.getAttribute('aria-label') ?? '', time: element.currentTime }
      : { kind: 'image' as const, src: element.getAttribute('src') ?? '', alt: element.alt, time: 0 })
    .filter((item) => item.src)
  const index = items.findIndex((item) => item.src === src)
  return index >= 0 ? { items, index } : { items: [{ kind: 'image', src, alt, time: 0 }], index: 0 }
}

export function MarkdownDocument({ url, scope }: { url: string; scope: string }) {
  const [source, setSource] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [gallery, setGallery] = useState<MediaGallery | null>(null)
  const articleRef = useRef<HTMLElement>(null)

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

  const openMedia = useCallback((src: string, alt: string) => {
    setGallery(galleryAround(articleRef.current, src, alt))
  }, [])
  const closeMedia = useCallback(() => setGallery(null), [])

  if (error !== null && source === null) return <p role="alert">{error}</p>
  if (source === null) return <p>Préparation de l’aperçu…</p>
  return (
    <div className="markdown-document-scroll">
      <article ref={articleRef} className="markdown-document assistant-message">
        <Markdown scope={scope} onImageOpen={openMedia}>{source}</Markdown>
      </article>
      {gallery ? <MediaLightbox gallery={gallery} onClose={closeMedia} /> : null}
    </div>
  )
}
