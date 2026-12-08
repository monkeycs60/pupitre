import { randomUUID } from "node:crypto";
import { createClaudeLineParser } from "./claude-parser";
import { claudeSessions, persistenceEnabled, resumeArgs, type AttachRequest } from "./claude-session";
import { spawnJsonl } from "./spawn-jsonl";
import type { TurnOptions, EmitFn, RemoteControlHooks, RemoteControlState, SideExchange } from "./types";
import { claudeMcpConfigArg } from "../pupitre";
import { aiRoots } from "../access";
import { mcpHub } from "../mcp-hub";

const CLAUDE_MODEL_IDS: Record<string, string> = {
  "fable-5.2": "claude-fable-5-2",
  "fable-5.1": "claude-fable-5-1",
  "fable-5": "claude-fable-5",
  "opus-5.5": "claude-opus-5-5",
  "sonnet-5.5": "claude-sonnet-5-5",
  "haiku-5.5": "claude-haiku-5-5",
};

function claudeUserMessage(prompt: string, images: string[]) {
  return {
    type: "user",
    uuid: randomUUID(),
    message: {
      role: "user",
      // Le protocole stream-json de Claude Code est textuel. Les images sont
      // donc référencées par chemin et Claude les lit avec son outil Read.
      content: [{
        type: "text",
        text: images.length
          ? `${prompt}\n\n[Images jointes: ${images.join(", ")}]`
          : prompt,
      }],
    },
  };
}

export function runClaudeTurn(opts: TurnOptions, emit: EmitFn): Promise<void> {
  const bin = process.env.PUPITRE_CLAUDE_BIN ?? "claude";
  const args = claudeTurnArgs(opts);
  const line = (prompt: string, images: string[]) =>
    JSON.stringify(claudeUserMessage(prompt, images));

  if (persistenceEnabled()) {
    // `-r` reste hors des args : il ne sert qu'au démarrage d'un process neuf,
    // et le pool le rajoute lui-même quand il en ouvre un.
    return claudeSessions.runTurn({
      bin,
      args,
      cwd: opts.cwd,
      cliSessionId: opts.cliSessionId,
      ...(opts.forkFrom ? { forkFrom: opts.forkFrom } : {}),
      line: line(opts.prompt, opts.images),
      steerLine: line,
      emit,
      signal: opts.signal,
      registerSteer: opts.registerSteer,
      openAutonomousTurn: opts.openAutonomousTurn,
      oneShot: opts.oneShot,
      env: mcpHub.claudeEnv(opts.pupitre?.conversationId),
      ...(opts.remoteControl ? { remoteControl: opts.remoteControl } : {}),
      ...(opts.sessionName ? { name: opts.sessionName } : {}),
    });
  }

  args.push(...resumeArgs(opts));

  return spawnJsonl({
    bin,
    args,
    cwd: opts.cwd,
    parseLine: createClaudeLineParser(),
    emit,
    signal: opts.signal,
    streamingInput: {
      initialLine: line(opts.prompt, opts.images),
      registerWrite: (writeLine) => opts.registerSteer?.(async (input) => writeLine(
        line(input.prompt, input.images),
      )),
    },
  });
}

