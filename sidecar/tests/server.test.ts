import { afterEach, beforeEach, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createPupitreServer } from "../src/pupitre-mcp";
import { VoiceAgents, VoiceAgentStore } from "../src/voice-agents";
import { VoiceDiffere } from "../src/voice-differe";
import type { Database } from "bun:sqlite";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claudeSessions } from "../src/adapters/claude-session";
import { openDb } from "../src/db";
import type { AppEvent, StoredEvent } from "../src/events";
import { MediaStore } from "../src/media";
import { ConversationRunner } from "../src/runner";
import { claimServer, ConversationEventBus, createServer, type ServerDeps } from "../src/server";
import { ConversationStore } from "../src/stores/conversations";
import { ProjectStore } from "../src/stores/projects";
import { PresetStore } from "../src/stores/presets";
import { SettingsStore } from "../src/stores/settings";
import { QuotaTracker } from "../src/quotas";
import { QuotaRefresher } from "../src/quota-refresh";
import { SubtaskRunner } from "../src/subtasks";
import { DebriefStore } from "../src/stores/debriefs";
import { DebriefRunner } from "../src/debriefs";
import { GitProjectService } from "../src/git";
import { TestingStore } from "../src/stores/testing";
import { TesterRunner } from "../src/testing";
import { SkillInventory } from "../src/skills";
import { SkillComposer } from "../src/skill-composer";
import { WorkflowStore } from "../src/stores/workflows";
import { NotificationStore } from "../src/stores/notifications";
import { RoutineScheduler, RoutineStore } from "../src/routines";
import { SearchIndex } from "../src/search";
import { CostStore } from "../src/costs";
import { MemoryStore } from "../src/memory";
import { HtmlDocumentService } from "../src/html-documents";
import { IntegrationStore } from "../src/stores/integrations";
import { IntegrationsRefresher } from "../src/integrations/refresher";
import { TicketStore } from "../src/stores/tickets";
import { ChangelogStore } from "../src/stores/changelog";
import { ChangelogService } from "../src/changelog";
import type { InstanceInfo } from "../src/instance";
import { UiEventStore } from "../src/stores/ui-events";
import { JarvisService, type JarvisJob } from "../src/jarvis";

interface TestServer {
  baseUrl: string;
  db: Database;
  runner: ConversationRunner;
  server: ReturnType<typeof createServer>;
  subtasks: SubtaskRunner;
  deps: ServerDeps;
  shutdownCalls: () => number;
}

let current: TestServer | undefined;
let previousClaudeBin: string | undefined;
let previousCodexBin: string | undefined;
/** Relevés que les lectures scriptées du QuotaRefresher rendront (cf. beforeEach). */
let claudeUsageProbe: unknown = null;
let codexRateLimitsProbe: unknown = null;
let grokUsageProbe: unknown = null;
let claudeProbeCount = 0;
let authenticatedQuotaProvider: string | null = null;

function jsonHeaders(): HeadersInit {
  return { "content-type": "application/json" };
}

async function postJson(path: string, body: unknown): Promise<Response> {
  if (!current) throw new Error("serveur de test non démarré");
  return fetch(`${current.baseUrl}${path}`, {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify(body),
  });
}

async function putJson(path: string, body: unknown): Promise<Response> {
  if (!current) throw new Error("serveur de test non démarré");
  return fetch(`${current.baseUrl}${path}`, {
    method: "PUT",
    headers: jsonHeaders(),
    body: JSON.stringify(body),
  });
}

async function createProject(path: string): Promise<{ id: string }> {
  const response = await postJson("/api/projects", { name: "test", path });
  expect(response.status).toBe(201);
  return response.json();
}

function runGit(cwd: string, ...args: string[]): string {
  const result = Bun.spawnSync(["git", ...args], { cwd });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return result.stdout.toString().trim();
}

async function waitForPersistedEvent(
  conversationId: string,
  predicate: (event: AppEvent) => boolean,
): Promise<StoredEvent> {
  if (!current) throw new Error("serveur de test non démarré");
  const deadline = Date.now() + 3_000;
  while (Date.now() < deadline) {
    const response = await fetch(
      `${current.baseUrl}/api/conversations/${conversationId}/events`,
    );
    const events = await response.json() as StoredEvent[];
    const event = events.find(predicate);
    if (event) return event;
    await Bun.sleep(20);
  }
  throw new Error("timeout événement persisté");
}

async function waitForRunnerIdle(conversationId: string): Promise<void> {
  if (!current) throw new Error("serveur de test non démarré");
  const deadline = Date.now() + 3_000;
  while (current.runner.isRunning(conversationId) && Date.now() < deadline) {
    await Bun.sleep(20);
  }
  if (current.runner.isRunning(conversationId)) {
    throw new Error("timeout runner actif");
  }
}

function webSocketEventWaiter(
  url: string,
  predicate: (event: AppEvent) => boolean,
): { opened: Promise<void>; event: Promise<StoredEvent> } {
  let markOpened!: () => void;
  const opened = new Promise<void>((resolve) => {
    markOpened = resolve;
  });
  const event = new Promise<StoredEvent>((resolve, reject) => {
    const socket = new WebSocket(url);
    const timeout = setTimeout(() => {
      socket.close();
      reject(new Error("timeout WebSocket"));
    }, 3_000);

    socket.addEventListener("open", markOpened);
    socket.addEventListener("message", (message) => {
      const event = JSON.parse(String(message.data)) as StoredEvent;
      if (!predicate(event)) return;
      clearTimeout(timeout);
      socket.close();
      resolve(event);
    });
    socket.addEventListener("error", () => {
      clearTimeout(timeout);
      reject(new Error("erreur WebSocket"));
    });
  });
  return { opened, event };
}

function collectWebSocketEvents(
  url: string,
  isLast: (event: AppEvent) => boolean,
): Promise<StoredEvent[]> {
  return new Promise((resolve, reject) => {
    const collected: StoredEvent[] = [];
    const socket = new WebSocket(url);
    const timeout = setTimeout(() => {
      socket.close();
      reject(new Error("timeout WebSocket"));
    }, 3_000);

    socket.addEventListener("message", (message) => {
      const event = JSON.parse(String(message.data)) as StoredEvent;
      collected.push(event);
      if (!isLast(event)) return;
      clearTimeout(timeout);
      socket.close();
      resolve(collected);
    });
    socket.addEventListener("error", () => {
      clearTimeout(timeout);
      reject(new Error("erreur WebSocket"));
    });
  });
}

beforeEach(() => {
  current = undefined;
  const dir = mkdtempSync(join(tmpdir(), "pupitre-server-"));
  const fakeClaude = join(dir, "fake-claude");
  const fixture = join(import.meta.dir, "fixtures/claude-basic.jsonl");
writeFileSync(fakeClaude, `#!/usr/bin/env bash
IFS= read -r initial
case "$initial" in
  *DECONNECTE_WS*) sleep 0.5 ;;
  *CONCURRENT_SAME*) sleep 0.3 ;;
  *ATTENDS_WS*) sleep 0.2 ;;
  *certitude*) sleep 0.2 ;;
  *BLOQUE*) exec sleep 30 ;;
esac
if [ -n "$FAKE_CLAUDE_ARGS_FILE" ]; then printf '%s\n' "$*" >> "$FAKE_CLAUDE_ARGS_FILE"; fi
if [ -n "$FAKE_CLAUDE_STDIN_FILE" ]; then printf '%s\n' "$initial" >> "$FAKE_CLAUDE_STDIN_FILE"; fi
cat "${fixture}"
`);
  chmodSync(fakeClaude, 0o755);
  claudeUsageProbe = null;
  codexRateLimitsProbe = null;
  grokUsageProbe = null;
  claudeProbeCount = 0;
  authenticatedQuotaProvider = null;
  previousClaudeBin = process.env.PUPITRE_CLAUDE_BIN;
  previousCodexBin = process.env.PUPITRE_CODEX_BIN;
  process.env.PUPITRE_CLAUDE_BIN = fakeClaude;
  process.env.PUPITRE_CODEX_BIN = join(import.meta.dir, "fake-bins/fake-codex");

  const db = openDb(dir);
  const projects = new ProjectStore(db);
  const conversations = new ConversationStore(db);
  const media = new MediaStore(dir);
  const events = new ConversationEventBus();
  const htmlDocuments = new HtmlDocumentService(
    db,
    dir,
    conversations,
    projects,
    events.broadcast,
  );
  const quotas = new QuotaTracker(db);
  const runner = new ConversationRunner(
    conversations,
    projects,
    media,
    events.broadcast,
    quotas,
    () => 4321,
  );
  const subtasks = new SubtaskRunner(db, conversations, projects, events.broadcast, quotas);
  const presets = new PresetStore(db);
  const settings = new SettingsStore(db);
  // Racine de worktrees confinée au dossier temporaire du test : sans elle, le
  // service écrirait dans le vrai ~/.local/share/pupitre de l'utilisateur.
  const gitView = new GitProjectService(db, projects, {
    worktreeRoot: join(dir, "worktrees"),
  });
  const debriefs = new DebriefRunner(
    new DebriefStore(db),
    conversations,
    projects,
    quotas,
    events.broadcast,
    async (input) => input.prompt.includes("résumé de session")
      ? [
        "## Implémenté",
        "- Le résumé court est disponible [événement #1].",
        "## À terminer",
        "- Vérifier le parcours de passation.",
      ].join("\n\n")
      : [
      "## Ce qui a été construit",
      "Un socle local.",
      "## Décisions et pourquoi",
      "SQLite est retenu [événement #1].",
      "## Alternatives écartées",
      "Postgres.",
      "## Implications",
      "Le produit reste local-first.",
      "## Points ouverts",
      "Aucun.",
      ].join("\n\n"),
    runner.activity,
  );
  const testers = new TesterRunner(
    new TestingStore(db), conversations, projects, quotas,
    events.broadcast, subtasks,
    async () => JSON.stringify({ items: [{
      title: "Endpoint API",
      description: "Vérifier le contrat et les erreurs.",
      methods: [{ kind: "unit", label: "Tests unitaires", instructions: "bun test" }],
    }] }),
    runner.activity,
  );
  const skills = new SkillInventory(db, projects, { homeDir: dir });
  skills.refresh();
  const skillComposer = new SkillComposer(skills, projects, quotas, {
    homeDir: dir,
    generator: async () => JSON.stringify({
      name: "skill-api",
      description: "Use quand l'API doit être vérifiée.",
      content: "# Skill API\n\nVérifie le contrat HTTP.",
    }),
  });
  const workflows = new WorkflowStore(db);
  const notifications = new NotificationStore(db);
  const routineStore = new RoutineStore(db);
  const routines = new RoutineScheduler(
    routineStore, workflows, presets, projects, conversations, runner, notifications,
  );
  const integrations = new IntegrationStore(db);
  const tickets = new TicketStore(db);
  const changelog = new ChangelogService(
    new ChangelogStore(db),
    projects,
    async () => "[]",
    async () => [],
    undefined,
    async (root) => [{ path: root, relativePath: "." }],
  );
  const integrationsRefresher = new IntegrationsRefresher(
    { integrations, tickets, conversations, projects },
    { clickUpClient: () => null, gitLabClient: () => null },
  );
  let shutdownCount = 0;
  const deps: ServerDeps = {
    port: 0,
    instance: { name: "dev", port: 0, dataDir: dir } satisfies InstanceInfo,
    projects,
    conversations,
    media,
    runner,
    events,
    quotas,
    // Les deux relevés sont scriptés : la vraie lecture claude taperait l'API
    // Anthropic, et la lecture codex parlerait à l'app-server.
    quotaRefresher: new QuotaRefresher(quotas, {
      readCodexRateLimits: async () => codexRateLimitsProbe,
      readClaudeUsage: async () => {
        claudeProbeCount += 1;
        return claudeUsageProbe;
      },
      readGrokUsage: async () => grokUsageProbe,
    }),
    authenticateQuotaProvider: async (provider) => {
      authenticatedQuotaProvider = provider;
    },
    subtasks,
    presets,
    settings,
    debriefs,
    git: gitView,
    testers,
    skills,
    skillComposer,
    workflows,
    notifications,
    routineStore,
    routines,
    search: new SearchIndex(db),
    costs: new CostStore(db),
    memory: new MemoryStore(join(dir, "memory")),
    htmlDocuments,
    integrations,
    tickets,
    changelog,
    integrationsRefresher,
    uiEvents: new UiEventStore(db),
    shutdown: () => {
      shutdownCount += 1;
    },
  };
  const server = createServer(deps);
  current = {
    baseUrl: `http://127.0.0.1:${server.port}`,
    db,
    runner,
    server,
    subtasks,
    deps,
    shutdownCalls: () => shutdownCount,
  };
});

/** Dépôts temporaires à retirer : sans ça, chaque exécution en laisse un. */
const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
  claudeSessions.shutdown();
  current?.server.stop(true);
  current?.db.close();
  current = undefined;
  if (previousClaudeBin === undefined) delete process.env.PUPITRE_CLAUDE_BIN;
  else process.env.PUPITRE_CLAUDE_BIN = previousClaudeBin;
  if (previousCodexBin === undefined) delete process.env.PUPITRE_CODEX_BIN;
  else process.env.PUPITRE_CODEX_BIN = previousCodexBin;
  delete process.env.FAKE_CLAUDE_ARGS_FILE;
  delete process.env.PUPITRE_CODEX_MODE;
});

test("POST /api/shutdown répond puis déclenche l'arrêt câblé", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const response = await fetch(`${current.baseUrl}/api/shutdown`, { method: "POST" });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
  // L'arrêt est différé pour laisser partir la réponse HTTP.
  expect(await waitFor(() => current!.shutdownCalls() === 1)).toBe(true);
});

test("POST /api/ui-events enregistre les événements valides en 204, puis GET /api/usage les compte", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const at = new Date().toISOString();
  const posted = await postJson("/api/ui-events", {
    events: [
      { at, name: "composer.send", projectId: "p1" },
      { at, name: "project.tab", props: { tab: "tickets" } },
      { at, name: "Nom Invalide" },
    ],
  });
  expect(posted.status).toBe(204);
  expect(await posted.text()).toBe("");
  expect(current.db.query("SELECT name, project_id, props FROM ui_events ORDER BY id").all()).toEqual([
    { name: "composer.send", project_id: "p1", props: null },
    { name: "project.tab", project_id: null, props: '{"tab":"tickets"}' },
  ]);

  const response = await fetch(`${current.baseUrl}/api/usage?days=7`);
  expect(response.status).toBe(200);
  const report = await response.json() as {
    since: string;
    until: string;
    catalog: Array<{ feature: string; area: string; count: number; lastAt: string | null }>;
    events: Array<{ name: string; count: number; lastAt: string }>;
    daily: Array<{ day: string; count: number }>;
    background: unknown[];
  };
  expect(Date.parse(report.since)).toBeLessThan(Date.parse(report.until));
  expect(report.daily).toHaveLength(7);
  expect(report.daily.reduce((sum, day) => sum + day.count, 0)).toBe(2);
  expect(report.catalog.find((entry) => entry.feature === "project.tab.tickets"))
    .toMatchObject({ area: "Projet", count: 1, lastAt: at });
  expect(report.events).toEqual([
    { name: "composer.send", count: 1, lastAt: at },
    { name: "project.tab", count: 1, lastAt: at },
  ]);
  expect(report.background).toEqual([]);
});

test("les routes d'usage refusent un lot qui n'est pas une liste et une période hors de 1 à 180 jours", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  expect((await postJson("/api/ui-events", { events: "nav.home" })).status).toBe(400);
  expect((await postJson("/api/ui-events", {})).status).toBe(400);
  for (const days of ["0", "181", "7.5", "sept"]) {
    expect((await fetch(`${current.baseUrl}/api/usage?days=${days}`)).status).toBe(400);
  }
  const fallback = await fetch(`${current.baseUrl}/api/usage`);
  expect(fallback.status).toBe(200);
  expect(((await fallback.json()) as { daily: unknown[] }).daily).toHaveLength(30);
});

