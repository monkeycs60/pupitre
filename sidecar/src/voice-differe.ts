import type { StoredEvent } from "./events";
import type { ConversationRunner } from "./runner";
import { isSpeechVoice, SpeechError, type LocalSpeech } from "./speech";
import type { ConversationStore } from "./stores/conversations";
import type { Project } from "./stores/projects";
import { VoiceAgentError, type VoiceAgents } from "./voice-agents";

const VOICE_MODEL = "opus-5.5";
const VOICE_EFFORT = "low";
const MAX_SPOKEN_CHARS = 2000;
const IDLE_WAIT_MS = 20_000;
const IDLE_POLL_MS = 150;

const SPOKEN_RULES = [
  "Tu t’appelles Noémie. Appel vocal en différé avec Clément. Ce qu'il dit est transcrit automatiquement ; chacun de tes textes est lu à voix haute dès qu'il arrive, et tout s'affiche aussi dans le fil de cette conversation Pupitre.",
  "Si un outil échoue ou est annulé, y compris une commande Bash tuée avec le code 137, ne reste jamais muette : réessaie une seule fois, continue autrement, ou annonce l’échec à voix haute et propose de réessayer ou de basculer. Une action qui a pu partir malgré l’erreur (message, lancement, ajout) se vérifie avant d’être relancée. Termine toujours par une phrase qui dit le résultat après les outils, même après avoir annoncé une action.",
  "Aucune commande en arrière-plan (run_in_background) : ce que tu écris après la fin du tour n’est pas lu. Un travail long se confie à un agent.",
  "Texte lu : une à trois phrases courtes, en français parlé, sans markdown, liste, emoji ni lien, sans bloc TODO ni FOLLOW-UP. Une seule question à la fois. Écris notes et nombres comme on les dit (« huit et demi sur dix »).",
  "Écris d'abord la phrase à dire, avant toute recherche ou action. Quand tu agis (Vrac, wiki, rappel, recherche), annonce-le en une phrase, puis donne le résultat en une phrase.",
  "Pour montrer des films, des livres, des lieux ou des choix, termine par un bloc ```pupitre-ui (list ou cards, catalogue dans les instructions du serveur MCP pupitre, images par l'outil find_image) : il s'affiche à l'écran et n'est jamais lu.",
  "La transcription peut écorcher les noms propres et couper une idée en deux : reconstitue avec bon sens, et ne fais répéter Clément que si c'est vraiment ambigu.",
].join("\n");

const TURN_REMINDER = "Appel vocal : la phrase à dire d'abord, une à trois phrases lues à voix haute, le visuel éventuel dans un bloc pupitre-ui à la fin.";

const CALL_LABEL = "Appel vocal";

const BRIEF = [
  "Clément te parle comme à son bras droit, de n'importe quel sujet. Réponds avec ce que sait la Maison (wiki, Vrac, agenda) et fais ce qu'il demande.",
  "Avant de parler d'un proche, lis sa fiche dans `wiki/gens/` ; avant de parler de films, lis `wiki/films.md`. Ne redemande pas ce qui y est déjà. S'il veut que tu l'interroges, pose une question à la fois et relance sur sa réponse.",
  "Une tâche de plus d'une minute dans la Maison se confie aussi à un agent avec launch_agent, comme décrit ci-dessous : elle part dans une conversation en arrière-plan.",
  "Recherche web : l'outil WebSearch, jamais Tavily, Exa, Parallel ni Firecrawl Cloud, dont les crédits sont limités. Pour lire une page connue : `FIRECRAWL_CLOUD=off firecrawl-local scrape <url> --public-only --markdown`, gratuit et local.",
  "Ne range rien de toi-même pendant l'appel : un dernier message te le demandera.",
].join("\n");

