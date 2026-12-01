import { useContext, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { TaskSelectionContext, TaskToggleContext } from './taskToggle'
import type { TaskAction } from './taskToggle'
import { ExternalLink } from './externalLink'
import { UiChart } from './PupitreUiChart'
import { choiceReply, parseUi, swipeReply } from './pupitreUiSpec'
import type { CardsSpec, ChoiceSpec, StatsSpec, SwipeDecision, SwipeSpec, UiSpec } from './pupitreUiSpec'

const STATE_KEY = 'pupitre.ui-state'
const STATE_LIMIT = 300
const SWIPE_LEAVE_MS = 200

function readStates(): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(STATE_KEY)
    const parsed = raw ? JSON.parse(raw) : {}
    return typeof parsed === 'object' && parsed !== null ? parsed : {}
  } catch {
    return {}
  }
}

function writeState(key: string, value: unknown) {
  try {
    const states = readStates()
    delete states[key]
    states[key] = value
    const keys = Object.keys(states)
    for (const old of keys.slice(0, Math.max(0, keys.length - STATE_LIMIT))) delete states[old]
    localStorage.setItem(STATE_KEY, JSON.stringify(states))
  } catch { /* stockage indisponible : l'état reste en mémoire */ }
}

/**
 * Le fil est virtualisé : un composant sorti de l'écran est démonté. Son état
 * (cartes triées, options choisies) est donc relu depuis le stockage local.
 */
function useStoredState<T>(key: string, initial: T, valid: (value: unknown) => value is T) {
  const [value, setValue] = useState<T>(() => {
    const stored = readStates()[key]
    return valid(stored) ? stored : initial
  })
  const latest = useRef(value)
  /** Part de la dernière valeur écrite : deux clics dans la même image ne s'écrasent pas. */
  const update = (change: (current: T) => T): T => {
    const next = change(latest.current)
    latest.current = next
    setValue(next)
    writeState(key, next)
    return next
  }
  return [value, update, () => latest.current] as const
}

function numericKey(text: string): number {
  let value = 2_166_136_261
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index)
    value = Math.imul(value, 16_777_619)
  }
  return value >>> 0
}

/** Relie un composant au composeur : sa réponse devient une ligne du message suivant. */
function useReply(scope: string, key: string) {
  const onToggle = useContext(TaskToggleContext)
  const selections = useContext(TaskSelectionContext)
  const index = numericKey(key)
  const pending = selections.some((action) => action.kind === 'ui' && action.scope === scope && action.index === index)
  const send = (label: string | null) => {
    if (!onToggle) return
    const action: TaskAction = { scope, index, label: label ?? '', kind: 'ui' }
    onToggle(action, label !== null)
  }
  return { send, pending, connected: onToggle !== null }
}

const isStringArray = (value: unknown): value is string[] => (
  Array.isArray(value) && value.every((item) => typeof item === 'string')
)

function ReplyStatus({ pending, connected, idle }: { pending: boolean; connected: boolean; idle: string }) {
  if (!connected) return <span className="pui-status">{idle}</span>
  return (
    <span className={`pui-status${pending ? ' is-pending' : ''}`} aria-live="polite">
      {pending ? 'Réponse ajoutée au message' : idle}
    </span>
  )
}

function Choice({ spec, scope, stateKey }: { spec: ChoiceSpec; scope: string; stateKey: string }) {
  const [selected, updateSelected] = useStoredState<string[]>(stateKey, [], isStringArray)
  const reply = useReply(scope, stateKey)
  const toggle = (id: string) => {
    const next = updateSelected((current) => (spec.multiple
      ? (current.includes(id) ? current.filter((item) => item !== id) : [...current, id])
      : (current.includes(id) ? [] : [id])))
    reply.send(choiceReply(spec, next))
  }
  const count = selected.filter((id) => spec.options.some((option) => option.id === id)).length
  return (
    <section className={`pui pui-choice${spec.multiple ? ' is-multiple' : ''}`} aria-label={spec.question}>
      <header className="pui-head">
        <div>
          <h4 className="pui-title">{spec.question}</h4>
          {spec.detail ? <p className="pui-detail">{spec.detail}</p> : null}
        </div>
        <span className="pui-kicker">{spec.multiple ? 'Plusieurs réponses' : 'Une réponse'}</span>
      </header>
      <div className="pui-options" role="group" aria-label={spec.question}>
        {spec.options.map((option) => {
          const isSelected = selected.includes(option.id)
          return (
            <button
              key={option.id}
              type="button"
              className={`pui-option${isSelected ? ' is-selected' : ''}${option.recommended ? ' is-recommended' : ''}`}
              aria-pressed={isSelected}
              onClick={() => toggle(option.id)}
            >
              <span className="pui-option-mark" aria-hidden="true">
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none"><path d="m3.5 8.5 3 3 6-7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </span>
              <span className="pui-option-body">
                <span className="pui-option-label">{option.label}</span>
                {option.detail ? <span className="pui-option-detail">{option.detail}</span> : null}
                {option.tags.length > 0 ? (
                  <span className="pui-tags">{option.tags.map((tag) => <span key={tag} className="pui-tag">{tag}</span>)}</span>
                ) : null}
              </span>
              <span className="pui-option-side">
                {option.recommended ? <span className="pui-badge">Recommandé</span> : null}
                {option.score !== null ? <span className="pui-score">{option.score}/10</span> : null}
              </span>
            </button>
          )
        })}
      </div>
      <footer className="pui-foot">
        <ReplyStatus
          pending={reply.pending}
          connected={reply.connected}
          idle={spec.multiple ? `${count} sélectionnée${count > 1 ? 's' : ''}` : count > 0 ? 'Choix fait' : 'Choisis une option'}
        />
      </footer>
    </section>
  )
}

