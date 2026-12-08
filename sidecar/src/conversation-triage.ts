import type { Database } from "bun:sqlite";
import { existsSync } from "node:fs";

export type TriageMode = "preview" | "auto";
export type TriageVerdict = "done" | "ongoing" | "doubt" | "stale";

export interface TriageCandidate {
  conversationId: string;
  projectName: string;
  title: string;
  summary: string;
  ticket: string | null;
  origin: string | null;
  messageCount: number;
  idleDays: number;
  lastQuestion: string;
  lastAnswer: string;
}

export interface TriageJudgement {
  conversationId: string;
  verdict: "done" | "ongoing" | "doubt";
  reason: string;
}

export interface TriageItem {
  conversationId: string;
  projectId: string;
  projectName: string;
  title: string;
  lastActivityAt: string;
  verdict: "done" | "stale";
  reason: string;
}

export interface TriageArchived {
  conversationId: string;
  projectId: string;
  projectName: string;
  title: string;
  archivedAt: string;
  reason: string;
}

export interface TriageState {
  mode: TriageMode;
  running: boolean;
  lastPassAt: string | null;
  proposals: TriageItem[];
  archived: TriageArchived[];
}

export type TriageJudge = (candidates: TriageCandidate[]) => Promise<TriageJudgement[]>;

interface TriageDeps {
  db: Database;
  judge: TriageJudge;
  isRunning: (conversationId: string) => boolean;
  isDirty: (worktreePath: string) => Promise<boolean>;
  getMode: () => TriageMode | null;
  setMode: (mode: TriageMode) => void;
  onArchived?: (conversationId: string) => void;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

interface EligibleRow {
  id: string;
  project_id: string;
  project_name: string;
  title: string;
  summary: string;
  message_count: number;
  worktree_path: string | null;
  ticket_key: string | null;
  ticket_title: string | null;
  ticket_status: string | null;
  origin_type: string | null;
  routine_id: string | null;
  last_activity_at: string;
}

const DAY_MS = 86_400_000;
const IDLE_BEFORE_JUDGING_MS = DAY_MS;
const STALE_AFTER_MS = 30 * DAY_MS;
const RECENT_ARCHIVE_MS = DAY_MS;
const BATCH_SIZE = 10;
const PASS_HOUR = 7;
const CAP_PAUSE_MS = 5 * 60_000;
const MAX_CAP_PAUSES = 30;
const QUESTION_CHARS = 500;
const ANSWER_TAIL_CHARS = 1_200;
const SUMMARY_CHARS = 600;
export const STALE_REASON = "30 jours sans activité";

export class ConversationTriageService {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly deps: TriageDeps) {
    this.now = deps.now ?? Date.now;
    this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    deps.db.exec(`
      CREATE TABLE IF NOT EXISTS conversation_triage (
        conversation_id TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
        activity_at TEXT NOT NULL,
        verdict TEXT NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        kept INTEGER NOT NULL DEFAULT 0,
        dirty INTEGER NOT NULL DEFAULT 0,
        judged_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS conversation_triage_passes (
        day TEXT PRIMARY KEY,
        started_at TEXT NOT NULL,
        finished_at TEXT NULL,
        judged INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0
      );
    `);
  }

  mode(): TriageMode {
    return this.deps.getMode() ?? "preview";
  }

