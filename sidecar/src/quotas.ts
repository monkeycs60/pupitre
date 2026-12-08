import type { Database } from "bun:sqlite";
import type { AppEvent, Provider } from "./events";

// Le QuotaTracker normalise les payloads bruts de quota des providers dans
// une forme unique, la garde en mémoire, la persiste (table `quota_state`) et
// notifie ses abonnés (WS `/ws?channel=quotas`).
//
// Payloads de référence (cf. tests/fixtures/README.md) :
// - claude, source riche : `GET /api/oauth/usage` (cf. adapters/claude-usage.ts)
//   {five_hour:{utilization, resets_at}, limits:[{kind, percent, resets_at,
//    scope}], …} — avec de vrais pourcentages, dont une fenêtre hebdo par modèle.
// - claude, source de repli : `rate_limit_event.rate_limit_info`
//   {status, resetsAt: <epoch s>, rateLimitType: "five_hour",
//    unifiedWindows: {five_hour: {utilization: 0.13, resetsAt}, …}, …}.
// - codex  : `account/rateLimits/updated` → params.rateLimits
//   {primary:{usedPercent, windowDurationMins, resetsAt}, secondary:…|null, …}.
// - grok   : `GET …/v1/billing?format=credits`
//   {config:{creditUsagePercent, currentPeriod:{type,start,end}, …}}.

export interface QuotaWindow {
  /** Identifiant stable de la fenêtre pour ce provider (clé de merge). */
  label: string;
  /** null = le provider ne publie pas de pourcentage pour cette fenêtre. */
  usedPercent: number | null;
  /** Date ISO 8601 de remise à zéro, ou null si inconnue. */
  resetsAt: string | null;
  windowDurationMins: number | null;
}

export interface QuotaState {
  provider: Provider;
  windows: QuotaWindow[];
  updatedAt: string;
}

export interface QuotaSnapshot {
  claude: QuotaState | null;
  codex: QuotaState | null;
  grok: QuotaState | null;
  reasonix?: QuotaState | null;
}

type QuotaListener = (state: QuotaState) => void;

// Durées connues des fenêtres claude (le payload ne les porte pas).
const CLAUDE_WINDOW_MINS: Record<string, number> = {
  five_hour: 300,
  seven_day: 10_080,
  weekly: 10_080,
  opus_weekly: 10_080,
  seven_day_opus: 10_080,
};

const SAME_WINDOW_TOLERANCE_MS = 60_000;

export class QuotaTracker {
  private states = new Map<Provider, QuotaState>();
  private listeners = new Set<QuotaListener>();

  constructor(private db: Database) {
    const rows = this.db.query("SELECT key, value FROM quota_state").all() as {
      key: string;
      value: string;
    }[];
    for (const row of rows) {
      if (row.key !== "claude" && row.key !== "codex" && row.key !== "grok" && row.key !== "reasonix") continue;
      try {
        this.states.set(row.key, JSON.parse(row.value) as QuotaState);
      } catch (error) {
        console.error("État de quota corrompu, ligne ignorée", error);
      }
    }
  }

  get(provider: Provider): QuotaState | null {
    return this.states.get(provider) ?? null;
  }

  snapshot(): QuotaSnapshot {
    return { claude: this.get("claude"), codex: this.get("codex"), grok: this.get("grok"), reasonix: this.get("reasonix") };
  }

