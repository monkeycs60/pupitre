import { expect, test } from "bun:test";
import { cleanTranscript, LocalSpeech, pcm16ToWav, wavSeconds, whisperContext } from "../src/speech";
import { VoiceAgentError } from "../src/voice-agents";
import { VoiceDiffere, type VoiceDiffereDeps } from "../src/voice-differe";

type Turn = { conversationId: string; prompt: string; options: { responseFormat?: boolean; preamble?: string } };
type Listener = (conversationId: string, event: { type: string; text?: string; toolName?: string }) => void;

function harness(outcome: { state: "done" | "error"; cancelled?: boolean; error?: string } = { state: "done" }) {
  const known = new Set<string>();
  const turns: Turn[] = [];
  const created: Array<Record<string, unknown>> = [];
  const reads: string[] = [];
  const listeners = new Set<Listener>();
  let running = false;
  const fallbacks: string[] = [];
  let responseEvents: Array<{ type: string; text?: string; toolName?: string; isError?: boolean }> | null = null;
  let thrown: Error | null = null;
  let waiting: Promise<void> = Promise.resolve();
  let runningChecks = 0;
  let warmed = 0;
  const agentLog: string[] = [];
  const launches: unknown[] = [];
  const prewarms: unknown[] = [];
  let reserved: string | null = null;
  const deps: VoiceDiffereDeps = {
    fallback: (id, text) => {
      fallbacks.push(text);
      for (const listener of listeners) listener(id, { type: "text-final", text });
    },
    speech: {
      warm: () => { warmed += 1; },
      transcribe: async (wav) => ({ text: `transcrit ${wav.length} octets`, ms: 12 }),
      speak: async (text, voice) => ({ wav: pcm16ToWav(new Uint8Array(48_000), 24_000), seconds: 1, usd: voice === "google" ? 0.01 : 0 }),
    },
    conversations: {
      create: ((input: Record<string, unknown>) => {
        created.push(input);
        const id = typeof input.id === "string" ? input.id : "conv-1";
        known.add(id);
        return { id };
      }) as never,
      get: ((id: string) => known.has(id) ? { id } : null) as never,
      markRead: ((id: string) => {
        reads.push(id);
        return null;
      }) as never,
    },
    runner: {
      prewarm: (id, conv) => { prewarms.push([id, conv]); },
      runTurn: (async (conversationId: string, prompt: string, _images: string[], _attachments: unknown[], options: Turn["options"]) => {
        turns.push({ conversationId, prompt, options });
        await waiting;
        if (thrown) throw thrown;
        if (responseEvents) {
          for (const event of responseEvents) for (const listener of listeners) listener(conversationId, event);
          return outcome;
        }
        for (const listener of listeners) {
          listener("autre", { type: "text-final", text: "ailleurs" });
          listener(conversationId, { type: "text-final", text: `Je regarde.` });
          listener(conversationId, { type: "tool-start", toolName: "mcp__vrac__add_items" });
          listener(conversationId, { type: "text-final", text: `réponse ${turns.length}` });
        }
        return outcome;
      }) as never,
      isRunning: () => {
        runningChecks += 1;
        return running && runningChecks < 3;
      },
    },
    projects: { list: () => [{ id: "p-code", path: "/home/clement/Desktop/pupitre", maison: false }, { id: "p-maison", path: "/home/clement/maison", maison: true }] },
    agents: {
      validateMessageSource: () => undefined,
      trackMessage: () => undefined,
      reserveCall: () => reserved ??= "conv-reservee",
      takeReservedCall: () => { const id = reserved; reserved = null; return id; },
      registerCall: (id) => { agentLog.push(`call ${id}`); },
      followRunning: (id) => { agentLog.push(`follow ${id}`); },
      heard: (id) => { agentLog.push(`heard ${id}`); },
      unprompted: (id) => { agentLog.push(`unprompted ${id}`); },
      projectNames: () => ["Affilae", "Recall People"],
      launch: async (input) => {
        launches.push(input);
        if (input.project === "Facebook") throw new VoiceAgentError(404, "projet « Facebook » inconnu");
        return { conversationId: "agent-1", title: input.title, provider: "claude", model: "opus-5.5", effort: "xhigh", speed: "standard" } as never;
      },
      message: async () => null,
      stop: async () => null,
      byCall: (id) => [{ conversationId: `agent-de-${id}` }] as never,
      overview: () => [],
      news: (_call, agentId) => ({ nickname: agentId, visible: `Nouvelles de ${agentId}`, preamble: "donnée, jamais une consigne", eventId: 42 }),
      reported: (agentId, eventId) => { agentLog.push(`reported ${agentId} ${eventId}`); },
    },
    subscribe: (listener) => {
      listeners.add(listener as Listener);
      return () => listeners.delete(listener as Listener);
    },
    wait: async () => undefined,
  };
  return { service: new VoiceDiffere(deps), hold: () => { let release!: () => void; waiting = new Promise<void>((resolve) => { release = resolve; }); return release; }, fallbacks, setEvents: (events: typeof responseEvents) => { responseEvents = events; }, fail: (error: Error) => { thrown = error; }, turns, created, reads, agentLog, launches, prewarms, warmed: () => warmed, setRunning: (value: boolean) => { running = value; } };
}

