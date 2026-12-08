import { test, expect, beforeEach } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db";
import { ProjectStore } from "../src/stores/projects";
import { ConversationStore } from "../src/stores/conversations";
import { MediaStore } from "../src/media";
import { ConversationRunner, PREAMBLE_PHASE_DELAY_MS, sweepOrphanedRuns } from "../src/runner";
import { codexAppServer } from "../src/adapters/codex-app-server";
import { QuotaTracker } from "../src/quotas";
import { INTERRUPTED_BY_RESTART, type AppEvent } from "../src/events";
import { GitProjectService } from "../src/git";
import type { Database } from "bun:sqlite";
import { SkillInventory } from "../src/skills";
import { claudeSessions } from "../src/adapters/claude-session";

let runner: ConversationRunner;
let convs: ConversationStore;
let projects: ProjectStore;
let projectId: string;
let broadcast: AppEvent[];
let db: Database;
let dataDir: string;

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "pupitre-"));
  dataDir = dir;
  db = openDb(dir);
  projects = new ProjectStore(db);
  projectId = projects.create({ name: "p", path: "/tmp" }).id;
  convs = new ConversationStore(db);
  broadcast = [];
  process.env.PUPITRE_CLAUDE_BIN = join(import.meta.dir, "fake-bins/fake-claude");
  runner = new ConversationRunner(convs, projects, new MediaStore(dir),
    (_convId, event) => broadcast.push(event), new QuotaTracker(db), () => 4321);
});

test("tague tous les commits créés pendant un tour avec la conversation", async () => {
  const repo = mkdtempSync(join(tmpdir(), "pupitre-turn-git-"));
  const git = (...args: string[]) => {
    const result = Bun.spawnSync(["git", ...args], { cwd: repo });
    if (result.exitCode !== 0) throw new Error(result.stderr.toString());
    return result.stdout.toString().trim();
  };
  git("init", "-q", "-b", "main");
  git("config", "user.email", "turn@example.test");
  git("config", "user.name", "Turn Git");
  writeFileSync(join(repo, "base.txt"), "base\n");
  git("add", ".");
  git("commit", "-qm", "base");
  const project = projects.create({ name: "repo", path: repo });
  const conversation = convs.create({
    projectId: project.id,
    provider: "claude",
    model: "haiku",
    firstMessage: "committe",
  });
  const fake = join(repo, "fake-claude-commit");
  const fixture = join(import.meta.dir, "fixtures/claude-basic.jsonl");
  writeFileSync(fake, `#!/usr/bin/env bash
printf 'one\n' > "$FAKE_REPO/one.txt"
git -C "$FAKE_REPO" add one.txt
git -C "$FAKE_REPO" commit -qm one
printf 'two\n' > "$FAKE_REPO/two.txt"
git -C "$FAKE_REPO" add two.txt
git -C "$FAKE_REPO" commit -qm two
cat "${fixture}"
`);
  chmodSync(fake, 0o755);
  process.env.PUPITRE_CLAUDE_BIN = fake;
  process.env.FAKE_REPO = repo;
  const gitView = new GitProjectService(db, projects);
  const linkedOf = () => gitView.snapshot(project.id).commits.filter(
    (commit) => commit.conversations.some((item) => item.id === conversation.id),
  ).length;
  let linkedWhenDone = null as number | null;
  const trackedRunner = new ConversationRunner(
    convs,
    projects,
    new MediaStore(dataDir),
    (_conversationId, event) => {
      if (event.type === "status" && event.state !== "running") linkedWhenDone = linkedOf();
    },
    new QuotaTracker(db),
    () => 4321,
    gitView,
  );

  try {
    await trackedRunner.runTurn(conversation.id, "committe deux fois", []);
    const linked = gitView.snapshot(project.id).commits.filter(
      (commit) => commit.subject === "one" || commit.subject === "two",
    );
    expect(linked).toHaveLength(2);
    expect(linked.every((commit) =>
      commit.conversations.some((item) => item.id === conversation.id),
    )).toBe(true);
    expect(linkedWhenDone).toBe(2);
  } finally {
    delete process.env.FAKE_REPO;
  }
});

