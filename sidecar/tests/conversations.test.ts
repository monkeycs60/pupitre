import { test, expect, beforeEach } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db";
import { ProjectStore } from "../src/stores/projects";
import { ConversationStore } from "../src/stores/conversations";

let convs: ConversationStore;
let projectId: string;
let db: ReturnType<typeof openDb>;
beforeEach(() => {
  db = openDb(mkdtempSync(join(tmpdir(), "pupitre-test-")));
  projectId = new ProjectStore(db).create({ name: "p", path: "/tmp/p" }).id;
  convs = new ConversationStore(db);
});

test("crée une conversation avec titre dérivé du premier message", () => {
  const c = convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "Corrige le bug du lightbox sur mobile s'il te plaît" });
  expect(c.title).toBe("Corrige le bug du lightbox sur mobile s'il te plaît");
  expect(c.cli_session_id).toBeNull();
  expect(c.effort).toBeNull();
  expect(c.speed).toBeNull();
});

test("persiste tous les worktrees d'une conversation multi-dépôts", () => {
  const paths = ["/worktrees/hapigator/TECH-1", "/worktrees/reactor/TECH-1"];
  const conversation = convs.create({
    projectId,
    provider: "claude",
    model: "opus",
    worktreePath: paths[0],
    worktreePaths: paths,
    firstMessage: "Traite le back et le front",
  });

  expect(conversation.worktree_path).toBe(paths[0]);
  expect(conversation.worktree_paths).toEqual(paths);
  expect(convs.listByProject(projectId)[0]?.worktree_paths).toEqual(paths);
});

test("crée une conversation avec une vitesse persistée", () => {
  const c = convs.create({
    projectId,
    provider: "codex",
    model: "gpt-5.6-luna",
    speed: "fast",
    firstMessage: "Réponds vite",
  });

  expect(c.speed).toBe("fast");
  expect(convs.get(c.id)?.speed).toBe("fast");
});

test("crée une conversation avec un effort persisté", () => {
  const c = convs.create({
    projectId,
    provider: "claude",
    model: "opus",
    effort: "xhigh",
    firstMessage: "Analyse ce bug",
  });

  expect(c.effort).toBe("xhigh");
  expect(convs.get(c.id)?.effort).toBe("xhigh");
});

test("persiste et modifie le mode de permission d'une conversation", () => {
  const c = convs.create({
    projectId,
    provider: "claude",
    model: "opus",
    permissionMode: "bypassPermissions",
    firstMessage: "Active le mode YOLO",
  });

  expect(c.permission_mode).toBe("bypassPermissions");
  expect(convs.setPermissionMode(c.id, null)?.permission_mode).toBeNull();
});

test("met à jour le modèle dans le même provider et estime la ré-ingestion", () => {
  const c = convs.create({
    projectId,
    provider: "claude",
    model: "haiku",
    effort: "low",
    firstMessage: "Analyse",
  });
  convs.appendEvent(c.id, { type: "usage", inputTokens: 120, outputTokens: 30 });
  convs.appendEvent(c.id, { type: "usage", inputTokens: 80, outputTokens: 20 });

  convs.updateModel(c.id, {
    model: "sonnet",
    effort: "high",
    speed: null,
  });

  expect(convs.get(c.id)).toMatchObject({
    provider: "claude",
    model: "sonnet",
    effort: "high",
    speed: null,
  });
  expect(convs.usageTokens(c.id)).toBe(250);
});

test("lie une conversation de passation à sa source", () => {
  const source = convs.create({
    projectId,
    provider: "claude",
    model: "sonnet",
    firstMessage: "Construis la fonctionnalité",
  });
  const continuation = convs.create({
    projectId,
    provider: "codex",
    model: "gpt-5.6-sol",
    continuedFrom: source.id,
    firstMessage: `Suite de ${source.title}`,
  });

  expect(continuation.continued_from).toBe(source.id);
  expect(convs.listByProject(projectId)).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: continuation.id, continued_from: source.id }),
  ]));
});

