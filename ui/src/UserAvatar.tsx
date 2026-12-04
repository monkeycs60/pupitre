import { createContext, useContext, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { getSettings, updateSettings, uploadMedia } from './api'
import { retryUntilAvailable } from './startupRetry'
import { mediaUrl } from './transport'

interface UserAvatarState {
  avatar: string | null
  setAvatar: (name: string | null) => void
}

export const UserAvatarContext = createContext<UserAvatarState>({ avatar: null, setAvatar: () => {} })

export function useUserAvatarSetting(): UserAvatarState {
  const [avatar, setAvatar] = useState<string | null>(null)

  useEffect(() => {
    let ignore = false
    void retryUntilAvailable(() => getSettings(), { cancelled: () => ignore })
      .then((settings) => {
        if (!ignore && settings?.userAvatar) setAvatar(settings.userAvatar)
      })
    return () => {
      ignore = true
    }
  }, [])

  return useMemo(() => ({ avatar, setAvatar }), [avatar])
}

export function UserAvatar({ size = 28 }: { size?: number }) {
  const { avatar } = useContext(UserAvatarContext)
  return (
    <span className="user-avatar" style={{ width: size, height: size }} aria-hidden="true">
      <svg viewBox="0 0 24 24" className="user-avatar-default">
        <circle cx="12" cy="9.2" r="4.2" />
        <path d="M4.2 21.5c.9-4.3 4-6.6 7.8-6.6s6.9 2.3 7.8 6.6z" />
      </svg>
      {avatar ? <img key={avatar} src={mediaUrl(avatar)} alt="" onError={(event) => { event.currentTarget.hidden = true }} /> : null}
    </span>
  )
}

export function PupitreAvatar({ size = 20, fresh = false }: { size?: number; fresh?: boolean }) {
  return (
    <span className={`pupitre-avatar${fresh ? ' is-fresh' : ''}`} style={{ width: size, height: size }} aria-hidden="true">
      <i />
    </span>
  )
}

export function AvatarSettings() {
  const { avatar, setAvatar } = useContext(UserAvatarContext)
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save(next: () => Promise<string | null>) {
    setBusy(true)
    setError(null)
    try {
      const settings = await updateSettings({ userAvatar: await next() })
      setAvatar(settings.userAvatar ?? null)
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'Photo refusée')
    } finally {
      setBusy(false)
    }
  }

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file) void save(async () => (await uploadMedia(file, file.name)).name)
  }

  return (
    <div className="reading-settings-row avatar-settings">
      <div>
        <strong>Photo de profil</strong>
        <span>{error ?? 'Affichée à côté de tes messages dans le fil'}</span>
      </div>
      <div className="avatar-settings-actions">
        <UserAvatar size={36} />
        <button type="button" className="secondary-button" disabled={busy} onClick={() => input.current?.click()}>
          {avatar ? 'Changer' : 'Choisir une photo'}
        </button>
        {avatar ? (
          <button type="button" className="secondary-button" disabled={busy} onClick={() => void save(async () => null)}>Retirer</button>
        ) : null}
        <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif" hidden onChange={choose} />
      </div>
    </div>
  )
}

const DAY_TIME = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
})
const DAY_TIME_YEAR = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit',
})

export function messageDayTime(iso: string, now = new Date()): string | null {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  return (date.getFullYear() === now.getFullYear() ? DAY_TIME : DAY_TIME_YEAR).format(date)
}