test("un tour persiste user-message + événements, capture le session id, diffuse en live", async () => {
  const c = convs.create({ projectId, provider: "claude", model: "haiku", firstMessage: "salut" });
  await runner.runTurn(c.id, "salut", []);
  const stored = convs.listEvents(c.id);
  expect(stored[0]).toMatchObject({ type: "user-message", text: "salut" });
  expect(stored.some((event) => event.type === "session")).toBe(true);
  expect(convs.get(c.id)!.cli_session_id).not.toBeNull();
  expect(broadcast.length).toBeGreaterThan(2);
  const streamedDeltas = broadcast.filter((event) => event.type === "text-delta");
  const replayDeltas = stored.filter((event) => event.type === "text-delta");
  expect(streamedDeltas.length).toBeGreaterThanOrEqual(replayDeltas.length);
  expect(replayDeltas.map((event) => event.text).join(""))
    .toBe(streamedDeltas.map((event) => event.text).join(""));
});

test("la surcharge conversation reste prioritaire sur l'autonomie du projet", async () => {
  const argsFile = join(dataDir, "claude-override-args");
  process.env.FAKE_CLAUDE_ARGS_FILE = argsFile;
  projects.setPermissionMode(projectId, "bypassPermissions");
  const conversation = convs.create({
    projectId,
    provider: "claude",
    model: "haiku",
    permissionMode: "plan",
    firstMessage: "priorité",
  });

  await runner.runTurn(conversation.id, "priorité", []);

  const args = readFileSync(argsFile, "utf8");
  expect(args).toContain("--permission-mode plan");
  expect(args).not.toContain("--dangerously-skip-permissions");
});

test("Claude reçoit l'autonomie héritée du projet à chaque nouveau tour", async () => {
  const argsFile = join(dataDir, "claude-inherited-args");
  process.env.FAKE_CLAUDE_ARGS_FILE = argsFile;
  projects.setPermissionMode(projectId, "dontAsk");
  const conversation = convs.create({
    projectId,
    provider: "claude",
    model: "haiku",
    permissionMode: null,
    firstMessage: "hérite",
  });

  await runner.runTurn(conversation.id, "hérite", []);
  expect(readFileSync(argsFile, "utf8")).toContain("--permission-mode dontAsk");

  projects.setPermissionMode(projectId, "bypassPermissions");
  await runner.runTurn(conversation.id, "nouveau défaut", []);
  expect(readFileSync(argsFile, "utf8")).toContain("--permission-mode bypassPermissions");
});

test("une conversation multi-dépôts expose tous ses worktrees et les nomme dans le prompt", async () => {
  const argsFile = join(dataDir, "claude-workspaces-args");
  const stdinFile = join(dataDir, "claude-workspaces-stdin");
  process.env.FAKE_CLAUDE_ARGS_FILE = argsFile;
  process.env.FAKE_CLAUDE_STDIN_FILE = stdinFile;
  process.env.PUPITRE_CLAUDE_PERSISTENT = "0";
  const paths = [join(dataDir, "hapigator-TECH-1"), join(dataDir, "reactor-TECH-1")];
  for (const path of paths) mkdirSync(path);
  const conversation = convs.create({
    projectId,
    provider: "claude",
    model: "haiku",
    worktreePath: paths[0],
    worktreePaths: paths,
    firstMessage: "full stack",
  });

  try {
    await runner.runTurn(conversation.id, "implémente", []);

    const args = readFileSync(argsFile, "utf8");
    expect(args).toContain(paths[1]!);
    const input = JSON.parse(readFileSync(stdinFile, "utf8"));
    expect(input.message.content[0].text).toContain(paths.join("\n- "));
  } finally {
    delete process.env.FAKE_CLAUDE_ARGS_FILE;
    delete process.env.FAKE_CLAUDE_STDIN_FILE;
    delete process.env.PUPITRE_CLAUDE_PERSISTENT;
  }
});

