import { statSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import type { Server, ServerWebSocket } from "bun";

export const WEB_GATEWAY_KEY = "webGateway";

const NAME_MAX_LENGTH = 40;
const PROXIED_PATH = /^\/(?:api(?:\/|$)|media(?:\/|$)|ws$)/u;
const HOP_BY_HOP = [
  "connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade", "te", "trailer",
];
const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "same-origin",
  "content-security-policy": "frame-ancestors 'self'",
};
const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/u;
const IPV6 = /^[0-9a-f:]+$/iu;

export interface WebGatewayConfig {
  /** Port local, sur 127.0.0.1, vers lequel Tailscale Serve relaie. */
  port: number;
  /** Hôte vu par le navigateur, port compris (`pc.tailnet.ts.net:8447`). */
  host: string;
  /** Identité Tailscale autorisée (`Tailscale-User-Login`). */
  login: string;
  /** Adresses Tailscale des appareils autorisés. */
  allowedIps: string[];
  /** Nom de l'application installée. */
  name: string;
}

export class WebGatewayError extends Error {}

export function parseWebGateway(value: unknown): WebGatewayConfig | null {
  if (value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new WebGatewayError("passerelle web invalide : { port, host, login, allowedIps, name } attendu");
  }
  const { port, host, login, allowedIps, name } = value as Record<string, unknown>;
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1024 || port > 65_535) {
    throw new WebGatewayError("port de la passerelle invalide : entier entre 1024 et 65535");
  }
  if (typeof host !== "string" || !/^[a-z0-9.-]+(?::\d{1,5})?$/iu.test(host.trim())) {
    throw new WebGatewayError("hôte de la passerelle invalide : nom DNS et port, sans schéma");
  }
  if (typeof login !== "string" || !/^[^\s@]+@[^\s@]+$/u.test(login.trim())) {
    throw new WebGatewayError("identité Tailscale de la passerelle invalide");
  }
  if (
    !Array.isArray(allowedIps)
    || allowedIps.length === 0
    || allowedIps.length > 8
    || allowedIps.some((ip) => typeof ip !== "string" || !(IPV4.test(ip) || IPV6.test(ip)))
  ) {
    throw new WebGatewayError("appareils de la passerelle invalides : une à huit adresses IP");
  }
  if (typeof name !== "string" || !name.trim() || name.trim().length > NAME_MAX_LENGTH) {
    throw new WebGatewayError(`nom de la passerelle invalide : 1 à ${NAME_MAX_LENGTH} caractères`);
  }
  return {
    port,
    host: host.trim().toLowerCase(),
    login: login.trim().toLowerCase(),
    allowedIps: allowedIps.map((ip) => (ip as string).toLowerCase()),
    name: name.trim(),
  };
}

export function storedWebGateway(value: unknown): WebGatewayConfig | null {
  try {
    return parseWebGateway(value ?? null);
  } catch {
    return null;
  }
}

/** Dernière adresse de `X-Forwarded-For` : celle que Tailscale Serve a vue. */
export function forwardedClientIp(headers: Headers): string | null {
  const chain = headers.get("x-forwarded-for");
  if (!chain) return null;
  const last = chain.split(",").at(-1)?.trim().toLowerCase();
  return last || null;
}

/** Ouverture d'une page depuis une autre appli ou un autre site : lecture seule, hors API. */
export function isPageNavigation(headers: Headers, method: string, pathname: string): boolean {
  return (method === "GET" || method === "HEAD")
    && headers.get("sec-fetch-mode") === "navigate"
    && !PROXIED_PATH.test(pathname);
}

export function gatewayRefusal(
  headers: Headers,
  config: WebGatewayConfig,
  method = "GET",
  pathname = "/",
): string | null {
  if (headers.get("host")?.toLowerCase() !== config.host) return "hôte inattendu";
  if (headers.get("tailscale-user-login")?.toLowerCase() !== config.login) return "identité Tailscale refusée";
  const ip = forwardedClientIp(headers);
  if (ip === null || !config.allowedIps.includes(ip)) return "appareil non autorisé";
  const origin = headers.get("origin");
  if (origin !== null && origin !== `https://${config.host}`) return "origine refusée";
  if (headers.get("sec-fetch-site") === "cross-site" && !isPageNavigation(headers, method, pathname)) {
    return "requête intersite refusée";
  }
  return null;
}

/** Fichier statique sous `root`, ou null s'il sort du dossier. */
export function staticPath(root: string, pathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const base = resolve(root);
  const target = resolve(base, `.${decoded}`);
  return target === base || target.startsWith(`${base}${sep}`) ? target : null;
}

