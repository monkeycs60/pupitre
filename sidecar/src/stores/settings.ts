import type { Database } from "bun:sqlite";

/**
 * Repères de migration écrits par `openDb` dans la même table que les réglages
 * utilisateur. Ils ne font pas partie du contrat exposé par `all()`, que le
 * serveur sérialise tel quel dans sa réponse HTTP.
 */
export const MESSAGE_COUNT_MIGRATION_KEY = "conversation-message-count-v2";
export const SPEED_REVIEW_MIGRATION_KEY = "speed-review-follows-preset-v1";
export const QUALITY_FABLE_51_MIGRATION_KEY = "quality-preset-fable-5-1-v1";
export const OBSOLETE_MODELS_MIGRATION_KEY = "obsolete-models-gpt-6-opus-5-5-v1";
export const SOL_61_MIGRATION_KEY = "gpt-6-sol-to-6-1-v1";
export const FABLE_52_MIGRATION_KEY = "fable-5-1-to-5-2-v1";
export const PROJECT_LAUNCH_CONFIG_MIGRATION_KEY = "project-launch-config-v1";
export const TICKET_AUDIT_YOLO_MIGRATION_KEY = "ticket-audit-yolo-v1";
export const TRUNK_TICKETS_MIGRATION_KEY = "trunk-branch-tickets-v1";
export const INTEGRATION_TOKENS_KEY = "integrationTokens";
export const WEB_PUSH_VAPID_KEY = "webPushVapid";
export const WEB_PUSH_SUBSCRIPTIONS_KEY = "webPushSubscriptions";

/** Comptabilité du suivi du temps : filigrane de synchronisation, battement du
 *  process, date de reprise d'historique. Ce ne sont pas des réglages. */
export const TIME_SYNC_WATERMARK_KEY = "time-tracking:last-event-id";
export const TIME_HEARTBEAT_KEY = "time-tracking:heartbeat";
export const TIME_BACKFILL_KEY = "time-tracking:backfilled-at";

const INTERNAL_KEYS = new Set([
  MESSAGE_COUNT_MIGRATION_KEY,
  SPEED_REVIEW_MIGRATION_KEY,
  QUALITY_FABLE_51_MIGRATION_KEY,
  OBSOLETE_MODELS_MIGRATION_KEY,
  SOL_61_MIGRATION_KEY,
  FABLE_52_MIGRATION_KEY,
  PROJECT_LAUNCH_CONFIG_MIGRATION_KEY,
  TICKET_AUDIT_YOLO_MIGRATION_KEY,
  TRUNK_TICKETS_MIGRATION_KEY,
  TIME_SYNC_WATERMARK_KEY,
  TIME_HEARTBEAT_KEY,
  TIME_BACKFILL_KEY,
  "visual-feedback-token-hash",
  WEB_PUSH_VAPID_KEY,
  WEB_PUSH_SUBSCRIPTIONS_KEY,
]);

export class SettingsStore {
  constructor(private db: Database) {}

  get<T = unknown>(key: string): T | null {
    const row = this.db.query("SELECT value FROM settings WHERE key = ?").get(key) as
      | { value: string }
      | null;
    return row ? JSON.parse(row.value) as T : null;
  }

  set(key: string, value: unknown): void {
    const encoded = JSON.stringify(value);
    if (encoded === undefined) {
      throw new TypeError(`Le réglage ${key} n'est pas sérialisable en JSON`);
    }
    this.db.query(`
      INSERT INTO settings (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(key, encoded);
  }

  all(): Record<string, unknown> {
    const rows = this.db.query("SELECT key, value FROM settings ORDER BY key").all() as Array<{
      key: string;
      value: string;
    }>;
    return Object.fromEntries(rows
      .filter((row) => !INTERNAL_KEYS.has(row.key))
      .map((row) => [row.key, JSON.parse(row.value)]));
  }
}
