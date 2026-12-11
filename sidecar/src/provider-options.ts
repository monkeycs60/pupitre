import type { Provider } from "./events";

export const EFFORTS_BY_PROVIDER = {
  claude: ["low", "medium", "high", "xhigh", "max"],
  codex: ["low", "medium", "high", "xhigh"],
  grok: ["low", "medium", "high", "xhigh"],
  reasonix: ["disabled", "low", "high", "max"],
} as const satisfies Record<Provider, readonly string[]>;
export const MODELS_BY_PROVIDER = {
  claude: ["fable-5.2", "opus-5.5", "sonnet-5.5", "haiku-5.5"],
  codex: ["gpt-6-astra", "gpt-6.1-sol", "gpt-6-luna"],
  grok: ["grok-4.6", "grok-4.5"],
  reasonix: ["go41", "qwen4-local"],
} as const satisfies Record<Provider, readonly string[]>;
export const SPEEDS = ["standard", "fast"] as const;

export const DEFAULTS_BY_PROVIDER = {
  claude: { model: "opus-5.5", effort: "medium" },
  codex: { model: "gpt-6.1-sol", effort: "high" },
  grok: { model: "grok-4.6", effort: "high" },
  reasonix: { model: "qwen4-local", effort: "high" },
} as const satisfies Record<Provider, { model: string; effort: string }>;