test("une passation reprend l'épingle de sa source", () => {
  const pinned = convs.create({ projectId, provider: "claude", model: "sonnet", firstMessage: "Épinglée" });
  convs.setPinned(pinned.id, true);
  const unpinned = convs.create({ projectId, provider: "claude", model: "sonnet", firstMessage: "Libre" });

  const fromPinned = convs.create({
    projectId, provider: "claude", model: "sonnet", continuedFrom: pinned.id, firstMessage: "Suite épinglée",
  });
  const fromUnpinned = convs.create({
    projectId, provider: "claude", model: "sonnet", continuedFrom: unpinned.id, firstMessage: "Suite libre",
  });

  expect(convs.get(pinned.id)!.pinned).toBe(false);
  expect(fromPinned.pinned).toBe(true);
  expect(fromUnpinned.pinned).toBe(false);
});

test("une passation en attente ne reprend l'épingle qu'une fois finalisée", () => {
  const source = convs.create({ projectId, provider: "claude", model: "sonnet", firstMessage: "Source" });
  convs.setPinned(source.id, true);
  const continuation = convs.create({
    projectId, provider: "codex", model: "gpt-5.6-sol", continuedFrom: source.id, handoffPending: true, firstMessage: "Suite",
  });

  expect(convs.get(source.id)!.pinned).toBe(true);
  expect(continuation.pinned).toBe(false);
  expect(convs.completeHandoff(continuation.id)).toBe(true);
  expect(convs.get(source.id)!.pinned).toBe(false);
  expect(convs.get(continuation.id)!.pinned).toBe(true);
});

test("supprime une continuation ratée avec ses sous-tâches et tous leurs événements", () => {
  const source = convs.create({
    projectId,
    provider: "claude",
    model: "sonnet",
    firstMessage: "Source",
  });
  const continuation = convs.create({
    projectId,
    provider: "codex",
    model: "gpt-5.6-sol",
    continuedFrom: source.id,
    handoffPending: true,
    firstMessage: "Suite",
  });
  convs.appendEvent(continuation.id, { type: "status", state: "error" });
  db.query(`
    INSERT INTO subtasks
      (id, conversation_id, provider, model, prompt, status, created_at, updated_at)
    VALUES ('subtask-test', ?, 'claude', 'haiku', 'test', 'error', ?, ?)
  `).run(continuation.id, new Date().toISOString(), new Date().toISOString());
  convs.appendEvent("subtask-test", { type: "status", state: "error" });

  expect(convs.deleteFailedContinuation(continuation.id)).toBe(true);
  expect(convs.get(continuation.id)).toBeNull();
  expect(convs.listEvents(continuation.id)).toEqual([]);
  expect(convs.listEvents("subtask-test")).toEqual([]);
  expect(db.query("SELECT id FROM subtasks WHERE conversation_id = ?")
    .all(continuation.id)).toEqual([]);
  expect(convs.get(source.id)).not.toBeNull();
});

test("migre une base existante et la migration reste idempotente", () => {
  const dir = mkdtempSync(join(tmpdir(), "pupitre-legacy-"));
  const legacy = new Database(join(dir, "pupitre.db"));
  legacy.exec(`
    CREATE TABLE conversations (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL,
      title TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
      cli_session_id TEXT, pinned INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
  `);
  legacy.close();

  const migrated = openDb(dir);
  migrated.close();
  const reopened = openDb(dir);
  const effortColumn = (reopened.query("PRAGMA table_info(conversations)").all() as Array<{
    name: string;
    type: string;
    notnull: number;
  }>).find((column) => column.name === "effort");
  const speedColumn = (reopened.query("PRAGMA table_info(conversations)").all() as Array<{
    name: string;
    type: string;
    notnull: number;
  }>).find((column) => column.name === "speed");
  const continuedFromColumn = (reopened.query("PRAGMA table_info(conversations)").all() as Array<{
    name: string;
    type: string;
    notnull: number;
  }>).find((column) => column.name === "continued_from");
  const handoffPendingColumn = (reopened.query("PRAGMA table_info(conversations)").all() as Array<{
    name: string;
    type: string;
    notnull: number;
  }>).find((column) => column.name === "handoff_pending");

  expect(effortColumn).toMatchObject({ type: "TEXT", notnull: 0 });
  expect(speedColumn).toMatchObject({ type: "TEXT", notnull: 0 });
  expect(continuedFromColumn).toMatchObject({ type: "TEXT", notnull: 0 });
  expect(handoffPendingColumn).toMatchObject({ type: "INTEGER", notnull: 1 });
  reopened.close();
});