const isDecisions = (value: unknown): value is Record<string, SwipeDecision> => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
  && Object.values(value).every((item) => item === 'keep' || item === 'drop')
)

function reducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
}

function Swipe({ spec, scope, stateKey }: { spec: SwipeSpec; scope: string; stateKey: string }) {
  const [decisions, updateDecisions, readDecisions] = useStoredState<Record<string, SwipeDecision>>(stateKey, {}, isDecisions)
  const reply = useReply(scope, stateKey)
  const [drag, setDrag] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [leaving, setLeaving] = useState<SwipeDecision | null>(null)
  const [announce, setAnnounce] = useState('')
  const start = useRef<{ x: number; y: number; id: number } | null>(null)
  const cardRef = useRef<HTMLDivElement | null>(null)
  const history = useRef<string[]>([])
  const busy = useRef(false)

  const remaining = spec.cards.filter((card) => decisions[card.id] === undefined)
  const top = remaining[0] ?? null
  const done = spec.cards.length - remaining.length
  const complete = remaining.length === 0

  const sendIfComplete = (next: Record<string, SwipeDecision>) => {
    if (spec.cards.every((card) => next[card.id] !== undefined)) reply.send(swipeReply(spec, next))
  }

  const decide = (decision: SwipeDecision) => {
    const card = spec.cards.find((entry) => readDecisions()[entry.id] === undefined)
    if (card === undefined || busy.current) return
    busy.current = true
    setAnnounce(`${decision === 'keep' ? 'Gardée' : 'Écartée'} : ${card.title}`)
    const finish = () => {
      busy.current = false
      history.current.push(card.id)
      setLeaving(null)
      setDrag(0)
      sendIfComplete(updateDecisions((current) => ({ ...current, [card.id]: decision })))
    }
    if (reducedMotion()) {
      finish()
      return
    }
    setLeaving(decision)
    window.setTimeout(finish, SWIPE_LEAVE_MS)
  }

  const undo = () => {
    if (busy.current) return
    const current = readDecisions()
    const decided = spec.cards.filter((card) => current[card.id] !== undefined)
    const last = history.current.pop() ?? decided[decided.length - 1]?.id
    if (last === undefined) return
    updateDecisions((latest) => {
      const next = { ...latest }
      delete next[last]
      return next
    })
    setAnnounce('Dernier tri annulé')
  }

  const flip = (id: string) => {
    sendIfComplete(updateDecisions((current) => ({ ...current, [id]: current[id] === 'keep' ? 'drop' : 'keep' })))
  }

  const restart = () => {
    history.current = []
    updateDecisions(() => ({}))
    reply.send(null)
  }

  const threshold = () => Math.min(120, (cardRef.current?.clientWidth || 360) * 0.28)

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || busy.current) return
    if ((event.target as HTMLElement).closest('a, button')) return
    start.current = { x: event.clientX, y: event.clientY, id: event.pointerId }
    event.currentTarget.setPointerCapture?.(event.pointerId)
    setDragging(true)
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (start.current === null || start.current.id !== event.pointerId) return
    setDrag(event.clientX - start.current.x)
  }
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (start.current === null || start.current.id !== event.pointerId) return
    const distance = event.clientX - start.current.x
    start.current = null
    setDragging(false)
    if (Math.abs(distance) >= threshold()) decide(distance > 0 ? 'keep' : 'drop')
    else setDrag(0)
  }
  const onPointerCancel = () => {
    start.current = null
    setDragging(false)
    setDrag(0)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest('input, textarea, [contenteditable="true"]')) return
    if (event.key === 'ArrowRight') { event.preventDefault(); decide('keep') }
    else if (event.key === 'ArrowLeft') { event.preventDefault(); decide('drop') }
    else if (event.key === 'Backspace' || (event.key === 'z' && (event.ctrlKey || event.metaKey))) { event.preventDefault(); undo() }
  }

  const offset = leaving === 'keep' ? 1 : leaving === 'drop' ? -1 : 0
  const travel = offset === 0 ? drag : offset * ((cardRef.current?.clientWidth || 360) + 120)
  const strength = Math.min(1, Math.abs(travel) / threshold())
  const kept = spec.cards.filter((card) => decisions[card.id] === 'keep')
  const dropped = spec.cards.filter((card) => decisions[card.id] === 'drop')

  return (
    <section className="pui pui-swipe" aria-label={spec.title} tabIndex={0} onKeyDown={onKeyDown}>
      <header className="pui-head">
        <div>
          <h4 className="pui-title">{spec.title}</h4>
          {spec.detail ? <p className="pui-detail">{spec.detail}</p> : null}
        </div>
        <span className="pui-kicker pui-progress" aria-label={`${done} sur ${spec.cards.length} triées`}>
          {Math.min(done + 1, spec.cards.length)} / {spec.cards.length}
        </span>
      </header>
      <span className="pui-sr" aria-live="polite">{announce}</span>
      {complete ? (
        <div className="pui-swipe-summary">
          <SummaryColumn label="Gardées" tone="keep" cards={kept} onFlip={flip} />
          <SummaryColumn label="Écartées" tone="drop" cards={dropped} onFlip={flip} />
        </div>
      ) : (
        <>
          <div className="pui-deck">
            {remaining.slice(0, 3).reverse().map((card) => {
              const depth = remaining.indexOf(card)
              const isTop = depth === 0
              const style = isTop
                ? { transform: `translateX(${travel}px) rotate(${Math.max(-6, Math.min(6, travel / 40))}deg)` }
                : { transform: `translateY(${depth * 7}px) scale(${1 - depth * 0.035})` }
              return (
                <div
                  key={card.id}
                  ref={isTop ? cardRef : undefined}
                  className={`pui-card${isTop ? ' is-top' : ` is-behind is-depth-${depth}`}${isTop && dragging ? ' is-dragging' : ''}${isTop && leaving ? ' is-leaving' : ''}`}
                  style={style}
                  aria-hidden={!isTop}
                  onPointerDown={isTop ? onPointerDown : undefined}
                  onPointerMove={isTop ? onPointerMove : undefined}
                  onPointerUp={isTop ? onPointerUp : undefined}
                  onPointerCancel={isTop ? onPointerCancel : undefined}
                >
                  {isTop ? (
                    <>
                      <span className="pui-stamp is-keep" style={{ opacity: travel > 0 ? strength : 0 }}>Garder</span>
                      <span className="pui-stamp is-drop" style={{ opacity: travel < 0 ? strength : 0 }}>Écarter</span>
                    </>
                  ) : null}
                  {card.meta ? <span className="pui-kicker">{card.meta}</span> : null}
                  <strong className="pui-card-title">{card.title}</strong>
                  {card.body ? <p className="pui-card-body">{card.body}</p> : null}
                  {card.tags.length > 0 || card.score !== null ? (
                    <span className="pui-tags">
                      {card.tags.map((tag) => <span key={tag} className="pui-tag">{tag}</span>)}
                      {card.score !== null ? <span className="pui-score">{card.score}/10</span> : null}
                    </span>
                  ) : null}
                </div>
              )
            })}
          </div>
          <div className="pui-swipe-actions">
            <button type="button" className="pui-round is-drop" onClick={() => decide('drop')} aria-label={top ? `Écarter ${top.title}` : 'Écarter'}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
              <span>Écarter</span>
            </button>
            <button type="button" className="pui-round is-undo" onClick={undo} disabled={done === 0} aria-label="Annuler le dernier tri">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M5.5 3.5 2.5 6.5l3 3M3 6.5h6.5a4 4 0 0 1 0 8H7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
            <button type="button" className="pui-round is-keep" onClick={() => decide('keep')} aria-label={top ? `Garder ${top.title}` : 'Garder'}>
              <span>Garder</span>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
          </div>
        </>
      )}
      <footer className="pui-foot">
        <ReplyStatus
          pending={reply.pending}
          connected={reply.connected}
          idle={complete ? 'Tri terminé' : 'Glisse à droite pour garder, à gauche pour écarter · flèches du clavier'}
        />
        {done > 0 && !complete && reply.connected ? (
          <button type="button" className="pui-ghost" onClick={() => reply.send(swipeReply(spec, decisions))}>Envoyer le tri partiel</button>
        ) : null}
        {complete ? <button type="button" className="pui-ghost" onClick={restart}>Recommencer</button> : null}
      </footer>
    </section>
  )
}

