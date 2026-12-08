import { batchDeltas } from "./delta-batch";
import type { Conversation, ConversationStore } from "./stores/conversations";
import type { Project, ProjectStore } from "./stores/projects";
import type { MediaStore } from "./media";
import { INTERRUPTED_BY_RESTART, type AppEvent, type MediaAttachment, type StoredEvent } from "./events";
import { runProviderTurn } from "./adapters/run";
import type { QuotaTracker } from "./quotas";
import { ConversationActivity } from "./conversation-activity";
import type { GitProjectService, GitTurnTracking } from "./git";
import type { SkillInventory } from "./skills";
import type { AppNotification } from "./stores/notifications";
import { generateDigest, isContextSaturated, shouldRefreshDigest, type DigestSource } from "./conversation-digest";
import { DEFAULT_ACTION_FORMAT, withActionFormat } from "./response-format";
import { claudeServerDefinitions } from "./mcp-inventory";
import type { ActionFormat } from "./response-format";
import { conversationCwd, conversationWorktrees } from "./workspace";
import type { AutonomousTurnControls, EmitFn, RemoteControlHooks, RemoteControlState, SideExchange, SteerFn } from "./adapters/types";
import { askClaudeSideQuestion, disableClaudeRemoteControl, enableClaudeRemoteControl, prewarmClaudeTurn, retireClaudeSession } from "./adapters/claude";
import { remoteIdleMs } from "./adapters/claude-session";
import { withToolMentions } from "./tool-mentions";
import { withConversationMentions } from "./conversation-references";
import {
  assistantImageRoots,
  importInlineImages,
  importLocalMarkdownImages,
  resolveAttachmentImages,
} from "./assistant-media";
import type { ProblemAxisRunStore } from "./stores/problem-axis-runs";

type BroadcastFn = (conversationId: string, event: StoredEvent) => void;

interface ActiveTurn {
  controller: AbortController;
  done: Promise<void>;
  finish: () => void;
  startedAt: string;
  steerReady: Promise<SteerFn> | null;
  persistSteer: (event: Extract<AppEvent, { type: "user-message" }>) => void;
  cancelledByUser: boolean;
}

function attachmentPrompt(
  attachments: MediaAttachment[],
  media: MediaStore,
): string {
  if (attachments.length === 0) return "";
  const lines = attachments.map((attachment) => {
    const path = media.absolutePath(attachment.name);
    return `- ${attachment.originalName} (${attachment.mimeType}, ${attachment.size} octets) : ${path}`;
  });
  return "\n\n[Pièces jointes disponibles]\n" + lines.join("\n")
    + "\nConsulte les fichiers joints avec les outils disponibles si nécessaire.";
}

const SIDE_QUESTION_FORMAT = "[Question à part : réponds seulement à cette question, en quelques phrases, sans bloc TODO ni FOLLOW-UP. La demande en cours est traitée ailleurs : n’y réponds pas ici.]";

export const PREAMBLE_PHASE_DELAY_MS = 300;

export interface ActiveTurnSnapshot {
  conversationId: string;
  startedAt: string;
}

export interface RemoteControlStatus {
  enabled: boolean;
  url: string | null;
  /** Un process Claude tourne et répond à claude.ai. */
  live: boolean;
  error?: string;
}

export interface TurnOutcome {
  cancelled?: boolean;
  state: "done" | "error";
  error?: string;
}

export function sweepOrphanedRuns(
  convs: ConversationStore,
): void {
  convs.sweepOrphanedRuns();
}

/**
 * Traduit la sélection MCP d'un projet en option de tour. `null` quand le
 * projet ne filtre pas : le CLI garde alors son comportement natif.
 */
function selectedMcpServers(
  project: Project,
): { mcpServers: Record<string, unknown>; mcpAllowed: string[] } | null {
  if (project.mcp_servers === null) return null;
  const available = claudeServerDefinitions(project.path);
  const kept = Object.fromEntries(
    project.mcp_servers
      .filter((name) => name in available)
      .map((name) => [name, available[name]]),
  );
  // `mcpAllowed` porte TOUS les noms retenus, y compris ceux de Codex qui n'ont
  // pas de définition côté Claude.
  return { mcpServers: kept, mcpAllowed: project.mcp_servers };
}

