import { EFFORTS_BY_PROVIDER, MODELS_BY_PROVIDER, SPEEDS } from "./provider-options";
import { VoiceAgentError } from "./voice-agents";
import type { AutomaticCalls } from "./automatic-calls";
import type { TelegramCapture } from "./telegram-capture";
import type { PersonalEnvironments } from "./personal-environments";
import type { ProjectDevlogService } from "./project-devlog";
import type { ProjectResumeService } from "./project-resume";
import type { ProjectLaunchService } from "./project-launch";
import { CodeExcerptError, readCodeExcerpt } from "./code-excerpts";
import { conversationCwd, projectCwd } from "./workspace";
import { changedFiles, EditorWorkspaceError, MAX_CHANGED_FILES_OPENED, openEditorFiles, openEditorWorkspace, planEditorWorkspace, writeRevision, writeWorkspace } from "./editor-workspace";
import { resolveCitations, touchedFiles } from "./file-citations";
import { conversationChanges, conversationWork } from "./conversation-changes";
import { CONTINUE_DIRECTIVE, continuationMessage, continueBriefPreamble } from "./continue-directive";
import { tmpdir } from "node:os";
import type { SharedFilesService } from "./shared-files";
import { TodoError, worktreeBranch, type TodoService } from "./todos";
import type { TodoInput } from "./stores/todos";
import { ActivityBusyError, ActivityNotFoundError, AGENDA_MAX_DAYS, type ActivityReportService } from "./activity-report";
import type { ServerWebSocket } from "bun";
import { basename, extname, isAbsolute, join } from "node:path";
import { detectProjectLogo, LOGO_MIME_TYPES } from "./project-logo";
import { trimmedLogo } from "./icon-trim";
import { existsSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AppEvent, MediaAttachment, Provider, StoredEvent } from "./events";
import { isProvider } from "./events";
import { configuredByteLimit, DEFAULT_MEDIA_MAX_BYTES, type MediaStore } from "./media";
import type { ConversationRunner } from "./runner";
import type { Conversation, ConversationStore } from "./stores/conversations";
import {
  PROJECT_LAUNCH_SLOTS,
  projectLaunchConfig,
  type ProjectLaunchConfig,
  type ProjectLaunchSlot,
  type ProjectStore,
  type ProjectAppearanceInput,
  MAX_PROJECT_ICON_BYTES,
} from "./stores/projects";
import type {
  PresetInput,
  PresetPermissionMode,
  PresetStore,
} from "./stores/presets";
import { normalizePresetPermissionMode } from "./stores/presets";
import { INTEGRATION_TOKENS_KEY, type SettingsStore } from "./stores/settings";
import { calendarFeedUrl, GOOGLE_CALENDAR_TOKEN, type GoogleCalendarService } from "./google-calendar";
import type { QuotaTracker } from "./quotas";
import type { QuotaRefresher } from "./quota-refresh";
import { SubtaskLimitError, type SubtaskRunner } from "./subtasks";
import {
  DebriefAlreadyRunningError,
  NoNewSessionSummaryEventsError,
  NoNewDebriefEventsError,
  type HandoffDebriefArtifact,
  type DebriefRunner,
} from "./debriefs";
import { DESIGN_URL, isResumableDesignUrl, probeDesignReachability } from "./design";
import { GitProjectError, type GitProjectService } from "./git";
import { forkPreamble, forkWorktrees } from "./conversation-fork";
import { CodeExplorerError, type CodeExplorerService } from "./code-explorer";
import {
  TesterBusyError,
  TestScopeAlreadyRunningError,
  type TesterRunner,
} from "./testing";
import type { SkillInventory, SkillProvider } from "./skills";
import { SkillAlreadyExistsError, type SkillComposer } from "./skill-composer";
import type { WorkflowInput, WorkflowStore } from "./stores/workflows";
import type { NotificationStore } from "./stores/notifications";
import type { RoutineInput, RoutineScheduler, RoutineStore } from "./routines";
import { fleetSnapshot } from "./fleet";
import type { SearchIndex } from "./search";
import { SemanticSearchUnavailable, type SemanticSearch } from "./semantic-search";
import type { CostStore } from "./costs";
import {
  MemoryFileExistsError,
  MemoryFileTooLargeError,
  MemoryPathError,
  type MemoryStore,
} from "./memory";
import type { TimeTrackingService } from "./time-tracking";
import {
  HtmlDocumentError,
  type HtmlDocumentService,
} from "./html-documents";
import { FILESYSTEM_SCOPES, type FilesystemScope } from "./access";
import { actionFormat } from "./response-format";
import { dashboardPayload } from "./dashboard";
import { withMediaZoom } from "./document-media-zoom";
import { composeTicketBrief } from "./ticket-brief";
import { searchConversationReferences } from "./conversation-references";
import {
  claudeServerDefinitions,
  codexServerDefinitions,
  listMcpServers,
  unmeasuredMcpServers,
  usedMcpServers,
} from "./mcp-inventory";
import { measureMcpServers } from "./mcp-probe";
import { verifyMcpContextCost } from "./mcp-verify";
import { instructionsTokens } from "./context-profile";
import type { McpServerWeight } from "./mcp-probe";
import type { IntegrationsRefresher } from "./integrations/refresher";
import { compileBranchPattern, DEFAULT_BRANCH_PATTERN, extractTicketKey } from "./ticket-key";
import type { IntegrationStore, IntegrationType } from "./stores/integrations";
import type { Ticket, TicketStore } from "./stores/tickets";
import type { IntegrationSecretStore } from "./stores/integration-secrets";
import type { SentryStore } from "./stores/sentry";
import { redactSentryValue } from "./sentry-redaction";
import type { ChangelogService } from "./changelog";
import type { Problem, ProblemStore } from "./stores/problems";
import type { ProblemMissionStore } from "./stores/problem-missions";
import type { ProblemAxisRunStore } from "./stores/problem-axis-runs";
import type { AttentionItemStore } from "./stores/attention-items";
import type { ConversationNudgeService } from "./conversation-nudges";
import type { ConversationTriageService } from "./conversation-triage";
import type { ReviewCommentInput, ReviewCommentStore } from "./stores/review-comments";
import { reviewProgress, snapshotOf } from "./review-progress";
import type { ProblemService } from "./problems";
import { buildInfo, defaultDataDir, readInstance, staleSourcesSince, type InstanceInfo } from "./instance";
import { processLogPath, readLifecycle } from "./process-log";
import { PromotionConflictError, type PromotionRunner } from "./promotion";
import {
  PromotionAgentConflictError,
  PromotionAgentProjectError,
  type PromotionAgentService,
} from "./promotion-agent";
import {
  createVisualFeedbackToken,
  listeningProcessCwd,
  verifyVisualFeedbackToken,
  type VisualFeedbackService,
  type VisualFeedbackSubmission,
} from "./visual-feedback";
import {
  listRunningApplications,
  type ApplicationContext,
  type RunningApplication,
} from "./running-applications";
import type { McpHub } from "./mcp-hub";
import { UI_EVENT_RETENTION_DAYS, validUiEvents, type UiEventStore } from "./stores/ui-events";
import type { JarvisService } from "./jarvis";
import type { VoiceDiffere } from "./voice-differe";
import { refreshProjectPointers } from "./project-pointers";
import { appendMaisonNote, MAISON_QUESTIONS_TITLE, maisonQuestionsPrompt, MaisonNoteError, readMaisonProfile } from "./maison";
import { handleImageSearch } from "./image-search";

type EventListener = (conversationId: string, event: StoredEvent) => void;

export class ConversationEventBus {
  private listeners = new Set<EventListener>();

  broadcast = (conversationId: string, event: StoredEvent): void => {
    const eventRecord = event as StoredEvent & { createdAt?: unknown };
    const liveEvent = typeof eventRecord.createdAt === "string"
      ? event
      : { ...event, createdAt: new Date().toISOString() };
    for (const listener of this.listeners) listener(conversationId, liveEvent);
  };

  subscribe(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

export interface ServerDeps {
  mcpHub?: McpHub;
  launches?: ProjectLaunchService;
  resume?: ProjectResumeService;
  devlog?: ProjectDevlogService;
  personalEnvironments?: PersonalEnvironments;
  telegram?: TelegramCapture;
  automaticCalls?: AutomaticCalls;
  todos?: TodoService;
  port: number;
  instance?: InstanceInfo;
  promotion?: PromotionRunner;
  promotionAgent?: PromotionAgentService;
  projects: ProjectStore;
  conversations: ConversationStore;
  media: MediaStore;
  runner: ConversationRunner;
  events: ConversationEventBus;
  quotas: QuotaTracker;
  quotaRefresher: QuotaRefresher;
  authenticateQuotaProvider?: (provider: Provider) => Promise<void>;
  subtasks: SubtaskRunner;
  presets: PresetStore;
  settings: SettingsStore;
  debriefs: DebriefRunner;
  git: GitProjectService;
  codeExplorer?: CodeExplorerService;
  testers: TesterRunner;
  skills: SkillInventory;
  skillComposer: SkillComposer;
  workflows: WorkflowStore;
  routineStore: RoutineStore;
  routines: RoutineScheduler;
  notifications: NotificationStore;
  search: SearchIndex;
  semanticSearch?: SemanticSearch;
  costs: CostStore;
  memory: MemoryStore;
  integrations: IntegrationStore;
  tickets: TicketStore;
  changelog?: ChangelogService;
  problemStore?: ProblemStore;
  problemMissions?: ProblemMissionStore;
  problemAxisRuns?: ProblemAxisRunStore;
  attention?: AttentionItemStore;
  nudges?: ConversationNudgeService;
  conversationTriage?: ConversationTriageService;
  reviewComments?: ReviewCommentStore;
  problems?: ProblemService;
  integrationSecrets?: IntegrationSecretStore;
  sentry?: SentryStore;
  integrationsRefresher: IntegrationsRefresher;
  time?: TimeTrackingService;
  uiEvents?: UiEventStore;
  htmlDocuments?: HtmlDocumentService;
  activityReports?: ActivityReportService;
  googleCalendar?: GoogleCalendarService;
  sharedFiles?: SharedFilesService;
  visualFeedback?: VisualFeedbackService;
  jarvis?: JarvisService;
  voiceDiffere?: VoiceDiffere;
  runningApplications?: (contexts: ApplicationContext[]) => RunningApplication[];
  /**
   * Arrêt propre du sidecar, déclenché par `POST /api/shutdown` : c'est ce qui
   * permet à un sidecar plus récent de reprendre le port (cf. claimServer).
   */
  shutdown?: () => void;
}

interface HandoffTargetConfig {
  provider: Provider;
  model: string;
  effort: string | null;
  speed: "standard" | "fast" | null;
}

async function ticketBriefFor(
  deps: ServerDeps,
  ticket: Ticket,
  excludeConversationId: string,
): Promise<string> {
  const siblings = deps.tickets.conversationsByTicket(ticket.id)
    .filter((item) => item.id !== excludeConversationId)
    .slice(0, 5)
    .map((item) => ({
      id: item.id,
      title: item.title,
      summary: item.summary,
      debrief: deps.debriefs.latest(item.id)?.content_md ?? null,
    }));
  return composeTicketBrief({
    ticket,
    branches: deps.tickets.branchesOf(ticket.id),
    refs: deps.tickets.refsByTicket(ticket.id),
    instruction: ticket.instruction,
    clickup: await deps.integrationsRefresher.clickUpContext(ticket.project_id, ticket.key),
    siblings,
  });
}

async function createContinuationFromHandoff(
  deps: ServerDeps,
  source: Conversation,
  target: HandoffTargetConfig,
  artifact: HandoffDebriefArtifact,
): Promise<Conversation> {
  const snapshot = deps.git.snapshot(source.project_id);
  const continuation = deps.conversations.create({
    projectId: source.project_id,
    provider: target.provider,
    model: target.model,
    effort: target.effort,
    speed: target.speed,
    continuedFrom: source.id,
    handoffPending: true,
    createdOnBranch: snapshot.currentBranch,
    firstMessage: `Suite — ${source.title}`,
  });
  const seed = [
    `Voici l'historique des débriefs de passation de la conversation ${source.title} :`,
    "",
    artifact.contentMd,
    "",
    "Prends ce contexte comme point de départ. Cite les références [événement #N]",
    "quand elles étayent ta réponse, puis confirme brièvement la reprise.",
  ].join("\n");
  try {
    const outcome = await deps.runner.runTurn(continuation.id, seed, []);
    if (outcome.state === "error") {
      throw new Error(outcome.error ?? "échec du provider cible");
    }
    if (!deps.conversations.completeHandoff(continuation.id)) {
      throw new Error("état de passation introuvable après le premier tour");
    }
    const created = deps.conversations.get(continuation.id);
    if (!created) throw new Error("conversation de passation introuvable");
    return created;
  } catch (error) {
    // Le provider cible peut avoir délégué avant d'échouer. Attendre l'arrêt
    // de ses sous-tâches empêche qu'elles réécrivent des events sous leurs ids
    // après la transaction de nettoyage.
    await deps.subtasks.cancelByConversation(continuation.id);
    deps.conversations.deleteFailedContinuation(continuation.id);
    throw error;
  }
}

const DEFAULT_CONTINUE_INSTRUCTION = "Reprends là où la conversation s'est arrêtée.";
const CONTINUE_IDLE_POLL_MS = 250;
const SIDE_QUESTION_MEMORY = 5;

interface ContinueRequest {
  instruction: string;
  images: string[];
  attachments: MediaAttachment[];
}

async function continueInNewConversation(
  deps: ServerDeps,
  source: Conversation,
  request: ContinueRequest,
  open: (conversation: Conversation) => void,
): Promise<void> {
  while (deps.runner.activity.isBusy(source.id)) await Bun.sleep(CONTINUE_IDLE_POLL_MS);
  const { instruction, images, attachments } = request;
  const outcome = await deps.runner.runTurn(
    source.id,
    `${CONTINUE_DIRECTIVE} ${instruction}`,
    images,
    attachments,
    { preamble: continueBriefPreamble(instruction) },
  );
  if (outcome.state !== "done" || outcome.cancelled) return;
  const brief = deps.conversations.latestTurnAnswer(source.id)?.trim();
  if (!brief) return;
  const origin = deps.conversations.get(source.id) ?? source;
  const conversation = deps.conversations.create({
    projectId: origin.project_id,
    provider: origin.provider,
    model: origin.model,
    presetId: origin.preset_id,
    effort: origin.effort,
    speed: origin.speed,
    permissionMode: origin.permission_mode,
    continuedFrom: origin.id,
    worktreePath: origin.worktree_path,
    worktreePaths: origin.worktree_paths,
    createdOnBranch: origin.created_on_branch,
    ticketId: origin.ticket_id,
    ticketInstruction: origin.ticket_instruction,
    originType: origin.origin_type,
    originKey: origin.origin_key,
    firstMessage: instruction,
  });
  open(conversation);
  await deps.runner.runTurn(conversation.id, continuationMessage(origin, brief, instruction), images, attachments);
}

// Deux canaux WS sur la même route : par conversation (défaut historique) et le
// canal global `quotas`.
type WebSocketData =
  | { channel: "conversation"; conversationId: string }
  | { channel: "quotas" }
  | { channel: "fleet" }
  | { channel: "tickets"; projectId: string }
  | { channel: "navigation" };

const DEFAULT_MESSAGE_MEDIA_MAX_BYTES = 25 * 1024 * 1024;

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const TAURI_CORS_HEADERS = {
  "access-control-allow-origin": "tauri://localhost",
  "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  "access-control-allow-headers": "content-type, x-file-name",
  vary: "Origin",
};

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: TAURI_CORS_HEADERS });
}

function empty(status: number): Response {
  return new Response(null, { status, headers: TAURI_CORS_HEADERS });
}

async function readObject(request: Request, maxBytes?: number): Promise<Record<string, unknown>> {
  try {
    const declaredLength = Number(request.headers.get("content-length") ?? 0);
    if (maxBytes && declaredLength > maxBytes) throw new HttpError(413, "corps trop volumineux");
    let text: string;
    if (maxBytes && request.body) {
      const reader = request.body.getReader();
      const decoder = new TextDecoder();
      let size = 0;
      let output = "";
      while (true) {
        const { done, value: chunk } = await reader.read();
        if (done) break;
        size += chunk.byteLength;
        if (size > maxBytes) throw new HttpError(413, "corps trop volumineux");
        output += decoder.decode(chunk, { stream: true });
      }
      text = output + decoder.decode();
    } else {
      text = await request.text();
    }
    const value: unknown = JSON.parse(text);
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new Error("objet attendu");
    }
    return value as Record<string, unknown>;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "corps JSON invalide");
  }
}

function requiredString(
  body: Record<string, unknown>,
  field: string,
): string {
  const value = body[field];
  if (typeof value !== "string" || value.trim() === "") {
    throw new HttpError(400, `champ ${field} invalide`);
  }
  return value;
}

function requiredTrimmed(body: Record<string, unknown>, field: string): string {
  return requiredString(body, field).trim();
}

function objectValue(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function safeFilename(value: string): string {
  const normalized = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  return normalized || "conversation";
}

function handoffDocument(title: string, contentMd: string): string {
  return [
    `# Handoff — ${title}`,
    "",
    "Ce document transfère le contexte de travail à une nouvelle session Pupitre.",
    "Les références détaillées restent dans le projet et dans la conversation source.",
    "",
    "## Débrief de passation",
    "",
    contentMd,
    "",
  ].join("\n");
}

const MAX_DISCUSSION_DOCUMENT_BYTES = 5 * 1024 * 1024;

function discussionDocument(
  title: string,
  ticketInstruction: string | null,
  events: AppEvent[],
): string {
  const sections = [`# Discussion — ${title}`, ""];
  if (ticketInstruction?.trim()) {
    sections.push("## Instruction du ticket", "", ticketInstruction.trim(), "");
  }
  sections.push("## Échanges", "");
  for (const event of events) {
    if (event.type === "user-message") {
      sections.push("### Utilisateur", "", event.text, "");
      const attachments = event.attachments ?? [];
      const attachmentNames = new Set(attachments.map((item) => item.name));
      const media = [
        ...attachments.map((item) => item.originalName || item.name),
        ...event.images.filter((name) => !attachmentNames.has(name)),
      ];
      if (media.length > 0) {
        sections.push("Pièces jointes :", ...media.map((name) => `- ${name}`), "");
      }
    } else if (event.type === "text-final") {
      sections.push("### Modèle", "", event.text, "");
    }
  }
  return `${sections.join("\n").trimEnd()}\n`;
}

function memoryHttpError(error: unknown, fallback = "fichier mémoire inconnu"): never {
  if (error instanceof MemoryFileTooLargeError) {
    throw new HttpError(413, error.message);
  }
  if (error instanceof MemoryPathError) {
    throw new HttpError(400, error.message);
  }
  if (error instanceof MemoryFileExistsError) {
    throw new HttpError(409, error.message);
  }
  throw new HttpError(404, fallback);
}

function requireChangelog(deps: ServerDeps): ChangelogService {
  if (!deps.changelog) throw new HttpError(501, "changelog non câblé");
  return deps.changelog;
}

function htmlDocumentHttpError(error: unknown): never {
  if (!(error instanceof HtmlDocumentError)) throw error;
  switch (error.code) {
    case "conversation-not-found":
    case "document-not-found":
      throw new HttpError(404, error.message);
    case "document-unavailable":
      throw new HttpError(410, error.message);
    case "source-too-large":
      throw new HttpError(413, error.message);
    case "view-token-invalid":
      throw new HttpError(403, error.message);
    default:
      throw new HttpError(400, error.message);
  }
}

function optionalImages(body: Record<string, unknown>): string[] {
  const value = body.images;
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new HttpError(400, "champ images invalide");
  }
  return value as string[];
}

function validatedImages(body: Record<string, unknown>, media: MediaStore): string[] {
  const images = optionalImages(body);
  const mediaLimit = configuredByteLimit("PUPITRE_MEDIA_MAX_BYTES", DEFAULT_MEDIA_MAX_BYTES);
  const totalLimit = configuredByteLimit(
    "PUPITRE_MESSAGE_MEDIA_MAX_BYTES",
    DEFAULT_MESSAGE_MEDIA_MAX_BYTES,
  );
  let total = 0;
  for (const name of images) {
    let size: number;
    try {
      size = media.byteLength(name);
    } catch {
      throw new HttpError(400, `media inconnu ou invalide : ${name}`);
    }
    if (size > mediaLimit) {
      throw new HttpError(413, `image trop volumineuse : ${name}`);
    }
    total += size;
    if (total > totalLimit) {
      throw new HttpError(413, "taille totale des images dépassée");
    }
  }
  return images;
}

function optionalAttachments(body: Record<string, unknown>): unknown[] {
  const value = body.attachments;
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new HttpError(400, "champ attachments invalide");
  return value;
}

function validatedAttachments(
  body: Record<string, unknown>,
  media: MediaStore,
): MediaAttachment[] {
  const attachments = optionalAttachments(body);
  const mediaLimit = configuredByteLimit("PUPITRE_MEDIA_MAX_BYTES", DEFAULT_MEDIA_MAX_BYTES);
  const totalLimit = configuredByteLimit(
    "PUPITRE_MESSAGE_MEDIA_MAX_BYTES",
    DEFAULT_MESSAGE_MEDIA_MAX_BYTES,
  );
  let total = 0;
  return attachments.map((value) => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new HttpError(400, "attachment invalide");
    }
    const item = value as Record<string, unknown>;
    if (
      typeof item.name !== "string"
      || typeof item.originalName !== "string"
      || typeof item.mimeType !== "string"
    ) {
      throw new HttpError(400, "attachment invalide");
    }
    let size: number;
    try {
      size = media.byteLength(item.name);
    } catch {
      throw new HttpError(400, `media inconnu ou invalide : ${item.name}`);
    }
    if (size > mediaLimit) {
      throw new HttpError(413, `fichier trop volumineux : ${item.originalName}`);
    }
    total += size;
    if (total > totalLimit) {
      throw new HttpError(413, "taille totale des pièces jointes dépassée");
    }
    return {
      name: item.name,
      originalName: item.originalName,
      mimeType: item.mimeType,
      size,
    };
  });
}

function messageWithAttachments(
  body: Record<string, unknown>,
  media: MediaStore,
): { message: string; images: string[]; attachments: MediaAttachment[] } {
  const value = body.message;
  if (typeof value !== "string") {
    throw new HttpError(400, "champ message invalide");
  }
  const images = validatedImages(body, media);
  const attachments = validatedAttachments(body, media);
  const attachmentImages = attachments
    .filter((attachment) => attachment.mimeType.startsWith("image/"))
    .map((attachment) => attachment.name);
  const imageNames = [...new Set([...images, ...attachmentImages])];
  if (value.trim() === "" && imageNames.length === 0) {
    throw new HttpError(400, "message ou image requis");
  }
  return { message: value, images: imageNames, attachments };
}

function optionalEffort(
  body: Record<string, unknown>,
  provider: Provider,
): string | null {
  const value = body.effort;
  if (value === undefined || value === null) return null;
  if (
    typeof value !== "string"
    || !(EFFORTS_BY_PROVIDER[provider] as readonly string[]).includes(value)
  ) {
    throw new HttpError(400, `effort invalide pour ${provider}`);
  }
  return value;
}

function optionalSpeed(
  body: Record<string, unknown>,
  provider: Provider,
): "standard" | "fast" | null {
  const value = body.speed;
  if (value === undefined || value === null) return null;
  if (
    typeof value !== "string"
    || !(SPEEDS as readonly string[]).includes(value)
  ) {
    throw new HttpError(400, "vitesse invalide");
  }
  if (provider !== "codex" && value === "fast") {
    throw new HttpError(400, `vitesse fast indisponible pour ${provider}`);
  }
  return value as "standard" | "fast";
}

function launchConfigOf(value: unknown): ProjectLaunchConfig | null {
  if (value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) throw new HttpError(400, "champ config invalide");
  const config = value as Record<string, unknown>;
  const provider = config.provider;
  if (typeof provider !== "string" || !(provider in MODELS_BY_PROVIDER)) throw new HttpError(400, "provider invalide");
  const models = MODELS_BY_PROVIDER[provider as Provider] as readonly string[];
  if (typeof config.model !== "string" || !models.includes(config.model)) {
    throw new HttpError(400, `modèle invalide pour ${provider}`);
  }
  const effort = optionalEffort(config, provider as Provider);
  if (effort === null) throw new HttpError(400, `effort invalide pour ${provider}`);
  return {
    provider: provider as Provider,
    model: config.model,
    effort,
    speed: optionalSpeed(config, provider as Provider) ?? "standard",
  };
}