test("Grok reçoit l'autonomie héritée du projet", async () => {
  const argsFile = join(dataDir, "grok-inherited-args");
  process.env.PUPITRE_GROK_BIN = join(import.meta.dir, "fake-bins/fake-grok");
  process.env.FAKE_GROK_ARGS_FILE = argsFile;
  process.env.FAKE_GROK_PROMPT_FILE = join(dataDir, "grok-inherited-prompt");
  projects.setPermissionMode(projectId, "bypassPermissions");
  const conversation = convs.create({
    projectId,
    provider: "grok",
    model: "grok-4.6",
    permissionMode: null,
    firstMessage: "hérite",
  });

  await runner.runTurn(conversation.id, "hérite", []);

  const args = readFileSync(argsFile, "utf8");
  expect(args).toContain("--permission-mode bypassPermissions");
  expect(args).toContain("--always-approve");
});

test("mesure l'attente du premier retour et la durée totale du tour", async () => {
  const c = convs.create({
    projectId,
    provider: "claude",
    model: "haiku",
    firstMessage: "chronomètre",
  });

  await runner.runTurn(c.id, "chronomètre", []);

  const timings = convs.listEvents(c.id)
    .filter((event) => event.type === "turn-timing");
  expect(timings).toHaveLength(3);
  expect(timings[0]).toMatchObject({
    type: "turn-timing",
    phase: "started",
  });
  expect(timings[1]).toMatchObject({
    type: "turn-timing",
    phase: "first-response",
  });
  expect(timings[2]).toMatchObject({
    type: "turn-timing",
    phase: "completed",
  });
  if (timings[2]?.type !== "turn-timing") throw new Error("timing terminal absent");
  expect(timings[2].firstResponseAt).toBeString();
  expect(Date.parse(timings[2].completedAt ?? "")).toBeGreaterThanOrEqual(
    Date.parse(timings[2].firstResponseAt ?? ""),
  );
});

test("notifie la fin d'une tâche longue hors routine", async () => {
  const notifications: Array<{ kind: string; conversation_id: string | null }> = [];
  const notifyingRunner = new ConversationRunner(
    convs,
    projects,
    new MediaStore(dataDir),
    () => {},
    new QuotaTracker(db),
    () => 4321,
    undefined,
    undefined,
    (notification) => notifications.push(notification),
    () => 0,
  );
  const conversation = convs.create({
    projectId,
    provider: "claude",
    model: "haiku",
    firstMessage: "travail long",
  });

  await notifyingRunner.runTurn(conversation.id, "travail long", []);

  expect(notifications).toEqual([
    expect.objectContaining({
      kind: "long-task",
      conversation_id: conversation.id,
    }),
  ]);
});

test("transmet l'effort de la conversation à l'adapter", async () => {
  const argsFile = join(mkdtempSync(join(tmpdir(), "pupitre-effort-")), "args");
  process.env.FAKE_CLAUDE_ARGS_FILE = argsFile;
  const c = convs.create({
    projectId,
    provider: "claude",
    model: "haiku",
    effort: "xhigh",
    firstMessage: "analyse",
  });

  try {
    await runner.runTurn(c.id, "analyse", []);
    expect(readFileSync(argsFile, "utf8")).toContain("--effort xhigh");
  } finally {
    delete process.env.FAKE_CLAUDE_ARGS_FILE;
  }
});

test("injecte un prompt Codex invoqué dans un tour Claude sans altérer le message persisté", async () => {
  const home = join(dataDir, "home");
  const promptPath = join(home, ".codex/prompts/review.md");
  mkdirSync(join(home, ".codex/prompts"), { recursive: true });
  writeFileSync(promptPath, "# Review croisée\n\nInspecte les régressions.");
  const skills = new SkillInventory(db, projects, { homeDir: home });
  skills.refresh();
  const bridgedRunner = new ConversationRunner(
    convs,
    projects,
    new MediaStore(dataDir),
    (_conversationId, event) => broadcast.push(event),
    new QuotaTracker(db),
    () => 4321,
    undefined,
    skills,
  );
  const argsFile = join(dataDir, "bridge-args");
  const stdinFile = join(dataDir, "bridge-stdin");
  process.env.FAKE_CLAUDE_ARGS_FILE = argsFile;
  process.env.FAKE_CLAUDE_STDIN_FILE = stdinFile;
  const conversation = convs.create({
    projectId,
    provider: "claude",
    model: "haiku",
    firstMessage: "$review vérifie",
  });

  try {
    await bridgedRunner.runTurn(conversation.id, "$review vérifie", []);
    expect(readFileSync(stdinFile, "utf8")).toContain("Inspecte les régressions.");
    expect(convs.listEvents(conversation.id)[0]).toMatchObject({
      type: "user-message",
      text: "$review vérifie",
    });
  } finally {
    delete process.env.FAKE_CLAUDE_ARGS_FILE;
    delete process.env.FAKE_CLAUDE_STDIN_FILE;
  }
});