type SessionConversation = Pick<Conversation,
  "provider" | "model" | "effort" | "speed" | "permission_mode" | "worktree_path" | "worktree_paths" | "remote_control" | "title">;

export class ConversationRunner {
  private active = new Map<string, ActiveTurn>();
  private shuttingDown = false;
  private remoteStates = new Map<string, RemoteControlState>();

  constructor(
    private convs: ConversationStore,
    private projects: ProjectStore,
    private media: MediaStore,
    private broadcast: BroadcastFn,
    private quotas: QuotaTracker,
    /**
     * Port HTTP du sidecar, lu à chaque tour (et non capturé au démarrage) : le
     * serveur est construit APRÈS le runner, et en test il écoute sur un port
     * éphémère. C'est ce port que le bridge MCP rappellera — d'où l'absence de
     * valeur par défaut : un fournisseur oublié donnait `0`, donc un bridge qui
     * appelait un port mort, et des délégations qui expiraient 15 min plus tard
     * sans autre signal.
     */
    private port: () => number,
    private git?: GitProjectService,
    private skills?: SkillInventory,
    private notify?: (notification: Omit<AppNotification, "id" | "created_at">) => void,
    private longTaskThresholdMs: () => number = () => 120_000,
    readonly activity = new ConversationActivity(),
    /** Lu à chaque tour : le réglage peut changer sans redémarrer le sidecar. */
    private actionFormat: () => ActionFormat = () => DEFAULT_ACTION_FORMAT,
    private problemAxisRuns?: ProblemAxisRunStore,
  ) {
    sweepOrphanedRuns(convs);
  }

  isRunning(conversationId: string): boolean {
    return this.active.has(conversationId);
  }

  activeTurns(): ActiveTurnSnapshot[] {
    return [...this.active.entries()].map(([conversationId, turn]) => ({
      conversationId,
      startedAt: turn.startedAt,
    }));
  }

  /**
   * Annule tous les tours en vol et rend la main aussitôt : l'appelant est
   * l'arrêt du sidecar, qui sort avant qu'un `await` puisse se résoudre. Les
   * signaux partent quand même, `process.kill` étant synchrone.
   */
  abortAll(): number {
    this.shuttingDown = true;
    const turns = [...this.active.values()];
    for (const turn of turns) turn.controller.abort();
    return turns.length;
  }

  async cancelTurn(conversationId: string): Promise<boolean> {
    const turn = this.active.get(conversationId);
    if (!turn) return false;
    turn.cancelledByUser = true;
    turn.controller.abort();
    await turn.done;
    return true;
  }

  /** Ajoute une précision au tour provider actif, s'il l'accepte encore. */
  async steerTurn(
    conversationId: string,
    prompt: string,
    imageNames: string[],
    attachments: MediaAttachment[] = [],
  ): Promise<boolean> {
    const active = this.active.get(conversationId);
    if (!active?.steerReady) return false;

    const steer = await Promise.race([
      active.steerReady,
      active.done.then(() => null),
    ]);
    if (!steer) return false;

    const conv = this.convs.get(conversationId);
    const project = conv ? this.projects.get(conv.project_id) : null;
    if (!conv || !project) return false;
    const toolPrompt = withConversationMentions(
      withToolMentions(prompt, conv.provider),
      () => this.convs.listReferences(),
    );
    const augmented = this.skills?.augmentPrompt(toolPrompt, project.id, {
      cwd: conversationCwd(project, conv),
      projectPath: project.path,
    }) ?? toolPrompt;
    const accepted = await steer({
      prompt: augmented + attachmentPrompt(attachments, this.media),
      images: imageNames.map((name) => this.media.absolutePath(name)),
    });
    if (!accepted) {
      await active.done;
      return false;
    }

    active.persistSteer({
      type: "user-message",
      text: prompt,
      images: imageNames,
      ...(attachments.length > 0 ? { attachments } : {}),
      steering: true,
      ...(accepted === "queued" ? { queued: true } : {}),
    });
    return true;
  }