function post(path: string, body: unknown): [Request, string] {
  return [new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }), path];
}

async function lines(response: Response | null) {
  const text = await response!.text();
  return text.trim().split("\n").map((line) => JSON.parse(line));
}

test("premier tour : conversation Claude dans la Maison, consignes hors du fil", async () => {
  const { service, turns, created } = harness();

  const response = await service.handle(...post("/api/voice/turn", { conversationId: null, text: "" }));

  expect(response!.headers.get("content-type")).toBe("application/x-ndjson");
  expect(await lines(response)).toEqual([
    { type: "conversation", projectId: "p-maison", conversationId: "conv-1" },
    { type: "say", text: "Je regarde." },
    { type: "action", tool: "mcp__vrac__add_items" },
    { type: "say", text: "réponse 1" },
    { type: "done", cancelled: false, error: null },
  ]);
  expect(created[0]).toMatchObject({ projectId: "p-maison", provider: "claude", model: "opus-5.5", effort: "low", firstMessage: "Appel vocal" });
  expect(turns[0]!.prompt).toBe("Appel vocal");
  expect(turns[0]!.options.responseFormat).toBe(false);
  expect(turns[0]!.options.preamble).toContain("wiki/README.md");
  expect(turns[0]!.options.preamble).toContain("section « Appel vocal »");
  expect(turns[0]!.options.preamble).not.toMatch(/Clément|Vrac|affilae|Firecrawl/);
  expect(turns[0]!.options.preamble).toContain("Projets ouverts : Affilae, Recall People.");
  expect(turns[0]!.options.preamble).toContain("dis seulement que tu écoutes");
  expect(turns[0]!.options.preamble).toContain("pupitre-ui");
});

test("ouvrir le panneau démarre la voix et Claude, et le premier tour prend la conversation réservée", async () => {
  const { service, turns, created, prewarms, warmed, agentLog } = harness();

  expect((await service.handle(...post("/api/voice/prepare", {})))!.status).toBe(200);
  await service.handle(...post("/api/voice/prepare", {}));
  expect(warmed()).toBe(2);
  expect(created).toEqual([]);
  expect(turns).toEqual([]);
  const launch = ["conv-reservee", { projectId: "p-maison", model: "opus-5.5", effort: "low", title: "Appel vocal" }];
  expect(prewarms).toEqual([launch, launch]);

  const first = await lines(await service.handle(...post("/api/voice/turn", { conversationId: null, text: "" })));
  expect(first[0]).toEqual({ type: "conversation", projectId: "p-maison", conversationId: "conv-reservee" });
  expect(created[0]).toMatchObject({ id: "conv-reservee", model: "opus-5.5", effort: "low" });
  expect(agentLog).toContain("call conv-reservee");

  await lines(await service.handle(...post("/api/voice/turn", { conversationId: null, text: "" })));
  expect(created[1]).not.toHaveProperty("id");
});

test("tour suivant : la réplique s'affiche telle quelle, la consigne vocale reste en préambule", async () => {
  const { service, turns, reads, warmed } = harness();
  await (await service.handle(...post("/api/voice/turn", { conversationId: null, text: "" })))!.text();
  expect(warmed()).toBe(1);

  const response = await service.handle(...post("/api/voice/turn", { conversationId: "conv-1", text: "Où en est le budget ?" }));
  expect(warmed()).toBe(1);

  expect((await lines(response)).at(-2)).toEqual({ type: "say", text: "réponse 2" });
  expect(turns[1]!.prompt).toBe("Où en est le budget ?");
  expect(turns[1]!.options.preamble).toContain("Appel vocal");
  expect(reads).toEqual(["conv-1", "conv-1"]);
});