test("recalcule les anciens compteurs en une réponse assistant par tour", () => {
  const dir = mkdtempSync(join(tmpdir(), "pupitre-message-count-"));
  const legacyDb = openDb(dir);
  const legacyProjectId = new ProjectStore(legacyDb).create({ name: "p", path: "/tmp/message-count" }).id;
  const legacyConvs = new ConversationStore(legacyDb);
  const conversation = legacyConvs.create({
    projectId: legacyProjectId,
    provider: "claude",
    model: "opus",
    firstMessage: "x",
  });
  legacyConvs.appendEvent(conversation.id, { type: "user-message", text: "x", images: [] });
  legacyConvs.appendEvent(conversation.id, { type: "text-final", text: "première sortie" });
  legacyConvs.appendEvent(conversation.id, { type: "text-final", text: "sortie finale" });
  legacyDb.query("UPDATE conversations SET message_count = 99 WHERE id = ?").run(conversation.id);
  legacyDb.query("DELETE FROM settings").run();
  legacyDb.close();

  const migratedDb = openDb(dir);
  expect(new ConversationStore(migratedDb).get(conversation.id)?.message_count).toBe(2);
  migratedDb.close();
});

test("nettoie au redémarrage uniquement les handoffs restés en attente", () => {
  const source = convs.create({
    projectId,
    provider: "claude",
    model: "sonnet",
    firstMessage: "Source",
  });
  const interrupted = convs.create({
    projectId,
    provider: "codex",
    model: "gpt-5.6-sol",
    continuedFrom: source.id,
    handoffPending: true,
    firstMessage: "Suite interrompue",
  });
  const completed = convs.create({
    projectId,
    provider: "codex",
    model: "gpt-5.6-sol",
    continuedFrom: source.id,
    handoffPending: true,
    firstMessage: "Suite réussie",
  });
  expect(convs.completeHandoff(completed.id)).toBe(true);
  const persistedDone = convs.create({
    projectId,
    provider: "codex",
    model: "gpt-5.6-sol",
    continuedFrom: source.id,
    handoffPending: true,
    firstMessage: "Suite persistée avant crash",
  });
  convs.appendEvent(persistedDone.id, { type: "status", state: "running" });
  convs.appendEvent(persistedDone.id, { type: "status", state: "done" });

  expect(convs.sweepPendingHandoffs()).toBe(1);
  expect(convs.get(interrupted.id)).toBeNull();
  expect(convs.get(completed.id)).toMatchObject({ handoff_pending: false });
  expect(convs.get(persistedDone.id)).toMatchObject({ handoff_pending: false });
  expect(convs.listEvents(persistedDone.id).at(-1)).toMatchObject({
    type: "status",
    state: "done",
  });
  expect(convs.get(source.id)).not.toBeNull();
});

test("appendEvent + listEvents rejouent dans l'ordre", () => {
  const c = convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "x" });
  convs.appendEvent(c.id, { type: "text-delta", text: "a" });
  convs.appendEvent(c.id, { type: "text-delta", text: "b" });
  expect(convs.listEvents(c.id).map((e: any) => e.text)).toEqual(["a", "b"]);
});

test("listReplayEvents retire les quotas et les deltas remplacés sans perdre le streaming courant", () => {
  const c = convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "x" });
  convs.appendEvent(c.id, { type: "user-message", text: "x", images: [] });
  convs.appendEvent(c.id, { type: "text-delta", text: "ancienne " });
  convs.appendEvent(c.id, { type: "text-delta", text: "réponse" });
  const finalId = convs.appendEvent(c.id, { type: "text-final", text: "ancienne réponse" });
  convs.appendEvent(c.id, { type: "rate-limit", provider: "claude", payload: { reset: 1 } });
  const liveDeltaId = convs.appendEvent(c.id, { type: "text-delta", text: "en cours" });

  expect(convs.listReplayEvents(c.id)).toEqual([
    expect.objectContaining({ type: "user-message", text: "x" }),
    { id: finalId, type: "text-final", text: "ancienne réponse" },
    { id: liveDeltaId, type: "text-delta", text: "en cours" },
  ]);
});