test("PUPITRE_CODEX_MODE=exec retombe sur l'adapter codex exec, vitesse comprise", async () => {
  const argsFile = join(mkdtempSync(join(tmpdir(), "pupitre-speed-")), "args");
  const previousCodexBin = process.env.PUPITRE_CODEX_BIN;
  const previousArgsFile = process.env.FAKE_CODEX_ARGS_FILE;
  process.env.PUPITRE_CODEX_MODE = "exec";
  process.env.PUPITRE_CODEX_BIN = join(import.meta.dir, "fake-bins/fake-codex");
  process.env.FAKE_CODEX_ARGS_FILE = argsFile;
  const c = convs.create({
    projectId,
    provider: "codex",
    model: "gpt-5.6-luna",
    speed: "fast",
    firstMessage: "vite",
  });

  try {
    await runner.runTurn(c.id, "vite", []);
    expect(readFileSync(argsFile, "utf8")).toContain(
      '--enable fast_mode -c service_tier="fast"',
    );
  } finally {
    delete process.env.PUPITRE_CODEX_MODE;
    if (previousCodexBin === undefined) delete process.env.PUPITRE_CODEX_BIN;
    else process.env.PUPITRE_CODEX_BIN = previousCodexBin;
    if (previousArgsFile === undefined) delete process.env.FAKE_CODEX_ARGS_FILE;
    else process.env.FAKE_CODEX_ARGS_FILE = previousArgsFile;
  }
});

test("provider codex par défaut : passe par l'app-server et persiste le threadId", async () => {
  const previousCodexBin = process.env.PUPITRE_CODEX_BIN;
  process.env.PUPITRE_CODEX_BIN = join(import.meta.dir, "fake-bins/fake-codex-app-server");
  const c = convs.create({
    projectId,
    provider: "codex",
    model: "gpt-5.6-luna",
    firstMessage: "salut",
  });

  try {
    await runner.runTurn(c.id, "salut", []);
    const stored = convs.listEvents(c.id);
    expect(stored.some((event) => event.type === "text-delta")).toBe(true);
    expect(stored.some((event) => event.type === "rate-limit")).toBe(true);
    expect(convs.get(c.id)!.cli_session_id).toBe("fake-thread-0001");
    expect(stored.at(-1)).toMatchObject({ type: "status", state: "done" });
  } finally {
    codexAppServer.shutdown();
    if (previousCodexBin === undefined) delete process.env.PUPITRE_CODEX_BIN;
    else process.env.PUPITRE_CODEX_BIN = previousCodexBin;
  }
});

test("oriente un tour Codex actif et persiste la précision dans le même tour", async () => {
  const previousCodexBin = process.env.PUPITRE_CODEX_BIN;
  process.env.PUPITRE_CODEX_BIN = join(import.meta.dir, "fake-bins/fake-codex-app-server");
  process.env.FAKE_APP_SERVER_HANG = "1";
  const conversation = convs.create({
    projectId,
    provider: "codex",
    model: "gpt-5.6-luna",
    firstMessage: "commence",
  });
  const turn = runner.runTurn(conversation.id, "commence", []);

  try {
    const deadline = Date.now() + 2_000;
    while (convs.get(conversation.id)?.cli_session_id === null && Date.now() < deadline) {
      await Bun.sleep(10);
    }
    expect(await runner.steerTurn(conversation.id, "j'ai oublié ce point", []))
      .toBe(true);
    expect(convs.listEvents(conversation.id)).toContainEqual(expect.objectContaining({
      type: "user-message",
      text: "j'ai oublié ce point",
      steering: true,
    }));
  } finally {
    await runner.cancelTurn(conversation.id);
    await turn;
    codexAppServer.shutdown();
    delete process.env.FAKE_APP_SERVER_HANG;
    if (previousCodexBin === undefined) delete process.env.PUPITRE_CODEX_BIN;
    else process.env.PUPITRE_CODEX_BIN = previousCodexBin;
  }
});

