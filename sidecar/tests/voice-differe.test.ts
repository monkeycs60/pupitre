import { expect, test } from "bun:test";
import { cleanTranscript, LocalSpeech, pcm16ToWav, wavSeconds, whisperContext } from "../src/speech";
import { VoiceDiffere, type VoiceDiffereDeps } from "../src/voice-differe";

type Turn = { conversationId: string; prompt: string; options: unknown };

function harness(outcome: { state: "done" | "error"; cancelled?: boolean; error?: string } = { state: "done" }) {
  const events = new Map<string, Array<{ type: string; text?: string }>>();
  const turns: Turn[] = [];
  const created: Array<Record<string, unknown>> = [];
  let running = false;
  const deps: VoiceDiffereDeps = {
    speech: {
      transcribe: async (wav) => ({ text: `transcrit ${wav.length} octets`, ms: 12 }),
      speak: async (text, voice) => ({ wav: pcm16ToWav(new Uint8Array(48_000), 24_000), seconds: 1, usd: voice === "google" ? 0.01 : 0 }),
    },
    conversations: {
      create: ((input: Record<string, unknown>) => {
        created.push(input);
        events.set("conv-1", []);
        return { id: "conv-1" };
      }) as never,
      get: ((id: string) => events.has(id) ? { id } : null) as never,
      listEvents: ((id: string) => events.get(id) ?? []) as never,
    },
    runner: {
      runTurn: (async (conversationId: string, prompt: string, _images: string[], _attachments: unknown[], options: unknown) => {
        turns.push({ conversationId, prompt, options });
        events.get(conversationId)!.push({ type: "text-final", text: `réponse ${turns.length}` });
        return outcome;
      }) as never,
      isRunning: () => running,
    },
    projects: { list: () => [{ id: "p-code", path: "/home/clement/Desktop/pupitre" }, { id: "p-maison", path: "/home/clement/maison" }] },
  };
  return { service: new VoiceDiffere(deps), turns, created, setRunning: (value: boolean) => { running = value; } };
}

function post(path: string, body: unknown): [Request, string] {
  return [new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }), path];
}

test("premier tour : conversation Claude dans la Maison, sans bloc de format Pupitre", async () => {
  const { service, turns, created } = harness();

  const response = await service.handle(...post("/api/voice/turn", { conversationId: null, scenario: "films", text: "" }));

  expect(await response!.json()).toEqual({ conversationId: "conv-1", text: "réponse 1", cancelled: false });
  expect(created[0]).toMatchObject({ projectId: "p-maison", provider: "claude", model: "sonnet-5.5", effort: "low" });
  expect(turns[0]!.options).toEqual({ responseFormat: false });
  expect(turns[0]!.prompt).toContain("wiki/films.md");
  expect(turns[0]!.prompt).toContain("Commence : salue Clément");
});

test("tour suivant : la réplique part dans la même conversation", async () => {
  const { service, turns } = harness();
  await service.handle(...post("/api/voice/turn", { conversationId: null, scenario: "orchestration", text: "" }));

  const response = await service.handle(...post("/api/voice/turn", { conversationId: "conv-1", scenario: "orchestration", text: "Où en est le budget ?" }));

  expect(await response!.json()).toEqual({ conversationId: "conv-1", text: "réponse 2", cancelled: false });
  expect(turns[1]!.prompt).toBe("Clément : Où en est le budget ?");
});

test("un tour annulé rend une réponse vide marquée annulée", async () => {
  const { service } = harness({ state: "done", cancelled: true });

  const response = await service.handle(...post("/api/voice/turn", { conversationId: null, scenario: "films", text: "" }));

  expect(await response!.json()).toEqual({ conversationId: "conv-1", text: "", cancelled: true });
});

test("une réplique pendant que l'agent répond encore est refusée", async () => {
  const { service, setRunning } = harness();
  await service.handle(...post("/api/voice/turn", { conversationId: null, scenario: "films", text: "" }));
  setRunning(true);

  const response = await service.handle(...post("/api/voice/turn", { conversationId: "conv-1", scenario: "films", text: "suite" }));

  expect(response!.status).toBe(409);
});

test("fin d'appel : le rangement part sans attendre la réponse", async () => {
  const { service, turns } = harness();
  await service.handle(...post("/api/voice/turn", { conversationId: null, scenario: "films", text: "" }));

  const response = await service.handle(...post("/api/voice/turn", { conversationId: "conv-1", scenario: "films", text: "", closing: true }));

  expect(await response!.json()).toEqual({ conversationId: "conv-1", text: "", cancelled: false });
  expect(turns[1]!.prompt).toContain("L'appel vocal est terminé");
  expect(turns[1]!.prompt).toContain("Commit puis push");
});

test("sans projet Maison, le premier tour échoue proprement", async () => {
  const { service } = harness();
  (service as unknown as { deps: VoiceDiffereDeps }).deps.projects = { list: () => [] };

  const response = await service.handle(...post("/api/voice/turn", { conversationId: null, scenario: "films", text: "" }));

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
  expect(whisperContext(2)).toBe(768);
  expect(whisperContext(15)).toBe(832);
  expect(whisperContext(40)).toBe(1500);
});

test("Whisper : les hallucinations connues des silences sont écartées", () => {
  expect(cleanTranscript(" Sous-titres réalisés par la communauté d'Amara.org ")).toBe("");
  expect(cleanTranscript("[Musique]")).toBe("");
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
