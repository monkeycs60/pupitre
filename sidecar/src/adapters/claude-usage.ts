import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";

// Claude Code lit lui-même son usage sur cet endpoint OAuth — c'est la source
// de la ligne « session / weekly » des status bars. Contrairement au
// `rate_limit_event` du flux d'un tour, il rend de VRAIS pourcentages, il est
// gratuit et il ne consomme aucun quota : c'est donc la source à préférer.
//
// Réponse observée (2026-08-06) :
//   { five_hour: {utilization, resets_at}, seven_day: {…},
//     limits: [ {kind:"session"|"weekly_all"|"weekly_scoped", percent,
//                resets_at, scope:{model:{display_name}}|null }, … ], … }
//
// L'endpoint n'est pas documenté publiquement : il peut changer sans préavis.
// Tout échec est donc silencieux et le QuotaTracker retombe sur le
// `rate_limit_event` du flux, qui reste la source stable (sans pourcentage).

const USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
const TIMEOUT_MS = 8_000;

export class ClaudeUsageRateLimitedError extends Error {
  constructor(public readonly retryAt: number) {
    super("relevé Claude limité");
    this.name = "ClaudeUsageRateLimitedError";
  }
}

/** `retry-after` en secondes ; 5 min quand l'en-tête manque ou est illisible. */
function retryAtFrom(response: Response, now: number): number {
  const seconds = Number(response.headers.get("retry-after"));
  return now + (Number.isFinite(seconds) && seconds > 0 ? seconds : 300) * 1_000;
}

interface ClaudeOAuthCredentials {
  accessToken?: unknown;
  [key: string]: unknown;
}

interface CredentialsFile {
  claudeAiOauth?: ClaudeOAuthCredentials;
  [key: string]: unknown;
}

interface ClaudeUsageDeps {
  readAccessToken?: () => string | null | Promise<string | null>;
  fetchUsage?: (token: string, signal: AbortSignal) => Promise<Response>;
  now?: () => number;
}

function configDir(): string {
  return process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");
}

function credentialsPath(): string {
  return join(configDir(), ".credentials.json");
}

function credentialsFile(): CredentialsFile | null {
  try {
    return JSON.parse(readFileSync(credentialsPath(), "utf8")) as CredentialsFile;
  } catch {
    return null;
  }
}

/// Sur macOS, Claude Code range ses identifiants dans le trousseau, sous un
/// service suffixé par un hash du dossier de config quand CLAUDE_CONFIG_DIR est
/// défini. `.credentials.json` n'y existe qu'en repli.
export function keychainService(env: NodeJS.ProcessEnv = process.env): string {
  const base = "Claude Code-credentials";
  if (!env.CLAUDE_CONFIG_DIR) return base;
  return `${base}-${createHash("sha256").update(env.CLAUDE_CONFIG_DIR).digest("hex").slice(0, 8)}`;
}

/// Lecture asynchrone : la première lecture déclenche la demande d'accès au
/// trousseau, qui peut rester ouverte longtemps sans bloquer le sidecar.
async function keychainCredentials(): Promise<CredentialsFile | null> {
  try {
    const child = Bun.spawn(
      ["/usr/bin/security", "find-generic-password", "-s", keychainService(), "-a", userInfo().username, "-w"],
      { stdout: "pipe", stderr: "ignore", stdin: "ignore" },
    );
    const output = await new Response(child.stdout).text();
    if (await child.exited !== 0) return null;
    return JSON.parse(output) as CredentialsFile;
  } catch {
    return null;
  }
}

export async function readCredentials(
  platform: NodeJS.Platform = process.platform,
  readFile: () => CredentialsFile | null = credentialsFile,
  readKeychain: () => Promise<CredentialsFile | null> = keychainCredentials,
): Promise<CredentialsFile | null> {
  const file = readFile();
  if (file?.claudeAiOauth || platform !== "darwin") return file;
  return readKeychain();
}

/** Jeton OAuth partagé avec Claude Code : jamais mis en cache ici. */
async function accessToken(): Promise<string | null> {
  const token = (await readCredentials())?.claudeAiOauth?.accessToken;
  return typeof token === "string" && token !== "" ? token : null;
}

async function fetchUsage(token: string, signal: AbortSignal): Promise<Response> {
  return fetch(USAGE_URL, {
    headers: {
      authorization: `Bearer ${token}`,
      "user-agent": "claude-code/2.0.31",
      "anthropic-beta": "oauth-2025-04-20",
      accept: "application/json",
    },
    signal,
  });
}

/** Payload d'usage brut, laissé au QuotaTracker qui sait le normaliser. */
export async function readClaudeUsage(
  signal?: AbortSignal,
  deps: ClaudeUsageDeps = {},
): Promise<unknown | null> {
  const readToken = deps.readAccessToken ?? accessToken;
  const request = deps.fetchUsage ?? fetchUsage;
  const now = deps.now ?? Date.now;
  const token = await readToken();
  if (token === null) return null;

  let response: Response;
  try {
    response = await request(token, signal ?? AbortSignal.timeout(TIMEOUT_MS));
  } catch {
    // Réseau coupé, jeton expiré, endpoint modifié : on garde l'état précédent.
    return null;
  }
  // Le quota de lectures est partagé avec chaque Claude Code ouvert sur le même
  // compte : quelques relevés rapprochés suffisent à l'épuiser pour minutes.
  if (response.status === 429) throw new ClaudeUsageRateLimitedError(retryAtFrom(response, now()));
  // Un 401 attend que Claude Code renouvelle son jeton sous son propre verrou :
  // renouvelé ici, le refresh token servirait deux fois en même temps qu'un CLI
  // et le serveur révoquerait la session de tous les agents.
  if (!response.ok) return null;
  try {
    return await response.json();
  } catch {
    return null;
  }
}