function optionalLabel(body: Record<string, unknown>): string | null {
  const value = body.label;
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new HttpError(400, "champ label invalide");
  return value;
}

/** Chaîne facultative, vidée de ses blancs ; une chaîne vide vaut absente. */
function optionalTrimmed(body: Record<string, unknown>, field: string): string | null {
  const value = body[field];
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new HttpError(400, `champ ${field} invalide`);
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function publicSettings(deps: ServerDeps): Record<string, unknown> {
  const settings = deps.settings.all();
  const tokens = settings[INTEGRATION_TOKENS_KEY];
  const integrationTokens = typeof tokens === "object" && tokens !== null && !Array.isArray(tokens)
    ? Object.fromEntries(Object.keys(tokens).map((key) => [key, true]))
    : {};
  return {
    ...settings,
    [INTEGRATION_TOKENS_KEY]: integrationTokens,
    visualFeedbackPaired: deps.settings.get<string>("visual-feedback-token-hash") !== null,
  };
}

function optionalBoolean(
  body: Record<string, unknown>,
  field: string,
  fallback: boolean,
): boolean {
  const value = body[field];
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "boolean") throw new HttpError(400, `champ ${field} invalide`);
  return value;
}

function optionalNamedPresetId(
  body: Record<string, unknown>,
  field: string,
): string | null {
  const value = body[field];
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.trim() === "") {
    throw new HttpError(400, `${field} invalide`);
  }
  return value;
}

function inferPresetId(
  input: {
    provider: Provider
    model: string
    effort: string | null
    speed: "standard" | "fast" | null
  },
  deps: ServerDeps,
): string | null {
  const matches = deps.presets.list().filter((preset) => (
    preset.provider === input.provider
      && preset.model === input.model
      && preset.effort === input.effort
      && preset.speed === input.speed
  ));
  return matches.length === 1 ? matches[0]!.id : null;
}

function optionalPresetPermissionMode(
  body: Record<string, unknown>,
): PresetPermissionMode | null | undefined {
  if (body.permission_mode === undefined) return undefined;
  try {
    return normalizePresetPermissionMode(body.permission_mode);
  } catch {
    throw new HttpError(
      400,
      "permission_mode invalide (plan, acceptEdits, dontAsk ou yolo/autonomous)",
    );
  }
}

function presetInput(body: Record<string, unknown>): PresetInput {
  const name = requiredString(body, "name");
  const provider = requiredString(body, "provider");
  if (!isProvider(provider)) {
    throw new HttpError(400, "provider invalide");
  }
  const permissionMode = optionalPresetPermissionMode(body);
  return {
    name,
    provider,
    model: requiredString(body, "model"),
    effort: optionalEffort(body, provider),
    speed: optionalSpeed(body, provider),
    ...(permissionMode !== undefined ? { permission_mode: permissionMode } : {}),
  };
}

function quotaThresholds(body: Record<string, unknown>): {
  lastHour: boolean;
  usedPercent: number | null;
} {
  const value = body.quotaThresholds;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new HttpError(400, "champ quotaThresholds invalide");
  }
  const thresholds = value as Record<string, unknown>;
  if (typeof thresholds.lastHour !== "boolean") {
    throw new HttpError(400, "seuil lastHour invalide");
  }
  const usedPercent = thresholds.usedPercent;
  if (
    usedPercent !== null
    && (typeof usedPercent !== "number"
      || !Number.isFinite(usedPercent)
      || usedPercent < 0
      || usedPercent > 100)
  ) {
    throw new HttpError(400, "seuil usedPercent invalide");
  }
  return { lastHour: thresholds.lastHour, usedPercent };
}

function requiredPinned(body: Record<string, unknown>): boolean {
  if (typeof body.pinned !== "boolean") {
    throw new HttpError(400, "champ pinned invalide");
  }
  return body.pinned;
}


function mediaMimeType(contentType: string | null, fileName: string | null): string {
  const declared = contentType?.split(";", 1)[0]?.trim().toLowerCase();
  if (declared && declared !== "application/octet-stream") return declared;
  const extension = extname(fileName ?? "").toLowerCase();
  switch (extension) {
    case ".csv": return "text/csv";
    case ".doc": return "application/msword";
    case ".docx": return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    case ".json": return "application/json";
    case ".md": return "text/markdown";
    case ".pdf": return "application/pdf";
    case ".txt": return "text/plain";
    case ".xls": return "application/vnd.ms-excel";
    case ".xlsx": return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    case ".xml": return "application/xml";
    case ".zip": return "application/zip";
    default: return declared || "application/octet-stream";
  }
}

function mediaExtension(contentType: string | null, fileName: string | null): string {
  const mime = mediaMimeType(contentType, fileName);
  switch (mime) {
    case "image/jpeg": return "jpg";
    case "image/gif": return "gif";
    case "image/webp": return "webp";
    case "image/svg+xml": return "svg";
    case "image/png":
      return "png";
    case "application/pdf": return "pdf";
    case "application/msword": return "doc";
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document": return "docx";
    case "application/vnd.ms-excel": return "xls";
    case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": return "xlsx";
    case "application/json": return "json";
    case "application/xml": return "xml";
    case "application/zip": return "zip";
    case "text/csv": return "csv";
    case "text/markdown": return "md";
    case "text/plain": return "txt";
    default: return extname(fileName ?? "").replace(".", "") || "bin";
  }
}

function fileNameHeader(value: string | null): string {
  if (!value) return "piece-jointe";
  try {
    return basename(decodeURIComponent(value)) || "piece-jointe";
  } catch {
    return basename(value) || "piece-jointe";
  }
}

function droppedFilePath(value: string): string {
  const path = value.trim();
  if (!path.startsWith("file://")) return path;
  try {
    return fileURLToPath(path);
  } catch {
    return path;
  }
}

function routeId(pathname: string, pattern: RegExp): string | null {
  const match = pathname.match(pattern);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    throw new HttpError(400, "identifiant invalide");
  }
}

function routePair(pathname: string, pattern: RegExp): [string, string] | null {
  const match = pathname.match(pattern);
  if (!match?.[1] || !match[2]) return null;
  try {
    return [decodeURIComponent(match[1]), decodeURIComponent(match[2])];
  } catch {
    throw new HttpError(400, "identifiant invalide");
  }
}

function sentryRepositoryPath(projectPath: string, sentryProject: unknown): string {
  if (typeof sentryProject !== "string" || !/^[A-Za-z0-9._-]+$/.test(sentryProject)) return projectPath;
  const candidate = join(projectPath, "apps", sentryProject);
  return existsSync(join(candidate, ".git")) ? candidate : projectPath;
}

function workflowInput(
  body: Record<string, unknown>,
  projectId: string,
  deps: ServerDeps,
): WorkflowInput {
  const skillId = requiredString(body, "skillId");
  const skill = deps.skills.get(skillId, projectId);
  if (!skill || (skill.project_id !== null && skill.project_id !== projectId)) {
    throw new HttpError(404, "skill indisponible pour ce projet");
  }
  const presetIdValue = body.presetId;
  if (presetIdValue !== null && presetIdValue !== undefined && typeof presetIdValue !== "string") {
    throw new HttpError(400, "presetId invalide");
  }
  const preset = typeof presetIdValue === "string" ? deps.presets.get(presetIdValue) : null;
  if (typeof presetIdValue === "string" && !preset) throw new HttpError(404, "preset inconnu");
  let provider: Provider;
  let model: string;
  let effort: string | null;
  let speed: "standard" | "fast" | null;
  if (preset) {
    ({ provider, model, effort, speed } = preset);
  } else {
    const providerValue = requiredString(body, "provider");
    if (!isProvider(providerValue)) {
      throw new HttpError(400, "provider invalide");
    }
    provider = providerValue;
    model = requiredString(body, "model");
    effort = optionalEffort(body, provider);
    speed = optionalSpeed(body, provider);
  }
  return {
    projectId,
    name: requiredString(body, "name"),
    skillId: skill.id,
    skillName: skill.name,
    skillInvocation: skill.invocation,
    prompt: requiredString(body, "prompt"),
    presetId: preset?.id ?? null,
    provider,
    model,
    effort,
    speed,
  };
}

function routineInput(
  body: Record<string, unknown>,
  projectId: string,
  deps: ServerDeps,
  enabledFallback: boolean,
): RoutineInput {
  const workflowIdValue = body.workflowId;
  if (workflowIdValue !== null && workflowIdValue !== undefined && typeof workflowIdValue !== "string") {
    throw new HttpError(400, "workflowId invalide");
  }
  const workflow = typeof workflowIdValue === "string" ? deps.workflows.get(workflowIdValue) : null;
  if (typeof workflowIdValue === "string" && (!workflow || workflow.project_id !== projectId)) {
    throw new HttpError(404, "workflow inconnu pour ce projet");
  }
  const promptValue = body.prompt;
  const prompt = typeof promptValue === "string" && promptValue.trim() ? promptValue.trim() : null;
  if (body.kind === "command" && (typeof body.command !== "string" || !body.command.trim())) throw new HttpError(400, "commande requise");
  if (!workflow && !prompt && body.kind !== "command") throw new HttpError(400, "workflow ou prompt requis");
  const presetIdValue = body.presetId;
  if (presetIdValue !== null && presetIdValue !== undefined && typeof presetIdValue !== "string") {
    throw new HttpError(400, "presetId invalide");
  }
  const preset = typeof presetIdValue === "string" ? deps.presets.get(presetIdValue) : null;
  if (typeof presetIdValue === "string" && !preset) throw new HttpError(404, "preset inconnu");
  const config = preset ?? workflow;
  let provider: Provider;
  let model: string;
  let effort: string | null;
  let speed: "standard" | "fast" | null;
  if (config) {
    ({ provider, model, effort, speed } = config);
  } else {
    const providerValue = requiredString(body, "provider");
    if (!isProvider(providerValue)) {
      throw new HttpError(400, "provider invalide");
    }
    provider = providerValue;
    model = requiredString(body, "model");
    effort = optionalEffort(body, provider);
    speed = optionalSpeed(body, provider);
  }
  return {
    projectId,
    operation: ["devlog","health","production"].includes(String(body.operation)) ? body.operation as "devlog" | "health" | "production" : null,
    kind: body.kind === "command" ? "command" : workflow ? "workflow" : "prompt",
    command: body.kind === "command" ? String(body.command).trim() : null,
    name: requiredString(body, "name"),
    schedule: requiredString(body, "schedule"),
    workflowId: workflow?.id ?? null,
    prompt: workflow ? null : prompt,
    presetId: preset?.id ?? null,
    provider,
    model,
    effort,
    speed,
    enabled: optionalBoolean(body, "enabled", enabledFallback),
  };
}

/** Axes retenus pour une problématique ; sans sélection, tous ses axes. */
function missionPlans(problem: Problem, planIndices: Map<string, number[]> | null) {
  const indices = planIndices?.get(problem.id);
  return indices === undefined
    ? problem.plans
    : indices.map((index) => problem.plans[index]!);
}

function missionProblemPreamble(
  problems: Problem[],
  missionTitle: string,
  planIndices: Map<string, number[]> | null,
): string {
  const sections = problems.map((problem) => [
    `## ${problem.public_id} — ${problem.title}`,
    "",
    `**Contexte**\n${problem.context}`,
    "",
    `**Résolution attendue**\n${problem.resolution}`,
    "",
    "### Axes à traiter dans cette conversation",
    ...missionPlans(problem, planIndices).flatMap((plan, index) => [
      `${index + 1}. **${plan.title}**`,
      `   ${plan.instruction}`,
    ]),
    "",
    `**Convention de commit** — Tout commit qui résout cette problématique doit inclure exactement [${problem.public_id}] dans son message.`,
  ].join("\n"));
  return [
    `# Mission — ${missionTitle}`,
    "",
    "Traite ensemble les problématiques suivantes et couvre chacun de leurs axes.",
    "",
    sections.join("\n\n---\n\n"),
  ].join("\n");
}

