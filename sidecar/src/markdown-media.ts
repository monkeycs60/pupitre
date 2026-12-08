import { closeSync, openSync, readSync, realpathSync, statSync } from "node:fs";
import { extname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalPath } from "./filesystem-path";

const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const VIDEO_MAX_BYTES = 40 * 1024 * 1024;

const ftyp = (head: Buffer) => head.toString("latin1", 4, 8) === "ftyp";

const MEDIA_TYPES: Record<string, { video: boolean; matches: (head: Buffer) => boolean }> = {
  ".png": { video: false, matches: (head) => head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  ".jpg": { video: false, matches: (head) => head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff },
  ".jpeg": { video: false, matches: (head) => head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff },
  ".gif": { video: false, matches: (head) => head.toString("latin1", 0, 4) === "GIF8" },
  ".webp": { video: false, matches: (head) => head.toString("latin1", 0, 4) === "RIFF" && head.toString("latin1", 8, 12) === "WEBP" },
  ".avif": { video: false, matches: ftyp },
  ".svg": { video: false, matches: (head) => /<svg[\s>]/iu.test(head.toString("utf8")) },
  ".mp4": { video: true, matches: ftyp },
  ".m4v": { video: true, matches: ftyp },
  ".mov": { video: true, matches: ftyp },
  ".webm": { video: true, matches: (head) => head.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) },
};

export type MarkdownMediaErrorCode = "source-not-found" | "source-invalid" | "source-too-large" | "source-outside-allowed-roots";

export class MarkdownMediaError extends Error {
  constructor(readonly code: MarkdownMediaErrorCode, message: string) {
    super(message);
    this.name = "MarkdownMediaError";
  }
}

export interface MediaImporter {
  importFile(path: string): string;
}

const IMAGE_REFERENCE = /(!\[[^\]\n]*\]\()[ \t]*(<[^>\n]+>|[^)\s]+)((?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'))?[ \t]*\))/gu;
const FENCE = /^ {0,3}(`{3,}|~{3,})/u;
const INLINE_CODE = /(`+)[\s\S]*?[^`]\1(?!`)/gu;
const PUPITRE_MEDIA = /^\/media\/[^/]+$/u;

function isInside(root: string, target: string): boolean {
  const path = relative(canonicalPath(root), canonicalPath(target));
  return path === "" || (!path.startsWith("..") && !isAbsolute(path));
}

function localPath(target: string, baseDirectory: string): string | null {
  if (/^file:/iu.test(target)) return fileURLToPath(target);
  if (/^[a-z][a-z0-9+.-]*:/iu.test(target) || target.startsWith("#")) return null;
  return resolve(baseDirectory, decoded(target));
}

function decoded(target: string): string {
  try { return decodeURI(target); } catch { return target; }
}

function head(path: string): Buffer {
  const buffer = Buffer.alloc(4096);
  const descriptor = openSync(path, "r");
  try {
    return buffer.subarray(0, readSync(descriptor, buffer, 0, buffer.length, 0));
  } finally {
    closeSync(descriptor);
  }
}

function importedName(target: string, options: EmbedOptions, imported: Map<string, string>): string | null {
  const candidate = localPath(target, options.baseDirectory);
  if (candidate === null) return null;
  let path: string;
  try { path = realpathSync(candidate); } catch {
    if (PUPITRE_MEDIA.test(target)) return null;
    throw new MarkdownMediaError("source-not-found", `média introuvable : ${target}`);
  }
  const known = imported.get(path);
  if (known) return known;
  if (!options.allowedRoots.some((root) => isInside(root, path))) {
    throw new MarkdownMediaError("source-outside-allowed-roots", `le média doit se trouver dans le projet ou le répertoire temporaire : ${target}`);
  }
  const type = MEDIA_TYPES[extname(path).toLowerCase()];
  if (!type) throw new MarkdownMediaError("source-invalid", `format de média non pris en charge : ${target} (png, jpg, gif, webp, avif, svg, mp4, mov, webm)`);
  const info = statSync(path);
  if (!info.isFile() || info.size === 0) throw new MarkdownMediaError("source-invalid", `média vide ou invalide : ${target}`);
  const limit = type.video ? VIDEO_MAX_BYTES : IMAGE_MAX_BYTES;
  if (info.size > limit) {
    throw new MarkdownMediaError("source-too-large", `média trop volumineux : ${target} (${info.size} octets, maximum ${limit})`);
  }
  if (!type.matches(head(path))) throw new MarkdownMediaError("source-invalid", `le contenu ne correspond pas à son extension : ${target}`);
  const name = options.media.importFile(path);
  imported.set(path, name);
  return name;
}

export interface EmbedOptions {
  baseDirectory: string;
  allowedRoots: string[];
  media: MediaImporter;
}

export function embedLocalMedia(markdown: string, options: EmbedOptions): { markdown: string; imported: number } {
  const imported = new Map<string, string>();
  let fence: string | null = null;
  const lines = markdown.split("\n").map((line) => {
    const marker = FENCE.exec(line)?.[1];
    if (marker) {
      if (fence === null) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      return line;
    }
    if (fence !== null) return line;
    const rewrite = (text: string) => text.replace(IMAGE_REFERENCE, (whole, opening: string, rawTarget: string, closing: string) => {
      const target = rawTarget.startsWith("<") ? rawTarget.slice(1, -1).trim() : rawTarget;
      const name = importedName(target, options, imported);
      return name === null ? whole : `${opening}/media/${encodeURIComponent(name)}${closing}`;
    });
    let rewritten = "";
    let last = 0;
    for (const code of line.matchAll(INLINE_CODE)) {
      rewritten += rewrite(line.slice(last, code.index)) + code[0];
      last = code.index + code[0].length;
    }
    return rewritten + rewrite(line.slice(last));
  });
  return { markdown: lines.join("\n"), imported: imported.size };
}
