import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { SettingsStore, WEB_PUSH_SUBSCRIPTIONS_KEY, WEB_PUSH_VAPID_KEY } from "../src/stores/settings";
import { base64Url, encryptPushPayload, fromBase64Url, parsePushSubscription, WebPushService } from "../src/web-push";

const encoder = new TextEncoder();

function settingsStore(): SettingsStore {
  const db = new Database(":memory:");
  db.run("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  return new SettingsStore(db);
}

async function hmac(key: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const imported = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", imported, data));
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Côté navigateur : déchiffrement aes128gcm indépendant de l'implémentation testée. */
async function browserDecrypt(
  body: Uint8Array,
  subscriber: CryptoKeyPair,
  subscriberPublic: Uint8Array<ArrayBuffer>,
  auth: Uint8Array<ArrayBuffer>,
): Promise<string> {
  const salt = body.slice(0, 16);
  const recordSize = new DataView(body.buffer, body.byteOffset).getUint32(16);
  expect(recordSize).toBe(4096);
  const idLength = body[20]!;
  const serverPublic = body.slice(21, 21 + idLength);
  const ciphertext = body.slice(21 + idLength);
  const server = await crypto.subtle.importKey("raw", serverPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: server }, subscriber.privateKey, 256));
  const prkKey = await hmac(auth, shared);
  const ikm = await hmac(prkKey, concat(encoder.encode("WebPush: info\0"), subscriberPublic, serverPublic, new Uint8Array([1])));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, encoder.encode("Content-Encoding: aes128gcm\0\x01"))).slice(0, 16);
  const nonce = (await hmac(prk, encoder.encode("Content-Encoding: nonce\0\x01"))).slice(0, 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, key, ciphertext));
  expect(plain.at(-1)).toBe(2);
  return new TextDecoder().decode(plain.slice(0, -1));
}

async function browserSubscription(endpoint = "https://fcm.googleapis.com/fcm/send/abc") {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const publicKey = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return {
    pair,
    publicKey,
    auth,
    json: { endpoint, keys: { p256dh: base64Url(publicKey), auth: base64Url(auth) } },
  };
}

describe("chiffrement Web Push", () => {
  test("le navigateur abonné retrouve le message", async () => {
    const browser = await browserSubscription();
    const body = await encryptPushPayload(encoder.encode('{"title":"Fini"}'), browser.publicKey, browser.auth);
    expect(await browserDecrypt(body, browser.pair, browser.publicKey, browser.auth)).toBe('{"title":"Fini"}');
  });

  test("un autre navigateur ne peut pas le lire", async () => {
    const browser = await browserSubscription();
    const other = await browserSubscription();
    const body = await encryptPushPayload(encoder.encode("secret"), browser.publicKey, browser.auth);
    await expect(browserDecrypt(body, other.pair, other.publicKey, other.auth)).rejects.toThrow();
  });
});

describe("abonnements", () => {
  test("refuse un endpoint hors des services de notification connus", async () => {
    const browser = await browserSubscription("https://exemple.test/push");
    expect(() => parsePushSubscription(browser.json)).toThrow("service de notification inconnu");
    expect(() => parsePushSubscription({ ...browser.json, endpoint: "http://fcm.googleapis.com/x" })).toThrow();
  });

  test("refuse des clés de mauvaise taille", async () => {
    const browser = await browserSubscription();
    expect(() => parsePushSubscription({ ...browser.json, keys: { p256dh: base64Url(new Uint8Array(10)), auth: browser.json.keys.auth } }))
      .toThrow("taille inattendue");
  });

  test("un réabonnement remplace l'ancien et la clé privée reste hors de /api/settings", async () => {
    const settings = settingsStore();
    const push = new WebPushService(settings);
    const browser = await browserSubscription();
    push.subscribe(browser.json);
    push.subscribe(browser.json);
    expect(push.subscriptions()).toHaveLength(1);
    expect(fromBase64Url(await push.publicKey())).toHaveLength(65);
    expect(settings.get(WEB_PUSH_VAPID_KEY)).not.toBeNull();
    expect(Object.keys(settings.all())).not.toContain(WEB_PUSH_VAPID_KEY);
    expect(Object.keys(settings.all())).not.toContain(WEB_PUSH_SUBSCRIPTIONS_KEY);
  });
});

describe("envoi", () => {
  const message = { id: 7, kind: "long-task", title: "Tâche terminée", body: "Maison", conversation_id: "c1", project_id: "p1" };

  test("poste un message chiffré signé VAPID que le navigateur déchiffre", async () => {
    const settings = settingsStore();
    const requests: Request[] = [];
    const push = new WebPushService(settings, {
      fetcher: (async (input: RequestInfo | URL, init?: RequestInit) => {
        requests.push(new Request(input, init));
        return new Response(null, { status: 201 });
      }) as typeof fetch,
    });
    const browser = await browserSubscription();
    push.subscribe(browser.json);
    await push.send(message);
    expect(requests).toHaveLength(1);
    const request = requests[0]!;
    expect(request.headers.get("content-encoding")).toBe("aes128gcm");
    const authorization = request.headers.get("authorization")!;
    const [, jwt, publicKey] = authorization.match(/^vapid t=([^,]+), k=(.+)$/u)!;
    expect(publicKey).toBe(await push.publicKey());
    const [header, claims, signature] = jwt!.split(".");
    expect(JSON.parse(Buffer.from(claims!, "base64url").toString()).aud).toBe("https://fcm.googleapis.com");
    const verifier = await crypto.subtle.importKey(
      "raw", fromBase64Url(publicKey!), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"],
    );
    expect(await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" }, verifier, fromBase64Url(signature!), encoder.encode(`${header}.${claims}`),
    )).toBe(true);
    const body = new Uint8Array(await request.arrayBuffer());
    expect(JSON.parse(await browserDecrypt(body, browser.pair, browser.publicKey, browser.auth))).toEqual(message);
  });

  test("oublie un abonnement que le service déclare expiré", async () => {
    const settings = settingsStore();
    const push = new WebPushService(settings, {
      fetcher: (async () => new Response(null, { status: 410 })) as unknown as typeof fetch,
    });
    push.subscribe((await browserSubscription()).json);
    await push.send(message);
    expect(push.subscriptions()).toHaveLength(0);
  });

  test("une panne réseau ne lève pas d'erreur", async () => {
    const settings = settingsStore();
    const logs: string[] = [];
    const push = new WebPushService(settings, {
      fetcher: (async () => { throw new Error("hors ligne"); }) as unknown as typeof fetch,
      log: (line) => logs.push(line),
    });
    push.subscribe((await browserSubscription()).json);
    await push.send(message);
    expect(logs[0]).toContain("hors ligne");
    expect(push.subscriptions()).toHaveLength(1);
  });
});
