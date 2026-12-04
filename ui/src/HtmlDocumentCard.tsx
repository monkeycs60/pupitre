import { eventIdOfBlock } from './eventBlocks'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { openUrl } from '@tauri-apps/plugin-opener'
import {
  ApiError,
  createHtmlDocumentViewToken,
  deleteHtmlDocument,
  getHtmlDocument,
  openDocumentInSystem,
  updateDocumentText,
} from './api'
import type { HtmlDocumentBlock } from './groupEvents'
import type { HtmlDocument, HtmlDocumentState } from './types'
import { documentDownloadUrl, htmlDocumentContentUrl, htmlDocumentExternalUrl, hasTauriRuntime } from './transport'
import { useNow } from './useNow'
import { DelimitedTable } from './DelimitedTable'
import { MarkdownDocument } from './MarkdownDocument'
import { embeddedPreviewUrl, MediaLightbox, useDocumentMediaZoom } from './DocumentMediaZoom'

function formatBytes(value: number): string {
  if (value < 1024) return `${value} o`
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} Ko`
  return `${(value / (1024 * 1024)).toFixed(1).replace('.', ',')} Mio`
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value))
}

function remainingLabel(expiresAt: string, now: number): string {
  const remainingMs = Date.parse(expiresAt) - now
  if (remainingMs <= 0) return 'expiré'
  const minutes = Math.max(1, Math.ceil(remainingMs / 60_000))
  if (minutes < 60) return `expire dans ${minutes} min`
  const hours = Math.ceil(minutes / 60)
  return `expire dans ${hours} h`
}

function eventSnapshot(block: HtmlDocumentBlock): HtmlDocument {
  return {
    id: block.documentId,
    conversationId: '',
    conversationTitle: null,
    projectId: null,
    projectName: null,
    title: block.title,
    summary: block.summary ?? null,
    kind: block.documentKind ?? 'html',
    mimeType: block.mimeType ?? 'text/html',
    originalName: block.originalName ?? 'index.html',
    sizeBytes: block.sizeBytes,
    sha256: '',
    createdAt: block.createdAt,
    expiresAt: block.expiresAt,
    retainedAt: null,
    expiredAt: null,
    deletedAt: null,
    state: block.expiresAt === null ? 'retained' : 'available',
    searchSnippet: null,
    matchCount: 0,
  }
}

function wasAutoOpened(documentId: string): boolean {
  try {
    return window.sessionStorage.getItem(`pupitre:html-document-opened:${documentId}`) === '1'
  } catch {
    return false
  }
}

function markAutoOpened(documentId: string): void {
  try {
    window.sessionStorage.setItem(`pupitre:html-document-opened:${documentId}`, '1')
  } catch {
    // Un stockage désactivé ne doit pas empêcher l'aperçu.
  }
}

function errorMessage(reason: unknown, fallback: string): string {
  if (reason instanceof Error) return reason.message
  if (typeof reason === 'string' && reason.trim()) return reason
  return fallback
}

export function HtmlDocumentCard({
  block,
  defaultOpen = false,
}: {
  block: HtmlDocumentBlock
  defaultOpen?: boolean
}) {
  const [shouldAutoOpen] = useState(() => defaultOpen && !wasAutoOpened(block.documentId))
  const [document, setDocument] = useState<HtmlDocument>(() => eventSnapshot(block))
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [isOpen, setIsOpen] = useState(shouldAutoOpen)
  const [isExpanded, setIsExpanded] = useState(false)
  const [busyAction, setBusyAction] = useState<'preview' | 'open' | 'delete' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [source, setSource] = useState<string | null>(null)
  const [savedSource, setSavedSource] = useState<string | null>(null)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle')
  const [isEditing, setIsEditing] = useState(false)
  const [delimitedSource, setDelimitedSource] = useState<string | null>(null)
  const now = useNow()
  const previewFrameRef = useRef<HTMLIFrameElement>(null)
  const mediaZoom = useDocumentMediaZoom(previewFrameRef)

  useEffect(() => {
    const controller = new AbortController()
    let ignore = false
    if (shouldAutoOpen) markAutoOpened(block.documentId)

    void getHtmlDocument(block.documentId, controller.signal)
      .then(async (current) => {
        if (ignore) return
        setDocument(current)
        if (!shouldAutoOpen || (current.state !== 'available' && current.state !== 'retained')) return
        setBusyAction('preview')
        const grant = await createHtmlDocumentViewToken(block.documentId)
        if (ignore) return
        setPreviewUrl(htmlDocumentContentUrl(block.documentId, grant.token))
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted || ignore) return
        setError(errorMessage(reason, 'Document HTML illisible'))
        if (reason instanceof ApiError && reason.status === 404) {
          setDocument((current) => ({
            ...current,
            state: 'deleted',
            deletedAt: new Date().toISOString(),
          }))
        }
        setIsOpen(false)
      })
      .finally(() => {
        if (!ignore) setBusyAction(null)
      })

    return () => {
      ignore = true
      controller.abort()
    }
  }, [block.documentId, shouldAutoOpen])

  const timedOut = document.state === 'available'
    && document.expiresAt !== null
    && Date.parse(document.expiresAt) <= now
  const effectiveState: HtmlDocumentState = timedOut ? 'expired' : document.state
  const canView = effectiveState === 'available' || effectiveState === 'retained'
  const documentKind = document.kind ?? 'html'
  const editable = ['html', 'csv', 'tsv', 'markdown', 'text', 'json'].includes(documentKind)
  const isDelimited = documentKind === 'csv' || documentKind === 'tsv'

  const createViewUrl = useCallback(async (): Promise<string> => {
    const grant = await createHtmlDocumentViewToken(block.documentId)
    return htmlDocumentContentUrl(block.documentId, grant.token)
  }, [block.documentId])

  const changeExpandedState = useCallback(async (nextExpanded: boolean) => {
    if (!canView) return
    setBusyAction('preview')
    setError(null)
    try {
      setPreviewUrl(await createViewUrl())
      setIsOpen(true)
      setIsExpanded(nextExpanded)
    } catch (reason) {
      setError(errorMessage(reason, 'Aperçu indisponible'))
      if (!nextExpanded) setIsExpanded(false)
    } finally {
      setBusyAction(null)
    }
  }, [canView, createViewUrl])

  useEffect(() => {
    if (!isOpen || (document.kind !== 'docx' && document.kind !== 'xlsx')) return
    const timer = window.setInterval(() => {
      void getHtmlDocument(block.documentId).then(async (updated) => {
        if (updated.sha256 === document.sha256) return
        setDocument(updated)
        setPreviewUrl(await createViewUrl())
      }).catch(() => {})
    }, 2000)
    return () => window.clearInterval(timer)
  }, [block.documentId, createViewUrl, document.kind, document.sha256, isOpen])

  useEffect(() => {
    if (!isDelimited || !isOpen || !previewUrl) return
    const controller = new AbortController()
    setDelimitedSource(null)
    void fetch(previewUrl, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error('Chargement impossible')
        return response.text()
      })
      .then(setDelimitedSource)
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(reason, 'Aperçu tabulaire indisponible'))
      })
    return () => controller.abort()
  }, [isDelimited, isOpen, previewUrl])

  useEffect(() => {
    if (!editable || !isEditing || !previewUrl || source !== null) return
    const controller = new AbortController()
    void fetch(previewUrl, { signal: controller.signal }).then((response) => response.text()).then((value) => {
      setSource(value)
      setSavedSource(value)
    }).catch(() => {})
    return () => controller.abort()
  }, [editable, isEditing, previewUrl, source])

  useEffect(() => {
    if (!isExpanded) return
    // Le focus peut être dans l'iframe ; l'écouteur global garde Échap fiable.
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      void changeExpandedState(false)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [changeExpandedState, isExpanded])

  useEffect(() => {
    if (!editable || source === null || savedSource === null || source === savedSource) return
    const timer = window.setTimeout(() => {
      setSaveState('saving')
      void updateDocumentText(block.documentId, source, document.sha256).then(async (updated) => {
        setDocument(updated)
        setSavedSource(source)
        setSaveState('saved')
        setPreviewUrl(await createViewUrl())
      }).catch((reason: unknown) => setError(errorMessage(reason, 'Enregistrement impossible')))
    }, 600)
    return () => window.clearTimeout(timer)
  }, [block.documentId, createViewUrl, document.sha256, editable, savedSource, source])

  async function togglePreview() {
    if (!canView) return
    if (isOpen) {
      setIsOpen(false)
      setIsExpanded(false)
      setIsEditing(false)
      return
    }
    setBusyAction('preview')
    setError(null)
    try {
      setPreviewUrl(await createViewUrl())
      setIsOpen(true)
    } catch (reason) {
      setError(errorMessage(reason, 'Aperçu indisponible'))
    } finally {
      setBusyAction(null)
    }
  }

  async function openExternally() {
    if (!canView) return
    setBusyAction('open')
    setError(null)
    try {
      if (documentKind === 'docx' || documentKind === 'xlsx') {
        await openDocumentInSystem(block.documentId)
      } else {
        const grant = await createHtmlDocumentViewToken(block.documentId)
        const url = htmlDocumentExternalUrl(block.documentId, grant.token)
        if (hasTauriRuntime()) await openUrl(url)
        else window.open(url, '_blank', 'noopener,noreferrer')
      }
    } catch (reason) {
      setError(errorMessage(reason, 'Ouverture impossible'))
    } finally {
      setBusyAction(null)
    }
  }

  async function download() {
    if (!canView) return
    setBusyAction('open')
    setError(null)
    try {
      const grant = await createHtmlDocumentViewToken(block.documentId)
      const link = window.document.createElement('a')
      link.href = documentDownloadUrl(block.documentId, grant.token)
      link.download = document.originalName
      window.document.body.append(link)
      link.click()
      link.remove()
    } catch (reason) {
      setError(errorMessage(reason, 'Téléchargement impossible'))
    } finally {
      setBusyAction(null)
    }
  }

  async function remove() {
    if (!window.confirm(`Supprimer « ${document.title} » ? Le contenu ne sera pas récupérable.`)) return
    setBusyAction('delete')
    setError(null)
    try {
      setDocument(await deleteHtmlDocument(block.documentId))
      setIsOpen(false)
      setIsExpanded(false)
      setPreviewUrl(null)
      setIsEditing(false)
    } catch (reason) {
      setError(errorMessage(reason, 'Suppression impossible'))
    } finally {
      setBusyAction(null)
    }
  }

  const status = effectiveState === 'retained'
    ? 'Permanent'
    : effectiveState === 'expired'
      ? 'Expiré'
      : effectiveState === 'deleted'
        ? 'Supprimé'
        : document.expiresAt === null
          ? 'Disponible'
          : remainingLabel(document.expiresAt, now)

  const card = (
    <section
        className={`html-document-card is-${effectiveState}${isExpanded ? ' is-expanded' : ''}`}
        data-event-id={eventIdOfBlock(block.id)}
        aria-label={`Document ${documentKind.toUpperCase()} ${document.title}`}
        role={isExpanded ? 'dialog' : undefined}
        aria-modal={isExpanded ? true : undefined}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && isExpanded && !event.defaultPrevented) {
            event.preventDefault()
            void changeExpandedState(false)
          }
        }}
      >
      <header className="html-document-header">
        <button
          type="button"
          className="html-document-toggle"
          onClick={() => void togglePreview()}
          disabled={!canView || busyAction === 'preview'}
          aria-expanded={isOpen && canView}
        >
          <span className="html-document-caret" aria-hidden="true">{isOpen && canView ? '⌄' : '›'}</span>
          <span className="html-document-heading">
            <span className="html-document-kind">Document {documentKind.toUpperCase()}</span>
            <strong>{document.title}</strong>
            <span className="html-document-meta">
              {formatBytes(document.sizeBytes)} · {formatDate(document.createdAt)} · {status}
            </span>
          </span>
        </button>
        <div className="html-document-actions">
          {canView ? (
            <>
              {editable ? (
                <button type="button" onClick={() => {
                  setIsEditing((current) => !current)
                  if (!isOpen) void togglePreview()
                }} disabled={busyAction !== null} aria-pressed={isEditing}>
                  {isEditing ? 'Masquer le code' : 'Modifier'}
                </button>
              ) : null}
              {documentKind === 'markdown' ? null : (
                <button type="button" onClick={() => void openExternally()} disabled={busyAction !== null}>
                  {busyAction === 'open' ? 'Ouverture…' : documentKind === 'docx' || documentKind === 'xlsx' ? 'Modifier dans LibreOffice' : 'Ouvrir ↗'}
                </button>
              )}
              <button type="button" onClick={() => void download()} disabled={busyAction !== null}>
                Télécharger
              </button>
              <button
                type="button"
                onClick={() => void changeExpandedState(!isExpanded)}
                disabled={busyAction !== null}
                autoFocus={isExpanded}
              >
                {isExpanded ? 'Réduire' : 'Plein écran'}
              </button>
              <button
                type="button"
                className="is-danger"
                onClick={() => void remove()}
                disabled={busyAction !== null}
              >
                {busyAction === 'delete' ? 'Suppression…' : 'Supprimer'}
              </button>
            </>
          ) : null}
        </div>
      </header>

      {document.summary ? <p className="html-document-summary">{document.summary}</p> : null}
      {error ? <p className="html-document-error" role="alert">{error}</p> : null}
      {!canView ? (
        <p className="html-document-unavailable">
          {effectiveState === 'expired'
            ? 'Le contenu a été supprimé automatiquement après 24 heures.'
            : 'Le contenu de ce document a été supprimé.'}
        </p>
      ) : isOpen ? (
        <div className={`html-document-preview${documentKind === 'markdown' ? ' is-native' : ''}`}>
          {editable && isEditing && source !== null ? (
            <div className="html-document-editor">
              <textarea aria-label={`Modifier ${document.title}`} value={source} onChange={(event) => { setSource(event.target.value); setSaveState('idle') }} spellCheck={false} />
              <span>{saveState === 'saving' ? 'Enregistrement…' : saveState === 'saved' ? 'Enregistré' : source !== savedSource ? 'Modifications…' : ''}</span>
            </div>
          ) : null}
          {isDelimited && delimitedSource !== null ? (
            <DelimitedTable content={delimitedSource} kind={documentKind} />
          ) : previewUrl && documentKind === 'markdown' ? (
            <MarkdownDocument url={previewUrl} scope={block.documentId} />
          ) : previewUrl && !isDelimited ? (
            <iframe
              ref={previewFrameRef}
              src={documentKind === 'html' ? embeddedPreviewUrl(previewUrl) : previewUrl}
              title={`Aperçu de ${document.title}`}
              sandbox={documentKind === 'html' ? 'allow-scripts allow-modals' : undefined}
              referrerPolicy="no-referrer"
            />
          ) : <p>Préparation de l’aperçu…</p>}
        </div>
      ) : null}
      {mediaZoom.gallery ? <MediaLightbox gallery={mediaZoom.gallery} onClose={mediaZoom.close} /> : null}
      </section>
  )

  if (!isExpanded) return card
  return createPortal(
    <>
      <button
        type="button"
        className="html-document-backdrop"
        aria-label="Fermer la vue plein écran"
        onClick={() => void changeExpandedState(false)}
      />
      {card}
    </>,
    window.document.body,
  )
}
