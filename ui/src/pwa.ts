import { deletePushSubscription, getPushPublicKey, savePushSubscription } from './api'
import { hasTauriRuntime } from './transport'

export type PushState = 'unsupported' | 'denied' | 'off' | 'on'

interface WorkerMessage {
  type?: string
  conversationId?: string
}

export function serviceWorkerSupported(): boolean {
  return typeof window !== 'undefined'
    && window.location.protocol === 'https:'
    && 'serviceWorker' in navigator
    && !hasTauriRuntime()
}

export function pushSupported(): boolean {
  return serviceWorkerSupported() && 'PushManager' in window && typeof Notification !== 'undefined'
}

export function handleWorkerMessage(data: WorkerMessage | null | undefined, target: EventTarget = window): void {
  if (data?.type === 'pupitre:open-activity-report') {
    target.dispatchEvent(new CustomEvent('pupitre:open-activity-report', { detail: { tab: 'recul' } }))
  } else if (data?.type === 'pupitre:open-conversation' && data.conversationId) {
    target.dispatchEvent(new CustomEvent('pupitre:open-conversation', { detail: { conversationId: data.conversationId } }))
  }
}

export function registerServiceWorker(): void {
  if (!serviceWorkerSupported()) return
  navigator.serviceWorker.addEventListener('message', (event) => handleWorkerMessage(event.data as WorkerMessage))
  navigator.serviceWorker.register('/sw.js', { scope: '/' })
    .then(() => syncPushSubscription())
    .catch((error) => console.warn('Service worker Pupitre indisponible', error))
}

export function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=')
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
}

function sameServerKey(subscription: PushSubscription, publicKey: string): boolean {
  const current = subscription.options.applicationServerKey
  if (!current) return false
  const expected = base64UrlToBytes(publicKey)
  const actual = new Uint8Array(current)
  return actual.length === expected.length && actual.every((byte, index) => byte === expected[index])
}

export async function pushState(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported'
  if (Notification.permission === 'denied') return 'denied'
  const registration = await navigator.serviceWorker.getRegistration()
  const subscription = await registration?.pushManager.getSubscription()
  return subscription && Notification.permission === 'granted' ? 'on' : 'off'
}

export async function enablePush(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported'
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off'
  const registration = await navigator.serviceWorker.ready
  const { publicKey } = await getPushPublicKey()
  let subscription = await registration.pushManager.getSubscription()
  if (subscription && !sameServerKey(subscription, publicKey)) {
    await subscription.unsubscribe()
    subscription = null
  }
  subscription ??= await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: base64UrlToBytes(publicKey),
  })
  await savePushSubscription(subscription.toJSON())
  return 'on'
}

export async function disablePush(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported'
  const registration = await navigator.serviceWorker.ready
  const subscription = await registration.pushManager.getSubscription()
  if (subscription) {
    await deletePushSubscription(subscription.endpoint).catch(() => undefined)
    await subscription.unsubscribe()
  }
  return 'off'
}

async function syncPushSubscription(): Promise<void> {
  if (!pushSupported() || Notification.permission !== 'granted') return
  const registration = await navigator.serviceWorker.ready
  const subscription = await registration.pushManager.getSubscription()
  if (subscription) await savePushSubscription(subscription.toJSON()).catch(() => undefined)
}

/** Android refuse `new Notification()` : seule la registration du service worker affiche. */
export async function showWorkerNotification(title: string, options: NotificationOptions): Promise<boolean> {
  if (!serviceWorkerSupported()) return false
  const registration = await navigator.serviceWorker.getRegistration()
  if (!registration) return false
  await registration.showNotification(title, options)
  return true
}