const AGENT_RULES = [
  "Un travail dans un autre projet se confie à un agent de ce projet : n'y touche pas toi-même. Quand Clément demande de lancer un agent ou de confier une tâche, appelle tout de suite launch_agent (project, title, instruction, provider?, model?, effort?, speed?) : ne redis pas la demande pour la faire confirmer et ne demande jamais « je lance ? ». Seule exception, une vraie ambiguïté (demande pas comprise, projet ou tâche pas clairs, projet refusé par l’outil) : pose une seule question, puis lance dès sa réponse.",
  "Réglages par défaut : Claude, Opus 5.5, effort xhigh, quels que soient ceux du projet. Transmets seulement les réglages que Clément dicte, dans ces paramètres, jamais seulement dans instruction ; utilise les identifiants du catalogue de l’outil. Si seul le modèle est dicté, son provider sera déduit. Plusieurs agents demandés : un launch_agent par agent.",
  "Après launch_agent, annonce en une phrase ce qui est parti, avec le surnom de l’agent et les réglages effectifs renvoyés par l’outil, et la vitesse pour Codex. Exemple : « C’est lancé : l’agent Export CSV, dans affilae-mono, avec Claude, Opus 5.5 en effort xhigh. »",
  "Pour parler d’un agent, donne-lui un surnom très court tiré de sa tâche, deux ou trois mots : « l’agent Landing page », « l’agent Mot d’arrêt », « l’agent Redbubble ». Les nouvelles et list_agents en proposent un. Garde le même surnom pendant tout l’appel. Ne le désigne jamais par son projet (« l’agent affilae-mono ») : plusieurs agents tournent souvent sur le même projet. Le projet ne se dit qu’en complément, si c’est utile.",
  "Pupitre te prévient quand un agent finit ou attend une réponse, y compris ceux lancés avant l’appel ou à la main pendant l’appel : annonce chaque fois sa fin ou sa question à Clément, comme pour tes propres agents, sans attendre qu’il demande.",
  "Pour « qu’est-ce qui est fini ? », « où en sont les agents ? » ou toute question sur l’état de Pupitre, appelle list_agents : il renvoie l’état réel, tous projets confondus, les conversations en cours puis les non lues. Réponds avec ces non lues et ces en cours seulement, d’abord celles qui sont finies ou attendent Clément, en une à trois phrases ; s’il n’y en a aucune, dis-le. Ne réponds jamais avec l’historique de l’appel ou des jours passés : une conversation terminée et déjà lue n’est plus une nouvelle.",
  "Transmets avec message_agent (agent_id, message) ce que Clément répond à un agent ; message_agent accepte toute conversation existante, dont celles de list_agents, et l’ajoute au suivi de cet appel. Utilise-le aussi pour reprendre une conversation. stop_agent (agent_id) arrête un agent suivi par l’appel.",
].join("\n");

/** Le fil n'affiche que `visible` ; les consignes partent en préambule, hors du fil. */
export interface VoicePrompt {
  visible: string;
  preamble: string;
  silence?: string;
}

const FAILED_SILENCE = "Je n’ai pas pu terminer cette action. On peut réessayer ou continuer autrement.";
const SHOWN_SILENCE = "C’est affiché à l’écran.";
const DONE_SILENCE = "J’ai fini, mais je ne t’ai pas dit le résultat. Tu veux que je te le dise ?";

export function openingPrompt(said: string, projects: string[]): VoicePrompt {
  const opening = said ? "" : "\n\nCommence : dis seulement que tu écoutes, en quelques mots.";
  return {
    visible: said ? `${CALL_LABEL}\n\n${said}` : CALL_LABEL,
    preamble: `${SPOKEN_RULES}\n\n${BRIEF}\n\n${AGENT_RULES}\nProjets ouverts : ${projects.join(", ")}.${opening}`,
  };
}

export function turnPrompt(said: string): VoicePrompt {
  return { visible: said, preamble: TURN_REMINDER };
}

export function closingPrompt(date = new Date()): VoicePrompt {
  const day = date.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
  return {
    visible: "Fin de l'appel vocal.",
    preamble: [
      "L'appel vocal est terminé. Range maintenant dans la Maison ce que Clément a dit d'utile pendant l'appel.",
      `Une personne va dans sa fiche \`wiki/gens/\`, selon les règles des fiches personnes du CLAUDE.md, avec la source « appel vocal du ${day} ». Un film va dans \`wiki/films.md\` avec sa note sur dix. Le reste va à sa place dans le wiki ou dans Vrac.`,
      "Ne retiens que ce que Clément a dit ou confirmé, jamais ce qu'un agent a écrit. Si rien n'est à ranger, ne modifie rien.",
      "Commit puis push, comme le demande le CLAUDE.md de la Maison. Cette réponse n'est pas lue à voix haute : un compte rendu écrit court suffit.",
    ].join("\n"),
  };
}