test("listReplayEventPage sert la fin du fil puis remonte par curseur sans doublon", () => {
  const c = convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "x" });
  for (let index = 0; index < 120; index += 1) {
    convs.appendEvent(c.id, { type: "text-final", text: `réponse ${index}` });
  }

  const latest = convs.listReplayEventPage(c.id, null, 50);
  expect(latest.events).toHaveLength(50);
  expect(latest.events.at(-1)).toMatchObject({ text: "réponse 119" });
  expect(latest.nextBefore).not.toBeNull();
  const older = convs.listReplayEventPage(c.id, latest.nextBefore, 50);
  expect(older.events).toHaveLength(50);
  expect(older.events.at(-1)!.id).toBeLessThan(latest.events[0]!.id);
});

test("agrège les compteurs non lus de tous les projets", () => {
  const otherProjectId = new ProjectStore(db).create({ name: "q", path: "/tmp/q" }).id;
  const read = convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "lu" });
  const unread = convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "non lu" });
  const otherUnread = convs.create({ projectId: otherProjectId, provider: "claude", model: "opus", firstMessage: "ailleurs" });
  db.query("UPDATE conversations SET answered_turn = 2, last_read_turn = 2 WHERE id = ?").run(read.id);
  db.query("UPDATE conversations SET answered_turn = 3, last_read_turn = 1 WHERE id = ?").run(unread.id);
  db.query("UPDATE conversations SET answered_turn = 1 WHERE id = ?").run(otherUnread.id);

  expect(convs.unreadCountsByProject()).toEqual({
    [projectId]: 1,
    [otherProjectId]: 1,
  });
});

test("liste les conversations non lues de tous les projets avec leur projet", () => {
  const otherProjectId = new ProjectStore(db).create({ name: "Autre projet", path: "/tmp/autre" }).id;
  const read = convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "déjà lue" });
  const unread = convs.create({ projectId: otherProjectId, provider: "codex", model: "gpt-5", firstMessage: "à ouvrir" });
  db.query("UPDATE conversations SET answered_turn = 1, last_read_turn = 1 WHERE id = ?").run(read.id);
  db.query("UPDATE conversations SET answered_turn = 2, last_read_turn = 1 WHERE id = ?").run(unread.id);

  expect(convs.listUnread()).toEqual([
    expect.objectContaining({
      id: unread.id,
      project_id: otherProjectId,
      project_name: "Autre projet",
      title: "à ouvrir",
      answered_turn: 2,
      last_read_turn: 1,
    }),
  ]);
});

test("liste les conversations consultées de la plus récente à la plus ancienne, tous projets confondus", () => {
  const otherProjectId = new ProjectStore(db).create({ name: "Autre projet", path: "/tmp/autre" }).id;
  const first = convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "première" });
  const second = convs.create({ projectId: otherProjectId, provider: "codex", model: "gpt-5", firstMessage: "seconde" });
  convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "jamais ouverte" });
  convs.markViewed(first.id, "2026-11-20T10:00:00.000Z");
  convs.markViewed(second.id, "2026-11-20T10:05:00.000Z");
  convs.markViewed(first.id, "2026-11-20T10:09:00.000Z");

  expect(convs.listViewed(8).map((row) => [row.title, row.project_name, row.viewed_at])).toEqual([
    ["première", "p", "2026-11-20T10:09:00.000Z"],
    ["seconde", "Autre projet", "2026-11-20T10:05:00.000Z"],
  ]);
  expect(convs.listViewed(1).map((row) => row.id)).toEqual([first.id]);
});