test("claimServer évince un sidecar périmé qui tient le port", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  // Simule un VIEUX sidecar : il tient un port, répond au health check et
  // s'arrête quand on le lui demande — comme le fera tout sidecar à jour.
  let oldSidecar: ReturnType<typeof Bun.serve> | null = null;
  oldSidecar = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url);
      if (pathname === "/api/health") return Response.json({ ok: true });
      if (pathname === "/api/shutdown" && request.method === "POST") {
        setTimeout(() => oldSidecar?.stop(true), 10);
        return Response.json({ ok: true });
      }
      return new Response(null, { status: 404 });
    },
  });
  const contestedPort = oldSidecar.port!;

  const server = await claimServer(
    () => createServer({ ...current!.deps, port: contestedPort }),
    contestedPort,
  );
  try {
    expect(server.port).toBe(contestedPort);
    const health = await fetch(`http://127.0.0.1:${contestedPort}/api/health`);
    expect(await health.json()).toEqual(expect.objectContaining({ ok: true }));
  } finally {
    server.stop(true);
  }
});

test("claimServer échoue lisiblement si le port est tenu par un inconnu", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  // Un process quelconque (pas un sidecar Pupitre : pas de /api/health).
  const stranger = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response(null, { status: 404 }),
  });
  try {
    await expect(
      claimServer(() => createServer({ ...current!.deps, port: stranger.port! }), stranger.port!),
    ).rejects.toThrow(/occupé/);
  } finally {
    stranger.stop(true);
  }
});

async function waitFor(predicate: () => boolean, timeoutMs = 2_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await Bun.sleep(20);
  }
  return predicate();
}

test("health, création et liste des projets, avec 400 pour un path inexistant", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const health = await fetch(`${current.baseUrl}/api/health`);
  expect(health.status).toBe(200);
  expect(await health.json()).toEqual(expect.objectContaining({
    ok: true,
    instance: "dev",
    port: current.server.port,
    pid: process.pid,
    appPid: process.ppid,
  }));

  const activity = await fetch(`${current.baseUrl}/api/activity`);
  expect(activity.status).toBe(200);
  expect(await activity.json()).toEqual({
    busy: false,
    turns: 0,
    subtasks: 0,
    routines: 0,
    debriefs: 0,
    testers: 0,
  });

  const invalid = await postJson("/api/projects", {
    name: "absent",
    path: join(tmpdir(), crypto.randomUUID()),
  });
  expect(invalid.status).toBe(400);

  const project = await createProject(tmpdir());
  const list = await fetch(`${current.baseUrl}/api/projects`);
  expect(list.status).toBe(200);
  expect(await list.json()).toEqual([
    expect.objectContaining({ id: project.id, name: "test", path: tmpdir() }),
  ]);
});

test("API skills : refresh, filtres, détail et favori par projet", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const projectPath = mkdtempSync(join(tmpdir(), "pupitre-server-skills-"));
  writeFileSync(join(projectPath, "AGENTS.md"), "# Consignes API\n\nSkill indexé du projet.\n");
  const project = await createProject(projectPath);

  const refresh = await postJson("/api/skills/refresh", {});
  expect(refresh.status).toBe(200);
  expect(await refresh.json()).toEqual({ count: 1 });

  const list = await fetch(
    `${current.baseUrl}/api/skills?provider=codex&projectId=${project.id}&q=consignes`,
  );
  expect(list.status).toBe(200);
  const skills = await list.json() as Array<{ id: string; favorite: boolean; content_md?: string }>;
  expect(skills).toHaveLength(1);
  expect(skills[0]?.favorite).toBe(false);
  expect(skills[0]?.content_md).toBeUndefined();
  const skillId = skills[0]?.id;
  if (!skillId) throw new Error("skill API absent");

  const favorite = await putJson(
    `/api/projects/${project.id}/skills/${skillId}/favorite`,
    { favorite: true },
  );
  expect(favorite.status).toBe(204);
  const favoriteList = await fetch(
    `${current.baseUrl}/api/skills?favoriteProjectId=${project.id}`,
  );
  expect(favoriteList.status).toBe(200);
  expect(await favoriteList.json()).toEqual([
    expect.objectContaining({ id: skillId, favorite: true }),
  ]);
  const detail = await fetch(
    `${current.baseUrl}/api/skills/${skillId}?projectId=${project.id}`,
  );
  expect(detail.status).toBe(200);
  expect(await detail.json()).toMatchObject({
    id: skillId,
    favorite: true,
    content_md: "# Consignes API\n\nSkill indexé du projet.\n",
  });
  const suggestions = await postJson("/api/skills/suggestions", {
    projectId: project.id,
    text: "applique les consignes du projet",
  });
  expect(suggestions.status).toBe(404);
  const generated = await postJson("/api/skills/generate", {
    projectId: project.id,
    description: "Vérifier les contrats API",
    scope: "global",
  });
  expect(generated.status).toBe(201);
  const generatedSkill = await generated.json() as { id: string; name: string };
  expect(generatedSkill).toMatchObject({
    name: "skill-api",
    provenance: "claude-global",
    project_id: null,
  });

  const workflowResponse = await postJson("/api/workflows", {
    projectId: project.id,
    name: "Vérification API",
    skillId: generatedSkill.id,
    prompt: "Vérifie les routes critiques.",
    presetId: "builtin-quality",
  });
  expect(workflowResponse.status).toBe(201);
  const workflow = await workflowResponse.json() as { id: string };
  const workflowList = await fetch(`${current.baseUrl}/api/projects/${project.id}/workflows`);
  expect(await workflowList.json()).toEqual([
    expect.objectContaining({ id: workflow.id, skill_invocation: "skill-api" }),
  ]);

  const run = await postJson(`/api/workflows/${workflow.id}/run`, {});
  expect(run.status).toBe(201);
  const workflowConversation = await run.json() as { id: string };
  await waitForRunnerIdle(workflowConversation.id);
  const events = await fetch(
    `${current.baseUrl}/api/conversations/${workflowConversation.id}/events`,
  ).then((response) => response.json()) as AppEvent[];
  expect(events[0]).toMatchObject({
    type: "user-message",
    text: "$skill-api\n\nVérifie les routes critiques.",
  });
});

test("expose le graphe Git et un diff entre deux références", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const repo = mkdtempSync(join(tmpdir(), "pupitre-server-git-"));
  runGit(repo, "init", "-q", "-b", "main");
  runGit(repo, "config", "user.email", "api@example.test");
  runGit(repo, "config", "user.name", "API Git");
  writeFileSync(join(repo, "value.txt"), "one\n");
  runGit(repo, "add", ".");
  runGit(repo, "commit", "-qm", "base");
  const base = runGit(repo, "rev-parse", "HEAD");
  writeFileSync(join(repo, "value.txt"), "one\ntwo\n");
  runGit(repo, "commit", "-qam", "head");
  const head = runGit(repo, "rev-parse", "HEAD");
  const project = await createProject(repo);

  const graph = await fetch(`${current.baseUrl}/api/projects/${project.id}/git`);
  expect(graph.status).toBe(200);
  expect(await graph.json()).toMatchObject({
    head,
    currentBranch: "main",
    commits: [expect.objectContaining({ sha: head }), expect.objectContaining({ sha: base })],
  });

  const diff = await fetch(
    `${current.baseUrl}/api/projects/${project.id}/git/diff?base=${base}&head=${head}`,
  );
  expect(diff.status).toBe(200);
  expect(await diff.json()).toMatchObject({ base, head, diff: expect.stringContaining("+two") });

  const invalid = await fetch(
    `${current.baseUrl}/api/projects/${project.id}/git/diff?base=absent&head=HEAD`,
  );
  expect(invalid.status).toBe(400);
});

test("POST /api/quotas/refresh relève les deux providers et rend le snapshot", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const vide = await fetch(`${current.baseUrl}/api/quotas`);
  expect(await vide.json()).toEqual({ claude: null, codex: null, grok: null, reasonix: null });

  const resetsAt = Math.floor(Date.now() / 1000) + 3_600;
  const resetsAtIso = new Date(resetsAt * 1000).toISOString();
  claudeUsageProbe = {
    limits: [
      { kind: "session", percent: 13, resets_at: resetsAtIso, scope: null },
      {
        kind: "weekly_scoped",
        percent: 6,
        resets_at: resetsAtIso,
        scope: { model: { display_name: "Fable" } },
      },
    ],
  };
  codexRateLimitsProbe = {
    primary: { usedPercent: 42, windowDurationMins: 300, resetsAt },
    secondary: null,
  };
  grokUsageProbe = {
    config: {
      currentPeriod: {
        type: "USAGE_PERIOD_TYPE_WEEKLY",
        start: resetsAtIso,
        end: resetsAtIso,
      },
      creditUsagePercent: 25,
    },
  };

  const refreshed = await fetch(`${current.baseUrl}/api/quotas/refresh`, { method: "POST" });
  expect(refreshed.status).toBe(200);

  const snapshot = await refreshed.json() as {
    claude: { windows: { label: string; usedPercent: number | null }[] } | null;
    codex: { windows: { usedPercent: number | null }[] } | null;
    grok: { windows: { usedPercent: number | null }[] } | null;
  };
  // Le relevé OAuth porte de vrais pourcentages, dont une fenêtre par modèle.
  expect(snapshot.claude?.windows).toEqual([
    expect.objectContaining({ label: "five_hour", usedPercent: 13 }),
    expect.objectContaining({ label: "seven_day_fable", usedPercent: 6 }),
  ]);
  expect(snapshot.codex?.windows[0]).toEqual(
    expect.objectContaining({ usedPercent: 42 }),
  );
  expect(snapshot.grok?.windows[0]).toEqual(
    expect.objectContaining({ usedPercent: 25 }),
  );
  expect(claudeProbeCount).toBe(1);

  // La lecture est gratuite : un rafraîchissement explicite relève sans condition.
  await fetch(`${current.baseUrl}/api/quotas/refresh`, { method: "POST" });
  expect(claudeProbeCount).toBe(2);
});

test("POST /api/quotas/auth ouvre l'authentification du provider puis relève les quotas", async () => {
  if (!current) throw new Error("serveur de test non démarré");

  const response = await postJson("/api/quotas/auth", { provider: "claude" });

  expect(response.status).toBe(200);
  expect(authenticatedQuotaProvider).toBe("claude");
  expect(claudeProbeCount).toBe(1);
  expect((await postJson("/api/quotas/auth", { provider: "inconnu" })).status).toBe(400);
});

test("CRUD des presets, intégrés éditables et restaurables, défaut par projet", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const initial = await fetch(`${current.baseUrl}/api/presets`);
  expect(initial.status).toBe(200);
  const builtIns = await initial.json() as Array<{ id: string; name: string }>;
  expect(builtIns.map((preset) => preset.name)).toEqual(["Éco", "Qualité max", "Vitesse"]);

  const created = await postJson("/api/presets", {
    name: "Revue",
    provider: "codex",
    model: "gpt-5.6-sol",
    effort: "high",
    speed: "standard",
    permission_mode: "autonomous",
  });
  expect(created.status).toBe(201);
  const preset = await created.json() as { id: string };

  const updated = await putJson(`/api/presets/${preset.id}`, {
    name: "Revue rapide",
    provider: "codex",
    model: "gpt-5.6-luna",
    effort: "medium",
    speed: "fast",
  });
  expect(updated.status).toBe(200);
  expect(await updated.json()).toEqual(expect.objectContaining({
    name: "Revue rapide",
    permission_mode: null,
  }));

  const invalidPermission = await postJson("/api/presets", {
    name: "Permission invalide",
    provider: "codex",
    model: "gpt-5.6-luna",
    effort: "low",
    speed: "standard",
    permission_mode: "confirm-everything",
  });
  expect(invalidPermission.status).toBe(400);

  const project = await createProject(tmpdir());
  expect(project).toEqual(expect.objectContaining({
    filesystem_scope: "project-and-ai-roots",
  }));
  const fullFilesystem = await putJson(
    `/api/projects/${project.id}/filesystem-scope`,
    { scope: "full-system" },
  );
  expect(fullFilesystem.status).toBe(200);
  expect(await fullFilesystem.json()).toEqual(expect.objectContaining({
    filesystem_scope: "full-system",
  }));
  const projectPermission = await putJson(
    `/api/projects/${project.id}/permission-mode`,
    { permission_mode: "bypassPermissions" },
  );
  expect(projectPermission.status).toBe(200);
  expect(await projectPermission.json()).toEqual(expect.objectContaining({
    permission_mode: "bypassPermissions",
  }));
  expect((await putJson(
    "/api/projects/projet-inconnu/permission-mode",
    { permission_mode: "plan" },
  )).status).toBe(404);
  expect((await putJson(
    `/api/projects/${project.id}/permission-mode`,
    { permission_mode: "confirm-everything" },
  )).status).toBe(400);
  expect((await putJson(
    `/api/projects/${project.id}/permission-mode`,
    { permission_mode: null },
  )).status).toBe(400);
  const configured = await putJson(`/api/projects/${project.id}/launch-config`, {
    slot: "default",
    config: { provider: "codex", model: "gpt-6-luna", effort: "xhigh", speed: "fast" },
  });
  expect(configured.status).toBe(200);
  expect(await configured.json()).toEqual(expect.objectContaining({
    default_launch_config: { provider: "codex", model: "gpt-6-luna", effort: "xhigh", speed: "fast" },
  }));
  const sol61 = await putJson(`/api/projects/${project.id}/launch-config`, {
    slot: "default",
    config: { provider: "codex", model: "gpt-6.1-sol", effort: "high", speed: "standard" },
  });
  expect(sol61.status).toBe(200);
  expect(await sol61.json()).toEqual(expect.objectContaining({
    default_launch_config: { provider: "codex", model: "gpt-6.1-sol", effort: "high", speed: "standard" },
  }));
  expect((await putJson(`/api/projects/${project.id}/launch-config`, {
    slot: "default",
    config: { provider: "codex", model: "gpt-5.6-sol", effort: "high", speed: "standard" },
  })).status).toBe(400);
  expect((await putJson(`/api/projects/${project.id}/launch-config`, {
    slot: "default",
    config: { provider: "codex", model: "gpt-6-sol", effort: "high", speed: "standard" },
  })).status).toBe(400);
  expect((await putJson(`/api/projects/${project.id}/launch-config`, {
    slot: "scout",
    config: { provider: "claude", model: "opus-5.5", effort: "medium", speed: "fast" },
  })).status).toBe(400);
  expect((await putJson(`/api/projects/${project.id}/launch-config`, { slot: "general", config: null })).status).toBe(400);
  const cleared = await putJson(`/api/projects/${project.id}/launch-config`, { slot: "default", config: null });
  expect(await cleared.json()).toEqual(expect.objectContaining({ default_launch_config: null }));

  const editedBuiltIn = await putJson(`/api/presets/${builtIns[0]!.id}`, {
    name: "Éco maison",
    provider: "claude",
    model: "haiku",
    effort: "low",
    speed: null,
  });
  expect(editedBuiltIn.status).toBe(200);
  expect(await editedBuiltIn.json()).toEqual(expect.objectContaining({
    name: "Éco maison",
    model: "haiku",
    built_in: true,
  }));

  const restored = await fetch(
    `${current.baseUrl}/api/presets/${builtIns[0]!.id}/restore`,
    { method: "POST" },
  );
  expect(restored.status).toBe(200);
  expect(await restored.json()).toEqual(expect.objectContaining({
    name: "Éco",
    model: "gpt-6-luna",
  }));

  const undeletable = await fetch(`${current.baseUrl}/api/presets/${builtIns[0]!.id}`, {
    method: "DELETE",
  });
  expect(undeletable.status).toBe(409);

  const deleted = await fetch(`${current.baseUrl}/api/presets/${preset.id}`, {
    method: "DELETE",
  });
  expect(deleted.status).toBe(204);
});

test("la création d'un preset invalide conserve son erreur de validation", async () => {
  const response = await postJson("/api/presets", {
    name: "Invalide",
    provider: "claude",
    model: "fable-5",
    speed: "fast",
  });

  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "vitesse fast indisponible pour claude" });
});