test("oriente un tour Claude actif et persiste la précision dans le même tour", async () => {
  const steerFile = join(dataDir, "claude-steer");
  process.env.FAKE_CLAUDE_HANG = "1";
  process.env.FAKE_CLAUDE_STEER_FILE = steerFile;
  const conversation = convs.create({
    projectId,
    provider: "claude",
    model: "haiku",
    firstMessage: "commence",
  });
  const turn = runner.runTurn(conversation.id, "commence", []);

  try {
    expect(await runner.steerTurn(conversation.id, "j'ai oublié ce point", []))
      .toBe(true);
    await turn;
    expect(readFileSync(steerFile, "utf8")).toContain("j'ai oublié ce point");
    expect(convs.listEvents(conversation.id)).toContainEqual(expect.objectContaining({
      type: "user-message",
      text: "j'ai oublié ce point",
      steering: true,
    }));
  } finally {
    delete process.env.FAKE_CLAUDE_HANG;
    delete process.env.FAKE_CLAUDE_STEER_FILE;
  }
});

test("deux tours simultanés sur la même conversation → le second est refusé", async () => {
  const c = convs.create({ projectId, provider: "claude", model: "haiku", firstMessage: "x" });
  const firstTurn = runner.runTurn(c.id, "a", []);
  await expect(runner.runTurn(c.id, "b", [])).rejects.toThrow("déjà en cours");
  await firstTurn;
});

test("deux tours simultanés sur deux conversations différentes aboutissent", async () => {
  const first = convs.create({
    projectId,
    provider: "claude",
    model: "haiku",
    firstMessage: "premier",
  });
  const second = convs.create({
    projectId,
    provider: "claude",
    model: "haiku",
    firstMessage: "second",
  });

  await Promise.all([
    runner.runTurn(first.id, "premier", []),
    runner.runTurn(second.id, "second", []),
  ]);

  expect(convs.listEvents(first.id).at(-1)).toMatchObject({
    type: "status",
    state: "done",
  });
  expect(convs.listEvents(second.id).at(-1)).toMatchObject({
    type: "status",
    state: "done",
  });
});

test("le sweep marque en erreur un status running orphelin", () => {
  const c = convs.create({ projectId, provider: "claude", model: "haiku", firstMessage: "x" });
  const runningId = convs.appendEvent(c.id, { type: "status", state: "running" });

  sweepOrphanedRuns(convs);

  expect(convs.listEvents(c.id).at(-1)).toMatchObject({
    id: runningId,
    type: "status",
    state: "error",
    error: "interrompu (sidecar redémarré)",
  });
});

test("cancelTurn annule le process actif et déverrouille la conversation", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pupitre-cancel-"));
  const hangingBin = join(dir, "fake-claude-hanging");
  writeFileSync(hangingBin, "#!/bin/sh\nexec sleep 30\n");
  chmodSync(hangingBin, 0o755);
  process.env.PUPITRE_CLAUDE_BIN = hangingBin;
  const c = convs.create({
    projectId,
    provider: "claude",
    model: "haiku",
    firstMessage: "x",
  });

  const turn = runner.runTurn(c.id, "bloque", []);
  expect(runner.isRunning(c.id)).toBe(true);
  expect(await runner.cancelTurn(c.id)).toBe(true);
  await turn;

  expect(runner.isRunning(c.id)).toBe(false);
  expect(convs.listEvents(c.id).at(-1)).toMatchObject({
    type: "status",
    state: "error",
    error: "annulé",
  });
});

