import { expect, test } from "bun:test";
import { reasonixEffort, reasonixUsageWithContext } from "../src/adapters/reasonix";

test("Qwen4 local reçoit les crans de llama.cpp à la place de disabled et max", () => {
  expect(reasonixEffort("qwen4-local", "disabled")).toBe("none");
  expect(reasonixEffort("qwen4-local", "low")).toBe("low");
  expect(reasonixEffort("qwen4-local", "high")).toBe("high");
  expect(reasonixEffort("qwen4-local", "max")).toBe("xhigh");
});

test("go41 garde l'échelle de Pupitre", () => {
  for (const effort of ["disabled", "low", "high", "max"]) {
    expect(reasonixEffort("go41", effort)).toBe(effort);
  }
});

test("le contexte d'un tour Reasonix est celui de son dernier appel au modèle", () => {
  const first = reasonixUsageWithContext({ type: "usage", inputTokens: 7_004, outputTokens: 61 }, null);
  expect(first.contextTokens).toBe(7_065);
  const second = reasonixUsageWithContext({ type: "usage", inputTokens: 14_097, outputTokens: 120 }, first);
  expect(second).toEqual({ type: "usage", inputTokens: 14_097, outputTokens: 120, contextTokens: 7_152 });
  const repeated = reasonixUsageWithContext({ type: "usage", inputTokens: 14_097, outputTokens: 120 }, second);
  expect(repeated.contextTokens).toBe(7_152);
});

test("la fenêtre lue sur llama-server accompagne chaque relevé d'usage", () => {
  const first = reasonixUsageWithContext({ type: "usage", inputTokens: 7_004, outputTokens: 61 }, null, 65_536);
  expect(first).toEqual({ type: "usage", inputTokens: 7_004, outputTokens: 61, contextTokens: 7_065, contextWindowTokens: 65_536 });
  const repeated = reasonixUsageWithContext({ type: "usage", inputTokens: 7_004, outputTokens: 61 }, first, 65_536);
  expect(repeated.contextWindowTokens).toBe(65_536);
  expect(reasonixUsageWithContext({ type: "usage", inputTokens: 10, outputTokens: 1 }, null)).not.toHaveProperty("contextWindowTokens");
});
