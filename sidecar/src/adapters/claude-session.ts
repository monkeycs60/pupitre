import type { ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";
import { parseJsonlLine, type AppEvent } from "../events";
import { killGroup, spawnGroup } from "../process-group";
import { createClaudeLineParser } from "./claude-parser";
import type { EmitFn, OpenAutonomousTurn, RemoteControlHooks, RemoteControlState, SideExchange, SteerFn } from "./types";

/**
 * Un process `claude` par CONVERSATION, au lieu d'un par tour.
 *
 * En mode `-p --input-format stream-json`, le CLI encaisse plusieurs tours sur
 * la même session tant que stdin reste ouvert. Le fermer à chaque tour, comme
 * le fait `spawnJsonl`, oblige à repayer le démarrage de toute la flotte MCP :
 * mesuré à 4,4 s contre 1,8 s avec seulement deux serveurs, et un projet en
 * déclare une douzaine.
 */

const DEFAULT_IDLE_MS = 5 * 60_000;
const DEFAULT_BACKGROUND_MAX_MS = 4 * 60 * 60_000;
const DEFAULT_REMOTE_IDLE_MS = 4 * 60 * 60_000;
const REMOTE_CONTROL_TIMEOUT_MS = 30_000;
const SIDE_QUESTION_TIMEOUT_MS = 3 * 60_000;

function idleMs(): number {
  const raw = Number(process.env.PUPITRE_CLAUDE_IDLE_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_IDLE_MS;
}

/** Inactivité tolérée quand la conversation est suivie depuis le téléphone. */
export function remoteIdleMs(): number {
  const raw = Number(process.env.PUPITRE_CLAUDE_REMOTE_IDLE_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_REMOTE_IDLE_MS;
}

/**
 * Durée maximale d'inactivité tolérée tant que des tâches de fond tournent.
 * Tuer le process tue aussi ces tâches, lancées dans son groupe.
 */
function backgroundMaxMs(): number {
  const raw = Number(process.env.PUPITRE_CLAUDE_BACKGROUND_MAX_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_BACKGROUND_MAX_MS;
}

/** Échappatoire : `0` rétablit un process par tour. */
export function persistenceEnabled(): boolean {
  return process.env.PUPITRE_CLAUDE_PERSISTENT !== "0";
}

export interface ClaudeTurnRequest {
  bin: string;
  /** Sans `-r` : la reprise ne concerne que le démarrage d'un process neuf. */
  args: string[];
  cwd: string;
  cliSessionId: string | null;
  forkFrom?: string;
  /** Ligne JSONL du message utilisateur. */
  line: string;
  /** Rend la ligne JSONL d'une précision envoyée en cours de tour. */
  steerLine: (prompt: string, images: string[]) => string;
  emit: EmitFn;
  signal?: AbortSignal;
  registerSteer?: (steer: SteerFn) => void;
  openAutonomousTurn?: OpenAutonomousTurn;
  /** Le process s'arrête dès la fin du tour : il ne resservira à aucun autre. */
  oneShot?: boolean;
  /** Présent quand la conversation est suivie depuis le téléphone. */
  remoteControl?: RemoteControlHooks;
  env?: Record<string, string>;
  /** Passé en `--name` au lancement seulement : un titre qui change ne relance pas le process. */
  name?: string;
}

/** De quoi ouvrir un tour quand un message arrive sans tour Pupitre en cours. */
type AutonomousHost = Pick<ClaudeTurnRequest, "openAutonomousTurn" | "steerLine">;

export interface AttachRequest extends AutonomousHost {
  bin: string;
  args: string[];
  cwd: string;
  cliSessionId: string;
  name?: string;
  env?: Record<string, string>;
}

export interface RemoteControlRequest extends AttachRequest {
  hooks: RemoteControlHooks;
}

function nameArgs(name: string | undefined): string[] {
  return name ? ["--name", name] : [];
}

export function resumeArgs({ cliSessionId, forkFrom }: Pick<ClaudeTurnRequest, "cliSessionId" | "forkFrom">): string[] {
  if (cliSessionId) return ["-r", cliSessionId];
  return forkFrom ? ["-r", forkFrom, "--fork-session"] : [];
}

function envOf({ env }: Pick<ClaudeTurnRequest, "env">): NodeJS.ProcessEnv {
  return { ...process.env, ...env };
}

interface ActiveTurn {
  emit: EmitFn;
  resolve: () => void;
  settled: boolean;
  detachAbort: () => void;
  received: boolean;
  retryIfSilentDeath: boolean;
  lost: boolean;
}

/** Ce qui ne peut pas changer sans relancer le process. */
function shapeOf(request: Pick<ClaudeTurnRequest, "bin" | "args" | "cwd">): string {
  return JSON.stringify([request.bin, request.cwd, request.args]);
}

class ClaudeSession {
  /** Connu dès l'événement `system/init` du premier tour. */
  cliSessionId: string | null = null;
  private turn: ActiveTurn | null = null;
  /** Tour ouvert par le CLI lui-même, sans message de l'utilisateur. */
  private autonomous: EmitFn | null = null;
  /** Dernier tour reçu, ou rattachement au téléphone : il fournit de quoi ouvrir un tour autonome. */
  private host: AutonomousHost | null = null;
  private remote: RemoteControlHooks | null = null;
  private remoteState: RemoteControlState | null = null;
  private remoteRequest: Promise<RemoteControlState> | null = null;
  private controlRequests = new Map<string, (response: Record<string, unknown>) => void>();
  private nextControlId = 0;
  private backgroundTasks = 0;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private idleSince: number | null = null;
  private stderr = "";
  private closed = false;
  private readonly parseLine = createClaudeLineParser("claude", {
    onBackgroundTasks: (count) => {
      this.backgroundTasks = count;
      if (count === 0 && this.idle) this.armIdle();
    },
  });

  constructor(
    readonly shape: string,
    private readonly child: ChildProcess,
    private readonly onGone: (session: ClaudeSession) => void,
  ) {
    createInterface({ input: child.stdout! })
      .on("line", (line) => this.handleLine(line));
    child.stderr?.on("data", (chunk) => {
      this.stderr = (this.stderr + String(chunk)).slice(-4_000);
    });
    child.on("error", (error) => this.handleGone(String(error)));
    child.on("close", (code) => this.handleGone(
      this.stderr.trim() || `exit ${code}`,
    ));
    // stdin peut casser avant que `close` n'arrive ; le statut terminal
    // viendra de `handleGone`.
    child.stdin?.on("error", () => {});
  }

  get alive(): boolean {
    return !this.closed;
  }

  private get idle(): boolean {
    return this.turn === null && this.autonomous === null && !this.closed;
  }

  private handleLine(line: string): void {
    if (line.startsWith('{"type":"control_response"')) {
      this.handleControlResponse(line);
      return;
    }
    let events: AppEvent[];
    try {
      events = this.parseLine(line);
    } catch (error) {
      console.error("Impossible de parser une ligne JSONL, ligne ignorée", error);
      return;
    }
    for (const event of events) {
      if (event.type === "session") this.cliSessionId = event.cliSessionId;
      if (this.turn) this.turn.received = true;
      const emit = this.turn?.emit ?? this.autonomous ?? this.openAutonomous(event);
      emit?.(event);
      if (event.type !== "status") continue;
      if (this.turn) this.settle();
      else this.closeAutonomous();
    }
  }

  private handleControlResponse(line: string): void {
    const response = parseJsonlLine(line)?.response as Record<string, unknown> | undefined;
    const requestId = typeof response?.request_id === "string" ? response.request_id : null;
    if (!response || requestId === null) return;
    const resolve = this.controlRequests.get(requestId);
    this.controlRequests.delete(requestId);
    resolve?.(response);
  }

  private control(request: Record<string, unknown>, timeoutMs = REMOTE_CONTROL_TIMEOUT_MS): Promise<Record<string, unknown>> {
    const requestId = `pupitre-${++this.nextControlId}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.controlRequests.delete(requestId);
        resolve({ subtype: "error", error: "le process Claude n'a pas répondu" });
      }, timeoutMs);
      timer.unref?.();
      this.controlRequests.set(requestId, (response) => {
        clearTimeout(timer);
        resolve(response);
      });
      const written = this.write(JSON.stringify({ type: "control_request", request_id: requestId, request }));
      if (!written) this.controlRequests.get(requestId)?.({ subtype: "error", error: "process Claude arrêté" });
    });
  }

  private failControls(): void {
    const pending = [...this.controlRequests.values()];
    this.controlRequests.clear();
    for (const resolve of pending) resolve({ subtype: "error", error: "process Claude arrêté" });
  }

  async askSideQuestion(question: string, history: SideExchange[]): Promise<string> {
    if (this.idle) this.armIdle();
    const reply = await this.control({ subtype: "side_question", question, history }, SIDE_QUESTION_TIMEOUT_MS);
    if (reply.subtype !== "success") throw new Error(String(reply.error ?? "question refusée par Claude Code"));
    const answer = (reply.response as { response?: unknown } | undefined)?.response;
    if (typeof answer !== "string" || answer.trim() === "") throw new Error("Claude n'a rien répondu");
    return answer;
  }

  setHost(host: AutonomousHost): void {
    this.host = host;
  }

  /** Inscrit la session sur claude.ai ; idempotent tant que le process vit. */
  enableRemote(hooks: RemoteControlHooks): Promise<RemoteControlState> {
    this.remote = hooks;
    if (this.idle) this.armIdle();
    if (this.remoteState?.state === "connected") {
      hooks.onState(this.remoteState);
      return Promise.resolve(this.remoteState);
    }
    this.remoteRequest ??= this.control({ subtype: "remote_control", enabled: true }).then((response) => {
      this.remoteRequest = null;
      const url = (response.response as { session_url?: unknown } | undefined)?.session_url;
      const state: RemoteControlState = response.subtype === "success" && typeof url === "string"
        ? { state: "connected", url }
        : { state: "error", error: String(response.error ?? "Remote Control refusé par Claude Code") };
      if (this.closed) return { state: "offline" };
      const hooks = this.remote;
      // Suivi coupé pendant l'inscription : le CLI a reçu `enabled: false` après.
      if (hooks === null) return { state: "offline" };
      this.remoteState = state.state === "connected" ? state : null;
      if (state.state === "error") {
        this.remote = null;
        if (this.idle) this.armIdle();
      }
      hooks?.onState(state);
      return state;
    });
    return this.remoteRequest;
  }

  disableRemote(): void {
    if (this.remote === null) return;
    this.remote = null;
    this.remoteState = null;
    if (!this.closed) void this.control({ subtype: "remote_control", enabled: false });
    if (this.idle) this.armIdle();
  }

  /** Conversation rangée : plus de suivi, et le process part s'il ne travaille pas. */
  retire(): void {
    this.disableRemote();
    if (this.idle && this.backgroundTasks === 0) this.destroy();
  }

  private notifyRemoteGone(): void {
    const remote = this.remote;
    this.remote = null;
    this.remoteState = null;
    remote?.onState({ state: "offline" });
  }

  private openAutonomous(event: AppEvent): EmitFn | null {
    if (event.type === "session" || event.type === "rate-limit") return null;
    const request = this.host;
    if (!request?.openAutonomousTurn || this.closed) return null;
    this.clearIdle();
    this.autonomous = request.openAutonomousTurn({
      steer: async (input) => {
        if (this.autonomous === null || this.closed) return false;
        return this.write(request.steerLine(input.prompt, input.images));
      },
      cancel: () => {
        const emit = this.autonomous;
        if (emit === null) return;
        this.autonomous = null;
        emit({ type: "status", state: "error", error: "annulé" });
        this.destroy();
      },
    });
    return this.autonomous;
  }

  private closeAutonomous(): void {
    if (this.autonomous === null) return;
    this.autonomous = null;
    if (!this.closed) this.armIdle();
  }

  private handleGone(detail: string): void {
    if (this.closed) return;
    this.closed = true;
    const turn = this.turn;
    if (turn && !turn.settled) {
      if (turn.retryIfSilentDeath && !turn.received) turn.lost = true;
      else turn.emit({ type: "status", state: "error", error: detail });
    }
    const autonomous = this.autonomous;
    this.autonomous = null;
    autonomous?.({ type: "status", state: "error", error: detail });
    this.settle();
    this.clearIdle();
    this.failControls();
    this.notifyRemoteGone();
    this.onGone(this);
  }

  /** Clôt le tour courant sans toucher au process : il resservira. */
  private settle(): void {
    const turn = this.turn;
    if (!turn || turn.settled) return;
    turn.settled = true;
    turn.detachAbort();
    this.turn = null;
    if (!this.closed) this.armIdle();
    turn.resolve();
  }

  private armIdle(): void {
    this.clearIdle();
    this.idleSince = Date.now();
    this.scheduleIdleCheck();
  }

  private scheduleIdleCheck(): void {
    const timer = setTimeout(() => {
      this.idleTimer = null;
      const since = this.idleSince ?? Date.now();
      if (this.backgroundTasks > 0 && Date.now() - since < backgroundMaxMs()) {
        this.scheduleIdleCheck();
        return;
      }
      this.destroy();
    }, this.remote === null ? idleMs() : remoteIdleMs());
    timer.unref?.();
    this.idleTimer = timer;
  }

  private clearIdle(): void {
    this.idleSince = null;
    if (this.idleTimer === null) return;
    clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  destroy(): void {
    if (this.closed) return;
    this.closed = true;
    this.clearIdle();
    const autonomous = this.autonomous;
    this.autonomous = null;
    autonomous?.({ type: "status", state: "error", error: "process Claude arrêté" });
    this.failControls();
    this.notifyRemoteGone();
    killGroup(this.child, "SIGTERM");
    const forceKill = setTimeout(() => killGroup(this.child, "SIGKILL"), 3_000);
    forceKill.unref?.();
    this.onGone(this);
  }

  /** Rend `true` quand le process est mort avant toute réponse à ce tour, qui n'a rien émis d'autre. */
  run(request: ClaudeTurnRequest, attempt: { retryIfSilentDeath: boolean; announce: boolean }): Promise<boolean> {
    return new Promise((resolveRun) => {
      let turnRecord: ActiveTurn | null = null;
      const resolve = () => resolveRun(turnRecord?.lost ?? false);
      this.clearIdle();
      this.host = request;
      const autonomous = this.autonomous;
      this.autonomous = null;
      autonomous?.({ type: "status", state: "done" });
      if (attempt.announce) request.emit({ type: "status", state: "running" });

      if (request.signal?.aborted || this.closed) {
        request.emit({ type: "status", state: "error", error: "annulé" });
        this.destroy();
        resolve();
        return;
      }

      const onAbort = () => {
        const turn = this.turn;
        if (turn && !turn.settled) {
          turn.settled = true;
          this.turn = null;
          turn.emit({ type: "status", state: "error", error: "annulé" });
          // Annuler tue le process : le protocole n'offre pas d'interruption
          // en cours de tour, et un tour à moitié lu polluerait le suivant.
          this.destroy();
          turn.resolve();
        }
      };
      request.signal?.addEventListener("abort", onAbort, { once: true });

      turnRecord = {
        emit: request.emit,
        resolve,
        settled: false,
        detachAbort: () => request.signal?.removeEventListener("abort", onAbort),
        received: false,
        retryIfSilentDeath: attempt.retryIfSilentDeath,
        lost: false,
      };
      this.turn = turnRecord;

      request.registerSteer?.(async (input) => {
        const turn = this.turn;
        if (!turn || turn.settled || this.closed) return false;
        return this.write(request.steerLine(input.prompt, input.images));
      });

      // Un binaire introuvable rend stdin inutilisable avant que l'événement
      // `error` n'arrive. C'est lui qui porte la cause exploitable (ENOENT et
      // le nom du binaire) ; l'échec d'écriture ne dirait que son symptôme.
      this.write(request.line);
    });
  }

  private write(line: string): boolean {
    const stdin = this.child.stdin;
    if (!stdin || stdin.destroyed) return false;
    return stdin.write(line + "\n") || true;
  }
}

const SPARE_TTL_MS = 120_000;

class ClaudeSessionPool {
  private byCliSession = new Map<string, ClaudeSession>();
  /** Session dont l'id n'est pas encore connu : le premier tour est en cours. */
  private pendingId = new Set<ClaudeSession>();
  /** Process lancés d'avance, par forme, en attente de leur premier tour. */
  private spares = new Map<string, { session: ClaudeSession; timer: ReturnType<typeof setTimeout> }>();

  warm(request: Pick<ClaudeTurnRequest, "bin" | "args" | "cwd" | "name" | "env">, ttlMs = SPARE_TTL_MS): void {
    const shape = shapeOf(request);
    const existing = this.spares.get(shape);
    if (existing?.session.alive) {
      clearTimeout(existing.timer);
      existing.timer = setTimeout(() => this.dropSpare(shape), ttlMs);
      existing.timer.unref?.();
      return;
    }
    const child = spawnGroup(request.bin, [...request.args, ...nameArgs(request.name)], { cwd: request.cwd, env: envOf(request), stdio: ["pipe", "pipe", "pipe"] });
    const session = new ClaudeSession(shape, child, (gone) => {
      this.forget(gone);
      if (this.spares.get(shape)?.session === gone) this.dropSpare(shape);
    });
    const timer = setTimeout(() => this.dropSpare(shape), ttlMs);
    timer.unref?.();
    this.spares.set(shape, { session, timer });
  }

  private dropSpare(shape: string): void {
    const spare = this.spares.get(shape);
    if (!spare) return;
    this.spares.delete(shape);
    clearTimeout(spare.timer);
    if (spare.session.alive) spare.session.destroy();
  }

  private takeSpare(shape: string): ClaudeSession | null {
    const spare = this.spares.get(shape);
    if (!spare) return null;
    this.spares.delete(shape);
    clearTimeout(spare.timer);
    return spare.session.alive ? spare.session : null;
  }

  async runTurn(request: ClaudeTurnRequest): Promise<void> {
    await this.runAttempt(request, true);
  }

  /**
   * Un process gardé entre deux tours peut mourir juste avant le suivant : son
   * `close` arrive alors après l'envoi du message. Le tour repart une fois sur
   * un process neuf ; un process neuf qui meurt sans répondre reste une erreur.
   */
  private async runAttempt(request: ClaudeTurnRequest, first: boolean): Promise<void> {
    const { session, launched } = this.acquire(request);
    if (request.remoteControl) void session.enableRemote(request.remoteControl);
    else session.disableRemote();
    let lost = false;
    try {
      lost = await session.run(request, { retryIfSilentDeath: first && !launched, announce: first });
    } finally {
      if (request.oneShot) session.destroy();
      else this.index(session);
    }
    if (lost) await this.runAttempt(request, false);
  }

  private acquire(request: ClaudeTurnRequest): { session: ClaudeSession; launched: boolean } {
    const shape = shapeOf(request);
    const id = request.cliSessionId;
    const reusable = id === null ? undefined : this.byCliSession.get(id);
    if (reusable?.alive && reusable.shape === shape) return { session: reusable, launched: false };
    // Modèle, mode de permission ou sélection MCP changés : le process en
    // place porte les anciens et ne peut pas les rejouer.
    if (reusable) reusable.destroy();
    const spare = id === null && !request.forkFrom ? this.takeSpare(shape) : null;
    if (spare) {
      this.pendingId.add(spare);
      return { session: spare, launched: false };
    }

    const args = [...request.args, ...resumeArgs(request), ...nameArgs(request.name)];
    const child = spawnGroup(request.bin, args, {
      cwd: request.cwd,
      env: envOf(request),
      stdio: ["pipe", "pipe", "pipe"],
    });
    const session = new ClaudeSession(shape, child, (gone) => this.forget(gone));
    session.cliSessionId = id;
    this.pendingId.add(session);
    return { session, launched: true };
  }

  private attach(request: AttachRequest): ClaudeSession {
    const id = request.cliSessionId;
    const live = this.byCliSession.get(id)
      ?? [...this.pendingId].find((session) => session.cliSessionId === id);
    if (live?.alive) return live;
    const child = spawnGroup(request.bin, [...request.args, "-r", id, ...nameArgs(request.name)], {
      cwd: request.cwd,
      env: envOf(request),
      stdio: ["pipe", "pipe", "pipe"],
    });
    const session = new ClaudeSession(shapeOf(request), child, (gone) => this.forget(gone));
    session.cliSessionId = id;
    session.setHost(request);
    this.byCliSession.set(id, session);
    return session;
  }

  askSideQuestion(request: AttachRequest, question: string, history: SideExchange[]): Promise<string> {
    return this.attach(request).askSideQuestion(question, history);
  }

  /** Rend la conversation joignable depuis claude.ai sans attendre de tour. */
  enableRemoteControl(request: RemoteControlRequest): Promise<RemoteControlState> {
    return this.attach(request).enableRemote(request.hooks);
  }

  disableRemoteControl(cliSessionId: string): void {
    this.byCliSession.get(cliSessionId)?.disableRemote();
  }

  retire(cliSessionId: string): void {
    this.byCliSession.get(cliSessionId)?.retire();
  }

  private index(session: ClaudeSession): void {
    this.pendingId.delete(session);
    const id = session.cliSessionId;
    if (id === null) return;
    if (session.alive) this.byCliSession.set(id, session);
    else this.byCliSession.delete(id);
  }

  private forget(session: ClaudeSession): void {
    this.pendingId.delete(session);
    const id = session.cliSessionId;
    if (id !== null && this.byCliSession.get(id) === session) {
      this.byCliSession.delete(id);
    }
  }

  /** Arrêt du sidecar : sans ça les process persistants deviennent la fuite. */
  shutdown(): void {
    for (const session of [...this.byCliSession.values(), ...this.pendingId]) {
      session.destroy();
    }
    for (const shape of [...this.spares.keys()]) this.dropSpare(shape);
    this.byCliSession.clear();
    this.pendingId.clear();
  }

  /** Nombre de process vivants, pour les tests et le diagnostic. */
  size(): number {
    return this.byCliSession.size + this.pendingId.size + this.spares.size;
  }
}

export const claudeSessions = new ClaudeSessionPool();
