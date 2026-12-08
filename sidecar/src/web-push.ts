import { type SettingsStore, WEB_PUSH_SUBSCRIPTIONS_KEY, WEB_PUSH_VAPID_KEY } from "./stores/settings";

const MAX_SUBSCRIPTIONS = 10;
const RECORD_SIZE = 4096;
const TTL_SECONDS = 24 * 60 * 60;
const JWT_LIFETIME_SECONDS = 12 * 60 * 60;
const VAPID_SUBJECT = "https://github.com/monkeycs60/pupitre";
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/u,
  /^updates\.push\.services\.mozilla\.com$/u,
  /^web\.push\.apple\.com$/u,
  /\.notify\.windows\.com$/u,
];

export interface PushSubscriptionRecord {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  created_at: string;
}

interface StoredVapid {
  publicKey: string;
  privateJwk: JsonWebKey;
}

export interface PushMessage {
  id: number;
  kind: string;
  title: string;
  body: string;
  conversation_id: string | null;
  project_id: string | null;
}

export class WebPushError extends Error {}

const encoder = new TextEncoder();

type Bytes = Uint8Array<ArrayBuffer>;

export function base64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

export function fromBase64Url(value: string): Bytes {
  return new Uint8Array(Buffer.from(value, "base64url"));
}

function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

async function hmac(key: Bytes, data: Bytes): Promise<Bytes> {
  const imported = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", imported, data));
}

export function parsePushSubscription(value: unknown): Omit<PushSubscriptionRecord, "created_at"> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new WebPushError("abonnement invalide : { endpoint, keys } attendu");
  }
  const { endpoint, keys } = value as Record<string, unknown>;
  if (typeof endpoint !== "string") throw new WebPushError("abonnement invalide : endpoint manquant");
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new WebPushError("abonnement invalide : endpoint illisible");
  }
  if (url.protocol !== "https:" || !PUSH_HOSTS.some((host) => host.test(url.hostname))) {
    throw new WebPushError("abonnement invalide : service de notification inconnu");
  }
  if (typeof keys !== "object" || keys === null) throw new WebPushError("abonnement invalide : clés manquantes");
  const { p256dh, auth } = keys as Record<string, unknown>;
  if (typeof p256dh !== "string" || typeof auth !== "string") {
    throw new WebPushError("abonnement invalide : clés p256dh et auth attendues");
  }
  if (fromBase64Url(p256dh).length !== 65 || fromBase64Url(auth).length !== 16) {
    throw new WebPushError("abonnement invalide : clés de taille inattendue");
  }
  return { endpoint: url.href, keys: { p256dh, auth } };
}

/** Chiffre un message pour un navigateur (RFC 8291, codage aes128gcm de la RFC 8188). */
export async function encryptPushPayload(
  payload: Bytes,
  subscriberPublicKey: Bytes,
  authSecret: Bytes,
  salt: Bytes = crypto.getRandomValues(new Uint8Array(16)),
): Promise<Bytes> {
  if (payload.length > RECORD_SIZE - 17 - 86) throw new WebPushError("message trop long pour une notification");
  const ephemeral = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const serverPublic = new Uint8Array(await crypto.subtle.exportKey("raw", ephemeral.publicKey));
  const subscriber = await crypto.subtle.importKey(
    "raw", subscriberPublicKey, { name: "ECDH", namedCurve: "P-256" }, false, [],
  );
  const shared = new Uint8Array(await crypto.subtle.deriveBits(
    { name: "ECDH", public: subscriber }, ephemeral.privateKey, 256,
  ));
  const prkKey = await hmac(authSecret, shared);
  const keyInfo = concat(encoder.encode("WebPush: info\0"), subscriberPublicKey, serverPublic, new Uint8Array([1]));
  const ikm = await hmac(prkKey, keyInfo);
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, encoder.encode("Content-Encoding: aes128gcm\0\x01"))).slice(0, 16);
  const nonce = (await hmac(prk, encoder.encode("Content-Encoding: nonce\0\x01"))).slice(0, 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const record = concat(payload, new Uint8Array([2]));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, record));
  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = serverPublic.length;
  return concat(header, serverPublic, ciphertext);
}