  async runTurn(
    conversationId: string,
    prompt: string,
    imageNames: string[],
    attachments: MediaAttachment[] = [],
    options: {
      preamble?: string | Promise<string | null>;
      preamblePhase?: string;
      responseFormat?: boolean;
      kickoff?: boolean;
      autoResume?: boolean;
    } = {},
  ): Promise<TurnOutcome> {
    const conv = this.convs.get(conversationId);
    if (!conv) throw new Error("conversation inconnue");
    const releaseActivity = this.activity.acquire(conversationId, "turn");
    const project = this.projects.get(conv.project_id)!;
    let gitTracking: GitTurnTracking | null = null;
    try {
      gitTracking = this.git?.beginTurn(project.id, { cwds: conversationWorktrees(conv) }) ?? null;
    } catch {
      // Un projet hors Git ne doit jamais empêcher le tour.
    }
    const trackCommits = () => {
      try {
        if (this.git && gitTracking) this.git.finishTurn(gitTracking, conversationId);
      } catch (error) {
        // J1 est volontairement best effort : une lecture Git cassée ne change
        // ni le résultat provider ni le statut terminal du tour.
        console.error("Traçage des commits impossible", error);
      }
    };
    const controller = new AbortController();
    const startedAt = new Date().toISOString();
    let finish!: () => void;
    const done = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const supportsSteer = conv.provider === "claude"
      || conv.provider === "reasonix"
      || (conv.provider === "codex" && process.env.PUPITRE_CODEX_MODE !== "exec");
    let acceptSteer: ((steer: SteerFn) => void) | null = null;
    const steerReady = supportsSteer
      ? new Promise<SteerFn>((resolve) => { acceptSteer = resolve; })
      : null;
    let outcome: TurnOutcome = {
      state: "error",
      error: "le provider n'a pas publié de statut terminal",
    };
    const startedAtMs = Date.now();
    let firstResponseAt: string | undefined;
    const withAssistantMedia = this.assistantMedia(project, conv);
    let lastUsage: Extract<AppEvent, { type: "usage" }> | null = null;

    const deltas = batchDeltas((event) => {
      if (event.type === "usage") lastUsage = event;
      // Les events de quota restent des events de conversation (replay intact)
      // ET alimentent le tracker global au passage.
      this.quotas.ingest(event);
      this.broadcast(conversationId, this.convs.appendStoredEvent(conversationId, event));
    });
    const persist = deltas.push;

    this.active.set(conversationId, {
      controller,
      done,
      finish,
      startedAt,
      steerReady,
      persistSteer: persist,
      cancelledByUser: false,
    });

    const emit = (received: AppEvent) => {
      const incoming: AppEvent = this.shuttingDown && received.type === "status" && received.state === "error"
        ? { ...received, error: INTERRUPTED_BY_RESTART }
        : received.type === "user-message" && received.remote
        ? { ...received, steering: true }
        : received;
      const event = withAssistantMedia(incoming);
      if (
        firstResponseAt === undefined
        && (event.type === "text-delta"
          || event.type === "reasoning-delta"
          || event.type === "text-final"
          || event.type === "tool-start")
      ) {
        firstResponseAt = new Date().toISOString();
        persist({
          type: "turn-timing",
          phase: "first-response",
          startedAt,
          firstResponseAt,
        });
      }
      if (event.type === "status" && event.state !== "running") {
        trackCommits();
        outcome = { state: event.state, ...(event.error ? { error: event.error } : {}) };
        persist({
          type: "turn-timing",
          phase: "completed",
          startedAt,
          ...(firstResponseAt ? { firstResponseAt } : {}),
          completedAt: new Date().toISOString(),
        });
      }
      if (event.type === "session") {
        this.convs.setCliSessionId(conversationId, event.cliSessionId);
      }
      persist(event);
    };

    try {
      emit({
        type: "user-message",
        text: prompt,
        images: imageNames,
        ...(attachments.length > 0 ? { attachments } : {}),
        ...(options.kickoff ? { kickoff: true } : {}),
        ...(options.autoResume ? { autoResume: true } : {}),
      });
      emit({ type: "turn-timing", phase: "started", startedAt });
      const worktrees = conversationWorktrees(conv)
      const toolPrompt = withConversationMentions(
      withToolMentions(prompt, conv.provider),
      () => this.convs.listReferences(),
    );
      const workspacePreamble = worktrees.length > 1
        ? `Espaces de travail Git de cette conversation :\n${worktrees.map((path) => `- ${path}`).join("\n")}\nTravaille dans chacun selon les besoins de la tâche ; ne modifie pas les checkouts sources du projet.`
        : null;
      let preamblePhaseShown = false;
      const preamblePhaseTimer = options.preamblePhase
        ? setTimeout(() => {
            preamblePhaseShown = true;
            emit({ type: "turn-phase", phase: options.preamblePhase! });
          }, PREAMBLE_PHASE_DELAY_MS)
        : null;
      const requestedPreamble = await Promise.resolve(options.preamble).catch((error: unknown) => {
        console.error("Préambule du tour indisponible", error);
        return null;
      });
      if (preamblePhaseTimer !== null) clearTimeout(preamblePhaseTimer);
      if (preamblePhaseShown) emit({ type: "turn-phase", phase: "" });
      if (controller.signal.aborted) {
        emit({ type: "status", state: "error", error: "annulé" });
        return outcome;
      }
      const fork = conv.cli_session_id === null ? conv.fork_session_id : null;
      const preamble = [fork ? conv.fork_preamble : null, requestedPreamble, workspacePreamble].filter(Boolean).join("\n\n");
      // La demande ouvre le message : claude.ai et l'app mobile Claude, qui
      // l'affichent, replient tout ce qui dépasse ses premières lignes.
      const providerPrompt = (this.skills?.augmentPrompt(toolPrompt, project.id, {
          cwd: conversationCwd(project, conv),
          projectPath: project.path,
        }) ?? toolPrompt)
        + attachmentPrompt(attachments, this.media)
        + (preamble ? `\n\n---\n\n${preamble}` : "");
      const opts = {
        ...this.sessionOptions(conversationId, conv, project),
        prompt: options.responseFormat === false ? providerPrompt : withActionFormat(providerPrompt, this.actionFormat()),
        cliSessionId: conv.cli_session_id,
        ...(fork ? { forkFrom: fork } : {}),
        images: imageNames.map((name) => this.media.absolutePath(name)),
        attachments,
        signal: controller.signal,
        ...(supportsSteer && acceptSteer ? { registerSteer: acceptSteer } : {}),
      };
      await runProviderTurn(conv.provider, opts, emit);
    } finally {
      try {
        deltas.flush();
      } catch (error) {
        console.error("Écriture du dernier fragment de réponse impossible", error);
      }
      trackCommits();
      try {
        this.convs.compactTextDeltas(conversationId);
      } catch (error) {
        // Le tour et son flux sont déjà persistés : une compaction opportuniste
        // ne doit jamais transformer un succès provider en échec utilisateur.
        console.error("Compaction des deltas impossible", error);
      }
      const elapsedMs = Date.now() - startedAtMs;
      if (!conv.routine_id && elapsedMs >= this.longTaskThresholdMs()) {
        this.notify?.({
          kind: "long-task",
          title: outcome.state === "done" ? "Tâche longue terminée" : "Tâche longue en échec",
          body: `${conv.title} · ${Math.round(elapsedMs / 1_000)} s`,
          conversation_id: conversationId,
        });
      }
      try {
        this.convs.markAnswered(conversationId);
      } catch (error) {
        // Le tour est rendu : un marqueur de lecture perdu ne doit pas le
        // transformer en échec.
        console.error("Marquage du tour répondu impossible", error);
      }
      const activeTurn = this.active.get(conversationId);
      if (activeTurn?.cancelledByUser) {
        outcome.cancelled = true;
        this.problemAxisRuns?.transitionConversation(conversationId, "interrupted");
      } else if (outcome.state === "done") {
        this.problemAxisRuns?.transitionConversation(conversationId, "awaiting_validation");
      } else {
        this.problemAxisRuns?.transitionConversation(conversationId, "failed", outcome.error ?? null);
      }
      this.active.delete(conversationId);
      activeTurn?.finish();
      releaseActivity();
      // Best effort et hors chemin critique : le tour est déjà rendu, le digest
      // arrive quand il arrive. Un échec ne laisse que l'ancien titre.
      if (outcome.state === "done") {
        const saturated = isContextSaturated(conv.provider, lastUsage);
        void this.refreshDigest(conversationId, project.path, persist, saturated);
      }
    }
    return outcome;
  }

