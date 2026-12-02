import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { StoredEvent } from "./events";
import type { ConversationRunner } from "./runner";
import { isSpeechVoice, SpeechError, type LocalSpeech } from "./speech";
import type { ConversationStore } from "./stores/conversations";
import type { Project } from "./stores/projects";

export type DiffereScenario = "films" | "orchestration" | "portrait";

const VOICE_MODEL = "sonnet-5.5";
const VOICE_EFFORT = "low";
const MAX_SPOKEN_CHARS = 2000;
const IDLE_WAIT_MS = 20_000;
const IDLE_POLL_MS = 150;

const SPOKEN_RULES = [
  "Appel vocal en différé avec Clément. Ce qu'il dit est transcrit automatiquement ; chacun de tes textes est lu à voix haute dès qu'il arrive, et tout s'affiche aussi dans le fil de cette conversation Pupitre.",
  "Texte lu : une à trois phrases courtes, en français parlé, sans markdown, liste, emoji ni lien, sans bloc TODO ni FOLLOW-UP. Une seule question à la fois. Écris notes et nombres comme on les dit (« huit et demi sur dix »).",
  "Écris d'abord la phrase à dire, avant toute recherche ou action. Quand tu agis (Vrac, wiki, rappel, recherche), annonce-le en une phrase, puis donne le résultat en une phrase.",
  "Pour montrer des films, des livres, des lieux ou des choix, termine par un bloc ```pupitre-ui (list ou cards, catalogue dans les instructions du serveur MCP pupitre, images par l'outil find_image) : il s'affiche à l'écran et n'est jamais lu.",
  "La transcription peut écorcher les noms propres et couper une idée en deux : reconstitue avec bon sens, et ne fais répéter Clément que si c'est vraiment ambigu.",
].join("\n");

const TURN_REMINDER = "Appel vocal : la phrase à dire d'abord, une à trois phrases lues à voix haute, le visuel éventuel dans un bloc pupitre-ui à la fin.";

interface Script {
  label: string;
  brief: string;
  opening: string;
  closing: string;
}

const SCENARIOS: Record<Exclude<DiffereScenario, "portrait">, Script> = {
  films: {
    label: "Appel vocal : interview films",
    brief: [
      "Scénario : interview cinéma, pour connaître les goûts de Clément et lui recommander des films ensuite.",
      "Avant ta première question, lis `wiki/films.md` : ne repose pas une question déjà traitée et ne propose pas un film déjà noté.",
      "Propose des films assez connus, demande une note sur dix et pourquoi, puis relance sur sa réponse.",
      "Ne modifie aucun fichier pendant l'appel, sauf si Clément le demande : un dernier message te fera tout ranger.",
    ].join("\n"),
    opening: "Commence : salue Clément en une phrase et pose ta première question.",
    closing: "Range maintenant dans `wiki/films.md` tout ce que l'appel a appris : films, notes sur dix, commentaires et goûts, avec la date et la source « interview vocale ». Ne retiens que ce que Clément a dit ou confirmé.",
  },
  orchestration: {
    label: "Appel vocal : conversation libre",
    brief: [
      "Scénario : Clément te parle comme à son bras droit. Réponds avec ce que sait la Maison (wiki, Vrac, agenda) et fais ce qu'il demande.",
      "Une tâche de plus d'une minute part en arrière-plan (outil Agent avec run_in_background) : réponds aussitôt que c'est lancé, et donne le résultat quand il arrive.",
    ].join("\n"),
    opening: "Commence : dis seulement que tu écoutes, en quelques mots.",
    closing: "Range maintenant dans la Maison ce que Clément a dit d'utile pendant l'appel, à sa place dans le wiki ou dans Vrac. Ne retiens que ce que Clément a dit ou confirmé.",
  },
};

export function isDiffereScenario(value: unknown): value is DiffereScenario {
  return value === "films" || value === "orchestration" || value === "portrait";
}

export interface Person {
  slug: string;
  name: string;
  link: string;
}

export interface PortraitSubject extends Person {
  fiche: string;
}

