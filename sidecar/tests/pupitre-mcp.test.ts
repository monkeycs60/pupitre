import { afterEach, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acpPupitreMcpServer, pupitreMcpPath, pupitreServerConfig } from "../src/pupitre";
import { commitPaths } from "../src/pupitre-mcp";

const clients: Client[] = [];
const servers: Array<ReturnType<typeof Bun.serve>> = [];

afterEach(async () => {
  for (const client of clients.splice(0)) await client.close().catch(() => {});
  for (const server of servers.splice(0)) server.stop(true);
});

test("le bridge compilé et le bridge de développement pointent vers le bon processus", () => {
  expect(pupitreServerConfig(
    { port: 4820, conversationId: "conversation-1" },
    "/usr/bin/pupitre-sidecar",
  )).toEqual({
    command: "/usr/bin/pupitre-sidecar",
    args: ["--pupitre-mcp"],
    env: {
      PUPITRE_PORT: "4820",
      PUPITRE_CONVERSATION_ID: "conversation-1",
    },
  });
  expect(pupitreServerConfig(
    { port: 4820, conversationId: "conversation-1" },
    "/home/clement/.bun/bin/bun",
  ).args).toEqual([pupitreMcpPath()]);
});

test("publish_html_document transmet un document au sidecar local", async () => {
  let received: unknown = null;
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      received = await request.json();
      return Response.json({
        id: "document-1",
        title: "Audit",
        expiresAt: "2026-08-11T10:00:00.000Z",
      }, { status: 201 });
    },
  });
  servers.push(server);
  const client = new Client({ name: "test-pupitre", version: "0.0.0" });
  clients.push(client);
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [pupitreMcpPath()],
    env: {
      PATH: process.env.PATH ?? "",
      PUPITRE_PORT: String(server.port),
      PUPITRE_CONVERSATION_ID: "conversation-1",
    },
  }));

  const { tools } = await client.listTools();
  expect(tools.map((tool) => tool.name)).toEqual([
    "publish_document",
    "publish_html_document",
    "find_image",
    "publish_code",
    "launch_project_command",
    "read_sibling_conversation",
    "read_conversation",
    "read_maison_profile",
    "note_maison",
    "ask_maison_questions",
    "report_incident_triage",
    "git_commit",
  ]);
  expect(tools[0]?.description).toContain("jusqu’à suppression explicite");

  const result = await client.callTool({
    name: "publish_html_document",
    arguments: {
      path: "/tmp/audit.html",
      title: "Audit",
      summary: "Synthèse",
      delete_source: true,
    },
  }) as { content: Array<{ type: string; text?: string }>; isError?: boolean };

  expect(result.isError).toBeFalsy();
  expect(result.content[0]?.text).toContain("Document HTML publié");
  expect(received).toEqual({
    path: "/tmp/audit.html",
    title: "Audit",
    summary: "Synthèse",
    deleteSource: true,
  });
});

test("read_sibling_conversation relaie le brief en texte, suivi de ses photos", async () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const url = new URL(request.url);
      const { pathname } = url;
      if (pathname === "/api/conversations/conversation-1/media/maquette.png") {
        return new Response(png, { headers: { "content-type": "image/png" } });
      }
      expect(pathname).toBe("/api/conversations/conversation-1/brief");
      expect(url.searchParams.get("source")).toBe("parent-1");
      return Response.json({
        id: "conversation-1",
        title: "Reprise TECH-7",
        summary: "Résumé utile",
        debrief: "## Dernier débrief\n\nPoints clefs.",
        exchanges: [
          { role: "user", text: "Bonjour" },
          { role: "assistant", text: "Salut, voici le plan." },
        ],
        images: [{ name: "maquette.png", label: "ecran-checkout.png" }],
      });
    },
  });
  servers.push(server);
  const client = new Client({ name: "test-pupitre", version: "0.0.0" });
  clients.push(client);
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [pupitreMcpPath()],
    env: {
      PATH: process.env.PATH ?? "",
      PUPITRE_PORT: String(server.port),
      PUPITRE_CONVERSATION_ID: "parent-1",
    },
  }));

  const result = await client.callTool({
    name: "read_sibling_conversation",
    arguments: { conversation_id: "conversation-1" },
  }) as { content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>; isError?: boolean };

  expect(result.isError).toBeFalsy();
  expect(result.content[0]?.text).toContain("# Reprise TECH-7");
  expect(result.content[0]?.text).toContain("Résumé utile");
  expect(result.content[0]?.text).toContain("Salut, voici le plan.");
  expect(result.content[0]?.text).toContain("Photos jointes ci-dessous, de la plus ancienne à la plus récente : ecran-checkout.png.");
  expect(result.content.slice(1)).toEqual([{ type: "image", data: Buffer.from(png).toString("base64"), mimeType: "image/png" }]);
});

