import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "bun";
import {
  defaultWebRoot,
  forwardedClientIp,
  gatewayManifest,
  gatewayRefusal,
  parseWebGateway,
  staticPath,
  WebGateway,
  type WebGatewayConfig,
} from "../src/web-gateway";

const HOST = "pc.tailnet.ts.net:8447";
const PHONE = "100.83.231.35";
const config: WebGatewayConfig = {
  port: 4881,
  host: HOST,
  login: "clement@example.com",
  allowedIps: [PHONE],
  name: "Pupitre PC",
};

function serveHeaders(overrides: Record<string, string | null> = {}): Headers {
  const headers = new Headers({
    host: HOST,
    "tailscale-user-login": "clement@example.com",
    "x-forwarded-for": PHONE,
    origin: `https://${HOST}`,
  });
  for (const [name, value] of Object.entries(overrides)) {
    if (value === null) headers.delete(name);
    else headers.set(name, value);
  }
  return headers;
}

describe("réglage de la passerelle", () => {
  test("normalise une configuration valide", () => {
    expect(parseWebGateway({ ...config, host: " PC.tailnet.ts.net:8447 ", login: "Clement@Example.com" }))
      .toEqual(config);
    expect(parseWebGateway(null)).toBeNull();
  });

  test("refuse un hôte avec schéma, une liste d'appareils vide ou un port réservé", () => {
    expect(() => parseWebGateway({ ...config, host: "https://pc.ts.net" })).toThrow("hôte");
    expect(() => parseWebGateway({ ...config, allowedIps: [] })).toThrow("appareils");
    expect(() => parseWebGateway({ ...config, allowedIps: ["tout"] })).toThrow("appareils");
    expect(() => parseWebGateway({ ...config, port: 80 })).toThrow("port");
  });
});

describe("contrôles d'accès", () => {
  test("laisse passer le téléphone autorisé", () => {
    expect(gatewayRefusal(serveHeaders(), config)).toBeNull();
    expect(gatewayRefusal(serveHeaders({ origin: null }), config)).toBeNull();
  });

  test("refuse un autre appareil du même compte Tailscale", () => {
    expect(gatewayRefusal(serveHeaders({ "x-forwarded-for": "100.83.108.6" }), config)).toBe("appareil non autorisé");
    expect(gatewayRefusal(serveHeaders({ "x-forwarded-for": null }), config)).toBe("appareil non autorisé");
  });

  test("lit la dernière adresse de la chaîne X-Forwarded-For", () => {
    expect(forwardedClientIp(serveHeaders({ "x-forwarded-for": `${PHONE}, 100.83.108.6` }))).toBe("100.83.108.6");
    expect(gatewayRefusal(serveHeaders({ "x-forwarded-for": `${PHONE}, 100.83.108.6` }), config)).toBe("appareil non autorisé");
  });

  test("refuse une autre identité, un autre hôte, une origine tierce et l'intersite", () => {
    expect(gatewayRefusal(serveHeaders({ "tailscale-user-login": "autre@example.com" }), config)).toBe("identité Tailscale refusée");
    expect(gatewayRefusal(serveHeaders({ "tailscale-user-login": null }), config)).toBe("identité Tailscale refusée");
    expect(gatewayRefusal(serveHeaders({ host: "127.0.0.1:4881" }), config)).toBe("hôte inattendu");
    expect(gatewayRefusal(serveHeaders({ origin: "https://exemple.test" }), config)).toBe("origine refusée");
    expect(gatewayRefusal(serveHeaders({ "sec-fetch-site": "cross-site" }), config)).toBe("requête intersite refusée");
  });

  test("ouvre la page depuis un lien d'une autre appli, mais garde l'API fermée à l'intersite", () => {
    const link = serveHeaders({ "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate", origin: null });
    expect(gatewayRefusal(link, config, "GET", "/")).toBeNull();
    expect(gatewayRefusal(link, config, "GET", "/api/projects")).toBe("requête intersite refusée");
    expect(gatewayRefusal(link, config, "POST", "/")).toBe("requête intersite refusée");
    const fetchCall = serveHeaders({ "sec-fetch-site": "cross-site", "sec-fetch-mode": "cors", origin: null });
    expect(gatewayRefusal(fetchCall, config, "GET", "/")).toBe("requête intersite refusée");
  });
});

describe("fichiers statiques", () => {
  test("ne sort jamais du dossier de l'interface", () => {
    expect(staticPath("/srv/web", "/assets/app.js")).toBe("/srv/web/assets/app.js");
    expect(staticPath("/srv/web", "/../etc/passwd")).toBeNull();
    expect(staticPath("/srv/web", "/%2e%2e/%2e%2e/etc/passwd")).toBeNull();
    expect(staticPath("/srv/web", "/%E0%A4%A")).toBeNull();
  });

  test("le manifeste prend le nom et les icônes de la passerelle", () => {
    const manifest = JSON.parse(gatewayManifest({ id: "/", name: "Pupitre", icons: [] }, "Pupitre PC", true));
    expect(manifest).toMatchObject({ id: "/", name: "Pupitre PC", short_name: "Pupitre PC" });
    expect(manifest.icons[0].src).toBe("/icon-gateway-192.png");
  });

  test("l'interface de la release est à côté du binaire du sidecar", () => {
    expect(defaultWebRoot("/opt/releases/abc/pupitre-sidecar")).toBe("/opt/releases/abc/web");
  });
});

