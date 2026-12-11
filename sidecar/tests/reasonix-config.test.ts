import { expect, test } from "bun:test";
import { syncReasonixContextWindow, withProviderContextWindow } from "../src/adapters/reasonix-config";

const CONFIG = `default_model = "go41"

[[providers]]
name        = "go41"
kind        = "openai"
context_window = 1000000   # tokens

[[providers]]
name        = "qwen4-local"
kind        = "openai"
context_window = 131072   # suivi par Pupitre
max_output_tokens = 16384

[tools]
context_window = 5
`;

test("seule la fenêtre du provider nommé change, commentaire compris", () => {
  const next = withProviderContextWindow(CONFIG, "qwen4-local", 65_536);
  expect(next).toBe(CONFIG.replace("context_window = 131072   # suivi par Pupitre", "context_window = 65536   # suivi par Pupitre"));
});

test("l'ordre des clés du bloc ne compte pas, et un provider absent laisse le texte intact", () => {
  const reordered = `[[providers]]\ncontext_window = 131_072\nname = "qwen4-local"\n`;
  expect(withProviderContextWindow(reordered, "qwen4-local", 65_536)).toBe(`[[providers]]\ncontext_window = 65536\nname = "qwen4-local"\n`);
  expect(withProviderContextWindow(CONFIG, "inconnu", 65_536)).toBe(CONFIG);
  expect(withProviderContextWindow(`[[providers]]\nname = "qwen4-local"\n`, "qwen4-local", 65_536)).toBe(`[[providers]]\nname = "qwen4-local"\n`);
});

test("le fichier n'est réécrit que si la fenêtre a changé", () => {
  let text = CONFIG;
  const writes: string[] = [];
  const file = { read: () => text, write: (next: string) => { writes.push(next); text = next; } };
  expect(syncReasonixContextWindow("qwen4-local", 131_072, file)).toBe(false);
  expect(syncReasonixContextWindow("qwen4-local", 65_536, file)).toBe(true);
  expect(syncReasonixContextWindow("qwen4-local", 65_536, file)).toBe(false);
  expect(writes).toHaveLength(1);
  expect(text).toContain("context_window = 65536   # suivi par Pupitre");
});

test("un fichier illisible ne bloque pas le tour", () => {
  const file = { read: () => { throw new Error("ENOENT"); }, write: () => { throw new Error("inattendu"); } };
  expect(syncReasonixContextWindow("qwen4-local", 65_536, file)).toBe(false);
});