async function vapidJwt(privateJwk: JsonWebKey, endpoint: string, now: number): Promise<string> {
  const key = await crypto.subtle.importKey("jwk", privateJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const header = base64Url(encoder.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = base64Url(encoder.encode(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: Math.floor(now / 1000) + JWT_LIFETIME_SECONDS,
    sub: VAPID_SUBJECT,
  })));
  const signature = new Uint8Array(await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" }, key, encoder.encode(`${header}.${claims}`),
  ));
  return `${header}.${claims}.${base64Url(signature)}`;
}

export interface WebPushOptions {
  fetcher?: typeof fetch;
  now?: () => number;
  log?: (message: string) => void;
}

/** Abonnements des appareils et envoi des notifications Pupitre par Web Push. */
export class WebPushService {
  private readonly fetcher: typeof fetch;
  private readonly now: () => number;
  private readonly log: (message: string) => void;

  constructor(private readonly settings: SettingsStore, options: WebPushOptions = {}) {
    this.fetcher = options.fetcher ?? fetch;
    this.now = options.now ?? Date.now;
    this.log = options.log ?? ((message) => console.warn(message));
  }

  async publicKey(): Promise<string> {
    return (await this.vapid()).publicKey;
  }

  subscriptions(): PushSubscriptionRecord[] {
    const stored = this.settings.get<PushSubscriptionRecord[]>(WEB_PUSH_SUBSCRIPTIONS_KEY);
    return Array.isArray(stored) ? stored : [];
  }

  subscribe(value: unknown): PushSubscriptionRecord {
    const parsed = parsePushSubscription(value);
    const record = { ...parsed, created_at: new Date(this.now()).toISOString() };
    const others = this.subscriptions().filter((item) => item.endpoint !== parsed.endpoint);
    this.settings.set(WEB_PUSH_SUBSCRIPTIONS_KEY, [...others, record].slice(-MAX_SUBSCRIPTIONS));
    return record;
  }

  unsubscribe(endpoint: string): boolean {
    const current = this.subscriptions();
    const kept = current.filter((item) => item.endpoint !== endpoint);
    if (kept.length === current.length) return false;
    this.settings.set(WEB_PUSH_SUBSCRIPTIONS_KEY, kept);
    return true;
  }

  async send(message: PushMessage): Promise<void> {
    const subscriptions = this.subscriptions();
    if (subscriptions.length === 0) return;
    const vapid = await this.vapid();
    const payload = encoder.encode(JSON.stringify(message));
    await Promise.all(subscriptions.map(async (subscription) => {
      try {
        const body = await encryptPushPayload(
          payload, fromBase64Url(subscription.keys.p256dh), fromBase64Url(subscription.keys.auth),
        );
        const jwt = await vapidJwt(vapid.privateJwk, subscription.endpoint, this.now());
        const response = await this.fetcher(subscription.endpoint, {
          method: "POST",
          headers: {
            authorization: `vapid t=${jwt}, k=${vapid.publicKey}`,
            "content-encoding": "aes128gcm",
            "content-type": "application/octet-stream",
            ttl: String(TTL_SECONDS),
            urgency: "high",
          },
          body,
        });
        if (response.status === 404 || response.status === 410) {
          this.unsubscribe(subscription.endpoint);
          return;
        }
        if (!response.ok) {
          this.log(`notification push refusée (${response.status}) : ${(await response.text()).slice(0, 200)}`);
        }
      } catch (error) {
        this.log(`notification push impossible : ${error instanceof Error ? error.message : String(error)}`);
      }
    }));
  }

  private async vapid(): Promise<StoredVapid> {
    const stored = this.settings.get<StoredVapid>(WEB_PUSH_VAPID_KEY);
    if (stored?.publicKey && stored.privateJwk) return stored;
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const created: StoredVapid = {
      publicKey: base64Url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))),
      privateJwk: await crypto.subtle.exportKey("jwk", pair.privateKey),
    };
    this.settings.set(WEB_PUSH_VAPID_KEY, created);
    return created;
  }
}
