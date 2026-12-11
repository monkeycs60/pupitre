import { expect, test } from "bun:test";
import type { AppEvent } from "../src/events";
import { ensureLocalModel, type LocalModelDeps } from "../src/local-models";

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
