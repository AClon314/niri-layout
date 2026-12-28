/**
 * Pure terminal image display: base64, Kitty graphics protocol, Sixel and
 * Unicode half-block rendering. Zero runtime globals and zero binary helpers;
 * every byte operation is plain JavaScript so it works in Browser, Node.js,
 * Bun and QuickJS alike.
 */
import type { TermRect, TermRgb } from "../types.ts";
import type { CellGrid } from "../frame.ts";

export interface TermRgbaImage {
  width: number;
  height: number;
  /** 4 bytes per pixel in RGBA row-major order. */
  data: Uint8Array;
}

export interface KittyImageOptions {
  id?: number;
  cols?: number;
  rows?: number;
  col?: number;
  row?: number;
  chunkSize?: number;
  quiet?: 0 | 1 | 2;
}

export interface KittyDeleteOptions {
  id?: number;
  all?: boolean;
}

export interface SixelImageOptions {
  /** Palette size limit (default 64, clamped to 2..256). */
  maxColors?: number;
  backgroundMode?: 0 | 1 | 2;
}

export interface HalfBlockImageOptions {
  /** Background color used when blending alpha (default black). */
  background?: TermRgb;
}

const BASE64_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Pure-JS base64 encoder for binary byte arrays. */
export function encodeBase64(bytes: Uint8Array): string {
  const length = bytes.length;
  if (length === 0) return "";
  const out: string[] = [];
  let index = 0;
  while (index + 2 < length) {
    const a = bytes[index]!;
    const b = bytes[index + 1]!;
    const c = bytes[index + 2]!;
    out.push(BASE64_ALPHABET[(a >> 2) & 0x3f]!);
    out.push(BASE64_ALPHABET[((a & 0x03) << 4) | ((b >> 4) & 0x0f)]!);
    out.push(BASE64_ALPHABET[((b & 0x0f) << 2) | ((c >> 6) & 0x03)]!);
    out.push(BASE64_ALPHABET[c & 0x3f]!);
    index += 3;
  }
  const remaining = length - index;
  if (remaining === 1) {
    const a = bytes[index]!;
    out.push(BASE64_ALPHABET[(a >> 2) & 0x3f]!);
    out.push(BASE64_ALPHABET[(a & 0x03) << 4]!);
    out.push("==");
  } else if (remaining === 2) {
    const a = bytes[index]!;
    const b = bytes[index + 1]!;
    out.push(BASE64_ALPHABET[(a >> 2) & 0x3f]!);
    out.push(BASE64_ALPHABET[((a & 0x03) << 4) | ((b >> 4) & 0x0f)]!);
    out.push(BASE64_ALPHABET[(b & 0x0f) << 2]!);
    out.push("=");
  }
  return out.join("");
}

type KittyImageInput =
  | TermRgbaImage
  | { format: "png"; data: Uint8Array; width?: number; height?: number };

function isPngInput(
  image: KittyImageInput,
): image is { format: "png"; data: Uint8Array; width?: number; height?: number } {
  return (image as { format?: unknown }).format === "png";
}

/**
 * Encode an image for the Kitty graphics protocol using chunked APC sequences.
 * Raw RGBA images use `f=32`; PNG payloads use `f=100`.
 */
export function encodeKittyImage(
  image: KittyImageInput,
  options: KittyImageOptions = {},
): string {
  const png = isPngInput(image);
  const payload = png
    ? image.data
    : (image as TermRgbaImage).data;
  const format = png ? 100 : 32;
  const params: string[] = ["a=T", `f=${format}`];
  if (!png) {
    const rgba = image as TermRgbaImage;
    params.push(`s=${Math.max(0, Math.floor(rgba.width))}`);
    params.push(`v=${Math.max(0, Math.floor(rgba.height))}`);
  } else if (image.width !== undefined && image.height !== undefined) {
    params.push(`s=${Math.max(0, Math.floor(image.width))}`);
    params.push(`v=${Math.max(0, Math.floor(image.height))}`);
  }
  if (options.id !== undefined) params.push(`i=${Math.floor(options.id)}`);
  if (options.cols !== undefined) params.push(`c=${Math.max(1, Math.floor(options.cols))}`);
  if (options.rows !== undefined) params.push(`r=${Math.max(1, Math.floor(options.rows))}`);
  if (options.quiet !== undefined) params.push(`q=${options.quiet}`);

  const chunkSizeRaw = options.chunkSize;
  const chunkSize =
    chunkSizeRaw !== undefined && Number.isFinite(chunkSizeRaw)
      ? Math.max(1, Math.floor(chunkSizeRaw))
      : 4096;
  const encoded = encodeBase64(payload);
  const out: string[] = [];
  if (options.col !== undefined || options.row !== undefined) {
    const col = Math.max(0, Math.floor(options.col ?? 0));
    const row = Math.max(0, Math.floor(options.row ?? 0));
    out.push(`\u001b[${row + 1};${col + 1}H`);
  }
  if (encoded.length === 0) {
    out.push(`\u001b_G${params.join(",")},m=0;\u001b\\`);
    return out.join("");
  }
  let offset = 0;
  let first = true;
  while (offset < encoded.length) {
    const chunk = encoded.slice(offset, offset + chunkSize);
    offset += chunkSize;
    const isLast = offset >= encoded.length;
    if (first) {
      out.push(`\u001b_G${params.join(",")},m=${isLast ? 0 : 1};${chunk}\u001b\\`);
      first = false;
    } else {
      out.push(`\u001b_Gm=${isLast ? 0 : 1};${chunk}\u001b\\`);
    }
  }
  return out.join("");
}