/** Arguments du CLI pour un tour : un process préchauffé doit être lancé avec exactement les mêmes. */
function claudeTurnArgs(opts: TurnOptions): string[] {
  const permissionMode = opts.permissionMode;
  const model = CLAUDE_MODEL_IDS[opts.model] ?? opts.model;
  const accessDirs = opts.filesystemScope === "full-system"
    ? ["/"]
    : [...new Set([...(opts.extraWorkspaceRoots ?? []), ...aiRoots()])];
  // `--add-dir` élargit la racine visible, mais ne suffit pas pour les fichiers
  // d'instructions globaux : Claude les traite comme des fichiers sensibles.
  // Ces règles restent bornées aux deux racines IA et ne donnent pas le bypass
  // général réservé au preset YOLO.
  const allowedTools = [
    "Edit(~/.claude/**)",
    "Edit(~/.codex/**)",
    "Write(~/.claude/**)",
    "Write(~/.codex/**)",
    "Bash(npm run build:*)",
    "Bash(bun test:*)",
  ];
  const args = [
    "-p", "--input-format", "stream-json", "--output-format", "stream-json",
    "--include-partial-messages",
    // Sans ce flag, les thinking_delta du stream-json arrivent vides.
    "--thinking-display", "summarized",
    "--verbose", "--model", model, "--permission-mode", permissionMode,
    // Seul moyen de lire dans le flux les messages tapés sur claude.ai ou
    // l'app mobile quand la conversation y est suivie.
    "--replay-user-messages",
    // Le cwd reste le projet, mais les instructions globales et la mémoire
    // sont aussi des surfaces de travail légitimes pour Pupitre.
    "--add-dir", ...accessDirs,
  ];
  args.push("--allowedTools", ...allowedTools);
  if (permissionMode === "bypassPermissions") args.push("--dangerously-skip-permissions");
  if (opts.effort) args.push("--effort", opts.effort);
  if (opts.oneShot) args.push("--tools", "", "--no-session-persistence");
  else if (opts.persistSession === false) args.push("--no-session-persistence");
  // `--mcp-config` accepte un chemin de fichier OU un JSON inline (cf.
  // `claude --help`). Sans sélection de projet, pas de `--strict-mcp-config` :
  // les serveurs MCP que l'utilisateur a configurés lui-même restent chargés.
  const mcpServers = mcpHub.claudeServers(opts.cwd, opts.mcpServers ?? null, opts.pupitre?.conversationId);
  const sharedPupitre = opts.pupitre ? mcpHub.pupitreServer(opts.pupitre) : null;
  if (opts.pupitre || opts.mcpServers || Object.keys(mcpServers).length > 0) {
    args.push(
      "--mcp-config",
      sharedPupitre
        ? claudeMcpConfigArg({ pupitre: sharedPupitre, ...mcpServers })
        : claudeMcpConfigArg(mcpServers, opts.pupitre ?? null),
    );
  }
  if (opts.mcpServers) {
    // Le projet a choisi ses serveurs : on coupe la découverte automatique pour
    // que seuls ceux-là soient chargés.
    args.push("--strict-mcp-config");
  }
  if (opts.pupitre) {
    args.push(
      "--allowedTools",
      "mcp__pupitre__publish_code,mcp__pupitre__publish_document,mcp__pupitre__publish_html_document,mcp__pupitre__read_sibling_conversation,mcp__pupitre__read_conversation",
    );
  }
  return args;
}

type StartedSessionOptions = Omit<TurnOptions, "prompt" | "images" | "cliSessionId"> & { cliSessionId: string };

/**
 * `opts` doit produire les mêmes arguments que le prochain tour, sinon ce tour
 * relance le process.
 */
function attachRequest(opts: StartedSessionOptions): AttachRequest {
  return {
    bin: process.env.PUPITRE_CLAUDE_BIN ?? "claude",
    args: claudeTurnArgs({ ...opts, prompt: "", images: [] }),
    cwd: opts.cwd,
    cliSessionId: opts.cliSessionId,
    env: mcpHub.claudeEnv(opts.pupitre?.conversationId),
    ...(opts.sessionName ? { name: opts.sessionName } : {}),
    openAutonomousTurn: opts.openAutonomousTurn,
    steerLine: (prompt, images) => JSON.stringify(claudeUserMessage(prompt, images)),
  };
}

/** Inscrit une conversation déjà commencée sur claude.ai, sans attendre de tour. */
export function enableClaudeRemoteControl(
  opts: StartedSessionOptions,
  hooks: RemoteControlHooks,
): Promise<RemoteControlState> {
  return claudeSessions.enableRemoteControl({ ...attachRequest(opts), hooks });
}

export function askClaudeSideQuestion(
  opts: StartedSessionOptions,
  question: string,
  history: SideExchange[],
): Promise<string> {
  return claudeSessions.askSideQuestion(attachRequest(opts), question, history);
}

export function disableClaudeRemoteControl(cliSessionId: string): void {
  claudeSessions.disableRemoteControl(cliSessionId);
}

export function retireClaudeSession(cliSessionId: string): void {
  claudeSessions.retire(cliSessionId);
}

/** Lance d'avance le process d'un premier tour sans reprise ; le tour suivant de même forme le reprend. */
export function prewarmClaudeTurn(opts: TurnOptions): void {
  if (!persistenceEnabled() || opts.cliSessionId) return;
  claudeSessions.warm({
    bin: process.env.PUPITRE_CLAUDE_BIN ?? "claude",
    args: claudeTurnArgs(opts),
    cwd: opts.cwd,
    env: mcpHub.claudeEnv(opts.pupitre?.conversationId),
    ...(opts.sessionName ? { name: opts.sessionName } : {}),
  });
}
