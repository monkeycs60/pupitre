import { useEffect, useState } from 'react'
import Markdown from './Markdown'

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
      <article className="markdown-document assistant-message">
        <Markdown scope={scope}>{source}</Markdown>
      </article>
    </div>
  )
}