test("persiste les seuils de quota dans settings", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const emptySettings = await fetch(`${current.baseUrl}/api/settings`);
  // `visualFeedbackPaired` est calculé en lecture, pas un réglage persisté.
  expect(await emptySettings.json()).toMatchObject({ visualFeedbackPaired: false });

  const saved = await putJson("/api/settings", {
    quotaThresholds: { lastHour: false, usedPercent: 91 },
  });
  expect(saved.status).toBe(200);
  expect(await saved.json()).toMatchObject({
    integrationTokens: {},
    quotaThresholds: { lastHour: false, usedPercent: 91 },
  });

  const longTask = await putJson("/api/settings", {
    longTaskThresholdSeconds: 45,
  });
  expect(await longTask.json()).toMatchObject({
    integrationTokens: {},
    longTaskThresholdSeconds: 45,
    quotaThresholds: { lastHour: false, usedPercent: 91 },
  });

  const invalid = await putJson("/api/settings", {
    quotaThresholds: { lastHour: true, usedPercent: 101 },
  });
  expect(invalid.status).toBe(400);

  const visibleQuotas = await putJson("/api/settings", {
    quotaVisibleProviders: ["claude", "codex", "claude"],
  });
  expect(await visibleQuotas.json()).toMatchObject({ quotaVisibleProviders: ["claude", "codex"] });
  const unknownProvider = await putJson("/api/settings", { quotaVisibleProviders: ["gemini"] });
  expect(unknownProvider.status).toBe(400);
  const quotaOrder = await putJson("/api/settings", {
    quotaProviderOrder: ["grok", "claude", "grok"],
  });
  expect(await quotaOrder.json()).toMatchObject({ quotaProviderOrder: ["grok", "claude"] });
  const invalidOrder = await putJson("/api/settings", { quotaProviderOrder: "grok" });
  expect(invalidOrder.status).toBe(400);

  const globalFilesystem = await putJson("/api/settings", {
    filesystemScope: "full-system",
  });
  expect(await globalFilesystem.json()).toMatchObject({
    integrationTokens: {},
    filesystemScope: "full-system",
    longTaskThresholdSeconds: 45,
    quotaThresholds: { lastHour: false, usedPercent: 91 },
  });
  const inheritedProject = await createProject(tmpdir());
  expect(inheritedProject).toEqual(expect.objectContaining({
    filesystem_scope: "full-system",
  }));

  await putJson("/api/settings", { filesystemScope: "project-and-ai-roots" });
});

test("la relecture accepte GPT-6.1 Sol high et refuse l'ancien Sol", async () => {
  const config = { provider: "codex", model: "gpt-6.1-sol", effort: "high", speed: "standard" };
  const saved = await putJson("/api/settings", { ticketAuditConfig: config });
  expect(saved.status).toBe(200);
  expect(await saved.json()).toMatchObject({ ticketAuditConfig: config });

  const retired = await putJson("/api/settings", {
    ticketAuditConfig: { ...config, model: "gpt-6-sol" },
  });
  expect(retired.status).toBe(400);
});

test("sauvegarder un token relance immédiatement le refresh des intégrations", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  let refreshCalls = 0;
  current.deps.integrationsRefresher.refreshAll = async () => {
    refreshCalls += 1;
  };

  const response = await putJson("/api/settings", {
    integrationTokens: { clickup: "pk_test" },
  });

  expect(response.status).toBe(200);
  expect(refreshCalls).toBe(1);
});

test("les groupes de projets se créent, rattachent un projet et se dissolvent par l'API", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const first = await createProject(mkdtempSync(join(tmpdir(), "pupitre-group-a-")));
  const second = await createProject(mkdtempSync(join(tmpdir(), "pupitre-group-b-")));
  const created = await postJson("/api/project-groups", { name: "MMVD", projectIds: [first.id] });
  expect(created.status).toBe(201);
  const group = await created.json() as { id: string; name: string };
  expect(group.name).toBe("MMVD");

  const joined = await fetch(`${current.baseUrl}/api/projects/${second.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ groupId: group.id }) });
  expect(await joined.json()).toMatchObject({ group_id: group.id });
  const unknown = await fetch(`${current.baseUrl}/api/projects/${second.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ groupId: "inconnu" }) });
  expect(unknown.status).toBe(404);

  const renamed = await fetch(`${current.baseUrl}/api/project-groups/${group.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Étude MMVD" }) });
  expect(await renamed.json()).toMatchObject({ name: "Étude MMVD" });
  expect(await (await fetch(`${current.baseUrl}/api/project-groups`)).json()).toEqual([expect.objectContaining({ id: group.id })]);

  expect((await fetch(`${current.baseUrl}/api/project-groups/${group.id}`, { method: "DELETE" })).status).toBe(200);
  const projects = await (await fetch(`${current.baseUrl}/api/projects`)).json() as Array<{ id: string; group_id: string | null }>;
  expect(projects.filter((project) => project.id === first.id || project.id === second.id).map((project) => project.group_id)).toEqual([null, null]);
});

test("l'adresse Google Agenda s'enregistre en HTTPS et n'est jamais renvoyée", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  current.deps.integrationsRefresher.refreshAll = async () => {};
  const refused = await putJson("/api/settings", { integrationTokens: { googleCalendar: "pas une adresse" } });
  expect(refused.status).toBe(400);

  const saved = await putJson("/api/settings", {
    integrationTokens: { googleCalendar: "webcal://calendar.google.com/calendar/ical/x/private-y/basic.ics" },
  });
  expect(saved.status).toBe(200);
  expect((await saved.json() as { integrationTokens: Record<string, unknown> }).integrationTokens.googleCalendar).toBe(true);
  expect(current.deps.settings.get<Record<string, string>>("integrationTokens")?.googleCalendar)
    .toBe("https://calendar.google.com/calendar/ical/x/private-y/basic.ics");

  await putJson("/api/settings", { integrationTokens: { googleCalendar: null } });
});

test("CRUD et exécution immédiate d'une routine avec notification", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const project = await createProject(tmpdir());
  const created = await postJson("/api/routines", {
    projectId: project.id,
    name: "Routine API",
    schedule: "* * * * *",
    workflowId: null,
    prompt: "Exécute la routine.",
    presetId: null,
    provider: "claude",
    model: "haiku",
    effort: "low",
    speed: null,
    enabled: true,
  });
  expect(created.status).toBe(201);
  const routine = await created.json() as { id: string };
  const list = await fetch(`${current.baseUrl}/api/routines?projectId=${project.id}`);
  expect(await list.json()).toEqual([
    expect.objectContaining({ id: routine.id, next_run_at: expect.any(String) }),
  ]);

  const run = await postJson(`/api/routines/${routine.id}/run`, {});
  expect(run.status).toBe(201);
  const startedRun = await run.json() as { conversation_id: string; status: string };
  expect(startedRun).toMatchObject({ status: "running", conversation_id: expect.any(String) });
  await waitForRunnerIdle(startedRun.conversation_id);
  let notifications: unknown[] = [];
  const deadline = Date.now() + 3_000;
  while (notifications.length === 0 && Date.now() < deadline) {
    notifications = await (await fetch(`${current.baseUrl}/api/notifications?after=0`)).json() as unknown[];
    if (notifications.length === 0) await Bun.sleep(20);
  }
  expect(notifications).toEqual([
    expect.objectContaining({ kind: "routine", conversation_id: expect.any(String) }),
  ]);
  const cursor = await fetch(`${current.baseUrl}/api/notifications/cursor`);
  expect(await cursor.json()).toEqual({ cursor: 1 });
});

test("Fleet expose et diffuse les runs actifs", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const project = await createProject(tmpdir());
  const conversations = new ConversationStore(current.db);
  const conversation = conversations.create({
    projectId: project.id,
    provider: "claude",
    model: "haiku",
    firstMessage: "BLOQUE Fleet",
  });
  const run = current.runner.runTurn(conversation.id, "BLOQUE Fleet", []);

  const response = await fetch(`${current.baseUrl}/api/fleet`);
  expect(await response.json()).toEqual([
    expect.objectContaining({ kind: "turn", conversationId: conversation.id }),
  ]);

  const snapshot = await new Promise<Array<{ conversationId: string }>>((resolve, reject) => {
    const socket = new WebSocket(`${current!.baseUrl.replace("http", "ws")}/ws?channel=fleet`);
    const timeout = setTimeout(() => reject(new Error("timeout Fleet WS")), 2_000);
    socket.addEventListener("message", (message) => {
      clearTimeout(timeout);
      socket.close();
      resolve(JSON.parse(String(message.data)));
    });
    socket.addEventListener("error", reject);
  });
  expect(snapshot).toEqual([
    expect.objectContaining({ conversationId: conversation.id, lastEvent: expect.any(String) }),
  ]);

  expect(await current.runner.cancelTurn(conversation.id)).toBe(true);
  await run;
});

test("recherche les titres et messages par projet", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const project = await createProject(tmpdir());
  const conversations = new ConversationStore(current.db);
  const conversation = conversations.create({
    projectId: project.id,
    provider: "codex",
    model: "gpt-5.6-luna",
    firstMessage: "Diagnostic volcanique",
  });
  conversations.appendEvent(conversation.id, {
    type: "text-final",
    text: "Le basalte confirme l'hypothèse.",
  });

  const response = await fetch(
    `${current.baseUrl}/api/search?q=basalte&projectId=${project.id}`,
  );
  expect(await response.json()).toEqual([
    expect.objectContaining({ kind: "event", conversationId: conversation.id }),
  ]);
});

test("les routes partagées avec l'instance jumelle restent en lecture et rendent les pièces jointes", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const project = await createProject(tmpdir());
  const conversations = new ConversationStore(current.db);
  const conversation = conversations.create({
    projectId: project.id,
    provider: "claude",
    model: "sonnet-5.5",
    firstMessage: "Abri à vélos",
  });
  const photo = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const upload = await fetch(`${current.baseUrl}/api/media`, {
    method: "POST",
    headers: { "content-type": "image/jpeg", "x-file-name": "velos.jpg" },
    body: photo,
  });
  const { name } = await upload.json() as { name: string };
  conversations.appendEvent(conversation.id, {
    type: "user-message",
    text: "Voici les vélos",
    images: [name],
    attachments: [{ name, originalName: "velos.jpg", mimeType: "image/jpeg", size: photo.length }],
  });

  const references = await fetch(`${current.baseUrl}/api/peer/conversation-references?q=Abri`);
  expect(await references.json()).toEqual([expect.objectContaining({ id: conversation.id })]);

  const brief = await fetch(`${current.baseUrl}/api/peer/conversations/${conversation.id}/brief?source=autre`);
  expect(brief.status).toBe(200);
  for (let index = 0; index < 12; index += 1) {
    conversations.appendEvent(conversation.id, { type: "text-final", text: `Étape ${index}` });
  }
  const read = await brief.json() as { images: unknown[] };
  expect(read.images).toEqual([{ name, label: "velos.jpg" }]);
  const later = await fetch(`${current.baseUrl}/api/peer/conversations/${conversation.id}/brief`);
  const { exchanges, images } = await later.json() as { exchanges: Array<{ text: string }>; images: unknown[] };
  expect(exchanges.map((exchange) => exchange.text)).not.toContain("Voici les vélos");
  expect(images).toEqual([{ name, label: "velos.jpg" }]);

  const image = await fetch(`${current.baseUrl}/api/peer/conversations/${conversation.id}/media/${name}`);
  expect(image.status).toBe(200);
  expect(image.headers.get("content-type")).toBe("image/jpeg");
  expect(new Uint8Array(await image.arrayBuffer())).toEqual(photo);
  const other = conversations.create({ projectId: project.id, provider: "claude", model: "sonnet-5.5", firstMessage: "Autre" });
  expect((await fetch(`${current.baseUrl}/api/peer/conversations/${other.id}/media/${name}`)).status).toBe(404);
  expect((await fetch(`${current.baseUrl}/api/peer/conversations/${conversation.id}/media/..%2Fpupitre.db`)).status).toBe(404);
  expect((await fetch(`${current.baseUrl}/api/peer/media/${name}`)).status).toBe(404);

  const document = await fetch(`${current.baseUrl}/api/peer/conversations/${conversation.id}/discussion-document`);
  expect((await document.json() as { contentMd: string }).contentMd).toContain("- velos.jpg");

  expect((await fetch(`${current.baseUrl}/api/peer/settings`)).status).toBe(404);
  expect((await fetch(`${current.baseUrl}/api/peer/conversations/${conversation.id}/events`)).status).toBe(404);
  const write = await fetch(`${current.baseUrl}/api/peer/conversation-references`, { method: "POST", body: "{}" });
  expect(write.status).toBe(404);
});

test("l'instance jumelle se configure, relaie ses lectures et se signale injoignable", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  expect((await fetch(`${current.baseUrl}/api/remote/info`)).status).toBe(404);
  expect((await putJson("/api/settings", { peerInstance: { url: "ftp://vps", label: "VPS" } })).status).toBe(400);
  expect((await putJson("/api/settings", { peerInstance: { url: "https://u:p@vps.example", label: "VPS" } })).status).toBe(400);

  const requested: string[] = [];
  const peer = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const url = new URL(request.url);
      requested.push(`${url.pathname}${url.search}`);
      if (url.pathname === "/api/peer/conversation-references") {
        return Response.json([{ id: "conv-vps", title: "Abri à vélos", project_name: "Maison", updated_at: "2026-12-07" }]);
      }
      if (url.pathname === "/api/peer/conversations/conv-vps/media/photo.png") {
        return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), { headers: { "content-type": "image/png" } });
      }
      return Response.json({ error: "conversation inconnue" }, { status: 404 });
    },
  });
  try {
    const saved = await putJson("/api/settings", { peerInstance: { url: `http://127.0.0.1:${peer.port}/`, label: "le Pupitre du VPS" } });
    expect(saved.status).toBe(200);
    expect((await (await fetch(`${current.baseUrl}/api/settings`)).json() as Record<string, unknown>).peerInstance)
      .toEqual({ url: `http://127.0.0.1:${peer.port}`, label: "le Pupitre du VPS" });

    expect(await (await fetch(`${current.baseUrl}/api/remote/info`)).json()).toEqual({ label: "le Pupitre du VPS" });
    const found = await fetch(`${current.baseUrl}/api/remote/conversation-references?q=Abri&limit=8`);
    expect(await found.json()).toEqual([expect.objectContaining({ id: "conv-vps" })]);
    expect((await fetch(`${current.baseUrl}/api/remote/conversations/inconnue/brief`)).status).toBe(404);
    const photo = await fetch(`${current.baseUrl}/api/remote/conversations/conv-vps/media/photo.png`);
    expect(photo.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await photo.arrayBuffer())).toEqual(new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    expect((await fetch(`${current.baseUrl}/api/remote/conversations/conv-vps/media/absente.png`)).status).toBe(404);
    expect((await fetch(`${current.baseUrl}/api/remote/settings`)).status).toBe(404);
    expect(requested).toEqual([
      "/api/peer/conversation-references?q=Abri&limit=8",
      "/api/peer/conversations/inconnue/brief",
      "/api/peer/conversations/conv-vps/media/photo.png",
      "/api/peer/conversations/conv-vps/media/absente.png",
    ]);
  } finally {
    peer.stop(true);
  }

  const offline = await fetch(`${current.baseUrl}/api/remote/conversation-references?q=Abri`);
  expect(offline.status).toBe(502);
  expect((await offline.json() as { error: string }).error).toContain("le Pupitre du VPS injoignable");

  expect((await putJson("/api/settings", { peerInstance: null })).status).toBe(200);
  expect((await fetch(`${current.baseUrl}/api/remote/info`)).status).toBe(404);
});

test("rejette les Origin distants et accepte localhost, Tauri ou l'absence d'Origin", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const evil = await fetch(`${current.baseUrl}/api/health`, {
    headers: { Origin: "https://evil.com" },
  });
  expect(evil.status).toBe(403);

  const localhost = await fetch(`${current.baseUrl}/api/health`, {
    headers: { Origin: "http://localhost:5173" },
  });
  expect(localhost.status).toBe(200);

  const tauri = await fetch(`${current.baseUrl}/api/health`, {
    headers: { Origin: "tauri://localhost" },
  });
  expect(tauri.status).toBe(200);
  expect(tauri.headers.get("access-control-allow-origin")).toBe("tauri://localhost");

  const preflight = await fetch(`${current.baseUrl}/api/conversations`, {
    method: "OPTIONS",
    headers: {
      Origin: "tauri://localhost",
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "content-type",
    },
  });
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get("access-control-allow-methods")).toContain("POST");

  const noOrigin = await fetch(`${current.baseUrl}/api/health`);
  expect(noOrigin.status).toBe(200);
});