  /**
   * Options du provider qui ne dépendent pas du message : un process lancé pour
   * le téléphone doit avoir exactement celles du prochain tour.
   */
  prewarm(conversationId: string, conv: { projectId: string; model: string; effort: string; title: string }): void {
    const project = this.projects.get(conv.projectId);
    if (!project) return;
    prewarmClaudeTurn({
      ...this.sessionOptions(conversationId, {
        provider: "claude",
        model: conv.model,
        effort: conv.effort,
        speed: null,
        permission_mode: null,
        worktree_path: null,
        remote_control: false,
        title: conv.title,
      }, project),
      prompt: "",
      cliSessionId: null,
      images: [],
    });
  }

  private sessionOptions(conversationId: string, conv: SessionConversation, project: Project) {
    const sidecarPort = this.port();
    const permissionMode = conv.permission_mode ?? project.permission_mode;
    const cwd = conversationCwd(project, conv);
    const worktrees = conversationWorktrees(conv);
    return {
      cwd,
      // Depuis un worktree, le dépôt principal doit rester lisible : le
      // `.git` du worktree n'est qu'un renvoi vers lui.
      extraWorkspaceRoots: [...new Set([
        ...(cwd === project.path ? [] : [project.path]),
        ...worktrees.filter((path) => path !== cwd),
      ])],
      model: conv.model,
      effort: conv.effort ?? undefined,
      speed: conv.speed ?? undefined,
      permissionMode,
      filesystemScope: project.filesystem_scope,
      ...(conv.provider === "codex" && permissionMode === "plan"
        ? { sandboxMode: "read-only" as const }
        : {}),
      ...(Number.isInteger(sidecarPort) && sidecarPort > 0
        ? { pupitre: { port: sidecarPort, conversationId } }
        : {}),
      ...(selectedMcpServers(project) ?? {}),
      openAutonomousTurn: (controls: AutonomousTurnControls) =>
        this.openAutonomousTurn(conversationId, controls),
      ...(conv.provider === "claude" && conv.remote_control
        ? { remoteControl: this.remoteControlHooks(conversationId) }
        : {}),
      ...(conv.provider === "claude" ? { sessionName: conv.title } : {}),
    };
  }

