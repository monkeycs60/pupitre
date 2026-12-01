import type { ConversationRunner } from "./runner";
import { isSpeechVoice, SpeechError, type LocalSpeech } from "./speech";
import type { ConversationStore } from "./stores/conversations";
import type { Project } from "./stores/projects";

export type DiffereScenario = "films" | "orchestration";

const VOICE_MODEL = "sonnet-5.5";
const VOICE_EFFORT = "low";
const MAX_SPOKEN_CHARS = 2000;

const SPOKEN_RULES = [
  "Conversation vocale en différé avec Clément. Ce qu'il dit est transcrit automatiquement, et ta réponse est lue à voix haute par une voix de synthèse.",
  "Chaque réponse : une à trois phrases courtes, en français parlé, sans markdown, sans liste, sans emoji, sans lien, sans bloc TODO ni FOLLOW-UP. Une seule question à la fois.",
  "Écris les notes et les nombres comme on les dit (« huit et demi sur dix »), et les titres sans guillemets.",
  "La transcription peut écorcher les noms propres et couper une idée en deux : reconstitue avec bon sens, et ne fais répéter Clément que si c'est vraiment ambigu.",
  "Réponds vite : pas de recherche longue ni de commande lente pendant l'appel.",
].join("\n");

const SCENARIOS: Record<DiffereScenario, { title: string; brief: string; opening: string; closing: string }> = {
  films: {
    title: "Interview films à voix haute",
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
    title: "Conversation vocale avec la Maison",
    brief: [
      "Scénario : Clément te parle comme à son bras droit. Réponds avec ce que sait la Maison (wiki, Vrac, agenda) et fais ce qu'il demande.",
      "Une tâche de plus d'une minute part en arrière-plan (outil Agent avec run_in_background) : réponds aussitôt que c'est lancé, et donne le résultat quand il arrive.",
    ].join("\n"),
    opening: "Commence : dis seulement que tu écoutes, en quelques mots.",
    closing: "Range maintenant dans la Maison ce que Clément a dit d'utile pendant l'appel, à sa place dans le wiki ou dans Vrac. Ne retiens que ce que Clément a dit ou confirmé.",
  },
};

export function isDiffereScenario(value: unknown): value is DiffereScenario {
  return value === "films" || value === "orchestration";
}

export function openingPrompt(scenario: DiffereScenario, said: string): string {
  const { title, brief, opening } = SCENARIOS[scenario];
  const start = said ? `Première réplique de Clément : ${said}` : opening;
  return `${title}\n\n${SPOKEN_RULES}\n\n${brief}\n\n${start}`;
}

export function closingPrompt(scenario: DiffereScenario): string {
  return `L'appel vocal est terminé. ${SCENARIOS[scenario].closing}\nCommit puis push, comme le demande le CLAUDE.md de la Maison. Cette réponse ne sera pas lue à voix haute.`;
}

class VoiceTurnError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export interface VoiceDiffereDeps {
  speech: Pick<LocalSpeech, "transcribe" | "speak">;
  conversations: Pick<ConversationStore, "create" | "get" | "listEvents">;
  runner: Pick<ConversationRunner, "runTurn" | "isRunning">;
  projects: { list(): Pick<Project, "id" | "path">[] };
}

export interface VoiceTurnResult {
  conversationId: string;
  text: string;
  cancelled: boolean;
}

export class VoiceDiffere {
  constructor(private deps: VoiceDiffereDeps) {}

  async handle(request: Request, pathname: string): Promise<Response | null> {
    if (request.method !== "POST" || !pathname.startsWith("/api/voice/")) return null;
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
        return Response.json(await this.turn(body ?? {}));
      }
      return null;
    } catch (error) {
      if (error instanceof SpeechError || error instanceof VoiceTurnError) {
        return Response.json({ error: error.message }, { status: error.status });
      }
      throw error;
    }
  }

  private async turn(body: Record<string, unknown>): Promise<VoiceTurnResult> {
    const said = typeof body.text === "string" ? body.text.trim() : "";
    const scenario = isDiffereScenario(body.scenario) ? body.scenario : "orchestration";
    const conversationId = typeof body.conversationId === "string" && body.conversationId ? body.conversationId : null;
    if (!conversationId) {
      const maison = this.deps.projects.list().find((project) => /\/maison\/?$/.test(project.path));
      if (!maison) throw new VoiceTurnError(404, "projet Maison introuvable dans Pupitre");
      const prompt = openingPrompt(scenario, said);
      const conversation = this.deps.conversations.create({
        projectId: maison.id,
        provider: "claude",
        model: VOICE_MODEL,
        effort: VOICE_EFFORT,
        firstMessage: prompt,
      });
      return this.run(conversation.id, prompt);
    }
    if (!this.deps.conversations.get(conversationId)) throw new VoiceTurnError(404, "conversation vocale inconnue");
    if (this.deps.runner.isRunning(conversationId)) throw new VoiceTurnError(409, "l'agent répond encore");
    if (body.closing === true) {
      void this.deps.runner.runTurn(conversationId, closingPrompt(scenario), [], [], { responseFormat: false })
        .catch((error) => console.error("Rangement de l'appel vocal en échec", error));
      return { conversationId, text: "", cancelled: false };
    }
    if (!said) throw new VoiceTurnError(400, "réplique vide");
    return this.run(conversationId, `Clément : ${said}`);
  }

  private async run(conversationId: string, prompt: string): Promise<VoiceTurnResult> {
    const before = this.deps.conversations.listEvents(conversationId).length;
    const outcome = await this.deps.runner.runTurn(conversationId, prompt, [], [], { responseFormat: false });
    if (outcome.cancelled) return { conversationId, text: "", cancelled: true };
    if (outcome.state !== "done") throw new VoiceTurnError(502, outcome.error ?? "l'agent n'a pas répondu");
    const final = this.deps.conversations.listEvents(conversationId).slice(before)
      .filter((event) => event.type === "text-final")
      .at(-1);
    const text = final && "text" in final && typeof final.text === "string" ? final.text : "";
    return { conversationId, text, cancelled: false };
  }
}
