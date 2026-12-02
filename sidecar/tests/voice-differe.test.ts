import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanTranscript, LocalSpeech, pcm16ToWav, wavSeconds, whisperContext } from "../src/speech";
import { VoiceDiffere, type VoiceDiffereDeps } from "../src/voice-differe";

type Turn = { conversationId: string; prompt: string; options: unknown };

function harness(outcome: { state: "done" | "error"; cancelled?: boolean; error?: string } = { state: "done" }) {
  const events = new Map<string, Array<{ type: string; text?: string }>>();
  const turns: Turn[] = [];
  const created: Array<Record<string, unknown>> = [];
  const reads: string[] = [];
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
      markRead: ((id: string) => {
        reads.push(id);
        return null;
      }) as never,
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
  return { service: new VoiceDiffere(deps), turns, created, reads, setRunning: (value: boolean) => { running = value; } };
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

  expect(await response!.json()).toEqual({ projectId: "p-maison", conversationId: "conv-1", text: "réponse 1", cancelled: false });
  expect(created[0]).toMatchObject({ projectId: "p-maison", provider: "claude", model: "sonnet-5.5", effort: "low" });
  expect(turns[0]!.options).toEqual({ responseFormat: false });
  expect(turns[0]!.prompt).toContain("wiki/films.md");
  expect(turns[0]!.prompt).toContain("Commence : salue Clément");
});

test("tour suivant : la réplique part dans la même conversation", async () => {
  const { service, turns, reads } = harness();
  await service.handle(...post("/api/voice/turn", { conversationId: null, scenario: "orchestration", text: "" }));

  const response = await service.handle(...post("/api/voice/turn", { conversationId: "conv-1", scenario: "orchestration", text: "Où en est le budget ?" }));

  expect(await response!.json()).toEqual({ projectId: "p-maison", conversationId: "conv-1", text: "réponse 2", cancelled: false });
  expect(reads).toEqual(["conv-1", "conv-1"]);
  expect(turns[1]!.prompt).toBe("Clément : Où en est le budget ?");
});

test("un tour annulé rend une réponse vide marquée annulée", async () => {
  const { service } = harness({ state: "done", cancelled: true });

  const response = await service.handle(...post("/api/voice/turn", { conversationId: null, scenario: "films", text: "" }));

  expect(await response!.json()).toEqual({ projectId: "p-maison", conversationId: "conv-1", text: "", cancelled: true });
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

  expect(await response!.json()).toEqual({ projectId: "p-maison", conversationId: "conv-1", text: "", cancelled: false });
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

  await service.handle(...post("/api/voice/turn", { conversationId: null, scenario: "portrait", person: "solenn-toupin", text: "" }));
  await service.handle(...post("/api/voice/turn", { conversationId: "conv-1", scenario: "portrait", person: "solenn-toupin", text: "", closing: true }));

  expect(turns[0]!.prompt).toContain("Portrait de Solenn Toupin");
  expect(turns[0]!.prompt).toContain("Née à Quimper");
  expect(turns[0]!.prompt).toContain("première question sur Solenn Toupin");
  expect(turns[1]!.prompt).toContain("Mets à jour `wiki/gens/solenn-toupin.md`");
  expect(turns[1]!.prompt).toContain("interview vocale du");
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
