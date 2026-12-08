import type { Database } from "bun:sqlite";

export interface AppNotification {
  id: number;
  kind: "routine" | "long-task" | "external" | "activity";
  title: string;
  body: string;
  conversation_id: string | null;
  created_at: string;
}

export class NotificationStore {
  constructor(
    private readonly db: Database,
    private readonly onCreate?: (notification: AppNotification) => void,
  ) {}

  create(input: Omit<AppNotification, "id" | "created_at">): AppNotification {
    const createdAt = new Date().toISOString();
    const result = this.db.query(`
      INSERT INTO app_notifications (kind, title, body, conversation_id, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(input.kind, input.title, input.body, input.conversation_id, createdAt);
    const notification = this.db.query("SELECT * FROM app_notifications WHERE id = ?")
      .get(Number(result.lastInsertRowid)) as AppNotification;
    this.onCreate?.(notification);
    return notification;
  }

  listAfter(id: number): AppNotification[] {
    return this.db.query(`
      SELECT * FROM app_notifications WHERE id > ? ORDER BY id LIMIT 100
    `).all(id) as AppNotification[];
  }

  latestId(): number {
    const row = this.db.query("SELECT COALESCE(MAX(id), 0) AS id FROM app_notifications")
      .get() as { id: number };
    return row.id;
  }
}