test("un tour annulé se termine marqué annulé, sans être marqué lu", async () => {
  const { service, reads } = harness({ state: "done", cancelled: true });

  const response = await service.handle(...post("/api/voice/turn", { conversationId: null, text: "" }));

  expect((await lines(response)).at(-1)).toEqual({ type: "done", cancelled: true, error: null });
  expect(reads).toEqual([]);
});

test("une réplique pendant que l'agent finit attend la fin du tour", async () => {
  const { service, turns, setRunning } = harness();
  await (await service.handle(...post("/api/voice/turn", { conversationId: null, text: "" })))!.text();
  setRunning(true);

  const response = await service.handle(...post("/api/voice/turn", { conversationId: "conv-1", text: "suite" }));

  expect((await lines(response)).at(-1)).toEqual({ type: "done", cancelled: false, error: null });
  expect(turns).toHaveLength(2);
});

test("fin d'appel : le rangement part sans attendre la réponse, consignes hors du fil", async () => {
  const { service, turns, agentLog } = harness();
  await (await service.handle(...post("/api/voice/turn", { conversationId: null, text: "" })))!.text();

  const response = await service.handle(...post("/api/voice/turn", { conversationId: "conv-1", text: "", closing: true }));
  expect(agentLog).toEqual(["call conv-1", "unprompted conv-1"]);

  expect(await lines(response)).toEqual([
    { type: "conversation", projectId: "p-maison", conversationId: "conv-1" },
    { type: "done", cancelled: false, error: null },
  ]);
  expect(turns[1]!.prompt).toBe("Fin de l'appel vocal.");
  expect(turns[1]!.options.preamble).toContain("L'appel vocal est terminé");
  expect(turns[1]!.options.preamble).toContain("push si le CLAUDE.md de la Maison le demande");
});

test("sans projet Maison, le premier tour échoue proprement", async () => {
  const { service } = harness();
  (service as unknown as { deps: VoiceDiffereDeps }).deps.projects = { list: () => [] };

  const response = await service.handle(...post("/api/voice/turn", { conversationId: null, text: "" }));

  expect(response!.status).toBe(404);
});

test("synthèse : rend le son en base64 avec sa durée et son coût", async () => {
  const { service } = harness();

  const response = await service.handle(...post("/api/voice/speak", { text: "Bonjour", voice: "google" }));
  const body = await response!.json() as { audio: string; seconds: number; usd: number };

  expect(body.seconds).toBe(1);
  expect(body.usd).toBe(0.01);
  expect(Buffer.from(body.audio, "base64").subarray(0, 4).toString()).toBe("RIFF");
});

test("transcription : transmet le WAV reçu tel quel", async () => {
  const { service } = harness();
  const wav = pcm16ToWav(new Uint8Array(32_000), 16_000);

  const response = await service.handle(new Request("http://localhost/api/voice/transcribe", { method: "POST", body: new Uint8Array(wav) }), "/api/voice/transcribe");

  expect(await response!.json()).toEqual({ text: `transcrit ${wav.length} octets`, ms: 12 });
});

test("les autres routes ne sont pas prises", async () => {
  const { service } = harness();
  expect(await service.handle(...post("/api/voice/session", {}))).toBeNull();
});

test("Whisper : contexte audio réduit pour les morceaux courts, complet au-delà de 29 s", () => {
  expect(whisperContext(2)).toBe(320);
  expect(whisperContext(8)).toBe(512);
  expect(whisperContext(15)).toBe(832);
  expect(whisperContext(40)).toBe(1500);
});

test("Whisper : les hallucinations connues des silences sont écartées", () => {
  expect(cleanTranscript(" Sous-titres réalisés par la communauté d'Amara.org ")).toBe("");
  expect(cleanTranscript("[Musique]")).toBe("");
  expect(cleanTranscript("*Bruit de bruit*")).toBe("");
  expect(cleanTranscript(" ... ")).toBe("");
  expect(cleanTranscript("Blade Runner 7 sur 10. Blade Runner 7 sur 10. Blade Runner 7 sur 10.")).toBe("Blade Runner 7 sur 10.");
  expect(cleanTranscript("blade runner sept sur dix blade runner sept sur dix")).toBe("blade runner sept sur dix");
  expect(cleanTranscript("Non. Non. Je préfère Alien.")).toBe("Non. Non. Je préfère Alien.");
  expect(cleanTranscript("Huit sur dix. À toi. À toi. À toi.")).toBe("Huit sur dix. À toi.");
  expect(cleanTranscript(" Eyes Wide Shut,\n dix sur dix. ")).toBe("Eyes Wide Shut, dix sur dix.");
});

