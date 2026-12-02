import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanTranscript, LocalSpeech, pcm16ToWav, wavSeconds, whisperContext } from "../src/speech";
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
  let runningChecks = 0;
  let warmed = 0;
  const deps: VoiceDiffereDeps = {
    speech: {
      warm: () => { warmed += 1; },
      transcribe: async (wav) => ({ text: `transcrit ${wav.length} octets`, ms: 12 }),
      speak: async (text, voice) => ({ wav: pcm16ToWav(new Uint8Array(48_000), 24_000), seconds: 1, usd: voice === "google" ? 0.01 : 0 }),
    },
    conversations: {
      create: ((input: Record<string, unknown>) => {
        created.push(input);
        known.add("conv-1");
        return { id: "conv-1" };
      }) as never,
      get: ((id: string) => known.has(id) ? { id } : null) as never,
      markRead: ((id: string) => {
        reads.push(id);
        return null;
      }) as never,
    },
    runner: {
      runTurn: (async (conversationId: string, prompt: string, _images: string[], _attachments: unknown[], options: Turn["options"]) => {
        turns.push({ conversationId, prompt, options });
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
    projects: { list: () => [{ id: "p-code", path: "/home/clement/Desktop/pupitre" }, { id: "p-maison", path: "/home/clement/maison" }] },
    subscribe: (listener) => {
      listeners.add(listener as Listener);
      return () => listeners.delete(listener as Listener);
    },
    wait: async () => undefined,
  };
  return { service: new VoiceDiffere(deps), turns, created, reads, warmed: () => warmed, setRunning: (value: boolean) => { running = value; } };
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

  const response = await service.handle(...post("/api/voice/turn", { conversationId: null, scenario: "films", text: "" }));

  expect(response!.headers.get("content-type")).toBe("application/x-ndjson");
  expect(await lines(response)).toEqual([
    { type: "conversation", projectId: "p-maison", conversationId: "conv-1" },
    { type: "say", text: "Je regarde." },
    { type: "action", tool: "mcp__vrac__add_items" },
    { type: "say", text: "réponse 1" },
    { type: "done", cancelled: false, error: null },
  ]);
  expect(created[0]).toMatchObject({ projectId: "p-maison", provider: "claude", model: "sonnet-5.5", effort: "low", firstMessage: "Appel vocal : interview films" });
  expect(turns[0]!.prompt).toBe("Appel vocal : interview films");
  expect(turns[0]!.options.responseFormat).toBe(false);
  expect(turns[0]!.options.preamble).toContain("wiki/films.md");
  expect(turns[0]!.options.preamble).toContain("Commence : salue Clément");
  expect(turns[0]!.options.preamble).toContain("pupitre-ui");
});

test("tour suivant : la réplique s'affiche telle quelle, la consigne vocale reste en préambule", async () => {
  const { service, turns, reads, warmed } = harness();
  await (await service.handle(...post("/api/voice/turn", { conversationId: null, scenario: "orchestration", text: "" })))!.text();
  expect(warmed()).toBe(1);

  const response = await service.handle(...post("/api/voice/turn", { conversationId: "conv-1", scenario: "orchestration", text: "Où en est le budget ?" }));
  expect(warmed()).toBe(1);

  expect((await lines(response)).at(-2)).toEqual({ type: "say", text: "réponse 2" });
  expect(turns[1]!.prompt).toBe("Où en est le budget ?");
  expect(turns[1]!.options.preamble).toContain("Appel vocal");
  expect(reads).toEqual(["conv-1", "conv-1"]);
});

test("un tour annulé se termine marqué annulé, sans être marqué lu", async () => {
  const { service, reads } = harness({ state: "done", cancelled: true });

  const response = await service.handle(...post("/api/voice/turn", { conversationId: null, scenario: "films", text: "" }));

  expect((await lines(response)).at(-1)).toEqual({ type: "done", cancelled: true, error: null });
  expect(reads).toEqual([]);
});

test("une réplique pendant que l'agent finit attend la fin du tour", async () => {
  const { service, turns, setRunning } = harness();
  await (await service.handle(...post("/api/voice/turn", { conversationId: null, scenario: "films", text: "" })))!.text();
  setRunning(true);

  const response = await service.handle(...post("/api/voice/turn", { conversationId: "conv-1", scenario: "films", text: "suite" }));

  expect((await lines(response)).at(-1)).toEqual({ type: "done", cancelled: false, error: null });
  expect(turns).toHaveLength(2);
});

test("fin d'appel : le rangement part sans attendre la réponse, consignes hors du fil", async () => {
  const { service, turns } = harness();
  await (await service.handle(...post("/api/voice/turn", { conversationId: null, scenario: "films", text: "" })))!.text();

  const response = await service.handle(...post("/api/voice/turn", { conversationId: "conv-1", scenario: "films", text: "", closing: true }));

  expect(await lines(response)).toEqual([
    { type: "conversation", projectId: "p-maison", conversationId: "conv-1" },
    { type: "done", cancelled: false, error: null },
  ]);
  expect(turns[1]!.prompt).toBe("Fin de l'appel vocal.");
  expect(turns[1]!.options.preamble).toContain("L'appel vocal est terminé");
  expect(turns[1]!.options.preamble).toContain("Commit puis push");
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

function portraitHarness() {
  const maison = join(mkdtempSync(join(tmpdir(), "voix-")), "maison");
  mkdirSync(join(maison, "wiki/gens"), { recursive: true });
  writeFileSync(join(maison, "wiki/gens/README.md"), "# Gens\n\nIndex très long ".repeat(50));
  writeFileSync(join(maison, "wiki/gens/solenn-toupin.md"), "# Solenn Toupin\n\nLien : compagne de Clément · Alias : Soso\n\n## État\n- Anniversaire : 9 janvier\n- Née à Quimper\n");
  writeFileSync(join(maison, "wiki/gens/leo.md"), "# Léo\n\nLien : collègue\n");
  const h = harness();
  (h.service as unknown as { deps: VoiceDiffereDeps }).deps.projects = { list: () => [{ id: "p-maison", path: maison }] };
  return h;
}

test("portrait : la liste des proches suit la taille des fiches, sans l'index", async () => {
  const { service } = portraitHarness();

  const response = await service.handle(new Request("http://localhost/api/voice/people"), "/api/voice/people");

  expect(await response!.json()).toEqual([
    { slug: "solenn-toupin", name: "Solenn Toupin", link: "compagne de Clément" },
    { slug: "leo", name: "Léo", link: "collègue" },
  ]);
});

test("portrait : la fiche est donnée d'emblée à l'agent, et rangée à sa place en fin d'appel", async () => {
  const { service, turns } = portraitHarness();

  await (await service.handle(...post("/api/voice/turn", { conversationId: null, scenario: "portrait", person: "solenn-toupin", text: "" })))!.text();
  await (await service.handle(...post("/api/voice/turn", { conversationId: "conv-1", scenario: "portrait", person: "solenn-toupin", text: "", closing: true })))!.text();

  expect(turns[0]!.prompt).toBe("Appel vocal : portrait de Solenn Toupin");
  expect(turns[0]!.options.preamble).toContain("Née à Quimper");
  expect(turns[0]!.options.preamble).toContain("première question sur Solenn Toupin");
  expect(turns[1]!.options.preamble).toContain("Mets à jour `wiki/gens/solenn-toupin.md`");
  expect(turns[1]!.options.preamble).toContain("interview vocale du");
});

test("portrait : sans personne ou avec une fiche inconnue, refus clair", async () => {
  const { service } = portraitHarness();

  const missing = await service.handle(...post("/api/voice/turn", { conversationId: null, scenario: "portrait", text: "" }));
  const unknown = await service.handle(...post("/api/voice/turn", { conversationId: null, scenario: "portrait", person: "inconnu", text: "" }));
  const traversal = await service.handle(...post("/api/voice/turn", { conversationId: null, scenario: "portrait", person: "../secret", text: "" }));

  expect(missing!.status).toBe(400);
  expect(unknown!.status).toBe(404);
  expect(traversal!.status).toBe(400);
});