test("une conversation termine en live via WS et son replay commence par user-message", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const project = await createProject(tmpdir());
  const created = await postJson("/api/conversations", {
    projectId: project.id,
    provider: "claude",
    model: "haiku",
    message: "ATTENDS_WS",
  });
  expect(created.status).toBe(201);
  const conversation = await created.json() as { id: string };

  const wsUrl = `${current.baseUrl.replace("http", "ws")}/ws?conversation=${conversation.id}`;
  const waiter = webSocketEventWaiter(
    wsUrl,
    (event) => event.type === "status" && event.state === "done",
  );
  const done = await waiter.event;
  expect(done).toMatchObject({ type: "status", state: "done" });

  const replay = await fetch(
    `${current.baseUrl}/api/conversations/${conversation.id}/events`,
  );
  expect(replay.status).toBe(200);
  const stored = await replay.json() as StoredEvent[];
  expect(stored.length).toBeGreaterThan(1);
  expect(stored[0]).toMatchObject({
    type: "user-message",
    text: "ATTENDS_WS",
    images: [],
  });

  const conversations = await fetch(
    `${current.baseUrl}/api/projects/${project.id}/conversations`,
  );
  expect(await conversations.json()).toEqual([
    expect.objectContaining({ id: conversation.id, project_id: project.id }),
  ]);
  expect((await postJson(`/api/projects/${project.id}/pin`, { pinned: true })).status)
    .toBe(204);
  expect((await postJson(`/api/conversations/${conversation.id}/pin`, { pinned: true })).status)
    .toBe(204);
});

test("les événements WS gardent des ids croissants après compaction du replay", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const project = await createProject(tmpdir());
  const created = await postJson("/api/conversations", {
    projectId: project.id,
    provider: "claude",
    model: "haiku",
    message: "ATTENDS_WS",
  });
  const conversation = await created.json() as { id: string };

  const wsUrl = `${current.baseUrl.replace("http", "ws")}/ws?conversation=${conversation.id}`;
  const live = await collectWebSocketEvents(
    wsUrl,
    (event) => event.type === "status" && event.state === "done",
  );

  const replay = await fetch(
    `${current.baseUrl}/api/conversations/${conversation.id}/events`,
  );
  const stored = await replay.json() as StoredEvent[];

  expect(live.length).toBeGreaterThan(0);
  for (const [index, event] of live.entries()) {
    expect(typeof event.id).toBe("number");
    if (index > 0) expect(event.id).toBeGreaterThan(live[index - 1]!.id);
    // Les text-delta et reasoning-delta restent fins en WS puis sont compactés en
    // DB après le tour. Tous les autres événements conservent leur ligne et leur id.
    if (event.type !== "text-delta" && event.type !== "reasoning-delta" && event.type !== "rate-limit") {
      expect(stored.find((candidate) => candidate.id === event.id)).toEqual(event);
    }
  }
  const storedIds = stored.map((event) => event.id);
  expect(storedIds).toEqual([...storedIds].sort((a, b) => a - b));
});

test("création avec effort le persiste et l'expose dans les listes", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const project = await createProject(tmpdir());
  const created = await postJson("/api/conversations", {
    projectId: project.id,
    provider: "claude",
    model: "haiku",
    effort: "xhigh",
    message: "effort persisté",
  });

  expect(created.status).toBe(201);
  const conversation = await created.json() as { id: string; effort: string | null };
  expect(conversation.effort).toBe("xhigh");
  await waitForRunnerIdle(conversation.id);

  const response = await fetch(
    `${current.baseUrl}/api/projects/${project.id}/conversations`,
  );
  expect(await response.json()).toEqual([
    expect.objectContaining({ id: conversation.id, effort: "xhigh" }),
  ]);
});

test("rejette avec 400 les efforts invalides pour chaque provider", async () => {
  const project = await createProject(tmpdir());
  const invalidClaude = await postJson("/api/conversations", {
    projectId: project.id,
    provider: "claude",
    model: "haiku",
    effort: "ultra",
    message: "invalide claude",
  });
  const invalidCodex = await postJson("/api/conversations", {
    projectId: project.id,
    provider: "codex",
    model: "gpt-5.6-sol",
    effort: "max",
    message: "invalide codex",
  });

  expect(invalidClaude.status).toBe(400);
  expect(invalidCodex.status).toBe(400);
});

test("création Codex avec vitesse fast la persiste et l'expose", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const project = await createProject(tmpdir());
  const standard = await postJson("/api/conversations", {
    projectId: project.id,
    provider: "codex",
    model: "gpt-5.6-sol",
    speed: "standard",
    message: "réponse standard",
  });
  expect(standard.status).toBe(201);
  const standardConversation = await standard.json() as {
    id: string;
    speed: string | null;
  };
  expect(standardConversation.speed).toBe("standard");
  await waitForRunnerIdle(standardConversation.id);

  const created = await postJson("/api/conversations", {
    projectId: project.id,
    provider: "codex",
    model: "gpt-5.6-sol",
    speed: "fast",
    message: "réponse rapide",
  });

  expect(created.status).toBe(201);
  const conversation = await created.json() as { id: string; speed: string | null };
  expect(conversation.speed).toBe("fast");
  await waitForRunnerIdle(conversation.id);

  const response = await fetch(
    `${current.baseUrl}/api/projects/${project.id}/conversations`,
  );
  expect(await response.json()).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: conversation.id, speed: "fast" }),
    expect.objectContaining({ id: standardConversation.id, speed: "standard" }),
  ]));
});

test("rejette avec 400 une vitesse invalide et fast pour Claude", async () => {
  const project = await createProject(tmpdir());
  const invalidSpeed = await postJson("/api/conversations", {
    projectId: project.id,
    provider: "codex",
    model: "gpt-5.6-sol",
    speed: "turbo",
    message: "vitesse invalide",
  });
  const fastClaude = await postJson("/api/conversations", {
    projectId: project.id,
    provider: "claude",
    model: "haiku",
    speed: "fast",
    message: "fast indisponible",
  });

  expect(invalidSpeed.status).toBe(400);
  expect(fastClaude.status).toBe(400);
});

test("change de modèle dans le même provider et le tour suivant l'utilise", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const project = await createProject(tmpdir());
  const created = await postJson("/api/conversations", {
    projectId: project.id,
    provider: "claude",
    model: "haiku",
    effort: "low",
    message: "premier tour",
  });
  const conversation = await created.json() as { id: string };
  await waitForRunnerIdle(conversation.id);
  current.db.query("UPDATE conversations SET ticket_instruction = ? WHERE id = ?")
    .run("Respecter le brief du tableau de bord", conversation.id);
  current.deps.conversations.appendEvent(conversation.id, {
    type: "user-message", text: "Voici la capture", images: ["capture.png"],
    attachments: [{ name: "rapport.pdf", originalName: "Rapport final.pdf", mimeType: "application/pdf", size: 42 }],
  });
  current.deps.conversations.appendEvent(conversation.id, {
    type: "tool-end", toolId: "secret-tool", output: "sortie technique à exclure", images: [],
  });
  const discussionResponse = await fetch(`${current.baseUrl}/api/conversations/${conversation.id}/discussion-document`);
  expect(discussionResponse.status).toBe(200);
  const discussion = await discussionResponse.json() as { filename: string; contentMd: string };
  expect(discussion.contentMd).toContain("Respecter le brief du tableau de bord");
  expect(discussion.contentMd).not.toContain("sortie technique à exclure");
  const argsFile = join(tmpdir(), `pupitre-switch-${crypto.randomUUID()}`);

  process.env.FAKE_CLAUDE_ARGS_FILE = argsFile;
  const switched = await putJson(`/api/conversations/${conversation.id}/model`, {
    provider: "claude",
    model: "sonnet",
    effort: "high",
    speed: null,
  });
  expect(switched.status).toBe(200);
  expect(await switched.json()).toEqual({
    conversation: expect.objectContaining({ model: "sonnet", effort: "high" }),
    estimatedReingestionTokens: expect.any(Number),
  });

  expect((await postJson(`/api/conversations/${conversation.id}/messages`, {
    message: "après switch",
  })).status).toBe(202);
  await waitForRunnerIdle(conversation.id);
  expect(readFileSync(argsFile, "utf8")).toContain("--model sonnet");
});

test("handoff cross-provider résume, crée et seed une conversation liée", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  process.env.PUPITRE_CODEX_MODE = "exec";
  const project = await createProject(tmpdir());
  const created = await postJson("/api/conversations", {
    projectId: project.id,
    provider: "claude",
    model: "haiku",
    message: "construis la feature",
  });
  const source = await created.json() as { id: string };
  await waitForRunnerIdle(source.id);

  const response = await postJson(`/api/conversations/${source.id}/handoff`, {
    provider: "codex",
    model: "gpt-5.6-luna",
    effort: "low",
    speed: "fast",
  });
  expect(response.status).toBe(201);
  const continuation = await response.json() as {
    id: string;
    continued_from: string;
    provider: string;
    handoff_pending: boolean;
  };
  expect(continuation).toMatchObject({
    continued_from: source.id,
    provider: "codex",
    handoff_pending: false,
  });

  const events = await fetch(
    `${current.baseUrl}/api/conversations/${continuation.id}/events`,
  ).then((result) => result.json()) as StoredEvent[];
  expect(events[0]).toMatchObject({
    type: "user-message",
    text: expect.stringContaining("## Décisions et pourquoi"),
  });
  expect(events.at(-1)).toMatchObject({ type: "status", state: "done" });

  const sourceEvents = await fetch(
    `${current.baseUrl}/api/conversations/${source.id}/events`,
  ).then((result) => result.json()) as StoredEvent[];
  expect(sourceEvents.at(-1)).toMatchObject({ type: "debrief-ref" });

  const list = await fetch(
    `${current.baseUrl}/api/projects/${project.id}/conversations`,
  ).then((result) => result.json()) as Array<{ id: string; continued_from: string | null }>;
  expect(list).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: continuation.id, continued_from: source.id }),
  ]));
});

test("un handoff dont le provider cible échoue ne conserve pas de continuation", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const project = await createProject(tmpdir());
  const created = await postJson("/api/conversations", {
    projectId: project.id,
    provider: "claude",
    model: "haiku",
    message: "source stable",
  });
  const source = await created.json() as { id: string };
  await waitForRunnerIdle(source.id);
  process.env.PUPITRE_CODEX_MODE = "exec";
  process.env.PUPITRE_CODEX_BIN = join(tmpdir(), `codex-absent-${crypto.randomUUID()}`);
  let cancelledContinuationId: string | null = null;
  const cancelByConversation = current.subtasks.cancelByConversation.bind(current.subtasks);
  current.subtasks.cancelByConversation = async (conversationId) => {
    cancelledContinuationId = conversationId;
    return cancelByConversation(conversationId);
  };

  const response = await postJson(`/api/conversations/${source.id}/handoff`, {
    provider: "codex",
    model: "gpt-5.6-luna",
    effort: "low",
  });

  expect(response.status).toBe(502);
  expect(cancelledContinuationId).not.toBeNull();
  expect(cancelledContinuationId).not.toBe(source.id);
  expect(new ConversationStore(current.db).listByProject(project.id)).toEqual([
    expect.objectContaining({ id: source.id }),
  ]);
});

test("une continuation en cours de nettoyage refuse un nouveau message", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const project = await createProject(tmpdir());
  const created = await postJson("/api/conversations", {
    projectId: project.id,
    provider: "claude",
    model: "haiku",
    message: "source stable",
  });
  const source = await created.json() as { id: string };
  await waitForRunnerIdle(source.id);
  process.env.PUPITRE_CODEX_MODE = "exec";
  process.env.PUPITRE_CODEX_BIN = join(tmpdir(), `codex-absent-${crypto.randomUUID()}`);
  // Le nettoyage d'une continuation ratée relâche le verrou d'activité avant de
  // supprimer la ligne : on tire dans cette fenêtre exacte.
  let concurrentStatus = 0;
  const cancelByConversation = current.subtasks.cancelByConversation.bind(current.subtasks);
  current.subtasks.cancelByConversation = async (conversationId) => {
    const concurrent = await postJson(`/api/conversations/${conversationId}/messages`, {
      message: "message envoyé pendant le nettoyage",
    });
    concurrentStatus = concurrent.status;
    return cancelByConversation(conversationId);
  };

  const response = await postJson(`/api/conversations/${source.id}/handoff`, {
    provider: "codex",
    model: "gpt-5.6-luna",
    effort: "low",
  });

  expect(response.status).toBe(502);
  expect(concurrentStatus).toBe(409);
  expect(new ConversationStore(current.db).listByProject(project.id)).toEqual([
    expect.objectContaining({ id: source.id }),
  ]);
});

test("POST debrief versionne le bilan, le diffuse et l'expose en lecture", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const project = await createProject(tmpdir());
  const created = await postJson("/api/conversations", {
    projectId: project.id,
    provider: "claude",
    model: "sonnet",
    effort: "high",
    message: "Décidons de rester local-first",
    images: [],
  });
  expect(created.status).toBe(201);
  const conversation = await created.json() as { id: string };
  await waitForRunnerIdle(conversation.id);
  const wsWaiter = webSocketEventWaiter(
    `ws://127.0.0.1:${current.server.port}/ws?conversation=${conversation.id}`,
    (event) => event.type === "debrief-ref",
  );
  await wsWaiter.opened;

  const response = await postJson(`/api/conversations/${conversation.id}/debrief`, {});

  expect(response.status).toBe(201);
  const debrief = await response.json() as { id: string; content_md: string };
  expect(debrief.content_md).toContain("## Décisions et pourquoi");
  expect(await wsWaiter.event).toEqual(expect.objectContaining({
    type: "debrief-ref",
    debriefId: debrief.id,
  }));
  const versions = await fetch(
    `${current.baseUrl}/api/conversations/${conversation.id}/debriefs`,
  );
  expect(await versions.json()).toEqual([expect.objectContaining({ id: debrief.id })]);
  const detail = await fetch(`${current.baseUrl}/api/debriefs/${debrief.id}`);
  expect(await detail.json()).toEqual(expect.objectContaining({ id: debrief.id }));

  const duplicate = await postJson(`/api/conversations/${conversation.id}/debrief`, {});
  expect(duplicate.status).toBe(409);
});

test("Résumé session reste court et le handoff expose un document réutilisable", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const project = await createProject(tmpdir());
  const created = await postJson("/api/conversations", {
    projectId: project.id,
    provider: "claude",
    model: "sonnet",
    effort: "high",
    message: "Implémentons le parcours de passation",
    images: [],
  });
  const conversation = await created.json() as { id: string };
  await waitForRunnerIdle(conversation.id);

  const summaryResponse = await postJson(
    `/api/conversations/${conversation.id}/session-summary`,
    {},
  );
  expect(summaryResponse.status).toBe(201);
  const summary = await summaryResponse.json() as { content_md: string; review?: unknown };
  expect(summary.content_md).toContain("## Implémenté");
  expect(summary.content_md).not.toContain("## Décisions et pourquoi");
  expect(summary.review).toBeUndefined();

  const documentResponse = await postJson(
    `/api/conversations/${conversation.id}/handoff-document`,
    {},
  );
  expect(documentResponse.status).toBe(201);
  const document = await documentResponse.json() as {
    filename: string;
    contentMd: string;
  };
  expect(document.filename).toMatch(/^handoff-/);
  expect(document.contentMd).toContain("# Handoff");
  expect(document.contentMd).toContain("## Débrief de passation");

});