export function createServer(deps: ServerDeps) {
  const instance = deps.instance ?? readInstance({ ...process.env, PUPITRE_PORT: String(deps.port) });
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();
  let frontendAt: string | null = null;
  // Signal de fenêtre vivante lu par la promotion. Deux sources, parce qu'un
  // seul POST perdu au démarrage laisserait une release saine pour morte : la
  // visibilité, émise au montage, et les canaux WebSocket que l'interface
  // rouvre tant qu'ils tombent.
  const markFrontendAlive = () => { frontendAt ??= new Date().toISOString(); };
  const build = buildInfo();
  const sockets = new Map<string, Set<ServerWebSocket<WebSocketData>>>();
  const quotaSockets = new Set<ServerWebSocket<WebSocketData>>();
  const fleetSockets = new Set<ServerWebSocket<WebSocketData>>();
  const ticketSockets = new Map<string, Set<ServerWebSocket<WebSocketData>>>();
  const navigationSockets = new Set<ServerWebSocket<WebSocketData>>();
  const pendingContinuations = new Set<string>();
  let fleetTimer: ReturnType<typeof setInterval> | null = null;
  let lastFleetMessage: string | null = null;
  const currentFleet = () => fleetSnapshot(deps);
  const broadcastFleet = () => {
    const message = JSON.stringify(currentFleet());
    if (message === lastFleetMessage) return;
    lastFleetMessage = message;
    for (const socket of fleetSockets) {
      try {
        socket.send(message);
      } catch {
        fleetSockets.delete(socket);
      }
    }
    if (fleetSockets.size === 0 && fleetTimer) {
      clearInterval(fleetTimer);
      fleetTimer = null;
    }
  };
  const broadcastDashboard = (projectId: string) => {
    const subscribers = ticketSockets.get(projectId);
    if (!subscribers || subscribers.size === 0) return;
    const message = JSON.stringify(dashboardPayload(projectId, deps.integrations, deps.tickets, deps.problemStore));
    for (const socket of subscribers) {
      try {
        socket.send(message);
      } catch {
        subscribers.delete(socket);
      }
    }
    if (subscribers.size === 0) ticketSockets.delete(projectId);
  };
  deps.problems?.subscribe(broadcastDashboard);
  deps.events.subscribe((conversationId, event) => {
    const message = JSON.stringify(event);
    for (const socket of sockets.get(conversationId) ?? []) {
      try {
        socket.send(message);
      } catch {
        sockets.get(conversationId)?.delete(socket);
      }
    }
  });
  deps.integrationsRefresher.subscribe(broadcastDashboard);
  deps.quotas.subscribe((state) => {
    const message = JSON.stringify(state);
    for (const socket of quotaSockets) {
      try {
        socket.send(message);
      } catch {
        quotaSockets.delete(socket);
      }
    }
  });

  return Bun.serve<WebSocketData>({
    port: deps.port,
    hostname: "127.0.0.1",
    async fetch(request, server) {
      try {
        const url = new URL(request.url);
        const { pathname } = url;
        const origin = request.headers.get("origin");
        const visualExtensionOrigin = origin?.startsWith("chrome-extension://") === true
          && pathname.startsWith("/api/visual-feedback/");
        if (
          origin !== null
          && origin !== "tauri://localhost"
          && !origin.startsWith("http://localhost:")
          && !origin.startsWith("http://127.0.0.1:")
          && !visualExtensionOrigin
        ) {
          throw new HttpError(403, "origine interdite");
        }
        if (deps.mcpHub?.ownsPath(pathname)) {
          server.timeout(request, 0);
          return await deps.mcpHub.handle(request);
        }
        if (request.method === "OPTIONS") {
          if (visualExtensionOrigin) return new Response(null, { status: 204, headers: {
            "access-control-allow-origin": origin!,
            "access-control-allow-headers": "authorization, content-type",
            "access-control-allow-methods": "GET, POST, PUT, OPTIONS",
          } });
          return empty(204);
        }

        if (request.method === "GET" && pathname === "/api/visual-feedback/pairing") {
          return json({ paired: deps.settings.get<string>("visual-feedback-token-hash") !== null });
        }

        if (request.method === "POST" && pathname === "/api/visual-feedback/pairing/rotate") {
          await readObject(request, 1_024);
          return json({ token: createVisualFeedbackToken(deps.settings) });
        }

        if (visualExtensionOrigin) {
          const corsJson = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
            status,
            headers: { "content-type": "application/json", "access-control-allow-origin": origin! },
          });
          const token = request.headers.get("authorization")?.replace(/^Bearer\s+/iu, "") ?? "";
          if (!verifyVisualFeedbackToken(deps.settings, token)) return corsJson({ error: "appairage requis" }, 401);
          if (!deps.visualFeedback) return corsJson({ error: "retours visuels indisponibles" }, 501);
          if (request.method === "POST" && pathname === "/api/visual-feedback/resolve") {
            const body = await readObject(request);
            const pageOrigin = requiredString(body, "origin");
            const pageUrl = new URL(pageOrigin);
            const port = Number(pageUrl.port || (pageUrl.protocol === "https:" ? 443 : 80));
            const resolution = deps.visualFeedback.resolveOrigin({
              origin: pageUrl.origin,
              pathname: optionalTrimmed(body, "pathname") ?? "/",
              cwd: listeningProcessCwd(port),
            });
            const target = { instance: instance.name, instancePort: server.port ?? instance.port };
            return corsJson(resolution.status === "resolved"
              ? { ...resolution, ...target, destinations: deps.visualFeedback.destinations(resolution.project.id) }
              : { ...resolution, ...target });
          }
          if (request.method === "PUT" && pathname === "/api/visual-feedback/origins") {
            const body = await readObject(request);
            deps.visualFeedback.associateOrigin(
              requiredString(body, "origin"),
              optionalTrimmed(body, "pathPrefix") ?? "/",
              requiredString(body, "projectId"),
            );
            return corsJson({ ok: true });
          }
          const destinationsId = routeId(pathname, /^\/api\/visual-feedback\/projects\/([^/]+)\/destinations$/);
          if (request.method === "GET" && destinationsId !== null) {
            return corsJson(deps.visualFeedback.destinations(destinationsId));
          }
          if (request.method === "POST" && pathname === "/api/visual-feedback/submissions") {
            const result = await deps.visualFeedback.submit(await readObject(request, 25 * 1024 * 1024) as unknown as VisualFeedbackSubmission);
            const message = JSON.stringify({ type: "open-conversation", ...result });
            for (const socket of navigationSockets) socket.send(message);
            return corsJson(result, 202);
          }
        }

        if (request.method === "GET" && pathname === "/api/sidecar-journal") {
          return json({
            instances: (["stable", "dev"] as const).map((name) => {
              const path = processLogPath(name === instance.name ? instance.dataDir : defaultDataDir(name));
              return { name, current: name === instance.name, path, entries: readLifecycle(path) };
            }),
          });
        }

        if (request.method === "GET" && pathname === "/api/health") {
          return json({
            ok: true,
            instance: instance.name,
            port: server.port ?? deps.port,
            pid: process.pid,
            appPid: process.ppid,
            startedAt,
            frontendAt,
            build,
            staleSources: staleSourcesSince(startedAtMs),
          });
        }

        if (request.method === "GET" && pathname === "/api/activity") {
          const counts = {
            turns: 0,
            subtasks: 0,
            routines: 0,
            debriefs: deps.debriefs.activeCount(),
            testers: deps.runner.activity.activeCount(["test-inventory", "test-scope"]),
          };
          for (const item of currentFleet()) {
            counts[`${item.kind}s` as "turns" | "subtasks" | "routines"] += 1;
          }
          return json({ busy: Object.values(counts).some((count) => count > 0), ...counts });
        }

        if (request.method === "GET" && pathname === "/api/activity-reports") {
          if (!deps.activityReports) throw new HttpError(503, "Rapports d'activité indisponibles");
          return json({ days: deps.activityReports.days(), retro: deps.activityReports.retro(), run: deps.activityReports.runState() });
        }
        if (request.method === "GET" && pathname === "/api/activity-reports/agenda") {
          if (!deps.activityReports) throw new HttpError(503, "Rapports d'activité indisponibles");
          const from = url.searchParams.get("from") ?? "";
          const to = url.searchParams.get("to") ?? "";
          const span = (Date.parse(`${to}T12:00:00`) - Date.parse(`${from}T12:00:00`)) / 86_400_000;
          if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || !(span >= 0 && span < AGENDA_MAX_DAYS)) {
            throw new HttpError(400, "plage d'agenda invalide");
          }
          return json(deps.activityReports.agenda(from, to));
        }
        if (request.method === "GET" && pathname === "/api/activity-reports/calendar") {
          const from = url.searchParams.get("from") ?? "";
          const to = url.searchParams.get("to") ?? "";
          const span = (Date.parse(`${to}T12:00:00`) - Date.parse(`${from}T12:00:00`)) / 86_400_000;
          if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || !(span >= 0 && span < AGENDA_MAX_DAYS)) {
            throw new HttpError(400, "plage d'agenda invalide");
          }
          if (!deps.googleCalendar) return json({ configured: false, events: [], error: null });
          return json(await deps.googleCalendar.range(from, to));
        }
        if (request.method === "GET" && pathname === "/api/activity-reports/archive") {
          if (!deps.activityReports) throw new HttpError(503, "Rapports d'activité indisponibles");
          const year = Number(url.searchParams.get("year") ?? new Date().getFullYear());
          if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new HttpError(400, "année invalide");
          return json(deps.activityReports.archive(year));
        }
        if (request.method === "POST" && pathname === "/api/activity-reports/triage") {
          if (!deps.activityReports) throw new HttpError(503, "Rapports d'activité indisponibles");
          try { return json({ errors: await deps.activityReports.runTriage(new Date().toLocaleDateString("en-CA")), retro: deps.activityReports.retro() }); }
          catch (error) {
            if (error instanceof ActivityBusyError) throw new HttpError(409, error.message);
            throw error;
          }
        }
        const activityReportRoute = pathname.match(/^\/api\/activity-reports\/(\d{4}-\d{2}-\d{2})$/);
        if (activityReportRoute && request.method === "GET") {
          if (!deps.activityReports) throw new HttpError(503, "Rapports d'activité indisponibles");
          const report = deps.activityReports.report(activityReportRoute[1]!);
          if (!report) throw new HttpError(404, "rapport inconnu");
          return json(report);
        }
        if (request.method === "POST" && pathname === "/api/activity-reports/run") {
          if (!deps.activityReports) throw new HttpError(503, "Rapports d'activité indisponibles");
          const body = await readObject(request);
          const day = typeof body.day === "string" ? body.day : new Date().toLocaleDateString("en-CA");
          try { return json(await deps.activityReports.generate(day), 202); }
          catch (error) {
            if (error instanceof ActivityBusyError) throw new HttpError(409, error.message);
            throw error;
          }
        }
        const activityMotifRoute = pathname.match(/^\/api\/activity-motifs\/([^/]+)\/(dismiss|task)$/);
        if (activityMotifRoute && request.method === "POST") {
          if (!deps.activityReports) throw new HttpError(503, "Rapports d'activité indisponibles");
          try {
            const id = decodeURIComponent(activityMotifRoute[1]!);
            return json(activityMotifRoute[2] === "dismiss"
              ? deps.activityReports.dismiss(id)
              : await deps.activityReports.createTask(id));
          } catch (error) {
            if (error instanceof ActivityNotFoundError) throw new HttpError(404, error.message);
            throw error;
          }
        }

        if (pathname === "/api/promotion" && !deps.promotion) {
          throw new HttpError(404, "promotion indisponible sur cette instance");
        }
        if (pathname === "/api/promotion/mission" && !deps.promotionAgent) {
          throw new HttpError(404, "agent de promotion indisponible sur cette instance");
        }
        if (request.method === "GET" && pathname === "/api/promotion/mission") {
          return json(deps.promotionAgent!.snapshot());
        }
        if (request.method === "POST" && pathname === "/api/promotion/mission") {
          try {
            return json(deps.promotionAgent!.start(), 202);
          } catch (error) {
            if (error instanceof PromotionAgentConflictError) throw new HttpError(409, error.message);
            if (error instanceof PromotionAgentProjectError) throw new HttpError(422, error.message);
            throw error;
          }
        }
        if (request.method === "GET" && pathname === "/api/promotion") {
          return json(deps.promotion!.snapshot());
        }
        if (request.method === "POST" && pathname === "/api/promotion") {
          const body = await readObject(request);
          try {
            return json(deps.promotion!.start({
              force: body.force === true,
              skipBuild: body.skipBuild === true,
              timeoutMinutes: typeof body.timeoutMinutes === "number" ? body.timeoutMinutes : undefined,
            }), 202);
          } catch (error) {
            if (error instanceof PromotionConflictError) throw new HttpError(409, error.message);
            throw error;
          }
        }
        if (request.method === "DELETE" && pathname === "/api/promotion") {
          try {
            return json(deps.promotion!.cancel());
          } catch (error) {
            if (error instanceof PromotionConflictError) throw new HttpError(409, error.message);
            throw error;
          }
        }
        if (request.method === "GET" && pathname === "/api/promotion/stable") {
          if (!deps.promotion) throw new HttpError(404, "promotion indisponible sur cette instance");
          return json(await deps.promotion.stableHealth());
        }

        // N'ouvre jamais la fenêtre et ne la bloque jamais : dit seulement si
        // claude.ai répond, pour que la vue Design distingue « hors ligne » de
        // « ouvre plutôt dans le navigateur ». L'URL voyage avec la réponse pour
        // que le bouton de repli ne garde pas une copie codée en dur.
        if (request.method === "GET" && pathname === "/api/design/reachability") {
          return json({ ...(await probeDesignReachability()), url: DESIGN_URL });
        }

        if (request.method === "GET" && pathname === "/api/time") {
          if (!deps.time) throw new HttpError(501, "suivi du temps non câblé");
          const projectId = url.searchParams.get("projectId") ?? undefined;
          if (projectId && !deps.projects.get(projectId)) throw new HttpError(404, "projet inconnu");
          const conversationId = url.searchParams.get("conversationId");
          return json({
            ...deps.time.snapshot(projectId),
            turns: conversationId ? deps.time.conversationTurns(conversationId) : {},
          });
        }

        if (request.method === "POST" && pathname === "/api/time/presence") {
          if (!deps.time) throw new HttpError(501, "suivi du temps non câblé");
          const body = await readObject(request);
          const projectId = requiredString(body, "projectId");
          if (!deps.projects.get(projectId)) throw new HttpError(404, "projet inconnu");
          const conversationId = typeof body.conversationId === "string" ? body.conversationId : null;
          try {
            deps.time.addPresence({
              projectId,
              conversationId,
              startedAt: requiredString(body, "startedAt"),
              endedAt: requiredString(body, "endedAt"),
            });
          } catch (error) {
            throw new HttpError(400, error instanceof Error ? error.message : "tranche invalide");
          }
          return json({ ok: true });
        }

        if (request.method === "POST" && pathname === "/api/ui-events") {
          if (!deps.uiEvents) throw new HttpError(501, "mesure d'usage non câblée");
          const body = await readObject(request, 1024 * 1024);
          if (!Array.isArray(body.events)) throw new HttpError(400, "champ events invalide");
          deps.uiEvents.record(validUiEvents(body.events));
          return empty(204);
        }

        if (request.method === "GET" && pathname === "/api/usage") {
          if (!deps.uiEvents) throw new HttpError(501, "mesure d'usage non câblée");
          const days = Number(url.searchParams.get("days") ?? 30);
          if (!Number.isInteger(days) || days < 1 || days > UI_EVENT_RETENTION_DAYS) {
            throw new HttpError(400, "période invalide");
          }
          return json(deps.uiEvents.usage(days));
        }

        if (request.method === "POST" && pathname === "/api/shutdown") {
          if (!deps.shutdown) throw new HttpError(501, "arrêt non câblé");
          // Différé pour que la réponse parte avant l'arrêt du process.
          setTimeout(deps.shutdown, 25);
          return json({ ok: true });
        }

        if (request.method === "GET" && pathname === "/api/fleet") {
          return json(currentFleet());
        }

        const jarvisResponse = await deps.jarvis?.handle(request, pathname);
        if (jarvisResponse) return new Response(jarvisResponse.body, {status: jarvisResponse.status, headers: {...TAURI_CORS_HEADERS, "content-type": "application/json"}});
        if (request.method === "POST" && ["/api/voice/turn", "/api/voice/speak", "/api/voice/transcribe"].includes(pathname)) {
          // Un outil ou la synthèse locale peut rester silencieux plus de dix secondes.
          server.timeout(request, 0);
        }
        const differeResponse = await deps.voiceDiffere?.handle(request, pathname);
        if (differeResponse) return new Response(differeResponse.body, {status: differeResponse.status, headers: {...TAURI_CORS_HEADERS, "content-type": differeResponse.headers.get("content-type") ?? "application/json"}});

        const imageSearchResponse = await handleImageSearch(request, pathname, deps.settings.get<Record<string, string>>(INTEGRATION_TOKENS_KEY)?.brave || process.env.BRAVE_API_KEY?.trim() || null);
        if (imageSearchResponse) return new Response(imageSearchResponse.body, {status: imageSearchResponse.status, headers: {...TAURI_CORS_HEADERS, "content-type": "application/json"}});
        if (pathname === "/api/automatic-calls" && request.method === "GET") return json(deps.automaticCalls?.list() ?? []);
        const telegramResponse = await deps.telegram?.handle(request, pathname);
        if (telegramResponse) return new Response(telegramResponse.body, {status: telegramResponse.status, headers: {...TAURI_CORS_HEADERS, "content-type": "application/json"}});
        const environmentResponse = await deps.personalEnvironments?.handle(request, pathname);
        if (environmentResponse) return new Response(environmentResponse.body, {status: environmentResponse.status, headers: {...TAURI_CORS_HEADERS, "content-type": "application/json"}});
        const devlogResponse = await deps.devlog?.handle(request, pathname);
        if (devlogResponse) return new Response(devlogResponse.body, {status: devlogResponse.status, headers: {...TAURI_CORS_HEADERS, "content-type": "application/json"}});
        const resumeResponse = await deps.resume?.handle(request, pathname);
        if (resumeResponse) return new Response(resumeResponse.body, {status: resumeResponse.status, headers: {...TAURI_CORS_HEADERS, "content-type": "application/json"}});
        const launchResponse = await deps.launches?.handle(request, pathname);
        if (launchResponse) return new Response(launchResponse.body, {status: launchResponse.status, headers: {...TAURI_CORS_HEADERS, "content-type": "application/json"}});
        if (request.method === "GET" && pathname === "/api/applications") {
          const contexts: ApplicationContext[] = deps.projects.list().flatMap((project) => {
            const worktrees = (["active", "archived"] as const)
              .flatMap((scope) => deps.conversations.listByProject(project.id, scope))
              .flatMap((conversation) => conversation.worktree_paths ?? [])
              .filter((root, index, roots) => roots.indexOf(root) === index)
              .map((root): ApplicationContext => ({
                projectId: project.id,
                projectName: project.name,
                root,
                kind: "worktree",
              }));
            return [{
              projectId: project.id,
              projectName: project.name,
              root: project.path,
              kind: "project" as const,
            }, ...worktrees];
          });
          const patterns = new Map<string, RegExp>();
          const ticketOf = (projectId: string, branch: string) => {
            const known = deps.tickets.findByBranch(projectId, branch);
            if (known) return known;
            if (!patterns.has(projectId)) {
              const source = deps.integrations.listByProject(projectId)
                .find((integration) => integration.branch_pattern)?.branch_pattern ?? DEFAULT_BRANCH_PATTERN;
              patterns.set(projectId, compileBranchPattern(source));
            }
            const key = extractTicketKey(branch, patterns.get(projectId)!);
            return key ? deps.tickets.findByKey(projectId, key) : null;
          };
          return json((deps.runningApplications ?? listRunningApplications)(contexts).map((application) => {
            const ticket = application.branch ? ticketOf(application.projectId, application.branch) : null;
            return { ...application, ticket: ticket ? { key: ticket.key, title: ticket.title, url: ticket.external_url } : null };
          }));
        }

        if (request.method === "GET" && pathname === "/api/search") {
          const query = url.searchParams.get("q") ?? "";
          const projectId = url.searchParams.get("projectId") ?? undefined;
          return json(deps.search.search(query, projectId, 50));
        }

        if (request.method === "GET" && pathname === "/api/memory") {
          return json(deps.memory.list());
        }

        if (request.method === "POST" && pathname === "/api/memory") {
          const body = await readObject(request);
          const path = requiredString(body, "path");
          const content = body.content === undefined ? "" : body.content;
          if (typeof content !== "string") throw new HttpError(400, "contenu mémoire invalide");
          try {
            return json(deps.memory.create(path, content), 201);
          } catch (error) {
            memoryHttpError(error, "création du fichier mémoire impossible");
          }
        }

        const memoryPath = routeId(pathname, /^\/api\/memory\/([^/]+)$/);
        if (request.method === "GET" && memoryPath !== null) {
          try {
            return json(deps.memory.read(memoryPath));
          } catch (error) {
            memoryHttpError(error);
          }
        }
        if (request.method === "PUT" && memoryPath !== null) {
          const body = await readObject(request);
          if (typeof body.content !== "string") throw new HttpError(400, "contenu mémoire invalide");
          try {
            return json(deps.memory.write(memoryPath, body.content));
          } catch (error) {
            memoryHttpError(error);
          }
        }
        if (request.method === "PATCH" && memoryPath !== null) {
          const body = await readObject(request);
          const newPath = requiredString(body, "newPath");
          try {
            return json(deps.memory.rename(memoryPath, newPath));
          } catch (error) {
            memoryHttpError(error, "renommage du fichier mémoire impossible");
          }
        }
        if (request.method === "DELETE" && memoryPath !== null) {
          try {
            deps.memory.delete(memoryPath);
            return empty(204);
          } catch (error) {
            memoryHttpError(error);
          }
        }

        if (request.method === "GET" && pathname === "/api/notifications") {
          const afterRaw = url.searchParams.get("after") ?? "0";
          const after = Number(afterRaw);
          if (!Number.isSafeInteger(after) || after < 0) throw new HttpError(400, "curseur invalide");
          return json(deps.notifications.listAfter(after));
        }

        if (request.method === "POST" && pathname === "/api/notifications") {
          const body = await readObject(request, 4_096);
          const title = requiredString(body, "title");
          const text = optionalTrimmed(body, "body") ?? "";
          const conversationId = optionalTrimmed(body, "conversationId");
          const cliSessionId = optionalTrimmed(body, "cliSessionId");
          const conversation = conversationId
            ? deps.conversations.get(conversationId)
            : cliSessionId ? deps.conversations.findByCliSessionId(cliSessionId) : null;
          if (conversationId && !conversation) throw new HttpError(404, "conversation inconnue");
          return json(deps.notifications.create({
            kind: "external",
            title,
            body: text,
            conversation_id: conversation?.id ?? null,
          }), 201);
        }

        if (request.method === "GET" && pathname === "/api/notifications/cursor") {
          return json({ cursor: deps.notifications.latestId() });
        }

        if (request.method === "GET" && pathname === "/api/projects") {
          return json(deps.projects.list());
        }

        if (request.method === "POST" && pathname === "/api/projects") {
          const body = await readObject(request);
          const name = requiredString(body, "name");
          const path = requiredString(body, "path");
          if (!existsSync(path)) throw new HttpError(400, "path inexistant");
          let project: ReturnType<ProjectStore["create"]>;
          try {
            project = deps.projects.create({ name, path });
          } catch {
            throw new HttpError(409, "projet déjà existant");
          }
          const appFilesystemScope = deps.settings.get<unknown>("filesystemScope");
          if (FILESYSTEM_SCOPES.includes(appFilesystemScope as FilesystemScope)) {
            deps.projects.setFilesystemScope(project.id, appFilesystemScope as FilesystemScope);
            project = deps.projects.get(project.id)!;
          }
          deps.skills.refresh();
          refreshProjectPointers(deps.projects);
          return json(project, 201);
        }

        if (request.method === "GET" && pathname === "/api/skills") {
          const provider = url.searchParams.get("provider");
          if (provider !== null && !isProvider(provider)) {
            throw new HttpError(400, "provider de skill invalide");
          }
          return json(deps.skills.list({
            query: url.searchParams.get("q") ?? undefined,
            provider: (provider as SkillProvider | null) ?? undefined,
            projectId: url.searchParams.get("projectId") ?? undefined,
            favoriteProjectId: url.searchParams.get("favoriteProjectId") ?? undefined,
          }));
        }

        if (request.method === "POST" && pathname === "/api/skills/refresh") {
          return json({ count: deps.skills.refresh() });
        }

        if (request.method === "POST" && pathname === "/api/skills/generate") {
          const body = await readObject(request);
          const projectId = requiredString(body, "projectId");
          if (!deps.projects.get(projectId)) throw new HttpError(404, "projet inconnu");
          const description = requiredString(body, "description");
          if (body.scope !== "project" && body.scope !== "global") {
            throw new HttpError(400, "portée de skill invalide");
          }
          try {
            return json(await deps.skillComposer.compose({
              projectId,
              description,
              scope: body.scope,
            }), 201);
          } catch (error) {
            if (error instanceof SkillAlreadyExistsError) {
              throw new HttpError(409, error.message);
            }
            throw error;
          }
        }

        const skillId = routeId(pathname, /^\/api\/skills\/([^/]+)$/);
        if (request.method === "GET" && skillId !== null) {
          const skill = deps.skills.get(skillId, url.searchParams.get("projectId") ?? undefined);
          if (!skill) throw new HttpError(404, "skill inconnu");
          return json(skill);
        }

        const projectSkillFavorite = pathname.match(
          /^\/api\/projects\/([^/]+)\/skills\/([^/]+)\/favorite$/,
        );
        if (request.method === "PUT" && projectSkillFavorite) {
          let projectId: string;
          let favoriteSkillId: string;
          try {
            projectId = decodeURIComponent(projectSkillFavorite[1] ?? "");
            favoriteSkillId = decodeURIComponent(projectSkillFavorite[2] ?? "");
          } catch {
            throw new HttpError(400, "identifiant invalide");
          }
          const body = await readObject(request);
          if (typeof body.favorite !== "boolean") {
            throw new HttpError(400, "champ favorite invalide");
          }
          if (!deps.skills.setFavorite(projectId, favoriteSkillId, body.favorite)) {
            throw new HttpError(404, "projet ou skill inconnu");
          }
          return empty(204);
        }

        const codeAction = pathname.match(
          /^\/api\/projects\/[^/]+\/code\/(sources|file|conversation)$/,
        )?.[1];
        if (request.method === "GET" && codeAction !== undefined) {
          const codeProjectId = routeId(pathname, /^\/api\/projects\/([^/]+)\/code\/[a-z]+$/)!;
          if (!deps.projects.get(codeProjectId)) throw new HttpError(404, "projet inconnu");
          if (!deps.codeExplorer) throw new HttpError(503, "explorateur de code indisponible");
          const explorer = deps.codeExplorer;
          const source = url.searchParams.get("source");
          const path = url.searchParams.get("path") ?? "";
          try {
            switch (codeAction) {
              case "sources": return json(await explorer.sources(codeProjectId));
              case "file": return json(await explorer.file(codeProjectId, source, path, url.searchParams.get("ref")));
              default: {
                const conversationId = url.searchParams.get("conversationId");
                if (!conversationId) throw new HttpError(400, "conversation manquante");
                return json(await explorer.conversationCommits(codeProjectId, conversationId));
              }
            }
          } catch (error) {
            if (error instanceof CodeExplorerError) throw new HttpError(400, error.message);
            throw error;
          }
        }

        const projectGitDiffId = routeId(
          pathname,
          /^\/api\/projects\/([^/]+)\/git\/diff$/,
        );
        if (request.method === "GET" && projectGitDiffId !== null) {
          if (!deps.projects.get(projectGitDiffId)) {
            throw new HttpError(404, "projet inconnu");
          }
          const base = url.searchParams.get("base");
          const head = url.searchParams.get("head");
          const conversationId = url.searchParams.get("conversationId");
          const conversation = conversationId ? deps.conversations.get(conversationId) : null;
          if (conversationId && (!conversation || conversation.project_id !== projectGitDiffId)) {
            throw new HttpError(404, "conversation inconnue pour ce projet");
          }
          if (!base || !head) throw new HttpError(400, "références Git manquantes");
          try {
            return json(await deps.git.diff(
              projectGitDiffId,
              base,
              head,
              conversation?.worktree_path,
            ));
          } catch (error) {
            if (error instanceof GitProjectError) throw new HttpError(400, error.message);
            throw error;
          }
        }

        const projectGitWorkingTreeDiffId = routeId(
          pathname,
          /^\/api\/projects\/([^/]+)\/git\/working-tree-diff$/,
        );
        if (request.method === "GET" && projectGitWorkingTreeDiffId !== null) {
          if (!deps.projects.get(projectGitWorkingTreeDiffId)) {
            throw new HttpError(404, "projet inconnu");
          }
          const conversationId = url.searchParams.get("conversationId");
          const conversation = conversationId ? deps.conversations.get(conversationId) : null;
          if (conversationId && (!conversation || conversation.project_id !== projectGitWorkingTreeDiffId)) {
            throw new HttpError(404, "conversation inconnue pour ce projet");
          }
          try {
            return json(await deps.git.workingTreeDiff(
              projectGitWorkingTreeDiffId,
              conversation?.worktree_path,
            ));
          } catch (error) {
            if (error instanceof GitProjectError) throw new HttpError(400, error.message);
            throw error;
          }
        }

        const projectGitFileId = routeId(
          pathname,
          /^\/api\/projects\/([^/]+)\/git\/file$/,
        );
        if (request.method === "GET" && projectGitFileId !== null) {
          if (!deps.projects.get(projectGitFileId)) throw new HttpError(404, "projet inconnu");
          const path = url.searchParams.get("path");
          const ref = url.searchParams.get("ref") ?? "worktree";
          const conversationId = url.searchParams.get("conversationId");
          const conversation = conversationId ? deps.conversations.get(conversationId) : null;
          if (conversationId && (!conversation || conversation.project_id !== projectGitFileId)) {
            throw new HttpError(404, "conversation inconnue pour ce projet");
          }
          if (!path) throw new HttpError(400, "chemin de fichier manquant");
          try {
            return json(deps.git.file(
              projectGitFileId,
              path,
              ref,
              conversation?.worktree_path,
            ));
          } catch (error) {
            if (error instanceof GitProjectError) throw new HttpError(400, error.message);
            throw error;
          }
        }

        const reviewRoute = pathname.match(/^\/api\/conversations\/([^/]+)\/review-comments(?:\/(send|[^/]+))?$/);
        if (reviewRoute) {
          if (!deps.reviewComments) throw new HttpError(503, "relecture indisponible");
          const store = deps.reviewComments;
          const conversationId = decodeURIComponent(reviewRoute[1]!);
          if (!deps.conversations.get(conversationId)) throw new HttpError(404, "conversation inconnue");
          const target = reviewRoute[2] ? decodeURIComponent(reviewRoute[2]) : null;
          if (request.method === "GET" && target === null) {
            return json(await Promise.all(store.list(conversationId).map(async (comment) => ({ ...comment, progress: await reviewProgress(comment) }))));
          }
          if (request.method === "POST" && target === "send") {
            const worktrees = [...new Set(store.list(conversationId).filter((comment) => comment.status === "draft").map((comment) => comment.worktree_path))];
            const heads = new Map(await Promise.all(worktrees.map(async (path) => [path, await snapshotOf(path)] as const)));
            return json(store.markSent(conversationId, heads));
          }
          if (request.method === "POST" && target === null) {
            const body = await readObject(request);
            const side = body.side === "old" ? "old" : "new";
            const startLine = Number(body.startLine);
            const endLine = Number(body.endLine ?? body.startLine);
            if (!Number.isInteger(startLine) || startLine < 1 || !Number.isInteger(endLine) || endLine < 1) {
              throw new HttpError(400, "lignes invalides");
            }
            const input: ReviewCommentInput = {
              repositoryLabel: requiredString(body, "repositoryLabel"),
              worktreePath: requiredString(body, "worktreePath"),
              path: requiredString(body, "path"),
              side,
              startLine,
              endLine,
              lineText: typeof body.lineText === "string" ? body.lineText.slice(0, 2_000) : "",
              body: requiredString(body, "body").slice(0, 8_000),
            };
            return json(store.create(conversationId, input), 201);
          }
          const comment = target ? store.get(target) : null;
          if (!comment || comment.conversation_id !== conversationId) throw new HttpError(404, "commentaire inconnu");
          if (request.method === "PATCH") {
            const body = await readObject(request);
            return json(store.updateBody(comment.id, requiredString(body, "body").slice(0, 8_000)));
          }
          if (request.method === "DELETE") {
            store.delete(comment.id);
            return empty(204);
          }
        }

        const changesConversationId = routeId(pathname, /^\/api\/conversations\/([^/]+)\/changes$/);
        if (request.method === "GET" && changesConversationId !== null) {
          const conversation = deps.conversations.get(changesConversationId);
          if (!conversation) throw new HttpError(404, "conversation inconnue");
          const project = deps.projects.get(conversation.project_id);
          if (!project) throw new HttpError(404, "projet inconnu");
          const sources = deps.codeExplorer ? await deps.codeExplorer.sources(project.id).catch(() => []) : [];
          const plan = planEditorWorkspace(project, conversation, sources);
          const work = await conversationWork(deps.codeExplorer, project.id, conversation, plan, sources);
          return json(await conversationChanges(plan, work.commits, work.owned));
        }

        const editorRoute = pathname.match(/^\/api\/conversations\/([^/]+)\/editor(\/citations)?$/);
        if (request.method === "POST" && editorRoute) {
          const conversation = deps.conversations.get(decodeURIComponent(editorRoute[1]!));
          if (!conversation) throw new HttpError(404, "conversation inconnue");
          const project = deps.projects.get(conversation.project_id);
          if (!project) throw new HttpError(404, "projet inconnu");
          const body = await readObject(request);
          const sources = deps.codeExplorer ? await deps.codeExplorer.sources(project.id).catch(() => []) : [];
          const plan = planEditorWorkspace(project, conversation, sources);
          if (editorRoute[2]) {
            const texts = Array.isArray(body.texts) ? body.texts.filter((text): text is string => typeof text === "string").slice(0, 300) : [];
            const touched = touchedFiles(deps.conversations.listEvents(conversation.id)
              .flatMap((event) => event.type === "tool-start" ? [event.input] : []));
            const planned = new Set(plan.folders.map((folder) => folder.path));
            return json(await resolveCitations(texts, plan.folders, conversationCwd(project, conversation), [project.path], touched, {
              worktrees: sources
                .filter((source) => source.ref === null && !planned.has(source.path))
                .map((source) => ({ path: source.path, branch: source.branch, repositoryPath: source.repositoryPath })),
              repositories: [...new Set(sources.map((source) => source.repositoryPath))],
              since: new Date(Date.parse(conversation.created_at) - 86_400_000).toISOString().slice(0, 10),
            }));
          }
          const files = Array.isArray(body.files)
            ? body.files.flatMap((file) => {
              const { path, line } = (file ?? {}) as { path?: unknown; line?: unknown };
              if (typeof path !== "string" || !isAbsolute(path) || !existsSync(path)) return [];
              return [{ path, line: typeof line === "number" && line > 0 ? Math.floor(line) : null }];
            })
            : [];
          const directory = join(deps.instance?.dataDir ?? tmpdir(), "editor-workspaces");
          try {
            const revision = (body.revision ?? null) as { repositoryPath?: unknown; commit?: unknown; path?: unknown; line?: unknown } | null;
            if (revision !== null) {
              const repositoryPath = typeof revision.repositoryPath === "string" ? revision.repositoryPath : "";
              if (!sources.some((source) => source.repositoryPath === repositoryPath)) throw new HttpError(400, "dépôt inconnu pour ce projet");
              const file = await writeRevision(directory, repositoryPath, String(revision.commit ?? ""), String(revision.path ?? ""));
              const line = typeof revision.line === "number" && revision.line > 0 ? Math.floor(revision.line) : null;
              return json({ ...openEditorFiles(plan, [{ path: file, line }], directory), folders: plan.folders, path: file });
            }
            if (body.changed === true) {
              const work = await conversationWork(deps.codeExplorer, project.id, conversation, plan, sources);
              const changed = await changedFiles(plan, work.commits, work.owned);
              const opened = changed.length > 0 && changed.length <= MAX_CHANGED_FILES_OPENED
                ? openEditorFiles(plan, changed, directory)
                : openEditorWorkspace(plan, directory);
              return json({ ...opened, folders: plan.folders, changed: changed.length, openedFiles: changed.length <= MAX_CHANGED_FILES_OPENED ? changed.length : 0 });
            }
            if (files.length > 0) {
              return json({ ...openEditorFiles(plan, files, directory), folders: plan.folders });
            }
            return json({ ...openEditorWorkspace(plan, directory), folders: plan.folders });
          } catch (error) {
            if (error instanceof EditorWorkspaceError) throw new HttpError(503, error.message);
            throw error;
          }
        }

        const projectGitCommitId = routeId(
          pathname,
          /^\/api\/projects\/([^/]+)\/git\/commit$/,
        );
        if (request.method === "POST" && projectGitCommitId !== null) {
          if (!deps.projects.get(projectGitCommitId)) throw new HttpError(404, "projet inconnu");
          const body = await readObject(request);
          const conversationId = requiredString(body, "conversationId");
          const conversation = deps.conversations.get(conversationId);
          if (!conversation || conversation.project_id !== projectGitCommitId) {
            throw new HttpError(404, "conversation inconnue pour ce projet");
          }
          const paths = body.paths;
          if (!Array.isArray(paths) || paths.some((path) => typeof path !== "string")) {
            throw new HttpError(400, "fichiers sélectionnés invalides");
          }
          const message = requiredString(body, "message");
          try {
            return json(deps.git.commit(
              projectGitCommitId,
              conversation.worktree_path,
              paths as string[],
              message,
              conversationId,
            ), 201);
          } catch (error) {
            if (error instanceof GitProjectError) throw new HttpError(409, error.message);
            throw error;
          }
        }

        const projectGitId = routeId(pathname, /^\/api\/projects\/([^/]+)\/git$/);
        if (request.method === "GET" && projectGitId !== null) {
          if (!deps.projects.get(projectGitId)) throw new HttpError(404, "projet inconnu");
          const conversationId = url.searchParams.get("conversationId");
          const conversation = conversationId ? deps.conversations.get(conversationId) : null;
          if (conversationId && (!conversation || conversation.project_id !== projectGitId)) {
            throw new HttpError(404, "conversation inconnue pour ce projet");
          }
          try {
            return json(deps.git.snapshot(projectGitId, conversation?.worktree_path));
          } catch (error) {
            if (error instanceof GitProjectError) throw new HttpError(400, error.message);
            throw error;
          }
        }

        // Worktrees : `GET` liste ceux que la fusion rend jetables, `DELETE`
        // en retire un. La création passe par POST /api/conversations, parce
        // qu'un worktree n'existe que pour porter une conversation.
        const projectWorktreesId = routeId(
          pathname,
          /^\/api\/projects\/([^/]+)\/worktrees$/,
        );
        if (projectWorktreesId !== null) {
          if (!deps.projects.get(projectWorktreesId)) throw new HttpError(404, "projet inconnu");
          try {
            if (request.method === "GET") {
              return json({
                worktrees: deps.git.snapshot(projectWorktreesId).worktrees,
                merged: deps.git.mergedWorktrees(projectWorktreesId),
              });
            }
            if (request.method === "DELETE") {
              const body = await readObject(request);
              deps.git.removeWorktree(projectWorktreesId, requiredString(body, "path"));
              return json({ ok: true });
            }
          } catch (error) {
            if (error instanceof GitProjectError) throw new HttpError(409, error.message);
            throw error;
          }
        }

        const projectIntegrationsId = routeId(
          pathname,
          /^\/api\/projects\/([^/]+)\/integrations$/,
        );
        if (request.method === "GET" && projectIntegrationsId !== null) {
          if (!deps.projects.get(projectIntegrationsId)) throw new HttpError(404, "projet inconnu");
          return json(dashboardPayload(projectIntegrationsId, deps.integrations, deps.tickets, deps.problemStore).integrations);
        }

        const projectIntegrationMatch = pathname.match(
          /^\/api\/projects\/([^/]+)\/integrations\/(clickup|gitlab|github|notion|sentry)$/,
        );
        if (projectIntegrationMatch && (request.method === "PUT" || request.method === "DELETE")) {
          const projectId = decodeURIComponent(projectIntegrationMatch[1]!);
          const type = projectIntegrationMatch[2] as IntegrationType;
          if (!deps.projects.get(projectId)) throw new HttpError(404, "projet inconnu");

          if (request.method === "DELETE") {
            const existing = deps.integrations.find(projectId, type);
            if (existing) { deps.integrationSecrets?.removeIntegration(existing.id); deps.integrations.remove(existing.id); }
            broadcastDashboard(projectId);
            return empty(204);
          }

          const body = await readObject(request);
          const config = body.config;
          if (typeof config !== "object" || config === null || Array.isArray(config)) {
            throw new HttpError(400, "champ config invalide");
          }
          const branchPattern = optionalTrimmed(body, "branchPattern");
          try {
            const saved = deps.integrations.upsert(projectId, type, {
              config: config as Record<string, unknown>,
              branchPattern,
            });
            if (type === "sentry" && deps.integrationSecrets && "token" in body) {
              if (body.token === null || body.token === "") deps.integrationSecrets.remove(saved.id, "token");
              else if (typeof body.token === "string") deps.integrationSecrets.set(saved.id, "token", body.token);
              else throw new HttpError(400, "token Sentry invalide");
            }
            broadcastDashboard(projectId);
            void deps.integrationsRefresher.refreshProject(projectId, { forceSentry: true }).catch(() => {});
            const { snapshot: _snapshot, ...rest } = saved;
            return json(rest);
          } catch (error) {
            throw new HttpError(
              400,
              error instanceof Error
                ? `motif de branche invalide : ${error.message}`
                : "intégration invalide",
            );
          }
        }

        const projectDashboardId = routeId(pathname, /^\/api\/projects\/([^/]+)\/dashboard$/);
        if (request.method === "GET" && projectDashboardId !== null) {
          if (!deps.projects.get(projectDashboardId)) throw new HttpError(404, "projet inconnu");
          return json(dashboardPayload(projectDashboardId, deps.integrations, deps.tickets, deps.problemStore));
        }

        const projectDashboardRefreshId = routeId(
          pathname,
          /^\/api\/projects\/([^/]+)\/dashboard\/refresh$/,
        );
        if (request.method === "POST" && projectDashboardRefreshId !== null) {
          if (!deps.projects.get(projectDashboardRefreshId)) throw new HttpError(404, "projet inconnu");
          void deps.integrationsRefresher.refreshProject(projectDashboardRefreshId, { forceSentry: true }).catch(() => {});
          return empty(202);
        }

        if (request.method === "GET" && pathname === "/api/attention") {
          if (!deps.attention) throw new HttpError(501, "Inbox non câblée");
          deps.attention.synchronizeProblemAxes();
          const projectId = url.searchParams.get("projectId");
          if (projectId && !deps.projects.get(projectId)) throw new HttpError(404, "projet inconnu");
          return json(deps.attention.list(projectId));
        }

        if (request.method === "GET" && pathname === "/api/nudges") {
          return json(deps.nudges?.list() ?? []);
        }

        if (request.method === "POST" && pathname === "/api/nudges/scan") {
          if (!deps.nudges) throw new HttpError(501, "veille non câblée");
          return json({ created: await deps.nudges.scan() });
        }

        if (pathname === "/api/conversation-triage" || pathname.startsWith("/api/conversation-triage/")) {
          const triage = deps.conversationTriage;
          if (!triage) throw new HttpError(501, "tri non câblé");
          const projectId = url.searchParams.get("projectId");
          if (request.method === "GET" && pathname === "/api/conversation-triage") {
            return json(triage.state(projectId));
          }
          if (request.method === "POST" && pathname === "/api/conversation-triage/run") {
            void triage.pass().catch((error) => console.error("[tri] passe impossible", error));
            return json(triage.state(projectId), 202);
          }
          const ids = (value: unknown, field: string): string[] => {
            if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
              throw new HttpError(400, `champ ${field} invalide`);
            }
            return value as string[];
          };
          if (request.method === "POST" && pathname === "/api/conversation-triage/apply") {
            const body = await readObject(request);
            return json(await triage.apply(ids(body.archive, "archive"), ids(body.keep ?? [], "keep")));
          }
          if (request.method === "POST" && pathname === "/api/conversation-triage/restore") {
            const body = await readObject(request);
            return json({ restored: triage.restore(ids(body.conversationIds, "conversationIds")) });
          }
        }

        const nudgeMatch = pathname.match(/^\/api\/nudges\/([^/]+)\/(close|snooze|restore)$/);
        if (request.method === "POST" && nudgeMatch) {
          if (!deps.nudges) throw new HttpError(501, "veille non câblée");
          const nudgeId = decodeURIComponent(nudgeMatch[1]!);
          let changed: boolean;
          if (nudgeMatch[2] === "snooze") {
            const minutes = (await readObject(request)).minutes;
            if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 1 || minutes > 1_440) {
              throw new HttpError(400, "durée de rappel invalide");
            }
            changed = deps.nudges.snooze(nudgeId, minutes);
          } else {
            changed = nudgeMatch[2] === "close" ? deps.nudges.close(nudgeId) : deps.nudges.restore(nudgeId);
          }
          if (!changed) throw new HttpError(404, "notification inconnue");
          return empty(204);
        }

        const acknowledgeAttentionId = routeId(pathname, /^\/api\/attention\/([^/]+)\/acknowledge$/);
        if (request.method === "POST" && acknowledgeAttentionId !== null) {
          if (!deps.attention) throw new HttpError(501, "Inbox non câblée");
          const item = deps.attention.acknowledge(acknowledgeAttentionId);
          if (!item) throw new HttpError(404, "signal inconnu");
          return json(item);
        }

        const projectProblemsId = routeId(pathname, /^\/api\/projects\/([^/]+)\/problems$/);
        if (request.method === "GET" && projectProblemsId !== null) {
          if (!deps.projects.get(projectProblemsId)) throw new HttpError(404, "projet inconnu");
          if (!deps.problemStore) throw new HttpError(501, "problématiques non câblées");
          const status = url.searchParams.get("status") ?? "open";
          if (status !== "open" && status !== "closed" && status !== "all") {
            throw new HttpError(400, "statut de problématique invalide");
          }
          return json(deps.problemStore.listProject(projectProblemsId, status));
        }

        const projectProblemCapturesId = routeId(
          pathname,
          /^\/api\/projects\/([^/]+)\/problem-captures$/,
        );
        if (request.method === "POST" && projectProblemCapturesId !== null) {
          if (!deps.projects.get(projectProblemCapturesId)) throw new HttpError(404, "projet inconnu");
          if (!deps.problems) throw new HttpError(501, "problématiques non câblées");
          const body = await readObject(request);
          try {
            const capture = deps.problems.capture(projectProblemCapturesId, requiredString(body, "text"));
            void deps.problems.processCapture(capture.id);
            return json(capture, 202);
          } catch (error) {
            if (error instanceof HttpError) throw error;
            throw new HttpError(400, error instanceof Error ? error.message : "capture invalide");
          }
        }

        const retryProblemCaptureId = routeId(
          pathname,
          /^\/api\/problem-captures\/([^/]+)\/retry$/,
        );
        if (request.method === "POST" && retryProblemCaptureId !== null) {
          if (!deps.problems) throw new HttpError(501, "problématiques non câblées");
          try {
            return json(deps.problems.retry(retryProblemCaptureId));
          } catch (error) {
            throw new HttpError(409, error instanceof Error ? error.message : "capture non relançable");
          }
        }

        const problemTicketId = routeId(pathname, /^\/api\/problems\/([^/]+)\/ticket$/);
        if (request.method === "PUT" && problemTicketId !== null) {
          if (!deps.problemStore) throw new HttpError(501, "problématiques non câblées");
          const body = await readObject(request);
          const ticketId = body.ticketId;
          if (ticketId !== null && typeof ticketId !== "string") {
            throw new HttpError(400, "ticket invalide");
          }
          try {
            const problem = deps.problemStore.setTicket(problemTicketId, ticketId);
            if (!problem) throw new HttpError(404, "problématique inconnue");
            broadcastDashboard(problem.project_id);
            return json(problem);
          } catch (error) {
            if (error instanceof HttpError) throw error;
            throw new HttpError(400, error instanceof Error ? error.message : "ticket invalide");
          }
        }

        const problemAction = pathname.match(/^\/api\/problems\/([^/]+)\/(close|reopen)$/);
        if (request.method === "POST" && problemAction) {
          if (!deps.problemStore) throw new HttpError(501, "problématiques non câblées");
          const problemId = decodeURIComponent(problemAction[1]!);
          const problem = problemAction[2] === "close"
            ? deps.problemStore.close(problemId)
            : deps.problemStore.reopen(problemId);
          if (!problem) throw new HttpError(404, "problématique inconnue");
          broadcastDashboard(problem.project_id);
          return json(problem);
        }

        const axisRunAction = pathname.match(/^\/api\/problem-axis-runs\/([^/]+)\/(validate|abandon)$/);
        if (request.method === "POST" && axisRunAction) {
          if (!deps.problemAxisRuns || !deps.problemStore) {
            throw new HttpError(501, "cycle de vie des problématiques non câblé");
          }
          const run = deps.problemAxisRuns.get(decodeURIComponent(axisRunAction[1]!));
          if (!run) throw new HttpError(404, "exécution d'axe inconnue");
          const updated = deps.problemAxisRuns.transition(
            run.id,
            axisRunAction[2] === "validate" ? "completed" : "abandoned",
          );
          const problem = deps.problemStore.get(run.problem_id);
          if (problem) broadcastDashboard(problem.project_id);
          return json(updated);
        }

        const deleteProblemId = routeId(pathname, /^\/api\/problems\/([^/]+)$/);
        if (request.method === "DELETE" && deleteProblemId !== null) {
          if (!deps.problemStore) throw new HttpError(501, "problématiques non câblées");
          const problem = deps.problemStore.get(deleteProblemId);
          if (!problem || !deps.problemStore.delete(problem.id)) {
            throw new HttpError(404, "problématique inconnue");
          }
          broadcastDashboard(problem.project_id);
          return empty(204);
        }

        if (request.method === "POST" && pathname === "/api/activity/visibility") {
          const body = await readObject(request);
          if (typeof body.active !== "boolean") throw new HttpError(400, "champ active invalide");
          markFrontendAlive();
          deps.integrationsRefresher.setActive(body.active);
          return empty(204);
        }

        const projectSentryId = routeId(pathname, /^\/api\/projects\/([^/]+)\/sentry$/);
        if (request.method === "GET" && projectSentryId !== null) {
          if (!deps.projects.get(projectSentryId)) throw new HttpError(404, "projet inconnu");
          const integration = deps.integrations.find(projectSentryId, "sentry");
          return json({
            projectId: projectSentryId,
            issues: deps.sentry?.listProject(projectSentryId) ?? [],
            integration: integration
              ? {
                  status: integration.status,
                  lastOkAt: integration.last_ok_at,
                  lastError: integration.last_error,
                  tokenConfigured: Boolean(deps.integrationSecrets?.get(integration.id, "token")),
                }
              : null,
          });
        }
        const projectSentryRefreshId = routeId(pathname, /^\/api\/projects\/([^/]+)\/sentry\/refresh$/);
        if (request.method === "POST" && projectSentryRefreshId !== null) {
          if (!deps.projects.get(projectSentryRefreshId)) throw new HttpError(404, "projet inconnu");
          await deps.integrationsRefresher.refreshProject(projectSentryRefreshId, { forceSentry: true });
          const integration = deps.integrations.find(projectSentryRefreshId, "sentry");
          if (integration && integration.status !== "ok") {
            throw new HttpError(503, integration.last_error ?? `Sentry : ${integration.status}`);
          }
          return json({
            projectId: projectSentryRefreshId,
            issues: deps.sentry?.listProject(projectSentryRefreshId) ?? [],
            integration: integration
              ? {
                  status: integration.status,
                  lastOkAt: integration.last_ok_at,
                  lastError: integration.last_error,
                  tokenConfigured: Boolean(deps.integrationSecrets?.get(integration.id, "token")),
                }
              : null,
          });
        }
        const sentryIssueId = routeId(pathname, /^\/api\/sentry\/issues\/([^/]+)$/);
        if (request.method === "GET" && sentryIssueId !== null) {
          const issue = deps.sentry?.get(sentryIssueId);
          if (!issue) throw new HttpError(404, "issue Sentry inconnue");
          let context: { detail: unknown; events: unknown } | null = null;
          try { context = await deps.integrationsRefresher.sentryIssueContext(issue); } catch {}
          return json(redactSentryValue({ ...issue, ...context, triage: deps.sentry?.triageForIssue(issue.id) }));
        }

        const sentryScoutIssueId = routeId(pathname, /^\/api\/sentry\/issues\/([^/]+)\/scout$/);
        if (request.method === "POST" && sentryScoutIssueId !== null) {
          const issue = deps.sentry?.get(sentryScoutIssueId);
          if (!issue || !deps.sentry) throw new HttpError(404, "issue Sentry inconnue");
          const project = deps.projects.get(issue.project_id);
          if (!project) throw new HttpError(404, "projet inconnu");
          const repositoryPath = sentryRepositoryPath(project.path, issue.payload.project);
          const startPoint = deps.git.preferredStartPoint(project.id, "origin/develop", repositoryPath);
          const existing = deps.sentry.triageForIssue(issue.id);
          if (existing?.conversation_id) {
            const conversation = deps.conversations.get(existing.conversation_id);
            if (conversation?.created_on_branch === startPoint) return json(conversation);
          }
          const launch = projectLaunchConfig(project, "scout");
          let remoteContext: { detail: unknown; events: unknown } | null = null;
          try { remoteContext = await deps.integrationsRefresher.sentryIssueContext(issue); } catch {}
          const payload = redactSentryValue({ ...issue.payload, ...remoteContext });
          const message = `Scout Sentry ${String(issue.payload.shortId ?? issue.sentry_issue_id)} — ${String(issue.payload.title ?? "Erreur")}`;
          const scoutName = `sentry-${String(issue.payload.shortId ?? issue.sentry_issue_id)}`.replace(/[^a-zA-Z0-9._-]/g, "-");
          const worktreePath = deps.git.createDetachedWorktree(project.id, { name: scoutName, startPoint, repositoryPath }).path;
          const conversation = deps.conversations.create({
            projectId: project.id,
            provider: launch.provider,
            model: launch.model,
            presetId: null,
            effort: launch.effort,
            speed: launch.speed,
            permissionMode: null,
            worktreePath,
            createdOnBranch: startPoint,
            originType: "sentry",
            originKey: String(issue.payload.shortId ?? issue.sentry_issue_id),
            firstMessage: message,
          });
          deps.sentry.upsertTriage(issue.id, { status: "running", conversationId: conversation.id });
          const preamble = `Tu es Scout. Analyse cette issue Sentry en lecture seule dans le code du projet. Détermine si elle est réelle et fixable, réelle à investiguer, du bruit, ou incertaine. N'effectue aucune correction. Termine obligatoirement en appelant report_sentry_triage avec ton verdict, un résumé, tes preuves et la proposition de correction.\n\nIssue expurgée :\n${JSON.stringify(payload, null, 2)}`;
          void deps.runner.runTurn(conversation.id, message, [], [], { preamble })
            .catch((error) => {
              deps.sentry?.upsertTriage(issue.id, { status: "error", report: { error: String(error) } });
            });
          return json(conversation, 201);
        }

        if (request.method === "POST" && pathname === "/api/sentry/triages/report") {
          if (!deps.sentry) throw new HttpError(404, "Sentry indisponible");
          const body = await readObject(request);
          const conversationId = requiredTrimmed(body, "conversationId");
          const verdict = requiredTrimmed(body, "verdict");
          if (!["real_fixable", "real_investigate", "noise", "uncertain"].includes(verdict)) {
            throw new HttpError(400, "verdict invalide");
          }
          const triage = deps.sentry.triageForConversation(conversationId);
          if (!triage) throw new HttpError(404, "triage inconnu");
          return json(deps.sentry.upsertTriage(triage.issue_id, {
            status: "done",
            verdict: verdict as "real_fixable" | "real_investigate" | "noise" | "uncertain",
            report: objectValue(body.report),
          }));
        }

        const sentryFixIssueId = routeId(pathname, /^\/api\/sentry\/issues\/([^/]+)\/create-fix$/);
        if (request.method === "POST" && sentryFixIssueId !== null) {
          const body = await readObject(request);
          if (body.confirmed !== true) throw new HttpError(400, "confirmation requise");
          const issue = deps.sentry?.get(sentryFixIssueId);
          const triage = issue ? deps.sentry?.triageForIssue(issue.id) : null;
          if (!issue || !triage) throw new HttpError(404, "triage Sentry inconnu");
          if (triage.verdict !== "real_fixable") throw new HttpError(409, "le Scout n'a pas conclu à une erreur fixable");
          if (triage.correction_conversation_id) {
            const existing = deps.conversations.get(triage.correction_conversation_id);
            if (existing) return json(existing);
          }
          const title = `[Sentry] ${String(issue.payload.title ?? issue.sentry_issue_id)}`;
          const description = [
            `Issue Sentry : ${String(issue.payload.permalink ?? issue.sentry_issue_id)}`,
            `Projet : ${String(issue.payload.project ?? "")}`,
            `Transaction : ${String(issue.payload.transaction ?? issue.payload.culprit ?? "")}`,
            "",
            `Rapport Scout : ${JSON.stringify(triage.report)}`,
          ].join("\n");
          const task = await deps.integrationsRefresher.createClickUpTask(issue.project_id, { name: title, description });
          const ticket = deps.tickets.findByKey(issue.project_id, task.key);
          if (!ticket) throw new HttpError(500, "ticket ClickUp créé mais introuvable");
          const project = deps.projects.get(issue.project_id);
          if (!project) throw new HttpError(404, "projet inconnu");
          const launch = projectLaunchConfig(project, "scout");
          const branch = `issue/${task.key}`;
          const repositoryPath = sentryRepositoryPath(project.path, issue.payload.project);
          const startPoint = deps.git.preferredStartPoint(project.id, "origin/develop", repositoryPath);
          const worktreePath = deps.git.createWorktree(project.id, { branch, startPoint, repositoryPath }).path;
          const message = `Corriger ${task.key} — ${title}`;
          const conversation = deps.conversations.create({
            projectId: project.id,
            provider: launch.provider,
            model: launch.model,
            presetId: null,
            effort: launch.effort,
            speed: launch.speed,
            permissionMode: null,
            worktreePath,
            createdOnBranch: startPoint,
            ticketId: ticket.id,
            originType: "sentry",
            originKey: String(issue.payload.shortId ?? issue.sentry_issue_id),
            firstMessage: message,
          });
          deps.sentry?.upsertTriage(issue.id, {
            status: "done",
            ticketId: ticket.id,
            correctionConversationId: conversation.id,
            report: triage.report,
          });
          const preamble = `Corrige l'erreur validée par Scout dans ce worktree. Ticket ${task.key}. N'ouvre aucune merge request sans confirmation explicite de l'utilisateur.\n\nRapport Scout :\n${JSON.stringify(triage.report, null, 2)}`;
          void deps.runner.runTurn(conversation.id, message, [], [], { preamble })
            .catch((error) => console.error("Échec de la correction Sentry", error));
          return json(conversation, 201);
        }

        const projectLaunchConfigId = routeId(pathname, /^\/api\/projects\/([^/]+)\/launch-config$/);
        if (request.method === "PUT" && projectLaunchConfigId !== null) {
          if (!deps.projects.get(projectLaunchConfigId)) throw new HttpError(404, "projet inconnu");
          const body = await readObject(request);
          const slot = body.slot;
          if (typeof slot !== "string" || !(PROJECT_LAUNCH_SLOTS as readonly string[]).includes(slot)) {
            throw new HttpError(400, "champ slot invalide");
          }
          deps.projects.setLaunchConfig(projectLaunchConfigId, slot as ProjectLaunchSlot, launchConfigOf(body.config));
          return json(deps.projects.get(projectLaunchConfigId));
        }

        const projectFilesystemScopeId = routeId(
          pathname,
          /^\/api\/projects\/([^/]+)\/filesystem-scope$/,
        );
        if (request.method === "PUT" && projectFilesystemScopeId !== null) {
          if (!deps.projects.get(projectFilesystemScopeId)) {
            throw new HttpError(404, "projet inconnu");
          }
          const body = await readObject(request);
          if (!FILESYSTEM_SCOPES.includes(body.scope as FilesystemScope)) {
            throw new HttpError(400, "portée filesystem invalide");
          }
          deps.projects.setFilesystemScope(
            projectFilesystemScopeId,
            body.scope as FilesystemScope,
          );
          return json(deps.projects.get(projectFilesystemScopeId));
        }

        const projectPermissionModeId = routeId(
          pathname,
          /^\/api\/projects\/([^/]+)\/permission-mode$/,
        );
        if (request.method === "PUT" && projectPermissionModeId !== null) {
          if (!deps.projects.get(projectPermissionModeId)) {
            throw new HttpError(404, "projet inconnu");
          }
          const body = await readObject(request);
          const permissionMode = optionalPresetPermissionMode(body);
          if (permissionMode === undefined || permissionMode === null) {
            throw new HttpError(400, "permission_mode manquant");
          }
          deps.projects.setPermissionMode(projectPermissionModeId, permissionMode);
          return json(deps.projects.get(projectPermissionModeId));
        }

        const projectTrunkId = routeId(pathname, /^\/api\/projects\/([^/]+)\/trunk$/);
        if (request.method === "PUT" && projectTrunkId !== null) {
          const project = deps.projects.get(projectTrunkId);
          if (!project) throw new HttpError(404, "projet inconnu");
          const body = await readObject(request);
          const branch = body.branch;
          if (branch !== null && (typeof branch !== "string" || !branch.trim()
            || Bun.spawnSync(["git", "check-ref-format", "--branch", branch], { cwd: projectCwd(project), stdout: "pipe", stderr: "pipe" }).exitCode !== 0)) {
            throw new HttpError(400, "branche principale invalide");
          }
          deps.projects.setTrunkBranch(projectTrunkId, branch as string | null);
          return json(deps.projects.get(projectTrunkId));
        }

        const projectAutoRescanId = routeId(
          pathname,
          /^\/api\/projects\/([^/]+)\/auto-rescan$/,
        );
        if (request.method === "PUT" && projectAutoRescanId !== null) {
          if (!deps.projects.get(projectAutoRescanId)) throw new HttpError(404, "projet inconnu");
          const body = await readObject(request);
          if (typeof body.enabled !== "boolean") {
            throw new HttpError(400, "option de rescan automatique invalide");
          }
          deps.projects.setAutoRescan(projectAutoRescanId, body.enabled);
          return json(deps.projects.get(projectAutoRescanId));
        }

        if (request.method === "PUT" && pathname === "/api/projects/order") {
          const body = await readObject(request);
          const ids = body.ids;
          if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) throw new HttpError(400, "ordre invalide");
          try { deps.projects.reorder(ids); } catch { throw new HttpError(400, "l'ordre doit contenir tous les projets une seule fois"); }
          return json(deps.projects.list());
        }

        const appearanceProjectId = routeId(pathname, /^\/api\/projects\/([^/]+)$/);
        if (request.method === "PATCH" && appearanceProjectId !== null) {
          if (!deps.projects.get(appearanceProjectId)) throw new HttpError(404, "projet inconnu");
          const body = await readObject(request, MAX_PROJECT_ICON_BYTES + 4096);
          const input: ProjectAppearanceInput = {};
          if (body.name !== undefined) {
            if (typeof body.name !== "string") throw new HttpError(400, "nom de projet invalide");
            input.name = body.name;
          }
          if (body.color !== undefined) {
            if (typeof body.color !== "string") throw new HttpError(400, "couleur invalide");
            input.color = body.color;
          }
          if (body.icon !== undefined) {
            if (typeof body.icon !== "string") throw new HttpError(400, "icône invalide");
            input.icon = body.icon;
          }
          if (body.archived !== undefined) {
            if (typeof body.archived !== "boolean") throw new HttpError(400, "archivage invalide");
            input.archived = body.archived;
          }
          if (body.groupId !== undefined) {
            if (body.groupId !== null && typeof body.groupId !== "string") throw new HttpError(400, "groupe invalide");
            if (body.groupId !== null && !deps.projects.group(body.groupId)) throw new HttpError(404, "groupe inconnu");
          }
          try {
            deps.projects.updateAppearance(appearanceProjectId, input);
            if (body.groupId !== undefined) deps.projects.setGroup(appearanceProjectId, body.groupId as string | null);
          }
          catch (error) { throw new HttpError(400, error instanceof Error ? error.message : "modification invalide"); }
          refreshProjectPointers(deps.projects);
          return json(deps.projects.get(appearanceProjectId));
        }

        if (request.method === "GET" && pathname === "/api/project-groups") {
          return json(deps.projects.groups());
        }
        if (request.method === "POST" && pathname === "/api/project-groups") {
          const body = await readObject(request);
          const projectIds = body.projectIds ?? [];
          if (typeof body.name !== "string") throw new HttpError(400, "nom de groupe invalide");
          if (!Array.isArray(projectIds) || projectIds.some((id) => typeof id !== "string" || !deps.projects.get(id))) {
            throw new HttpError(400, "projets du groupe invalides");
          }
          try { return json(deps.projects.createGroup(body.name, projectIds as string[]), 201); }
          catch (error) { throw new HttpError(400, error instanceof Error ? error.message : "groupe invalide"); }
        }
        const projectGroupId = routeId(pathname, /^\/api\/project-groups\/([^/]+)$/);
        if (projectGroupId !== null && (request.method === "PATCH" || request.method === "DELETE")) {
          if (!deps.projects.group(projectGroupId)) throw new HttpError(404, "groupe inconnu");
          if (request.method === "DELETE") {
            deps.projects.removeGroup(projectGroupId);
            return json({ ok: true });
          }
          const body = await readObject(request);
          if (body.name !== undefined && typeof body.name !== "string") throw new HttpError(400, "nom de groupe invalide");
          if (body.color !== undefined && typeof body.color !== "string") throw new HttpError(400, "couleur invalide");
          try { deps.projects.updateGroup(projectGroupId, { name: body.name as string | undefined, color: body.color as string | undefined }); }
          catch (error) { throw new HttpError(400, error instanceof Error ? error.message : "groupe invalide"); }
          return json(deps.projects.group(projectGroupId));
        }

        const projectIconId = routeId(pathname, /^\/api\/projects\/([^/]+)\/icon$/);
        if (request.method === "GET" && projectIconId !== null) {
          const project = deps.projects.get(projectIconId);
          if (!project) throw new HttpError(404, "projet inconnu");
          const headers = { ...TAURI_CORS_HEADERS, "cache-control": "private, max-age=300", "x-content-type-options": "nosniff" };
          const source = url.searchParams.get("source");
          const custom = source === "logo" ? null : deps.projects.customIcon(projectIconId);
          if (custom) return new Response(new Uint8Array(custom.bytes), { headers: { ...headers, "content-type": custom.mimeType } });
          if (source === "custom") throw new HttpError(404, "aucune image");
          const logo = detectProjectLogo(project.path);
          if (!logo) throw new HttpError(404, "aucun logo");
          const cropped = extname(logo).toLowerCase() === ".png" ? await trimmedLogo(logo) : null;
          if (cropped) return new Response(new Uint8Array(cropped), { headers: { ...headers, "content-type": "image/png" } });
          return new Response(Bun.file(logo), {
            headers: { ...headers, "content-type": LOGO_MIME_TYPES[extname(logo).toLowerCase()] ?? "application/octet-stream" },
          });
        }

        const removedProjectId = routeId(pathname, /^\/api\/projects\/([^/]+)$/);
        if (request.method === "DELETE" && removedProjectId !== null) {
          if (!deps.projects.get(removedProjectId)) throw new HttpError(404, "projet inconnu");
          if (deps.conversations.listByProject(removedProjectId).some((conversation) => deps.runner.isRunning(conversation.id))) throw new HttpError(409, "Arrête les agents de ce projet avant de le retirer.");
          deps.projects.remove(removedProjectId);
          refreshProjectPointers(deps.projects);
          return empty(204);
        }

        const projectPinId = routeId(
          pathname,
          /^\/api\/projects\/([^/]+)\/pin$/,
        );
        if (request.method === "POST" && projectPinId !== null) {
          if (!deps.projects.get(projectPinId)) {
            throw new HttpError(404, "projet inconnu");
          }
          const body = await readObject(request);
          deps.projects.setPinned(projectPinId, requiredPinned(body));
          return empty(204);
        }

        const projectConversationsId = routeId(
          pathname,
          /^\/api\/projects\/([^/]+)\/conversations$/,
        );
        if (request.method === "GET" && projectConversationsId !== null) {
          if (!deps.projects.get(projectConversationsId)) {
            throw new HttpError(404, "projet inconnu");
          }
          const scope = url.searchParams.get("scope") ?? "active";
          if (scope !== "active" && scope !== "archived" && scope !== "trash") {
            throw new HttpError(400, "portée de conversations invalide");
          }
          const listed = deps.conversations.listByProject(projectConversationsId, scope);
          return json(listed);
        }

        const aiSearchProjectId = routeId(pathname, /^\/api\/projects\/([^/]+)\/conversations\/ai-search$/);
        if (request.method === "POST" && aiSearchProjectId !== null) {
          if (!deps.projects.get(aiSearchProjectId)) throw new HttpError(404, "projet inconnu");
          if (!deps.semanticSearch) throw new HttpError(503, "recherche IA indisponible");
          const body = await readObject(request);
          const query = optionalTrimmed(body, "query");
          if (query === null) throw new HttpError(400, "champ query requis");
          try {
            return json(await deps.semanticSearch.search(query, aiSearchProjectId));
          } catch (error) {
            if (error instanceof SemanticSearchUnavailable) throw new HttpError(503, error.message);
            throw error;
          }
        }

        if (request.method === "GET" && pathname === "/api/conversations/unread-counts") {
          return json(deps.conversations.unreadCountsByProject());
        }

        if (request.method === "GET" && pathname === "/api/conversation-references") {
          const limit = Number(url.searchParams.get("limit") ?? 20);
          return json(searchConversationReferences(
            deps.conversations.listReferences(),
            url.searchParams.get("q") ?? "",
            Number.isInteger(limit) && limit > 0 ? Math.min(limit, 500) : 20,
          ));
        }

        if (request.method === "GET" && pathname === "/api/conversations/unread") {
          return json(deps.conversations.listUnread());
        }

        if (request.method === "GET" && pathname === "/api/conversations/viewed") {
          const limit = Number(url.searchParams.get("limit") ?? 8);
          return json(deps.conversations.listViewed(Number.isInteger(limit) && limit > 0 ? Math.min(limit, 50) : 8));
        }

        const projectSentMessagesId = routeId(pathname, /^\/api\/projects\/([^/]+)\/sent-messages$/);
        if (request.method === "GET" && projectSentMessagesId !== null) {
          const limit = Number(url.searchParams.get("limit") ?? 50);
          return json(deps.conversations.sentMessagesByProject(
            projectSentMessagesId,
            Number.isInteger(limit) && limit > 0 ? Math.min(limit, 200) : 50,
          ));
        }

        const projectCostsId = routeId(pathname, /^\/api\/projects\/([^/]+)\/costs$/);
        if (request.method === "GET" && projectCostsId !== null) {
          if (!deps.projects.get(projectCostsId)) throw new HttpError(404, "projet inconnu");
          const month = url.searchParams.get("month") ?? new Date().toISOString().slice(0, 7);
          try {
            return json(deps.costs.projectMonth(projectCostsId, month));
          } catch {
            throw new HttpError(400, "mois invalide");
          }
        }

        const projectMcpMeasureId = routeId(
          pathname,
          /^\/api\/projects\/([^/]+)\/mcp-servers\/measure$/,
        );
        if (request.method === "POST" && projectMcpMeasureId !== null) {
          const project = deps.projects.get(projectMcpMeasureId);
          if (!project) throw new HttpError(404, "projet inconnu");
          // Lancer une dizaine de process est lent : le résultat est mis en
          // cache et ne se rejoue que sur demande explicite de l'utilisateur.
          // Les deux providers : un serveur Codex pèse dans la fenêtre autant
          // qu'un serveur Claude, et le nom suffit à les distinguer.
          const weights = await measureMcpServers({
            ...codexServerDefinitions(),
            ...claudeServerDefinitions(project.path),
          });
          const cache = (deps.settings.get<Record<string, unknown>>("mcpWeights")) ?? {};
          for (const weight of weights) cache[weight.name] = weight;
          deps.settings.set("mcpWeights", cache);
          return json(weights);
        }

        const projectProfileId = routeId(
          pathname,
          /^\/api\/projects\/([^/]+)\/context-profile$/,
        );
        if (request.method === "GET" && projectProfileId !== null) {
          const project = deps.projects.get(projectProfileId);
          if (!project) throw new HttpError(404, "projet inconnu");
          let weights = deps.settings.get<Record<string, McpServerWeight>>("mcpWeights") ?? {};
          // Seuls les serveurs effectivement chargés comptent : un serveur
          // décoché ne pèse plus rien dans la fenêtre.
          const loaded = project.mcp_servers
            ?? listMcpServers(project.path).map((server) => server.name);
          // Première consultation : on pèse les serveurs une fois plutôt que
          // d'afficher zéro et d'attendre une action manuelle que rien
          // n'annonce. Les fois suivantes viennent du cache.
          const available = {
            ...codexServerDefinitions(),
            ...claudeServerDefinitions(project.path),
          };
          const pending = unmeasuredMcpServers(loaded, available, weights);
          if (Object.keys(pending).length > 0) {
            const measured = await measureMcpServers(pending);
            weights = { ...weights };
            // Y compris les échecs (`tokens: null`) : sinon ce GET relance la
            // sonde à chaque ouverture, et les npx enfants s'accumulent.
            for (const weight of measured) weights[weight.name] = weight;
            deps.settings.set("mcpWeights", weights);
          }
          const mcpTokens = loaded.reduce(
            (sum, name) => sum + (weights[name]?.tokens ?? 0),
            0,
          );
          return json({
            instructionsTokens: instructionsTokens(project.path),
            mcpTokens,
          });
        }

        const projectMcpVerifyId = routeId(
          pathname,
          /^\/api\/projects\/([^/]+)\/mcp-servers\/verify$/,
        );
        if (request.method === "POST" && projectMcpVerifyId !== null) {
          const project = deps.projects.get(projectMcpVerifyId);
          if (!project) throw new HttpError(404, "projet inconnu");
          // Vérité terrain : deux tours CLI minimaux, avec et sans les serveurs
          // retenus. Coûteux, donc jamais automatique.
          const available = claudeServerDefinitions(project.path);
          const selected = project.mcp_servers === null
            ? available
            : Object.fromEntries(
              project.mcp_servers
                .filter((name) => name in available)
                .map((name) => [name, available[name]]),
            );
          const probe = await verifyMcpContextCost(project.path, selected);
          // `without` est le contexte d'un tour à vide : c'est la charge fixe
          // réelle, que la jauge affichera au lieu de la déduire.
          if (!probe.error) deps.settings.set("contextBaseline", probe.without);
          return json(probe);
        }

        const projectMcpId = routeId(pathname, /^\/api\/projects\/([^/]+)\/mcp-servers$/);
        if (projectMcpId !== null) {
          const project = deps.projects.get(projectMcpId);
          if (!project) throw new HttpError(404, "projet inconnu");
          if (request.method === "GET") {
            // Noms seulement : les fichiers de config contiennent des clés d'API.
            return json({
              servers: listMcpServers(project.path),
              enabled: project.mcp_servers,
              weights: deps.settings.get<Record<string, McpServerWeight>>("mcpWeights") ?? {},
              used: usedMcpServers(deps.conversations.toolNamesByProject(projectMcpId)),
            });
          }
          if (request.method === "PUT") {
            const body = await readObject(request);
            const enabled = body.enabled;
            if (enabled !== null && !Array.isArray(enabled)) {
              throw new HttpError(400, "sélection MCP invalide");
            }
            deps.projects.setMcpServers(
              projectMcpId,
              enabled === null
                ? null
                : enabled.filter((name): name is string => typeof name === "string"),
            );
            return json({
              servers: listMcpServers(project.path),
              enabled: deps.projects.get(projectMcpId)?.mcp_servers ?? null,
              weights: deps.settings.get<Record<string, McpServerWeight>>("mcpWeights") ?? {},
              used: usedMcpServers(deps.conversations.toolNamesByProject(projectMcpId)),
            });
          }
        }

        const projectWorkflowsId = routeId(
          pathname,
          /^\/api\/projects\/([^/]+)\/workflows$/,
        );
        if (request.method === "GET" && projectWorkflowsId !== null) {
          if (!deps.projects.get(projectWorkflowsId)) throw new HttpError(404, "projet inconnu");
          return json(deps.workflows.listByProject(projectWorkflowsId));
        }

        if (request.method === "POST" && pathname === "/api/workflows") {
          const body = await readObject(request);
          const projectId = requiredString(body, "projectId");
          if (!deps.projects.get(projectId)) throw new HttpError(404, "projet inconnu");
          try {
            return json(deps.workflows.create(workflowInput(body, projectId, deps)), 201);
          } catch (error) {
            if (error instanceof HttpError) throw error;
            throw new HttpError(409, "nom de workflow déjà utilisé");
          }
        }

        const workflowRunId = routeId(pathname, /^\/api\/workflows\/([^/]+)\/run$/);
        if (request.method === "POST" && workflowRunId !== null) {
          const workflow = deps.workflows.get(workflowRunId);
          if (!workflow) throw new HttpError(404, "workflow inconnu");
          const preset = workflow.preset_id ? deps.presets.get(workflow.preset_id) : null;
          const config = preset ?? workflow;
          const invocation = `$${workflow.skill_invocation}`;
          const message = workflow.prompt.includes(invocation)
            ? workflow.prompt
            : `${invocation}\n\n${workflow.prompt}`;
          const snapshot = deps.git.snapshot(workflow.project_id);
          const conversation = deps.conversations.create({
            projectId: workflow.project_id,
            provider: config.provider,
            model: config.model,
            presetId: workflow.preset_id,
            effort: config.effort,
            speed: config.speed,
            createdOnBranch: snapshot.currentBranch,
            firstMessage: message,
          });
          void deps.runner.runTurn(conversation.id, message, [])
            .catch((error) => console.error("Échec du workflow", error));
          return json(conversation, 201);
        }

        const workflowId = routeId(pathname, /^\/api\/workflows\/([^/]+)$/);
        if (request.method === "PUT" && workflowId !== null) {
          const workflow = deps.workflows.get(workflowId);
          if (!workflow) throw new HttpError(404, "workflow inconnu");
          const body = await readObject(request);
          try {
            return json(deps.workflows.update(
              workflowId,
              workflowInput(body, workflow.project_id, deps),
            ));
          } catch (error) {
            if (error instanceof HttpError) throw error;
            throw new HttpError(409, "nom de workflow déjà utilisé");
          }
        }

        if (request.method === "DELETE" && workflowId !== null) {
          if (deps.routineStore.countByWorkflow(workflowId) > 0) {
            throw new HttpError(409, "workflow utilisé par une routine");
          }
          if (!deps.workflows.delete(workflowId)) throw new HttpError(404, "workflow inconnu");
          return empty(204);
        }

        if (request.method === "GET" && pathname === "/api/maison/profile") {
          try {
            return json(readMaisonProfile(deps.projects));
          } catch (error) {
            if (error instanceof MaisonNoteError) throw new HttpError(error.status, error.message);
            throw error;
          }
        }

        if (request.method === "POST" && pathname === "/api/maison/notes") {
          const body = await readObject(request);
          const conversation = typeof body.conversationId === "string" ? deps.conversations.get(body.conversationId) : null;
          if (!conversation) throw new HttpError(404, "conversation Pupitre introuvable");
          const maison = deps.projects.maison();
          if (!maison) throw new HttpError(404, "aucune Maison dans Pupitre : le fait n'est pas noté");
          if (conversation.project_id === maison.id) throw new HttpError(409, "conversation de la Maison : écris directement dans son wiki, selon son CLAUDE.md");
          const project = deps.projects.get(conversation.project_id);
          try {
            const file = appendMaisonNote(maison.path, {
              fact: typeof body.fact === "string" ? body.fact : "",
              project: project?.name ?? "projet inconnu",
              conversation: conversation.title,
            });
            return json({ maison: maison.path, file }, 201);
          } catch (error) {
            if (error instanceof MaisonNoteError) throw new HttpError(error.status, error.message);
            throw error;
          }
        }

        if (request.method === "POST" && pathname === "/api/maison/questions") {
          const body = await readObject(request);
          const source = typeof body.conversationId === "string" ? deps.conversations.get(body.conversationId) : null;
          if (!source) throw new HttpError(404, "conversation Pupitre introuvable");
          const maison = deps.projects.maison();
          if (!maison) throw new HttpError(404, "aucune Maison dans Pupitre : pose la question dans ta réponse");
          let prompt: string;
          try {
            prompt = maisonQuestionsPrompt(typeof body.questions === "string" ? body.questions : "", source.title);
          } catch (error) {
            if (error instanceof MaisonNoteError) throw new HttpError(error.status, error.message);
            throw error;
          }
          const conversation = deps.conversations.create({
            projectId: maison.id,
            provider: source.provider,
            model: source.model,
            presetId: source.preset_id,
            effort: source.effort,
            speed: source.speed,
            permissionMode: source.permission_mode,
            createdOnBranch: deps.git.snapshot(maison.id).currentBranch,
            firstMessage: MAISON_QUESTIONS_TITLE,
          });
          void deps.runner.runTurn(conversation.id, prompt, [], [], { kickoff: true })
            .then((outcome) => {
              if (outcome.state !== "done") return;
              deps.notifications.create({
                kind: "external",
                title: "La Maison a des questions",
                body: `Ouvertes par « ${source.title} »`,
                conversation_id: conversation.id,
              });
            })
            .catch((error) => console.error("Échec des questions de la Maison", error));
          return json({ conversationId: conversation.id, maison: maison.path }, 201);
        }

        if (request.method === "POST" && pathname === "/api/todo-inbox") {
          if (!deps.todos) throw new HttpError(503, "Service TODO indisponible");
          const body = await readObject(request);
          const message = typeof body.message === "string" ? body.message.trim() : "";
          if (!message) throw new HttpError(400, "message requis");
          const conversation = typeof body.conversationId === "string" ? deps.conversations.get(body.conversationId) : null;
          const path = typeof body.projectPath === "string" ? body.projectPath.replace(/\/+$/, "") : "";
          const project = conversation
            ? deps.projects.get(conversation.project_id)
            : deps.projects.list().find((p) => path === p.path || path.startsWith(`${p.path}/`));
          if (!project) throw new HttpError(404, "projet Pupitre introuvable");
          const launch = projectLaunchConfig(project, "todo");
          const full = conversation
            ? `${message}\n\nOrigine : conversation « ${conversation.title} » (${conversation.id}). Lis-la avec l'outil Pupitre read_conversation si le contexte manque.`
            : message;
          const ticketKey = conversation?.ticket_id ? deps.tickets.get(conversation.ticket_id)?.key ?? null : null;
          const existing = conversation
            ? deps.todos.store.list(project.id).find((item) => item.status !== "done" && item.origin?.conversationId === conversation.id && item.message === full)
            : undefined;
          if (existing) return json({ id: existing.id, title: existing.title, project: project.name, ticketKey, branch: existing.target_branch, duplicate: true });
          const item = await deps.todos.create(project.id, {
            status: "backlog",
            title: typeof body.title === "string" ? body.title : undefined,
            message: full,
            provider: launch.provider,
            model: launch.model,
            effort: launch.effort,
            speed: launch.speed,
            ...(conversation ? {
              ticketId: conversation.ticket_id,
              targetBranch: await worktreeBranch(conversation.worktree_path),
              origin: { kind: body.origin === "follow-up" ? "follow-up" : "manual", conversationId: conversation.id },
            } : {}),
          });
          return json({ id: item.id, title: item.title, project: project.name, ticketKey, branch: item.target_branch }, 201);
        }

        const todoProjectRoute = pathname.match(/^\/api\/projects\/([^/]+)\/todos(?:\/(queue|reorder|drain))?$/);
        const todoRoute = pathname.match(/^\/api\/todos\/([^/]+)(?:\/(start|complete|reopen|enqueue|link|accept))?$/);
        if (todoProjectRoute || todoRoute) {
          if (!deps.todos) throw new HttpError(503, "Service TODO indisponible");
          try {
            if (todoProjectRoute) {
              const id = decodeURIComponent(todoProjectRoute[1]!);
              const action = todoProjectRoute[2];
              if (!action && request.method === "GET") return json(deps.todos.snapshot(id));
              if (!action && request.method === "POST") return json(await deps.todos.create(id, await readObject(request) as unknown as TodoInput), 201);
              if (action === "queue" && request.method === "POST") {
                const body = await readObject(request);
                if (typeof body.running !== "boolean") throw new HttpError(400, "running doit être booléen");
                return json(deps.todos.setQueue(id, body.running));
              }
              if (action === "reorder" && request.method === "POST") {
                const body = await readObject(request);
                if (!Array.isArray(body.ids) || body.ids.some(id => typeof id !== "string")) throw new HttpError(400, "ids invalide");
                return json(deps.todos.reorder(id, body.ids as string[]));
              }
              if (action === "drain" && request.method === "POST") return json(await deps.todos.drain(id), 202);
            } else if (todoRoute) {
              const id = decodeURIComponent(todoRoute[1]!);
              const action = todoRoute[2];
              if (!action && request.method === "PATCH") return json(await deps.todos.edit(id, await readObject(request)));
              if (!action && request.method === "DELETE") { deps.todos.remove(id); return empty(204); }
              if (action === "start" && request.method === "POST") return json(deps.todos.start(id), 202);
              if (action === "complete" && request.method === "POST") return json(deps.todos.complete(id));
              if (action === "reopen" && request.method === "POST") return json(deps.todos.reopen(id));
              if (action === "enqueue" && request.method === "POST") return json(await deps.todos.enqueue(id));
              if (action === "accept" && request.method === "POST") return json(deps.todos.accept(id));
              if (action === "link" && request.method === "POST") {
                const body = await readObject(request);
                if (typeof body.conversationId !== "string") throw new HttpError(400, "conversationId requis");
                return json(deps.todos.link(id, body.conversationId));
              }
            }
          } catch (error) {
            if (error instanceof TodoError) throw new HttpError(error.status, error.message);
            throw error;
          }
        }

        if (request.method === "GET" && pathname === "/api/routines") {
          const projectId = url.searchParams.get("projectId") ?? undefined;
          if (projectId && !deps.projects.get(projectId)) throw new HttpError(404, "projet inconnu");
          return json(deps.routineStore.list(projectId));
        }

        if (request.method === "POST" && pathname === "/api/routines") {
          const body = await readObject(request);
          const projectId = requiredString(body, "projectId");
          if (!deps.projects.get(projectId)) throw new HttpError(404, "projet inconnu");
          try {
            return json(deps.routineStore.save(routineInput(body, projectId, deps, true)), 201);
          } catch (error) {
            if (error instanceof HttpError) throw error;
            if (error instanceof Error && error.message.includes("cron")) {
              throw new HttpError(400, error.message);
            }
            throw new HttpError(409, "nom de routine déjà utilisé");
          }
        }

        const routineRunsId = routeId(pathname, /^\/api\/routines\/([^/]+)\/runs$/);
        if (request.method === "GET" && routineRunsId !== null) {
          if (!deps.routineStore.get(routineRunsId)) throw new HttpError(404, "routine inconnue");
          return json(deps.routineStore.runs(routineRunsId));
        }

        const routineRunNowId = routeId(pathname, /^\/api\/routines\/([^/]+)\/run$/);
        if (request.method === "POST" && routineRunNowId !== null) {
          const run = deps.routines.runNow(routineRunNowId);
          if (!run) throw new HttpError(404, "routine inconnue");
          return json(run, 201);
        }

        const routineId = routeId(pathname, /^\/api\/routines\/([^/]+)$/);
        if (request.method === "PUT" && routineId !== null) {
          const routine = deps.routineStore.get(routineId);
          if (!routine) throw new HttpError(404, "routine inconnue");
          const body = await readObject(request);
          try {
            return json(deps.routineStore.save(
              routineInput(body, routine.project_id, deps, routine.enabled),
              routine.id,
            ));
          } catch (error) {
            if (error instanceof HttpError) throw error;
            if (error instanceof Error && error.message.includes("cron")) {
              throw new HttpError(400, error.message);
            }
            throw new HttpError(409, "nom de routine déjà utilisé");
          }
        }

        if (request.method === "DELETE" && routineId !== null) {
          if (!deps.routineStore.delete(routineId)) throw new HttpError(404, "routine inconnue");
          return empty(204);
        }

        if (request.method === "GET" && pathname === "/api/presets") {
          return json(deps.presets.list());
        }

        if (request.method === "POST" && pathname === "/api/presets") {
          const body = await readObject(request);
          const input = presetInput(body);
          try {
            return json(deps.presets.create(input), 201);
          } catch {
            throw new HttpError(409, "nom de preset déjà utilisé");
          }
        }

        const presetId = routeId(pathname, /^\/api\/presets\/([^/]+)$/);
        if (request.method === "PUT" && presetId !== null) {
          const body = await readObject(request);
          const input = presetInput(body);
          try {
            const preset = deps.presets.update(presetId, input);
            if (!preset) throw new HttpError(404, "preset inconnu");
            return json(preset);
          } catch (error) {
            if (error instanceof HttpError) throw error;
            throw new HttpError(409, "nom de preset déjà utilisé");
          }
        }

        const restoredPresetId = routeId(pathname, /^\/api\/presets\/([^/]+)\/restore$/);
        if (request.method === "POST" && restoredPresetId !== null) {
          try {
            const preset = deps.presets.restore(restoredPresetId);
            if (!preset) throw new HttpError(404, "preset inconnu");
            return json(preset);
          } catch (error) {
            if (error instanceof HttpError) throw error;
            if (error instanceof Error && error.message === "preset sans valeurs d'origine") {
              throw new HttpError(409, error.message);
            }
            throw new HttpError(409, "nom de preset déjà utilisé");
          }
        }

        if (request.method === "DELETE" && presetId !== null) {
          try {
            if (!deps.presets.delete(presetId)) {
              throw new HttpError(404, "preset inconnu");
            }
            return empty(204);
          } catch (error) {
            if (error instanceof HttpError) throw error;
            throw new HttpError(409, "preset intégré non supprimable");
          }
        }

        if (request.method === "GET" && pathname === "/api/settings") {
          return json(publicSettings(deps));
        }

        if (request.method === "PUT" && pathname === "/api/settings") {
          const body = await readObject(request);
          let updated = false;
          let integrationTokensUpdated = false;
          if ("quotaThresholds" in body) {
            deps.settings.set("quotaThresholds", quotaThresholds(body));
            updated = true;
          }
          if ("longTaskThresholdSeconds" in body) {
            const threshold = body.longTaskThresholdSeconds;
            if (
              typeof threshold !== "number"
              || !Number.isFinite(threshold)
              || !Number.isInteger(threshold)
              || threshold < 10
              || threshold > 86_400
            ) throw new HttpError(400, "seuil de tâche longue invalide");
            deps.settings.set("longTaskThresholdSeconds", threshold);
            updated = true;
          }
          if ("nudgeIntervalMinutes" in body) {
            const interval = body.nudgeIntervalMinutes;
            if (typeof interval !== "number" || !Number.isInteger(interval) || interval < 0 || interval > 240) {
              throw new HttpError(400, "intervalle de veille invalide");
            }
            deps.settings.set("nudgeIntervalMinutes", interval);
            updated = true;
          }
          if ("droppedFilePaths" in body) {
            if (typeof body.droppedFilePaths !== "boolean") throw new HttpError(400, "champ droppedFilePaths invalide");
            deps.settings.set("droppedFilePaths", body.droppedFilePaths);
            updated = true;
          }
          if ("userAvatar" in body) {
            const avatar = body.userAvatar;
            if (avatar !== null && (typeof avatar !== "string" || !/^[\w-]+\.(png|jpe?g|webp|gif|avif)$/iu.test(avatar))) {
              throw new HttpError(400, "photo de profil invalide : png, jpg, webp, gif ou avif");
            }
            if (avatar !== null && !existsSync(deps.media.absolutePath(avatar))) {
              throw new HttpError(400, "photo de profil introuvable");
            }
            deps.settings.set("userAvatar", avatar);
            updated = true;
          }
          if ("activityReportHour" in body) {
            if (typeof body.activityReportHour !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(body.activityReportHour)) {
              throw new HttpError(400, "heure du rapport invalide");
            }
            deps.settings.set("activityReportHour", body.activityReportHour);
            updated = true;
          }
          if ("designLastUrl" in body) {
            // `null` efface la reprise et fait repartir la webview de l'accueil.
            if (body.designLastUrl === null) {
              deps.settings.set("designLastUrl", null);
            } else if (!isResumableDesignUrl(body.designLastUrl)) {
              throw new HttpError(400, "URL Claude Design invalide");
            } else {
              deps.settings.set("designLastUrl", body.designLastUrl);
            }
            updated = true;
          }
          if ("filesystemScope" in body) {
            if (!FILESYSTEM_SCOPES.includes(body.filesystemScope as FilesystemScope)) {
              throw new HttpError(400, "portée filesystem invalide");
            }
            deps.settings.set("filesystemScope", body.filesystemScope);
            updated = true;
          }
          if ("actionFormat" in body) {
            // Normalisé côté serveur : un intitulé vide ou une liste absente
            // retombe sur les défauts au lieu de désactiver la détection.
            deps.settings.set("actionFormat", actionFormat(body.actionFormat));
            updated = true;
          }
          if ("quotaVisibleProviders" in body) {
            const providers = body.quotaVisibleProviders;
            if (
              !Array.isArray(providers)
              || providers.some((provider) => !["claude", "codex", "grok", "reasonix"].includes(provider as string))
            ) throw new HttpError(400, "providers de quota invalides");
            deps.settings.set("quotaVisibleProviders", [...new Set(providers)]);
            updated = true;
          }
          if ("quotaProviderOrder" in body) {
            const order = body.quotaProviderOrder;
            if (
              !Array.isArray(order)
              || order.some((provider) => !["claude", "codex", "grok", "reasonix"].includes(provider as string))
            ) throw new HttpError(400, "ordre des quotas invalide");
            deps.settings.set("quotaProviderOrder", [...new Set(order)]);
            updated = true;
          }
          if ("ticketAuditConfig" in body) {
            const config = body.ticketAuditConfig as Record<string, unknown> | null;
            if (!config || (config.provider !== "codex" && config.provider !== "claude" && config.provider !== "grok")) {
              throw new HttpError(400, "configuration de relecture de ticket invalide");
            }
            deps.settings.set("ticketAuditConfig", launchConfigOf(config));
            updated = true;
          }
          if (INTEGRATION_TOKENS_KEY in body) {
            const tokens = body[INTEGRATION_TOKENS_KEY];
            if (typeof tokens !== "object" || tokens === null || Array.isArray(tokens)) {
              throw new HttpError(400, "integrationTokens invalide");
            }
            const currentTokens = deps.settings.get<Record<string, string>>(INTEGRATION_TOKENS_KEY) ?? {};
            for (const [name, value] of Object.entries(tokens as Record<string, unknown>)) {
              if (name !== "clickup" && name !== "gitlab" && name !== "openai" && name !== "cerebras" && name !== "typesafe" && name !== "gemini" && name !== "brave" && name !== GOOGLE_CALENDAR_TOKEN) {
                throw new HttpError(400, `token ${name} inconnu`);
              }
              if (value === null || value === "") {
                delete currentTokens[name];
              } else if (name === GOOGLE_CALENDAR_TOKEN) {
                const feed = typeof value === "string" ? calendarFeedUrl(value) : null;
                if (!feed) throw new HttpError(400, "adresse iCal Google Agenda invalide");
                currentTokens[name] = feed;
              } else if (typeof value === "string") {
                currentTokens[name] = value;
              } else {
                throw new HttpError(400, `token ${name} invalide`);
              }
            }
            deps.settings.set(INTEGRATION_TOKENS_KEY, currentTokens);
            integrationTokensUpdated = true;
            updated = true;
          }
          if (!updated) throw new HttpError(400, "aucun réglage reconnu");
          if (integrationTokensUpdated) {
            void deps.integrationsRefresher.refreshAll().catch(() => {});
          }
          return json(publicSettings(deps));
        }

        const ticketNotesId = routeId(pathname, /^\/api\/tickets\/([^/]+)\/notes$/);
        if (ticketNotesId !== null && (request.method === "GET" || request.method === "POST")) {
          const ticket = deps.tickets.get(ticketNotesId);
          if (!ticket) throw new HttpError(404, "ticket inconnu");
          if (request.method === "GET") {
            return json(deps.tickets.notesByTicket(ticket.id));
          }
          const body = await readObject(request);
          const note = deps.tickets.addNote(ticket.id, requiredString(body, "body").trim());
          broadcastDashboard(ticket.project_id);
          return json(note, 201);
        }

        const ticketInstructionId = routeId(pathname, /^\/api\/tickets\/([^/]+)\/instruction$/);
        if (request.method === "PUT" && ticketInstructionId !== null) {
          const ticket = deps.tickets.get(ticketInstructionId);
          if (!ticket) throw new HttpError(404, "ticket inconnu");
          const body = await readObject(request);
          const instruction = body.instruction;
          if (typeof instruction !== "string") throw new HttpError(400, "instruction invalide");
          const updated = deps.tickets.setInstruction(ticket.id, instruction);
          broadcastDashboard(ticket.project_id);
          return json(updated);
        }

        const ticketNoteId = routeId(pathname, /^\/api\/ticket-notes\/([^/]+)$/);
        if (request.method === "DELETE" && ticketNoteId !== null) {
          const deleted = deps.tickets.deleteNote(ticketNoteId);
          if (!deleted) throw new HttpError(404, "note inconnue");
          const ticket = deps.tickets.get(deleted.ticket_id);
          if (ticket) broadcastDashboard(ticket.project_id);
          return empty(204);
        }

        if (request.method === "POST" && pathname === "/api/conversations") {
          const body = await readObject(request);
          const projectId = requiredString(body, "projectId");
          const project = deps.projects.get(projectId);
          if (!project) throw new HttpError(404, "projet inconnu");
          const provider = requiredString(body, "provider");
          if (!isProvider(provider)) {
            throw new HttpError(400, "provider invalide");
          }
          const model = requiredString(body, "model");
          const effort = optionalEffort(body, provider);
          const speed = optionalSpeed(body, provider);
          const permissionMode = optionalPresetPermissionMode(body);
          const requestedPresetId = optionalNamedPresetId(body, "presetId");
          const presetId = requestedPresetId ?? inferPresetId({
            provider: provider as Provider,
            model,
            effort,
            speed,
          }, deps);
          if (presetId !== null && !deps.presets.get(presetId)) {
            throw new HttpError(404, "preset inconnu");
          }
          const { message, images, attachments } = messageWithAttachments(body, deps.media);
          const kickoff = body.kickoff === true;
          // Une conversation peut naître sur sa propre branche : Pupitre lui
          // crée alors un worktree, où tous ses agents travailleront (ADR 0001).
          const branch = optionalTrimmed(body, "branch");
          const repositoryPath = optionalTrimmed(body, "repositoryPath");
          const rawWorkspaces = body.workspaces;
          let requestedWorkspaces: Array<{ branch: string; repositoryPath: string }> | null = null;
          if (rawWorkspaces !== undefined) {
            if (!Array.isArray(rawWorkspaces) || rawWorkspaces.length < 1 || rawWorkspaces.length > 8) {
              throw new HttpError(400, "sélection de dépôts invalide");
            }
            requestedWorkspaces = rawWorkspaces.map((raw) => {
              if (typeof raw !== "object" || raw === null) throw new HttpError(400, "dépôt de branche invalide");
              const candidate = raw as Record<string, unknown>;
              if (typeof candidate.branch !== "string" || typeof candidate.repositoryPath !== "string"
                || !candidate.branch.trim() || !candidate.repositoryPath.trim()) {
                throw new HttpError(400, "branche et dépôt requis");
              }
              return { branch: candidate.branch.trim(), repositoryPath: candidate.repositoryPath.trim() };
            });
            if (new Set(requestedWorkspaces.map((item) => item.repositoryPath)).size !== requestedWorkspaces.length) {
              throw new HttpError(400, "un seul worktree par dépôt est permis");
            }
          }
          const ticketId = optionalTrimmed(body, "ticketId");
          const continuedFromId = optionalTrimmed(body, "continuedFrom");
          const continuedFrom = continuedFromId ? deps.conversations.get(continuedFromId) : null;
          if (continuedFromId && (!continuedFrom || continuedFrom.project_id !== projectId)) {
            throw new HttpError(404, "conversation source inconnue");
          }
          const inheritsWorkspace = continuedFrom !== null && branch === null && requestedWorkspaces === null;
          let originType = optionalTrimmed(body, "originType");
          let originKey = optionalTrimmed(body, "originKey");
          if (originType !== null && originType !== "sentry" && originType !== "problem") {
            throw new HttpError(400, "origine invalide");
          }
          const requestedProblemIds = body.problemIds;
          let missionProblems: Problem[] | null = null;
          let missionTitle: string | null = null;
          let missionPlanIndices: Map<string, number[]> | null = null;
          if (requestedProblemIds !== undefined) {
            if (!deps.problemStore || !deps.problemMissions) {
              throw new HttpError(501, "missions de problématiques non câblées");
            }
            if (!Array.isArray(requestedProblemIds)
              || requestedProblemIds.length < 1
              || requestedProblemIds.length > 20
              || requestedProblemIds.some((id) => typeof id !== "string" || !id.trim())) {
              throw new HttpError(400, "liste de problématiques invalide");
            }
            const problemIds = requestedProblemIds.map((id) => String(id).trim());
            if (new Set(problemIds).size !== problemIds.length) {
              throw new HttpError(400, "les problématiques doivent être distinctes");
            }
            missionProblems = problemIds
              .map((id) => deps.problemStore!.get(id))
              .filter((problem): problem is Problem => problem !== null);
            if (missionProblems.length !== problemIds.length
              || missionProblems.some((problem) => problem.project_id !== projectId)) {
              throw new HttpError(404, "problématique inconnue");
            }
            if (missionProblems.some((problem) => problem.status !== "open")) {
              throw new HttpError(409, "une problématique est déjà fermée");
            }
            const requestedPlanIndices = body.problemPlanIndices;
            if (requestedPlanIndices !== undefined) {
              if (typeof requestedPlanIndices !== "object"
                || requestedPlanIndices === null
                || Array.isArray(requestedPlanIndices)) {
                throw new HttpError(400, "axes de problématiques invalides");
              }
              missionPlanIndices = new Map();
              for (const problem of missionProblems) {
                const indices = (requestedPlanIndices as Record<string, unknown>)[problem.id];
                if (indices === undefined) continue;
                if (!Array.isArray(indices)
                  || indices.length === 0
                  || indices.some((index) => !Number.isInteger(index)
                    || Number(index) < 0
                    || Number(index) >= problem.plans.length)
                  || new Set(indices.map(Number)).size !== indices.length) {
                  throw new HttpError(400, "axes de problématiques invalides");
                }
                missionPlanIndices.set(problem.id, indices.map(Number));
              }
            }
            missionTitle = optionalTrimmed(body, "missionTitle") ?? missionProblems[0]!.title;
            originType = "problem";
            originKey = null;
          }
          if (missionProblems === null && originType !== null && originKey === null) {
            throw new HttpError(400, "clé d'origine requise");
          }
          let ticket = ticketId ? deps.tickets.get(ticketId) : null;
          if (ticketId && (!ticket || ticket.project_id !== projectId)) {
            throw new HttpError(404, "ticket inconnu");
          }
          if (!ticket && ticketId === null) {
            ticket = deps.tickets.findUniqueMention(projectId, message);
          }
          let problemPreamble: string | null = null;
          if (missionProblems !== null) {
            const commonTicketId = missionProblems[0]?.ticket_id ?? null;
            ticket = commonTicketId !== null
              && missionProblems.every((problem) => problem.ticket_id === commonTicketId)
              ? deps.tickets.get(commonTicketId)
              : null;
            problemPreamble = missionProblemPreamble(missionProblems, missionTitle!, missionPlanIndices);
          } else if (originType === "problem" && originKey) {
            const problem = deps.problemStore?.getByPublicId(originKey);
            if (!problem || problem.project_id !== projectId) {
              throw new HttpError(404, "problématique inconnue");
            }
            const problemPlanIndex = body.problemPlanIndex;
            if (!Number.isInteger(problemPlanIndex) || Number(problemPlanIndex) < 0) {
              throw new HttpError(400, "proposition de problématique invalide");
            }
            const plan = problem.plans[Number(problemPlanIndex)];
            if (!plan) throw new HttpError(404, "proposition de problématique inconnue");
            ticket = problem.ticket_id ? deps.tickets.get(problem.ticket_id) : null;
            problemPreamble = [
              `# Problématique ${problem.public_id} — ${problem.title}`,
              "",
              "## Contexte",
              problem.context,
              "",
              "## Résolution attendue",
              problem.resolution,
              "",
              "## Conversation proposée",
              `${plan.title}\n\n${plan.instruction}`,
              "",
              "## Convention de commit",
              `Tout commit qui résout cette problématique doit inclure exactement [${problem.public_id}] dans son message.`,
            ].join("\n");
          }
          let effectiveBranch = inheritsWorkspace
            ? null
            : requestedWorkspaces?.[0]?.branch
              ?? branch
              ?? (ticket ? deps.tickets.branchesOf(ticket.id)[0] ?? null : null);
          if (!ticket && effectiveBranch) {
            const patternSource = deps.integrations.listByProject(projectId)
              .find((integration) => integration.branch_pattern)?.branch_pattern ?? null;
            const pattern = patternSource ? compileBranchPattern(patternSource) : null;
            const key = extractTicketKey(effectiveBranch, pattern);
            ticket = key ? deps.tickets.findByKey(projectId, key) : null;
          }
          let worktreePath: string | null = inheritsWorkspace ? continuedFrom.worktree_path : null;
          let worktreePaths: string[] = inheritsWorkspace
            ? continuedFrom.worktree_paths ?? (continuedFrom.worktree_path ? [continuedFrom.worktree_path] : [])
            : [];
          let sentryStartPoint: string | null = null;
          if (requestedWorkspaces !== null) {
            try {
              worktreePaths = deps.git.createWorktrees(projectId, requestedWorkspaces).map((item) => item.path);
              worktreePath = worktreePaths[0] ?? null;
            } catch (error) {
              throw new HttpError(400, error instanceof Error ? error.message : "worktrees impossibles");
            }
          } else if (effectiveBranch !== null) {
            try {
              worktreePath = deps.git.createWorktree(projectId, {
                branch: effectiveBranch,
                repositoryPath: repositoryPath ?? undefined,
              }).path;
              worktreePaths = [worktreePath];
            } catch (error) {
              throw new HttpError(
                400,
                error instanceof Error ? error.message : "worktree impossible",
              );
            }
          }
          if (worktreePath === null && originType === "sentry" && originKey) {
            const sentryIssue = deps.sentry?.listProject(projectId)
              .find((item) => String(item.payload.shortId ?? item.sentry_issue_id) === originKey);
            const repositoryPath = sentryRepositoryPath(project.path, sentryIssue?.payload.project);
            sentryStartPoint = deps.git.preferredStartPoint(projectId, "origin/develop", repositoryPath);
            worktreePath = deps.conversations.listByProject(projectId)
              .find((item) => item.origin_type === "sentry"
                && item.origin_key === originKey
                && item.created_on_branch === sentryStartPoint)?.worktree_path ?? null;
            if (worktreePath === null) {
              const scoutName = `sentry-${originKey}`.replace(/[^a-zA-Z0-9._-]/g, "-");
              worktreePath = deps.git.createDetachedWorktree(projectId, {
                name: scoutName,
                startPoint: sentryStartPoint,
                repositoryPath,
              }).path;
            }
          }
          const snapshot = deps.git.snapshot(projectId);
          let conversation = deps.conversations.create({
            worktreePath,
            worktreePaths,
            projectId,
            provider: provider as Provider,
            model,
            presetId,
            effort,
            speed,
            permissionMode,
            createdOnBranch: inheritsWorkspace
              ? continuedFrom.created_on_branch
              : sentryStartPoint ?? snapshot.currentBranch,
            continuedFrom: continuedFrom?.id ?? null,
            ticketId: ticket?.id ?? null,
            ticketInstruction: ticket?.instruction ?? null,
            originType: originType as "sentry" | "problem" | null,
            originKey,
            firstMessage: (kickoff ? optionalTrimmed(body, "title") : null) ?? (message.trim() || "Image jointe"),
          });
          if (missionProblems !== null) {
            const mission = deps.problemMissions!.create({
              projectId,
              conversationId: conversation.id,
              title: missionTitle!,
              problemIds: missionProblems.map((problem) => problem.id),
            });
            conversation = deps.conversations.setOrigin(
              conversation.id,
              "problem",
              missionProblems.length === 1 ? missionProblems[0]!.public_id : mission.public_id,
            )!;
            if (deps.problemAxisRuns) {
              for (const problem of missionProblems) {
                const selected = missionPlanIndices?.get(problem.id)
                  ?? problem.plans.map((_, index) => index);
                for (const planIndex of selected) {
                  deps.problemAxisRuns.create({
                    problemId: problem.id,
                    planIndex,
                    missionId: mission.id,
                    conversationId: conversation.id,
                  });
                }
              }
            }
          }
          const ticketPreamble = ticket
            ? ticketBriefFor(deps, ticket, conversation.id)
            : Promise.resolve(null);
          const preamble = ticketPreamble.then((brief) =>
            [brief, problemPreamble].filter(Boolean).join("\n\n---\n\n") || null);
          void deps.runner.runTurn(
            conversation.id,
            message,
            images,
            attachments,
            { preamble, ...(ticket ? { preamblePhase: "ticket_context" } : {}), ...(kickoff ? { kickoff } : {}) },
          )
            .catch((error) => console.error("Échec du tour", error));
          return json(conversation, 201);
        }

        const forkConversationId = routeId(pathname, /^\/api\/conversations\/([^/]+)\/fork$/);
        if (forkConversationId !== null && request.method === "POST") {
          const source = deps.conversations.get(forkConversationId);
          if (!source) throw new HttpError(404, "conversation inconnue");
          if (source.provider !== "claude" || !source.cli_session_id) {
            throw new HttpError(400, "/fork demande une conversation Claude déjà commencée");
          }
          const project = deps.projects.get(source.project_id);
          if (!project) throw new HttpError(404, "projet inconnu");
          const { message, images, attachments } = messageWithAttachments(await readObject(request), deps.media);
          const instruction = message.trim();
          if (instruction === "") throw new HttpError(400, "consigne requise après /fork");
          server.timeout(request, 0);
          const worktrees = await forkWorktrees(deps.git, project, source).catch((error: unknown) => {
            if (error instanceof GitProjectError) throw new HttpError(409, `copie du dossier impossible : ${error.message}`);
            throw error;
          });
          const conversation = deps.conversations.create({
            projectId: source.project_id,
            provider: source.provider,
            model: source.model,
            presetId: source.preset_id,
            effort: source.effort,
            speed: source.speed,
            permissionMode: source.permission_mode,
            worktreePath: worktrees[0]?.path ?? source.worktree_path,
            worktreePaths: worktrees.length > 0 ? worktrees.map((item) => item.path) : source.worktree_paths,
            createdOnBranch: worktrees[0]?.branch ?? source.created_on_branch,
            ticketId: source.ticket_id,
            ticketInstruction: source.ticket_instruction,
            originType: source.origin_type,
            originKey: source.origin_key,
            forkSessionId: source.cli_session_id,
            forkPreamble: forkPreamble(project, source, worktrees),
            firstMessage: instruction,
          });
          const record = (id: string, event: AppEvent) =>
            deps.events.broadcast(id, deps.conversations.appendStoredEvent(id, event));
          const branch = worktrees[0]?.branch ?? null;
          const createdAt = new Date().toISOString();
          record(conversation.id, {
            type: "fork-ref", role: "source", conversationId: source.id, label: source.title, branch, createdAt,
          });
          record(source.id, {
            type: "fork-ref", role: "copy", conversationId: conversation.id, label: instruction, branch, createdAt,
          });
          void deps.runner.runTurn(conversation.id, message, images, attachments)
            .catch((error) => console.error("Échec de la copie", error));
          return json({ conversation }, 201);
        }

        const continueConversationId = routeId(pathname, /^\/api\/conversations\/([^/]+)\/continue$/);
        if (continueConversationId !== null && request.method === "POST") {
          const source = deps.conversations.get(continueConversationId);
          if (!source) throw new HttpError(404, "conversation inconnue");
          if (source.handoff_pending) throw new HttpError(409, "passation en cours sur cette conversation");
          const body = await readObject(request);
          const instruction = optionalTrimmed(body, "instruction") || DEFAULT_CONTINUE_INSTRUCTION;
          const { images, attachments } = messageWithAttachments({ ...body, message: instruction }, deps.media);
          if (pendingContinuations.has(source.id)) {
            throw new HttpError(409, "un @continue est déjà en cours sur cette conversation");
          }
          const queued = deps.runner.activity.isBusy(source.id);
          pendingContinuations.add(source.id);
          let released = false;
          const release = () => {
            if (released) return;
            released = true;
            pendingContinuations.delete(source.id);
          };
          void continueInNewConversation(deps, source, { instruction, images, attachments }, (conversation) => {
            release();
            const message = JSON.stringify({
              type: "open-conversation",
              projectId: conversation.project_id,
              conversationId: conversation.id,
              fromConversationId: source.id,
            });
            for (const socket of navigationSockets) socket.send(message);
          })
            .catch((error) => console.error("Échec de @continue", error))
            .finally(release);
          return json({ delivery: queued ? "queued" : "started" }, 202);
        }

        const conversationModelId = routeId(
          pathname,
          /^\/api\/conversations\/([^/]+)\/model$/,
        );
        if (request.method === "PUT" && conversationModelId !== null) {
          const conversation = deps.conversations.get(conversationModelId);
          if (!conversation) throw new HttpError(404, "conversation inconnue");
          if (deps.runner.activity.isBusy(conversationModelId)) {
            throw new HttpError(409, "un tour est déjà en cours");
          }
          const releaseActivity = deps.runner.activity.acquire(
            conversationModelId,
            "model-change",
          );
          try {
            const body = await readObject(request);
            const provider = requiredString(body, "provider");
            if (!isProvider(provider)) {
              throw new HttpError(400, "provider invalide");
            }
            if (provider !== conversation.provider) {
              throw new HttpError(409, "un changement de provider exige une passation");
            }
            const model = requiredString(body, "model");
            const effort = optionalEffort(body, conversation.provider);
            const speed = optionalSpeed(body, conversation.provider);
            const estimatedReingestionTokens = deps.conversations.usageTokens(
              conversationModelId,
            );
            deps.conversations.updateModel(conversationModelId, { model, effort, speed });
            return json({
              conversation: deps.conversations.get(conversationModelId),
              estimatedReingestionTokens,
            });
          } finally {
            releaseActivity();
          }
        }

        const conversationPermissionId = routeId(
          pathname,
          /^\/api\/conversations\/([^/]+)\/permission-mode$/,
        );
        if (request.method === "PUT" && conversationPermissionId !== null) {
          const conversation = deps.conversations.get(conversationPermissionId);
          if (!conversation) throw new HttpError(404, "conversation inconnue");
          if (deps.runner.activity.isBusy(conversationPermissionId)) {
            throw new HttpError(409, "un tour est déjà en cours");
          }
          const body = await readObject(request);
          const permissionMode = optionalPresetPermissionMode(body);
          if (permissionMode === undefined) {
            throw new HttpError(400, "permission_mode manquant");
          }
          return json(deps.conversations.setPermissionMode(conversationPermissionId, permissionMode));
        }

        const conversationRemoteId = routeId(
          pathname,
          /^\/api\/conversations\/([^/]+)\/remote-control$/,
        );
        if (conversationRemoteId !== null && (request.method === "GET" || request.method === "PUT")) {
          const conversation = deps.conversations.get(conversationRemoteId);
          if (!conversation) throw new HttpError(404, "conversation inconnue");
          if (request.method === "GET") return json(deps.runner.remoteControlStatus(conversationRemoteId));
          if (conversation.provider !== "claude") {
            throw new HttpError(400, "seules les conversations Claude se suivent depuis le téléphone");
          }
          const body = await readObject(request);
          if (typeof body.enabled !== "boolean") throw new HttpError(400, "champ enabled invalide");
          return json(await deps.runner.setRemoteControl(conversationRemoteId, body.enabled));
        }

        const sideQuestionId = routeId(pathname, /^\/api\/conversations\/([^/]+)\/side-question$/);
        if (sideQuestionId !== null && request.method === "POST") {
          const conversation = deps.conversations.get(sideQuestionId);
          if (!conversation) throw new HttpError(404, "conversation inconnue");
          if (conversation.provider !== "claude" || !conversation.cli_session_id) {
            throw new HttpError(400, "/btw demande une conversation Claude déjà commencée");
          }
          const body = await readObject(request);
          const question = requiredString(body, "question").trim();
          const questionId = requiredString(body, "questionId");
          const history = deps.conversations.recentSideQuestions(sideQuestionId, SIDE_QUESTION_MEMORY)
            .map((item) => ({ question: item.question, response: item.answer }));
          server.timeout(request, 0);
          let answer: string;
          try {
            answer = await deps.runner.askSideQuestion(sideQuestionId, question, history);
          } catch (error) {
            throw new HttpError(502, error instanceof Error ? error.message : String(error));
          }
          if (!deps.conversations.get(sideQuestionId)) throw new HttpError(404, "conversation inconnue");
          deps.events.broadcast(sideQuestionId, deps.conversations.appendStoredEvent(sideQuestionId, {
            type: "side-question", questionId, question, answer, createdAt: new Date().toISOString(),
            ...(body.duringTurn === true ? { duringTurn: true } : {}),
          }));
          return json({ answer });
        }

        const conversationReadId = routeId(
          pathname,
          /^\/api\/conversations\/([^/]+)\/read$/,
        );
        if (request.method === "POST" && conversationReadId !== null) {
          if (!deps.conversations.get(conversationReadId)) {
            throw new HttpError(404, "conversation inconnue");
          }
          const body = await readObject(request);
          const lastReadTurn = body.lastReadTurn;
          if (lastReadTurn === undefined || lastReadTurn === null) {
            return json(deps.conversations.markRead(conversationReadId));
          }
          if (
            typeof lastReadTurn !== "number"
            || !Number.isInteger(lastReadTurn)
            || lastReadTurn < 0
          ) {
            throw new HttpError(400, "lastReadTurn invalide");
          }
          return json(deps.conversations.markRead(conversationReadId, lastReadTurn));
        }

        const conversationViewedId = routeId(
          pathname,
          /^\/api\/conversations\/([^/]+)\/viewed$/,
        );
        if (request.method === "POST" && conversationViewedId !== null) {
          if (!deps.conversations.get(conversationViewedId)) {
            throw new HttpError(404, "conversation inconnue");
          }
          deps.conversations.markViewed(conversationViewedId);
          return json({ ok: true });
        }

        const conversationDebriefId = routeId(
          pathname,
          /^\/api\/conversations\/([^/]+)\/debrief$/,
        );
        if (request.method === "POST" && conversationDebriefId !== null) {
          if (!deps.conversations.get(conversationDebriefId)) {
            throw new HttpError(404, "conversation inconnue");
          }
          if (deps.runner.activity.isBusy(conversationDebriefId)) {
            throw new HttpError(409, "un tour est déjà en cours");
          }
          try {
            return json(await deps.debriefs.generate(conversationDebriefId), 201);
          } catch (error) {
            if (
              error instanceof DebriefAlreadyRunningError
              || error instanceof NoNewDebriefEventsError
            ) {
              throw new HttpError(409, error.message);
            }
            throw new HttpError(
              502,
              error instanceof Error ? error.message : "échec du débrief",
            );
          }
        }

        const conversationSessionSummaryId = routeId(
          pathname,
          /^\/api\/conversations\/([^/]+)\/session-summary$/,
        );
        if (request.method === "POST" && conversationSessionSummaryId !== null) {
          if (!deps.conversations.get(conversationSessionSummaryId)) {
            throw new HttpError(404, "conversation inconnue");
          }
          if (deps.runner.activity.isBusy(conversationSessionSummaryId)) {
            throw new HttpError(409, "un tour est déjà en cours");
          }
          try {
            const summary = await deps.debriefs.generateSessionSummary(conversationSessionSummaryId);
            return json(summary, 201);
          } catch (error) {
            if (error instanceof NoNewSessionSummaryEventsError) {
              const latest = deps.debriefs.latestSessionSummary(conversationSessionSummaryId);
              if (latest) return json(latest, 200);
            }
            if (
              error instanceof DebriefAlreadyRunningError
              || error instanceof NoNewSessionSummaryEventsError
            ) {
              throw new HttpError(409, error.message);
            }
            throw new HttpError(
              502,
              error instanceof Error ? error.message : "échec du résumé de session",
            );
          }
        }

        const projectChangelogId = routeId(pathname, /^\/api\/projects\/([^/]+)\/changelog$/);
        if (request.method === "GET" && projectChangelogId !== null) {
          return json(requireChangelog(deps).list(projectChangelogId));
        }

        const projectChangelogRefreshId = routeId(
          pathname,
          /^\/api\/projects\/([^/]+)\/changelog\/refresh$/,
        );
        if (request.method === "POST" && projectChangelogRefreshId !== null) {
          return json(requireChangelog(deps).trigger(projectChangelogRefreshId), 202);
        }

        const conversationTestInventoryId = routeId(
          pathname,
          /^\/api\/conversations\/([^/]+)\/test-inventory$/,
        );
        if (request.method === "POST" && conversationTestInventoryId !== null) {
          if (!deps.conversations.get(conversationTestInventoryId)) {
            throw new HttpError(404, "conversation inconnue");
          }
          try {
            return json(await deps.testers.inventory(conversationTestInventoryId), 201);
          } catch (error) {
            if (error instanceof TesterBusyError) throw new HttpError(409, error.message);
            throw new HttpError(
              502,
              error instanceof Error ? error.message : "échec de l'inventaire de test",
            );
          }
        }

        const testInventoryId = routeId(pathname, /^\/api\/test-inventories\/([^/]+)$/);
        if (request.method === "GET" && testInventoryId !== null) {
          const inventory = deps.testers.getInventory(testInventoryId);
          if (!inventory) throw new HttpError(404, "inventaire de test inconnu");
          return json(inventory);
        }

        const testScopeRunId = routeId(pathname, /^\/api\/test-scopes\/([^/]+)\/run$/);
        if (request.method === "POST" && testScopeRunId !== null) {
          const scope = deps.testers.getScope(testScopeRunId);
          if (!scope) throw new HttpError(404, "scope de test inconnu");
          const inventory = deps.testers.getInventory(scope.inventory_id)!;
          if (deps.runner.activity.isBusy(inventory.conversation_id)) {
            throw new HttpError(409, "une opération est déjà en cours sur cette conversation");
          }
          try {
            return json(deps.testers.startScope(testScopeRunId), 202);
          } catch (error) {
            if (error instanceof TestScopeAlreadyRunningError || error instanceof TesterBusyError) {
              throw new HttpError(409, error.message);
            }
            if (error instanceof SubtaskLimitError) throw new HttpError(429, error.message);
            throw error;
          }
        }

        const conversationDebriefsId = routeId(
          pathname,
          /^\/api\/conversations\/([^/]+)\/debriefs$/,
        );
        const conversationBriefId = routeId(
          pathname,
          /^\/api\/conversations\/([^/]+)\/brief$/,
        );
        if (request.method === "GET" && conversationBriefId !== null) {
          const conversation = deps.conversations.get(conversationBriefId);
          if (!conversation) throw new HttpError(404, "conversation inconnue");
          const sourceId = url.searchParams.get("source");
          if (sourceId !== null) {
            const source = deps.conversations.get(sourceId);
            if (!source) throw new HttpError(404, "conversation source inconnue");
            if (
              source.id === conversation.id
              || source.project_id !== conversation.project_id
              || source.ticket_id === null
              || source.ticket_id !== conversation.ticket_id
            ) {
              throw new HttpError(403, "conversation sœur inaccessible");
            }
          }
          const exchanges = deps.conversations.listEvents(conversation.id)
            .flatMap<Array<{ role: "user" | "assistant"; text: string }>>((event) => {
              if (event.type === "user-message") {
                return [{ role: "user" as const, text: event.text.slice(0, 2_000) }];
              }
              if (event.type === "text-final") {
                return [{ role: "assistant" as const, text: event.text.slice(0, 2_000) }];
              }
              return [];
            })
            .slice(-12);
          return json({
            id: conversation.id,
            title: conversation.title,
            summary: conversation.summary,
            provider: conversation.provider,
            updated_at: conversation.updated_at,
            debrief: deps.debriefs.latest(conversation.id)?.content_md ?? null,
            exchanges,
          });
        }
        if (request.method === "GET" && conversationDebriefsId !== null) {
          if (!deps.conversations.get(conversationDebriefsId)) {
            throw new HttpError(404, "conversation inconnue");
          }
          return json(deps.debriefs.listByConversation(conversationDebriefsId));
        }

        const debriefId = routeId(pathname, /^\/api\/debriefs\/([^/]+)$/);
        if (request.method === "GET" && debriefId !== null) {
          const debrief = deps.debriefs.get(debriefId);
          if (!debrief) throw new HttpError(404, "débrief inconnu");
          return json(debrief);
        }

        const conversationDiscussionDocumentId = routeId(
          pathname,
          /^\/api\/conversations\/([^/]+)\/discussion-document$/,
        );
        if (request.method === "GET" && conversationDiscussionDocumentId !== null) {
          const source = deps.conversations.get(conversationDiscussionDocumentId);
          if (!source) throw new HttpError(404, "conversation inconnue");
          const contentMd = discussionDocument(
            source.title,
            source.ticket_instruction,
            deps.conversations.listEvents(source.id),
          );
          if (Buffer.byteLength(contentMd, "utf8") > MAX_DISCUSSION_DOCUMENT_BYTES) {
            throw new HttpError(413, "discussion trop volumineuse pour être exportée");
          }
          return json({
            filename: `discussion-${safeFilename(source.title)}.md`,
            contentMd,
            createdAt: new Date().toISOString(),
          });
        }

        const conversationHandoffDocumentId = routeId(
          pathname,
          /^\/api\/conversations\/([^/]+)\/handoff-document$/,
        );
        if (request.method === "POST" && conversationHandoffDocumentId !== null) {
          const source = deps.conversations.get(conversationHandoffDocumentId);
          if (!source) throw new HttpError(404, "conversation inconnue");
          if (deps.runner.activity.isBusy(source.id)) {
            throw new HttpError(409, "un tour est déjà en cours");
          }
          try {
            return await deps.debriefs.withHandoff(source.id, async (artifact) => {
              const stamp = new Date().toISOString().replace(/[:.]/g, "-");
              return json({
                debriefId: artifact.latest.id,
                filename: `handoff-${safeFilename(source.title)}-${stamp}.md`,
                contentMd: handoffDocument(source.title, artifact.contentMd),
                createdAt: new Date().toISOString(),
              }, 201);
            });
          } catch (error) {
            if (error instanceof DebriefAlreadyRunningError) {
              throw new HttpError(409, error.message);
            }
            throw new HttpError(
              502,
              error instanceof Error ? error.message : "échec du document de handoff",
            );
          }
        }

        const conversationHandoffId = routeId(
          pathname,
          /^\/api\/conversations\/([^/]+)\/handoff$/,
        );
        if (request.method === "POST" && conversationHandoffId !== null) {
          const source = deps.conversations.get(conversationHandoffId);
          if (!source) throw new HttpError(404, "conversation inconnue");
          if (deps.runner.activity.isBusy(source.id)) {
            throw new HttpError(409, "un tour est déjà en cours");
          }
          const body = await readObject(request);
          const provider = requiredString(body, "provider");
          if (!isProvider(provider)) {
            throw new HttpError(400, "provider invalide");
          }
          if (provider === source.provider) {
            throw new HttpError(409, "la passation exige un autre provider");
          }
          const model = requiredString(body, "model");
          const effort = optionalEffort(body, provider);
          const speed = optionalSpeed(body, provider);
          try {
            return await deps.debriefs.withHandoff(source.id, async (artifact) => {
              return json(await createContinuationFromHandoff(
                deps,
                source,
                { provider, model, effort, speed },
                artifact,
              ), 201);
            });
          } catch (error) {
            if (error instanceof DebriefAlreadyRunningError) {
              throw new HttpError(409, error.message);
            }
            throw new HttpError(
              502,
              error instanceof Error ? error.message : "échec du débrief de passation",
            );
          }
        }

        const messageConversationId = routeId(
          pathname,
          /^\/api\/conversations\/([^/]+)\/messages$/,
        );
        if (request.method === "POST" && messageConversationId !== null) {
          const target = deps.conversations.get(messageConversationId);
          if (!target) {
            throw new HttpError(404, "conversation inconnue");
          }
          // Une continuation dont la passation n'est pas finalisée peut encore
          // être supprimée par le nettoyage : y écrire perdrait le tour.
          if (target.handoff_pending) {
            throw new HttpError(409, "passation en cours sur cette conversation");
          }
          const body = await readObject(request);
          const { message, images, attachments } = messageWithAttachments(body, deps.media);
          const sourceCallId = typeof body.sourceCallId === "string" ? body.sourceCallId : null;
          if (sourceCallId) deps.voiceDiffere?.validateMessageSource(sourceCallId, messageConversationId);
          const reportedEventId = sourceCallId ? deps.conversations.latestStatus(messageConversationId)?.id ?? 0 : 0;
          const trackVoiceMessage = () => {
            if (sourceCallId) deps.voiceDiffere?.messageSent(sourceCallId, messageConversationId, reportedEventId);
          };
          if (deps.runner.isRunning(messageConversationId)) {
            let steered: boolean;
            try {
              steered = await deps.runner.steerTurn(
                messageConversationId,
                message,
                images,
                attachments,
              );
            } catch (error) {
              throw new HttpError(
                409,
                error instanceof Error ? error.message : "orientation du tour impossible",
              );
            }
            if (steered) {
              trackVoiceMessage();
              return json({ delivery: "steered" }, 202);
            }
          }
          if (deps.runner.activity.isBusy(messageConversationId)) {
            throw new HttpError(409, "un tour est déjà en cours");
          }
          deps.voiceDiffere?.written(messageConversationId);
          void deps.runner.runTurn(messageConversationId, message, images, attachments)
            .catch((error) => console.error("Échec du tour", error));
          trackVoiceMessage();
          return json({ delivery: "started" }, 202);
        }

        const cancelConversationId = routeId(
          pathname,
          /^\/api\/conversations\/([^/]+)\/cancel$/,
        );
        if (request.method === "POST" && cancelConversationId !== null) {
          if (!deps.conversations.get(cancelConversationId)) {
            throw new HttpError(404, "conversation inconnue");
          }
          // Annulation en cascade : le tour parent ET ses sous-tâches en vol.
          // Les sub-agents tournent en parallèle du parent (ils ne prennent pas
          // son verrou) ; ne tuer que le parent les laisserait continuer sans
          // personne pour lire leur résultat.
          const [cancelledTurn, cancelledSubtasks] = await Promise.all([
            deps.runner.cancelTurn(cancelConversationId),
            deps.subtasks.cancelByConversation(cancelConversationId),
          ]);
          if (!cancelledTurn && cancelledSubtasks === 0) {
            throw new HttpError(409, "aucun tour en cours");
          }
          return empty(202);
        }

        const conversationPinId = routeId(
          pathname,
          /^\/api\/conversations\/([^/]+)\/pin$/,
        );
        if (request.method === "POST" && conversationPinId !== null) {
          if (!deps.conversations.get(conversationPinId)) {
            throw new HttpError(404, "conversation inconnue");
          }
          const body = await readObject(request);
          deps.conversations.setPinned(conversationPinId, requiredPinned(body));
          return empty(204);
        }

        const conversationRenameId = routeId(
          pathname,
          /^\/api\/conversations\/([^/]+)\/rename$/,
        );
        if (request.method === "POST" && conversationRenameId !== null) {
          if (!deps.conversations.get(conversationRenameId)) {
            throw new HttpError(404, "conversation inconnue");
          }
          const body = await readObject(request);
          const title = requiredString(body, "title");
          return json(deps.conversations.rename(conversationRenameId, title));
        }

        const conversationArchiveId = routeId(
          pathname,
          /^\/api\/conversations\/([^/]+)\/archive$/,
        );
        if (request.method === "POST" && conversationArchiveId !== null) {
          if (!deps.conversations.get(conversationArchiveId)) {
            throw new HttpError(404, "conversation inconnue");
          }
          const body = await readObject(request);
          if (typeof body.archived !== "boolean") {
            throw new HttpError(400, "champ archived invalide");
          }
          if (body.archived) deps.runner.retireConversation(conversationArchiveId);
          return json(deps.conversations.setArchived(conversationArchiveId, body.archived));
        }

        // Vider la corbeille : suppression définitive, donc sur sa propre route
        // plutôt qu'en effet de bord d'une autre.
        if (request.method === "POST" && pathname === "/api/conversations/trash/purge") {
          return json({ purged: deps.conversations.purgeTrashed() });
        }

        const conversationTrashId = routeId(
          pathname,
          /^\/api\/conversations\/([^/]+)\/trash$/,
        );
        if (request.method === "POST" && conversationTrashId !== null) {
          if (!deps.conversations.get(conversationTrashId)) {
            throw new HttpError(404, "conversation inconnue");
          }
          const body = await readObject(request);
          if (typeof body.deleted !== "boolean") {
            throw new HttpError(400, "champ deleted invalide");
          }
          if (body.deleted) deps.runner.retireConversation(conversationTrashId);
          const updated = deps.conversations.setDeleted(conversationTrashId, body.deleted);
          return json(updated);
        }

        const conversationEventsId = routeId(
          pathname,
          /^\/api\/conversations\/([^/]+)\/events$/,
        );
        if (request.method === "GET" && conversationEventsId !== null) {
          if (!deps.conversations.get(conversationEventsId)) {
            throw new HttpError(404, "conversation inconnue");
          }
          const limit = url.searchParams.get("limit");
          if (limit !== null) {
            const parsedLimit = Number.parseInt(limit, 10);
            const beforeValue = url.searchParams.get("before");
            const before = beforeValue === null ? null : Number.parseInt(beforeValue, 10);
            if (!Number.isInteger(parsedLimit) || parsedLimit < 50 || parsedLimit > 1_000
              || (beforeValue !== null && (!Number.isInteger(before) || before! <= 0))) {
              throw new HttpError(400, "pagination invalide");
            }
            return json(deps.conversations.listReplayEventPage(conversationEventsId, before, parsedLimit, true));
          }
          return json(deps.conversations.listReplayEvents(conversationEventsId, true));
        }

        const conversationOutcomeId = routeId(
          pathname,
          /^\/api\/conversations\/([^/]+)\/outcome$/,
        );
        if (request.method === "GET" && conversationOutcomeId !== null) {
          if (!deps.conversations.get(conversationOutcomeId)) {
            throw new HttpError(404, "conversation inconnue");
          }
          const status = deps.conversations.latestStatus(conversationOutcomeId);
          if (!status) return json({ state: null, error: null });
          // Les adapters signalent l'annulation par un statut error « annulé ».
          const cancelled = status.state === "error" && status.error === "annulé";
          return json({ state: cancelled ? "cancelled" : status.state, error: cancelled ? null : status.error ?? null });
        }

        const conversationDiffId = routeId(
          pathname,
          /^\/api\/conversations\/([^/]+)\/diff$/,
        );
        if (request.method === "GET" && conversationDiffId !== null) {
          if (!deps.conversations.get(conversationDiffId)) {
            throw new HttpError(404, "conversation inconnue");
          }
          const conversation = deps.conversations.get(conversationDiffId)!;
          return json(await deps.git.workingTreeDiff(conversation.project_id, conversation.worktree_path));
        }

        const conversationPushesId = routeId(
          pathname,
          /^\/api\/conversations\/([^/]+)\/pushes$/,
        );
        if (request.method === "GET" && conversationPushesId !== null) {
          const conversation = deps.conversations.get(conversationPushesId);
          if (!conversation) throw new HttpError(404, "conversation inconnue");
          return json(deps.git.conversationPushes(
            conversation.project_id,
            conversation.id,
            conversation.worktree_path,
          ));
        }

        const conversationPushAck = routePair(
          pathname,
          /^\/api\/conversations\/([^/]+)\/pushes\/([^/]+)\/ack$/,
        );
        if (request.method === "POST" && conversationPushAck !== null) {
          const [conversationId, sha] = conversationPushAck;
          const conversation = deps.conversations.get(conversationId);
          if (!conversation) throw new HttpError(404, "conversation inconnue");
          try {
            deps.git.acknowledgeConversationPush(conversation.project_id, conversation.id, sha);
          } catch (error) {
            if (error instanceof Error && error.message.includes("push inconnu")) {
              throw new HttpError(404, error.message);
            }
            throw error;
          }
          return json({ ok: true });
        }

        const codeExcerptConversationId = routeId(pathname, /^\/api\/conversations\/([^/]+)\/code-excerpts$/);
        if (request.method === "POST" && codeExcerptConversationId !== null) {
          const conversation = deps.conversations.get(codeExcerptConversationId);
          if (!conversation) throw new HttpError(404, "conversation inconnue");
          const project = deps.projects.get(conversation.project_id);
          if (!project) throw new HttpError(404, "projet inconnu");
          const input = await readObject(request);
          const sources = deps.codeExplorer ? await deps.codeExplorer.sources(project.id).catch(() => []) : [];
          const worktrees = planEditorWorkspace(project, conversation, sources).folders
            .flatMap((folder) => folder.location === undefined || folder.location === null ? [] : [{ name: folder.name, path: folder.path, location: folder.location || null }]);
          try {
            const excerpt = await readCodeExcerpt(conversationCwd(project, conversation), input, worktrees);
            const event = deps.conversations.appendStoredEvent(conversation.id, excerpt);
            deps.events.broadcast(conversation.id, event);
            return json({ excerptId: excerpt.excerptId, path: excerpt.path, startLine: excerpt.startLine, endLine: excerpt.endLine }, 201);
          } catch (error) {
            if (error instanceof CodeExcerptError) throw new HttpError(400, error.message);
            throw error;
          }
        }

        const conversationHtmlDocumentsId = routeId(
          pathname,
          /^\/api\/conversations\/([^/]+)\/(?:html-documents|documents)$/,
        );
        if (request.method === "POST" && conversationHtmlDocumentsId !== null) {
          if (!deps.htmlDocuments) throw new HttpError(501, "documents non câblés");
          const body = await readObject(request);
          if (typeof body.deleteSource !== "undefined" && typeof body.deleteSource !== "boolean") {
            throw new HttpError(400, "champ deleteSource invalide");
          }
          if (body.summary !== undefined && body.summary !== null && typeof body.summary !== "string") {
            throw new HttpError(400, "champ summary invalide");
          }
          try {
            return json(await deps.htmlDocuments.publish(conversationHtmlDocumentsId, {
              path: requiredString(body, "path"),
              title: requiredString(body, "title"),
              summary: typeof body.summary === "string" ? body.summary : null,
              deleteSource: body.deleteSource === true,
            }), 201);
          } catch (error) {
            htmlDocumentHttpError(error);
          }
        }

        if (request.method === "GET" && pathname === "/api/shared-files") {
          if (!deps.sharedFiles) throw new HttpError(501, "fichiers partagés non câblés");
          const projectId = url.searchParams.get("projectId");
          if (!projectId) throw new HttpError(400, "projectId requis");
          return json(deps.sharedFiles.list(projectId, url.searchParams.get("conversationId") ?? undefined));
        }

        if (request.method === "GET" && pathname === "/api/documents") {
          if (!deps.htmlDocuments) throw new HttpError(501, "documents non câblés");
          const kind = url.searchParams.get("kind");
          const state = url.searchParams.get("state");
          if (kind !== null && !["html", "pdf", "csv", "tsv", "xlsx", "docx", "markdown", "text", "json"].includes(kind)) throw new HttpError(400, "kind invalide");
          if (state !== null && !["active", "retained", "available"].includes(state)) throw new HttpError(400, "state invalide");
          return json(await deps.htmlDocuments.list({
            projectId: url.searchParams.get("projectId") ?? undefined,
            conversationId: url.searchParams.get("conversationId") ?? undefined,
            query: url.searchParams.get("q") ?? undefined,
            kind: (kind ?? undefined) as import("./html-documents").DocumentKind | undefined,
            state: (state ?? undefined) as "active" | "retained" | "available" | undefined,
          }));
        }

        const htmlDocumentViewTokenId = routeId(
          pathname,
          /^\/api\/(?:html-documents|documents)\/([^/]+)\/view-token$/,
        );
        if (request.method === "POST" && htmlDocumentViewTokenId !== null) {
          if (!deps.htmlDocuments) throw new HttpError(501, "documents HTML non câblés");
          try {
            return json(deps.htmlDocuments.issueViewToken(htmlDocumentViewTokenId), 201);
          } catch (error) {
            htmlDocumentHttpError(error);
          }
        }

        const htmlDocumentRetainId = routeId(
          pathname,
          /^\/api\/(?:html-documents|documents)\/([^/]+)\/retain$/,
        );
        if (request.method === "POST" && htmlDocumentRetainId !== null) {
          if (!deps.htmlDocuments) throw new HttpError(501, "documents HTML non câblés");
          try {
            return json(deps.htmlDocuments.retain(htmlDocumentRetainId));
          } catch (error) {
            htmlDocumentHttpError(error);
          }
        }

        const documentThumbnailId = routeId(
          pathname,
          /^\/api\/documents\/([^/]+)\/thumbnail$/,
        );
        if (request.method === "GET" && documentThumbnailId !== null) {
          if (!deps.htmlDocuments) throw new HttpError(501, "documents non câblés");
          try {
            const thumbnail = deps.htmlDocuments.thumbnail(documentThumbnailId);
            const file = Bun.file(thumbnail.path);
            if (!(await file.exists())) throw new HttpError(410, "miniature indisponible");
            return new Response(file, {
              headers: {
                ...TAURI_CORS_HEADERS,
                "content-type": thumbnail.mimeType,
                "cache-control": "private, max-age=86400",
                "x-content-type-options": "nosniff",
              },
            });
          } catch (error) {
            if (error instanceof HttpError) throw error;
            htmlDocumentHttpError(error);
          }
        }

        const documentExportId = routeId(
          pathname,
          /^\/api\/documents\/([^/]+)\/export$/,
        );
        if (request.method === "POST" && documentExportId !== null) {
          if (!deps.htmlDocuments) throw new HttpError(501, "documents non câblés");
          const body = await readObject(request);
          try {
            return json(deps.htmlDocuments.exportTo(
              documentExportId,
              requiredString(body, "path"),
            ));
          } catch (error) {
            htmlDocumentHttpError(error);
          }
        }

        const documentOpenId = routeId(pathname, /^\/api\/documents\/([^/]+)\/open$/);
        if (request.method === "POST" && documentOpenId !== null) {
          if (!deps.htmlDocuments) throw new HttpError(501, "documents non câblés");
          try {
            deps.htmlDocuments.openExternal(documentOpenId);
            return json({ ok: true });
          } catch (error) { htmlDocumentHttpError(error); }
        }

        const htmlDocumentContentId = routeId(
          pathname,
          /^\/api\/(?:html-documents|documents)\/([^/]+)\/content$/,
        );
        if (request.method === "GET" && htmlDocumentContentId !== null) {
          if (!deps.htmlDocuments) throw new HttpError(501, "documents HTML non câblés");
          try {
            const content = deps.htmlDocuments.content(
              htmlDocumentContentId,
              url.searchParams.get("token") ?? "",
            );
            const file = Bun.file(content.path);
            if (!(await file.exists())) throw new HttpError(410, "contenu indisponible");
            const embedded = content.kind === "html" && url.searchParams.get("embed") === "1";
            return new Response(embedded ? withMediaZoom(await file.text()) : file, {
              headers: {
                ...TAURI_CORS_HEADERS,
                "content-type": content.kind === "html" ? "text/html; charset=utf-8" : content.mimeType,
                "content-disposition": `${url.searchParams.get("download") === "1" ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(content.originalName)}`,
                "cache-control": "no-store",
                ...(content.kind === "html" ? { "content-security-policy": [
                  "default-src 'none'",
                  "style-src 'unsafe-inline'",
                  "script-src 'unsafe-inline'",
                  "img-src data: blob:",
                  "font-src data:",
                  "media-src data: blob:",
                  "connect-src 'none'",
                  "form-action 'none'",
                  "base-uri 'none'",
                  "object-src 'none'",
                  "sandbox allow-scripts allow-modals",
                ].join("; ") } : {}),
                "referrer-policy": "no-referrer",
                "x-content-type-options": "nosniff",
              },
            });
          } catch (error) {
            if (error instanceof HttpError) throw error;
            htmlDocumentHttpError(error);
          }
        }

        const htmlDocumentId = routeId(pathname, /^\/api\/(?:html-documents|documents)\/([^/]+)$/);
        if (request.method === "PUT" && htmlDocumentId !== null) {
          if (!deps.htmlDocuments) throw new HttpError(501, "documents non câblés");
          const body = await readObject(request);
          try {
            return json(await deps.htmlDocuments.updateText(htmlDocumentId, requiredString(body, "content"), requiredString(body, "expectedSha256")));
          } catch (error) { htmlDocumentHttpError(error); }
        }
        if (request.method === "GET" && htmlDocumentId !== null) {
          if (!deps.htmlDocuments) throw new HttpError(501, "documents non câblés");
          const document = deps.htmlDocuments.get(htmlDocumentId);
          if (!document) throw new HttpError(404, "document inconnu");
          return json(document);
        }
        if (request.method === "DELETE" && htmlDocumentId !== null) {
          if (!deps.htmlDocuments) throw new HttpError(501, "documents HTML non câblés");
          try {
            return json(deps.htmlDocuments.delete(htmlDocumentId));
          } catch (error) {
            htmlDocumentHttpError(error);
          }
        }


        if (request.method === "GET" && pathname === "/api/subtasks/batch") {
          const ids = [...new Set((url.searchParams.get("ids") ?? "").split(",").filter(Boolean))];
          if (ids.length === 0 || ids.length > 100) {
            throw new HttpError(400, "liste de sous-tâches invalide");
          }
          return json(Object.fromEntries(ids.flatMap((id) => {
            const result = deps.subtasks.result(id);
            return result ? [[id, result]] : [];
          })));
        }

        const subtaskEventsId = routeId(
          pathname,
          /^\/api\/subtasks\/([^/]+)\/events$/,
        );
        if (request.method === "GET" && subtaskEventsId !== null) {
          if (!deps.subtasks.get(subtaskEventsId)) {
            throw new HttpError(404, "sous-tâche inconnue");
          }
          // Même table, même replay que pour une conversation.
          const limit = url.searchParams.get("limit");
          if (limit !== null) {
            const parsedLimit = Number.parseInt(limit, 10);
            const beforeValue = url.searchParams.get("before");
            const before = beforeValue === null ? null : Number.parseInt(beforeValue, 10);
            if (!Number.isInteger(parsedLimit) || parsedLimit < 50 || parsedLimit > 1_000
              || (beforeValue !== null && (!Number.isInteger(before) || before! <= 0))) {
              throw new HttpError(400, "pagination invalide");
            }
            return json(deps.conversations.listReplayEventPage(subtaskEventsId, before, parsedLimit, true));
          }
          return json(deps.conversations.listReplayEvents(subtaskEventsId, true));
        }

        const subtaskCancelId = routeId(
          pathname,
          /^\/api\/subtasks\/([^/]+)\/cancel$/,
        );
        if (request.method === "POST" && subtaskCancelId !== null) {
          if (!deps.subtasks.get(subtaskCancelId)) {
            throw new HttpError(404, "sous-tâche inconnue");
          }
          const cancelled = await deps.subtasks.cancel(subtaskCancelId);
          if (!cancelled) throw new HttpError(409, "sous-tâche déjà terminée");
          return empty(202);
        }

        const subtaskId = routeId(pathname, /^\/api\/subtasks\/([^/]+)$/);
        if (request.method === "GET" && subtaskId !== null) {
          const result = deps.subtasks.result(subtaskId);
          if (!result) throw new HttpError(404, "sous-tâche inconnue");
          return json(result);
        }

        const conversationSubtasksId = routeId(
          pathname,
          /^\/api\/conversations\/([^/]+)\/subtasks$/,
        );
        if (request.method === "GET" && conversationSubtasksId !== null) {
          if (!deps.conversations.get(conversationSubtasksId)) {
            throw new HttpError(404, "conversation inconnue");
          }
          return json(deps.subtasks.listByConversation(conversationSubtasksId));
        }

        if (request.method === "POST" && pathname === "/api/media/import") {
          const body = await readObject(request);
          const sourcePath = droppedFilePath(requiredString(body, "path"));
          const limit = configuredByteLimit("PUPITRE_MEDIA_MAX_BYTES", DEFAULT_MEDIA_MAX_BYTES);
          let stat: ReturnType<typeof statSync>;
          try {
            stat = statSync(sourcePath);
          } catch {
            throw new HttpError(400, "fichier introuvable");
          }
          if (!stat.isFile()) throw new HttpError(400, "le chemin déposé n'est pas un fichier");
          if (stat.size === 0) throw new HttpError(400, "fichier vide");
          if (stat.size > limit) throw new HttpError(413, "fichier trop volumineux");
          const originalName = basename(sourcePath) || "piece-jointe";
          const mimeType = mediaMimeType(null, originalName);
          const name = deps.media.importFile(sourcePath);
          return json({
            name,
            originalName,
            mimeType,
            size: stat.size,
          }, 201);
        }

        if (request.method === "POST" && pathname === "/api/media") {
          const limit = configuredByteLimit("PUPITRE_MEDIA_MAX_BYTES", DEFAULT_MEDIA_MAX_BYTES);
          const declaredLength = Number(request.headers.get("content-length"));
          if (Number.isFinite(declaredLength) && declaredLength > limit) {
            throw new HttpError(413, "fichier trop volumineux");
          }
          const bytes = Buffer.from(await request.arrayBuffer());
          if (bytes.length === 0) throw new HttpError(400, "fichier vide");
          if (bytes.length > limit) throw new HttpError(413, "fichier trop volumineux");
          const originalName = fileNameHeader(request.headers.get("x-file-name"));
          const contentType = mediaMimeType(
            request.headers.get("content-type"),
            originalName,
          );
          const name = deps.media.importBytes(
            bytes,
            mediaExtension(contentType, originalName),
          );
          return json({
            name,
            originalName,
            mimeType: contentType,
            size: bytes.length,
          }, 201);
        }

        const mediaPathName = routeId(pathname, /^\/api\/media\/([^/]+)\/path$/);
        if (request.method === "GET" && mediaPathName !== null) {
          let path: string;
          try {
            path = deps.media.absolutePath(mediaPathName);
          } catch {
            throw new HttpError(400, "nom media invalide");
          }
          if (!(await Bun.file(path).exists())) throw new HttpError(404, "media inconnu");
          return json({ path });
        }

        const mediaName = routeId(pathname, /^\/media\/([^/]+)$/);
        if (request.method === "GET" && mediaName !== null) {
          let file: ReturnType<typeof Bun.file>;
          try {
            file = Bun.file(deps.media.absolutePath(mediaName));
          } catch {
            throw new HttpError(400, "nom media invalide");
          }
          if (!(await file.exists())) throw new HttpError(404, "media inconnu");
          return new Response(file, { headers: TAURI_CORS_HEADERS });
        }

        if (request.method === "GET" && pathname === "/api/quotas") {
          return json(deps.quotas.snapshot());
        }

        // Relève immédiate, sans attendre le tour de poll.
        if (request.method === "POST" && pathname === "/api/quotas/refresh") {
          return json(await deps.quotaRefresher.refresh());
        }

        if (request.method === "POST" && pathname === "/api/quotas/auth") {
          const body = await readObject(request);
          const provider = requiredString(body, "provider");
          if (!isProvider(provider)) throw new HttpError(400, "provider invalide");
          if (!deps.authenticateQuotaProvider) {
            throw new HttpError(501, "reconnexion indisponible");
          }
          await deps.authenticateQuotaProvider(provider);
          return json(await deps.quotaRefresher.refresh());
        }

        if (request.method === "GET" && pathname === "/ws") {
          const channel = url.searchParams.get("channel");
          if (channel === "quotas") {
            markFrontendAlive();
            if (server.upgrade(request, { data: { channel: "quotas" } })) return;
            throw new HttpError(400, "upgrade WebSocket refusé");
          }
          if (channel === "fleet") {
            markFrontendAlive();
            if (server.upgrade(request, { data: { channel: "fleet" } })) return;
            throw new HttpError(400, "upgrade WebSocket refusé");
          }
          if (channel === "tickets") {
            const projectId = url.searchParams.get("project");
            if (!projectId || !deps.projects.get(projectId)) {
              throw new HttpError(404, "projet inconnu");
            }
            if (server.upgrade(request, { data: { channel: "tickets", projectId } })) return;
            throw new HttpError(400, "upgrade WebSocket refusé");
          }
          if (channel === "navigation") {
            if (server.upgrade(request, { data: { channel: "navigation" } })) return;
            throw new HttpError(400, "upgrade WebSocket refusé");
          }
          if (channel !== null && channel !== "conversation") {
            throw new HttpError(400, "canal inconnu");
          }
          // Le canal accepte un id de conversation OU de subtask : les events
          // d'une subtask sont diffusés sous son propre id (cf. SubtaskRunner).
          const conversationId = url.searchParams.get("conversation");
          if (
            !conversationId
            || (!deps.conversations.get(conversationId) && !deps.subtasks.get(conversationId))
          ) {
            throw new HttpError(404, "conversation inconnue");
          }
          const data = { channel: "conversation", conversationId } as const;
          if (server.upgrade(request, { data })) {
            return;
          }
          throw new HttpError(400, "upgrade WebSocket refusé");
        }

        throw new HttpError(404, "route inconnue");
      } catch (error) {
        const chromeOrigin = request.headers.get("origin");
        const isVisualExtensionRequest = chromeOrigin?.startsWith("chrome-extension://") === true
          && new URL(request.url).pathname.startsWith("/api/visual-feedback/");
        const failure = (error instanceof HttpError || error instanceof VoiceAgentError)
          ? json({ error: error.message }, error.status)
          : json({ error: error instanceof Error ? error.message : "erreur interne" }, 500);
        if (isVisualExtensionRequest) {
          failure.headers.set("access-control-allow-origin", chromeOrigin!);
        }
        if (error instanceof HttpError || error instanceof VoiceAgentError) {
          return failure;
        }
        console.error("Erreur serveur", error);
        return failure;
      }
    },
    websocket: {
      open(socket) {
        if (socket.data.channel === "quotas") {
          quotaSockets.add(socket);
          // État courant à la connexion : pas d'attente du prochain event.
          for (const state of Object.values(deps.quotas.snapshot())) {
            if (state) socket.send(JSON.stringify(state));
          }
          return;
        }
        if (socket.data.channel === "fleet") {
          fleetSockets.add(socket);
          const message = JSON.stringify(currentFleet());
          socket.send(message);
          fleetTimer ??= setInterval(broadcastFleet, 1_000);
          return;
        }
        if (socket.data.channel === "tickets") {
          const { projectId } = socket.data;
          let subscribers = ticketSockets.get(projectId);
          if (!subscribers) {
            subscribers = new Set();
            ticketSockets.set(projectId, subscribers);
          }
          subscribers.add(socket);
          socket.send(JSON.stringify(dashboardPayload(projectId, deps.integrations, deps.tickets, deps.problemStore)));
          return;
        }
        if (socket.data.channel === "navigation") {
          navigationSockets.add(socket);
          return;
        }
        const { conversationId } = socket.data;
        let subscribers = sockets.get(conversationId);
        if (!subscribers) {
          subscribers = new Set();
          sockets.set(conversationId, subscribers);
        }
        subscribers.add(socket);
      },
      close(socket) {
        if (socket.data.channel === "quotas") {
          quotaSockets.delete(socket);
          return;
        }
        if (socket.data.channel === "fleet") {
          fleetSockets.delete(socket);
          if (fleetSockets.size === 0 && fleetTimer) {
            clearInterval(fleetTimer);
            fleetTimer = null;
          }
          return;
        }
        if (socket.data.channel === "tickets") {
          const { projectId } = socket.data;
          const subscribers = ticketSockets.get(projectId);
          subscribers?.delete(socket);
          if (subscribers?.size === 0) ticketSockets.delete(projectId);
          return;
        }
        if (socket.data.channel === "navigation") {
          navigationSockets.delete(socket);
          return;
        }
        const { conversationId } = socket.data;
        const subscribers = sockets.get(conversationId);
        subscribers?.delete(socket);
        if (subscribers?.size === 0) sockets.delete(conversationId);
      },
      message() {},
    },
  });
}