  subscribe(listener: QuotaListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** No-op sur les events non rate-limit : branchable tel quel sur un emit. */
  ingest(event: AppEvent): QuotaState | null {
    if (event.type !== "rate-limit") return null;
    // account/rateLimits/updated est une mise à jour clairsemée : un champ null
    // signifie « indisponible dans cet update », pas « fenêtre supprimée ».
    return this.update(event.provider, event.payload, false);
  }

  /**
   * Ingestion d'un relevé complet : `account/rateLimits/read` côté codex,
   * `GET /api/oauth/usage` côté claude. Un snapshot fait autorité et peut donc
   * retirer une fenêtre disparue, contrairement aux updates du flux.
   */
  ingestPayload(provider: Provider, payload: unknown): QuotaState | null {
    return this.update(provider, payload, true);
  }

  private update(
    provider: Provider,
    payload: unknown,
    isFullSnapshot: boolean,
  ): QuotaState | null {
    const parsed = provider === "claude"
      ? claudeQuota(payload)
      : provider === "codex"
        ? codexQuota(payload)
        : provider === "grok"
          ? grokQuota(payload)
          : provider === "reasonix"
            ? openCodeGoQuota(payload)
          : { windows: [] as QuotaWindow[], isComplete: false };
    // Un payload clairsemé reste clairsemé même si l'appelant croit tenir un
    // snapshot : la forme du payload a le dernier mot sur son exhaustivité.
    const replace = isFullSnapshot && parsed.isComplete;
    if (parsed.windows.length === 0 && !replace) return null;

    const previous = new Map(
      (this.get(provider)?.windows ?? []).map((window) => [window.label, window]),
    );
    const merged = new Map<string, QuotaWindow>(replace ? [] : previous);
    for (const window of parsed.windows) {
      merged.set(window.label, mergeWindow(previous.get(window.label), window));
    }

    const state: QuotaState = {
      provider,
      windows: [...merged.values()],
      updatedAt: new Date().toISOString(),
    };
    this.states.set(provider, state);
    this.db.query(
      `INSERT INTO quota_state (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).run(provider, JSON.stringify(state));
    for (const listener of this.listeners) listener(state);
    return state;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function optionalNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Les flux datent en secondes epoch (millisecondes tolérées) ; l'endpoint OAuth
 * date en ISO 8601. On accepte les deux.
 */
function toIsoDate(value: unknown): string | null {
  if (typeof value === "string") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }
  const seconds = optionalNumber(value);
  if (seconds === null) return null;
  const ms = seconds > 1e12 ? seconds : seconds * 1000;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * Deux relevés décrivent-ils la même fenêtre ? L'endpoint OAuth fait varier
 * l'heure de reset d'une même fenêtre d'un relevé à l'autre (11:59:59.639 puis
 * 12:00:00.252), et le flux d'un tour l'arrondit à la seconde. Une comparaison
 * serrée verrait une fenêtre neuve et perdrait le pourcentage. La fenêtre
 * suivante, elle, se réinitialise au moins 5 h plus tard.
 */
function sameWindow(left: QuotaWindow, right: QuotaWindow): boolean {
  if (left.resetsAt === null || right.resetsAt === null) {
    return left.resetsAt === right.resetsAt;
  }
  const from = Date.parse(left.resetsAt);
  const to = Date.parse(right.resetsAt);
  if (Number.isNaN(from) || Number.isNaN(to)) return left.resetsAt === right.resetsAt;
  return Math.abs(from - to) < SAME_WINDOW_TOLERANCE_MS;
}

/**
 * Un relevé, complet ou clairsemé, ne dégrade jamais ce qu'on sait déjà d'une
 * fenêtre. Le `rate_limit_event` du flux omet parfois le pourcentage, et
 * `/api/oauth/usage` en rend parfois un nul : écrasé tel quel, l'usage de la
 * même fenêtre deviendrait « non publié ». En revanche, un `resetsAt` qui a
 * bougé annonce la fenêtre SUIVANTE : là, l'usage précédent ne la décrit plus
 * et doit disparaître.
 */
function mergeWindow(
  existing: QuotaWindow | undefined,
  incoming: QuotaWindow,
): QuotaWindow {
  if (!existing || !sameWindow(existing, incoming)) return incoming;
  return {
    ...incoming,
    usedPercent: incoming.usedPercent ?? existing.usedPercent,
    windowDurationMins: incoming.windowDurationMins ?? existing.windowDurationMins,
  };
}

/** Nom de fenêtre stable pour une limite scopée : `seven_day_fable`. */
function scopedLabel(base: string, scope: unknown): string {
  const model = asRecord(asRecord(scope)?.model);
  const name = typeof model?.display_name === "string" ? model.display_name : null;
  if (name === null) return base;
  return `${base}_${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
}

/** Les `limits[]` de `/api/oauth/usage` : la source riche, avec pourcentages. */
function oauthUsageWindows(limits: unknown[]): QuotaWindow[] {
  const windows: QuotaWindow[] = [];
  for (const entry of limits) {
    const limit = asRecord(entry);
    if (!limit) continue;
    const kind = typeof limit.kind === "string" ? limit.kind : null;
    if (kind === null) continue;
    const label = kind === "session"
      ? "five_hour"
      : kind === "weekly_all"
        ? "seven_day"
        : kind === "weekly_scoped"
          ? scopedLabel("seven_day", limit.scope)
          : kind;
    windows.push({
      label,
      usedPercent: optionalNumber(limit.percent),
      resetsAt: toIsoDate(limit.resets_at),
      windowDurationMins: CLAUDE_WINDOW_MINS[label]
        ?? (label.startsWith("seven_day") ? 10_080 : null),
    });
  }
  return windows;
}

interface ParsedQuota {
  windows: QuotaWindow[];
  /**
   * Le payload décrit-il TOUTES les fenêtres du provider ? Un relevé complet
   * fait autorité et peut donc en retirer une ; un update clairsemé ne peut que
   * compléter. Un relevé complet mais vide reste complet : il dit « plus aucune
   * fenêtre », et c'est différent d'un payload illisible.
   */
  isComplete: boolean;
}

function claudeQuota(payload: unknown): ParsedQuota {
  const root = asRecord(payload);
  if (!root) return { windows: [], isComplete: false };

  // Source riche : la réponse de `/api/oauth/usage`, exhaustive par construction.
  if (Array.isArray(root.limits)) {
    return { windows: oauthUsageWindows(root.limits), isComplete: true };
  }

  // Repli : `rate_limit_event`, qui ne décrit que les fenêtres actives.
  // Tolérant — payload = rate_limit_info, ou l'event entier qui le contient.
  const info = asRecord(root.rate_limit_info) ?? root;
  const windows = new Map<string, QuotaWindow>();
  // `unifiedWindows` : {seven_day: {utilization: 0.29, resetsAt: <epoch s>}, …},
  // utilization étant une fraction et non un pourcentage.
  for (const [label, value] of Object.entries(asRecord(info.unifiedWindows) ?? {})) {
    const window = asRecord(value);
    if (!window) continue;
    const utilization = optionalNumber(window.utilization);
    windows.set(label, {
      label,
      usedPercent: utilization === null ? null : Math.round(utilization * 1000) / 10,
      resetsAt: toIsoDate(window.resetsAt ?? window.resets_at),
      windowDurationMins: CLAUDE_WINDOW_MINS[label] ?? null,
    });
  }
  const label = typeof info.rateLimitType === "string" ? info.rateLimitType : null;
  if (label !== null && !windows.has(label)) {
    windows.set(label, {
      label,
      usedPercent: optionalNumber(info.usedPercent) ?? optionalNumber(info.used_percent),
      resetsAt: toIsoDate(info.resetsAt ?? info.resets_at),
      windowDurationMins: CLAUDE_WINDOW_MINS[label] ?? null,
    });
  }
  return { isComplete: false, windows: [...windows.values()] };
}

function codexQuota(payload: unknown): ParsedQuota {
  const root = asRecord(payload);
  // Le résultat de `account/rateLimits/read` enveloppe l'objet dans `rateLimits`.
  const limits = asRecord(root?.rateLimits) ?? root;
  if (!limits) return { windows: [], isComplete: false };
  const windows: QuotaWindow[] = [];
  for (const label of ["primary", "secondary"]) {
    const window = asRecord(limits[label]);
    if (!window) continue;
    const usedPercent = optionalNumber(window.usedPercent);
    const resetsAt = toIsoDate(window.resetsAt);
    const windowDurationMins = optionalNumber(window.windowDurationMins);
    if (usedPercent === null && resetsAt === null && windowDurationMins === null) {
      continue;
    }
    windows.push({ label, usedPercent, resetsAt, windowDurationMins });
  }
  // `read` et `updated` partagent la même forme : seul l'appelant sait laquelle
  // il tient. On lui laisse donc le choix, en exigeant un payload reconnaissable
  // pour qu'un `null` de réseau ne puisse pas passer pour un relevé vide.
  return {
    windows,
    isComplete: "primary" in limits || "secondary" in limits,
  };
}

function moneyVal(value: unknown): number | null {
  const direct = optionalNumber(value);
  if (direct !== null) return direct;
  return optionalNumber(asRecord(value)?.val);
}

function grokQuota(payload: unknown): ParsedQuota {
  const root = asRecord(payload);
  if (!root) return { windows: [], isComplete: false };
  const config = asRecord(root.config) ?? root;
  const period = asRecord(config.currentPeriod);
  const periodType = typeof period?.type === "string"
    ? period.type
    : typeof config.currentPeriod === "string" ? config.currentPeriod : "";
  const monthly = periodType.includes("MONTH");
  const label = monthly ? "monthly" : "weekly";
  const windowDurationMins = monthly ? 43_200 : 10_080;

  let usedPercent = optionalNumber(config.creditUsagePercent)
    ?? optionalNumber(config.credit_usage_percent);
  if (usedPercent === null) {
    const usage = asRecord(config.usage) ?? asRecord(root.usage);
    const used = moneyVal(usage?.totalUsed ?? usage?.includedUsed);
    const limit = moneyVal(config.monthlyLimit ?? root.monthlyLimit);
    if (used !== null && limit !== null && limit > 0) {
      usedPercent = (used / limit) * 100;
    }
  }
  const cycle = asRecord(config.billingCycle) ?? asRecord(root.billingCycle);
  const resetsAt = toIsoDate(
    period?.end
    ?? config.billingPeriodEnd
    ?? cycle?.billingPeriodEnd,
  );
  if (usedPercent === null && resetsAt === null) {
    return { windows: [], isComplete: false };
  }
  return {
    isComplete: true,
    windows: [{
      label,
      usedPercent,
      resetsAt,
      windowDurationMins,
    }],
  };
}

function openCodeGoQuota(payload: unknown): ParsedQuota {
  const root = asRecord(payload);
  const usage = asRecord(root?.usage) ?? root;
  if (!usage) return { windows: [], isComplete: false };
  const windows: QuotaWindow[] = [];
  for (const [label, duration] of [["rolling", 300], ["weekly", 10_080], ["monthly", 43_200]] as const) {
    const window = asRecord(usage[label]);
    if (!window) continue;
    const usedPercent = optionalNumber(window.percent);
    const resetsAt = toIsoDate(window.resetsAt ?? window.resets_at);
    if (usedPercent !== null || resetsAt !== null) {
      windows.push({ label: label === "rolling" ? "five_hour" : label, usedPercent, resetsAt, windowDurationMins: duration });
    }
  }
  return { windows, isComplete: "rolling" in usage || "weekly" in usage || "monthly" in usage };
}