/** Delete one Kitty image (`id`) or all images. */
export function encodeKittyDeleteImages(options: KittyDeleteOptions = {}): string {
  if (options.id !== undefined && options.all !== true) {
    return `\u001b_Ga=d,d=i,i=${Math.floor(options.id)}\u001b\\`;
  }
  return "\u001b_Ga=d,d=a\u001b\\";
}

/* ------------------------------------------------------------------------- */
/* Sixel                                                                     */
/* ------------------------------------------------------------------------- */

interface ColorEntry {
  r: number;
  g: number;
  b: number;
  count: number;
}

interface ColorBox {
  entries: ColorEntry[];
  range: number;
}

function colorRange(entries: ColorEntry[]): number {
  let minR = 255;
  let maxR = 0;
  let minG = 255;
  let maxG = 0;
  let minB = 255;
  let maxB = 0;
  for (const entry of entries) {
    if (entry.r < minR) minR = entry.r;
    if (entry.r > maxR) maxR = entry.r;
    if (entry.g < minG) minG = entry.g;
    if (entry.g > maxG) maxG = entry.g;
    if (entry.b < minB) minB = entry.b;
    if (entry.b > maxB) maxB = entry.b;
  }
  return Math.max(maxR - minR, maxG - minG, maxB - minB);
}

function splitBox(box: ColorBox): [ColorBox, ColorBox] | null {
  const entries = box.entries;
  if (entries.length < 2) return null;
  let minR = 255;
  let maxR = 0;
  let minG = 255;
  let maxG = 0;
  let minB = 255;
  let maxB = 0;
  for (const entry of entries) {
    if (entry.r < minR) minR = entry.r;
    if (entry.r > maxR) maxR = entry.r;
    if (entry.g < minG) minG = entry.g;
    if (entry.g > maxG) maxG = entry.g;
    if (entry.b < minB) minB = entry.b;
    if (entry.b > maxB) maxB = entry.b;
  }
  const rangeR = maxR - minR;
  const rangeG = maxG - minG;
  const rangeB = maxB - minB;
  let channel: "r" | "g" | "b" = "r";
  if (rangeG >= rangeR && rangeG >= rangeB) channel = "g";
  else if (rangeB >= rangeR && rangeB >= rangeG) channel = "b";
  const sorted = entries.slice().sort((a, b) => a[channel] - b[channel]);
  let total = 0;
  for (const entry of sorted) total += entry.count;
  let accumulated = 0;
  let splitIndex = 1;
  for (let i = 0; i < sorted.length - 1; i += 1) {
    accumulated += sorted[i]!.count;
    splitIndex = i + 1;
    if (accumulated * 2 >= total) break;
  }
  const left = sorted.slice(0, splitIndex);
  const right = sorted.slice(splitIndex);
  if (left.length === 0 || right.length === 0) {
    const half = Math.max(1, Math.floor(sorted.length / 2));
    return [
      { entries: sorted.slice(0, half), range: 0 },
      { entries: sorted.slice(half), range: 0 },
    ];
  }
  return [
    { entries: left, range: colorRange(left) },
    { entries: right, range: colorRange(right) },
  ];
}

