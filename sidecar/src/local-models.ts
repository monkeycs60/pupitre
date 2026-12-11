import type { EmitFn } from "./adapters/types";

interface LocalModel {
  health: string;
  unit: string;
}

const LOCAL_MODELS: Record<string, LocalModel> = {
  "qwen4-local": { health: "http://127.0.0.1:8080/health", unit: "qwen4" },
};

export interface LocalModelDeps {
  isHealthy: (url: string) => Promise<boolean>;
  startUnit: (unit: string) => string | null;
  sleep: (ms: number) => Promise<void>;
  timeoutMs: number;
  pollMs: number;
}

async function isHealthy(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(2_000) });
    return response.ok;
  } catch {
    return false;
  }
}

function startUnit(unit: string): string | null {
  try {
    const result = Bun.spawnSync(["systemctl", "--user", "start", unit], { stdout: "ignore", stderr: "pipe", timeout: 30_000 });
    if (result.exitCode === 0) return null;
    return result.stderr.toString().trim() || `code ${result.exitCode}`;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

const DEFAULT_DEPS: LocalModelDeps = {
  isHealthy,
  startUnit,
  sleep: (ms) => Bun.sleep(ms),
  timeoutMs: 180_000,
  pollMs: 2_000,
};

/**
 * llama-server répond 503 tant qu'il charge ses poids : un modèle de 30 Go met
 * jusqu'à une minute à passer au vert après le démarrage du service.
 */
export async function ensureLocalModel(
  model: string,
  emit: EmitFn,
  signal?: AbortSignal,
  deps: LocalModelDeps = DEFAULT_DEPS,
): Promise<string | null> {
  const local = LOCAL_MODELS[model];
  if (!local || await deps.isHealthy(local.health)) return null;

  emit({ type: "turn-phase", phase: "local_model_starting" });
  const startError = deps.startUnit(local.unit);
  if (startError) {
    return `le modèle local ne démarre pas (systemctl --user start ${local.unit}) : ${startError}`;
  }
  const deadline = Date.now() + deps.timeoutMs;
  while (Date.now() < deadline) {
    if (signal?.aborted) return "annulé";
    if (await deps.isHealthy(local.health)) return null;
    await deps.sleep(deps.pollMs);
  }
  return `le modèle local ne répond pas après ${Math.round(deps.timeoutMs / 1000)} s (journalctl --user -u ${local.unit})`;
}