  private remoteControlHooks(conversationId: string): RemoteControlHooks {
    return {
      onState: (state) => {
        this.remoteStates.set(conversationId, state);
        if (state.state === "connected") this.convs.setRemoteControlUrl(conversationId, state.url);
      },
    };
  }

  remoteControlStatus(conversationId: string): RemoteControlStatus | null {
    const conv = this.convs.get(conversationId);
    if (!conv) return null;
    const state = conv.remote_control ? this.remoteStates.get(conversationId) : undefined;
    return {
      enabled: conv.remote_control,
      url: conv.remote_control_url,
      live: state?.state === "connected",
      ...(state?.state === "error" ? { error: state.error } : {}),
    };
  }

  /**
   * Suivre une conversation déjà commencée la rend joignable tout de suite ;
   * une conversation sans session Claude le devient à son premier message.
   */
  async setRemoteControl(conversationId: string, enabled: boolean): Promise<RemoteControlStatus | null> {
    const conv = this.convs.get(conversationId);
    if (!conv) return null;
    if (conv.provider !== "claude") throw new Error("seules les conversations Claude se suivent depuis le téléphone");
    this.convs.setRemoteControl(conversationId, enabled);
    if (!enabled) {
      this.remoteStates.delete(conversationId);
      if (conv.cli_session_id) disableClaudeRemoteControl(conv.cli_session_id);
      return this.remoteControlStatus(conversationId);
    }
    const updated = this.convs.get(conversationId)!;
    const project = this.projects.get(updated.project_id);
    if (!project || !updated.cli_session_id) return this.remoteControlStatus(conversationId);
    const options = this.sessionOptions(conversationId, updated, project);
    await enableClaudeRemoteControl(
      { ...options, cliSessionId: updated.cli_session_id },
      this.remoteControlHooks(conversationId),
    );
    return this.remoteControlStatus(conversationId);
  }

