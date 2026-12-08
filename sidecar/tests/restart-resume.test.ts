import { beforeEach, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db";
import { INTERRUPTED_BY_RESTART } from "../src/events";
import { ConversationActivity } from "../src/conversation-activity";
import { RESTART_RESUME_LIMIT, RESTART_RESUME_MESSAGE, RestartResume } from "../src/restart-resume";
import { ConversationStore } from "../src/stores/conversations";
import { ProjectStore } from "../src/stores/projects";

const NOW = Date.parse("2026-12-08T15:00:00.000Z");
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

let convs: ConversationStore;
let db: ReturnType<typeof openDb>;
let projectId: string;
let activity: ConversationActivity;
let started: Array<{ id: string; prompt: string; autoResume?: boolean }>;
let resume: RestartResume;

function conversation(title: string): string {
  return convs.create({ projectId, provider: "claude", model: "opus", firstMessage: title }).id;
}

function turn(id: string, prompt: string, end: { state: "done" | "error"; error?: string } | "running", at = minutesAgo(5), autoResume = false) {
  convs.appendEvent(id, { type: "user-message", text: prompt, images: [], ...(autoResume ? { autoResume: true } : {}) }, at);
  convs.appendEvent(id, { type: "status", state: "running" }, at);
  convs.appendEvent(id, { type: "text-delta", text: "travail en cours" }, at);
  if (end !== "running") convs.appendEvent(id, { type: "status", ...end }, at);
}

beforeEach(() => {
  db = openDb(mkdtempSync(join(tmpdir(), "pupitre-reprise-")));
  projectId = new ProjectStore(db).create({ name: "p", path: "/tmp/p" }).id;
  convs = new ConversationStore(db);
  activity = new ConversationActivity();
  started = [];
  resume = new RestartResume({
    conversations: convs,
    runner: {
      activity,
      runTurn: async (id: string, prompt: string, _images: string[], _attachments = [], options = {}) => {
        started.push({ id, prompt, autoResume: options.autoResume });
        convs.appendEvent(id, { type: "user-message", text: prompt, images: [], autoResume: options.autoResume }, new Date(NOW).toISOString());
        return { state: "done" as const };
      },
    },
    now: () => NOW,
    log: () => {},
  });
});

test("relance une fois le tour coupé par un arrêt brutal, avec un message de reprise", () => {
  const id = conversation("refonte");
  turn(id, "refais la page", "running");
  expect(convs.sweepOrphanedRuns()).toBe(1);

  expect(resume.resumeNow()).toEqual([id]);
  expect(started).toEqual([{ id, prompt: RESTART_RESUME_MESSAGE, autoResume: true }]);
  expect(resume.resumeNow()).toEqual([]);
  expect(started).toHaveLength(1);
});

test("relance aussi le tour clos proprement à l'arrêt du sidecar", () => {
  const id = conversation("arrêt propre");
  turn(id, "migre la base", { state: "error", error: INTERRUPTED_BY_RESTART });
  expect(resume.resumeNow()).toEqual([id]);
});

test("ne relance ni un tour fini, ni un tour arrêté par l'utilisateur, ni une erreur du fournisseur", () => {
  turn(conversation("fini"), "écris le test", { state: "done" });
  turn(conversation("annulé"), "lance le build", { state: "error", error: "annulé" });
  turn(conversation("panne"), "déploie", { state: "error", error: "quota dépassé" });
  expect(resume.resumeNow()).toEqual([]);
});

test("ignore une interruption de plus de trois heures", () => {
  const old = conversation("ancienne");
  turn(old, "vieux tour", "running", minutesAgo(4 * 60));
  const recent = conversation("récente");
  turn(recent, "tour récent", "running", minutesAgo(2 * 60));
  convs.sweepOrphanedRuns();
  expect(resume.resumeNow()).toEqual([recent]);
});

test("ne relance pas une reprise elle-même coupée par un nouveau redémarrage", () => {
  const id = conversation("deux redémarrages");
  turn(id, "refais la page", { state: "error", error: INTERRUPTED_BY_RESTART }, minutesAgo(10));
  turn(id, RESTART_RESUME_MESSAGE, "running", minutesAgo(3), true);
  convs.sweepOrphanedRuns();
  expect(resume.resumeNow()).toEqual([]);
});

test("laisse la main à l'utilisateur qui a déjà écrit après le redémarrage", () => {
  const written = conversation("relancée à la main");
  turn(written, "refais la page", { state: "error", error: INTERRUPTED_BY_RESTART });
  convs.appendEvent(written, { type: "user-message", text: "reprends", images: [] }, minutesAgo(1));
  const busy = conversation("tour en cours");
  turn(busy, "refais le menu", { state: "error", error: INTERRUPTED_BY_RESTART });
  activity.acquire(busy, "turn");
  expect(resume.resumeNow()).toEqual([]);
});

test("ignore les conversations archivées, jetées et les missions de promotion", () => {
  const archived = conversation("archivée");
  turn(archived, "x", { state: "error", error: INTERRUPTED_BY_RESTART });
  convs.setArchived(archived, true);
  const trashed = conversation("jetée");
  turn(trashed, "x", { state: "error", error: INTERRUPTED_BY_RESTART });
  convs.setDeleted(trashed, true);
  const promotion = conversation("promotion");
  turn(promotion, "promeus", { state: "error", error: INTERRUPTED_BY_RESTART });
  convs.setOrigin(promotion, "promotion", "/tmp/p");
  expect(resume.resumeNow()).toEqual([]);
});

test("plafonne le nombre de reprises, les plus récentes d'abord", () => {
  const ids = Array.from({ length: RESTART_RESUME_LIMIT + 2 }, (_, index) => {
    const id = conversation(`tour ${index}`);
    turn(id, "travaille", { state: "error", error: INTERRUPTED_BY_RESTART }, minutesAgo(30 - index));
    return id;
  });
  expect(resume.resumeNow()).toEqual(ids.slice(-RESTART_RESUME_LIMIT).reverse());
});

test("attend le délai avant de relancer", async () => {
  const id = conversation("différée");
  turn(id, "refais la page", { state: "error", error: INTERRUPTED_BY_RESTART });
  resume.schedule(20);
  expect(started).toHaveLength(0);
  await Bun.sleep(60);
  expect(started.map((item) => item.id)).toEqual([id]);
});

test("borne la recherche au premier événement de la fenêtre, malgré les trous d'identifiants", () => {
  const id = conversation("trous");
  for (const minutes of [400, 300, 200, 100, 10]) convs.appendEvent(id, { type: "text-delta", text: `${minutes}` }, minutesAgo(minutes));
  const ids = (db.query("SELECT id FROM events WHERE conversation_id = ? ORDER BY id").all(id) as Array<{ id: number }>).map((row) => row.id);
  db.query("DELETE FROM events WHERE id IN (?, ?)").run(ids[1], ids[3]);
  const inWindow = (since: string) => {
    const first = convs.firstEventIdSince(since);
    return first === null ? [] : ids.filter((eventId, index) => index !== 1 && index !== 3 && eventId >= first);
  };
  expect(inWindow(minutesAgo(250))).toEqual([ids[2], ids[4]]);
  expect(inWindow(minutesAgo(150))).toEqual([ids[4]]);
  expect(inWindow(minutesAgo(500))).toEqual([ids[0], ids[2], ids[4]]);
  expect(convs.firstEventIdSince("9999-01-01T00:00:00.000Z")).toBeNull();
});
