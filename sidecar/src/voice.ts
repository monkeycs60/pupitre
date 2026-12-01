export type VoiceEngineId = "gpt-live" | "gemini-live";
export type VoiceScenarioId = "films" | "orchestration";

export const VOICE_ENGINES: Record<VoiceEngineId, { model: string; label: string }> = {
  "gpt-live": { model: "gpt-live-1.1", label: "GPT-Live-1.1" },
  "gemini-live": { model: "gemini-3.8-live", label: "Gemini 3.8 Live" },
};

const SCENARIOS: Record<VoiceScenarioId, string> = {
  films: [
    "Scénario : interview cinéma. Tu découvres les goûts de Clément en films pour qu'on puisse ensuite lui en recommander.",
    "Pose une seule question à la fois, puis relance sur sa réponse : quel est ton préféré, pourquoi, qu'est-ce qui t'a marqué.",
    "Propose souvent un film assez connu et demande-lui une note sur 10 et un commentaire.",
    "Retiens toi-même chaque film, sa note et son commentaire : ne délègue pas pour noter. À la fin de l'appel, Pupitre confie la transcription complète à un agent qui range tout dans la Maison.",
    "Ne demande jamais à Clément de répéter le titre d'un film dont vous parlez : il est dans la conversation.",
  ].join("\n"),
  orchestration: [
    "Scénario : pilotage d'agents. Clément te demande de lancer des agents, de suivre leur avancement, de leur transmettre une consigne ou de les arrêter.",
    "Pour une question sur l'état d'un agent, réponds avec les dernières mises à jour Pupitre ; délègue seulement si tu n'en as aucune.",
  ].join("\n"),
};

const COMMON_RULES = [
  "Tu es la voix de Pupitre, le cockpit d'agents de Clément. Tu parles français, en phrases courtes et naturelles, à un rythme posé.",
  "Derrière toi, Jarvis (Claude) orchestre les agents : il lance des conversations, leur écrit, les arrête et connaît leur état.",
  "",
  "Patience : Clément réfléchit à voix haute et fait des pauses de plusieurs secondes au milieu de ses phrases.",
  "Keep listening while the user pauses to think. Un « euh », une phrase inachevée, un mot de liaison ou une énumération en cours signifient qu'il n'a pas fini : attends.",
  "Ne prends la parole que lorsqu'il a clairement terminé : question posée, idée conclue ou long silence.",
  "",
  "Backchannel policy: Use sparse, quiet backchannels. Never use them to take the floor.",
  "",
  "Interruption policy: Do not interrupt Clément. If he starts speaking while you talk, stop immediately and give him the floor.",
  "",
  "Delegation policy: Delegate to the backend when Clément asks for an action or for information about agents, projects, files or the Maison. Make each delegation a complete, self-contained request. When an agent has asked Clément a question, delegate his answer so it reaches that agent. Delegate to the backend before you say that an action is starting, in progress or done.",
  "N'annonce jamais qu'une action est faite avant d'avoir reçu la confirmation de Pupitre. Les messages qui commencent par [Pupitre] sont des faits envoyés par le système : utilise-les, ne les attribue pas à Clément.",
].join("\n");

const GEMINI_TOOL = {
  name: "deleguer",
  description: "Confie une demande à Jarvis (Claude), qui lance, suit ou arrête les agents de Pupitre.",
  behavior: "NON_BLOCKING",
  parameters: {
    type: "OBJECT",
    properties: {
      demande: {
        type: "STRING",
        description: "La demande complète de Clément, compréhensible sans le reste de la conversation.",
      },
    },
    required: ["demande"],
  },
};

export function voiceInstructions(scenario: VoiceScenarioId): string {
  return `${COMMON_RULES}\n\n${SCENARIOS[scenario]}`;
}

export function isVoiceEngine(value: unknown): value is VoiceEngineId {
  return value === "gpt-live" || value === "gemini-live";
}

export function isVoiceScenario(value: unknown): value is VoiceScenarioId {
  return value === "films" || value === "orchestration";
}

export type VoiceSessionGrant =
  | { engine: "gpt-live"; model: string; sessionId: string; sdp: string }
  | { engine: "gemini-live"; model: string; token: string; setup: Record<string, unknown> };

export interface VoiceServiceDeps {
  openAiKey: () => string | null;
  geminiKey: () => string | null;
  fetch?: typeof fetch;
  now?: () => number;
  connectUpstream?: (url: string, headers: Record<string, string>) => WebSocket;
}

export interface VoiceClientSocket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

const GPT_LIVE_SOCKET_URL = "wss://api.openai.com/v1/live/sessions";
export const GPT_LIVE_IDLE_TIMEOUT_S = 20;
// Le typage DOM masque la surcharge de Bun qui accepte des en-têtes HTTP.
const BunWebSocket = WebSocket as unknown as new (url: string, options: Bun.WebSocketOptions) => WebSocket;
export const GPT_LIVE_SOCKET_RATE = 24_000;

export class GptLiveRelay {
  private upstream: WebSocket | null = null;
  private pending: string[] = [];
  private closed = false;

  constructor(
    private key: string,
    private scenario: VoiceScenarioId,
    private connect: (url: string, headers: Record<string, string>) => WebSocket,
  ) {}

