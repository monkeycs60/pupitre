import { useContext, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { TaskSelectionContext, TaskToggleContext } from './taskToggle'
import type { TaskAction } from './taskToggle'
import { ExternalLink } from './externalLink'
import { ScoreGauge, UiImage } from './ScoreGauge'
import { UiChart } from './PupitreUiChart'
import { DESIRE_STEPS, SHOPS, choiceReply, parseUi } from './pupitreUiSpec'
import type { Badge, CardsSpec, ChoiceSpec, CompareSpec, GallerySpec, ListItem, ListSpec, Rating, StatsSpec, UiSpec } from './pupitreUiSpec'

const STATE_KEY = 'pupitre.ui-state'
const STATE_LIMIT = 300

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

type OpenImage = (src: string, alt: string) => void

function Title({ title, detail, aside }: { title: string | null; detail?: string | null; aside?: ReactNode }) {
  if (!title && !detail && !aside) return null
  return (
    <header className="pui-head">
      <div>
        {title ? <h4 className="pui-title">{title}</h4> : null}
        {detail ? <p className="pui-detail">{detail}</p> : null}
      </div>
      {aside}
    </header>
  )
}

function BadgeChip({ badge }: { badge: Badge }) {
  return <span className={`pui-chip is-${badge.tone}`}>{badge.label}</span>
}

function MaybeLink({ href, className, children }: { href: string | null; className?: string; children: ReactNode }) {
  return href ? <ExternalLink href={href} className={className}>{children}</ExternalLink> : <span className={className}>{children}</span>
}

const isDesire = (value: unknown): value is Record<string, number> => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
  && Object.values(value).every((item) => Number.isInteger(item) && (item as number) >= 1 && (item as number) <= DESIRE_STEPS)
)

/** La jauge que l'utilisateur remplit lui-même : son envie pour une option retenue. */
function DesireControl({ label, value, onChange }: { label: string; value: number; onChange: (next: number) => void }) {
  return (
    <span className="pui-desire" role="group" aria-label={`Ton envie pour ${label}`}>
      <span className="pui-desire-label">Ton envie</span>
      {Array.from({ length: DESIRE_STEPS }, (_, index) => {
        const step = index + 1
        return (
          <button
            key={step}
            type="button"
            className={step <= value ? 'is-on' : undefined}
            aria-label={`Envie ${step} sur ${DESIRE_STEPS}`}
            aria-pressed={step === value}
            onClick={() => onChange(step === value ? 0 : step)}
          />
        )
      })}
      <span className="pui-desire-value">{value > 0 ? `${value}/${DESIRE_STEPS}` : 'facultatif'}</span>
    </span>
  )
}