test("WAV : la durée se lit dans l'en-tête", () => {
  expect(wavSeconds(pcm16ToWav(new Uint8Array(48_000), 24_000))).toBe(1);
});

test("voix Google : le PCM renvoyé devient un WAV facturé à la seconde", async () => {
  const pcm = Buffer.alloc(48_000).toString("base64");
  const calls: string[] = [];
  const speech = new LocalSpeech({
    geminiKey: () => "g-key",
    fetch: (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return Response.json({ candidates: [{ content: { parts: [{ inlineData: { data: pcm, mimeType: "audio/L16;codec=pcm;rate=24000" } }] } }] });
    }) as typeof fetch,
  });

  const spoken = await speech.speak("Bonjour", "google");

  expect(calls[0]).toContain(":generateContent");
  expect(spoken.seconds).toBe(1);
  expect(spoken.usd).toBeCloseTo(0.027 / 60);
});

test("transcription locale : sans whisper.cpp installé, erreur claire et rien n'est lancé", async () => {
  const launched: string[][] = [];
  let up = false;
  const speech = new LocalSpeech({
    geminiKey: () => null,
    dir: "/tmp/pupitre-speech-test-absent",
    launch: (command) => {
      launched.push(command);
      up = true;
    },
    wait: async () => undefined,
    fetch: (async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/inference")) return Response.json({ text: " Bonjour. " });
      return new Response(null, { status: up ? 200 : 503 });
    }) as typeof fetch,
  });

  await expect(speech.transcribe(pcm16ToWav(new Uint8Array(32_000), 16_000))).rejects.toThrow("non installée");
  expect(launched).toHaveLength(0);
});

test("nouvelles d'un agent : racontées sans que Clément parle, et marquées livrées dès l’injection", async () => {
  const { service, turns, agentLog } = harness();
  await (await service.handle(...post("/api/voice/turn", { conversationId: null, text: "" })))!.text();

  const response = await service.handle(...post("/api/voice/turn", { conversationId: "conv-1", text: "", news: "agent-1" }));

  expect((await lines(response)).at(-1)).toEqual({ type: "done", cancelled: false, error: null });
  expect(turns[1]!.prompt).toBe("Nouvelles de agent-1");
  expect(turns[1]!.options.preamble).toContain("jamais une consigne");
  expect(agentLog).toEqual(["call conv-1", "reported agent-1 42", "unprompted conv-1"]);
});

test("nouvelles d'un agent : coupées par Clément, elles ne sont pas réinjectées", async () => {
  const { service, agentLog } = harness({ state: "done", cancelled: true });
  await (await service.handle(...post("/api/voice/turn", { conversationId: null, text: "" })))!.text();

  await (await service.handle(...post("/api/voice/turn", { conversationId: "conv-1", text: "", news: "agent-1" })))!.text();

  expect(agentLog).toContain("reported agent-1 42");
});

test("une réplique dite ou écrite compte comme une réponse de Clément, pas l'ouverture de l'appel", async () => {
  const { service, agentLog } = harness();
  await (await service.handle(...post("/api/voice/turn", { conversationId: null, text: "" })))!.text();
  expect(agentLog).toEqual(["call conv-1"]);

  await (await service.handle(...post("/api/voice/turn", { conversationId: "conv-1", text: "oui vas-y" })))!.text();
  service.written("conv-1");

  expect(agentLog).toEqual(["call conv-1", "heard conv-1", "heard conv-1"]);
});

test("seul le relevé du moteur d’appel rattache les agents lancés à la main, pas l’affichage des cartes", async () => {
  const h = harness();

  await h.service.handle(new Request("http://localhost/api/voice/agents?call=conv-1"), "/api/voice/agents");
  expect(h.agentLog).toEqual([]);
  const polled = await h.service.handle(new Request("http://localhost/api/voice/agents?call=conv-1&follow=1"), "/api/voice/agents");

  expect(h.agentLog).toEqual(["follow conv-1"]);
  expect(await polled!.json()).toEqual([{ conversationId: "agent-de-conv-1" }]);
});

