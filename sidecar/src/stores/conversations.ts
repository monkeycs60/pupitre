import type { Database } from "bun:sqlite";
import { INTERRUPTED_BY_RESTART, type AppEvent, type Provider, type StoredEvent } from "../events";
import { taskSummary, taskTitle } from "../conversation-title";
import { messageCountIncrement } from "../message-count";
import type { Preset, PresetPermissionMode, PresetStore } from "./presets";

export interface Conversation {
  id: string; project_id: string; title: string; summary: string; provider: Provider;
  model: string; effort: string | null; speed: "standard" | "fast" | null;
  preset_id: string | null;
  permission_mode: PresetPermissionMode | null;
  cli_session_id: string | null; pinned: boolean;
  /** Renommé à la main : le digest automatique ne l'écrase plus. */
  title_locked: boolean;
  /** Numéro de tour du dernier digest généré (0 = aucun). */
  digest_turn: number;
  /** Numéro du dernier tour dont la réponse est arrivée à son terme (0 = aucun).
   *  C'est lui, et non le digest, qui rend une conversation « à lire » : le
   *  digest ne se régénère que tous les 4 puis 10 tours. */
  answered_turn: number;
  message_count: number; last_read_turn: number;
  archived: boolean; deleted_at: string | null;
  archived_at?: string | null;
  archived_by?: string | null;
  continued_from: string | null;
  handoff_pending: boolean;
  routine_id: string | null;
  /** Worktree git dédié ; null = dossier principal du projet. Voir ADR 0001. */
  worktree_path: string | null;
  /** Tous les worktrees de la conversation, principal inclus. */
  worktree_paths?: string[];
  /** Branche courante du projet au moment de la création ; null = non capturé (avant la migration). */
  created_on_branch: string | null;
  ticket_id: string | null;
  ticket_locked?: number;
  ticket_key?: string | null;
  ticket_title?: string | null;
  ticket_branch?: string | null;
  ticket_instruction: string | null;
  origin_type?: "problem" | "promotion" | "documents" | null;
  origin_key?: string | null;
  /** Suivie depuis claude.ai et l'app mobile Claude (Remote Control). */
  remote_control: boolean;
  fork_session_id: string | null;
  fork_preamble: string | null;
  /** Session claude.ai de la conversation, connue après le premier enregistrement. */
  remote_control_url: string | null;
  created_at: string; updated_at: string;
}

export interface RestartInterruption {
  conversationId: string;
  statusId: number;
  lastActivityAt: string;
}

export interface UnreadConversation {
  id: string;
  project_id: string;
  project_name: string;
  title: string;
  summary: string;
  provider: Provider;
  model: string;
  answered_turn: number;
  last_read_turn: number;
  updated_at: string;
}

export interface ViewedConversation extends UnreadConversation {
  viewed_at: string;
}

export interface ConversationReference {
  id: string;
  project_id: string;
  project_name: string;
  title: string;
  updated_at: string;
}

const TITLE_MAX = 120;
const COMPACTION_PAYLOAD_MAX_BYTES = 64 * 1024;

function parseWorktreePaths(raw: unknown, fallback: string | null): string[] {
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (Array.isArray(parsed) && parsed.every((path) => typeof path === "string")) return parsed;
  } catch {
    // Une ancienne valeur illisible retombe sur le worktree principal historique.
  }
  return fallback ? [fallback] : [];
}

function matchesPreset(conversation: Pick<Conversation, "provider" | "model" | "effort" | "speed">, preset: Preset): boolean {
  return conversation.provider === preset.provider
    && conversation.model === preset.model
    && conversation.effort === preset.effort
    && conversation.speed === preset.speed;
}

export class ConversationStore {
  constructor(private db: Database) {}

  /**
   * Les versions précédentes ne persistaient pas le preset sélectionné. Quand
   * la configuration enregistrée correspond à un seul preset, on répare cette
   * provenance au démarrage pour que les conversations historiques retrouvent
   * leur nom dans la sidebar.
   */
  backfillPresetIds(presets: Pick<PresetStore, "list">): number {
    const candidates = presets.list();
    const rows = this.db.query(
      `SELECT id, project_id, provider, model, effort, speed
       FROM conversations WHERE preset_id IS NULL`,
    ).all() as Array<Pick<Conversation, "id" | "project_id" | "provider" | "model" | "effort" | "speed">>;
    let updated = 0;
    for (const conversation of rows) {
      const matches = candidates.filter((preset) => matchesPreset(conversation, preset));
      if (matches.length !== 1) continue;
      this.db.query(
        "UPDATE conversations SET preset_id = ? WHERE id = ? AND preset_id IS NULL",
      ).run(matches[0]!.id, conversation.id);
      updated += 1;
    }
    return updated;
  }