function Choice({ spec, scope, stateKey }: { spec: ChoiceSpec; scope: string; stateKey: string }) {
  const [selected, updateSelected, readSelected] = useStoredState<string[]>(stateKey, [], isStringArray)
  const [desire, updateDesire, readDesire] = useStoredState<Record<string, number>>(`${stateKey}:envie`, {}, isDesire)
  const reply = useReply(scope, stateKey)
  const toggle = (id: string) => {
    const next = updateSelected((current) => (spec.multiple
      ? (current.includes(id) ? current.filter((item) => item !== id) : [...current, id])
      : (current.includes(id) ? [] : [id])))
    reply.send(choiceReply(spec, next, readDesire()))
  }
  const rate = (id: string, value: number) => {
    const next = updateDesire((current) => {
      const copy = { ...current }
      if (value === 0) delete copy[id]
      else copy[id] = value
      return copy
    })
    reply.send(choiceReply(spec, readSelected(), next))
  }
  const count = selected.filter((id) => spec.options.some((option) => option.id === id)).length
  const withImages = spec.options.some((option) => option.image !== null || option.imageQuery !== null)
  return (
    <section className={`pui pui-choice${spec.multiple ? ' is-multiple' : ''}`} aria-label={spec.question}>
      <Title title={spec.question} detail={spec.detail} aside={<span className="pui-kicker">{spec.multiple ? 'Plusieurs réponses' : 'Une réponse'}</span>} />
      <div className="pui-options" role="group" aria-label={spec.question}>
        {spec.options.map((option) => {
          const isSelected = selected.includes(option.id)
          return (
            <div
              key={option.id}
              className={`pui-option${isSelected ? ' is-selected' : ''}${option.recommended ? ' is-recommended' : ''}${withImages ? ' has-image' : ''}`}
            >
              <button type="button" className="pui-option-main" aria-pressed={isSelected} onClick={() => toggle(option.id)}>
                <span className="pui-option-mark" aria-hidden="true">
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="none"><path d="m3.5 8.5 3 3 6-7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </span>
                {withImages ? <UiImage src={option.image} alt={option.label} className="pui-option-image" lookup={option.imageQuery} /> : null}
                <span className="pui-option-body">
                  <span className="pui-option-label">
                    {option.label}
                    {option.recommended ? <span className="pui-chip is-accent">Recommandé</span> : null}
                  </span>
                  {option.detail ? <span className="pui-option-detail">{option.detail}</span> : null}
                  {option.tags.length > 0 ? (
                    <span className="pui-tags">{option.tags.map((tag) => <span key={tag} className="pui-tag">{tag}</span>)}</span>
                  ) : null}
                </span>
                {option.score ? (
                  <span className="pui-option-side">
                    <ScoreGauge value={option.score.value} max={option.score.max} emphasis={option.recommended} />
                  </span>
                ) : null}
              </button>
              {isSelected ? (
                <DesireControl label={option.label} value={desire[option.id] ?? 0} onChange={(value) => rate(option.id, value)} />
              ) : null}
            </div>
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

const DECIMAL = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 })

function Stars({ outOfFive }: { outOfFive: number }) {
  return (
    <span className="pui-stars" aria-hidden="true">
      <i style={{ width: `${Math.round(Math.max(0, Math.min(5, outOfFive)) * 200) / 10}%` }} />
    </span>
  )
}

/** Notes du public : la moyenne ramenée sur 5 quand plusieurs sites sont cités, puis chaque site. */
function Ratings({ ratings }: { ratings: Rating[] }) {
  if (ratings.length === 0) return null
  const onFive = ratings.map((rating) => (rating.score.value / rating.score.max) * 5)
  const average = onFive.reduce((sum, value) => sum + value, 0) / onFive.length
  return (
    <span className="pui-ratings">
      {ratings.length > 1 ? (
        <span className="pui-rating is-average" title={`Moyenne de ${ratings.length} notes du public, ramenées sur 5`}>
          <Stars outOfFive={average} />
          <b>{DECIMAL.format(average)}</b>
          <span className="pui-rating-source">moyenne</span>
        </span>
      ) : null}
      {ratings.map((rating, index) => {
        const label = rating.score.max === 100 ? `${DECIMAL.format(rating.score.value)} %` : `${DECIMAL.format(rating.score.value)}/${rating.score.max}`
        return (
          <MaybeLink key={`${rating.source}-${index}`} href={rating.href} className="pui-rating">
            {ratings.length === 1 ? <Stars outOfFive={onFive[index]!} /> : null}
            <span className="pui-rating-source">{rating.source}</span>
            <b>{label}</b>
            {rating.count ? <span className="pui-rating-count">{rating.count}</span> : null}
          </MaybeLink>
        )
      })}
    </span>
  )
}

function ShopLinks({ query }: { query: string }) {
  return (
    <span className="pui-shop">
      {SHOPS.map((store) => (
        <ExternalLink key={store.name} href={store.url(query)} className={`pui-shop-link is-${store.name.toLowerCase()}`}>
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2 2.5h1.6l1.6 8h7.3l1.5-5.5H4.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /><circle cx="6.2" cy="13.2" r="1" fill="currentColor" /><circle cx="11.6" cy="13.2" r="1" fill="currentColor" /></svg>
          {store.name}
        </ExternalLink>
      ))}
    </span>
  )
}

function ProsCons({ pros, cons }: { pros: string[]; cons: string[] }) {
  if (pros.length === 0 && cons.length === 0) return null
  return (
    <span className="pui-proscons">
      {pros.length > 0 ? (
        <ul className="pui-pros" aria-label="Points forts">
          {pros.map((point) => <li key={point}>{point}</li>)}
        </ul>
      ) : null}
      {cons.length > 0 ? (
        <ul className="pui-cons" aria-label="Points faibles">
          {cons.map((point) => <li key={point}>{point}</li>)}
        </ul>
      ) : null}
    </span>
  )
}

const MEDALS = ['gold', 'silver', 'bronze']

function Rank({ index, ranked }: { index: number; ranked: boolean }) {
  if (!ranked) return null
  const medal = MEDALS[index]
  return <span className={`pui-rank${medal ? ` is-${medal}` : ''}`} aria-label={`Rang ${index + 1}`}>{index + 1}</span>
}

function ItemHeader({ item, index, ranked }: { item: ListItem; index: number; ranked: boolean }) {
  return (
    <span className="pui-item-head">
      <Rank index={index} ranked={ranked} />
      <MaybeLink href={item.href} className="pui-item-title">{item.title}</MaybeLink>
      {item.subtitle ? <span className="pui-item-subtitle">{item.subtitle}</span> : null}
      {item.badge ? <BadgeChip badge={item.badge} /> : null}
    </span>
  )
}

function ItemAside({ item }: { item: ListItem }) {
  if (!item.score && !item.value) return null
  return (
    <span className="pui-item-aside">
      {item.value ? <span className="pui-item-value">{item.value}</span> : null}
      {item.score ? <ScoreGauge value={item.score.value} max={item.score.max} /> : null}
    </span>
  )
}

function List({ spec, onImageOpen }: { spec: ListSpec; onImageOpen?: OpenImage }) {
  const rich = spec.items.some((item) => item.image || (item.imageQuery && item.imageQuery.kind !== 'page') || item.description || item.bullets.length > 0 || item.pros.length > 0 || item.cons.length > 0)
  const withImages = spec.items.some((item) => item.image || item.imageQuery)
  return (
    <section className={`pui pui-list${rich ? ' is-rich' : ' is-compact'}`} aria-label={spec.title ?? 'Liste'}>
      <Title title={spec.title} detail={spec.detail} />
      <ol className="pui-items">
        {spec.items.map((item, index) => (
          <li key={`${item.title}-${index}`} className="pui-item">
            {rich && withImages ? <UiImage src={item.image} alt={item.title} className="pui-item-image" lookup={item.imageQuery} onOpen={onImageOpen} /> : null}
            <span className="pui-item-main">
              <ItemHeader item={item} index={index} ranked={spec.ranked} />
              <Ratings ratings={item.ratings} />
              {item.description ? <span className="pui-item-description">{item.description}</span> : null}
              {item.bullets.length > 0 ? <ul className="pui-item-bullets">{item.bullets.map((bullet) => <li key={bullet}>{bullet}</li>)}</ul> : null}
              <ProsCons pros={item.pros} cons={item.cons} />
              {item.meta.length > 0 ? <span className="pui-item-meta">{item.meta.join(' · ')}</span> : null}
              {item.links.length > 0 || item.shop ? (
                <span className="pui-item-links">
                  {item.links.map((link) => <ExternalLink key={link.href} href={link.href} className="pui-item-link">{link.label} ↗</ExternalLink>)}
                  {item.shop ? <ShopLinks query={item.shop} /> : null}
                </span>
              ) : null}
            </span>
            <ItemAside item={item} />
          </li>
        ))}
      </ol>
    </section>
  )
}

function Cards({ spec }: { spec: CardsSpec }) {
  const withImages = spec.items.some((item) => item.image || item.imageQuery)
  return (
    <section className="pui pui-cards" aria-label={spec.title ?? 'Cartes'}>
      <Title title={spec.title} />
      <div className={`pui-card-grid${withImages ? ' has-images' : ''}`}>
        {spec.items.map((item, index) => {
          const content = (
            <>
              {withImages ? (
                <span className="pui-info-cover">
                  <UiImage src={item.image} alt={item.title} className="pui-info-image" lookup={item.imageQuery} />
                  {item.badge ? <BadgeChip badge={item.badge} /> : null}
                </span>
              ) : null}
              <span className="pui-info-text">
                {item.meta ? <span className="pui-kicker">{item.meta}</span> : null}
                <strong className="pui-card-title">
                  {item.shop && item.href ? <ExternalLink href={item.href}>{item.title}</ExternalLink> : item.title}
                  {item.href ? <span className="pui-card-arrow" aria-hidden="true"> ↗</span> : null}
                </strong>
                {!withImages && item.badge ? <BadgeChip badge={item.badge} /> : null}
                <Ratings ratings={item.ratings} />
                {item.body ? <span className="pui-card-body">{item.body}</span> : null}
                {item.tags.length > 0 ? (
                  <span className="pui-tags">{item.tags.map((tag) => <span key={tag} className="pui-tag">{tag}</span>)}</span>
                ) : null}
                {item.shop ? <ShopLinks query={item.shop} /> : null}
              </span>
            </>
          )
          return item.href && !item.shop
            ? <ExternalLink key={`${item.title}-${index}`} href={item.href} className="pui-info-card is-link">{content}</ExternalLink>
            : <div key={`${item.title}-${index}`} className="pui-info-card">{content}</div>
        })}
      </div>
    </section>
  )
}

const GALLERY_TILES = 3

function Gallery({ spec, onImageOpen }: { spec: GallerySpec; onImageOpen?: OpenImage }) {
  const shown = spec.images.slice(0, GALLERY_TILES)
  const hidden = spec.images.length - shown.length
  return (
    <section className="pui pui-gallery" aria-label={spec.title ?? 'Images'}>
      <Title title={spec.title} />
      <div className={`pui-mosaic is-${shown.length}`}>
        {shown.map((image, index) => (
          <figure key={`${image.src}-${index}`} className="pui-tile">
            <UiImage src={image.src} alt={image.alt} className="pui-tile-image" onOpen={onImageOpen} />
            {image.caption ? <figcaption>{image.caption}</figcaption> : null}
            {index === shown.length - 1 && hidden > 0 ? <span className="pui-more" aria-label={`${hidden} images de plus`}>+{hidden}</span> : null}
          </figure>
        ))}
      </div>
    </section>
  )
}

function Compare({ spec }: { spec: CompareSpec }) {
  const best = spec.criteria.map((_, index) => Math.max(...spec.rows.map((row) => row.scores[index] ?? Number.NEGATIVE_INFINITY)))
  return (
    <section className="pui pui-compare" aria-label={spec.title ?? 'Comparatif'}>
      <Title title={spec.title} detail={spec.detail ?? `Notes sur ${spec.max}`} />
      <div className="pui-compare-scroll">
        <table className="pui-compare-table">
          <thead>
            <tr>
              <th scope="col"><span className="pui-sr">Élément</span></th>
              {spec.criteria.map((criterion) => <th key={criterion} scope="col">{criterion}</th>)}
            </tr>
          </thead>
          <tbody>
            {spec.rows.map((row) => (
              <tr key={row.label}>
                <th scope="row"><MaybeLink href={row.href} className="pui-compare-label">{row.label}</MaybeLink></th>
                {row.scores.map((value, index) => (
                  <td key={spec.criteria[index]} className={value !== null && value === best[index] ? 'is-best' : undefined}>
                    {value === null
                      ? <span className="pui-compare-empty" title="Non noté">—</span>
                      : <ScoreGauge value={value} max={spec.max} emphasis={value === best[index]} />}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function Stats({ spec }: { spec: StatsSpec }) {
  return (
    <section className="pui pui-stats" aria-label={spec.title ?? 'Chiffres clés'}>
      <Title title={spec.title} />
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

function Component({ spec, scope, stateKey, onImageOpen }: { spec: UiSpec; scope: string; stateKey: string; onImageOpen?: OpenImage }) {
  switch (spec.type) {
    case 'choice': return <Choice spec={spec} scope={scope} stateKey={stateKey} />
    case 'list': return <List spec={spec} onImageOpen={onImageOpen} />
    case 'cards': return <Cards spec={spec} />
    case 'gallery': return <Gallery spec={spec} onImageOpen={onImageOpen} />
    case 'compare': return <Compare spec={spec} />
    case 'chart': return <UiChart spec={spec} />
    case 'stats': return <Stats spec={spec} />
  }
}

export default function PupitreUi({ source, scope, streaming = false, onImageOpen }: {
  source: string
  scope: string
  streaming?: boolean
  onImageOpen?: OpenImage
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
        <Component key={`${spec.type}-${index}`} spec={spec} scope={scope} stateKey={`${base}:${index}`} onImageOpen={onImageOpen} />
      ))}
    </div>
  )
}