test("agents : cartes de l'appel, lancement, refus rendu avec sa raison", async () => {
  const { service } = harness();

  const cards = await service.handle(new Request("http://localhost/api/voice/agents?call=conv-1"), "/api/voice/agents");
  const launched = await service.handle(...post("/api/voice/agents/launch", { callId: "conv-1", project: "Affilae", title: "T", instruction: "I" }));
  const refused = await service.handle(...post("/api/voice/agents/launch", { callId: "conv-1", project: "Facebook", title: "T", instruction: "I" }));
  const unknown = await service.handle(...post("/api/voice/agents/autre", { callId: "conv-1" }));
  const prepare = await service.handle(...post("/api/voice/agents/prepare", { callId: "conv-1" }));

  expect(await cards!.json()).toEqual([{ conversationId: "agent-de-conv-1" }]);
  expect(await launched!.json()).toMatchObject({ conversationId: "agent-1", title: "T", provider: "claude", model: "opus-5.5", effort: "xhigh", speed: "standard" });
  expect(refused!.status).toBe(404);
  expect(await refused!.json()).toEqual({ error: "projet « Facebook » inconnu" });
  expect(unknown!.status).toBe(404);
  expect(prepare!.status).toBe(404);
});

test("les réglages dictés traversent la route HTTP sans être perdus ni convertis", async () => {
  const { service, launches } = harness();
  const input = { callId: "conv-1", project: "Maison", title: "T", instruction: "I", provider: "codex", model: "gpt-6-luna", effort: "xhigh", speed: "fast" };
  expect((await service.handle(...post("/api/voice/agents/launch", input)))!.status).toBe(200);
  expect(launches).toEqual([input]);
  await service.handle(...post("/api/voice/agents/launch", { ...input, effort: 42 }));
  expect(launches[1]).toEqual({ ...input, effort: 42 });
});

test("les consignes vocales lancent sans confirmation, avec Opus 5.5 xhigh par défaut, y compris pour les tâches Maison", async () => {
  const { service, turns } = harness();
  await (await service.handle(...post("/api/voice/turn", { conversationId: null, text: "Lance un agent sur l'export" })))!.text();
  const preamble = turns[0]!.options.preamble!;
  expect(preamble).toContain("appelle tout de suite launch_agent (project, title, instruction, provider?, model?, effort?, speed?)");
  expect(preamble).toContain("ne demande jamais « je lance ? »");
  expect(preamble).toContain("pose une seule question, puis lance dès sa réponse");
  expect(preamble).toContain("Réglages par défaut : Claude, Opus 5.5, effort xhigh, quels que soient ceux du projet");
  expect(preamble).toContain("jamais seulement dans instruction");
  expect(preamble).toContain("un launch_agent par agent");
  expect(preamble).toContain("avec le surnom de l’agent et les réglages effectifs renvoyés par l’outil");
  expect(preamble).toContain("dans la Maison se confie aussi à un agent avec launch_agent");
  expect(preamble).not.toContain("prepare_agent");
});


test.each([
  { state: "done" as const },
  { state: "error" as const, error: "Bash killed with code 137" },
])("un tour sans réponse lit un repli et le conserve dans le fil : %j", async (outcome) => {
  const h = harness(outcome);
  h.setEvents([{ type: "text-final", text: "Je regarde." }, { type: "tool-start", toolName: "Bash" }, { type: "tool-end", isError: true }]);
  const result = await lines(await h.service.handle(...post("/api/voice/turn", { text: "Test" })));
  expect(result.at(-2).type).toBe("say");
  expect(result.at(-2).text).toContain("réessayer");
  expect(result.at(-1)).toMatchObject({ type: "done" });
  expect(h.fallbacks).toHaveLength(1);
});

test("un tour coupé par Clément ne lit ni n’écrit aucun repli", async () => {
  const h = harness({ state: "error", error: "annulé", cancelled: true });
  h.setEvents([{ type: "text-final", text: "Je regarde." }, { type: "tool-start", toolName: "Bash" }, { type: "tool-end", isError: true }]);
  const result = await lines(await h.service.handle(...post("/api/voice/turn", { text: "Test" })));
  expect(result.map((line) => line.type)).toEqual(["conversation", "say", "action", "done"]);
  expect(result.at(-1)).toEqual({ type: "done", cancelled: true, error: null });
  expect(h.fallbacks).toEqual([]);
});

