import { describe, expect, test } from 'bun:test'
import { base64UrlToBytes, handleWorkerMessage } from './pwa'

describe('messages du service worker', () => {
  test('ouvre la conversation de la notification touchée', () => {
    const target = new EventTarget()
    const opened: unknown[] = []
    target.addEventListener('pupitre:open-conversation', (event) => opened.push((event as CustomEvent).detail))
    handleWorkerMessage({ type: 'pupitre:open-conversation', conversationId: 'c1' }, target)
    handleWorkerMessage({ type: 'pupitre:open-conversation' }, target)
    handleWorkerMessage({ type: 'autre', conversationId: 'c2' }, target)
    expect(opened).toEqual([{ conversationId: 'c1' }])
  })

  test('ouvre le rapport d’activité', () => {
    const target = new EventTarget()
    const tabs: unknown[] = []
    target.addEventListener('pupitre:open-activity-report', (event) => tabs.push((event as CustomEvent).detail))
    handleWorkerMessage({ type: 'pupitre:open-activity-report' }, target)
    expect(tabs).toEqual([{ tab: 'recul' }])
  })
})

describe('clé du serveur', () => {
  test('décode le base64url sans remplissage', () => {
    expect([...base64UrlToBytes('AQID_-8')]).toEqual([1, 2, 3, 255, 239])
  })
})