  attach(client: VoiceClientSocket): void {
    const upstream = this.connect(GPT_LIVE_SOCKET_URL, { authorization: `Bearer ${this.key}` });
    this.upstream = upstream;
    upstream.addEventListener("open", () => {
      upstream.send(JSON.stringify({
        type: "session.start",
        event_id: "pupitre_start",
        session: {
          model: VOICE_ENGINES["gpt-live"].model,
          instructions: voiceInstructions(this.scenario),
          audio: { format: { type: "audio/pcm", rate: GPT_LIVE_SOCKET_RATE } },
          delegation: { type: "client" },
        },
      }));
      for (const message of this.pending) upstream.send(message);
      this.pending = [];
    });
    upstream.addEventListener("message", (event) => {
      if (!this.closed) client.send(String(event.data));
    });
    upstream.addEventListener("error", () => {
      if (!this.closed) client.send(JSON.stringify({ type: "error", error: { message: "connexion GPT-Live perdue" } }));
    });
    upstream.addEventListener("close", (event) => {
      if (this.closed) return;
      this.closed = true;
      client.close(1000, event.reason.slice(0, 120));
    });
  }

  fromClient(message: string): void {
    if (this.upstream?.readyState === WebSocket.OPEN) this.upstream.send(message);
    else if (!this.closed) this.pending.push(message);
  }

  detach(): void {
    this.closed = true;
    this.upstream?.close(1000);
  }
}

class VoiceError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export class VoiceService {
  constructor(private deps: VoiceServiceDeps) {}

  async handle(request: Request, pathname: string): Promise<Response | null> {
    if (pathname !== "/api/voice/session" || request.method !== "POST") return null;
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    try {
      if (!body || !isVoiceEngine(body.engine)) throw new VoiceError(400, "moteur vocal inconnu");
      const scenario = isVoiceScenario(body.scenario) ? body.scenario : "orchestration";
      const grant = body.engine === "gpt-live"
        ? await this.openGptLive(scenario, body.sdp)
        : await this.openGeminiLive(scenario);
      return Response.json(grant, { status: 201 });
    } catch (error) {
      if (error instanceof VoiceError) return Response.json({ error: error.message }, { status: error.status });
      throw error;
    }
  }

  openRelay(scenario: unknown): GptLiveRelay | { status: number; error: string } {
    const key = this.deps.openAiKey();
    if (!key) return { status: 503, error: "clé OpenAI absente des réglages" };
    const connect = this.deps.connectUpstream
      ?? ((url: string, headers: Record<string, string>) => new BunWebSocket(url, { headers }));
    return new GptLiveRelay(key, isVoiceScenario(scenario) ? scenario : "orchestration", connect);
  }

  private get fetch(): typeof fetch {
    return this.deps.fetch ?? fetch;
  }

  private async openGptLive(scenario: VoiceScenarioId, sdp: unknown): Promise<VoiceSessionGrant> {
    if (typeof sdp !== "string" || sdp.trim() === "") throw new VoiceError(400, "offre WebRTC manquante");
    const key = this.deps.openAiKey();
    if (!key) throw new VoiceError(503, "clé OpenAI absente des réglages");
    const model = VOICE_ENGINES["gpt-live"].model;
    const response = await this.fetch("https://api.openai.com/v1/live/sessions", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({
        session: {
          model,
          instructions: voiceInstructions(scenario),
          delegation: { type: "client" },
          wake_policy: { type: "speech" },
          idle_timeout_s: GPT_LIVE_IDLE_TIMEOUT_S,
        },
        transport: { type: "webrtc", sdp },
      }),
    });
    if (!response.ok) throw new VoiceError(502, `OpenAI refuse la session (${response.status}) : ${await errorText(response)}`);
    const result = await response.json() as { session?: { id?: string }; transport?: { sdp?: string } };
    if (!result.session?.id || !result.transport?.sdp) throw new VoiceError(502, "réponse OpenAI incomplète");
    return { engine: "gpt-live", model, sessionId: result.session.id, sdp: result.transport.sdp };
  }

  private async openGeminiLive(scenario: VoiceScenarioId): Promise<VoiceSessionGrant> {
    const key = this.deps.geminiKey();
    if (!key) throw new VoiceError(503, "clé Gemini absente des réglages");
    const now = this.deps.now?.() ?? Date.now();
    const response = await this.fetch("https://generativelanguage.googleapis.com/v1beta/auth_tokens", {
      method: "POST",
      headers: { "x-goog-api-key": key, "content-type": "application/json" },
      body: JSON.stringify({
        uses: 1,
        expireTime: new Date(now + 30 * 60_000).toISOString(),
        newSessionExpireTime: new Date(now + 60_000).toISOString(),
      }),
    });
    if (!response.ok) throw new VoiceError(502, `Google refuse le jeton (${response.status}) : ${await errorText(response)}`);
    const result = await response.json() as { name?: string };
    if (!result.name) throw new VoiceError(502, "jeton Gemini manquant");
    const model = VOICE_ENGINES["gemini-live"].model;
    return {
      engine: "gemini-live",
      model,
      token: result.name,
      setup: {
        model: `models/${model}`,
        generationConfig: { responseModalities: ["AUDIO"], speechConfig: { languageCode: "fr-FR" } },
        systemInstruction: { parts: [{ text: voiceInstructions(scenario) }] },
        tools: [{ functionDeclarations: [GEMINI_TOOL] }],
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        realtimeInputConfig: {
          automaticActivityDetection: { endOfSpeechSensitivity: "END_SENSITIVITY_LOW", silenceDurationMs: 1600 },
        },
      },
    };
  }
}

async function errorText(response: Response): Promise<string> {
  const text = await response.text().catch(() => "");
  return text.slice(0, 300);
}