function portraitScript(person: PortraitSubject, date: Date): Script {
  const path = `wiki/gens/${person.slug}.md`;
  const day = date.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
  return {
    label: `Appel vocal : portrait de ${person.name}`,
    brief: [
      `Scénario : portrait d'un proche. Clément te parle de ${person.name}${person.link ? ` (${person.link})` : ""}, pour mieux connaître cette personne et lui faire de meilleurs cadeaux.`,
      `Voici sa fiche actuelle, \`${path}\` :\n<fiche>\n${person.fiche.trim()}\n</fiche>`,
      "Pose des questions sur ce que la fiche ne dit pas encore : ce qui compte pour cette personne en ce moment, ses goûts, ses projets, des souvenirs marquants, ses envies et des idées de cadeaux. Une question à la fois, puis relance sur la réponse.",
      "Ne redemande pas ce que la fiche dit déjà, sauf pour vérifier qu'un fait daté est toujours vrai.",
      "Ne modifie aucun fichier pendant l'appel, sauf si Clément le demande : un dernier message te fera tout ranger.",
    ].join("\n"),
    opening: `Commence : salue Clément en une phrase et pose ta première question sur ${person.name}.`,
    closing: `Mets à jour \`${path}\` selon les règles des fiches personnes du CLAUDE.md de la Maison : État modifié sur place, Journal en ajout seul avec la date et la source « interview vocale du ${day} », Cadeaux pour les envies exprimées. Ne retiens que ce que Clément a dit ou confirmé.`,
  };
}

function scriptOf(scenario: DiffereScenario, person: PortraitSubject | null, date: Date): Script {
  if (scenario !== "portrait") return SCENARIOS[scenario];
  if (!person) throw new VoiceTurnError(400, "choisir la personne du portrait");
  return portraitScript(person, date);
}

/** Le fil n'affiche que `visible` ; les consignes partent en préambule, hors du fil. */
export interface VoicePrompt {
  visible: string;
  preamble: string;
}

export function openingPrompt(scenario: DiffereScenario, said: string, person: PortraitSubject | null = null, date = new Date()): VoicePrompt {
  const { label, brief, opening } = scriptOf(scenario, person, date);
  return {
    visible: said ? `${label}\n\n${said}` : label,
    preamble: `${SPOKEN_RULES}\n\n${brief}${said ? "" : `\n\n${opening}`}`,
  };
}

export function turnPrompt(said: string): VoicePrompt {
  return { visible: said, preamble: TURN_REMINDER };
}

export function closingPrompt(scenario: DiffereScenario, person: PortraitSubject | null = null, date = new Date()): VoicePrompt {
  return {
    visible: "Fin de l'appel vocal.",
    preamble: `L'appel vocal est terminé. ${scriptOf(scenario, person, date).closing}\nCommit puis push, comme le demande le CLAUDE.md de la Maison. Cette réponse n'est pas lue à voix haute : un compte rendu écrit court suffit.`,
  };
}

/** Les fiches de `wiki/gens`, les plus fournies d'abord : ce sont les proches. */
export function listPeople(maisonPath: string): Person[] {
  const dir = join(maisonPath, "wiki/gens");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith(".md") && file !== "README.md")
    .map((file) => {
      const text = readFileSync(join(dir, file), "utf8");
      return { person: personOf(file.slice(0, -3), text), size: text.length };
    })
    .sort((a, b) => b.size - a.size)
    .map(({ person }) => person);
}