  async askSideQuestion(conversationId: string, question: string, history: SideExchange[]): Promise<string> {
    const conv = this.convs.get(conversationId);
    const project = conv ? this.projects.get(conv.project_id) : undefined;
    if (!conv || !project) throw new Error("conversation inconnue");
    if (conv.provider !== "claude" || !conv.cli_session_id) {
      throw new Error("/btw demande une conversation Claude déjà commencée");
    }
    return askClaudeSideQuestion(
      { ...this.sessionOptions(conversationId, conv, project), cliSessionId: conv.cli_session_id },
      `${question}\n\n${SIDE_QUESTION_FORMAT}`,
      history,
    );
  }

  /**
   * Archivée ou mise à la corbeille : la conversation quitte le téléphone et
   * son process Claude s'arrête, sauf s'il travaille encore.
   */
  retireConversation(conversationId: string): void {
    const conv = this.convs.get(conversationId);
    if (!conv || conv.provider !== "claude") return;
    if (conv.remote_control) this.convs.setRemoteControl(conversationId, false);
    this.remoteStates.delete(conversationId);
    if (conv.cli_session_id) retireClaudeSession(conv.cli_session_id);
  }

  /** Après un redémarrage du sidecar : rattache les conversations suivies encore récentes. */
  async resumeRemoteControls(): Promise<number> {
    const since = new Date(Date.now() - remoteIdleMs()).toISOString();
    const conversations = this.convs.listRemoteControlled(since);
    await Promise.all(conversations.map((conv) =>
      this.setRemoteControl(conv.id, true).catch((error) => {
        console.error("Rattachement Remote Control impossible", conv.id, error);
      })
    ));
    return conversations.length;
  }