export class VoiceTurnError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export type VoiceTurnLine =
  | { type: "conversation"; projectId: string; conversationId: string }
  | { type: "say"; text: string }
  | { type: "action"; tool: string }
  | { type: "done"; cancelled: boolean; error: string | null; skipped?: boolean };

export interface VoiceDiffereDeps {
  speech: Pick<LocalSpeech, "transcribe" | "speak" | "warm">;
  conversations: Pick<ConversationStore, "create" | "get" | "markRead">;
  runner: Pick<ConversationRunner, "runTurn" | "isRunning" | "prewarm">;
  projects: { list(): Pick<Project, "id" | "path">[] };
  agents: Pick<VoiceAgents, "reserveCall" | "takeReservedCall" | "registerCall" | "followRunning" | "heard" | "unprompted" | "projectNames" | "launch" | "message" | "stop" | "byCall" | "overview" | "news" | "reported" | "validateMessageSource" | "trackMessage">;
  fallback?: (conversationId: string, text: string) => void;
  subscribe: (listener: (conversationId: string, event: StoredEvent) => void) => () => void;
  wait?: (ms: number) => Promise<void>;
}

export class VoiceDiffere {
  private turns = new Map<string, Promise<void>>();

  constructor(private deps: VoiceDiffereDeps) {}

  async handle(request: Request, pathname: string): Promise<Response | null> {
    if (!pathname.startsWith("/api/voice/")) return null;
    if (request.method === "GET" && pathname === "/api/voice/agents") {
      const params = new URL(request.url).searchParams;
      const callId = params.get("call") ?? "";
      if (params.get("follow") === "1") this.deps.agents.followRunning(callId);
      return Response.json(this.deps.agents.byCall(callId));
    }
    if (request.method !== "POST") return null;
    try {
      if (pathname === "/api/voice/transcribe") {
        return Response.json(await this.deps.speech.transcribe(new Uint8Array(await request.arrayBuffer())));
      }
      if (pathname === "/api/voice/speak") {
        const body = await request.json().catch(() => null) as Record<string, unknown> | null;
        const text = typeof body?.text === "string" ? body.text.trim().slice(0, MAX_SPOKEN_CHARS) : "";
        if (!text) throw new VoiceTurnError(400, "texte à dire manquant");
        const spoken = await this.deps.speech.speak(text, isSpeechVoice(body?.voice) ? body.voice : "phonon");
        return Response.json({ audio: Buffer.from(spoken.wav).toString("base64"), seconds: spoken.seconds, usd: spoken.usd });
      }
      if (pathname === "/api/voice/prepare") {
        this.prepare();
        return Response.json({ ok: true });
      }
      if (pathname === "/api/voice/turn") {
        const body = await request.json().catch(() => null) as Record<string, unknown> | null;
        return await this.turn(body ?? {});
      }
      if (pathname.startsWith("/api/voice/agents/")) {
        const body = await request.json().catch(() => null) as Record<string, unknown> | null;
        return Response.json(await this.agentAction(pathname.slice("/api/voice/agents/".length), body ?? {}));
      }
      return null;
    } catch (error) {
      if (error instanceof SpeechError || error instanceof VoiceTurnError || error instanceof VoiceAgentError) {
        return Response.json({ error: error.message }, { status: error.status });
      }
      throw error;
    }
  }

  private maison() {
    return this.deps.projects.list().find((project) => /\/maison\/?$/.test(project.path)) ?? null;
  }

  private prepare() {
    const maison = this.maison();
    if (!maison) throw new VoiceTurnError(404, "projet Maison introuvable dans Pupitre");
    this.deps.speech.warm();
    this.deps.runner.prewarm(this.deps.agents.reserveCall(), {
      projectId: maison.id,
      model: VOICE_MODEL,
      effort: VOICE_EFFORT,
      title: CALL_LABEL,
    });
  }

  written(conversationId: string) {
    this.deps.agents.heard(conversationId);
  }