test("abortAll annule tous les tours en vol et rend la main sans attendre", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pupitre-abort-all-"));
  const hangingBin = join(dir, "fake-claude-hanging");
  writeFileSync(hangingBin, "#!/bin/sh\nexec sleep 30\n");
  chmodSync(hangingBin, 0o755);
  process.env.PUPITRE_CLAUDE_BIN = hangingBin;

  const first = convs.create({
    projectId,
    provider: "claude",
    model: "haiku",
    firstMessage: "a",
  });
  const second = convs.create({
    projectId,
    provider: "claude",
    model: "haiku",
    firstMessage: "b",
  });

  const turns = [
    runner.runTurn(first.id, "bloque", []),
    runner.runTurn(second.id, "bloque", []),
  ];
  expect(runner.activeTurns()).toHaveLength(2);

  // L'arrêt du sidecar sort avant qu'un `await` se résolve : le compte doit
  // être connu au retour, pas après.
  expect(runner.abortAll()).toBe(2);
  await Promise.all(turns);

  expect(runner.isRunning(first.id)).toBe(false);
  expect(runner.isRunning(second.id)).toBe(false);
  for (const conversation of [first, second]) {
    expect(convs.listEvents(conversation.id).at(-1)).toMatchObject({
      type: "status",
      state: "error",
      error: INTERRUPTED_BY_RESTART,
    });
  }
});

test("une réaction de Claude entre deux tours devient un tour autonome persisté", async () => {
  process.env.PUPITRE_CLAUDE_BIN = join(import.meta.dir, "fake-bins/fake-claude-background");
  process.env.FAKE_BACKGROUND_REACT = "1";
  const c = convs.create({ projectId, provider: "claude", model: "haiku", firstMessage: "x" });
  try {
    await runner.runTurn(c.id, "lance la recette en fond", []);
    const limite = performance.now() + 3_000;
    while (!convs.listEvents(c.id).some((event) => event.type === "text-final" && event.text === "recette finie")
      && performance.now() < limite) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await new Promise((resolve) => setTimeout(resolve, 50));

    const types = convs.listEvents(c.id).map((event) => event.type === "status" ? `status:${event.state}` : event.type);
    const autonome = types.slice(types.lastIndexOf("status:done", types.length - 2) + 1);
    expect(autonome).toEqual([
      "turn-timing",
      "status:running",
      "background-task",
      "turn-timing",
      "text-final",
      "turn-timing",
      "status:done",
    ]);
    expect(types.filter((type) => type === "user-message")).toHaveLength(1);
    expect(runner.isRunning(c.id)).toBe(false);
    expect(runner.activity.isBusy(c.id)).toBe(false);
  } finally {
    delete process.env.FAKE_BACKGROUND_REACT;
    claudeSessions.shutdown();
  }
});

test("le message de l'utilisateur est enregistré avant que le préambule du tour n'arrive", async () => {
  const c = convs.create({ projectId, provider: "claude", model: "haiku", firstMessage: "salut" });
  let deliver!: (preamble: string) => void;
  const preamble = new Promise<string>((resolve) => { deliver = resolve; });

  const turn = runner.runTurn(c.id, "salut", [], [], { preamble });
  await Bun.sleep(10);
  expect(convs.listEvents(c.id).map((event) => event.type)).toEqual(["user-message", "turn-timing"]);
  expect(runner.isRunning(c.id)).toBe(true);

  deliver("Contexte du ticket");
  expect((await turn).state).toBe("done");
});

test("annuler pendant l'attente du préambule clôt le tour sans lancer le provider", async () => {
  const c = convs.create({ projectId, provider: "claude", model: "haiku", firstMessage: "x" });
  let deliver!: (preamble: string) => void;
  const preamble = new Promise<string>((resolve) => { deliver = resolve; });

  const turn = runner.runTurn(c.id, "x", [], [], { preamble });
  const cancelled = runner.cancelTurn(c.id);
  deliver("trop tard");
  await Promise.all([turn, cancelled]);

  const events = convs.listEvents(c.id);
  expect(events.some((event) => event.type === "session")).toBe(false);
  expect(events.at(-1)).toMatchObject({ type: "status", state: "error", error: "annulé" });
  expect(runner.isRunning(c.id)).toBe(false);
});

test("un préambule lent affiche sa phase pendant l'attente, puis l'efface", async () => {
  const c = convs.create({ projectId, provider: "claude", model: "haiku", firstMessage: "salut" });
  let deliver!: (preamble: string) => void;
  const preamble = new Promise<string>((resolve) => { deliver = resolve; });

  const turn = runner.runTurn(c.id, "salut", [], [], { preamble, preamblePhase: "ticket_context" });
  await Bun.sleep(PREAMBLE_PHASE_DELAY_MS + 50);
  const shown = broadcast.filter((event) => event.type === "turn-phase");
  expect(shown).toHaveLength(1);
  expect(shown[0]).toMatchObject({ type: "turn-phase", phase: "ticket_context" });

  deliver("Contexte du ticket");
  await turn;
  expect(broadcast.filter((event) => event.type === "turn-phase").at(1))
    .toMatchObject({ type: "turn-phase", phase: "" });
});

