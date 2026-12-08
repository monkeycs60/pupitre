import { statSync } from "node:fs";
import { crc32, deflateSync, inflateSync } from "node:zlib";

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const ALPHA_THRESHOLD = 16;
const MIN_GAIN = 0.92;
const MAX_PIXELS = 4096 * 4096;
const CHANNELS: Record<number, number> = { 6: 4, 4: 2, 3: 1 };

export interface RgbaImage {
  width: number;
  height: number;
  rgba: Uint8Array;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function unfilter(raw: Uint8Array, width: number, height: number, bpp: number): Uint8Array | null {
  const stride = width * bpp;
  if (raw.length < height * (stride + 1)) return null;
  const pixels = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const source = y * (stride + 1) + 1;
    const row = y * stride;
    const previous = row - stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= bpp ? pixels[row + x - bpp]! : 0;
      const up = y > 0 ? pixels[previous + x]! : 0;
      const upLeft = x >= bpp && y > 0 ? pixels[previous + x - bpp]! : 0;
      let value = raw[source + x]!;
      if (filter === 1) value += left;
      else if (filter === 2) value += up;
      else if (filter === 3) value += (left + up) >> 1;
      else if (filter === 4) {
        const estimate = left + up - upLeft;
        const toLeft = Math.abs(estimate - left);
        const toUp = Math.abs(estimate - up);
        const toUpLeft = Math.abs(estimate - upLeft);
        value += toLeft <= toUp && toLeft <= toUpLeft ? left : toUp <= toUpLeft ? up : upLeft;
      } else if (filter !== 0) return null;
      pixels[row + x] = value & 255;
    }
  }
  return pixels;
}

export function decodeTransparentPng(bytes: Uint8Array): RgbaImage | null {
  if (bytes.length < 8 || SIGNATURE.some((value, index) => bytes[index] !== value)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0, height = 0, depth = 0, colorType = 0, interlace = 0;
  let palette: Uint8Array | null = null;
  let transparency: Uint8Array | null = null;
  const chunks: Uint8Array[] = [];
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (data.length !== length) return null;
    if (type === "IHDR") {
      width = view.getUint32(offset + 8);
      height = view.getUint32(offset + 12);
      depth = data[8]!;
      colorType = data[9]!;
      interlace = data[12]!;
    } else if (type === "PLTE") palette = data;
    else if (type === "tRNS") transparency = data;
    else if (type === "IDAT") chunks.push(data);
    else if (type === "IEND") break;
    offset += 12 + length;
  }
  const bpp = CHANNELS[colorType];
  if (!bpp || depth !== 8 || interlace !== 0 || width === 0 || height === 0 || width * height > MAX_PIXELS) return null;
  if (colorType === 3 && (!palette || !transparency)) return null;
  let raw: Uint8Array;
  try { raw = inflateSync(concat(chunks)); } catch { return null; }
  const pixels = unfilter(raw, width, height, bpp);
  if (!pixels) return null;
  const rgba = new Uint8Array(width * height * 4);
  for (let index = 0; index < width * height; index++) {
    const out = index * 4;
    if (colorType === 6) rgba.set(pixels.subarray(out, out + 4), out);
    else if (colorType === 4) {
      const gray = pixels[index * 2]!;
      rgba[out] = gray; rgba[out + 1] = gray; rgba[out + 2] = gray;
      rgba[out + 3] = pixels[index * 2 + 1]!;
    } else {
      const entry = pixels[index]!;
      rgba.set(palette!.subarray(entry * 3, entry * 3 + 3), out);
      rgba[out + 3] = transparency![entry] ?? 255;
    }
  }
  return { width, height, rgba };
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let index = 0; index < 4; index++) out[4 + index] = type.charCodeAt(index);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

export function encodePng({ width, height, rgba }: RgbaImage): Uint8Array {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8;
  header[9] = 6;
  const rows = new Uint8Array(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) rows.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  return concat([Uint8Array.from(SIGNATURE), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", new Uint8Array(0))]);
}

export function trimTransparentMargins(bytes: Uint8Array): Uint8Array | null {
  const image = decodeTransparentPng(bytes);
  if (!image) return null;
  const { width, height, rgba } = image;
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rgba[(y * width + x) * 4 + 3]! <= ALPHA_THRESHOLD) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (right < 0) return null;
  const contentWidth = right - left + 1;
  const contentHeight = bottom - top + 1;
  const side = Math.max(contentWidth, contentHeight);
  if (side >= MIN_GAIN * Math.max(width, height)) return null;
  const out = new Uint8Array(side * side * 4);
  const offsetX = Math.floor((side - contentWidth) / 2);
  const offsetY = Math.floor((side - contentHeight) / 2);
  for (let y = 0; y < contentHeight; y++) {
    const from = ((top + y) * width + left) * 4;
    out.set(rgba.subarray(from, from + contentWidth * 4), ((offsetY + y) * side + offsetX) * 4);
  }
  return encodePng({ width: side, height: side, rgba: out });
}

const trimmed = new Map<string, { stamp: string; bytes: Uint8Array | null }>();

export async function trimmedLogo(path: string): Promise<Uint8Array | null> {
  let stamp: string;
  try {
    const stats = statSync(path);
    stamp = `${stats.mtimeMs}:${stats.size}`;
  } catch { return null; }
  const cached = trimmed.get(path);
  if (cached?.stamp === stamp) return cached.bytes;
  const bytes = trimTransparentMargins(new Uint8Array(await Bun.file(path).arrayBuffer()));
  trimmed.set(path, { stamp, bytes });
  return bytes;
}
