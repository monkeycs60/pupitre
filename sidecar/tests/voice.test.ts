import { expect, test } from "bun:test";
import { VoiceService, voiceInstructions } from "../src/voice";

type Call = { url: string; init: RequestInit };

function fakeFetch(responses: Record<string, Response>, calls: Call[]): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init: init ?? {} });
    const response = responses[url];
    if (!response) throw new Error(`appel inattendu : ${url}`);
    return response;
  }) as typeof fetch;
}

function post(body: unknown): Request {
  return new Request("http://localhost/api/voice/session", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("GPT-Live : échange l'offre WebRTC avec la délégation client et le scénario", async () => {
  const calls: Call[] = [];
  const service = new VoiceService({
    openAiKey: () => "sk-test",
    geminiKey: () => null,
    fetch: fakeFetch({
      "https://api.openai.com/v1/live/sessions": Response.json(
        { session: { id: "live_1" }, transport: { type: "webrtc", sdp: "answer-sdp" } },
        { status: 201 },
      ),
    }, calls),
  });

  const response = await service.handle(post({ engine: "gpt-live", scenario: "films", sdp: "offer-sdp" }), "/api/voice/session");

  expect(response?.status).toBe(201);
  expect(await response!.json()).toEqual({ engine: "gpt-live", model: "gpt-live-1.1", sessionId: "live_1", sdp: "answer-sdp" });
  const sent = JSON.parse(String(calls[0]!.init.body));
  expect(sent.session.model).toBe("gpt-live-1.1");
  expect(sent.session.delegation).toEqual({ type: "client" });
  expect(sent.session.wake_policy).toEqual({ type: "speech" });
  expect(sent.session.idle_timeout_s).toBe(20);
  expect(sent.session.instructions).toBe(voiceInstructions("films"));
  expect(sent.transport).toEqual({ type: "webrtc", sdp: "offer-sdp" });
  expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer sk-test");
});

test("Gemini Live : renvoie un jeton éphémère et la même consigne que GPT-Live", async () => {
  const calls: Call[] = [];
  const service = new VoiceService({
    openAiKey: () => null,
    geminiKey: () => "g-test",
    now: () => Date.parse("2026-12-01T10:00:00Z"),
    fetch: fakeFetch({
      "https://generativelanguage.googleapis.com/v1beta/auth_tokens": Response.json({ name: "auth_tokens/abc" }),
    }, calls),
  });

  const response = await service.handle(post({ engine: "gemini-live", scenario: "films" }), "/api/voice/session");
  const grant = await response!.json() as { token: string; setup: Record<string, any> };

  expect(response!.status).toBe(201);
  expect(grant.token).toBe("auth_tokens/abc");
  expect(grant.setup.model).toBe("models/gemini-3.8-live");
  expect(grant.setup.systemInstruction.parts[0].text).toBe(voiceInstructions("films"));
  expect(grant.setup.tools[0].functionDeclarations[0]).toMatchObject({ name: "deleguer", behavior: "NON_BLOCKING" });
  const sent = JSON.parse(String(calls[0]!.init.body));
  expect(sent).toEqual({ uses: 1, expireTime: "2026-12-01T10:30:00.000Z", newSessionExpireTime: "2026-12-01T10:01:00.000Z" });
});

test("refuse un moteur inconnu, une offre absente ou une clé manquante", async () => {
  const service = new VoiceService({ openAiKey: () => null, geminiKey: () => null, fetch: fakeFetch({}, []) });

  expect((await service.handle(post({ engine: "autre" }), "/api/voice/session"))?.status).toBe(400);
  expect((await service.handle(post({ engine: "gpt-live", sdp: "" }), "/api/voice/session"))?.status).toBe(400);
  const missing = await service.handle(post({ engine: "gemini-live" }), "/api/voice/session");
  expect(missing?.status).toBe(503);
  expect(await missing!.json()).toEqual({ error: "clé Gemini absente des réglages" });
});

test("laisse passer les autres routes", async () => {
  const service = new VoiceService({ openAiKey: () => null, geminiKey: () => null });
  expect(await service.handle(new Request("http://localhost/api/voice/session"), "/api/voice/session")).toBeNull();
  expect(await service.handle(post({}), "/api/jarvis/ask")).toBeNull();
});

test("signale le refus d'OpenAI avec son statut", async () => {
  const service = new VoiceService({
    openAiKey: () => "sk-test",
    geminiKey: () => null,
    fetch: fakeFetch({
      "https://api.openai.com/v1/live/sessions": new Response("quota", { status: 429 }),
    }, []),
  });
  const response = await service.handle(post({ engine: "gpt-live", sdp: "offer" }), "/api/voice/session");
  expect(response?.status).toBe(502);
  expect(await response!.json()).toEqual({ error: "OpenAI refuse la session (429) : quota" });
});

class FakeUpstream extends EventTarget {
  readyState: number = WebSocket.CONNECTING;
  sent: string[] = [];
  closedWith: number | null = null;
  send(message: string) { this.sent.push(message); }
  close(code: number) { this.closedWith = code; }
  open() { this.readyState = WebSocket.OPEN; this.dispatchEvent(new Event("open")); }
  receive(data: string) { this.dispatchEvent(new MessageEvent("message", { data })); }
  end(reason: string) { this.dispatchEvent(Object.assign(new Event("close"), { reason })); }
}

test("relais GPT-Live : démarre la session avec la clé, garde les messages en attente et relaie les deux sens", () => {
  const upstream = new FakeUpstream();
  const connections: Array<{ url: string; headers: Record<string, string> }> = [];
  const service = new VoiceService({
    openAiKey: () => "sk-test",
    geminiKey: () => null,
    connectUpstream: (url, headers) => {
      connections.push({ url, headers });
      return upstream as unknown as WebSocket;
    },
  });
  const relay = service.openRelay("films");
  if (!("attach" in relay)) throw new Error("relais attendu");
  const toClient: string[] = [];
  let clientClosed: number | undefined;
  relay.attach({ send: (data) => toClient.push(data), close: (code) => { clientClosed = code; } });

  relay.fromClient('{"type":"session.input_audio.append","audio":"AAAA"}');
  upstream.open();
  upstream.receive('{"type":"session.started"}');
  relay.fromClient('{"type":"session.close"}');
  upstream.end("fin");

  expect(connections).toEqual([{ url: "wss://api.openai.com/v1/live/sessions", headers: { authorization: "Bearer sk-test" } }]);
  const start = JSON.parse(upstream.sent[0]!);
  expect(start.type).toBe("session.start");
  expect(start.session).toEqual({
    model: "gpt-live-1.1",
    instructions: voiceInstructions("films"),
    audio: { format: { type: "audio/pcm", rate: 24000 } },
    delegation: { type: "client" },
  });
  expect(upstream.sent.slice(1)).toEqual(['{"type":"session.input_audio.append","audio":"AAAA"}', '{"type":"session.close"}']);
  expect(toClient).toEqual(['{"type":"session.started"}']);
  expect(clientClosed).toBe(1000);
});

test("relais GPT-Live : refusé sans clé OpenAI", () => {
  const service = new VoiceService({ openAiKey: () => null, geminiKey: () => null });
  expect(service.openRelay("films")).toEqual({ status: 503, error: "clé OpenAI absente des réglages" });
});