test("écarte des consultations les conversations archivées ou supprimées", () => {
  const kept = convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "gardée" });
  const archived = convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "archivée" });
  const deleted = convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "supprimée" });
  for (const conversation of [kept, archived, deleted]) convs.markViewed(conversation.id);
  db.query("UPDATE conversations SET archived = 1 WHERE id = ?").run(archived.id);
  db.query("UPDATE conversations SET deleted_at = ? WHERE id = ?").run(new Date().toISOString(), deleted.id);

  expect(convs.listViewed(8).map((row) => row.id)).toEqual([kept.id]);
});

test("un tour répondu rend la conversation à lire, sans attendre le digest", () => {
  const c = convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "x" });
  convs.appendEvent(c.id, { type: "user-message", text: "x", images: [] });
  convs.appendEvent(c.id, { type: "text-final", text: "réponse" });

  expect(convs.unreadCountsByProject()[projectId]).toBeUndefined();
  convs.markAnswered(c.id);

  expect(convs.get(c.id)!.answered_turn).toBe(1);
  expect(convs.get(c.id)!.digest_turn).toBe(0);
  expect(convs.unreadCountsByProject()[projectId]).toBe(1);
});

test("marque lu jusqu'au dernier tour répondu sans tour explicite", () => {
  const c = convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "x" });
  db.query("UPDATE conversations SET answered_turn = 7, last_read_turn = 2 WHERE id = ?").run(c.id);

  expect(convs.markRead(c.id)!.last_read_turn).toBe(7);
  expect(convs.unreadCountsByProject()[projectId]).toBeUndefined();
});

test("ne recule jamais le tour lu", () => {
  const c = convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "x" });
  db.query("UPDATE conversations SET answered_turn = 3, last_read_turn = 9 WHERE id = ?").run(c.id);

  expect(convs.markRead(c.id)!.last_read_turn).toBe(9);
  expect(convs.markRead(c.id, 4)!.last_read_turn).toBe(9);
});

test("compte une seule réponse assistant par tour malgré plusieurs text-final", () => {
  const c = convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "x" });
  convs.appendEvent(c.id, { type: "user-message", text: "x", images: [] });
  convs.appendEvent(c.id, { type: "text-final", text: "première partie" });
  convs.appendEvent(c.id, {
    type: "tool-start",
    toolId: "outil-1",
    toolName: "Read",
    input: {},
  });
  convs.appendEvent(c.id, { type: "text-final", text: "réponse finale" });

  expect(convs.get(c.id)?.message_count).toBe(2);

  convs.appendEvent(c.id, { type: "user-message", text: "suite", images: [] });
  convs.appendEvent(c.id, { type: "text-final", text: "deuxième réponse" });
  expect(convs.get(c.id)?.message_count).toBe(4);
});

test("compacte les suites de text-delta sans déplacer les autres événements", () => {
  const c = convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "x" });
  const firstDeltaId = convs.appendEvent(c.id, { type: "text-delta", text: "bon" });
  convs.appendEvent(c.id, { type: "text-delta", text: "jour" });
  const toolId = convs.appendEvent(c.id, {
    type: "tool-start",
    toolId: "outil-1",
    toolName: "Read",
    input: {},
  });
  const secondDeltaId = convs.appendEvent(c.id, { type: "text-delta", text: "ap" });
  convs.appendEvent(c.id, { type: "text-delta", text: "rès" });

  expect(convs.compactTextDeltas(c.id)).toBe(2);
  expect(convs.listEvents(c.id)).toEqual([
    { id: firstDeltaId, type: "text-delta", text: "bonjour" },
    { id: toolId, type: "tool-start", toolId: "outil-1", toolName: "Read", input: {} },
    { id: secondDeltaId, type: "text-delta", text: "après" },
  ]);
  expect(convs.compactTextDeltas(c.id)).toBe(0);
});