export function gatewayManifest(source: Record<string, unknown>, name: string, hasGatewayIcons: boolean): string {
  const manifest: Record<string, unknown> = { ...source, name, short_name: name };
  if (hasGatewayIcons) {
    manifest.icons = [
      { src: "/icon-gateway-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-gateway-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-gateway-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ];
  }
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

/** Interface compilée de la release en service : `web/` à côté du binaire du sidecar. */
export function defaultWebRoot(executable = process.execPath): string {
  return join(dirname(executable), "web");
}

function withSecurityHeaders(response: Response): Response {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.headers.set(name, value);
  return response;
}

function refusal(status: number, message: string): Response {
  return withSecurityHeaders(new Response(message, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  }));
}

interface RelayData {
  target: string;
  upstream: WebSocket | null;
  pending: (string | Uint8Array<ArrayBuffer>)[];
}

function sendableCloseCode(code: number): number {
  return code === 1000 || code === 1001 || (code >= 3000 && code < 5000) ? code : 1011;
}

export interface WebGatewayOptions {
  /** Port du sidecar, lu à chaque requête. */
  upstreamPort: () => number;
  root?: string;
  log?: (message: string) => void;
}

/**
 * Sert l'interface compilée et relaie API, médias et WebSocket vers le sidecar,
 * pour un appareil Tailscale autorisé. Tailscale Serve termine HTTPS devant ce port
 * et remplace les en-têtes d'identité et d'adresse que le client envoie.
 */
export class WebGateway {
  private server: Server<RelayData> | null = null;
  private config: WebGatewayConfig | null = null;
  private readonly root: string;
  private readonly log: (message: string) => void;

  constructor(private readonly options: WebGatewayOptions) {
    this.root = options.root ?? process.env.PUPITRE_WEB_ROOT ?? defaultWebRoot();
    this.log = options.log ?? ((message) => console.log(message));
  }

  get port(): number | null {
    return this.server?.port ?? null;
  }

  configure(config: WebGatewayConfig | null): void {
    this.stop();
    this.config = config;
    if (!config) return;
    try {
      this.server = this.listen(config);
      this.log(`passerelle web prête sur http://127.0.0.1:${this.server.port} pour https://${config.host}`);
    } catch (error) {
      this.log(`passerelle web indisponible : ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  stop(): void {
    this.server?.stop(true);
    this.server = null;
  }

  private listen(config: WebGatewayConfig): Server<RelayData> {
    const gatewayOrigin = () => `http://127.0.0.1:${this.server?.port ?? config.port}`;
    return Bun.serve<RelayData>({
      hostname: "127.0.0.1",
      port: config.port,
      maxRequestBodySize: 32 * 1024 * 1024,
      idleTimeout: 0,
      fetch: async (request, server) => {
        const url = new URL(request.url);
        const refused = gatewayRefusal(request.headers, config, request.method, url.pathname);
        if (refused) return refusal(403, refused);
        if (url.pathname === "/ws") {
          const target = `ws://127.0.0.1:${this.options.upstreamPort()}/ws${url.search}`;
          if (server.upgrade(request, { data: { target, upstream: null, pending: [] } })) return undefined;
          return refusal(400, "upgrade WebSocket attendu");
        }
        if (PROXIED_PATH.test(url.pathname)) return await this.proxy(request, url, gatewayOrigin());
        return await this.serveStatic(url.pathname, config);
      },
      websocket: {
        open: (socket) => this.openRelay(socket, gatewayOrigin()),
        message: (socket, message) => {
          const frame = typeof message === "string" ? message : new Uint8Array(message);
          const upstream = socket.data.upstream;
          if (upstream?.readyState === WebSocket.OPEN) upstream.send(frame);
          else socket.data.pending.push(frame);
        },
        close: (socket) => {
          socket.data.upstream?.close();
        },
      },
    });
  }

  private openRelay(socket: ServerWebSocket<RelayData>, origin: string): void {
    const upstream = new WebSocket(socket.data.target, { headers: { origin } } as unknown as string[]);
    upstream.binaryType = "arraybuffer";
    socket.data.upstream = upstream;
    upstream.addEventListener("open", () => {
      for (const message of socket.data.pending) upstream.send(message);
      socket.data.pending = [];
    });
    upstream.addEventListener("message", (event) => {
      socket.send(event.data as string | ArrayBuffer);
    });
    upstream.addEventListener("close", (event) => {
      socket.close(sendableCloseCode(event.code), event.reason);
    });
    upstream.addEventListener("error", () => {
      socket.close(1011, "sidecar injoignable");
    });
  }

  private async proxy(request: Request, url: URL, origin: string): Promise<Response> {
    const headers = new Headers(request.headers);
    for (const name of HOP_BY_HOP) headers.delete(name);
    const port = this.options.upstreamPort();
    headers.set("host", `127.0.0.1:${port}`);
    headers.set("origin", origin);
    const hasBody = request.method !== "GET" && request.method !== "HEAD";
    let upstream: Response;
    try {
      upstream = await fetch(`http://127.0.0.1:${port}${url.pathname}${url.search}`, {
        method: request.method,
        headers,
        body: hasBody ? await request.arrayBuffer() : undefined,
        redirect: "manual",
      });
    } catch {
      return refusal(502, "sidecar injoignable");
    }
    const responseHeaders = new Headers(upstream.headers);
    for (const name of HOP_BY_HOP) responseHeaders.delete(name);
    responseHeaders.delete("content-encoding");
    responseHeaders.delete("content-length");
    return withSecurityHeaders(new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    }));
  }

  private async serveStatic(pathname: string, config: WebGatewayConfig): Promise<Response> {
    if (pathname === "/manifest.webmanifest") {
      const source = Bun.file(join(this.root, "manifest.webmanifest"));
      if (!(await source.exists())) return refusal(404, "manifeste introuvable");
      const icons = await Bun.file(join(this.root, "icon-gateway-512.png")).exists();
      return withSecurityHeaders(new Response(gatewayManifest(await source.json(), config.name, icons), {
        headers: { "content-type": "application/manifest+json", "cache-control": "no-cache" },
      }));
    }
    const path = staticPath(this.root, pathname);
    if (path === null) return refusal(404, "fichier introuvable");
    if (statSync(path, { throwIfNoEntry: false })?.isFile()) {
      const immutable = pathname.startsWith("/assets/");
      return withSecurityHeaders(new Response(Bun.file(path), {
        headers: { "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache" },
      }));
    }
    if (/\.[a-z0-9]+$/iu.test(pathname)) return refusal(404, "fichier introuvable");
    const index = Bun.file(join(this.root, "index.html"));
    if (!(await index.exists())) return refusal(503, "interface web absente de cette release");
    return withSecurityHeaders(new Response(index, {
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" },
    }));
  }
}