test("une conversation créée depuis un handoff reprend le worktree de sa source et la cite", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const repo = mkdtempSync(join(tmpdir(), "pupitre-continuation-"));
  cleanups.push(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...args: string[]): void => {
    const result = Bun.spawnSync(["git", ...args], { cwd: repo });
    if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  };
  git("init", "-q", "-b", "main");
  git("config", "user.email", "git@example.test");
  git("config", "user.name", "Git Fixture");
  writeFileSync(join(repo, "README.md"), "base\n");
  git("add", "README.md");
  git("commit", "-qm", "socle");
  const project = await createProject(repo);
  const source = await (await postJson("/api/conversations", {
    projectId: project.id, provider: "claude", model: "haiku", message: "source", branch: "feature/handoff",
  })).json() as { id: string; worktree_path: string; created_on_branch: string | null };
  await waitForRunnerIdle(source.id);

  const inherited = await postJson("/api/conversations", {
    projectId: project.id, provider: "claude", model: "haiku", message: "suite", continuedFrom: source.id,
  });
  expect(inherited.status).toBe(201);
  const continuation = await inherited.json() as { id: string };
  await waitForRunnerIdle(continuation.id);
  expect(continuation).toEqual(expect.objectContaining({
    continued_from: source.id,
    worktree_path: source.worktree_path,
    worktree_paths: [source.worktree_path],
    created_on_branch: source.created_on_branch,
  }));

  const elsewhere = await (await postJson("/api/conversations", {
    projectId: project.id, provider: "claude", model: "haiku", message: "ailleurs", continuedFrom: source.id, branch: "autre",
  })).json() as { id: string; continued_from: string; worktree_path: string };
  await waitForRunnerIdle(elsewhere.id);
  expect(elsewhere.continued_from).toBe(source.id);
  expect(elsewhere.worktree_path).not.toBe(source.worktree_path);
});

test("@continue fait rédiger le brief dans la source, puis ouvre la suite avec ce brief", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const project = await createProject(tmpdir());
  const source = await (await postJson("/api/conversations", {
    projectId: project.id, provider: "claude", model: "haiku", message: "source",
  })).json() as { id: string; title: string };
  await waitForRunnerIdle(source.id);

  const navigation: Array<Record<string, unknown>> = [];
  const socket = new WebSocket(`${current.baseUrl.replace("http", "ws")}/ws?channel=navigation`);
  cleanups.push(() => socket.close());
  socket.addEventListener("message", (message) => navigation.push(JSON.parse(String(message.data))));
  await new Promise((resolve) => socket.addEventListener("open", resolve));

  const stdinFile = join(mkdtempSync(join(tmpdir(), "pupitre-continue-")), "stdin.jsonl");
  process.env.FAKE_CLAUDE_STDIN_FILE = stdinFile;
  cleanups.push(() => { delete process.env.FAKE_CLAUDE_STDIN_FILE; });
  const started = await postJson(`/api/conversations/${source.id}/continue`, { instruction: "fais le bilan et exécute" });
  expect(started.status).toBe(202);
  const busy = await postJson(`/api/conversations/${source.id}/continue`, { instruction: "encore" });
  expect(busy.status).toBe(409);

  expect(await waitFor(() => navigation.length === 1, 3_000)).toBe(true);
  const continuation = current.deps.conversations.listByProject(project.id)
    .find((conversation) => conversation.continued_from === source.id);
  expect(continuation).toBeDefined();
  expect(navigation[0]).toEqual({
    type: "open-conversation",
    projectId: project.id,
    conversationId: continuation!.id,
    fromConversationId: source.id,
  });

  const sourceMessages = current.deps.conversations.listEvents(source.id)
    .filter((event) => event.type === "user-message");
  expect(sourceMessages.at(-1)).toEqual(expect.objectContaining({ text: "@continue fais le bilan et exécute" }));

  const briefPrompt = readFileSync(stdinFile, "utf8").split("\n")[0]!;
  expect(briefPrompt).toContain("[Passation — @continue]");
  expect(briefPrompt).toContain("« fais le bilan et exécute »");

  const seed = await waitForPersistedEvent(continuation!.id, (event) => event.type === "user-message");
  const text = (seed as { text: string }).text;
  expect(text).toContain(`(id : ${source.id})`);
  expect(text).toContain("Le dossier courant est vide (aucun fichier ni sous-dossier).");
  expect(text.endsWith("[Demande de l'utilisateur]\nfais le bilan et exécute")).toBe(true);
  await waitForRunnerIdle(continuation!.id);
});

test("@continue envoyé pendant un tour attend sa fin, puis transmet les pièces jointes à la suite", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const project = await createProject(tmpdir());
  const upload = await fetch(`${current.baseUrl}/api/media`, {
    method: "POST",
    headers: { "content-type": "image/png" },
    body: new Uint8Array([0, 137, 80, 78, 71, 255]),
  });
  const { name } = await upload.json() as { name: string };
  const source = await (await postJson("/api/conversations", {
    projectId: project.id, provider: "claude", model: "haiku", message: "DECONNECTE_WS",
  })).json() as { id: string };
  expect(current.runner.isRunning(source.id)).toBe(true);

  const queued = await postJson(`/api/conversations/${source.id}/continue`, { instruction: "reprends", images: [name] });
  expect(queued.status).toBe(202);
  expect(await queued.json()).toEqual({ delivery: "queued" });
  const duplicate = await postJson(`/api/conversations/${source.id}/continue`, { instruction: "doublon" });
  expect(duplicate.status).toBe(409);

  expect(await waitFor(() => current!.deps.conversations.listByProject(project.id)
    .some((conversation) => conversation.continued_from === source.id), 15_000)).toBe(true);
  const continuation = current.deps.conversations.listByProject(project.id)
    .find((conversation) => conversation.continued_from === source.id)!;

  const events = current.deps.conversations.listEvents(source.id);
  const firstDone = events.findIndex((event) => event.type === "status" && event.state === "done");
  const continueAt = events.findIndex((event) => event.type === "user-message" && event.text.startsWith("@continue"));
  expect(firstDone).toBeGreaterThan(-1);
  expect(continueAt).toBeGreaterThan(firstDone);
  expect(events[continueAt]).toEqual(expect.objectContaining({ text: "@continue reprends", images: [name] }));

  const seed = await waitForPersistedEvent(continuation.id, (event) => event.type === "user-message");
  expect((seed as { images: string[] }).images).toEqual([name]);
  await waitForRunnerIdle(continuation.id);
}, 30_000);

test("le changelog projet se consulte et se déclenche sans créer de conversation", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const project = await createProject(tmpdir());
  const before = current.deps.conversations.listByProject(project.id).length;

  const refresh = await postJson(`/api/projects/${project.id}/changelog/refresh`, {});
  expect(refresh.status).toBe(202);
  expect(await refresh.json()).toEqual(expect.objectContaining({ status: "running" }));

  for (let attempt = 0; attempt < 20; attempt += 1) {
    const probe = await fetch(`${current.baseUrl}/api/projects/${project.id}/changelog`);
    const probePayload = await probe.json() as { state: { status: string } };
    if (probePayload.state.status === "idle") break;
    await Bun.sleep(10);
  }
  const response = await fetch(`${current.baseUrl}/api/projects/${project.id}/changelog`);
  const payload = await response.json() as { entries: unknown[]; state: { next_refresh_at: string | null } };
  expect(payload.entries).toEqual([]);
  expect(payload.state.next_refresh_at).not.toBeNull();
  expect(current.deps.conversations.listByProject(project.id)).toHaveLength(before);
});

test("Tester inventorie les scopes puis exécute le choix avec un résultat inline", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const project = await createProject(tmpdir());
  const created = await postJson("/api/conversations", {
    projectId: project.id,
    provider: "claude",
    model: "haiku",
    message: "implémente un endpoint",
  });
  const conversation = await created.json() as { id: string };
  await waitForRunnerIdle(conversation.id);

  const inventoryResponse = await postJson(
    `/api/conversations/${conversation.id}/test-inventory`,
    {},
  );
  expect(inventoryResponse.status).toBe(201);
  const inventory = await inventoryResponse.json() as {
    id: string;
    scopes: Array<{ id: string; status: string }>;
  };
  expect(inventory.scopes).toEqual([
    expect.objectContaining({ status: "pending" }),
  ]);

  const fetched = await fetch(`${current.baseUrl}/api/test-inventories/${inventory.id}`);
  expect(fetched.status).toBe(200);
  const started = await postJson(`/api/test-scopes/${inventory.scopes[0]!.id}/run`, {});
  expect(started.status).toBe(202);
  expect(await started.json()).toMatchObject({ status: "running" });

  expect(await waitForPersistedEvent(
    conversation.id,
    (event) => event.type === "test-scope-result",
  )).toMatchObject({
    type: "test-scope-result",
    status: "failed",
    evidenceMd: expect.stringContaining("Preuves"),
  });
});

test("un tour Claude actif accepte une précision, puis cancel le déverrouille", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const project = await createProject(tmpdir());
  const created = await postJson("/api/conversations", {
    projectId: project.id,
    provider: "claude",
    model: "haiku",
    message: "BLOQUE",
  });
  expect(created.status).toBe(201);
  const conversation = await created.json() as { id: string };

  const steered = await postJson(
    `/api/conversations/${conversation.id}/messages`,
    { message: "deuxième" },
  );
  expect(steered.status).toBe(202);
  expect(await steered.json()).toEqual({ delivery: "steered" });

  const cancelled = await postJson(
    `/api/conversations/${conversation.id}/cancel`,
    {},
  );
  expect(cancelled.status).toBe(202);

  const replay = await fetch(
    `${current.baseUrl}/api/conversations/${conversation.id}/events`,
  );
  const events = await replay.json() as StoredEvent[];
  expect(events.at(-1)).toMatchObject({
    type: "status",
    state: "error",
    error: "annulé",
  });

  const wsUrl = `${current.baseUrl.replace("http", "ws")}/ws?conversation=${conversation.id}`;
  const unlockedWaiter = webSocketEventWaiter(
    wsUrl,
    (event) => event.type === "status" && event.state === "done",
  );
  await unlockedWaiter.opened;
  const next = await postJson(
    `/api/conversations/${conversation.id}/messages`,
    { message: "ATTENDS_WS après annulation" },
  );
  expect(next.status).toBe(202);
  await unlockedWaiter.event;
});

test("deux POST Claude quasi simultanés démarrent puis orientent le même tour", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const project = await createProject(tmpdir());
  const created = await postJson("/api/conversations", {
    projectId: project.id,
    provider: "claude",
    model: "haiku",
    message: "initial",
  });
  const conversation = await created.json() as { id: string };
  await waitForRunnerIdle(conversation.id);

  const path = `/api/conversations/${conversation.id}/messages`;
  const responses = await Promise.all([
    postJson(path, { message: "CONCURRENT_SAME premier" }),
    postJson(path, { message: "CONCURRENT_SAME second" }),
  ]);

  expect(responses.map((response) => response.status)).toEqual([202, 202]);
  expect(await Promise.all(responses.map((response) => response.json())))
    .toEqual(expect.arrayContaining([{ delivery: "started" }, { delivery: "steered" }]));
  await waitForRunnerIdle(conversation.id);
});

test("un Origin distant est aussi refusé pendant l'upgrade WebSocket", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const project = await createProject(tmpdir());
  const created = await postJson("/api/conversations", {
    projectId: project.id,
    provider: "claude",
    model: "haiku",
    message: "initial",
  });
  const conversation = await created.json() as { id: string };
  const wsUrl = `${current.baseUrl.replace("http", "ws")}/ws?conversation=${conversation.id}`;

  await new Promise<void>((resolve, reject) => {
    const BunWebSocket = WebSocket as unknown as {
      new (url: string, options: Bun.WebSocketOptions): WebSocket;
    };
    const socket = new BunWebSocket(wsUrl, {
      headers: { Origin: "https://evil.com" },
    });
    let opened = false;
    const timeout = setTimeout(() => reject(new Error("timeout WebSocket")), 3_000);
    socket.addEventListener("open", () => {
      opened = true;
      clearTimeout(timeout);
      socket.close();
      reject(new Error("upgrade WebSocket accepté"));
    });
    socket.addEventListener("error", () => {
      clearTimeout(timeout);
      resolve();
    });
    socket.addEventListener("close", () => {
      if (opened) return;
      clearTimeout(timeout);
      resolve();
    });
  });
  await waitForRunnerIdle(conversation.id);
});

test("la déconnexion d'un client WS en plein tour n'empêche pas le status done", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const project = await createProject(tmpdir());
  const created = await postJson("/api/conversations", {
    projectId: project.id,
    provider: "claude",
    model: "haiku",
    message: "DECONNECTE_WS",
  });
  const conversation = await created.json() as { id: string };
  const wsUrl = `${current.baseUrl.replace("http", "ws")}/ws?conversation=${conversation.id}`;

  await new Promise<void>((resolve, reject) => {
    const socket = new WebSocket(wsUrl);
    const timeout = setTimeout(() => reject(new Error("timeout WebSocket")), 3_000);
    socket.addEventListener("open", () => socket.close());
    socket.addEventListener("close", () => {
      clearTimeout(timeout);
      resolve();
    });
    socket.addEventListener("error", () => {
      clearTimeout(timeout);
      reject(new Error("erreur WebSocket"));
    });
  });

  const done = await waitForPersistedEvent(
    conversation.id,
    (event) => event.type === "status" && event.state === "done",
  );
  expect(done).toMatchObject({ type: "status", state: "done" });
  await waitForRunnerIdle(conversation.id);
});

test("upload media binaire puis GET redonne exactement les bytes", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const bytes = new Uint8Array([0, 137, 80, 78, 71, 255]);
  const upload = await fetch(`${current.baseUrl}/api/media`, {
    method: "POST",
    headers: { "content-type": "image/png" },
    body: bytes,
  });
  expect(upload.status).toBe(201);
  const { name } = await upload.json() as { name: string };
  expect(name).toEndWith(".png");

  const download = await fetch(`${current.baseUrl}/media/${name}`);
  expect(download.status).toBe(200);
  expect(new Uint8Array(await download.arrayBuffer())).toEqual(bytes);

  const pathResponse = await fetch(`${current.baseUrl}/api/media/${name}/path`);
  expect(pathResponse.status).toBe(200);
  const { path } = await pathResponse.json() as { path: string };
  expect(existsSync(path)).toBe(true);
  expect(new Uint8Array(readFileSync(path))).toEqual(bytes);

  const missing = await fetch(`${current.baseUrl}/api/media/inconnu.bin/path`);
  expect(missing.status).toBe(404);
});

