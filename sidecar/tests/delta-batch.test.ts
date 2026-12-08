import { describe, expect, test } from "bun:test";
import { batchDeltas } from "../src/delta-batch";
import type { AppEvent } from "../src/events";

describe("batchDeltas", () => {
  test("fusionne les fragments d'une même fenêtre en un seul événement", async () => {
    const persisted: AppEvent[] = [];
    const { push } = batchDeltas((event) => persisted.push(event), 20);
    push({ type: "text-delta", text: "Bon" });
    push({ type: "text-delta", text: "jour" });
    push({ type: "text-delta", text: " !" });
    expect(persisted).toEqual([]);
    await Bun.sleep(40);
    expect(persisted).toEqual([{ type: "text-delta", text: "Bonjour !" }]);
  });

  test("un autre événement vide le fragment en attente avant lui", () => {
    const persisted: AppEvent[] = [];
    const { push } = batchDeltas((event) => persisted.push(event), 1_000);
    push({ type: "reasoning-delta", text: "je " });
    push({ type: "reasoning-delta", text: "cherche" });
    push({ type: "text-delta", text: "Voici" });
    push({ type: "tool-start", toolId: "t1", toolName: "Read", input: {} });
    push({ type: "text-delta", text: "Fini" });
    push({ type: "status", state: "done" });
    expect(persisted.map((event) => event.type)).toEqual([
      "reasoning-delta",
      "text-delta",
      "tool-start",
      "text-delta",
      "status",
    ]);
    expect(persisted[0]).toEqual({ type: "reasoning-delta", text: "je cherche" });
    expect(persisted[3]).toEqual({ type: "text-delta", text: "Fini" });
  });

  test("flush écrit le reste sans attendre la fenêtre", async () => {
    const persisted: AppEvent[] = [];
    const { push, flush } = batchDeltas((event) => persisted.push(event), 20);
    push({ type: "text-delta", text: "fin" });
    flush();
    expect(persisted).toEqual([{ type: "text-delta", text: "fin" }]);
    await Bun.sleep(40);
    expect(persisted).toHaveLength(1);
  });
});