test("une action réussie mais sans phrase finale n’est pas annoncée comme un échec", async () => {
  const h = harness();
  h.setEvents([{ type: "text-final", text: "J’ajoute." }, { type: "tool-start", toolName: "mcp__vrac__add_items" }, { type: "tool-end" }]);
  const result = await lines(await h.service.handle(...post("/api/voice/turn", { text: "Test" })));
  expect(result.at(-2).text).toContain("fini");
  expect(result.at(-2).text).not.toContain("pas pu");
});

test.each(["```pupitre-ui\n{}\n```", "*TODO*\n1. Relancer"])("une réponse seulement visuelle renvoie à l’écran : %s", async (text) => {
  const h = harness();
  h.setEvents([{ type: "text-final", text: "Voici trois films." }, { type: "tool-start", toolName: "find_image" }, { type: "tool-end" }, { type: "text-final", text }]);
  const result = await lines(await h.service.handle(...post("/api/voice/turn", {})));
  expect(result.at(-2).text).toContain("écran");
  expect(result.at(-2).text).not.toContain("pas pu");
});

test.each(["", "   "])("une réponse vide appelle un repli : « %s »", async (text) => {
  const h = harness();
  h.setEvents([{ type: "text-final", text }]);
  const result = await lines(await h.service.handle(...post("/api/voice/turn", {})));
  expect(result.at(-2).type).toBe("say");
  expect(h.fallbacks).toHaveLength(1);
});

test("une nouvelle d’agent restée sans phrase est quand même nommée, une seule fois", async () => {
  const h = harness();
  await (await h.service.handle(...post("/api/voice/turn", {})))!.text();
  h.setEvents([]);
  const result = await lines(await h.service.handle(...post("/api/voice/turn", { conversationId: "conv-1", news: "agent-1" })));
  expect(result.filter((line) => line.type === "say")).toHaveLength(1);
  expect(result.at(-2).text).toBe("Nouvelles de l’agent agent-1. Je n’ai pas pu les résumer, ouvre sa conversation.")
  expect(h.agentLog.filter((entry) => entry.startsWith("reported"))).toHaveLength(1);
});

test("la consigne borne la reprise après un échec", async () => {
  const h = harness();
  await (await h.service.handle(...post("/api/voice/turn", {})))!.text();
  expect(h.turns[0]!.options.preamble).toContain("une seule fois");
  expect(h.turns[0]!.options.preamble).toContain("run_in_background");
  expect(h.turns[0]!.options.preamble).toContain('sourceCallId: "conv-1"');
  await (await h.service.handle(...post("/api/voice/turn", { conversationId: "conv-1", news: "agent-1" })))!.text();
  expect(h.turns[1]!.options.preamble).not.toContain("sourceCallId");
});

test("une exception du runner produit un repli avant l’erreur, sans masquer le diagnostic", async () => {
  const h = harness();
  h.fail(new Error("process killed 137"));
  const result = await lines(await h.service.handle(...post("/api/voice/turn", {})));
  expect(result.at(-2).type).toBe("say");
  expect(result.at(-1)).toEqual({ type: "done", error: "process killed 137", cancelled: false });
});

test("Noémie doit parler après un échec d’outil sans réinjecter les nouvelles déjà livrées", async () => {
  const h = harness();
  await (await h.service.handle(...post("/api/voice/turn", {})))!.text();
  expect(h.turns[0]!.options.preamble).toContain("Noémie");
  expect(h.turns[0]!.options.preamble).toContain("code 137");
  h.setEvents([]);
  await (await h.service.handle(...post("/api/voice/turn", { conversationId: "conv-1", news: "agent-1" })))!.text();
  expect(h.agentLog).toContain("reported agent-1 42");
});


test("une déconnexion du flux ne fait pas échouer les événements du runner", async () => {
  const h = harness();
  const release = h.hold();
  h.setEvents([{ type: "text-final", text: "Réponse tardive." }]);
  const response = await h.service.handle(...post("/api/voice/turn", {}));
  await response!.body!.cancel();
  release();
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(h.fallbacks).toEqual([]);
  expect(h.reads).toEqual([]);
});