test("la compaction fusionne la réflexion à part du texte et supprime les phases", () => {
  const c = convs.create({ projectId, provider: "reasonix", model: "flash", firstMessage: "x" });
  const reasoningId = convs.appendEvent(c.id, { type: "reasoning-delta", text: "je " });
  convs.appendEvent(c.id, { type: "reasoning-delta", text: "cherche" });
  const textId = convs.appendEvent(c.id, { type: "text-delta", text: "bon" });
  convs.appendEvent(c.id, { type: "turn-phase", phase: "implementing" });
  convs.appendEvent(c.id, { type: "text-delta", text: "jour" });
  const secondReasoningId = convs.appendEvent(c.id, { type: "reasoning-delta", text: "encore" });

  expect(convs.compactTextDeltas(c.id)).toBe(3);
  expect(convs.listEvents(c.id)).toEqual([
    { id: reasoningId, type: "reasoning-delta", text: "je cherche" },
    { id: textId, type: "text-delta", text: "bonjour" },
    { id: secondReasoningId, type: "reasoning-delta", text: "encore" },
  ]);
});

test("une sortie d'outil volumineuse coupe la suite de deltas et reste intacte", () => {
  const c = convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "x" });
  const firstId = convs.appendEvent(c.id, { type: "reasoning-delta", text: "a" });
  convs.appendEvent(c.id, { type: "reasoning-delta", text: "b" });
  const output = "x".repeat(200_000);
  const toolEndId = convs.appendEvent(c.id, { type: "tool-end", toolId: "outil-1", output, isError: false, images: [] });
  const secondId = convs.appendEvent(c.id, { type: "reasoning-delta", text: "c" });
  convs.appendEvent(c.id, { type: "reasoning-delta", text: "d" });

  expect(convs.compactTextDeltas(c.id)).toBe(2);
  expect(convs.listEvents(c.id)).toEqual([
    { id: firstId, type: "reasoning-delta", text: "ab" },
    { id: toolEndId, type: "tool-end", toolId: "outil-1", output, isError: false, images: [] },
    { id: secondId, type: "reasoning-delta", text: "cd" },
  ]);
});

test("appendEvent retourne l'id inséré, exposé par listEvents en ordre croissant", () => {
  const c = convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "x" });
  const firstId = convs.appendEvent(c.id, { type: "text-delta", text: "a" });
  const secondId = convs.appendEvent(c.id, { type: "text-delta", text: "b" });

  expect(typeof firstId).toBe("number");
  expect(secondId).toBeGreaterThan(firstId);
  expect(convs.listEvents(c.id)).toEqual([
    { id: firstId, type: "text-delta", text: "a" },
    { id: secondId, type: "text-delta", text: "b" },
  ]);
});

test("appendEvent annule l'insertion si la mise à jour de conversation échoue", () => {
  const c = convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "x" });
  db.exec(`
    CREATE TRIGGER refuse_conversation_update
    BEFORE UPDATE ON conversations
    BEGIN
      SELECT RAISE(ABORT, 'mise à jour refusée');
    END;
  `);

  expect(() => convs.appendEvent(c.id, { type: "text-final", text: "perdu" }))
    .toThrow("mise à jour refusée");
  expect(convs.listEvents(c.id)).toEqual([]);
});

test("un fragment de réponse s'écrit sans réécrire la ligne de la conversation", () => {
  const c = convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "x" });
  const before = convs.get(c.id)!.updated_at;
  convs.appendEvent(c.id, { type: "text-delta", text: "a" }, "2099-01-01T00:00:00.000Z");
  convs.appendEvent(c.id, { type: "reasoning-delta", text: "b" }, "2099-01-01T00:00:00.000Z");
  expect(convs.get(c.id)!.updated_at).toBe(before);
  expect(convs.listEvents(c.id).map((event) => event.type)).toEqual(["text-delta", "reasoning-delta"]);
});

test("les ids d'événements sont uniques entre conversations", () => {
  const first = convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "x" });
  const second = convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "y" });
  const firstId = convs.appendEvent(first.id, { type: "text-delta", text: "a" });
  const secondId = convs.appendEvent(second.id, { type: "text-delta", text: "b" });

  expect(firstId).not.toBe(secondId);
});