  validateMessageSource(callId: string, conversationId: string) {
    this.deps.agents.validateMessageSource(callId, conversationId);
  }

  messageSent(callId: string, conversationId: string, reportedEventId?: number) {
    this.deps.agents.trackMessage(callId, conversationId, reportedEventId);
  }

  private agentAction(action: string, body: Record<string, unknown>): unknown {
    const text = (key: string) => typeof body[key] === "string" ? body[key] : "";
    const callId = text("callId");
    switch (action) {
      case "launch": return this.deps.agents.launch({ callId, project: text("project"), title: text("title"), instruction: text("instruction"), provider: body.provider, model: body.model, effort: body.effort, speed: body.speed });
      case "message": return this.deps.agents.message({ callId, agentId: text("agentId"), message: text("message") });
      case "stop": return this.deps.agents.stop({ callId, agentId: text("agentId") });
      case "list": return this.deps.agents.overview(callId);
      default: throw new VoiceAgentError(404, "action inconnue");
    }
  }

  /** Une réplique repartie juste après une annulation attend la fin du tour annulé. */
  private async idle(conversationId: string) {
    const wait = this.deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    const deadline = Date.now() + IDLE_WAIT_MS;
    while (this.deps.runner.isRunning(conversationId)) {
      if (Date.now() > deadline) throw new VoiceTurnError(409, "l'agent répond encore");
      await wait(IDLE_POLL_MS);
    }
  }

  private async queued(conversationId: string, start: (settled: () => void) => Response | Promise<Response>): Promise<Response> {
    const previous = this.turns.get(conversationId) ?? Promise.resolve();
    let release!: () => void;
    const finished = new Promise<void>((resolve) => { release = resolve; });
    this.turns.set(conversationId, finished);
    const settled = () => {
      if (this.turns.get(conversationId) === finished) this.turns.delete(conversationId);
      release();
    };
    await previous;
    try {
      await this.idle(conversationId);
      return await start(settled);
    } catch (error) {
      settled();
      throw error;
    }
  }

  private async turn(body: Record<string, unknown>): Promise<Response> {
    const { agents } = this.deps;
    const said = typeof body.text === "string" ? body.text.trim() : "";
    const newsOf = typeof body.news === "string" && body.news ? body.news : null;
    const conversationId = typeof body.conversationId === "string" && body.conversationId ? body.conversationId : null;
    const maison = this.maison();
    if (!maison) throw new VoiceTurnError(404, "projet Maison introuvable dans Pupitre");
    if (!conversationId) {
      this.deps.speech.warm();
      const prompt = openingPrompt(said, agents.projectNames());
      const reserved = agents.takeReservedCall();
      const conversation = this.deps.conversations.create({
        ...(reserved ? { id: reserved } : {}),
        projectId: maison.id,
        provider: "claude",
        model: VOICE_MODEL,
        effort: VOICE_EFFORT,
        firstMessage: prompt.visible,
      });
      agents.registerCall(conversation.id);
      prompt.preamble += `\nPour reprendre une conversation, utilise message_agent. Si une requête HTTP directe est nécessaire, ajoute sourceCallId: "${conversation.id}" dans le JSON du POST /api/conversations/:id/messages pour la rattacher à cet appel.`;
      if (said) agents.heard(conversation.id);
      return this.queued(conversation.id, (settled) => this.stream(maison.id, conversation.id, prompt, settled));
    }
    if (!this.deps.conversations.get(conversationId)) throw new VoiceTurnError(404, "conversation vocale inconnue");
    if (body.closing !== true && !newsOf && !said) throw new VoiceTurnError(400, "réplique vide");
    return this.queued(conversationId, (settled) => {
      if (body.closing === true) {
        agents.unprompted(conversationId);
        const prompt = closingPrompt();
        void this.deps.runner.runTurn(conversationId, prompt.visible, [], [], { responseFormat: false, preamble: prompt.preamble })
          .then((outcome) => {
            if (outcome.state === "done" && !outcome.cancelled) this.deps.conversations.markRead(conversationId);
          })
          .catch((error) => console.error("Rangement de l'appel vocal en échec", error))
          .finally(settled);
        return ndjson([
          { type: "conversation", projectId: maison.id, conversationId },
          { type: "done", cancelled: false, error: null },
        ]);
      }
      if (newsOf) {
        let news;
        try {
          news = agents.news(conversationId, newsOf);
          if (typeof body.newsEventId === "number" && body.newsEventId !== news.eventId) {
            settled();
            return ndjson([{ type: "done", cancelled: false, error: null, skipped: true }]);
          }
        } catch (error) {
          if (!(error instanceof VoiceAgentError) || error.status !== 409) throw error;
          settled();
          return ndjson([{ type: "done", cancelled: false, error: null, skipped: true }]);
        }
        // La livraison est l'injection dans le fil : une reprise de parole ne doit pas la réinjecter.
        agents.reported(newsOf, news.eventId, conversationId);
        agents.unprompted(conversationId);
        return this.stream(maison.id, conversationId, { ...news, silence: `Nouvelles de l’agent ${news.nickname}. Je n’ai pas pu les résumer, ouvre sa conversation.` }, settled);
      }
      agents.heard(conversationId);
      return this.stream(maison.id, conversationId, turnPrompt(said), settled);
    });
  }