  create(input: {
    id?: string;
    projectId: string;
    provider: Provider;
    model: string;
    presetId?: string | null;
    effort?: string | null;
    speed?: "standard" | "fast" | null;
    permissionMode?: PresetPermissionMode | null;
    continuedFrom?: string | null;
    /** Vrai jusqu'au statut terminal réussi du premier tour de continuation. */
    handoffPending?: boolean;
    routineId?: string | null;
    /** Worktree déjà créé par le service Git ; null = dépôt principal. */
    worktreePath?: string | null;
    worktreePaths?: string[];
    /** Branche courante du projet au moment de la création. */
    createdOnBranch?: string | null;
    ticketId?: string | null;
    ticketInstruction?: string | null;
    originType?: "problem" | "promotion" | "documents" | null;
    originKey?: string | null;
    forkSessionId?: string | null;
    forkPreamble?: string | null;
    firstMessage: string;
  }): Conversation {
    const id = input.id ?? crypto.randomUUID();
    const now = new Date().toISOString();
    const title = taskTitle(input.firstMessage);
    const summary = taskSummary(input.firstMessage);
    this.db.query(
      `INSERT INTO conversations
         (id, project_id, title, summary, provider, model, preset_id, effort, speed, permission_mode,
          continued_from, handoff_pending, routine_id, worktree_path, worktree_paths, created_on_branch, ticket_id, ticket_instruction, origin_type, origin_key, fork_session_id, fork_preamble, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.projectId,
      title,
      summary,
      input.provider,
      input.model,
      input.presetId ?? null,
      input.effort ?? null,
      input.speed ?? null,
      input.permissionMode ?? null,
      input.continuedFrom ?? null,
      input.handoffPending ? 1 : 0,
      input.routineId ?? null,
      input.worktreePath ?? null,
      JSON.stringify(input.worktreePaths?.length ? input.worktreePaths : (input.worktreePath ? [input.worktreePath] : [])),
      input.createdOnBranch ?? null,
      input.ticketId ?? null,
      input.ticketInstruction?.trim() || null,
      input.originType ?? null,
      input.originKey ?? null,
      input.forkSessionId ?? null,
      input.forkPreamble ?? null,
      now,
      now,
    );
    if (input.continuedFrom && !input.handoffPending) this.transferPin(input.continuedFrom, id);
    return this.get(id)!;
  }

  private transferPin(sourceId: string, targetId: string): void {
    const unpinned = this.db.query(
      "UPDATE conversations SET pinned = 0 WHERE id = ? AND pinned = 1",
    ).run(sourceId).changes;
    if (unpinned === 1) this.setPinned(targetId, true);
  }

  setPermissionMode(id: string, mode: PresetPermissionMode | null): Conversation | null {
    this.db.query(
      "UPDATE conversations SET permission_mode = ?, updated_at = ? WHERE id = ?",
    ).run(mode, new Date().toISOString(), id);
    return this.get(id);
  }

  setRemoteControl(id: string, enabled: boolean): Conversation | null {
    this.db.query("UPDATE conversations SET remote_control = ? WHERE id = ?").run(enabled ? 1 : 0, id);
    return this.get(id);
  }

  setRemoteControlUrl(id: string, url: string): void {
    this.db.query("UPDATE conversations SET remote_control_url = ? WHERE id = ?").run(url, id);
  }

  /** Conversations Claude suivies depuis le téléphone et actives depuis `since`. */
  listRemoteControlled(since: string): Conversation[] {
    const rows = this.db.query(
      `SELECT id FROM conversations
       WHERE remote_control = 1 AND provider = 'claude' AND cli_session_id IS NOT NULL
         AND deleted_at IS NULL AND archived = 0 AND updated_at >= ?`,
    ).all(since) as Array<{ id: string }>;
    return rows.flatMap((row) => this.get(row.id) ?? []);
  }

  setOrigin(id: string, originType: "problem" | "promotion" | "documents" | null, originKey: string | null): Conversation | null {
    this.db.query(
      "UPDATE conversations SET origin_type = ?, origin_key = ?, updated_at = ? WHERE id = ?",
    ).run(originType, originKey, new Date().toISOString(), id);
    return this.get(id);
  }

  latestByOrigin(originType: "problem" | "promotion" | "documents", originKey: string): Conversation | null {
    const row = this.db.query(`
      SELECT * FROM conversations
      WHERE origin_type = ? AND origin_key = ? AND deleted_at IS NULL
      ORDER BY created_at DESC LIMIT 1
    `).get(originType, originKey) as any;
    return row ? this.get(row.id) : null;
  }

  get(id: string): Conversation | null {
    const row = this.db.query("SELECT * FROM conversations WHERE id = ?").get(id) as any;
    return row ? {
      ...row,
      summary: row.summary || row.title,
      pinned: !!row.pinned,
      title_locked: !!row.title_locked,
      remote_control: !!row.remote_control,
      remote_control_url: row.remote_control_url ?? null,
      digest_turn: row.digest_turn ?? 0,
      answered_turn: row.answered_turn ?? 0,
      message_count: row.message_count ?? 0,
      last_read_turn: row.last_read_turn ?? 0,
      handoff_pending: !!row.handoff_pending,
      archived: !!row.archived,
      deleted_at: row.deleted_at ?? null,
      worktree_paths: parseWorktreePaths(row.worktree_paths, row.worktree_path),
    } : null;
  }

  listByProject(projectId: string, scope: "active" | "archived" | "trash" = "active"): Conversation[] {
    const predicate = scope === "trash"
      ? "c.deleted_at IS NOT NULL"
      : scope === "archived"
        ? "c.deleted_at IS NULL AND c.archived = 1"
        : "c.deleted_at IS NULL AND c.archived = 0";
    const rows = this.db.query(
      `SELECT c.*, t.key AS ticket_key, t.title AS ticket_title,
              (SELECT tr.ref FROM ticket_refs tr WHERE tr.ticket_id=t.id AND tr.kind='branch' ORDER BY tr.seen_at DESC LIMIT 1) AS ticket_branch,
              CASE WHEN c.origin_type = 'sentry' THEN NULL ELSE c.origin_type END AS origin_type,
              CASE WHEN c.origin_type = 'sentry' THEN NULL ELSE c.origin_key END AS origin_key
       FROM conversations c
       LEFT JOIN tickets t ON t.id = c.ticket_id
       WHERE c.project_id = ? AND ${predicate}
       ORDER BY c.pinned DESC, c.updated_at DESC`
    ).all(projectId) as any[];
    return rows.map((r) => ({
      ...r,
      summary: r.summary || r.title,
      pinned: !!r.pinned,
      title_locked: !!r.title_locked,
      remote_control: !!r.remote_control,
      remote_control_url: r.remote_control_url ?? null,
      digest_turn: r.digest_turn ?? 0,
      answered_turn: r.answered_turn ?? 0,
      message_count: r.message_count ?? 0,
      last_read_turn: r.last_read_turn ?? 0,
      handoff_pending: !!r.handoff_pending,
      archived: !!r.archived,
      deleted_at: r.deleted_at ?? null,
      worktree_paths: parseWorktreePaths(r.worktree_paths, r.worktree_path),
    }));
  }

  linkedCommitShas(id: string): string[] {
    return (this.db.query(`
      SELECT commit_sha
      FROM commit_links
      WHERE conversation_id = ?
      ORDER BY created_at DESC
      LIMIT 100
    `).all(id) as Array<{ commit_sha: string }>).map((row) => row.commit_sha);
  }

  unreadCountsByProject(): Record<string, number> {
    const rows = this.db.query(`
      SELECT c.project_id, COUNT(*) AS count
      FROM conversations c
      JOIN projects p ON p.id = c.project_id
      WHERE c.deleted_at IS NULL
        AND c.archived = 0
        AND c.answered_turn > c.last_read_turn
        AND p.removed_at IS NULL
      GROUP BY c.project_id
    `).all() as Array<{ project_id: string; count: number | bigint }>;
    return Object.fromEntries(rows.map((row) => [row.project_id, Number(row.count)]));
  }

  listUnread(): UnreadConversation[] {
    const rows = this.db.query(`
      SELECT c.id, c.project_id, p.name AS project_name, c.title, c.summary,
             c.provider, c.model, c.answered_turn, c.last_read_turn, c.updated_at
      FROM conversations c
      JOIN projects p ON p.id = c.project_id
      WHERE c.deleted_at IS NULL
        AND c.archived = 0
        AND c.answered_turn > c.last_read_turn
        AND p.removed_at IS NULL
      ORDER BY c.updated_at DESC
    `).all() as UnreadConversation[];
    return rows.map((row) => ({ ...row, summary: row.summary || row.title }));
  }

  markViewed(id: string, at = new Date().toISOString()): void {
    this.db.query(`
      INSERT INTO conversation_views (conversation_id, viewed_at) VALUES (?, ?)
      ON CONFLICT(conversation_id) DO UPDATE SET viewed_at = excluded.viewed_at
    `).run(id, at);
  }

  listViewed(limit: number): ViewedConversation[] {
    const rows = this.db.query(`
      SELECT c.id, c.project_id, p.name AS project_name, c.title, c.summary,
             c.provider, c.model, c.answered_turn, c.last_read_turn, c.updated_at,
             v.viewed_at
      FROM conversation_views v
      JOIN conversations c ON c.id = v.conversation_id
      JOIN projects p ON p.id = c.project_id
      WHERE c.deleted_at IS NULL
        AND c.archived = 0
        AND p.removed_at IS NULL
      ORDER BY v.viewed_at DESC
      LIMIT ?
    `).all(limit) as ViewedConversation[];
    return rows.map((row) => ({ ...row, summary: row.summary || row.title }));
  }

  listReferences(): ConversationReference[] {
    return this.db.query(`
      SELECT c.id, c.project_id, p.name AS project_name, c.title, c.updated_at
      FROM conversations c
      JOIN projects p ON p.id = c.project_id
      WHERE c.deleted_at IS NULL
      ORDER BY c.updated_at DESC
    `).all() as ConversationReference[];
  }

  /** Renommage manuel : fige le titre, la régénération automatique s'arrête là. */
  rename(id: string, title: string): Conversation | null {
    const nextTitle = title.trim().slice(0, TITLE_MAX);
    if (!nextTitle) return this.get(id);
    this.db.query(
      "UPDATE conversations SET title = ?, title_locked = 1, updated_at = ? WHERE id = ?"
    ).run(nextTitle, new Date().toISOString(), id);
    return this.get(id);
  }

  /**
   * Titre + résumé régénérés automatiquement. Ne touche à rien si l'utilisateur
   * a renommé la conversation à la main.
   */
  updateDigest(id: string, digest: { title: string; summary: string }, turn: number): Conversation | null {
    const nextTitle = digest.title.trim().slice(0, TITLE_MAX);
    const nextSummary = digest.summary.trim();
    if (!nextTitle || !nextSummary) return this.get(id);
    this.db.query(
      `UPDATE conversations SET title = ?, summary = ?, digest_turn = ?, updated_at = ?
       WHERE id = ? AND title_locked = 0`
    ).run(nextTitle, nextSummary, turn, new Date().toISOString(), id);
    return this.get(id);
  }

  /**
   * Noms d'outils distincts appelés dans un projet. Sert à déduire quels
   * serveurs MCP ont réellement servi, sous-tâches comprises.
   */
  toolNamesByProject(projectId: string): string[] {
    const rows = this.db.query(
      `SELECT DISTINCT json_extract(payload, '$.toolName') AS name
       FROM events
       WHERE json_extract(payload, '$.type') = 'tool-start'
         AND conversation_id IN (SELECT id FROM conversations WHERE project_id = ?)`
    ).all(projectId) as Array<{ name: string | null }>;
    return rows.flatMap((row) => (row.name ? [row.name] : []));
  }

  /** Messages utilisateur des conversations récentes du projet, du plus ancien au plus récent. */
  sentMessagesByProject(projectId: string, limit: number): Array<Extract<AppEvent, { type: "user-message" }>> {
    // Le LIKE évite d'analyser le JSON de chaque event : la sérialisation place `type` en première clé.
    const rows = this.db.query(
      `SELECT payload FROM events
       WHERE conversation_id IN (
         SELECT id FROM conversations
         WHERE project_id = ? AND deleted_at IS NULL
         ORDER BY updated_at DESC LIMIT 40
       )
         AND payload LIKE '{"type":"user-message"%'
       ORDER BY id DESC
       LIMIT ?`
    ).all(projectId, limit) as Array<{ payload: string }>;
    return rows.reverse().flatMap((row) => {
      const event = JSON.parse(row.payload) as AppEvent;
      return event.type === "user-message" ? [event] : [];
    });
  }

  /** Nombre de messages utilisateur : sert de compteur de tours pour le digest. */
  turnCount(id: string): number {
    const row = this.db.query(
      `SELECT COUNT(*) AS n FROM events
       WHERE conversation_id = ? AND json_extract(payload, '$.type') = 'user-message'`
    ).get(id) as { n: number } | null;
    return row?.n ?? 0;
  }

  firstUserMessage(id: string): string {
    const row = this.db.query(
      `SELECT json_extract(payload, '$.text') AS text
       FROM events
       WHERE conversation_id = ? AND json_extract(payload, '$.type') = 'user-message'
       ORDER BY id LIMIT 1`
    ).get(id) as { text: string | null } | null;
    return row?.text ?? "";
  }

  /**
   * Matière du digest : le premier message (l'intention initiale) et les
   * derniers échanges (où la conversation en est vraiment).
   */
  digestSource(id: string, recent = 6): { first: string; latest: string[] } {
    const rows = this.db.query(
      `SELECT payload FROM events
       WHERE conversation_id = ?
         AND json_extract(payload, '$.type') IN ('user-message', 'text-final')
       ORDER BY id`
    ).all(id) as Array<{ payload: string }>;
    const texts = rows.map((row) => {
      const event = JSON.parse(row.payload) as { type: string; text?: string };
      return `${event.type === "user-message" ? "Utilisateur" : "Agent"} : ${event.text ?? ""}`;
    }).filter((line) => line.trim().length > 12);
    return { first: texts[0] ?? "", latest: texts.slice(-recent) };
  }

  /** Dernier message final de l'agent depuis le dernier message utilisateur. */
  latestTurnAnswer(id: string): string | null {
    const row = this.db.query(
      `SELECT payload FROM events
       WHERE conversation_id = ?1
         AND json_valid(payload)
         AND json_extract(payload, '$.type') = 'text-final'
         AND id > COALESCE((
           SELECT MAX(id) FROM events
           WHERE conversation_id = ?1
             AND json_valid(payload)
             AND json_extract(payload, '$.type') = 'user-message'
         ), 0)
       ORDER BY id DESC
       LIMIT 1`
    ).get(id) as { payload: string } | null;
    if (!row) return null;
    const text = (JSON.parse(row.payload) as { text?: unknown }).text;
    return typeof text === "string" ? text : null;
  }

  recentSideQuestions(id: string, limit: number): Array<{ question: string; answer: string }> {
    const rows = this.db.query(
      `SELECT payload FROM events
       WHERE conversation_id = ? AND json_valid(payload) AND json_extract(payload, '$.type') = 'side-question'
       ORDER BY id DESC
       LIMIT ?`,
    ).all(id, limit) as Array<{ payload: string }>;
    return rows.reverse().map((row) => JSON.parse(row.payload) as { question: string; answer: string });
  }

  latestMessageText(id: string): string | null {
    const row = this.db.query(`SELECT payload FROM events WHERE conversation_id = ?
      AND json_extract(payload, '$.type') IN ('user-message', 'text-final') ORDER BY id DESC LIMIT 1`).get(id) as { payload: string } | null;
    return row ? (JSON.parse(row.payload) as { text: string }).text : null;
  }

  setArchived(id: string, archived: boolean, by: "triage" | null = null): Conversation | null {
    this.db.query("UPDATE conversations SET archived = ?, archived_at = ?, archived_by = ? WHERE id = ?")
      .run(archived ? 1 : 0, archived ? new Date().toISOString() : null, archived ? by : null, id);
    return this.get(id);
  }

  setDeleted(id: string, deleted: boolean): Conversation | null {
    const now = new Date().toISOString();
    this.db.query("UPDATE conversations SET deleted_at = ?, updated_at = ? WHERE id = ?")
      .run(deleted ? now : null, now, id);
    return this.get(id);
  }

  setPinned(id: string, pinned: boolean): void {
    this.db.query("UPDATE conversations SET pinned = ? WHERE id = ?").run(pinned ? 1 : 0, id);
  }

  /** Sans tour explicite, la conversation est lue jusqu'à son dernier tour
   *  répondu : l'UI ne connaît pas toujours le nombre de tours, sa page
   *  d'événements pouvant ne couvrir que la fin du fil. */
  markRead(id: string, lastReadTurn?: number): Conversation | null {
    this.db.query(
      `UPDATE conversations
       SET last_read_turn = MAX(last_read_turn, COALESCE(?, answered_turn))
       WHERE id = ?`,
    ).run(lastReadTurn ?? null, id);
    return this.get(id);
  }

  /** Fin de tour : la conversation devient « à lire » pour qui ne la regarde pas. */
  markAnswered(id: string): void {
    this.db.query("UPDATE conversations SET answered_turn = ? WHERE id = ?")
      .run(this.turnCount(id), id);
  }

  /**
   * Vide la corbeille : supprime définitivement les conversations jetées, leurs
   * événements et leurs sous-tâches. Sans ce
   * ménage, les événements resteraient orphelins — rien ne les relie par clé
   * étrangère, puisque `conversation_id` désigne aussi bien une sous-tâche.
   */
  purgeTrashed(): number {
    const purge = this.db.transaction(() => {
      const doomed = this.db.query(
        "SELECT id FROM conversations WHERE deleted_at IS NOT NULL",
      ).all() as Array<{ id: string }>;
      const deleteEvents = this.db.query("DELETE FROM events WHERE conversation_id = ?");
      for (const conversation of doomed) {
        const subtasks = this.db.query(
          "SELECT id FROM subtasks WHERE conversation_id = ?",
        ).all(conversation.id) as Array<{ id: string }>;
        for (const subtask of subtasks) deleteEvents.run(subtask.id);
        this.db.query("DELETE FROM subtasks WHERE conversation_id = ?").run(conversation.id);
        deleteEvents.run(conversation.id);
        this.db.query("DELETE FROM conversations WHERE id = ?").run(conversation.id);
      }
      return doomed.length;
    });
    return purge();
  }

  /** Retire une continuation ratée et ses événements sans toucher à sa source. */
  deleteFailedContinuation(id: string): boolean {
    const remove = this.db.transaction(() => {
      const row = this.db.query(
        "SELECT continued_from, handoff_pending FROM conversations WHERE id = ?",
      ).get(id) as { continued_from: string | null; handoff_pending: number } | null;
      if (!row?.continued_from || !row.handoff_pending) return false;
      const subtasks = this.db.query(
        "SELECT id FROM subtasks WHERE conversation_id = ?",
      ).all(id) as Array<{ id: string }>;
      const deleteEvents = this.db.query("DELETE FROM events WHERE conversation_id = ?");
      for (const subtask of subtasks) deleteEvents.run(subtask.id);
      this.db.query("DELETE FROM subtasks WHERE conversation_id = ?").run(id);
      this.db.query("DELETE FROM events WHERE conversation_id = ?").run(id);
      return this.db.query("DELETE FROM conversations WHERE id = ?").run(id).changes === 1;
    });
    return remove();
  }

  completeHandoff(id: string): boolean {
    const complete = this.db.transaction(() => {
      const row = this.db.query(`
        UPDATE conversations
        SET handoff_pending = 0, updated_at = ?
        WHERE id = ? AND handoff_pending = 1
        RETURNING continued_from
      `).get(new Date().toISOString(), id) as { continued_from: string | null } | null;
      if (!row) return false;
      if (row.continued_from) this.transferPin(row.continued_from, id);
      return true;
    });
    return complete();
  }

  /** Finalise les tours réussis, puis nettoie les continuations interrompues. */
  sweepPendingHandoffs(): number {
    const rows = this.db.query(`
      SELECT id FROM conversations WHERE handoff_pending = 1
    `).all() as Array<{ id: string }>;
    let removed = 0;
    for (const row of rows) {
      const lastStatus = this.listEvents(row.id)
        .filter((event) => event.type === "status")
        .at(-1);
      if (lastStatus?.type === "status" && lastStatus.state === "done") {
        this.completeHandoff(row.id);
        continue;
      }
      if (this.deleteFailedContinuation(row.id)) removed += 1;
    }
    return removed;
  }

  findByCliSessionId(cliSessionId: string): Conversation | null {
    const row = this.db.query("SELECT id FROM conversations WHERE cli_session_id = ? ORDER BY updated_at DESC LIMIT 1")
      .get(cliSessionId) as { id: string } | null;
    return row ? this.get(row.id) : null;
  }

  setCliSessionId(id: string, cliSessionId: string): void {
    this.db.query("UPDATE conversations SET cli_session_id = ?, fork_preamble = NULL, updated_at = ? WHERE id = ?")
      .run(cliSessionId, new Date().toISOString(), id);
  }

  updateModel(id: string, input: {
    model: string;
    effort: string | null;
    speed: "standard" | "fast" | null;
  }): void {
    this.db.query(`
      UPDATE conversations
      SET model = ?, effort = ?, speed = ?, updated_at = ?
      WHERE id = ?
    `).run(input.model, input.effort, input.speed, new Date().toISOString(), id);
  }

  /** Estimation de cache à ré-ingérer : somme des tokens déjà comptabilisés. */
  usageTokens(id: string): number {
    return this.listEvents(id).reduce((total, event) => {
      if (event.type !== "usage") return total;
      return total + event.inputTokens + event.outputTokens;
    }, 0);
  }

  // Retourne l'id de la ligne insérée : le broadcast WS le rediffuse tel quel.
  appendEvent(conversationId: string, event: AppEvent, createdAt = new Date().toISOString()): number {
    const append = this.db.transaction(() => {
      let assistantResponseCounted = false;
      if (event.type === "text-final") {
        const lastMessageEvent = this.db.query(
          `SELECT json_extract(payload, '$.type') AS type
           FROM events
           WHERE conversation_id = ?
             AND json_valid(payload)
             AND json_extract(payload, '$.type') IN ('user-message', 'text-final')
           ORDER BY id DESC
           LIMIT 1`,
        ).get(conversationId) as { type?: string } | null;
        assistantResponseCounted = lastMessageEvent?.type === "text-final";
      }
      const result = this.db
        .query("INSERT INTO events (conversation_id, payload, created_at) VALUES (?, ?, ?)")
        .run(conversationId, JSON.stringify(event), createdAt);
      if (event.type === "text-delta" || event.type === "reasoning-delta") return Number(result.lastInsertRowid);
      const messageIncrement = messageCountIncrement(event.type, assistantResponseCounted);
      const resumes = event.type === "user-message" ? 1 : 0;
      this.db.query(
        `UPDATE conversations
         SET updated_at = ?, message_count = message_count + ?,
             archived = CASE WHEN ? THEN 0 ELSE archived END,
             archived_at = CASE WHEN ? THEN NULL ELSE archived_at END,
             archived_by = CASE WHEN ? THEN NULL ELSE archived_by END
         WHERE id = ?`,
      ).run(createdAt, messageIncrement, resumes, resumes, resumes, conversationId);
      return Number(result.lastInsertRowid);
    });
    return append();
  }

  /**
   * Événement prêt à diffuser en WS, avec le `createdAt` exact de sa ligne : sans
   * lui, le bus en horodate une copie quelques millisecondes après l'insertion.
   */
  appendStoredEvent(conversationId: string, event: AppEvent): StoredEvent & { createdAt: string } {
    const payloadCreatedAt = (event as { createdAt?: unknown }).createdAt;
    const createdAt = typeof payloadCreatedAt === "string" ? payloadCreatedAt : new Date().toISOString();
    return { ...event, id: this.appendEvent(conversationId, event, createdAt), createdAt };
  }

  /**
   * Réduit le replay après un tour sans modifier le flux WebSocket déjà émis.
   * Seules les suites CONTIGUËS de deltas sont fusionnées : un outil ou tout
   * autre événement conserve ainsi exactement sa position dans le transcript.
   * L'id du premier delta est conservé, les suivants sont supprimés.
   * La réflexion est fusionnée de la même façon, par suite distincte du texte.
   * Les phases ne servent qu'au tour en cours : elles sont supprimées sans
   * couper la suite de deltas qui les entoure.
   */
  compactTextDeltas(conversationId: string): number {
    const compact = this.db.transaction(() => {
      // octet_length lit la taille sans charger le texte : les sorties d'outils
      // volumineuses restent sur disque et coupent la suite comme tout autre événement.
      const rows = this.db.query(
        `SELECT id, CASE WHEN octet_length(payload) <= ? THEN payload END AS payload
         FROM events WHERE conversation_id = ? ORDER BY id`,
      ).all(COMPACTION_PAYLOAD_MAX_BYTES, conversationId) as Array<{ id: number | bigint; payload: string | null }>;
      let removed = 0;
      let run: Array<{ id: number; event: { type: "text-delta" | "reasoning-delta"; text: string } }> = [];

      const flush = () => {
        if (run.length < 2) {
          run = [];
          return;
        }
        const [first, ...rest] = run;
        this.db.query("UPDATE events SET payload = ? WHERE id = ?")
          .run(JSON.stringify({ ...first.event, text: run.map((item) => item.event.text).join("") }), first.id);
        const remove = this.db.query("DELETE FROM events WHERE id = ?");
        for (const item of rest) remove.run(item.id);
        removed += rest.length;
        run = [];
      };

      for (const row of rows) {
        if (row.payload === null) {
          flush();
          continue;
        }
        try {
          const event = JSON.parse(row.payload) as Partial<AppEvent>;
          if (event.type === "turn-phase") {
            this.db.query("DELETE FROM events WHERE id = ?").run(Number(row.id));
            removed += 1;
            continue;
          }
          if (
            (event.type === "text-delta" || event.type === "reasoning-delta")
            && typeof event.text === "string"
          ) {
            if (run.length > 0 && run[0].event.type !== event.type) flush();
            run.push({
              id: Number(row.id),
              event: { type: event.type, text: event.text },
            });
            continue;
          }
        } catch {
          // Une ligne corrompue coupe la suite ; listEvents la signalera comme avant.
        }
        flush();
      }
      flush();
      return removed;
    });
    return compact();
  }

  /**
   * Clôt en une seule requête les tours que le redémarrage du sidecar a
   * forcément interrompus. La jointure sur conversations exclut les subtasks,
   * dont le statut métier doit aussi être synchronisé par SubtaskRunner.
   * On vise le dernier event de type `status` et non le dernier event tout
   * court : les adapters émettent `running` en premier, donc un tour coupé en
   * plein streaming laisse presque toujours un delta en dernière position.
   */
  sweepOrphanedRuns(): number {
    const result = this.db.query(`
      WITH last_events AS (
        SELECT MAX(events.id) AS id
        FROM events
        INNER JOIN conversations ON conversations.id = events.conversation_id
        WHERE json_valid(events.payload)
          AND json_extract(events.payload, '$.type') = 'status'
        GROUP BY events.conversation_id
      )
      UPDATE events
      SET payload = json_set(
        payload,
        '$.state', 'error',
        '$.error', ?
      )
      WHERE id IN (SELECT id FROM last_events)
        AND json_valid(payload)
        AND json_extract(payload, '$.type') = 'status'
        AND json_extract(payload, '$.state') = 'running'
    `).run(INTERRUPTED_BY_RESTART);
    return result.changes;
  }

  firstEventIdSince(since: string): number | null {
    const bounds = this.db.query("SELECT MIN(id) AS low, MAX(id) AS high FROM events").get() as
      { low: number | null; high: number | null };
    if (bounds.low === null || bounds.high === null) return null;
    const firstFrom = this.db.query("SELECT id, created_at FROM events WHERE id >= ? ORDER BY id LIMIT 1");
    let low = bounds.low;
    let high = bounds.high + 1;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      const row = firstFrom.get(middle) as { id: number; created_at: string } | null;
      if (!row || row.created_at >= since) high = middle;
      else low = row.id + 1;
    }
    return low > bounds.high ? null : low;
  }

  listRestartInterruptions(since: string, limit: number): RestartInterruption[] {
    const firstId = this.firstEventIdSince(since);
    if (firstId === null) return [];
    const rows = this.db.query(`
      WITH last_status AS (
        SELECT events.conversation_id AS conversation_id, MAX(events.id) AS id
        FROM events
        INNER JOIN conversations c ON c.id = events.conversation_id
        WHERE events.id >= ?
          AND c.deleted_at IS NULL
          AND c.archived = 0
          AND c.handoff_pending = 0
          AND COALESCE(c.origin_type, '') <> 'promotion'
          AND json_valid(events.payload)
          AND json_extract(events.payload, '$.type') = 'status'
        GROUP BY events.conversation_id
      ),
      interrupted AS (
        SELECT last_status.conversation_id, last_status.id AS status_id,
          (SELECT created_at FROM events latest
            WHERE latest.conversation_id = last_status.conversation_id
            ORDER BY latest.id DESC LIMIT 1) AS last_activity_at,
          (SELECT payload FROM events prompt
            WHERE prompt.conversation_id = last_status.conversation_id
              AND prompt.id < last_status.id
              AND json_valid(prompt.payload)
              AND json_extract(prompt.payload, '$.type') = 'user-message'
              AND COALESCE(json_extract(prompt.payload, '$.steering'), 0) = 0
            ORDER BY prompt.id DESC LIMIT 1) AS prompt_payload
        FROM last_status
        INNER JOIN events status ON status.id = last_status.id
        WHERE json_extract(status.payload, '$.state') = 'error'
          AND json_extract(status.payload, '$.error') = ?
          AND NOT EXISTS (
            SELECT 1 FROM events later
            WHERE later.conversation_id = last_status.conversation_id
              AND later.id > last_status.id
              AND json_valid(later.payload)
              AND json_extract(later.payload, '$.type') = 'user-message'
          )
      )
      SELECT conversation_id, status_id, last_activity_at
      FROM interrupted
      WHERE last_activity_at >= ?
        AND COALESCE(json_extract(prompt_payload, '$.autoResume'), 0) = 0
      ORDER BY last_activity_at DESC
      LIMIT ?
    `).all(firstId, INTERRUPTED_BY_RESTART, since, limit) as Array<{
      conversation_id: string;
      status_id: number;
      last_activity_at: string;
    }>;
    return rows.map((row) => ({
      conversationId: row.conversation_id,
      statusId: Number(row.status_id),
      lastActivityAt: row.last_activity_at,
    }));
  }

  listEvents(conversationId: string): StoredEvent[] {
    const rows = this.db.query(
      "SELECT id, payload FROM events WHERE conversation_id = ? ORDER BY id"
    ).all(conversationId) as any[];
    const events: StoredEvent[] = [];
    for (const row of rows) {
      try {
        events.push({ ...JSON.parse(row.payload), id: Number(row.id) });
      } catch (error) {
        console.error("Événement de conversation corrompu, ligne ignorée", error);
      }
    }
    return events;
  }

  /**
   * Replay destiné à l'interface. Les limites de quota vivent dans leur canal
   * dédié et chaque `text-final` remplace les deltas qui le précèdent ; les
   * garder dans le transcript multipliait le JSON et le travail React sans
   * ajouter d'information visible. Les deltas postérieurs au dernier final
   * restent présents pour restaurer un tour interrompu en plein streaming.
   */
  listReplayEvents(conversationId: string, includeCreatedAt = false): StoredEvent[] {
    const rows = this.db.query(`
      WITH last_final AS (
        SELECT COALESCE(MAX(id), 0) AS id
        FROM events
        WHERE conversation_id = ?
          AND json_valid(payload)
          AND json_extract(payload, '$.type') = 'text-final'
      )
      SELECT events.id, events.payload, events.created_at
      FROM events, last_final
      WHERE events.conversation_id = ?
        AND (
          NOT json_valid(events.payload)
          OR json_extract(events.payload, '$.type') != 'rate-limit'
        )
        AND (
          NOT json_valid(events.payload)
          OR json_extract(events.payload, '$.type') != 'text-delta'
          OR events.id > last_final.id
        )
      ORDER BY events.id
    `).all(conversationId, conversationId) as Array<{ id: number | bigint; payload: string; created_at: string }>;
    const events: StoredEvent[] = [];
    for (const row of rows) {
      try {
        events.push({
          ...JSON.parse(row.payload),
          id: Number(row.id),
          ...(includeCreatedAt ? { createdAt: row.created_at } : {}),
        });
      } catch (error) {
        console.error("Événement de conversation corrompu, ligne ignorée", error);
      }
    }
    return events;
  }

  listReplayEventPage(
    conversationId: string,
    before: number | null,
    limit: number,
    includeCreatedAt = false,
  ): { events: StoredEvent[]; nextBefore: number | null } {
    const rows = this.db.query(`
      WITH last_final AS (
        SELECT COALESCE(MAX(id), 0) AS id
        FROM events
        WHERE conversation_id = ?
          AND json_valid(payload)
          AND json_extract(payload, '$.type') = 'text-final'
      )
      SELECT events.id, events.payload, events.created_at
      FROM events, last_final
      WHERE events.conversation_id = ?
        AND (? IS NULL OR events.id < ?)
        AND (NOT json_valid(events.payload) OR json_extract(events.payload, '$.type') != 'rate-limit')
        AND (
          NOT json_valid(events.payload)
          OR json_extract(events.payload, '$.type') != 'text-delta'
          OR events.id > last_final.id
        )
      ORDER BY events.id DESC
      LIMIT ?
    `).all(conversationId, conversationId, before, before, limit) as Array<{ id: number | bigint; payload: string; created_at: string }>;
    const events: StoredEvent[] = [];
    for (const row of rows.reverse()) {
      try {
        events.push({
          ...JSON.parse(row.payload),
          id: Number(row.id),
          ...(includeCreatedAt ? { createdAt: row.created_at } : {}),
        });
      } catch (error) {
        console.error("Événement de conversation corrompu, ligne ignorée", error);
      }
    }
    return {
      events,
      nextBefore: rows.length === limit ? Number(rows[0]!.id) : null,
    };
  }

  /** Le dernier événement seul : le snapshot fleet le lit chaque seconde,
   *  charger tout le replay pour un `.at(-1)` coûtait des Mo de JSON.parse. */
  /** Dernier statut de tour : l'issue d'un tour qui vient de quitter la flotte. */
  latestStatus(conversationId: string): Extract<StoredEvent, { type: "status" }> | undefined {
    const row = this.db.query(
      "SELECT id, payload, created_at FROM events WHERE conversation_id = ? AND json_extract(payload, '$.type') = 'status' ORDER BY id DESC LIMIT 1"
    ).get(conversationId) as { id: number; payload: string; created_at: string } | null;
    if (!row) return undefined;
    try {
      return { ...JSON.parse(row.payload), id: Number(row.id), createdAt: row.created_at };
    } catch (error) {
      console.error("Statut de conversation corrompu, ligne ignorée", error);
      return undefined;
    }
  }

  /** Dernier `tool-start` postérieur à `afterId` et à `since`, avec l'id le plus récent examiné. */
  latestToolStartSince(conversationId: string, afterId: number, since: string): {
    lastId: number;
    tool: Extract<AppEvent, { type: "tool-start" }> | null;
  } {
    const max = this.db.query(
      "SELECT MAX(id) AS id FROM events WHERE conversation_id = ? AND id > ?"
    ).get(conversationId, afterId) as { id: number | null };
    if (max.id === null) return { lastId: afterId, tool: null };
    const row = this.db.query(
      `SELECT payload FROM events
       WHERE conversation_id = ? AND id > ? AND id <= ? AND created_at >= ?
         AND payload LIKE '%"type":"tool-start"%'
       ORDER BY id DESC LIMIT 1`
    ).get(conversationId, afterId, max.id, since) as { payload: string } | null;
    if (!row) return { lastId: max.id, tool: null };
    try {
      const event = JSON.parse(row.payload) as AppEvent;
      return { lastId: max.id, tool: event.type === "tool-start" ? event : null };
    } catch {
      return { lastId: max.id, tool: null };
    }
  }

  latestEvent(conversationId: string): StoredEvent | undefined {
    const row = this.db.query(
      "SELECT id, payload FROM events WHERE conversation_id = ? ORDER BY id DESC LIMIT 1"
    ).get(conversationId) as { id: number; payload: string } | null;
    if (!row) return undefined;
    try {
      return { ...JSON.parse(row.payload), id: Number(row.id) };
    } catch (error) {
      console.error("Événement de conversation corrompu, ligne ignorée", error);
      return undefined;
    }
  }
}