function buildPalette(entries: ColorEntry[], maxColors: number): TermRgb[] {
  if (entries.length === 0) return [];
  if (entries.length <= maxColors) {
    return entries.map((entry) => [entry.r, entry.g, entry.b] as const);
  }
  const boxes: ColorBox[] = [{ entries, range: colorRange(entries) }];
  while (boxes.length < maxColors) {
    let bestIndex = -1;
    let bestRange = -1;
    for (let i = 0; i < boxes.length; i += 1) {
      const box = boxes[i]!;
      if (box.entries.length > 1 && box.range > bestRange) {
        bestRange = box.range;
        bestIndex = i;
      }
    }
    if (bestIndex < 0) break;
    const split = splitBox(boxes[bestIndex]!);
    if (!split) break;
    boxes.splice(bestIndex, 1, split[0], split[1]);
  }
  const palette: TermRgb[] = [];
  for (const box of boxes) {
    let r = 0;
    let g = 0;
    let b = 0;
    let weight = 0;
    for (const entry of box.entries) {
      r += entry.r * entry.count;
      g += entry.g * entry.count;
      b += entry.b * entry.count;
      weight += entry.count;
    }
    if (weight <= 0) {
      const first = box.entries[0]!;
      palette.push([first.r, first.g, first.b]);
    } else {
      palette.push([
        Math.round(r / weight),
        Math.round(g / weight),
        Math.round(b / weight),
      ]);
    }
  }
  return palette;
}

function nearestPaletteIndex(palette: TermRgb[], r: number, g: number, b: number): number {
  let best = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let i = 0; i < palette.length; i += 1) {
    const color = palette[i]!;
    const dr = r - color[0];
    const dg = g - color[1];
    const db = b - color[2];
    const distance = dr * dr + dg * dg + db * db;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = i;
    }
  }
  return best;
}

function sixelPercent(channel: number): number {
  return Math.round((Math.min(255, Math.max(0, channel)) * 100) / 255);
}

function rleChars(chars: string): string {
  let out = "";
  let index = 0;
  while (index < chars.length) {
    const ch = chars[index]!;
    let run = 1;
    while (index + run < chars.length && chars[index + run] === ch) run += 1;
    if (run >= 4) out += `!${run}${ch}`;
    else out += ch.repeat(run);
    index += run;
  }
  return out;
}

/** Encode an RGBA image as a Sixel DCS sequence with palette quantization. */
export function encodeSixelImage(
  image: TermRgbaImage,
  options: SixelImageOptions = {},
): string {
  const width = Math.max(0, Math.floor(image.width));
  const height = Math.max(0, Math.floor(image.height));
  const requestedColors = options.maxColors ?? 64;
  const maxColors = Math.max(
    2,
    Math.min(256, Number.isFinite(requestedColors) ? Math.floor(requestedColors) : 64),
  );

  const counts = new Map<number, number>();
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      if (offset + 3 >= image.data.length) continue;
      const alpha = image.data[offset + 3]!;
      if (alpha < 128) continue;
      const r = image.data[offset]!;
      const g = image.data[offset + 1]!;
      const b = image.data[offset + 2]!;
      const key = (r << 16) | (g << 8) | b;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const entries: ColorEntry[] = [];
  for (const [key, count] of counts) {
    entries.push({
      r: (key >> 16) & 0xff,
      g: (key >> 8) & 0xff,
      b: key & 0xff,
      count,
    });
  }
  const palette = buildPalette(entries, maxColors);

  const indexGrid = new Int16Array(width * height);
  indexGrid.fill(-1);
  if (palette.length > 0) {
    const cache = new Map<number, number>();
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const offset = (y * width + x) * 4;
        if (offset + 3 >= image.data.length) continue;
        const alpha = image.data[offset + 3]!;
        if (alpha < 128) continue;
        const r = image.data[offset]!;
        const g = image.data[offset + 1]!;
        const b = image.data[offset + 2]!;
        const key = (r << 16) | (g << 8) | b;
        let paletteIndex = cache.get(key);
        if (paletteIndex === undefined) {
          paletteIndex = nearestPaletteIndex(palette, r, g, b);
          cache.set(key, paletteIndex);
        }
        indexGrid[y * width + x] = paletteIndex;
      }
    }
  }

  const parts: string[] = ["\u001bPq"];
  // Raster attributes: 1:1 aspect, explicit width/height.
  parts.push(`"1;1;${width};${height}`);
  // Transparent pixels remain unpainted for every background mode; hosts may
  // select raster background behavior in their DCS parameters if needed.
  void options.backgroundMode;
  for (let i = 0; i < palette.length; i += 1) {
    const color = palette[i]!;
    parts.push(
      `#${i};2;${sixelPercent(color[0])};${sixelPercent(color[1])};${sixelPercent(color[2])}`,
    );
  }

  const bandCount = Math.ceil(height / 6);
  const bandMask = new Int32Array(palette.length);
  for (let band = 0; band < bandCount; band += 1) {
    bandMask.fill(0);
    for (let dy = 0; dy < 6; dy += 1) {
      const y = band * 6 + dy;
      if (y >= height) break;
      for (let x = 0; x < width; x += 1) {
        const paletteIndex = indexGrid[y * width + x]!;
        if (paletteIndex >= 0) bandMask[paletteIndex] = 1;
      }
    }
    let firstColor = true;
    for (let c = 0; c < palette.length; c += 1) {
      if (bandMask[c] === 0) continue;
      if (!firstColor) parts.push("$");
      firstColor = false;
      parts.push(`#${c}`);
      let chars = "";
      for (let x = 0; x < width; x += 1) {
        let bits = 0;
        for (let dy = 0; dy < 6; dy += 1) {
          const y = band * 6 + dy;
          if (y >= height) break;
          if (indexGrid[y * width + x] === c) bits |= 1 << dy;
        }
        chars += String.fromCharCode(63 + bits);
      }
      parts.push(rleChars(chars));
    }
    if (band < bandCount - 1) parts.push("-");
  }
  parts.push("\u001b\\");
  return parts.join("");
}