describe("relais vers le sidecar", () => {
  let upstream: Server<undefined>;
  let gateway: WebGateway;
  let root: string;
  let base: string;

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "pupitre-gateway-"));
    mkdirSync(join(root, "assets"));
    writeFileSync(join(root, "index.html"), "<!doctype html><title>Pupitre</title>");
    writeFileSync(join(root, "assets", "app-123.js"), "console.log(1)");
    writeFileSync(join(root, "manifest.webmanifest"), JSON.stringify({ id: "/", name: "Pupitre" }));
    upstream = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request, server) {
        const url = new URL(request.url);
        if (url.pathname === "/ws") return server.upgrade(request) ? undefined : new Response("non", { status: 400 });
        return Response.json({
          path: url.pathname + url.search,
          method: request.method,
          origin: request.headers.get("origin"),
          host: request.headers.get("host"),
          body: request.method === "POST" ? "posté" : null,
        }, { status: url.pathname === "/api/absent" ? 404 : 200 });
      },
      websocket: {
        message(socket, message) { socket.send(`écho:${message}`); },
      },
    });
    gateway = new WebGateway({ upstreamPort: () => upstream.port!, root, log: () => {} });
    gateway.configure({ ...config, port: 0 } as unknown as WebGatewayConfig);
  });

  afterAll(() => {
    gateway.stop();
    upstream.stop(true);
    rmSync(root, { recursive: true, force: true });
  });

  test("démarre sur un port libre", () => {
    expect(gateway.port).toBeGreaterThan(0);
    base = `http://127.0.0.1:${gateway.port}`;
  });

  test("relaie l'API avec l'origine locale attendue par le sidecar", async () => {
    const response = await fetch(`${base}/api/projects?x=1`, { headers: serveHeaders() });
    expect(response.status).toBe(200);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.json()).toMatchObject({
      path: "/api/projects?x=1",
      origin: `http://127.0.0.1:${gateway.port}`,
      host: `127.0.0.1:${upstream.port}`,
    });
  });

  test("relaie un POST et garde le statut du sidecar", async () => {
    const posted = await fetch(`${base}/api/conversations`, { method: "POST", headers: serveHeaders(), body: "{}" });
    expect(await posted.json()).toMatchObject({ method: "POST", body: "posté" });
    expect((await fetch(`${base}/api/absent`, { headers: serveHeaders() })).status).toBe(404);
  });

  test("refuse avant tout relais un appareil non autorisé", async () => {
    const response = await fetch(`${base}/api/projects`, { headers: serveHeaders({ "x-forwarded-for": "100.83.108.6" }) });
    expect(response.status).toBe(403);
    expect(await response.text()).toBe("appareil non autorisé");
  });

  test("sert l'interface, ses fichiers et le manifeste renommé", async () => {
    const page = await fetch(`${base}/projets/maison`, { headers: serveHeaders() });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("<title>Pupitre</title>");
    const asset = await fetch(`${base}/assets/app-123.js`, { headers: serveHeaders() });
    expect(asset.headers.get("cache-control")).toContain("immutable");
    expect((await fetch(`${base}/assets/absent.js`, { headers: serveHeaders() })).status).toBe(404);
    expect((await fetch(`${base}/assets`, { headers: serveHeaders() })).status).toBe(200);
    const manifest = await fetch(`${base}/manifest.webmanifest`, { headers: serveHeaders() });
    expect((await manifest.json()).name).toBe("Pupitre PC");
  });

  test("relaie le WebSocket dans les deux sens", async () => {
    const socket = new WebSocket(`ws://127.0.0.1:${gateway.port}/ws?channel=fleet`, {
      headers: Object.fromEntries(serveHeaders()),
    } as unknown as string[]);
    const reply = await new Promise<string>((resolve, reject) => {
      socket.addEventListener("open", () => socket.send("bonjour"));
      socket.addEventListener("message", (event) => resolve(String(event.data)));
      socket.addEventListener("error", () => reject(new Error("WebSocket refusé")));
    });
    socket.close();
    expect(reply).toBe("écho:bonjour");
  });

  test("refuse le WebSocket d'un appareil non autorisé", async () => {
    const socket = new WebSocket(`ws://127.0.0.1:${gateway.port}/ws`, {
      headers: Object.fromEntries(serveHeaders({ "x-forwarded-for": "100.83.108.6" })),
    } as unknown as string[]);
    const outcome = await new Promise<string>((resolve) => {
      socket.addEventListener("open", () => resolve("ouvert"));
      socket.addEventListener("error", () => resolve("refusé"));
    });
    expect(outcome).toBe("refusé");
  });
});
