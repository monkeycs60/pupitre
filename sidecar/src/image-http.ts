export type Fetch = typeof fetch;

export const APP_AGENT = "Pupitre/1.0 (recherche d'images)";
export const WIKIMEDIA_AGENT = "Pupitre/1.0 (https://github.com/monkeycs60/pupitre)";
export const BROWSER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";

const MIN_IMAGE_BYTES = 300;
const DEFAULT_PAUSE_MS = 60_000;
const MAX_PAUSE_MS = 60 * 60_000;

const WIKIMEDIA_HOST = /(^|\.)(wikipedia|wikidata|wikimedia)\.org$/u;

const GAPS: Array<[RegExp, string, number]> = [
  [WIKIMEDIA_HOST, "wikimedia", 300],
  [/^nominatim\.openstreetmap\.org$/u, "nominatim", 1_100],
  [/^api\.openverse\.org$/u, "openverse", 300],
  [/^www\.espritjeu\.com$/u, "espritjeu", 500],
  [/^www\.jeuxdenim\.be$/u, "jeuxdenim", 500],
  [/^www\.ifixit\.com$/u, "ifixit", 300],
  [/^api\.search\.brave\.com$/u, "brave", 1_100],
];

/** Service qui demande d'attendre : la recherche peut être relancée après ce délai. */
export class PausedError extends Error {
  constructor(service: string, readonly retryInMs: number) {
    super(`${service} demande d'attendre ${Math.ceil(retryInMs / 1000)} s`);
  }
}

/** Délai avant la remise à zéro du compteur épuisé : une date chez UPCitemdb, une liste de secondes par fenêtre chez Brave. */
function resetDelay(headers: Headers, now: number): number {
  const remaining = (headers.get("x-ratelimit-remaining") ?? "").split(",").map((value) => value.trim());
  const resets = (headers.get("x-ratelimit-reset") ?? "").split(",").map(Number);
  return Math.max(0, ...resets.filter((value, index) => value > 0 && remaining[index] === "0").map((value) => value * 1000 - (value > 1e9 ? now : 0)));
}

interface Host {
  tail: Promise<void>;
  pausedUntil: number;
}

/** Cadence par service : une requête à la fois, et une pause quand le service la demande (429 ou 503). */
export class HostPacer {
  private hosts = new Map<string, Host>();

  constructor(private gaps = GAPS, private sleep: (ms: number) => Promise<unknown> = Bun.sleep, private now: () => number = () => Date.now()) {}

  private rule(hostname: string): { key: string; gap: number } {
    const rule = this.gaps.find(([pattern]) => pattern.test(hostname));
    return { key: rule?.[1] ?? hostname, gap: rule?.[2] ?? 0 };
  }

  private host(key: string): Host {
    const known = this.hosts.get(key);
    if (known) return known;
    const created = { tail: Promise.resolve(), pausedUntil: 0 };
    this.hosts.set(key, created);
    return created;
  }

  async run(hostname: string, send: () => Promise<Response>): Promise<Response> {
    const { key, gap } = this.rule(hostname);
    const host = this.host(key);
    const turn = host.tail;
    let free = () => {};
    if (gap > 0) host.tail = new Promise((resolve) => { free = resolve; });
    try {
      if (gap > 0) await turn;
      const wait = host.pausedUntil - this.now();
      if (wait > 0) throw new PausedError(key, wait);
      const response = await send();
      if (response.status === 429 || response.status === 503) {
        const asked = Number(response.headers.get("retry-after")) * 1000;
        const pause = Math.min(MAX_PAUSE_MS, Math.max(resetDelay(response.headers, this.now()), asked > 0 ? asked : DEFAULT_PAUSE_MS));
        host.pausedUntil = this.now() + pause;
        throw new PausedError(key, pause);
      }
      return response;
    } finally {
      if (gap > 0) void this.sleep(gap).then(free);
    }
  }
}

const pacer = new HostPacer();

function agentFor(hostname: string, agent: string): string {
  return WIKIMEDIA_HOST.test(hostname) ? WIKIMEDIA_AGENT : agent;
}

export async function request(fetcher: Fetch, url: string, timeoutMs: number, agent = APP_AGENT, accept = "application/json", extra: Record<string, string> = {}): Promise<Response> {
  const hostname = new URL(url).hostname;
  const send = () => fetcher(url, { headers: { ...extra, "user-agent": agentFor(hostname, agent), accept }, redirect: "follow", signal: AbortSignal.timeout(timeoutMs) });
  const response = fetcher === fetch ? await pacer.run(hostname, send) : await send();
  if (!response.ok) throw new Error(`${response.status} sur ${hostname}`);
  return response;
}

export async function getJson(fetcher: Fetch, url: string, timeoutMs: number, agent = APP_AGENT): Promise<any> {
  return (await request(fetcher, url, timeoutMs, agent)).json();
}

/** Une URL n'est rendue que si elle répond 200 avec un type image. */
export async function isImage(fetcher: Fetch, url: string, timeoutMs: number): Promise<boolean> {
  try {
    const { hostname } = new URL(url);
    const method = hostname === "imgs.search.brave.com" ? "GET" : "HEAD";
    const response = await fetcher(url, { method, headers: { "user-agent": agentFor(hostname, APP_AGENT) }, redirect: "follow", signal: AbortSignal.timeout(timeoutMs) });
    void response.body?.cancel();
    const size = Number(response.headers.get("content-length") ?? MIN_IMAGE_BYTES);
    return response.ok && (response.headers.get("content-type") ?? "").startsWith("image/") && size >= MIN_IMAGE_BYTES;
  } catch {
    return false;
  }
}