/* ------------------------------------------------------------------------- */
/* Unicode half-block fallback                                               */
/* ------------------------------------------------------------------------- */

function blendChannel(channel: number, alpha: number, background: number): number {
  const amount = Math.max(0, Math.min(255, alpha)) / 255;
  return Math.round(channel * amount + background * (1 - amount));
}

function samplePixel(
  image: TermRgbaImage,
  x: number,
  y: number,
  background: TermRgb,
): TermRgb {
  const width = image.width;
  const height = image.height;
  if (width <= 0 || height <= 0) return background;
  const sx = Math.max(0, Math.min(width - 1, x));
  const sy = Math.max(0, Math.min(height - 1, y));
  const offset = (sy * width + sx) * 4;
  if (offset + 3 >= image.data.length) return background;
  const r = image.data[offset]!;
  const g = image.data[offset + 1]!;
  const b = image.data[offset + 2]!;
  const a = image.data[offset + 3]!;
  if (a >= 255) return [r, g, b];
  return [
    blendChannel(r, a, background[0]),
    blendChannel(g, a, background[1]),
    blendChannel(b, a, background[2]),
  ];
}

/**
 * Render an RGBA image into `rect` with Unicode upper half blocks (`▀`):
 * foreground = top sub-pixel, background = bottom sub-pixel.
 */
export function renderHalfBlockImage(
  grid: CellGrid,
  image: TermRgbaImage,
  rect: TermRect,
  options: HalfBlockImageOptions = {},
): void {
  const background = options.background ?? ([0, 0, 0] as const);
  const rectX = Math.floor(rect.x);
  const rectY = Math.floor(rect.y);
  const rectWidth = Math.floor(rect.width);
  const rectHeight = Math.floor(rect.height);
  if (rectWidth <= 0 || rectHeight <= 0) return;
  const imageWidth = image.width;
  const imageHeight = image.height;
  if (imageWidth <= 0 || imageHeight <= 0) return;
  const subHeight = rectHeight * 2;
  for (let cellY = 0; cellY < rectHeight; cellY += 1) {
    const topSy = Math.min(
      imageHeight - 1,
      Math.floor(((cellY * 2 + 0.5) * imageHeight) / subHeight),
    );
    const bottomSy = Math.min(
      imageHeight - 1,
      Math.floor(((cellY * 2 + 1 + 0.5) * imageHeight) / subHeight),
    );
    for (let cellX = 0; cellX < rectWidth; cellX += 1) {
      const sx = Math.min(
        imageWidth - 1,
        Math.floor(((cellX + 0.5) * imageWidth) / rectWidth),
      );
      const top = samplePixel(image, sx, topSy, background);
      const bottom = samplePixel(image, sx, bottomSy, background);
      grid.putChar(rectX + cellX, rectY + cellY, "▀", { fg: top, bg: bottom });
    }
  }
}