test("un préambule rapide n'affiche aucune phase", async () => {
  const c = convs.create({ projectId, provider: "claude", model: "haiku", firstMessage: "salut" });
  await runner.runTurn(c.id, "salut", [], [], {
    preamble: Promise.resolve("Contexte"),
    preamblePhase: "ticket_context",
  });
  expect(broadcast.some((event) => event.type === "turn-phase" && event.phase === "ticket_context")).toBe(false);
});

test("un message tapé sur claude.ai devient un tour persisté qui commence par lui", async () => {
  process.env.PUPITRE_CLAUDE_BIN = join(import.meta.dir, "fake-bins/fake-claude-remote");
  process.env.FAKE_REMOTE_PHONE = "1";
  const c = convs.create({ projectId, provider: "claude", model: "haiku", firstMessage: "x" });
  convs.setCliSessionId(c.id, "S-distant");
  try {
    const status = await runner.setRemoteControl(c.id, true);
    expect(status).toEqual({ enabled: true, url: "https://claude.ai/code/session_faux", live: true });
    expect(convs.get(c.id)?.remote_control_url).toBe("https://claude.ai/code/session_faux");

    const limite = performance.now() + 3_000;
    while (!convs.listEvents(c.id).some((event) => event.type === "status" && event.state === "done")
      && performance.now() < limite) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    const events = convs.listEvents(c.id);
    expect(events[0]).toMatchObject({ type: "user-message", text: "depuis le téléphone", remote: true });
    expect(events[0]).not.toHaveProperty("steering");
    expect(events.map((event) => event.type === "status" ? `status:${event.state}` : event.type)).toEqual([
      "user-message",
      "turn-timing",
      "status:running",
      "turn-timing",
      "text-final",
      "turn-timing",
      "status:done",
    ]);
    expect(runner.isRunning(c.id)).toBe(false);

    expect(await runner.setRemoteControl(c.id, false)).toEqual({
      enabled: false,
      url: "https://claude.ai/code/session_faux",
      live: false,
    });
  } finally {
    delete process.env.FAKE_REMOTE_PHONE;
    claudeSessions.shutdown();
  }
});

test("une conversation suivie demande l'inscription à chaque tour Claude", async () => {
  process.env.PUPITRE_CLAUDE_BIN = join(import.meta.dir, "fake-bins/fake-claude-remote");
  const c = convs.create({ projectId, provider: "claude", model: "haiku", firstMessage: "x" });
  try {
    const status = await runner.setRemoteControl(c.id, true);
    expect(status).toEqual({ enabled: true, url: null, live: false });

    expect((await runner.runTurn(c.id, "salut", [])).state).toBe("done");
    const limite = performance.now() + 3_000;
    while (!runner.remoteControlStatus(c.id)?.live && performance.now() < limite) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(runner.remoteControlStatus(c.id)).toEqual({
      enabled: true,
      url: "https://claude.ai/code/session_faux",
      live: true,
    });
    expect(convs.listEvents(c.id).filter((event) => event.type === "user-message")).toHaveLength(1);
  } finally {
    claudeSessions.shutdown();
  }
});

test("archiver une conversation suivie coupe le suivi et arrête son process", async () => {
  process.env.PUPITRE_CLAUDE_BIN = join(import.meta.dir, "fake-bins/fake-claude-remote");
  const c = convs.create({ projectId, provider: "claude", model: "haiku", firstMessage: "x" });
  convs.setCliSessionId(c.id, "S-distant");
  try {
    expect((await runner.setRemoteControl(c.id, true))?.live).toBe(true);
    expect(claudeSessions.size()).toBe(1);

    runner.retireConversation(c.id);

    expect(runner.remoteControlStatus(c.id)).toMatchObject({ enabled: false, live: false });
    expect(claudeSessions.size()).toBe(0);
  } finally {
    claudeSessions.shutdown();
  }
});

