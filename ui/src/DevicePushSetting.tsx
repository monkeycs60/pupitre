import { useEffect, useState } from 'react'
import { disablePush, enablePush, pushState, type PushState } from './pwa'

const STATUS: Record<Exclude<PushState, 'unsupported'>, string> = {
  on: 'Activées sur cet appareil, même application fermée.',
  off: 'Désactivées sur cet appareil.',
  denied: 'Bloquées par le navigateur : autorise les notifications de ce site dans ses réglages.',
}

export function DevicePushSetting() {
  const [state, setState] = useState<PushState>('unsupported')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let ignore = false
    void pushState().then((current) => { if (!ignore) setState(current) })
    return () => { ignore = true }
  }, [])

  if (state === 'unsupported') return null

  async function toggle() {
    setBusy(true)
    setError(null)
    try {
      setState(state === 'on' ? await disablePush() : await enablePush())
    } catch (toggleError: unknown) {
      setError(toggleError instanceof Error ? toggleError.message : String(toggleError))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="settings-device-push">
      <p>
        <strong>Notifications push</strong> : {STATUS[state]}
      </p>
      {state === 'denied' ? null : (
        <button type="button" className="secondary-button" disabled={busy} onClick={() => void toggle()}>
          {state === 'on' ? 'Couper sur cet appareil' : 'Activer sur cet appareil'}
        </button>
      )}
      {error ? <p className="modal-error" role="alert">{error}</p> : null}
    </div>
  )
}