test("read_conversation retrouve une conversation d'un autre projet par son titre", async () => {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === "/api/conversations/Refonte%20du%20checkout/brief" || url.pathname === "/api/remote/info") {
        return Response.json({ error: "conversation inconnue" }, { status: 404 });
      }
      if (url.pathname === "/api/conversation-references") {
        expect(url.searchParams.get("q")).toBe("Refonte du checkout");
        return Response.json([
          { id: "conv-affilae", title: "Refonte du checkout", project_name: "affilae-mono", updated_at: "2026-10-14" },
          { id: "conv-old", title: "Refonte du checkout v1", project_name: "affilae-mono", updated_at: "2026-09-01" },
        ]);
      }
      expect(url.pathname).toBe("/api/conversations/conv-affilae/brief");
      expect(url.searchParams.get("source")).toBeNull();
      return Response.json({ title: "Refonte du checkout", summary: "", debrief: null, exchanges: [{ role: "assistant", text: "Paiement branché." }] });
    },
  });
  servers.push(server);
  const client = new Client({ name: "test-pupitre", version: "0.0.0" });
  clients.push(client);
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [pupitreMcpPath()],
    env: { PATH: process.env.PATH ?? "", PUPITRE_PORT: String(server.port), PUPITRE_CONVERSATION_ID: "pupitre-1" },
  }));

  const result = await client.callTool({
    name: "read_conversation",
    arguments: { conversation: "Refonte du checkout" },
  }) as { content: Array<{ type: string; text?: string }>; isError?: boolean };

  expect(result.isError).toBeFalsy();
  expect(result.content[0]?.text).toContain("Paiement branché.");
});

async function readConversationThrough(fetchHandler: (url: URL) => Response, args: Record<string, unknown>) {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => fetchHandler(new URL(request.url)) });
  servers.push(server);
  const client = new Client({ name: "test-pupitre", version: "0.0.0" });
  clients.push(client);
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [pupitreMcpPath()],
    env: { PATH: process.env.PATH ?? "", PUPITRE_PORT: String(server.port), PUPITRE_CONVERSATION_ID: "pupitre-1" },
  }));
  return await client.callTool({ name: "read_conversation", arguments: args }) as {
    content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
    isError?: boolean;
  };
}

test("read_conversation joint les dernières photos de la conversation, même lues sur la jumelle", async () => {
  const requested: string[] = [];
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  const result = await readConversationThrough((url) => {
    requested.push(url.pathname);
    if (url.pathname === "/api/remote/info") return Response.json({ label: "le Pupitre du VPS" });
    if (url.pathname === "/api/remote/conversations/conv-vps/brief") {
      return Response.json({
        id: "conv-vps",
        title: "Poubelle jaune",
        summary: "",
        debrief: null,
        exchanges: [{ role: "assistant", text: "Le bac est plein." }],
        images: [{ name: "a.png", label: "bac.png" }, { name: "b.png", label: "rue.png" }],
      });
    }
    if (url.pathname === "/api/remote/conversations/conv-vps/media/a.png") {
      return new Response(png, { headers: { "content-type": "image/png" } });
    }
    return Response.json({ error: "conversation inconnue" }, { status: 404 });
  }, { conversation: "conv-vps" });

  expect(result.isError).toBeFalsy();
  expect(result.content[0]?.text).toContain("Photos jointes ci-dessous, de la plus ancienne à la plus récente : bac.png.");
  expect(result.content[0]?.text).toContain("Photos non jointes : rue.png (indisponible).");
  expect(result.content.slice(1)).toEqual([{ type: "image", data: Buffer.from(png).toString("base64"), mimeType: "image/png" }]);
  expect(requested).toContain("/api/remote/conversations/conv-vps/media/b.png");
});

test("read_conversation lit sur l'instance jumelle une conversation absente de ce Pupitre", async () => {
  const requested: string[] = [];
  const result = await readConversationThrough((url) => {
    requested.push(url.pathname);
    if (url.pathname === "/api/remote/info") return Response.json({ label: "le Pupitre du VPS" });
    if (url.pathname === "/api/conversation-references") return Response.json([]);
    if (url.pathname === "/api/remote/conversation-references") {
      return Response.json([{ id: "conv-vps", title: "Abri à vélos", project_name: "Maison", updated_at: "2026-12-07" }]);
    }
    if (url.pathname === "/api/remote/conversations/conv-vps/brief") {
      return Response.json({
        title: "Abri à vélos",
        summary: "",
        debrief: null,
        exchanges: [{ role: "user", text: "Voici les vélos", attachments: ["velos.jpg"] }],
      });
    }
    return Response.json({ error: "conversation inconnue" }, { status: 404 });
  }, { conversation: "vélos" });

  expect(result.isError).toBeFalsy();
  expect(result.content[0]?.text).toContain("Conversation lue sur le Pupitre du VPS.");
  expect(result.content[0]?.text).toContain("Voici les vélos (pièces jointes : velos.jpg)");
  expect(requested).toEqual([
    "/api/remote/info",
    "/api/conversations/v%C3%A9los/brief",
    "/api/remote/conversations/v%C3%A9los/brief",
    "/api/conversation-references",
    "/api/remote/conversation-references",
    "/api/remote/conversations/conv-vps/brief",
  ]);
});