  start(): void {
    if (this.timer) return;
    const tick = () => {
      if (!this.due()) return;
      void this.pass().catch((error) => console.error("[tri] passe impossible", error));
    };
    this.timer = setInterval(tick, 10 * 60_000);
    this.timer.unref?.();
    setTimeout(tick, 60_000).unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private due(): boolean {
    const now = new Date(this.now());
    if (now.getHours() < PASS_HOUR) return false;
    return !this.deps.db.query("SELECT 1 FROM conversation_triage_passes WHERE day = ? AND finished_at IS NOT NULL")
      .get(localDay(now));
  }

  async pass(): Promise<{ judged: number; archived: number }> {
    if (this.running) return { judged: 0, archived: 0 };
    this.running = true;
    const startedAt = new Date(this.now());
    const day = localDay(startedAt);
    this.deps.db.query(`
      INSERT INTO conversation_triage_passes (day, started_at) VALUES (?, ?)
      ON CONFLICT(day) DO UPDATE SET started_at = excluded.started_at, finished_at = NULL
    `).run(day, startedAt.toISOString());
    try {
      const judged = await this.judgeChanged();
      await this.refreshDirty();
      const archived = this.mode() === "auto"
        ? await this.archive(this.proposals().map((item) => item.conversationId))
        : 0;
      this.deps.db.query(`
        UPDATE conversation_triage_passes SET finished_at = ?, judged = ?, archived = ? WHERE day = ?
      `).run(new Date(this.now()).toISOString(), judged, archived, day);
      return { judged, archived };
    } finally {
      this.running = false;
    }
  }

  private eligible(): EligibleRow[] {
    const rows = this.deps.db.query(`
      SELECT c.id, c.project_id, p.name AS project_name, c.title, c.summary, c.message_count,
             c.worktree_path, c.origin_type, c.routine_id,
             t.key AS ticket_key, t.title AS ticket_title, t.status AS ticket_status,
             COALESCE((SELECT e.created_at FROM events e WHERE e.conversation_id = c.id ORDER BY e.id DESC LIMIT 1), c.created_at)
               AS last_activity_at
      FROM conversations c
      JOIN projects p ON p.id = c.project_id
      LEFT JOIN tickets t ON t.id = c.ticket_id
      WHERE c.deleted_at IS NULL AND c.archived = 0 AND c.pinned = 0
        AND c.handoff_pending = 0 AND c.remote_control = 0
        AND c.answered_turn <= c.last_read_turn
        AND p.removed_at IS NULL
    `).all() as EligibleRow[];
    const idleSince = this.now() - IDLE_BEFORE_JUDGING_MS;
    return rows.filter((row) => Date.parse(row.last_activity_at) < idleSince && !this.deps.isRunning(row.id));
  }

  private async judgeChanged(): Promise<number> {
    const now = this.now();
    const known = this.deps.db.query("SELECT activity_at FROM conversation_triage WHERE conversation_id = ?");
    const upsert = this.deps.db.query(`
      INSERT INTO conversation_triage (conversation_id, activity_at, verdict, reason, kept, judged_at)
      VALUES (?, ?, ?, ?, 0, ?)
      ON CONFLICT(conversation_id) DO UPDATE SET
        activity_at = excluded.activity_at, verdict = excluded.verdict, reason = excluded.reason,
        kept = CASE WHEN conversation_triage.activity_at = excluded.activity_at THEN conversation_triage.kept ELSE 0 END,
        judged_at = excluded.judged_at
    `);
    const pending: EligibleRow[] = [];
    let judged = 0;
    for (const row of this.eligible()) {
      const previous = known.get(row.id) as { activity_at: string } | null;
      const stale = now - Date.parse(row.last_activity_at) >= STALE_AFTER_MS;
      if (stale) {
        if (previous?.activity_at === row.last_activity_at && this.verdictOf(row.id) === "stale") continue;
        upsert.run(row.id, row.last_activity_at, "stale", STALE_REASON, new Date(now).toISOString());
        judged++;
        continue;
      }
      if (previous?.activity_at === row.last_activity_at) continue;
      pending.push(row);
    }
    for (let index = 0; index < pending.length; index += BATCH_SIZE) {
      const batch = pending.slice(index, index + BATCH_SIZE);
      const judgements = await this.judgeWithPacing(batch.map((row) => this.candidate(row)));
      if (judgements === null) break;
      const byId = new Map(judgements.map((item) => [item.conversationId, item]));
      const judgedAt = new Date(this.now()).toISOString();
      for (const row of batch) {
        const judgement = sanitizeJudgement(byId.get(row.id));
        upsert.run(row.id, row.last_activity_at, judgement.verdict, judgement.reason, judgedAt);
        judged++;
      }
    }
    return judged;
  }

  private verdictOf(conversationId: string): string | null {
    const row = this.deps.db.query("SELECT verdict FROM conversation_triage WHERE conversation_id = ?")
      .get(conversationId) as { verdict: string } | null;
    return row?.verdict ?? null;
  }

  private async judgeWithPacing(candidates: TriageCandidate[]): Promise<TriageJudgement[] | null> {
    for (let pauses = 0; pauses <= MAX_CAP_PAUSES; pauses++) {
      try {
        return await this.deps.judge(candidates);
      } catch (error) {
        if (!(error instanceof Error) || !error.message.startsWith("Plafond")) {
          console.error("[tri] lot non jugé", error);
          return [];
        }
        await this.sleep(CAP_PAUSE_MS);
      }
    }
    return null;
  }

  private candidate(row: EligibleRow): TriageCandidate {
    const lastText = this.deps.db.query(`
      SELECT payload FROM events
      WHERE conversation_id = ? AND json_valid(payload) AND json_extract(payload, '$.type') = ?
      ORDER BY id DESC LIMIT 1
    `);
    const text = (type: string) => {
      const event = lastText.get(row.id, type) as { payload: string } | null;
      const value = event ? (JSON.parse(event.payload) as { text?: unknown }).text : null;
      return typeof value === "string" ? value.trim() : "";
    };
    const question = text("user-message");
    const answer = text("text-final");
    return {
      conversationId: row.id,
      projectName: row.project_name,
      title: row.title,
      summary: clip(row.summary && row.summary !== row.title ? row.summary : "", SUMMARY_CHARS),
      ticket: row.ticket_key
        ? `${row.ticket_key}${row.ticket_title ? ` « ${row.ticket_title} »` : ""}, statut ${row.ticket_status || "inconnu"}`
        : null,
      origin: row.routine_id ? "routine automatique" : row.origin_type,
      messageCount: row.message_count,
      idleDays: Math.floor((this.now() - Date.parse(row.last_activity_at)) / DAY_MS),
      lastQuestion: clip(question, QUESTION_CHARS),
      lastAnswer: answer.length > ANSWER_TAIL_CHARS ? `…${answer.slice(-ANSWER_TAIL_CHARS)}` : answer,
    };
  }

  proposals(projectId: string | null = null): TriageItem[] {
    const verdicts = new Map((this.deps.db.query(`
      SELECT conversation_id, activity_at, verdict, reason FROM conversation_triage
      WHERE kept = 0 AND dirty = 0 AND verdict IN ('done', 'stale')
    `).all() as Array<{ conversation_id: string; activity_at: string; verdict: "done" | "stale"; reason: string }>)
      .map((row) => [row.conversation_id, row]));
    const items: TriageItem[] = [];
    for (const row of this.eligible()) {
      if (projectId !== null && row.project_id !== projectId) continue;
      const verdict = verdicts.get(row.id);
      if (!verdict || verdict.activity_at !== row.last_activity_at) continue;
      items.push({
        conversationId: row.id,
        projectId: row.project_id,
        projectName: row.project_name,
        title: row.title,
        lastActivityAt: row.last_activity_at,
        verdict: verdict.verdict,
        reason: verdict.reason,
      });
    }
    return items.sort((left, right) => left.projectName.localeCompare(right.projectName)
      || Date.parse(right.lastActivityAt) - Date.parse(left.lastActivityAt));
  }

  async archive(ids: string[]): Promise<number> {
    const allowed = new Set(this.proposals().map((item) => item.conversationId));
    const worktrees = this.worktreesOf(ids.filter((id) => allowed.has(id)));
    const update = this.deps.db.query(`
      UPDATE conversations SET archived = 1, archived_at = ?, archived_by = 'triage'
      WHERE id = ? AND archived = 0 AND deleted_at IS NULL
    `);
    const archivedAt = new Date(this.now()).toISOString();
    let archived = 0;
    for (const id of ids) {
      if (!allowed.has(id)) continue;
      const worktree = worktrees.get(id);
      if (worktree && await this.deps.isDirty(worktree)) {
        this.markDirty(id, true);
        continue;
      }
      if (update.run(archivedAt, id).changes > 0) {
        archived++;
        this.deps.onArchived?.(id);
      }
    }
    return archived;
  }

  async apply(archiveIds: string[], keepIds: string[]): Promise<{ archived: number; kept: number }> {
    const kept = this.keep(keepIds);
    const archived = await this.archive(archiveIds);
    this.deps.setMode("auto");
    return { archived, kept };
  }

  restore(ids: string[]): number {
    const update = this.deps.db.query(`
      UPDATE conversations SET archived = 0, archived_at = NULL, archived_by = NULL
      WHERE id = ? AND archived = 1 AND archived_by = 'triage'
    `);
    let restored = 0;
    for (const id of ids) restored += update.run(id).changes;
    this.keep(ids);
    return restored;
  }

  private async refreshDirty(): Promise<void> {
    const rows = this.deps.db.query(`
      SELECT t.conversation_id, c.worktree_path FROM conversation_triage t
      JOIN conversations c ON c.id = t.conversation_id
      WHERE t.verdict IN ('done', 'stale') AND t.kept = 0 AND c.archived = 0 AND c.worktree_path IS NOT NULL
    `).all() as Array<{ conversation_id: string; worktree_path: string }>;
    for (const row of rows) this.markDirty(row.conversation_id, await this.deps.isDirty(row.worktree_path));
  }

  private markDirty(conversationId: string, dirty: boolean): void {
    this.deps.db.query("UPDATE conversation_triage SET dirty = ? WHERE conversation_id = ?").run(dirty ? 1 : 0, conversationId);
  }

  private worktreesOf(ids: string[]): Map<string, string> {
    const query = this.deps.db.query("SELECT worktree_path FROM conversations WHERE id = ?");
    const worktrees = new Map<string, string>();
    for (const id of ids) {
      const row = query.get(id) as { worktree_path: string | null } | null;
      if (row?.worktree_path) worktrees.set(id, row.worktree_path);
    }
    return worktrees;
  }

  private keep(ids: string[]): number {
    const update = this.deps.db.query("UPDATE conversation_triage SET kept = 1 WHERE conversation_id = ?");
    let kept = 0;
    for (const id of ids) kept += update.run(id).changes;
    return kept;
  }

  recentlyArchived(projectId: string | null = null): TriageArchived[] {
    const since = new Date(this.now() - RECENT_ARCHIVE_MS).toISOString();
    const rows = this.deps.db.query(`
      SELECT c.id, c.project_id, p.name AS project_name, c.title, c.archived_at,
             COALESCE(t.reason, '') AS reason
      FROM conversations c
      JOIN projects p ON p.id = c.project_id
      LEFT JOIN conversation_triage t ON t.conversation_id = c.id
      WHERE c.archived = 1 AND c.archived_by = 'triage' AND c.deleted_at IS NULL
        AND c.archived_at >= ? AND (? IS NULL OR c.project_id = ?)
      ORDER BY p.name, c.archived_at DESC
    `).all(since, projectId, projectId) as Array<{
      id: string; project_id: string; project_name: string; title: string; archived_at: string; reason: string;
    }>;
    return rows.map((row) => ({
      conversationId: row.id,
      projectId: row.project_id,
      projectName: row.project_name,
      title: row.title,
      archivedAt: row.archived_at,
      reason: row.reason,
    }));
  }

  state(projectId: string | null = null): TriageState {
    const last = this.deps.db.query(
      "SELECT finished_at FROM conversation_triage_passes WHERE finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT 1",
    ).get() as { finished_at: string } | null;
    const mode = this.mode();
    return {
      mode,
      running: this.running,
      lastPassAt: last?.finished_at ?? null,
      proposals: mode === "preview" ? this.proposals(projectId) : [],
      archived: this.recentlyArchived(projectId),
    };
  }
}

export async function worktreeIsDirty(path: string): Promise<boolean> {
  if (!existsSync(path)) return false;
  const child = Bun.spawn(["git", "status", "--porcelain"], { cwd: path, stdout: "pipe", stderr: "ignore" });
  const output = await new Response(child.stdout).text();
  return (await child.exited) !== 0 || output.trim() !== "";
}

function localDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function clip(value: string, max: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function sanitizeJudgement(judgement: TriageJudgement | undefined): { verdict: "done" | "ongoing" | "doubt"; reason: string } {
  const verdict = judgement?.verdict === "done" || judgement?.verdict === "ongoing" ? judgement.verdict : "doubt";
  const reason = clip(typeof judgement?.reason === "string" ? judgement.reason : "", 160);
  if (verdict === "done" && reason === "") return { verdict: "doubt", reason: "" };
  return { verdict, reason };
}

export function triagePrompt(candidates: TriageCandidate[], userName: string | null = null): string {
  const who = userName ?? "l'utilisateur";
  const blocks = candidates.map((candidate) => [
    `<conversation id="${candidate.conversationId}">`,
    `Projet : ${candidate.projectName}`,
    `Titre : ${candidate.title}`,
    candidate.summary ? `Résumé : ${candidate.summary}` : null,
    candidate.ticket ? `Ticket : ${candidate.ticket}` : null,
    candidate.origin ? `Origine : ${candidate.origin}` : null,
    `${candidate.messageCount} messages, sans activité depuis ${candidate.idleDays} jour${candidate.idleDays > 1 ? "s" : ""}.`,
    `Dernier message de ${who} :`,
    candidate.lastQuestion || "(aucun)",
    "Fin de la dernière réponse de l'agent :",
    candidate.lastAnswer || "(aucune)",
    "</conversation>",
  ].filter((line) => line !== null).join("\n"));
  return `Tu ranges les conversations de ${who} avec ses agents de code. Une conversation rangée quitte sa liste mais reste cherchable. Ranger à tort lui fait perdre un fil en cours ; ne pas ranger ne coûte presque rien. Au moindre doute, ne range pas.

Pour chaque conversation, rends un verdict :
- "done" : un sujet ponctuel terminé. La demande a reçu sa réponse ou la tâche est faite et livrée. La dernière réponse ne pose aucune question, n'attend aucun choix ni aucune validation de ${who}, ne promet aucune suite (« je relance », « à vérifier demain », « prochaine étape »), et rien n'a été commencé sans être fini. Un bloc TODO ne contenant que des gestes que ${who} fera ailleurs, sans que l'agent attende sa réponse, n'empêche pas « done ». Un bloc FOLLOW-UP de suggestions facultatives non plus.
- "ongoing" : un travail en cours ou à reprendre : décision non tranchée, plan ou étude dont la suite n'a pas commencé, ticket encore en cours (statut autre que « ready for production », « closed », « done ») dont c'est la conversation de travail, échec ou tour interrompu, conversation de référence qu'on rouvre souvent (procédure, mémo, suivi).
- "doubt" : tout le reste, dès que l'extrait ne suffit pas à trancher.

"reason" : une phrase courte en français qui dit pourquoi, lisible par ${who} sans ouvrir la conversation (par exemple « Question sur la config Vite, réponse donnée, rien d'attendu »).

Réponds uniquement en JSON : {"verdicts":[{"conversationId":"…","verdict":"done|ongoing|doubt","reason":"…"}]}

${blocks.join("\n\n")}`;
}

export function parseTriageJudgements(raw: unknown): TriageJudgement[] {
  const list = (raw as { verdicts?: unknown } | null)?.verdicts;
  return Array.isArray(list)
    ? list.filter((item): item is TriageJudgement => typeof item?.conversationId === "string")
    : [];
}
