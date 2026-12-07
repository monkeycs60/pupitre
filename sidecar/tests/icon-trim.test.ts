import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { decodeTransparentPng, encodePng, trimTransparentMargins } from "../src/icon-trim";

function canvas(width: number, height: number, paint: (x: number, y: number) => boolean) {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!paint(x, y)) continue;
      rgba.set([200, 40, 90, 255], (y * width + x) * 4);
    }
  }
  return { width, height, rgba };
}

function opaqueBox(image: { width: number; height: number; rgba: Uint8Array }) {
  let left = image.width, top = image.height, right = -1, bottom = -1;
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      if (image.rgba[(y * image.width + x) * 4 + 3]! === 0) continue;
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
  }
  return { left, top, right, bottom };
}

test("recadre le dessin au carré et le centre sur le côté le plus court", () => {
  const source = encodePng(canvas(40, 40, (x, y) => x >= 10 && x < 22 && y >= 5 && y < 11));
  const result = decodeTransparentPng(trimTransparentMargins(source)!)!;
  expect([result.width, result.height]).toEqual([12, 12]);
  expect(opaqueBox(result)).toEqual({ left: 0, top: 3, right: 11, bottom: 8 });
});

test("laisse tel quel un logo sans marge, une image opaque ou un fichier qui n'est pas un PNG", () => {
  expect(trimTransparentMargins(encodePng(canvas(20, 20, () => true)))).toBeNull();
  expect(trimTransparentMargins(encodePng(canvas(20, 20, () => false)))).toBeNull();
  expect(trimTransparentMargins(new TextEncoder().encode("<svg/>"))).toBeNull();
});

test("lit un PNG à palette dont la transparence vient de tRNS", () => {
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const header = new Uint8Array(13);
  new DataView(header.buffer).setUint32(0, 10);
  new DataView(header.buffer).setUint32(4, 10);
  header[8] = 8;
  header[9] = 3;
  const rows = new Uint8Array(10 * 11);
  for (let y = 4; y < 6; y++) for (let x = 4; x < 6; x++) rows[y * 11 + 1 + x] = 1;
  const png = Buffer.concat([
    Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
    chunk("IHDR", header),
    chunk("PLTE", Uint8Array.of(0, 0, 0, 255, 0, 0)),
    chunk("tRNS", Uint8Array.of(0)),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", new Uint8Array(0)),
  ]);
  const result = decodeTransparentPng(trimTransparentMargins(png)!)!;
  expect([result.width, result.height]).toEqual([2, 2]);
  expect([...result.rgba.subarray(0, 4)]).toEqual([255, 0, 0, 255]);
});

test("rogne les marges du logo de Pupitre, enregistré avec des filtres PNG variés", () => {
  const logo = new Uint8Array(readFileSync(join(import.meta.dir, "../../src-tauri/icons/icon.png")));
  const original = decodeTransparentPng(logo)!;
  const result = decodeTransparentPng(trimTransparentMargins(logo)!)!;
  expect(original.width).toBe(512);
  expect(result.width).toBe(result.height);
  expect(result.width).toBeLessThan(0.65 * original.width);
  const box = opaqueBox(result);
  expect(Math.max(box.right - box.left, box.bottom - box.top) + 1).toBe(result.width);
});