test("read_conversation signale l'instance jumelle injoignable sans masquer les résultats locaux", async () => {
  const result = await readConversationThrough((url) => {
    if (url.pathname === "/api/remote/info") return Response.json({ label: "le Pupitre du PC" });
    if (url.pathname.startsWith("/api/remote/")) {
      return Response.json({ error: "le Pupitre du PC injoignable : délai dépassé" }, { status: 502 });
    }
    if (url.pathname === "/api/conversation-references") return Response.json([]);
    return Response.json({ error: "conversation inconnue" }, { status: 404 });
  }, { conversation: "Point du soir" });

  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain("Aucune conversation Pupitre ne correspond à « Point du soir ».");
  expect(result.content[0]?.text).toContain("Recherche incomplète : 502 le Pupitre du PC injoignable : délai dépassé.");
});

test("read_conversation garde les résultats locaux quand la jumelle n'a pas encore la recherche partagée", async () => {
  const result = await readConversationThrough((url) => {
    if (url.pathname === "/api/remote/info") return Response.json({ label: "le Pupitre du PC" });
    if (url.pathname.startsWith("/api/remote/")) return Response.json({ error: "route inconnue" }, { status: 404 });
    if (url.pathname === "/api/conversation-references") {
      return Response.json([{ id: "conv-local", title: "Point du soir", project_name: "Maison", updated_at: "2026-12-08" }]);
    }
    if (url.pathname === "/api/conversations/conv-local/brief") {
      return Response.json({ title: "Point du soir", summary: "", debrief: null, exchanges: [{ role: "assistant", text: "Rien d'urgent." }] });
    }
    return Response.json({ error: "conversation inconnue" }, { status: 404 });
  }, { conversation: "soir" });

  expect(result.isError).toBeFalsy();
  expect(result.content[0]?.text).toContain("Rien d'urgent.");
});

test("le bridge ACP passe l'environnement sous forme de liste", () => {
  expect(acpPupitreMcpServer({ port: 4821, conversationId: "conversation-1" })).toMatchObject({
    name: "pupitre",
    env: [
      { name: "PUPITRE_PORT", value: "4821" },
      { name: "PUPITRE_CONVERSATION_ID", value: "conversation-1" },
    ],
  });
});

test("git_commit committe les fichiers listés et laisse les autres changements", async () => {
  const repository = mkdtempSync(join(tmpdir(), "pupitre-git-commit-"));
  const git = (...args: string[]) => execFileSync("git", ["-C", repository, ...args], { encoding: "utf8" }).trim();
  try {
    git("init", "-q");
    git("config", "user.email", "test@example.com");
    git("config", "user.name", "Test");
    writeFileSync(join(repository, "a.txt"), "a\n");
    writeFileSync(join(repository, "b.txt"), "b\n");
    git("add", ".");
    git("commit", "-qm", "initial");
    writeFileSync(join(repository, "a.txt"), "a2\n");
    writeFileSync(join(repository, "b.txt"), "b2\n");
    writeFileSync(join(repository, "c.txt"), "c\n");
    git("add", "b.txt");

    const result = await commitPaths({ repository, paths: ["a.txt", join(repository, "c.txt")], message: "feat: a et c" });

    expect(result).toContain("feat: a et c");
    expect(git("show", "--name-only", "--format=", "HEAD").split("\n")).toEqual(["a.txt", "c.txt"]);
    expect(git("status", "--porcelain")).toBe("M  b.txt");
  } finally {
    rmSync(repository, { recursive: true, force: true });
  }
});

test("publish_code abandonne un sidecar muet et demande de ne pas relancer", async () => {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => new Promise<Response>(() => {}),
  });
  servers.push(server);
  const client = new Client({ name: "test-pupitre", version: "0.0.0" });
  clients.push(client);
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [pupitreMcpPath()],
    env: {
      PATH: process.env.PATH ?? "",
      PUPITRE_PORT: String(server.port),
      PUPITRE_CONVERSATION_ID: "conversation-1",
      PUPITRE_PUBLISH_CODE_TIMEOUT_MS: "200",
    },
  }));

  const started = Date.now();
  const result = await client.callTool({
    name: "publish_code",
    arguments: { path: "src/a.ts", start_line: 1, end_line: 2, title: "Titre", explanation: "Explication" },
  }) as { content: Array<{ type: string; text?: string }>; isError?: boolean };

  expect(Date.now() - started).toBeLessThan(5_000);
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain("Ne relance pas l’outil");
});