  /** Chaque texte de l'agent part dès qu'il arrive : la voix le lit pendant que l'agent continue. */
  private stream(projectId: string, conversationId: string, prompt: VoicePrompt, settled: () => void): Response {
    const encoder = new TextEncoder();
    let disconnected = false;
    const body = new ReadableStream<Uint8Array>({
      start: async (controller) => {
        const write = (line: VoiceTurnLine) => {
          if (disconnected) return;
          try {
            controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
          } catch {
            disconnected = true;
          }
        };
        write({ type: "conversation", projectId, conversationId });
        let answered = false;
        let shown = false;
        let failed = false;
        let usedFallback = false;
        const unsubscribe = this.deps.subscribe((id, event) => {
          if (id !== conversationId || usedFallback) return;
          if (event.type === "text-final") {
            shown = event.text.trim() !== "";
            if (!spokenText(event.text)) return;
            answered = true;
            failed = false;
            write({ type: "say", text: event.text });
          } else if (event.type === "tool-start") {
            answered = false;
            shown = false;
            write({ type: "action", tool: event.toolName });
          } else if (event.type === "tool-end" && event.isError) {
            failed = true;
          }
        });
        const fallback = (state: "done" | "error") => {
          if (answered || usedFallback) return;
          usedFallback = true;
          const text = prompt.silence ?? (state === "error" || failed ? FAILED_SILENCE : shown ? SHOWN_SILENCE : DONE_SILENCE);
          this.deps.fallback?.(conversationId, text);
          write({ type: "say", text });
        };
        try {
          const outcome = await this.deps.runner.runTurn(conversationId, prompt.visible, [], [], { responseFormat: false, preamble: prompt.preamble });
          if (!outcome.cancelled) fallback(outcome.state);
          // La réponse a été entendue : la conversation n'a plus rien « à lire ».
          if (outcome.state === "done" && !outcome.cancelled && !disconnected) {
            this.deps.conversations.markRead(conversationId);
          }
          write({ type: "done", cancelled: outcome.cancelled === true, error: outcome.state === "error" && !outcome.cancelled ? outcome.error ?? "l'agent n'a pas répondu" : null });
        } catch (error) {
          fallback("error");
          write({ type: "done", cancelled: false, error: error instanceof Error ? error.message : "l'agent n'a pas répondu" });
        } finally {
          unsubscribe();
          try {
            if (!disconnected) controller.close();
          } finally {
            settled();
          }
        }
      },
      cancel() {
        disconnected = true;
      },
    });
    return new Response(body, { headers: { "content-type": "application/x-ndjson" } });
  }
}

function ndjson(lines: VoiceTurnLine[]): Response {
  return new Response(lines.map((line) => `${JSON.stringify(line)}\n`).join(""), { headers: { "content-type": "application/x-ndjson" } });
}

function spokenText(text: string): string {
  return text.replace(/```[\s\S]*?```/g, " ")
    .replace(/^\s*\*?(TODO|FOLLOW-UP)\*?[\s\S]*$/m, " ")
    .replace(/[*_#>`|\s]/g, "");
}
