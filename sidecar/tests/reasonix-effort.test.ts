import { expect, test } from "bun:test";
import { reasonixEffort } from "../src/adapters/reasonix";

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
