import { expect, test } from "bun:test";
import type { AppEvent } from "../src/events";
import {
  ensureLocalModel,
  LocalModelIdleWatch,
  localContextWindow,
  type LocalModelDeps,
  type SlotsReading,
} from "../src/local-models";

function deps(healthSequence: boolean[], startError: string | null = null) {
  const started: string[] = [];
  const value: LocalModelDeps = {
    isHealthy: async () => healthSequence.shift() ?? false,
    startUnit: (unit) => {
      started.push(unit);
      return startError;
    },
    sleep: async () => {},
    timeoutMs: 50,
    pollMs: 1,
  };
  return { value, started };
}

test("un modèle distant ne touche à aucun service", async () => {
  const events: AppEvent[] = [];
  const { value, started } = deps([]);
  expect(await ensureLocalModel("go41", (event) => events.push(event), undefined, value)).toBeNull();
  expect(started).toEqual([]);
  expect(events).toEqual([]);
});

test("Qwen4 local déjà prêt part sans démarrer le service", async () => {
  const { value, started } = deps([true]);
  expect(await ensureLocalModel("qwen4-local", () => {}, undefined, value)).toBeNull();
  expect(started).toEqual([]);
});

test("Qwen4 local arrêté : le service démarre et le tour attend qu'il réponde", async () => {
  const events: AppEvent[] = [];
  const { value, started } = deps([false, false, false, true]);
  expect(await ensureLocalModel("qwen4-local", (event) => events.push(event), undefined, value)).toBeNull();
  expect(started).toEqual(["qwen4"]);
  expect(events).toEqual([{ type: "turn-phase", phase: "local_model_starting" }]);
});

test("un service qui refuse de démarrer donne une erreur lisible", async () => {
  const { value } = deps([false], "Unit qwen4.service not found.");
  expect(await ensureLocalModel("qwen4-local", () => {}, undefined, value))
    .toBe("le modèle local ne démarre pas (systemctl --user start qwen4) : Unit qwen4.service not found.");
});

test("un modèle qui ne répond jamais finit en erreur", async () => {
  const { value } = deps([]);
  expect(await ensureLocalModel("qwen4-local", () => {}, undefined, value)).toContain("ne répond pas");
});

test("la fenêtre de contexte vient du slot de llama-server", async () => {
  const urls: string[] = [];
  const read = async (url: string) => {
    urls.push(url);
    return { default_generation_settings: { n_ctx: 65_536 } };
  };
  expect(await localContextWindow("qwen4-local", read)).toBe(65_536);
  expect(urls).toEqual(["http://127.0.0.1:8080/props"]);
  expect(await localContextWindow("qwen4-local", async () => null)).toBeNull();
  expect(await localContextWindow("go41", read)).toBeNull();
});

const MINUTE = 60_000;

function idleWatch(readings: Array<SlotsReading | null>) {
  let now = 0;
  const stopped: string[] = [];
  const watch = new LocalModelIdleWatch(
    { server: "http://127.0.0.1:8080", unit: "qwen4" },
    30 * MINUTE,
    {
      readSlots: async () => (readings.length > 1 ? readings.shift()! : readings[0]!),
      stopUnit: (unit) => {
        stopped.push(unit);
        return null;
      },
      now: () => now,
    },
  );
  return { watch, stopped, advance: (ms: number) => { now += ms; } };
}

const idle = { busy: false, signature: "0:348" };

test("sans requête pendant 30 min, le service s'arrête", async () => {
  const { watch, stopped, advance } = idleWatch([idle]);
  expect(await watch.tick()).toBe("watching");
  advance(29 * MINUTE);
  expect(await watch.tick()).toBe("watching");
  advance(MINUTE);
  expect(await watch.tick()).toBe("stopped");
  expect(stopped).toEqual(["qwen4"]);
});

test("une requête d'un autre client repousse l'arrêt", async () => {
  const { watch, stopped, advance } = idleWatch([idle, idle, { busy: false, signature: "0:351" }]);
  await watch.tick();
  advance(20 * MINUTE);
  await watch.tick();
  advance(20 * MINUTE);
  expect(await watch.tick()).toBe("watching");
  advance(20 * MINUTE);
  expect(await watch.tick()).toBe("watching");
  advance(10 * MINUTE);
  expect(await watch.tick()).toBe("stopped");
  expect(stopped).toEqual(["qwen4"]);
});

test("une génération en cours ou un tour Pupitre ouvert empêchent l'arrêt", async () => {
  const busy = idleWatch([{ busy: true, signature: "0:348" }]);
  await busy.watch.tick();
  busy.advance(45 * MINUTE);
  expect(await busy.watch.tick()).toBe("watching");

  const turn = idleWatch([idle]);
  const release = turn.watch.hold();
  await turn.watch.tick();
  turn.advance(45 * MINUTE);
  expect(await turn.watch.tick()).toBe("watching");
  release();
  turn.advance(29 * MINUTE);
  expect(await turn.watch.tick()).toBe("watching");
  turn.advance(MINUTE);
  expect(await turn.watch.tick()).toBe("stopped");
  expect([...busy.stopped, ...turn.stopped]).toEqual(["qwen4"]);
});

test("un service déjà arrêté met fin à la surveillance sans rien arrêter", async () => {
  const { watch, stopped } = idleWatch([null]);
  expect(await watch.tick()).toBe("down");
  expect(stopped).toEqual([]);
});
