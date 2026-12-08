import { expect, test } from "bun:test";
import { VoiceDiffere, type VoiceDiffereDeps } from "../src/voice-differe";
import { VoiceAgentError } from "../src/voice-agents";

function harness() {
  const turns: string[] = [];
  const pending: (() => void)[] = [];
  const reported: number[] = [];
  const listeners = new Set<Parameters<VoiceDiffereDeps["subscribe"]>[0]>();
  let eventId = 42;
  const service = new VoiceDiffere({
    speech: {} as never,
    projects: { list: () => [{ id: "maison", path: "/home/clement/maison", maison: true }] },
    conversations: { get: () => ({ id: "call" }), markRead: () => null } as never,
    agents: {
      news: () => {
        if (reported.includes(eventId)) throw new VoiceAgentError(409, "aucune nouvelle de cet agent");
        return { nickname: "Export", visible: `Nouvelles ${eventId}`, preamble: "", eventId };
      },
      reported: (_id: string, id: number) => { reported.push(id); },
      heard() {}, unprompted() {},
    } as never,
    runner: {
      isRunning: () => pending.length > 0,
      runTurn: async (_id: string, prompt: string) => {
        if (pending.length) throw new Error("deux tours simultanés");
        turns.push(prompt);
        await new Promise<void>((resolve) => pending.push(resolve));
        for (const listener of listeners) listener("call", { type: "text-final", text: `Réponse à ${prompt}` } as never);
        return { state: "done" as const };
      },
    } as never,
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  } as VoiceDiffereDeps);
  const post = (body: object) => service.handle(new Request("http://localhost/api/voice/turn", {
    method: "POST", body: JSON.stringify({ conversationId: "call", text: "", ...body }),
  }), "/api/voice/turn");
  return { turns, reported, post, nextEvent: () => { eventId += 1; }, finish: () => pending.shift()!() };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

test("deux notifications concurrentes attendent la réponse en cours et ne livrent le même événement qu'une fois", async () => {
  const h = harness();
  const reply = await h.post({ text: "Question de Clément" });
  const first = h.post({ news: "agent" });
  const duplicate = h.post({ news: "agent" });
  await tick();
  expect(h.turns).toEqual(["Question de Clément"]);
  h.finish();
  await reply!.text();
  const news = await first;
  expect(h.turns).toEqual(["Question de Clément", "Nouvelles 42"]);
  expect(h.reported).toEqual([42]);
  h.finish();
  expect(await news!.text()).toContain("Réponse à Nouvelles 42");
  const skipped = await duplicate;
  expect(await skipped!.text()).toContain('"skipped":true');
  expect(h.turns).toHaveLength(2);
  h.nextEvent();
  const next = await h.post({ news: "agent" });
  h.finish();
  await next!.text();
  expect(h.turns).toHaveLength(3);
  expect(h.reported).toEqual([42, 43]);
});

test("une requête périmée ne consomme pas le nouvel événement du même agent", async () => {
  const h = harness();
  const stale = await h.post({ news: "agent", newsEventId: 41 });
  expect(await stale!.text()).toContain('"skipped":true');
  expect(h.turns).toEqual([]);
  expect(h.reported).toEqual([]);
  const current = await h.post({ news: "agent", newsEventId: 42 });
  h.finish();
  await current!.text();
  expect(h.turns).toEqual(["Nouvelles 42"]);
  expect(h.reported).toEqual([42]);
});