function personOf(slug: string, text: string): Person {
  const name = /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? slug;
  const link = /^Lien\s*:\s*([^·;(\n]+)/m.exec(text)?.[1]?.trim() ?? "";
  return { slug, name, link };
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
  | { type: "done"; cancelled: boolean; error: string | null };

export interface VoiceDiffereDeps {
  speech: Pick<LocalSpeech, "transcribe" | "speak" | "warm">;
  conversations: Pick<ConversationStore, "create" | "get" | "markRead">;
  runner: Pick<ConversationRunner, "runTurn" | "isRunning">;
  projects: { list(): Pick<Project, "id" | "path">[] };
  subscribe: (listener: (conversationId: string, event: StoredEvent) => void) => () => void;
  wait?: (ms: number) => Promise<void>;
}

export class VoiceDiffere {
  constructor(private deps: VoiceDiffereDeps) {}

  async handle(request: Request, pathname: string): Promise<Response | null> {
    if (!pathname.startsWith("/api/voice/")) return null;
    if (request.method === "GET" && pathname === "/api/voice/people") {
      const maison = this.maison();
      return Response.json(maison ? listPeople(maison.path) : []);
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
      if (pathname === "/api/voice/turn") {
        const body = await request.json().catch(() => null) as Record<string, unknown> | null;
        return await this.turn(body ?? {});
      }
      return null;
    } catch (error) {
      if (error instanceof SpeechError || error instanceof VoiceTurnError) {
        return Response.json({ error: error.message }, { status: error.status });
      }
      throw error;
    }
  }

  private maison() {
    return this.deps.projects.list().find((project) => /\/maison\/?$/.test(project.path)) ?? null;
  }

  private subject(maisonPath: string, slug: unknown): PortraitSubject | null {
    if (typeof slug !== "string" || !/^[a-z0-9-]+$/.test(slug)) return null;
    const path = join(maisonPath, "wiki/gens", `${slug}.md`);
    if (!existsSync(path)) throw new VoiceTurnError(404, "fiche introuvable dans wiki/gens");
    const fiche = readFileSync(path, "utf8");
    return { ...personOf(slug, fiche), fiche };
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

  private async turn(body: Record<string, unknown>): Promise<Response> {
    const said = typeof body.text === "string" ? body.text.trim() : "";
    const scenario = isDiffereScenario(body.scenario) ? body.scenario : "orchestration";
    const conversationId = typeof body.conversationId === "string" && body.conversationId ? body.conversationId : null;
    const maison = this.maison();
    if (!maison) throw new VoiceTurnError(404, "projet Maison introuvable dans Pupitre");
    const person = scenario === "portrait" ? this.subject(maison.path, body.person) : null;
    if (!conversationId) {
      this.deps.speech.warm();
      const prompt = openingPrompt(scenario, said, person);
      const conversation = this.deps.conversations.create({
        projectId: maison.id,
        provider: "claude",
        model: VOICE_MODEL,
        effort: VOICE_EFFORT,
        firstMessage: prompt.visible,
      });
      return this.stream(maison.id, conversation.id, prompt);
    }
    if (!this.deps.conversations.get(conversationId)) throw new VoiceTurnError(404, "conversation vocale inconnue");
    if (body.closing !== true && !said) throw new VoiceTurnError(400, "réplique vide");
    await this.idle(conversationId);
    if (body.closing === true) {
      const prompt = closingPrompt(scenario, person);
      void this.deps.runner.runTurn(conversationId, prompt.visible, [], [], { responseFormat: false, preamble: prompt.preamble })
        .then((outcome) => {
          if (outcome.state === "done" && !outcome.cancelled) this.deps.conversations.markRead(conversationId);
        })
        .catch((error) => console.error("Rangement de l'appel vocal en échec", error));
      return ndjson([
        { type: "conversation", projectId: maison.id, conversationId },
        { type: "done", cancelled: false, error: null },
      ]);
    }
    return this.stream(maison.id, conversationId, turnPrompt(said));
  }

  /** Chaque texte de l'agent part dès qu'il arrive : la voix le lit pendant que l'agent continue. */
  private stream(projectId: string, conversationId: string, prompt: VoicePrompt): Response {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start: async (controller) => {
        const write = (line: VoiceTurnLine) => controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
        write({ type: "conversation", projectId, conversationId });
        const unsubscribe = this.deps.subscribe((id, event) => {
          if (id !== conversationId) return;
          if (event.type === "text-final" && event.text.trim()) write({ type: "say", text: event.text });
          else if (event.type === "tool-start") write({ type: "action", tool: event.toolName });
        });
        try {
          const outcome = await this.deps.runner.runTurn(conversationId, prompt.visible, [], [], { responseFormat: false, preamble: prompt.preamble });
          // La réponse a été entendue : la conversation n'a plus rien « à lire ».
          if (outcome.state === "done" && !outcome.cancelled) this.deps.conversations.markRead(conversationId);
          write({ type: "done", cancelled: outcome.cancelled === true, error: outcome.state === "error" && !outcome.cancelled ? outcome.error ?? "l'agent n'a pas répondu" : null });
        } catch (error) {
          write({ type: "done", cancelled: false, error: error instanceof Error ? error.message : "l'agent n'a pas répondu" });
        } finally {
          unsubscribe();
          controller.close();
        }
      },
    });
    return new Response(body, { headers: { "content-type": "application/x-ndjson" } });
  }
}

function ndjson(lines: VoiceTurnLine[]): Response {
  return new Response(lines.map((line) => `${JSON.stringify(line)}\n`).join(""), { headers: { "content-type": "application/x-ndjson" } });
}