  /**
   * Tour ouvert par le provider sans message de l'utilisateur. Il occupe la
   * conversation comme un tour ordinaire : un message envoyé pendant ce temps
   * devient une précision, et l'annulation tue le process.
   */
  private openAutonomousTurn(conversationId: string, controls: AutonomousTurnControls): EmitFn {
    let releaseActivity = () => {};
    try {
      releaseActivity = this.activity.acquire(conversationId, "turn");
    } catch {
      // Une autre opération tient déjà la conversation : le tour est tout de
      // même enregistré, sans prendre son verrou.
    }
    const startedAt = new Date().toISOString();
    const controller = new AbortController();
    controller.signal.addEventListener("abort", controls.cancel, { once: true });
    let finish!: () => void;
    const done = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const persist = batchDeltas((event) => {
      this.quotas.ingest(event);
      this.broadcast(conversationId, this.convs.appendStoredEvent(conversationId, event));
    }).push;
    const entry: ActiveTurn = {
      controller,
      done,
      finish,
      startedAt,
      steerReady: Promise.resolve(controls.steer),
      persistSteer: persist,
      cancelledByUser: false,
    };
    this.active.set(conversationId, entry);

    const conv = this.convs.get(conversationId);
    const project = conv ? this.projects.get(conv.project_id) : undefined;
    const withAssistantMedia = conv && project ? this.assistantMedia(project, conv) : (event: AppEvent) => event;

    let opened = false;
    let firstResponseAt: string | undefined;
    let settled = false;
    return (received) => {
      if (settled) return;
      let event = withAssistantMedia(received);
      if (!opened) {
        opened = true;
        // Un message tapé sur claude.ai ouvre son tour comme un message Pupitre :
        // il précède le début du tour dans le fil.
        if (event.type === "user-message") persist(event);
        persist({ type: "turn-timing", phase: "started", startedAt });
        persist({ type: "status", state: "running" });
        if (event.type === "user-message") return;
      } else if (event.type === "user-message" && event.remote) {
        event = { ...event, steering: true };
      }
      if (
        firstResponseAt === undefined
        && (event.type === "text-delta" || event.type === "text-final" || event.type === "tool-start")
      ) {
        firstResponseAt = new Date().toISOString();
        persist({ type: "turn-timing", phase: "first-response", startedAt, firstResponseAt });
      }
      if (event.type === "session") this.convs.setCliSessionId(conversationId, event.cliSessionId);
      if (event.type !== "status" || event.state === "running") {
        persist(event);
        return;
      }
      settled = true;
      persist({
        type: "turn-timing",
        phase: "completed",
        startedAt,
        ...(firstResponseAt ? { firstResponseAt } : {}),
        completedAt: new Date().toISOString(),
      });
      persist(event);
      try {
        this.convs.compactTextDeltas(conversationId);
        this.convs.markAnswered(conversationId);
      } catch (error) {
        console.error("Clôture du tour autonome incomplète", error);
      }
      if (this.active.get(conversationId) === entry) this.active.delete(conversationId);
      finish();
      releaseActivity();
    };
  }

  /**
   * Captures d'un tour : images rendues par les outils et chemins locaux cités
   * par l'agent deviennent des médias Pupitre, seuls lisibles par le front.
   */
  private assistantMedia(project: Project, conv: Pick<Conversation, "worktree_path">): (event: AppEvent) => AppEvent {
    const imported = new Map<string, string>();
    const pending: string[] = [];
    return (event) => {
      if (event.type === "tool-end" && event.inlineImages?.length) {
        const names = importInlineImages(event.inlineImages, this.media);
        pending.push(...names);
        const { inlineImages: _inlineImages, ...persisted } = event;
        return { ...persisted, images: [...event.images, ...names] };
      }
      if (event.type !== "text-final") return event;
      return {
        ...event,
        text: importLocalMarkdownImages(
          resolveAttachmentImages(event.text, pending),
          this.media,
          assistantImageRoots({
            filesystemScope: project.filesystem_scope,
            projectPath: project.path,
            conversationPath: conversationCwd(project, conv),
          }),
          imported,
        ),
      };
    };
  }

  /** Régénère titre + résumé si le palier est atteint et le titre non figé. */
  private async refreshDigest(
    conversationId: string,
    cwd: string,
    persist: (event: AppEvent) => void,
    saturated = false,
  ): Promise<void> {
    try {
      const conv = this.convs.get(conversationId);
      if (!conv || conv.title_locked) return;
      const turn = this.convs.turnCount(conversationId);
      if (!shouldRefreshDigest(turn, conv.digest_turn, saturated)) return;
      const source: DigestSource = this.convs.digestSource(conversationId);
      const digest = await generateDigest(source, cwd);
      if (!digest) return;
      const updated = this.convs.updateDigest(conversationId, digest, turn);
      if (!updated) return;
      persist({
        type: "conversation-digest",
        title: updated.title,
        summary: updated.summary,
      });
    } catch (error) {
      console.error("Rafraîchissement du digest impossible", error);
    }
  }
}
