import { spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import serverSource from "../speech/server.py" with { type: "text" };
import ttsSource from "../speech/tts.py" with { type: "text" };

export type SpeechVoice = "phonon" | "piper" | "google";

export function isSpeechVoice(value: unknown): value is SpeechVoice {
  return value === "phonon" || value === "piper" || value === "google";
}

const STT_PORT = 4832;
const TTS_PORT = 4833;
const START_TIMEOUT_MS = 180_000;
const MIN_SEGMENT_SECONDS = 0.3;
const WHISPER_FRAMES_PER_SECOND = 50;
const WHISPER_MIN_CONTEXT = 320;
const WHISPER_FULL_CONTEXT = 1500;
const GOOGLE_TTS_MODEL = "gemini-3.8-flash-tts";
const GOOGLE_TTS_VOICE = "fr-fr-podcaster-7";
const GOOGLE_TTS_USD_PER_SECOND = 0.027 / 60;

const HALLUCINATIONS = [
  /sous-titr/i,
  /amara\.org/i,
  /merci d'avoir regardé/i,
  /^\W*\[[^\]]*\]\W*$/,
  /^\W*\([^)]*\)\W*$/,
  /^\W*\*[^*]*\*\W*$/,
];

export class SpeechError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export interface LocalSpeechDeps {
  geminiKey: () => string | null;
  dir?: string;
  fetch?: typeof fetch;
  launch?: (command: string[], logPath: string, unit: string) => void;
  wait?: (ms: number) => Promise<void>;
}

export interface SpokenAudio {
  wav: Uint8Array;
  seconds: number;
  usd: number;
}

export class LocalSpeech {
  private starting = new Map<"stt" | "tts", Promise<void>>();

  constructor(private deps: LocalSpeechDeps) {}

  get dir(): string {
    return this.deps.dir ?? process.env.PUPITRE_SPEECH_DIR ?? join(homedir(), ".local/share/pupitre-speech");
  }

  warm() {
    for (const kind of ["stt", "tts"] as const) {
      this.ensure(kind).catch((error) => console.error("Voix locale indisponible", error));
    }
  }

  async transcribe(wav: Uint8Array): Promise<{ text: string; ms: number }> {
    const seconds = wavSeconds(wav);
    if (seconds < MIN_SEGMENT_SECONDS) return { text: "", ms: 0 };
    await this.ensure("stt");
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(wav)], { type: "audio/wav" }), "segment.wav");
    form.append("response_format", "json");
    form.append("temperature", "0");
    // whisper-server garde le dernier audio_ctx reçu pour les requêtes suivantes : il faut l'envoyer à chaque fois.
    form.append("audio_ctx", String(whisperContext(seconds)));
    const started = Date.now();
    const response = await this.fetch(`http://127.0.0.1:${STT_PORT}/inference`, { method: "POST", body: form });
    if (!response.ok) throw new SpeechError(502, `transcription refusée (${response.status})`);
    const result = await response.json() as { text?: string };
    return { text: cleanTranscript(result.text ?? ""), ms: Date.now() - started };
  }

  async speak(text: string, voice: SpeechVoice): Promise<SpokenAudio> {
    if (voice === "google") return this.speakGoogle(text);
    await this.ensure("tts");
    const response = await this.fetch(`http://127.0.0.1:${TTS_PORT}/speak`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, voice }),
    });
    if (!response.ok) throw new SpeechError(502, `voix locale en échec (${response.status}) : ${(await response.text()).slice(0, 200)}`);
    const wav = new Uint8Array(await response.arrayBuffer());
    return { wav, seconds: wavSeconds(wav), usd: 0 };
  }

  private get fetch(): typeof fetch {
    return this.deps.fetch ?? fetch;
  }

  private async speakGoogle(text: string): Promise<SpokenAudio> {
    const key = this.deps.geminiKey();
    if (!key) throw new SpeechError(503, "clé Gemini absente des réglages");
    const response = await this.fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GOOGLE_TTS_MODEL}:generateContent`,
      {
        method: "POST",
        headers: { "x-goog-api-key": key, "content-type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text }] }],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: GOOGLE_TTS_VOICE } } },
          },
        }),
      },
    );
    if (!response.ok) throw new SpeechError(502, `voix Google en échec (${response.status}) : ${(await response.text()).slice(0, 200)}`);
    const result = await response.json() as {
      candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> } }>;
    };
    const audio = result.candidates?.[0]?.content?.parts?.find((part) => part.inlineData?.data)?.inlineData;
    if (!audio?.data) throw new SpeechError(502, "la voix Google n'a renvoyé aucun son");
    const rate = Number(/rate=(\d+)/.exec(audio.mimeType ?? "")?.[1] ?? 24_000);
    const wav = pcm16ToWav(Buffer.from(audio.data, "base64"), rate);
    const seconds = wavSeconds(wav);
    return { wav, seconds, usd: seconds * GOOGLE_TTS_USD_PER_SECOND };
  }

  private ensure(kind: "stt" | "tts"): Promise<void> {
    const pending = this.starting.get(kind);
    if (pending) return pending;
    const promise = this.start(kind).finally(() => this.starting.delete(kind));
    this.starting.set(kind, promise);
    return promise;
  }

  private async start(kind: "stt" | "tts") {
    const health = kind === "stt" ? `http://127.0.0.1:${STT_PORT}/` : `http://127.0.0.1:${TTS_PORT}/health`;
    if (await this.alive(health)) return;
    const logs = join(this.dir, "logs");
    mkdirSync(logs, { recursive: true });
    (this.deps.launch ?? launchDetached)(this.command(kind), join(logs, `${kind}.log`), `pupitre-speech-${kind}`);
    const wait = this.deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < deadline) {
      await wait(500);
      if (await this.alive(health)) return;
    }
    throw new SpeechError(503, kind === "stt" ? "la transcription locale ne démarre pas" : "la voix locale ne démarre pas");
  }

  private command(kind: "stt" | "tts"): string[] {
    if (kind === "stt") {
      const binary = join(this.dir, "whisper.cpp/build/bin/whisper-server");
      const model = join(this.dir, "models/whisper/ggml-large-v3-turbo-q8_0.bin");
      if (!existsSync(binary) || !existsSync(model)) {
        throw new SpeechError(503, "transcription locale non installée (docs/VOIX-LOCALE.md)");
      }
      return [binary, "-m", model, "-l", "fr", "-t", "6", "--host", "127.0.0.1", "--port", String(STT_PORT)];
    }
    const runtime = join(this.dir, "runtime");
    mkdirSync(runtime, { recursive: true });
    writeIfChanged(join(runtime, "server.py"), serverSource);
    writeIfChanged(join(runtime, "tts.py"), ttsSource);
    const uv = Bun.which("uv") ?? join(homedir(), ".local/bin/uv");
    return [uv, "run", "--script", join(runtime, "server.py"), "--port", String(TTS_PORT)];
  }

  private async alive(url: string): Promise<boolean> {
    try {
      const response = await this.fetch(url, { signal: AbortSignal.timeout(1500) });
      return response.ok;
    } catch {
      return false;
    }
  }
}