/**
 * Démarre le serveur HTTP en réclamant le port au besoin.
 *
 * Scénario visé : un sidecar d'une session précédente (app fermée sans arrêt
 * propre, instance de dev restée ouverte…) tient encore le port. Sans éviction,
 * le nouveau sidecar crashe en boucle pendant que l'UI parle à l'ancien code —
 * les correctifs semblent alors ne jamais s'appliquer. Le nouveau sidecar
 * demande donc à l'ancien de s'arrêter (`POST /api/shutdown`) puis réessaie.
 */
export async function claimServer(
  start: () => ReturnType<typeof createServer>,
  port: number,
): Promise<ReturnType<typeof createServer>> {
  try {
    return start();
  } catch (error) {
    if ((error as { code?: string }).code !== "EADDRINUSE") throw error;
  }
  const evicted = await requestSidecarShutdown(`http://127.0.0.1:${port}`);
  if (!evicted) {
    throw new Error(
      `port ${port} occupé par un process qui n'est pas un sidecar Pupitre : `
      + "libérez-le ou changez PUPITRE_PORT",
    );
  }
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    await Bun.sleep(200);
    try {
      return start();
    } catch (error) {
      if ((error as { code?: string }).code !== "EADDRINUSE") throw error;
    }
  }
  throw new Error(`port ${port} toujours occupé après l'éviction du sidecar précédent`);
}

/** Vrai si un sidecar Pupitre a répondu au health check ET accepté de s'arrêter. */
async function requestSidecarShutdown(baseUrl: string): Promise<boolean> {
  try {
    const health = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(1_000) });
    if (!health.ok) return false;
    const body = (await health.json().catch(() => null)) as { ok?: boolean } | null;
    if (body?.ok !== true) return false;
    const shutdown = await fetch(`${baseUrl}/api/shutdown`, {
      method: "POST",
      signal: AbortSignal.timeout(1_000),
    });
    return shutdown.ok;
  } catch {
    return false;
  }
}