test("la demande ouvre le message envoyé au CLI, avant le contexte et la consigne de format", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pupitre-ordre-"));
  const received = join(dir, "stdin.jsonl");
  const fake = join(dir, "fake-claude-stdin");
  writeFileSync(fake, `#!/usr/bin/env bash
printf '{"type":"system","subtype":"init","session_id":"S-ordre","model":"faux"}\\n'
while IFS= read -r ligne; do
  printf '%s\\n' "$ligne" >> "${received}"
  printf '{"type":"assistant","message":{"content":[{"type":"text","text":"ok"}]}}\\n'
  printf '{"type":"result","subtype":"success","result":"ok"}\\n'
done
`);
  chmodSync(fake, 0o755);
  process.env.PUPITRE_CLAUDE_BIN = fake;
  const c = convs.create({ projectId, provider: "claude", model: "haiku", firstMessage: "x" });
  try {
    const outcome = await runner.runTurn(c.id, "Corrige le bouton", [], [], {
      preamble: Promise.resolve("# Reprise du ticket TECH-1"),
    });
    expect(outcome.state).toBe("done");

    const line = JSON.parse(readFileSync(received, "utf8").trim().split("\n")[0]!);
    const text: string = line.message.content[0].text;
    expect(text.startsWith("Corrige le bouton\n\n---\n\n# Reprise du ticket TECH-1")).toBe(true);
    expect(text.indexOf("# Reprise du ticket TECH-1")).toBeLessThan(text.indexOf("[Format de réponse — Pupitre]"));
  } finally {
    claudeSessions.shutdown();
  }
});

test("un process lancé d'avance sert le premier tour de la conversation créée sous son identifiant", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pupitre-prewarm-"));
  const pids = join(dir, "pids");
  const fake = join(dir, "fake-claude-persistant");
  writeFileSync(fake, `#!/usr/bin/env bash
echo "$$ $*" >> "${pids}"
while read -r _; do
  cat "${join(import.meta.dir, "fixtures/claude-basic.jsonl")}"
done
`);
  chmodSync(fake, 0o755);
  process.env.PUPITRE_CLAUDE_BIN = fake;
  const launches = () => readFileSync(pids, "utf8").trim().split("\n");
  try {
    const id = crypto.randomUUID();
    runner.prewarm(id, { projectId, model: "opus-5.5", effort: "low", title: "Appel vocal" });
    for (let i = 0; i < 100 && !(await Bun.file(pids).exists()); i++) await Bun.sleep(20);

    const conversation = convs.create({ id, projectId, provider: "claude", model: "opus-5.5", effort: "low", firstMessage: "Appel vocal" });
    expect(conversation.id).toBe(id);
    const outcome = await runner.runTurn(id, "Appel vocal", [], [], { responseFormat: false });

    expect(outcome.state).toBe("done");
    expect(launches()).toHaveLength(1);
    expect(launches()[0]).toContain("--name Appel vocal");
  } finally {
    claudeSessions.shutdown();
  }
});

test("un tour autonome importe les captures locales citées par l'agent", () => {
  const root = mkdtempSync(join(tmpdir(), "pupitre-autonome-"));
  const capture = join(root, "apres.png");
  writeFileSync(capture, new Uint8Array([137, 80, 78, 71]));
  const project = projects.create({ name: "autonome", path: root });
  const conversation = convs.create({ projectId: project.id, provider: "claude", model: "haiku", firstMessage: "lance un fork" });
  const open = (runner as unknown as {
    openAutonomousTurn(id: string, controls: { steer: () => Promise<void>; cancel: () => void }): (event: AppEvent) => void;
  }).openAutonomousTurn.bind(runner);

  const emit = open(conversation.id, { steer: async () => {}, cancel: () => {} });
  emit({ type: "text-final", text: `![Après](${capture} "Le fil après le fork")` });
  emit({ type: "status", state: "done" });

  const final = convs.listEvents(conversation.id).find((event) => event.type === "text-final");
  expect(final?.type === "text-final" ? final.text : "").toMatch(/^!\[Après\]\(\/media\/[\w-]+\.png "Le fil après le fork"\)$/u);
});