function SummaryColumn({ label, tone, cards, onFlip }: {
  label: string
  tone: SwipeDecision
  cards: SwipeSpec['cards']
  onFlip: (id: string) => void
}) {
  return (
    <div className={`pui-summary-column is-${tone}`}>
      <span className="pui-summary-label">{label} <b>{cards.length}</b></span>
      {cards.length === 0 ? <span className="pui-summary-empty">Aucune</span> : (
        <ul>
          {cards.map((card) => (
            <li key={card.id}>
              <button
                type="button"
                title={tone === 'keep' ? 'Déplacer dans les écartées' : 'Déplacer dans les gardées'}
                onClick={() => onFlip(card.id)}
              >
                {card.title}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Stats({ spec }: { spec: StatsSpec }) {
  return (
    <section className="pui pui-stats" aria-label={spec.title ?? 'Chiffres clés'}>
      {spec.title ? <header className="pui-head"><h4 className="pui-title">{spec.title}</h4></header> : null}
      <div className="pui-stat-grid">
        {spec.items.map((item) => (
          <div key={item.label} className="pui-stat">
            <span className="pui-stat-label">{item.label}</span>
            <strong className="pui-stat-value">{item.value}</strong>
            {item.delta ? (
              <span className={`pui-delta is-${item.tone}`}>
                {item.trend === 'up' ? '↑' : item.trend === 'down' ? '↓' : item.trend === 'flat' ? '→' : null}
                {' '}{item.delta.replace(/^[↑↓]\s*/u, '')}
              </span>
            ) : null}
            {item.hint ? <span className="pui-stat-hint">{item.hint}</span> : null}
          </div>
        ))}
      </div>
    </section>
  )
}

function Cards({ spec }: { spec: CardsSpec }) {
  return (
    <section className="pui pui-cards" aria-label={spec.title ?? 'Cartes'}>
      {spec.title ? <header className="pui-head"><h4 className="pui-title">{spec.title}</h4></header> : null}
      <div className="pui-card-grid">
        {spec.items.map((item, index) => {
          const content = (
            <>
              {item.meta ? <span className="pui-kicker">{item.meta}</span> : null}
              <strong className="pui-card-title">{item.title}</strong>
              {item.body ? <p className="pui-card-body">{item.body}</p> : null}
              {item.tags.length > 0 ? (
                <span className="pui-tags">{item.tags.map((tag) => <span key={tag} className="pui-tag">{tag}</span>)}</span>
              ) : null}
            </>
          )
          return item.href
            ? <ExternalLink key={`${item.title}-${index}`} href={item.href} className="pui-info-card is-link">{content}</ExternalLink>
            : <div key={`${item.title}-${index}`} className="pui-info-card">{content}</div>
        })}
      </div>
    </section>
  )
}

function Component({ spec, scope, stateKey }: { spec: UiSpec; scope: string; stateKey: string }) {
  switch (spec.type) {
    case 'choice': return <Choice spec={spec} scope={scope} stateKey={stateKey} />
    case 'swipe': return <Swipe spec={spec} scope={scope} stateKey={stateKey} />
    case 'chart': return <UiChart spec={spec} />
    case 'stats': return <Stats spec={spec} />
    case 'cards': return <Cards spec={spec} />
  }
}

export default function PupitreUi({ source, scope, streaming = false }: {
  source: string
  scope: string
  streaming?: boolean
}) {
  const parsed = parseUi(source)
  if (!parsed.ok) {
    if (streaming) {
      return <div className="pui pui-pending" aria-busy="true"><span className="pui-pending-bar" />Composant en préparation…</div>
    }
    return (
      <div className="pui pui-error" role="note">
        <strong>Composant illisible</strong>
        <span>{parsed.error}</span>
        <details>
          <summary>Voir la source</summary>
          <pre>{source}</pre>
        </details>
      </div>
    )
  }
  const base = `${scope}:${numericKey(source).toString(36)}`
  return (
    <div className="pui-stack">
      {parsed.specs.map((spec, index) => (
        <Component key={`${spec.type}-${index}`} spec={spec} scope={scope} stateKey={`${base}:${index}`} />
      ))}
    </div>
  )
}
