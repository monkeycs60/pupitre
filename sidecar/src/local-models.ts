import type { EmitFn } from "./adapters/types";

interface LocalModel {
  server: string;
  unit: string;
}

const LOCAL_MODELS: Record<string, LocalModel> = {
  "qwen4-local": { server: "http://127.0.0.1:8080", unit: "qwen4" },
};

const IDLE_STOP_MS = 30 * 60_000;
const IDLE_POLL_MS = 60_000;

export interface LocalModelDeps {
  isHealthy: (url: string) => Promise<boolean>;
  startUnit: (unit: string) => string | null;
  sleep: (ms: number) => Promise<void>;
  timeoutMs: number;
  pollMs: number;
}

async function fetchJson(url: string): Promise<unknown> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(2_000) });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

async function isHealthy(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(2_000) });
    return response.ok;
  } catch {
    return false;
  }
}

function systemctl(action: "start" | "stop", unit: string): string | null {
  const args = action === "stop"
    ? ["systemctl", "--user", "stop", "--no-block", unit]
    : ["systemctl", "--user", "start", unit];
  try {
    const result = Bun.spawnSync(args, { stdout: "ignore", stderr: "pipe", timeout: 30_000 });
    if (result.exitCode === 0) return null;
    return result.stderr.toString().trim() || `code ${result.exitCode}`;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

const DEFAULT_DEPS: LocalModelDeps = {
  isHealthy,
  startUnit: (unit) => systemctl("start", unit),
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
  if (!local || await deps.isHealthy(`${local.server}/health`)) return null;

  emit({ type: "turn-phase", phase: "local_model_starting" });
  const startError = deps.startUnit(local.unit);
  if (startError) {
    return `le modèle local ne démarre pas (systemctl --user start ${local.unit}) : ${startError}`;
  }
  const deadline = Date.now() + deps.timeoutMs;
  while (Date.now() < deadline) {
    if (signal?.aborted) return "annulé";
    if (await deps.isHealthy(`${local.server}/health`)) return null;
    await deps.sleep(deps.pollMs);
  }
  return `le modèle local ne répond pas après ${Math.round(deps.timeoutMs / 1000)} s (journalctl --user -u ${local.unit})`;
}

/** Contexte d'un slot de llama-server : `-c` divisé par le nombre de slots `-np`. */
export async function localContextWindow(
  model: string,
  readJson: (url: string) => Promise<unknown> = fetchJson,
): Promise<number | null> {
  const local = LOCAL_MODELS[model];
  if (!local) return null;
  const props = await readJson(`${local.server}/props`) as { default_generation_settings?: { n_ctx?: unknown } } | null;
  const tokens = props?.default_generation_settings?.n_ctx;
  return typeof tokens === "number" && tokens > 0 ? tokens : null;
}

export interface SlotsReading {
  busy: boolean;
  signature: string;
}

export interface IdleDeps {
  readSlots: (url: string) => Promise<SlotsReading | null>;
  stopUnit: (unit: string) => string | null;
  now: () => number;
}

/**
 * `id_task` d'un slot avance à chaque requête, quel que soit le client
 * (Pupitre dev ou stable, Pi, interface web de llama-server).
 */
export async function readSlots(url: string): Promise<SlotsReading | null> {
  const slots = await fetchJson(url);
  if (!Array.isArray(slots)) return null;
  return {
    busy: slots.some((slot) => slot?.is_processing === true),
    signature: slots.map((slot) => `${slot?.id}:${slot?.id_task}`).join(","),
  };
}

export type IdleTick = "watching" | "stopped" | "down";

export class LocalModelIdleWatch {
  private inFlight = 0;
  private lastActivity: number;
  private signature: string | null = null;

  constructor(
    private readonly local: LocalModel,
    private readonly idleMs: number,
    private readonly deps: IdleDeps,
  ) {
    this.lastActivity = deps.now();
  }

  hold(): () => void {
    this.inFlight += 1;
    this.lastActivity = this.deps.now();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.inFlight -= 1;
      this.lastActivity = this.deps.now();
    };
  }

  async tick(): Promise<IdleTick> {
    const reading = await this.deps.readSlots(`${this.local.server}/slots`);
    const now = this.deps.now();
    const changed = reading !== null && reading.signature !== this.signature;
    if (reading) this.signature = reading.signature;
    if (this.inFlight > 0 || reading?.busy || changed) {
      this.lastActivity = now;
      return "watching";
    }
    if (!reading) return "down";
    if (now - this.lastActivity < this.idleMs) return "watching";
    const error = this.deps.stopUnit(this.local.unit);
    const minutes = Math.round(this.idleMs / 60_000);
    if (error) {
      console.error(`[modèle local] arrêt de ${this.local.unit} après ${minutes} min sans tour impossible : ${error}`);
      return "watching";
    }
    console.log(`[modèle local] ${this.local.unit} arrêté après ${minutes} min sans tour`);
    return "stopped";
  }
}

const watches = new Map<string, LocalModelIdleWatch>();

/**
 * Tient le service du modèle allumé pendant le tour, puis l'arrête après
 * 30 min sans requête. Le retour libère le tour.
 */
export function holdLocalModel(model: string): () => void {
  const local = LOCAL_MODELS[model];
  if (!local) return () => {};
  let watch = watches.get(local.unit);
  if (!watch) {
    const created = new LocalModelIdleWatch(local, IDLE_STOP_MS, {
      readSlots,
      stopUnit: (unit) => systemctl("stop", unit),
      now: Date.now,
    });
    watches.set(local.unit, created);
    const timer = setInterval(() => {
      void created.tick().then((state) => {
        if (state === "watching") return;
        clearInterval(timer);
        if (watches.get(local.unit) === created) watches.delete(local.unit);
      });
    }, IDLE_POLL_MS);
    timer.unref?.();
    watch = created;
  }
  return watch.hold();
}