test("publie, isole, conserve puis supprime un document HTML via l'API", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const projectPath = mkdtempSync(join(tmpdir(), "pupitre-html-api-project-"));
  const project = current.deps.projects.create({ name: "html-api", path: projectPath });
  const conversation = current.deps.conversations.create({
    projectId: project.id,
    provider: "claude",
    model: "haiku",
    firstMessage: "Publie le document",
  });
  const source = join(projectPath, "audit.html");
  writeFileSync(source, "<!doctype html><html><body><script>document.body.dataset.ready='1'</script>Audit</body></html>");
  const ws = webSocketEventWaiter(
    `${current.baseUrl.replace("http", "ws")}/ws?conversation=${conversation.id}`,
    (event) => event.type === "html-document-ref",
  );
  await ws.opened;

  const publishedResponse = await postJson(
    `/api/conversations/${conversation.id}/html-documents`,
    { path: source, title: "Audit HTML", summary: "Validation", deleteSource: true },
  );
  expect(publishedResponse.status).toBe(201);
  const published = await publishedResponse.json() as { id: string; state: string };
  expect(published.state).toBe("retained");
  expect(existsSync(source)).toBe(true);
  expect(await ws.event).toMatchObject({
    type: "html-document-ref",
    documentId: published.id,
    title: "Audit HTML",
  });

  const invalid = await fetch(
    `${current.baseUrl}/api/html-documents/${published.id}/content?token=invalide`,
  );
  expect(invalid.status).toBe(403);

  const grantResponse = await postJson(
    `/api/html-documents/${published.id}/view-token`,
    {},
  );
  expect(grantResponse.status).toBe(201);
  const grant = await grantResponse.json() as { token: string };
  const content = await fetch(
    `${current.baseUrl}/api/html-documents/${published.id}/content?token=${grant.token}`,
  );
  expect(content.status).toBe(200);
  expect(content.headers.get("content-type")).toContain("text/html");
  expect(content.headers.get("content-security-policy")).toContain("connect-src 'none'");
  expect(content.headers.get("content-security-policy")).toContain(
    "sandbox allow-scripts allow-modals",
  );
  const raw = await content.text();
  expect(raw).toContain("dataset.ready");
  expect(raw).not.toContain("pupitre:media-zoom");
  const embedded = await fetch(
    `${current.baseUrl}/api/html-documents/${published.id}/content?token=${grant.token}&embed=1`,
  );
  expect(await embedded.text()).toContain("pupitre:media-zoom");

  const search = await fetch(`${current.baseUrl}/api/documents?q=Audit`);
  expect(await search.json()).toEqual([
    expect.objectContaining({ id: published.id, matchCount: expect.any(Number) }),
  ]);

  const fakeChrome = join(projectPath, "fake-chrome");
  writeFileSync(fakeChrome, `#!/usr/bin/env bash
for argument in "$@"; do case "$argument" in --screenshot=*) out="\${argument#--screenshot=}";; esac; done
printf '\\x89PNG\\r\\n\\x1a\\n' > "$out"
head -c 200 /dev/zero >> "$out"
`);
  chmodSync(fakeChrome, 0o755);
  const previousChrome = process.env.PUPITRE_CHROME_BIN;
  process.env.PUPITRE_CHROME_BIN = fakeChrome;
  cleanups.push(() => {
    if (previousChrome === undefined) delete process.env.PUPITRE_CHROME_BIN;
    else process.env.PUPITRE_CHROME_BIN = previousChrome;
  });
  const thumbnail = await fetch(`${current.baseUrl}/api/documents/${published.id}/thumbnail`);
  expect(thumbnail.status).toBe(200);
  expect(thumbnail.headers.get("content-type")).toBe("image/png");
  expect((await thumbnail.arrayBuffer()).byteLength).toBeGreaterThan(100);

  const exportedPath = join(projectPath, "audit-export.html");
  const exported = await postJson(`/api/documents/${published.id}/export`, {
    path: exportedPath,
  });
  expect(exported.status).toBe(200);
  expect(readFileSync(exportedPath, "utf8")).toContain("dataset.ready");

  const trashed = await postJson(`/api/conversations/${conversation.id}/trash`, { deleted: true });
  expect(trashed.status).toBe(200);
  const afterConversationTrash = await fetch(`${current.baseUrl}/api/documents/${published.id}`);
  expect(afterConversationTrash.status).toBe(200);

  const retained = await postJson(`/api/html-documents/${published.id}/retain`, {});
  expect(await retained.json()).toMatchObject({ state: "retained", expiresAt: null });
  const removed = await fetch(`${current.baseUrl}/api/html-documents/${published.id}`, {
    method: "DELETE",
  });
  expect(await removed.json()).toMatchObject({ state: "deleted" });

  const afterDelete = await postJson(`/api/html-documents/${published.id}/view-token`, {});
  expect(afterDelete.status).toBe(410);
});

test("refuse avec 413 une image qui dépasse la taille maximale", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  process.env.PUPITRE_MEDIA_MAX_BYTES = "5";
  try {
    const upload = await fetch(`${current.baseUrl}/api/media`, {
      method: "POST",
      headers: { "content-type": "image/png" },
      body: new Uint8Array([0, 1, 2, 3, 4, 5]),
    });
    expect(upload.status).toBe(413);
  } finally {
    delete process.env.PUPITRE_MEDIA_MAX_BYTES;
  }
});

test("refuse avec 413 un message dont les images dépassent le total autorisé", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  process.env.PUPITRE_MEDIA_MAX_BYTES = "5";
  process.env.PUPITRE_MESSAGE_MEDIA_MAX_BYTES = "8";
  try {
    const upload = async (bytes: Uint8Array<ArrayBuffer>) => {
      const response = await fetch(`${current!.baseUrl}/api/media`, {
        method: "POST",
        headers: { "content-type": "image/png" },
        body: bytes,
      });
      expect(response.status).toBe(201);
      return (await response.json() as { name: string }).name;
    };
    const first = await upload(new Uint8Array([0, 1, 2, 3, 4]));
    const second = await upload(new Uint8Array([5, 6, 7, 8, 9]));
    const project = await createProject(tmpdir());

    const created = await postJson("/api/conversations", {
      projectId: project.id,
      provider: "claude",
      model: "haiku",
      message: "trop d'images",
      images: [first, second],
    });
    expect(created.status).toBe(413);
  } finally {
    delete process.env.PUPITRE_MEDIA_MAX_BYTES;
    delete process.env.PUPITRE_MESSAGE_MEDIA_MAX_BYTES;
  }
});

test("GET /api/quotas est vide au démarrage puis reflète le tour claude", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const empty = await fetch(`${current.baseUrl}/api/quotas`);
  expect(empty.status).toBe(200);
  expect(await empty.json()).toEqual({ claude: null, codex: null, grok: null, reasonix: null });

  const project = await createProject(tmpdir());
  const created = await postJson("/api/conversations", {
    projectId: project.id,
    provider: "claude",
    model: "haiku",
    message: "quotas",
  });
  const conversation = await created.json() as { id: string };
  await waitForPersistedEvent(
    conversation.id,
    (event) => event.type === "status" && event.state === "done",
  );
  await waitForRunnerIdle(conversation.id);

  // La fixture claude contient un rate_limit_event five_hour.
  const filled = await fetch(`${current.baseUrl}/api/quotas`);
  const snapshot = await filled.json() as {
    claude: { provider: string; windows: { label: string }[] } | null;
    codex: unknown;
  };
  expect(snapshot.codex).toBeNull();
  expect(snapshot.claude).toMatchObject({ provider: "claude" });
  expect(snapshot.claude!.windows).toEqual([
    expect.objectContaining({ label: "five_hour", windowDurationMins: 300 }),
  ]);
});

test("le canal WS quotas reçoit les mises à jour puis l'état courant à la connexion", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const quotasUrl = `ws://127.0.0.1:${current.server.port}/ws?channel=quotas`;
  const received = new Promise<any>((resolve, reject) => {
    const socket = new WebSocket(quotasUrl);
    const timeout = setTimeout(() => {
      socket.close();
      reject(new Error("timeout WebSocket quotas"));
    }, 5_000);
    socket.addEventListener("message", (message) => {
      clearTimeout(timeout);
      socket.close();
      resolve(JSON.parse(String(message.data)));
    });
    socket.addEventListener("error", () => {
      clearTimeout(timeout);
      reject(new Error("erreur WebSocket quotas"));
    });
    socket.addEventListener("open", () => {
      void (async () => {
        const project = await createProject(tmpdir());
        await postJson("/api/conversations", {
          projectId: project.id,
          provider: "claude",
          model: "haiku",
          message: "quotas WS",
        });
      })();
    });
  });
  const state = await received;
  expect(state).toMatchObject({ provider: "claude" });
  expect(state.windows[0]).toMatchObject({ label: "five_hour" });

  // Un client qui se connecte après coup reçoit immédiatement l'état connu.
  const replayed = await new Promise<any>((resolve, reject) => {
    const socket = new WebSocket(quotasUrl);
    const timeout = setTimeout(() => {
      socket.close();
      reject(new Error("timeout état initial quotas"));
    }, 3_000);
    socket.addEventListener("message", (message) => {
      clearTimeout(timeout);
      socket.close();
      resolve(JSON.parse(String(message.data)));
    });
  });
  expect(replayed).toEqual(state);
});

test("refuse un canal WS inconnu et exige une conversation valide sinon", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const unknownChannel = await fetch(`${current.baseUrl}/ws?channel=nimporte`);
  expect(unknownChannel.status).toBe(400);
  const missingConversation = await fetch(`${current.baseUrl}/ws`);
  expect(missingConversation.status).toBe(404);
});

test("une conversation peut naître sur sa branche, dans un worktree dédié", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const repo = mkdtempSync(join(tmpdir(), "pupitre-srv-wt-"));
  cleanups.push(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...args: string[]): void => {
    const result = Bun.spawnSync(["git", ...args], { cwd: repo });
    if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  };
  git("init", "-q", "-b", "main");
  git("config", "user.email", "git@example.test");
  git("config", "user.name", "Git Fixture");
  writeFileSync(join(repo, "README.md"), "base\n");
  git("add", "README.md");
  git("commit", "-qm", "socle");

  const project = await createProject(repo);
  const created = await postJson("/api/conversations", {
    projectId: project.id,
    provider: "claude",
    model: "haiku",
    message: "bonjour",
    branch: "ticket-7",
  });
  expect(created.status).toBe(201);
  const conversation = await created.json() as { id: string; worktree_path: string | null };

  // La conversation porte son worktree, hors du dépôt principal.
  expect(conversation.worktree_path).toBeTruthy();
  expect(conversation.worktree_path!.startsWith(repo)).toBe(false);
  expect(existsSync(conversation.worktree_path!)).toBe(true);

  // Il est listé, et protégé tant que la conversation le porte.
  const listed = await fetch(`${current.baseUrl}/api/projects/${project.id}/worktrees`);
  const payload = await listed.json() as { worktrees: Array<{ branch: string | null }> };
  expect(payload.worktrees.map((item) => item.branch)).toContain("ticket-7");

  const refused = await fetch(`${current.baseUrl}/api/projects/${project.id}/worktrees`, {
    method: "DELETE",
    headers: jsonHeaders(),
    body: JSON.stringify({ path: conversation.worktree_path }),
  });
  expect(refused.status).toBe(409);
});

test("une conversation full-stack crée et protège un worktree par dépôt", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const root = mkdtempSync(join(tmpdir(), "pupitre-srv-fullstack-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const repositories = [join(root, "apps", "api"), join(root, "apps", "web")];
  for (const repository of repositories) {
    mkdirSync(repository, { recursive: true });
    runGit(repository, "init", "-q", "-b", "main");
    runGit(repository, "config", "user.email", "git@example.test");
    runGit(repository, "config", "user.name", "Git Fixture");
    writeFileSync(join(repository, "README.md"), "base\n");
    runGit(repository, "add", "README.md");
    runGit(repository, "commit", "-qm", "socle");
    runGit(repository, "branch", "feature/TECH-42");
  }
  const project = await createProject(root);

  const created = await postJson("/api/conversations", {
    projectId: project.id,
    provider: "claude",
    model: "haiku",
    message: "back et front",
    workspaces: repositories.map((repositoryPath) => ({ branch: "feature/TECH-42", repositoryPath })),
  });

  expect(created.status).toBe(201);
  const conversation = await created.json() as { id: string; worktree_path: string; worktree_paths: string[] };
  expect(conversation.worktree_paths).toHaveLength(2);
  expect(conversation.worktree_path).toBe(conversation.worktree_paths[0]);
  for (const path of conversation.worktree_paths) expect(existsSync(path)).toBe(true);

  const refused = await fetch(`${current.baseUrl}/api/projects/${project.id}/worktrees`, {
    method: "DELETE",
    headers: jsonHeaders(),
    body: JSON.stringify({ path: conversation.worktree_paths[1] }),
  });
  expect(refused.status).toBe(409);
  await waitForPersistedEvent(conversation.id, (event) => event.type === "status" && event.state === "done");
});

test("un nom de branche qui s'évaderait du dossier géré est refusé", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const repo = mkdtempSync(join(tmpdir(), "pupitre-srv-wt-"));
  cleanups.push(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...args: string[]): void => {
    const result = Bun.spawnSync(["git", ...args], { cwd: repo });
    if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  };
  git("init", "-q", "-b", "main");
  git("config", "user.email", "git@example.test");
  git("config", "user.name", "Git Fixture");
  writeFileSync(join(repo, "README.md"), "base\n");
  git("add", "README.md");
  git("commit", "-qm", "socle");

  const project = await createProject(repo);
  const refused = await postJson("/api/conversations", {
    projectId: project.id,
    provider: "claude",
    model: "haiku",
    message: "bonjour",
    branch: "../evasion",
  });
  expect(refused.status).toBe(400);
});

test("/api/health date frontendAt sur l'ouverture d'un canal de l'interface", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  expect((await (await fetch(`${current.baseUrl}/api/health`)).json()).frontendAt).toBeNull();

  await new Promise<void>((resolve, reject) => {
    const socket = new WebSocket(`${current!.baseUrl.replace("http", "ws")}/ws?channel=fleet`);
    const timeout = setTimeout(() => reject(new Error("timeout Fleet WS")), 2_000);
    socket.addEventListener("open", () => {
      clearTimeout(timeout);
      socket.close();
      resolve();
    });
    socket.addEventListener("error", reject);
  });

  const health = await (await fetch(`${current.baseUrl}/api/health`)).json();
  expect(typeof health.frontendAt).toBe("string");
});

test("/api/health ne date frontendAt qu'après le premier appel de la fenêtre", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const initial = await (await fetch(`${current.baseUrl}/api/health`)).json();
  expect(initial.frontendAt).toBeNull();

  const visibility = await fetch(`${current.baseUrl}/api/activity/visibility`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ active: true }),
  });
  expect(visibility.status).toBe(204);

  const after = await (await fetch(`${current.baseUrl}/api/health`)).json();
  expect(typeof after.frontendAt).toBe("string");
});