test("listEvents ignore une ligne corrompue et poursuit la lecture", () => {
  const c = convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "x" });
  const beforeId = convs.appendEvent(c.id, { type: "text-delta", text: "avant" });
  db.query("INSERT INTO events (conversation_id, payload, created_at) VALUES (?, ?, ?)")
    .run(c.id, "{invalide", new Date().toISOString());
  const afterId = convs.appendEvent(c.id, { type: "text-delta", text: "après" });
  const errors: unknown[][] = [];
  const originalConsoleError = console.error;
  console.error = (...args: unknown[]) => errors.push(args);

  try {
    expect(convs.listEvents(c.id)).toEqual([
      { id: beforeId, type: "text-delta", text: "avant" },
      { id: afterId, type: "text-delta", text: "après" },
    ]);
  } finally {
    console.error = originalConsoleError;
  }
  expect(errors).toHaveLength(1);
});

test("active les contraintes de clés étrangères", () => {
  const pragma = db.query("PRAGMA foreign_keys").get() as { foreign_keys: number };
  expect(pragma.foreign_keys).toBe(1);
});

test("le sweep SQL clôt seulement le dernier status running des conversations", () => {
  const running = convs.create({
    projectId,
    provider: "claude",
    model: "opus",
    firstMessage: "running",
  });
  const done = convs.create({
    projectId,
    provider: "claude",
    model: "opus",
    firstMessage: "done",
  });
  const runningId = convs.appendEvent(running.id, { type: "status", state: "running" });
  convs.appendEvent(done.id, { type: "status", state: "running" });
  convs.appendEvent(done.id, { type: "status", state: "done" });
  convs.appendEvent("subtask-sans-conversation", { type: "status", state: "running" });

  expect(convs.sweepOrphanedRuns()).toBe(1);
  expect(convs.listEvents(running.id)).toEqual([{
    id: runningId,
    type: "status",
    state: "error",
    error: "interrompu (sidecar redémarré)",
  }]);
  expect(convs.listEvents(done.id).at(-1)).toMatchObject({ state: "done" });
  expect(convs.listEvents("subtask-sans-conversation").at(-1))
    .toMatchObject({ state: "running" });
});

test("le sweep clôt un tour interrompu même si des deltas suivent le status", () => {
  const conversation = convs.create({
    projectId,
    provider: "claude",
    model: "opus",
    firstMessage: "tour coupé en plein streaming",
  });
  const statusId = convs.appendEvent(conversation.id, { type: "status", state: "running" });
  convs.appendEvent(conversation.id, { type: "text-delta", text: "réponse partielle" });

  expect(convs.sweepOrphanedRuns()).toBe(1);
  expect(convs.listEvents(conversation.id).filter((event) => event.type === "status")).toEqual([{
    id: statusId,
    type: "status",
    state: "error",
    error: "interrompu (sidecar redémarré)",
  }]);
});

test("setCliSessionId persiste pour la reprise", () => {
  const c = convs.create({ projectId, provider: "codex", model: "gpt-5.6-luna", firstMessage: "x" });
  convs.setCliSessionId(c.id, "abc-123");
  expect(convs.get(c.id)!.cli_session_id).toBe("abc-123");
});

test("vider la corbeille supprime les conversations jetées et tout ce qui pend après", () => {
  const kept = convs.create({
    projectId, provider: "codex", model: "m", firstMessage: "je reste",
  });
  const trashed = convs.create({
    projectId, provider: "codex", model: "m", firstMessage: "je pars",
  });
  convs.appendEvent(trashed.id, { type: "text-final", text: "trace" } as never);
  convs.setDeleted(trashed.id, true);

  expect(convs.purgeTrashed()).toBe(1);
  expect(convs.get(trashed.id)).toBeNull();
  expect(convs.get(kept.id)).not.toBeNull();
  // Les événements de la conversation jetée ne survivent pas à sa suppression.
  const orphans = db.query(
    "SELECT count(*) AS total FROM events WHERE conversation_id = ?",
  ).get(trashed.id) as { total: number };
  expect(orphans.total).toBe(0);
});

test("vider une corbeille vide ne supprime rien", () => {
  convs.create({ projectId, provider: "codex", model: "m", firstMessage: "vivante" });

  expect(convs.purgeTrashed()).toBe(0);
});