function launchDetached(command: string[], logPath: string, unit: string) {
  // Lancé dans le groupe du sidecar, le serveur mourrait au moindre redémarrage de son service systemd.
  const systemdRun = Bun.which("systemd-run");
  if (systemdRun) {
    const result = Bun.spawnSync([
      systemdRun, "--user", "--collect", "--quiet", `--unit=${unit}`,
      `--property=StandardOutput=append:${logPath}`, `--property=StandardError=append:${logPath}`,
      ...command,
    ]);
    if (result.exitCode === 0) return;
  }
  const log = openSync(logPath, "a");
  const child = spawn(command[0]!, command.slice(1), { detached: true, stdio: ["ignore", log, log] });
  child.unref();
}

function writeIfChanged(path: string, content: string) {
  if (existsSync(path) && readFileSync(path, "utf8") === content) return;
  writeFileSync(path, content);
}

export function whisperContext(seconds: number): number {
  const frames = Math.ceil(((seconds + 1) * WHISPER_FRAMES_PER_SECOND) / 64) * 64;
  return Math.min(WHISPER_FULL_CONTEXT, Math.max(WHISPER_MIN_CONTEXT, frames));
}

export function cleanTranscript(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (!/\p{L}/u.test(flat) || HALLUCINATIONS.some((pattern) => pattern.test(flat))) return "";
  return withoutLoops(flat);
}

/** Avec un contexte audio réduit, Whisper boucle parfois sur une phrase entière. */
function withoutLoops(text: string): string {
  const whole = /^(.{12,}?)(?:\s+\1)+$/i.exec(text);
  if (whole) return whole[1]!;
  const sentences = text.split(/(?<=[.!?…])\s+/);
  const same = (a: string | undefined, b: string | undefined) => a !== undefined && b !== undefined && a.toLowerCase() === b.toLowerCase();
  // Deux fois une phrase courte peut être voulu (« Non. Non. ») ; trois fois, c'est une boucle.
  return sentences.filter((sentence, i) => {
    if (!same(sentence, sentences[i - 1])) return true;
    return sentence.length < 12 && !same(sentence, sentences[i - 2]) && !same(sentence, sentences[i + 1]);
  }).join(" ");
}

export function wavSeconds(wav: Uint8Array): number {
  if (wav.length < 44) return 0;
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const channels = view.getUint16(22, true);
  const rate = view.getUint32(24, true);
  const bits = view.getUint16(34, true);
  const bytesPerSecond = rate * channels * (bits / 8);
  return bytesPerSecond > 0 ? (wav.length - 44) / bytesPerSecond : 0;
}

export function pcm16ToWav(pcm: Uint8Array, rate: number): Uint8Array {
  const wav = new Uint8Array(44 + pcm.length);
  const view = new DataView(wav.buffer);
  const ascii = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) wav[offset + i] = value.charCodeAt(i);
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + pcm.length, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, pcm.length, true);
  wav.set(pcm, 44);
  return wav;
}