test("note_maison : un fait appris dans un autre projet attend dans wiki/a-ranger.md de la Maison", async () => {
  const { deps, server } = current!;
  const root = mkdtempSync(join(tmpdir(), "pupitre-maison-note-"));
  try {
    const code = deps.projects.create({ name: "site", path: join(root, "site") });
    const conversation = deps.conversations.create({ projectId: code.id, provider: "claude", model: "sonnet-5.5", effort: "low", firstMessage: "Refonte du formulaire" });
    const note = (conversationId: string, fact: string) => postJson("/api/maison/notes", { conversationId, fact });
    expect((await note(conversation.id, "Préfère les réponses courtes.")).status).toBe(404);

    mkdirSync(join(root, "maison"));
    const maison = deps.projects.create({ name: "Maison", path: join(root, "maison") });
    deps.projects.markMaison(maison.id);
    const mcp = createPupitreServer({ conversationId: conversation.id, port: server.port! });
    const client = new Client({ name: "maison-note", version: "1" });
    const [left, right] = InMemoryTransport.createLinkedPair();
    await Promise.all([mcp.connect(left), client.connect(right)]);
    try {
      expect(client.getInstructions()).toContain("note_maison");
      const result = await client.callTool({ name: "note_maison", arguments: { fact: "Préfère les réponses courtes,\nsans tableau." } });
      expect(result.isError).not.toBe(true);
      expect((result.content as Array<{ text: string }>)[0]!.text).toContain("wiki/a-ranger.md");
    } finally {
      await client.close();
    }
    const inbox = readFileSync(join(root, "maison", "wiki", "a-ranger.md"), "utf8");
    expect(inbox).toStartWith("# À ranger");
    expect(inbox).toMatch(/\n- \d{2}\/\d{2}\/\d{4} · site · « .+ » : Préfère les réponses courtes, sans tableau\.\n$/);

    expect((await fetch(`${current!.baseUrl}/api/maison/profile`)).status).toBe(404);
    writeFileSync(join(root, "maison", "wiki", "moi.md"), "# Camille\n\nDéveloppeuse, préfère le tutoiement.\n");
    const reader = createPupitreServer({ conversationId: conversation.id, port: server.port! });
    const readerClient = new Client({ name: "maison-profil", version: "1" });
    const [readerLeft, readerRight] = InMemoryTransport.createLinkedPair();
    await Promise.all([reader.connect(readerLeft), readerClient.connect(readerRight)]);
    try {
      const profile = await readerClient.callTool({ name: "read_maison_profile", arguments: {} });
      expect(profile.isError).not.toBe(true);
      const profileText = (profile.content as Array<{ text: string }>)[0]!.text;
      expect(profileText).toStartWith("# Camille\n\nDéveloppeuse, préfère le tutoiement.");
      expect(profileText).toContain("/wiki/README.md");
    } finally {
      await readerClient.close();
    }

    const inMaison = deps.conversations.create({ projectId: maison.id, provider: "claude", model: "sonnet-5.5", effort: "low", firstMessage: "Bonjour" });
    expect((await note(inMaison.id, "Un fait")).status).toBe(409);
    expect((await note(conversation.id, "   ")).status).toBe(400);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("une conversation lancée par Pupitre fait parler l'agent le premier, sans message de l'utilisateur", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const project = await createProject(tmpdir());
  const created = await postJson("/api/conversations", {
    projectId: project.id,
    provider: "claude",
    model: "haiku",
    message: "Lance l'interview d'accueil décrite dans le CLAUDE.md.",
    kickoff: true,
    title: "Faire connaissance",
  });
  expect(created.status).toBe(201);
  const conversation = await created.json() as { id: string; title: string };
  expect(conversation.title).toBe("Faire connaissance");
  const first = await waitForPersistedEvent(conversation.id, (event) => event.type === "user-message");
  expect(first).toMatchObject({ type: "user-message", text: "Lance l'interview d'accueil décrite dans le CLAUDE.md.", kickoff: true });
  await waitForRunnerIdle(conversation.id);
});

test("ask_maison_questions : la Maison ouvre une conversation où l'agent pose les questions en suspens", async () => {
  const { deps, server } = current!;
  const root = mkdtempSync(join(tmpdir(), "pupitre-maison-questions-"));
  try {
    const code = deps.projects.create({ name: "site", path: join(root, "site") });
    const source = deps.conversations.create({ projectId: code.id, provider: "claude", model: "haiku", effort: "low", firstMessage: "Revue du soir" });
    const ask = (conversationId: string, questions: string) => postJson("/api/maison/questions", { conversationId, questions });
    expect((await ask(source.id, "Le voyage de décembre ?")).status).toBe(404);

    mkdirSync(join(root, "maison"));
    const maison = deps.projects.create({ name: "Maison", path: join(root, "maison") });
    deps.projects.markMaison(maison.id);
    expect((await ask(source.id, "   ")).status).toBe(400);
    expect((await ask("inconnue", "Une question ?")).status).toBe(404);

    const mcp = createPupitreServer({ conversationId: source.id, port: server.port! });
    const client = new Client({ name: "maison-questions", version: "1" });
    const [left, right] = InMemoryTransport.createLinkedPair();
    await Promise.all([mcp.connect(left), client.connect(right)]);
    try {
      expect(client.getInstructions()).toContain("ask_maison_questions");
      const result = await client.callTool({ name: "ask_maison_questions", arguments: { questions: "L'hôtel Paris Nation du 15/12 : voyage en couple ou déplacement de Solenn ?" } });
      expect(result.isError).not.toBe(true);
      expect((result.content as Array<{ text: string }>)[0]!.text).toContain("Questions posées");
    } finally {
      await client.close();
    }

    const opened = deps.conversations.listByProject(maison.id);
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ title: "Questions de la Maison", provider: "claude", model: "haiku", effort: "low" });
    const first = await waitForPersistedEvent(opened[0]!.id, (event) => event.type === "user-message");
    expect(first).toMatchObject({ type: "user-message", kickoff: true });
    const prompt = (first as { text: string }).text;
    expect(prompt).toContain("« Revue du soir »");
    expect(prompt).toContain("L'hôtel Paris Nation du 15/12");
    expect(prompt).toContain("bloc TODO");
    await waitForRunnerIdle(opened[0]!.id);
    expect(await waitFor(() => deps.notifications.listAfter(0).some((notification) =>
      notification.title === "La Maison a des questions" && notification.conversation_id === opened[0]!.id))).toBe(true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("projects can be renamed, recolored, given an icon and archived", async () => {
  const root = mkdtempSync(join(tmpdir(), "pupitre-logo-"));
  mkdirSync(join(root, "public"));
  mkdirSync(join(root, ".git"));
  writeFileSync(join(root, "public", "logo.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
  const other = mkdtempSync(join(tmpdir(), "pupitre-nologo-"));
  try {
    const project = await createProject(root);
    const second = await createProject(other);
    const listed = await (await fetch(`${current!.baseUrl}/api/projects`)).json() as { id: string; color: string; icon: string; archived_at: string | null }[];
    expect(listed.find((item) => item.id === project.id)).toEqual(expect.objectContaining({ icon: "auto", archived_at: null }));
    expect(listed[0]!.color).not.toBe(listed[1]!.color);

    const patch = (id: string, body: unknown) => fetch(`${current!.baseUrl}/api/projects/${id}`, {
      method: "PATCH", headers: jsonHeaders(), body: JSON.stringify(body),
    });
    const updated = await patch(project.id, { name: "  Mon projet ", color: "#22B8CF", archived: true });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toEqual(expect.objectContaining({
      name: "Mon projet", color: "#22b8cf", archived_at: expect.any(String),
    }));
    expect((await patch(project.id, { color: "red" })).status).toBe(400);
    expect((await patch(project.id, { name: " " })).status).toBe(400);
    expect((await patch(project.id, { icon: "data:text/html;base64,AAAA" })).status).toBe(400);

    const logo = await fetch(`${current!.baseUrl}/api/projects/${project.id}/icon`);
    expect(logo.headers.get("content-type")).toBe("image/svg+xml");
    expect((await fetch(`${current!.baseUrl}/api/projects/${second.id}/icon`)).status).toBe(404);

    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64");
    const custom = await patch(project.id, { icon: `data:image/png;base64,${png}`, archived: false });
    expect(await custom.json()).toEqual(expect.objectContaining({ icon: "custom", archived_at: null }));
    const served = await fetch(`${current!.baseUrl}/api/projects/${project.id}/icon`);
    expect(served.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await served.arrayBuffer())[1]).toBe(0x50);
    const fromRepo = await fetch(`${current!.baseUrl}/api/projects/${project.id}/icon?source=logo`);
    expect(fromRepo.headers.get("content-type")).toBe("image/svg+xml");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(other, { recursive: true, force: true });
  }
});

test("publie le code du worktree, diffuse les extraits et les conserve au replay", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const root = mkdtempSync(join(tmpdir(), "pupitre-code-api-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, "repo");
  const worktree = join(root, "worktree");
  mkdirSync(repo);
  mkdirSync(worktree);
  writeFileSync(join(repo, "config.ts"), "const port = 4820;\n");
  writeFileSync(join(worktree, "config.ts"), "const port = 4821;\nexport { port };\n");
  const project = current.deps.projects.create({ name: "code-api", path: repo });
  const conversation = current.deps.conversations.create({
    projectId: project.id, provider: "codex", model: "test", firstMessage: "@code explique", worktreePath: worktree,
  });
  const ws = webSocketEventWaiter(`${current.baseUrl.replace("http", "ws")}/ws?conversation=${conversation.id}`, (event) => event.type === "code-excerpt");
  await ws.opened;
  const input = { path: "config.ts", title: "Port dev", explanation: "Le port du sidecar.", startLine: 1, endLine: 1 };
  const response = await postJson(`/api/conversations/${conversation.id}/code-excerpts`, input);
  expect(response.status).toBe(201);
  expect(await ws.event).toMatchObject({ type: "code-excerpt", content: "const port = 4821;\nexport { port };\n" });
  writeFileSync(join(worktree, "config.ts"), "changé\n");
  const events = current.deps.conversations.listEvents(conversation.id);
  expect(events.at(-1)).toMatchObject({ type: "code-excerpt", content: "const port = 4821;\nexport { port };\n" });
  expect((await postJson(`/api/conversations/${conversation.id}/code-excerpts`, { ...input, endLine: 99 })).status).toBe(400);
  expect((await postJson(`/api/conversations/${conversation.id}/code-excerpts`, { ...input, path: join(repo, "config.ts") })).status).toBe(400);
  expect((await postJson('/api/conversations/missing/code-excerpts', input)).status).toBe(404);
  expect(current.deps.conversations.listEvents(conversation.id)).toHaveLength(events.length);
});

test("une conversation liée à un ticket enregistre le message avant le contexte ClickUp, qui arrive ensuite au provider", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const project = await createProject(tmpdir());
  const ticket = current.deps.tickets.upsert(project.id, {
    key: "TECH-1",
    source: "clickup",
    title: "Ticket lent",
    status: "en cours",
    externalUrl: null,
  });
  let releaseClickUp!: () => void;
  const clickUpAnswered = new Promise<void>((resolve) => { releaseClickUp = resolve; });
  const refresher = current.deps.integrationsRefresher;
  const originalContext = refresher.clickUpContext.bind(refresher);
  refresher.clickUpContext = async () => {
    await clickUpAnswered;
    return { description: "Description arrivée en retard", comments: [], attachments: [] };
  };
  const stdinFile = join(tmpdir(), `pupitre-ticket-stdin-${crypto.randomUUID()}`);
  process.env.FAKE_CLAUDE_STDIN_FILE = stdinFile;
  try {
    const created = await postJson("/api/conversations", {
      projectId: project.id,
      provider: "claude",
      model: "haiku",
      ticketId: ticket.id,
      message: "lance la stack",
    });
    expect(created.status).toBe(201);
    const conversation = await created.json() as { id: string };
    expect(current.deps.conversations.listEvents(conversation.id)[0])
      .toMatchObject({ type: "user-message", text: "lance la stack" });

    releaseClickUp();
    await waitForRunnerIdle(conversation.id);
    expect(readFileSync(stdinFile, "utf8")).toContain("Description arrivée en retard");
  } finally {
    refresher.clickUpContext = originalContext;
    delete process.env.FAKE_CLAUDE_STDIN_FILE;
  }
});

test("le journal des sidecars expose les démarrages et arrêts de chaque instance", async () => {
  if (!current) throw new Error("serveur de test non démarré");
  const dataDir = mkdtempSync(join(tmpdir(), "pupitre-journal-"));
  writeFileSync(join(dataDir, "sidecar.log"), [
    "[2026-10-14T21:18:38.735Z] ERROR arrêt du sidecar : SIGTERM",
    "[2026-10-14T21:18:40.000Z] démarrage du sidecar (pid 7)",
    "[2026-10-14T21:18:41.000Z] pupitre sidecar prêt sur http://localhost:4821",
    "",
  ].join("\n"));
  const server = createServer({ ...current.deps, port: 0, instance: { name: "dev", port: 0, dataDir } });
  try {
    const response = await fetch(`http://127.0.0.1:${server.port}/api/sidecar-journal`);
    expect(response.status).toBe(200);
    const body = await response.json() as { instances: Array<{ name: string; current: boolean; entries: unknown[] }> };
    expect(body.instances.map((item) => [item.name, item.current])).toEqual([["stable", false], ["dev", true]]);
    expect(body.instances[1]!.entries).toEqual([
      { at: "2026-10-14T21:18:41.000Z", kind: "start", detail: "pid 7" },
      { at: "2026-10-14T21:18:38.735Z", kind: "stop", detail: "SIGTERM" },
    ]);
  } finally {
    server.stop(true);
  }
});

test("Jarvis répond par le sidecar, avec les en-têtes de Tauri", async () => {
  const deps = current!.deps;
  deps.jarvis = new JarvisService({
    db: current!.db,
    projects: deps.projects,
    conversations: deps.conversations,
    fleet: () => [],
    runningApplications: () => [],
    generate: async () => JSON.stringify({ text: "Personne ne t'attend.", results: [], actions: [] }),
  });

  const response = await postJson("/api/jarvis/ask", {
    question: "qui m'attend ?", projectId: null, conversationId: null, history: [], mode: "fast",
  });
  expect(response.status).toBe(202);
  expect(response.headers.get("access-control-allow-origin")).toBe("tauri://localhost");
  const { jobId } = await response.json() as { jobId: string };

  let job: JarvisJob | null = null;
  for (let attempt = 0; attempt < 200; attempt++) {
    job = await (await fetch(`${current!.baseUrl}/api/jarvis/jobs/${jobId}`)).json() as JarvisJob;
    if (job.status !== "running") break;
    await Bun.sleep(10);
  }
  expect(job?.status).toBe("done");
  expect(job?.answer?.text).toBe("Personne ne t'attend.");

  const cancelled = await fetch(`${current!.baseUrl}/api/jarvis/jobs/${jobId}/cancel`, { method: "POST" });
  expect(cancelled.status).toBe(204);
  expect(cancelled.headers.get("access-control-allow-origin")).toBe("tauri://localhost");
  expect((await fetch(`${current!.baseUrl}/api/jarvis/jobs/inconnu`)).status).toBe(404);
  expect((await postJson("/api/jarvis/ask", { question: "" })).status).toBe(400);
});

test("voix de bout en bout : MCP lance sans confirmation, Opus 5.5 xhigh par défaut jusqu'au CLI", async () => {
  const { deps, db, server, baseUrl } = current!;
  const root = mkdtempSync(join(tmpdir(), "voice-launch-e2e-"));
  mkdirSync(join(root, "maison"));
  const project = deps.projects.create({ name: "Maison", path: join(root, "maison") });
  deps.projects.markMaison(project.id);
  const defaults = { provider: "claude", model: "sonnet-5.5", effort: "low", speed: "standard" } as const;
  deps.projects.setLaunchConfig(project.id, "default", defaults);
  deps.voiceDiffere = new VoiceDiffere({
    conversations: deps.conversations,
    runner: deps.runner,
    projects: deps.projects,
    subscribe: (listener) => deps.events.subscribe(listener),
    speech: { warm: () => {}, transcribe: async () => { throw new Error("audio non utilisé"); }, speak: async () => { throw new Error("audio non utilisé"); } },
    agents: new VoiceAgents({
      store: new VoiceAgentStore(db), conversations: deps.conversations, projects: deps.projects, runner: deps.runner,
      request: (path, body) => fetch(`${baseUrl}${path}`, { method: "POST", headers: jsonHeaders(), body: JSON.stringify(body) }),
    }),
  });
  const opened = await postJson("/api/voice/turn", { text: "Lance un agent qui vérifie la voix dans Maison" });
  const opening = (await opened.text()).trim().split("\n").map((line) => JSON.parse(line));
  const callId = opening[0].conversationId;
  const mcp = createPupitreServer({ conversationId: callId, port: server.port!, voiceCall: true });
  const client = new Client({ name: "voice-launch-e2e", version: "1" });
  const [left, right] = InMemoryTransport.createLinkedPair();
  await Promise.all([mcp.connect(left), client.connect(right)]);
  try {
    const tools = await client.listTools();
    expect(tools.tools.map((tool) => tool.name)).not.toContain("prepare_agent");
    const schema = tools.tools.find((tool) => tool.name === "launch_agent")!.inputSchema;
    expect(Object.keys(schema.properties!)).toEqual(expect.arrayContaining(["provider", "model", "effort", "speed"]));
    expect(schema.required).toEqual(["project", "title", "instruction"]);
    const textOf = (result: Awaited<ReturnType<typeof client.callTool>>) => (result.content as Array<{ text: string }>)[0]!.text;
    const args = { project: "Maison", title: "Vérification voix", instruction: "Réponds uniquement OK." };
    const argsFile = join(root, "claude-args");
    process.env.FAKE_CLAUDE_ARGS_FILE = argsFile;
    try {
      const launched = await client.callTool({ name: "launch_agent", arguments: args });
      expect(launched.isError).not.toBe(true);
      expect(textOf(launched)).toContain("l’agent Vérification voix (Maison)");
      expect(textOf(launched)).toContain("Réglages : provider claude, modèle opus-5.5, effort xhigh.");
      expect(textOf(launched)).toContain("sans demander de confirmation");
      const agentId = textOf(launched).match(/agent_id ([a-f0-9-]+)/)![1]!;
      await waitForRunnerIdle(agentId);
      const listed = await (await fetch(`${baseUrl}/api/projects/${project.id}/conversations`)).json() as Array<{ id: string }>;
      const stored = listed.find((conversation) => conversation.id === agentId);
      expect(stored).toMatchObject({ project_id: project.id, title: args.title, provider: "claude", model: "opus-5.5", effort: "xhigh", speed: "standard" });
      expect(readFileSync(argsFile, "utf8")).toContain("--model claude-opus-5-5");
      expect(readFileSync(argsFile, "utf8")).toContain("--effort xhigh");
      expect(deps.conversations.listByProject(project.id)).toHaveLength(2);
      const unread = textOf(await client.callTool({ name: "list_agents", arguments: {} }));
      expect(unread).toStartWith("Non lue, ");
      expect(unread).toContain(`: l’agent Vérification voix (Maison), agent_id ${agentId}, Créée par Noémie`);
      expect(unread.split("\n")).toHaveLength(1);
      deps.conversations.markRead(agentId);
      const landing = deps.conversations.create({ projectId: project.id, provider: "claude", model: "sonnet-5.5", firstMessage: "Export" });
      deps.conversations.rename(landing.id, "Export conversions : landing page de la vente ?");
      deps.conversations.appendEvent(landing.id, { type: "user-message", text: "Export", images: [] });
      deps.conversations.appendEvent(landing.id, { type: "text-final", text: "Fini." });
      deps.conversations.appendEvent(landing.id, { type: "status", state: "done" });
      deps.conversations.markAnswered(landing.id);
      expect(textOf(await client.callTool({ name: "list_agents", arguments: {} }))).toBe(`Non lue, terminée : l’agent Landing page, tâche « Export conversions : landing page de la vente ? » (Maison), agent_id ${landing.id} : Fini.`);
      deps.conversations.markRead(landing.id);
      expect(textOf(await client.callTool({ name: "list_agents", arguments: {} }))).toBe("Aucune conversation en cours ni non lue dans Pupitre.");
    } finally {
      delete process.env.FAKE_CLAUDE_ARGS_FILE;
    }
  } finally {
    await client.close();
  }
});

test("voix : message_agent et les POST directs rattachent les conversations existantes au bon appel", async () => {
  const { deps, db, server, baseUrl } = current!;
  const root = mkdtempSync(join(tmpdir(), "voice-resume-e2e-"));
  mkdirSync(join(root, "maison"));
  const project = deps.projects.create({ name: "Maison", path: join(root, "maison") });
  deps.projects.markMaison(project.id);
  deps.voiceDiffere = new VoiceDiffere({
    conversations: deps.conversations, runner: deps.runner, projects: deps.projects,
    subscribe: (listener) => deps.events.subscribe(listener),
    fallback: (id, text) => deps.events.broadcast(id, deps.conversations.appendStoredEvent(id, { type: "text-final", text })),
    speech: { warm: () => {}, transcribe: async () => { throw new Error("audio non utilisé"); }, speak: async () => { throw new Error("audio non utilisé"); } },
    agents: new VoiceAgents({
      store: new VoiceAgentStore(db), conversations: deps.conversations, projects: deps.projects, runner: deps.runner,
      request: (path, body) => fetch(`${baseUrl}${path}`, { method: "POST", headers: jsonHeaders(), body: JSON.stringify(body) }),
    }),
  });
  const opening = await (await postJson("/api/voice/turn", { text: "Test des reprises" })).text();
  const callId = JSON.parse(opening.split("\n")[0]!).conversationId;
  const existing = deps.conversations.create({ projectId: project.id, provider: "claude", model: "sonnet-5.5", firstMessage: "Conversation existante" });
  const other = deps.conversations.create({ projectId: project.id, provider: "claude", model: "sonnet-5.5", firstMessage: "Seconde conversation" });
  const mcp = createPupitreServer({ conversationId: callId, port: server.port!, voiceCall: true });
  const client = new Client({ name: "voice-resume-e2e", version: "1" });
  const [left, right] = InMemoryTransport.createLinkedPair();
  await Promise.all([mcp.connect(left), client.connect(right)]);
  try {
    const sent = await client.callTool({ name: "message_agent", arguments: { agent_id: existing.id, message: "Continue cette conversation." } });
    expect(sent.isError).not.toBe(true);
    expect(JSON.stringify(sent.content)).toContain("Reprise par Noémie");
    await waitForRunnerIdle(existing.id);
    expect((await postJson(`/api/conversations/${other.id}/messages`, { message: "Continue aussi.", sourceCallId: callId })).status).toBe(202);
    await waitForRunnerIdle(other.id);
    const cards = await (await fetch(`${baseUrl}/api/voice/agents?call=${callId}`)).json() as Array<{ conversationId: string; origin: string }>;
    expect(cards.map((card) => card.conversationId).sort()).toEqual([existing.id, other.id].sort());
    expect(cards.every((card) => card.origin === "resumed")).toBe(true);
    expect(deps.conversations.listByProject(project.id)).toHaveLength(3);
    const invalid = await postJson(`/api/conversations/${existing.id}/messages`, { message: "Pas transmis", sourceCallId: "absent" });
    expect(invalid.status).toBe(403);
    const self = await postJson(`/api/conversations/${callId}/messages`, { message: "Boucle", sourceCallId: callId });
    expect(self.status).toBe(409);
  } finally {
    await client.close();
  }
});

test("voix : onze secondes sans texte n’interrompent pas le flux ni sa réponse de repli", async () => {
  const { deps, db, baseUrl } = current!;
  const root = mkdtempSync(join(tmpdir(), "voice-timeout-e2e-"));
  mkdirSync(join(root, "maison"));
  deps.projects.markMaison(deps.projects.create({ name: "Maison", path: join(root, "maison") }).id);
  deps.voiceDiffere = new VoiceDiffere({
    conversations: deps.conversations, projects: deps.projects,
    runner: { prewarm: () => {}, isRunning: () => false, runTurn: async () => { await Bun.sleep(11_000); return { state: "error", error: "outil annulé" }; } },
    subscribe: (listener) => deps.events.subscribe(listener),
    fallback: (id, text) => deps.events.broadcast(id, deps.conversations.appendStoredEvent(id, { type: "text-final", text })),
    speech: { warm: () => {}, transcribe: async () => { throw new Error("audio non utilisé"); }, speak: async () => { throw new Error("audio non utilisé"); } },
    agents: new VoiceAgents({ store: new VoiceAgentStore(db), conversations: deps.conversations, projects: deps.projects, runner: deps.runner, request: async () => Response.json({}) }),
  });
  const response = await fetch(`${baseUrl}/api/voice/turn`, { method: "POST", headers: jsonHeaders(), body: "{}" });
  const result = (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
  expect(result.at(-2).text).toContain("réessayer");
  expect(result.at(-1)).toEqual({ type: "done", error: "outil annulé", cancelled: false });
}, 15_000);

async function withFakeClaude(run: () => Promise<void>): Promise<void> {
  const bin = process.env.PUPITRE_CLAUDE_BIN;
  process.env.PUPITRE_CLAUDE_BIN = join(import.meta.dir, "fake-bins/fake-claude-btw");
  try {
    await run();
  } finally {
    claudeSessions.shutdown();
    if (bin === undefined) delete process.env.PUPITRE_CLAUDE_BIN;
    else process.env.PUPITRE_CLAUDE_BIN = bin;
  }
}

async function startedClaudeConversation(path: string): Promise<string> {
  const project = await createProject(path);
  const created = await postJson("/api/conversations", {
    projectId: project.id, provider: "claude", model: "haiku", message: "salut",
  });
  const { id } = await created.json() as { id: string };
  await waitForPersistedEvent(id, (event) => event.type === "status" && event.state === "done");
  await waitForRunnerIdle(id);
  return id;
}

async function eventsOf(id: string): Promise<StoredEvent[]> {
  return await (await fetch(`${current!.baseUrl}/api/conversations/${id}/events`)).json() as StoredEvent[];
}

test("/btw garde la question et la réponse dans le fil, et refuse les conversations sans session Claude", () => withFakeClaude(async () => {
  const id = await startedClaudeConversation(tmpdir());
  const before = await eventsOf(id);
  const controls = join(mkdtempSync(join(tmpdir(), "pupitre-btw-")), "controls");
  process.env.FAKE_BTW_CONTROLS = controls;
  claudeSessions.shutdown();
  try {
    for (let index = 1; index <= 7; index += 1) {
      const answered = await postJson(`/api/conversations/${id}/side-question`, { questionId: `q${index}`, question: `question ${index}` });
      expect(answered.status).toBe(200);
      expect(await answered.json()).toEqual({ answer: "réponse à part" });
    }
  } finally {
    delete process.env.FAKE_BTW_CONTROLS;
  }

  const after = await eventsOf(id);
  expect(after.slice(0, before.length)).toEqual(before);
  expect(after.slice(before.length).map(({ type, questionId, question, answer }: any) => ({ type, questionId, question, answer }))).toEqual(
    Array.from({ length: 7 }, (_, index) => ({
      type: "side-question", questionId: `q${index + 1}`, question: `question ${index + 1}`, answer: "réponse à part",
    })),
  );
  const last = JSON.parse(readFileSync(controls, "utf8").trim().split("\n").at(-1)!) as { request: { history: unknown } };
  expect(last.request.history).toEqual([2, 3, 4, 5, 6].map((index) => ({ question: `question ${index}`, response: "réponse à part" })));

  expect((await postJson(`/api/conversations/${id}/side-question`, { questionId: "q", question: "  " })).status).toBe(400);
  expect((await postJson(`/api/conversations/${id}/side-question`, { question: "q" })).status).toBe(400);
  expect((await postJson("/api/conversations/inconnue/side-question", { questionId: "q", question: "q" })).status).toBe(404);
}));

test("une réponse /btw en échec ne laisse rien dans le fil", () => withFakeClaude(async () => {
  const id = await startedClaudeConversation(tmpdir());
  const before = await eventsOf(id);
  process.env.FAKE_BTW_ERROR = "1";
  claudeSessions.shutdown();
  try {
    expect((await postJson(`/api/conversations/${id}/side-question`, { questionId: "q", question: "q" })).status).toBe(502);
  } finally {
    delete process.env.FAKE_BTW_ERROR;
  }
  expect(await eventsOf(id)).toEqual(before);
}));

test("/fork lance une copie dans son propre worktree et laisse l'original tel quel", () => withFakeClaude(async () => {
  const dir = mkdtempSync(join(tmpdir(), "pupitre-fork-"));
  const argsFile = join(dir, "args");
  const repo = join(dir, "repo");
  mkdirSync(repo);
  runGit(repo, "init", "-q", "-b", "main");
  runGit(repo, "config", "user.email", "git@example.test");
  runGit(repo, "config", "user.name", "Git Fixture");
  writeFileSync(join(repo, "README.md"), "base\n");
  runGit(repo, "add", ".");
  runGit(repo, "commit", "-qm", "socle");
  writeFileSync(join(repo, "README.md"), "en cours\n");
  const id = await startedClaudeConversation(repo);
  const before = await eventsOf(id);

  process.env.FAKE_PERSISTENT_ARGS = argsFile;
  const messagesFile = join(dir, "messages");
  process.env.FAKE_BTW_MESSAGES = messagesFile;
  const copyPath = () => current!.deps.conversations.get(copyId)!.worktree_path!;
  let copyId = "";
  try {
    const forked = await postJson(`/api/conversations/${id}/fork`, { message: "ajoute les tests" });
    expect(forked.status).toBe(201);
    const { conversation } = await forked.json() as { conversation: { id: string; title: string; worktree_path: string; worktree_paths: string[]; created_on_branch: string; continued_from: string | null } };
    copyId = conversation.id;
    expect(conversation).toMatchObject({ title: "ajoute les tests", created_on_branch: "main-fork", continued_from: null });
    expect(conversation.worktree_path).not.toBe(repo);
    expect(conversation.worktree_paths).toEqual([conversation.worktree_path]);
    expect(readFileSync(join(conversation.worktree_path, "README.md"), "utf8")).toBe("en cours\n");
    await waitForPersistedEvent(copyId, (event) => event.type === "status" && event.state === "done");
    await waitForRunnerIdle(copyId);
    expect((await postJson(`/api/conversations/${copyId}/messages`, { message: "suite" })).ok).toBe(true);
    await waitForRunnerIdle(copyId);
  } finally {
    delete process.env.FAKE_PERSISTENT_ARGS;
    delete process.env.FAKE_BTW_MESSAGES;
  }
  const [first, second] = readFileSync(messagesFile, "utf8").trim().split("\n")
    .map((line) => (JSON.parse(line) as { message: { content: Array<{ text: string }> } }).message.content[0]!.text);
  expect(first).toStartWith("ajoute les tests");
  expect(first).toContain(`Tu es une copie de la conversation « Nouvelle tâche » (${id})`);
  expect(first).toContain(`\`${copyPath()}\`, branche \`main-fork\`, copie de \`${repo}\`. Les modifications non commitées de l’original y ont été reprises`);
  expect(second).toStartWith("suite");
  expect(second).not.toContain("Tu es une copie");

  const args = readFileSync(argsFile, "utf8").split("\n");
  expect(args.slice(args.indexOf("-r"), args.indexOf("-r") + 3)).toEqual(["-r", "S-btw", "--fork-session"]);

  const added = (await eventsOf(id)).slice(before.length);
  expect(added).toHaveLength(1);
  expect(added[0]).toMatchObject({ type: "fork-ref", role: "copy", conversationId: copyId, label: "ajoute les tests", branch: "main-fork" });
  const copyEvents = await eventsOf(copyId);
  expect(copyEvents[0]).toMatchObject({ type: "fork-ref", role: "source", conversationId: id, branch: "main-fork" });
  expect(copyEvents.find((event) => event.type === "user-message")).toMatchObject({ text: "ajoute les tests" });
  expect(current!.deps.conversations.get(copyId)).toMatchObject({ cli_session_id: "S-btw", fork_session_id: "S-btw", fork_preamble: null });
  expect(current!.deps.conversations.get(id)).toMatchObject({ worktree_path: null, fork_session_id: null });
}));

test("/fork hors dépôt Git travaille dans le même dossier", () => withFakeClaude(async () => {
  const folder = mkdtempSync(join(tmpdir(), "pupitre-fork-plain-"));
  const id = await startedClaudeConversation(folder);
  const forked = await postJson(`/api/conversations/${id}/fork`, { message: "continue ici" });
  expect(forked.status).toBe(201);
  const { conversation } = await forked.json() as { conversation: { id: string; worktree_path: string | null } };
  expect(conversation.worktree_path).toBeNull();
  expect(current!.deps.conversations.get(conversation.id)!.fork_session_id).toBe("S-btw");
  await waitForRunnerIdle(conversation.id);
}));

test("/fork refuse une consigne vide, une conversation inconnue, neuve ou d'un autre agent", () => withFakeClaude(async () => {
  const id = await startedClaudeConversation(mkdtempSync(join(tmpdir(), "pupitre-fork-refus-")));
  expect((await postJson(`/api/conversations/${id}/fork`, { message: "  " })).status).toBe(400);
  expect((await postJson("/api/conversations/inconnue/fork", { message: "x" })).status).toBe(404);
  const source = current!.deps.conversations.get(id)!;
  const neuve = current!.deps.conversations.create({ projectId: source.project_id, provider: "claude", model: "haiku", firstMessage: "neuve" });
  expect((await postJson(`/api/conversations/${neuve.id}/fork`, { message: "x" })).status).toBe(400);
  const codex = current!.deps.conversations.create({ projectId: source.project_id, provider: "codex", model: "gpt-5.6-luna", firstMessage: "codex" });
  current!.deps.conversations.setCliSessionId(codex.id, "S-codex");
  expect((await postJson(`/api/conversations/${codex.id}/fork`, { message: "x" })).status).toBe(400);
}));

test("la photo de profil est une image du dossier media, effaçable", async () => {
  const name = current!.deps.media.importBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), "jpg");
  const saved = await putJson("/api/settings", { userAvatar: name });
  expect(await saved.json()).toMatchObject({ userAvatar: name });
  expect((await putJson("/api/settings", { userAvatar: "absente.jpg" })).status).toBe(400);
  expect((await putJson("/api/settings", { userAvatar: "../pupitre.db" })).status).toBe(400);
  expect((await putJson("/api/settings", { userAvatar: current!.deps.media.importBytes(new Uint8Array([1]), "pdf") })).status).toBe(400);
  expect(await (await putJson("/api/settings", { userAvatar: null })).json()).toMatchObject({ userAvatar: null });
});

test("le chemin des fichiers déposés est un réglage booléen", async () => {
  const saved = await putJson("/api/settings", { droppedFilePaths: true });
  expect(await saved.json()).toMatchObject({ droppedFilePaths: true });
  expect((await putJson("/api/settings", { droppedFilePaths: "oui" })).status).toBe(400);
});