test("retrouve le dernier outil du tour sans relire les événements déjà vus", () => {
  const c = convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "go" });
  convs.appendEvent(c.id, { type: "tool-start", toolId: "old", toolName: "Read", input: {} }, "2026-10-07T09:00:00.000Z");
  const since = "2026-10-07T10:00:00.000Z";
  expect(convs.latestToolStartSince(c.id, 0, since).tool).toBeNull();

  convs.appendEvent(c.id, { type: "tool-start", toolId: "a", toolName: "Edit", input: { file_path: "/a.ts" } }, "2026-10-07T10:00:01.000Z");
  convs.appendEvent(c.id, { type: "text-delta", text: "…" }, "2026-10-07T10:00:02.000Z");
  const first = convs.latestToolStartSince(c.id, 0, since);
  expect(first.tool?.toolName).toBe("Edit");

  convs.appendEvent(c.id, { type: "text-delta", text: "…" }, "2026-10-07T10:00:03.000Z");
  const second = convs.latestToolStartSince(c.id, first.lastId, since);
  expect(second.tool).toBeNull();
  expect(second.lastId).toBeGreaterThan(first.lastId);

  convs.appendEvent(c.id, { type: "tool-start", toolId: "b", toolName: "Bash", input: { command: "bun test" } }, "2026-10-07T10:00:04.000Z");
  expect(convs.latestToolStartSince(c.id, second.lastId, since).tool?.toolName).toBe("Bash");
});

test("liste les messages envoyés dans le projet, du plus ancien au plus récent, sans la corbeille ni les autres projets", () => {
  const first = convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "a" });
  const second = convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "b" });
  const trashed = convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "c" });
  const otherProject = new ProjectStore(db).create({ name: "autre", path: "/tmp/autre" }).id;
  const elsewhere = convs.create({ projectId: otherProject, provider: "claude", model: "opus", firstMessage: "d" });
  convs.appendEvent(first.id, { type: "user-message", text: "lance la stack", images: [] });
  convs.appendEvent(first.id, { type: "text-final", text: "c'est lancé" });
  convs.appendEvent(second.id, { type: "user-message", text: "regarde la capture", images: ["x.png"], attachments: [{ name: "x.png", originalName: "capture.png", mimeType: "image/png", size: 3 }] });
  convs.appendEvent(trashed.id, { type: "user-message", text: "à la corbeille", images: [] });
  convs.appendEvent(elsewhere.id, { type: "user-message", text: "autre projet", images: [] });
  db.query("UPDATE conversations SET deleted_at = ? WHERE id = ?").run(new Date().toISOString(), trashed.id);

  const sent = convs.sentMessagesByProject(projectId, 50);
  expect(sent.map((event) => event.text)).toEqual(["lance la stack", "regarde la capture"]);
  expect(sent[1]?.attachments?.[0]?.originalName).toBe("capture.png");
  expect(convs.sentMessagesByProject(projectId, 1).map((event) => event.text)).toEqual(["regarde la capture"]);
});

test("un projet retiré de Pupitre ne laisse ni non-lu ni conversation récente", () => {
  const projects = new ProjectStore(db);
  const removedId = projects.create({ name: "retiré", path: "/tmp/retire" }).id;
  const kept = convs.create({ projectId, provider: "claude", model: "opus", firstMessage: "gardée" });
  const gone = convs.create({ projectId: removedId, provider: "claude", model: "opus", firstMessage: "partie" });
  db.query("UPDATE conversations SET answered_turn = 2, last_read_turn = 0").run();
  convs.markViewed(kept.id, "2026-12-08T10:00:00.000Z");
  convs.markViewed(gone.id, "2026-12-08T11:00:00.000Z");

  projects.remove(removedId);

  expect(convs.listUnread().map((row) => row.id)).toEqual([kept.id]);
  expect(convs.unreadCountsByProject()).toEqual({ [projectId]: 1 });
  expect(convs.listViewed(8).map((row) => row.id)).toEqual([kept.id]);
});
