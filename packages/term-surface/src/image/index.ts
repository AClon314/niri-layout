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

export type KittyImageInput =
  | TermRgbaImage
  | { format: "png"; data: Uint8Array; width?: number; height?: number };

export interface ITerm2ImageOptions {
  /** Optional file name; encoded as UTF-8 base64 in `name=`. */
  name?: string;
  /** Display width (pixels or CSS-like units such as `"50%"` / `"auto"`). */
  width?: number | string;
  /** Display height (pixels or CSS-like units such as `"50%"` / `"auto"`). */
  height?: number | string;
  /** Preserve aspect ratio (default true). False emits `preserveAspectRatio=0`. */
  preserveAspectRatio?: boolean;
  /** Inline image flag (default true). */
  inline?: boolean;
  /** Optional zero-based column for a 1-based CUP move before the OSC. */
  col?: number;
  /** Optional zero-based row for a 1-based CUP move before the OSC. */
  row?: number;
  /** OSC terminator (default `"bel"`). */
  st?: "bel" | "st";
  /** Wrap all ESC sequences in tmux DCS passthrough. */
  tmuxPassthrough?: boolean;
}

function utf8Bytes(text: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    let cp = text.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (next - 0xdc00);
        i += 1;
      } else {
        cp = 0xfffd;
      }
    } else if (cp >= 0xdc00 && cp <= 0xdfff) {
      cp = 0xfffd;
    }
    if (cp < 0x80) {
      bytes.push(cp);
    } else if (cp < 0x800) {
      bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      bytes.push(
        0xe0 | (cp >> 12),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    } else {
      bytes.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    }
  }
  return new Uint8Array(bytes);
}

function iterm2Dimension(value: number | string): string {
  if (typeof value === "number") {
    return String(Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0);
  }
  return value;
}

function wrapTmuxPassthrough(sequence: string): string {
  return `\u001bPtmux;${sequence.replaceAll("\u001b", "\u001b\u001b")}\u001b\\`;
}

/**
 * Encode encoded image bytes (PNG/JPEG/GIF/WebP) as an iTerm2 inline image
 * OSC 1337 sequence. `@xterm/addon-image` also consumes this format in the
 * browser, complementing Sixel in xterm.js.
 */
export function encodeITerm2Image(
  data: Uint8Array,
  options: ITerm2ImageOptions = {},
): string {
  const parts: string[] = [
    `File=inline=${options.inline === false ? 0 : 1}`,
    `size=${data.length}`,
  ];
  if (options.name !== undefined) {
    parts.push(`name=${encodeBase64(utf8Bytes(options.name))}`);
  }
  if (options.width !== undefined) {
    parts.push(`width=${iterm2Dimension(options.width)}`);
  }
  if (options.height !== undefined) {
    parts.push(`height=${iterm2Dimension(options.height)}`);
  }
  if (options.preserveAspectRatio === false) {
    parts.push("preserveAspectRatio=0");
  } else if (options.preserveAspectRatio === true) {
    parts.push("preserveAspectRatio=1");
  }
  const terminator = options.st === "st" ? "\u001b\\" : "\u0007";
  const chunks: string[] = [];
  if (options.col !== undefined || options.row !== undefined) {
    const col = Math.max(0, Math.floor(options.col ?? 0));
    const row = Math.max(0, Math.floor(options.row ?? 0));
    chunks.push(`\u001b[${row + 1};${col + 1}H`);
  }
  chunks.push(
    `\u001b]1337;${parts.join(";")}:${encodeBase64(data)}${terminator}`,
  );
  const sequence = chunks.join("");
  return options.tmuxPassthrough === true
    ? wrapTmuxPassthrough(sequence)
    : sequence;
}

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

export interface KittyPlacement {
  id: number;
  sequence: string;
  reused: boolean;
}

export interface KittyImageCache {
  /** Upload a new image or reuse its placement for a previously seen key. */
  place(
    key: string,
    image: KittyImageInput,
    options?: Omit<KittyImageOptions, "id">,
  ): KittyPlacement;
  /** Queue the image id behind `key` for deletion and forget the key. */
  release(key: string): boolean;
  /** Emit and drain all queued `encodeKittyDeleteImages({ id })` sequences. */
  flushClears(): string;
  /** Forget all cache entries and emit a global image-delete sequence. */
  clearAll(): string;
  has(key: string): boolean;
  readonly size: number;
}

function encodeKittyPlacement(
  id: number,
  options: Omit<KittyImageOptions, "id">,
): string {
  const params: string[] = ["a=p", `i=${Math.floor(id)}`];
  if (options.cols !== undefined) params.push(`c=${Math.max(1, Math.floor(options.cols))}`);
  if (options.rows !== undefined) params.push(`r=${Math.max(1, Math.floor(options.rows))}`);
  if (options.quiet !== undefined) params.push(`q=${options.quiet}`);
  const out: string[] = [];
  if (options.col !== undefined || options.row !== undefined) {
    const col = Math.max(0, Math.floor(options.col ?? 0));
    const row = Math.max(0, Math.floor(options.row ?? 0));
    out.push(`\u001b[${row + 1};${col + 1}H`);
  }
  out.push(`\u001b_G${params.join(",")}\u001b\\`);
  return out.join("");
}

/**
 * Create a Kitty image cache that uploads pixels once per key and reuses the
 * allocated image id with compact `a=p,i=<id>` placement commands. Released
 * ids are deleted in batches through `flushClears()`.
 */
export function createKittyImageCache(): KittyImageCache {
  const images = new Map<string, number>();
  const pendingClears: number[] = [];
  let nextId = 1;

  const containsId = (id: number): boolean => {
    for (const existing of images.values()) {
      if (existing === id) return true;
    }
    return false;
  };

  const allocateId = (): number => {
    let id = nextId;
    nextId = id >= 0xffffffff ? 1 : id + 1;
    while (id === 0 || containsId(id)) {
      id = nextId;
      nextId = id >= 0xffffffff ? 1 : id + 1;
    }
    return id;
  };

  return {
    place(key, image, options = {}) {
      const existing = images.get(key);
      if (existing !== undefined) {
        return {
          id: existing,
          sequence: encodeKittyPlacement(existing, options),
          reused: true,
        };
      }
      const id = allocateId();
      images.set(key, id);
      return {
        id,
        sequence: encodeKittyImage(image, { ...options, id }),
        reused: false,
      };
    },
    release(key) {
      const id = images.get(key);
      if (id === undefined) return false;
      images.delete(key);
      pendingClears.push(id);
      return true;
    },
    flushClears() {
      if (pendingClears.length === 0) return "";
      const ids = pendingClears.splice(0, pendingClears.length);
      return ids.map((id) => encodeKittyDeleteImages({ id })).join("");
    },
    clearAll() {
      images.clear();
      pendingClears.length = 0;
      return encodeKittyDeleteImages({ all: true });
    },
    has(key) {
      return images.has(key);
    },
    get size() {
      return images.size;
    },
  };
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


/* ------------------------------------------------------------------------- */
/* Chafa-style Unicode symbol renderers                                      */
/* ------------------------------------------------------------------------- */

export type SymbolRenderMode = "halfblock" | "quadrant" | "sextant" | "braille";

export interface SymbolImageOptions extends HalfBlockImageOptions {
  mode?: SymbolRenderMode;
}

const QUADRANT_CHARS: readonly string[] = [
  " ", "▘", "▝", "▀",
  "▖", "▌", "▞", "▛",
  "▗", "▚", "▐", "▜",
  "▄", "▙", "▟", "█",
];

function sampleCellSubpixels(
  image: TermRgbaImage,
  rectWidth: number,
  rectHeight: number,
  cellX: number,
  cellY: number,
  subCols: number,
  subRows: number,
  background: TermRgb,
  out: TermRgb[],
): void {
  const imageWidth = image.width;
  const imageHeight = image.height;
  const subWidth = rectWidth * subCols;
  const subHeight = rectHeight * subRows;
  let index = 0;
  for (let subY = 0; subY < subRows; subY += 1) {
    const sy = Math.min(
      imageHeight - 1,
      Math.floor(((cellY * subRows + subY + 0.5) * imageHeight) / subHeight),
    );
    for (let subX = 0; subX < subCols; subX += 1) {
      const sx = Math.min(
        imageWidth - 1,
        Math.floor(((cellX * subCols + subX + 0.5) * imageWidth) / subWidth),
      );
      out[index] = samplePixel(image, sx, sy, background);
      index += 1;
    }
  }
}

function luminance(color: TermRgb): number {
  return color[0] * 299 + color[1] * 587 + color[2] * 114;
}

function popcount(value: number): number {
  let count = 0;
  let remaining = value;
  while (remaining !== 0) {
    count += remaining & 1;
    remaining >>>= 1;
  }
  return count;
}

interface PartitionChoice {
  mask: number;
  fg: TermRgb;
  bg: TermRgb;
}

function choosePartition(samples: readonly TermRgb[]): PartitionChoice {
  const count = samples.length;
  let bestMask = 0;
  let bestFg: TermRgb = [0, 0, 0];
  let bestBg: TermRgb = [0, 0, 0];
  let bestError = Number.POSITIVE_INFINITY;
  let bestPop = -1;
  let bestFgLum = -1;
  let bestFgBrighter = false;
  const totalMasks = 1 << count;
  for (let mask = 0; mask < totalMasks; mask += 1) {
    let fr = 0;
    let fg = 0;
    let fb = 0;
    let fn = 0;
    let br = 0;
    let bg = 0;
    let bb = 0;
    let bn = 0;
    for (let i = 0; i < count; i += 1) {
      const color = samples[i]!;
      if ((mask & (1 << i)) !== 0) {
        fr += color[0];
        fg += color[1];
        fb += color[2];
        fn += 1;
      } else {
        br += color[0];
        bg += color[1];
        bb += color[2];
        bn += 1;
      }
    }
    const bgColor: TermRgb = bn > 0 ? [br / bn, bg / bn, bb / bn] : [0, 0, 0];
    const fgColor: TermRgb =
      fn > 0 ? [fr / fn, fg / fn, fb / fn] : [bgColor[0], bgColor[1], bgColor[2]];
    // Fill an empty background with the foreground mean for a full-cell style.
    const resolvedBg: TermRgb =
      bn > 0 ? [bgColor[0], bgColor[1], bgColor[2]] : [fgColor[0], fgColor[1], fgColor[2]];
    let error = 0;
    for (let i = 0; i < count; i += 1) {
      const color = samples[i]!;
      const target = (mask & (1 << i)) !== 0 ? fgColor : resolvedBg;
      const dr = color[0] - target[0];
      const dg = color[1] - target[1];
      const db = color[2] - target[2];
      error += dr * dr + dg * dg + db * db;
    }
    const pop = popcount(mask);
    const fgLum = luminance(fgColor);
    const fgLumRounded = Math.round(fgLum);
    const fgBrighter = fgLum >= luminance(resolvedBg);
    let better = false;
    if (error < bestError - 1e-9) {
      better = true;
    } else if (Math.abs(error - bestError) <= 1e-9) {
      // Prefer brighter foreground, then more filled masks (full block tie).
      if (fgBrighter !== bestFgBrighter) {
        better = fgBrighter;
      } else if (pop !== bestPop) {
        better = pop > bestPop;
      } else if (fgLumRounded !== bestFgLum) {
        better = fgLumRounded > bestFgLum;
      } else if (mask < bestMask) {
        better = true;
      }
    }
    if (better) {
      bestMask = mask;
      bestFg = [Math.round(fgColor[0]), Math.round(fgColor[1]), Math.round(fgColor[2])];
      bestBg = [Math.round(resolvedBg[0]), Math.round(resolvedBg[1]), Math.round(resolvedBg[2])];
      bestError = error;
      bestPop = pop;
      bestFgLum = fgLumRounded;
      bestFgBrighter = fgBrighter;
    }
  }
  return { mask: bestMask, fg: bestFg, bg: bestBg };
}

function sextantChar(mask: number): string {
  if (mask <= 0) return " ";
  if (mask === 21) return "▌";
  if (mask === 42) return "▐";
  if (mask === 63) return "█";
  let index = mask - 1;
  if (mask > 21) index -= 1;
  if (mask > 42) index -= 1;
  return String.fromCodePoint(0x1fb00 + index);
}

/**
 * Render an RGBA image with 2x2 quadrant block symbols, choosing the best of
 * all 16 patterns per cell by minimizing squared RGB error.
 */
export function renderQuadrantImage(
  grid: CellGrid,
  image: TermRgbaImage,
  rect: TermRect,
  options: SymbolImageOptions = {},
): void {
  const background = options.background ?? ([0, 0, 0] as const);
  const rectX = Math.floor(rect.x);
  const rectY = Math.floor(rect.y);
  const rectWidth = Math.floor(rect.width);
  const rectHeight = Math.floor(rect.height);
  if (rectWidth <= 0 || rectHeight <= 0) return;
  if (image.width <= 0 || image.height <= 0) return;
  const samples: TermRgb[] = new Array(4);
  for (let cellY = 0; cellY < rectHeight; cellY += 1) {
    for (let cellX = 0; cellX < rectWidth; cellX += 1) {
      sampleCellSubpixels(
        image,
        rectWidth,
        rectHeight,
        cellX,
        cellY,
        2,
        2,
        background,
        samples,
      );
      const choice = choosePartition(samples);
      grid.putChar(rectX + cellX, rectY + cellY, QUADRANT_CHARS[choice.mask]!, {
        fg: choice.fg,
        bg: choice.bg,
      });
    }
  }
}

/**
 * Render an RGBA image with 2x3 sextant symbols, choosing the best of all 64
 * legacy-computing patterns per cell by minimizing squared RGB error.
 */
export function renderSextantImage(
  grid: CellGrid,
  image: TermRgbaImage,
  rect: TermRect,
  options: SymbolImageOptions = {},
): void {
  const background = options.background ?? ([0, 0, 0] as const);
  const rectX = Math.floor(rect.x);
  const rectY = Math.floor(rect.y);
  const rectWidth = Math.floor(rect.width);
  const rectHeight = Math.floor(rect.height);
  if (rectWidth <= 0 || rectHeight <= 0) return;
  if (image.width <= 0 || image.height <= 0) return;
  const samples: TermRgb[] = new Array(6);
  for (let cellY = 0; cellY < rectHeight; cellY += 1) {
    for (let cellX = 0; cellX < rectWidth; cellX += 1) {
      sampleCellSubpixels(
        image,
        rectWidth,
        rectHeight,
        cellX,
        cellY,
        2,
        3,
        background,
        samples,
      );
      const choice = choosePartition(samples);
      grid.putChar(rectX + cellX, rectY + cellY, sextantChar(choice.mask), {
        fg: choice.fg,
        bg: choice.bg,
      });
    }
  }
}

const BRAILLE_BITS: readonly number[] = [
  0x01, 0x08,
  0x02, 0x10,
  0x04, 0x20,
  0x40, 0x80,
];

/**
 * Render an RGBA image with 2x4 braille dot patterns (`U+2800..U+28FF`),
 * thresholding each cell against its local luminance midpoint.
 */
export function renderBrailleImage(
  grid: CellGrid,
  image: TermRgbaImage,
  rect: TermRect,
  options: SymbolImageOptions = {},
): void {
  const background = options.background ?? ([0, 0, 0] as const);
  const rectX = Math.floor(rect.x);
  const rectY = Math.floor(rect.y);
  const rectWidth = Math.floor(rect.width);
  const rectHeight = Math.floor(rect.height);
  if (rectWidth <= 0 || rectHeight <= 0) return;
  if (image.width <= 0 || image.height <= 0) return;
  const samples: TermRgb[] = new Array(8);
  for (let cellY = 0; cellY < rectHeight; cellY += 1) {
    for (let cellX = 0; cellX < rectWidth; cellX += 1) {
      sampleCellSubpixels(
        image,
        rectWidth,
        rectHeight,
        cellX,
        cellY,
        2,
        4,
        background,
        samples,
      );
      let minLum = Number.POSITIVE_INFINITY;
      let maxLum = Number.NEGATIVE_INFINITY;
      for (let i = 0; i < 8; i += 1) {
        const lum = luminance(samples[i]!);
        if (lum < minLum) minLum = lum;
        if (lum > maxLum) maxLum = lum;
      }
      const midpoint = (minLum + maxLum) / 2;
      let mask = 0;
      let lr = 0;
      let lg = 0;
      let lb = 0;
      let ln = 0;
      let dr = 0;
      let dg = 0;
      let db = 0;
      let dn = 0;
      for (let i = 0; i < 8; i += 1) {
        const color = samples[i]!;
        if (luminance(color) >= midpoint) {
          mask |= BRAILLE_BITS[i]!;
          lr += color[0];
          lg += color[1];
          lb += color[2];
          ln += 1;
        } else {
          dr += color[0];
          dg += color[1];
          db += color[2];
          dn += 1;
        }
      }
      const fg: TermRgb =
        ln > 0
          ? [Math.round(lr / ln), Math.round(lg / ln), Math.round(lb / ln)]
          : [background[0], background[1], background[2]];
      const bg: TermRgb =
        dn > 0
          ? [Math.round(dr / dn), Math.round(dg / dn), Math.round(db / dn)]
          : [background[0], background[1], background[2]];
      grid.putChar(
        rectX + cellX,
        rectY + cellY,
        String.fromCodePoint(0x2800 + mask),
        { fg, bg },
      );
    }
  }
}

/** Dispatch to the requested Unicode symbol renderer (default half-block). */
export function renderSymbolImage(
  grid: CellGrid,
  image: TermRgbaImage,
  rect: TermRect,
  options: SymbolImageOptions = {},
): void {
  const mode = options.mode ?? "halfblock";
  if (mode === "quadrant") {
    renderQuadrantImage(grid, image, rect, options);
  } else if (mode === "sextant") {
    renderSextantImage(grid, image, rect, options);
  } else if (mode === "braille") {
    renderBrailleImage(grid, image, rect, options);
  } else {
    renderHalfBlockImage(grid, image, rect, options);
  }
}

/* ------------------------------------------------------------------------- */
/* Terminal graphics capability / quirk detection                            */
/* ------------------------------------------------------------------------- */

export type TermGraphicsProtocol =
  | "kitty"
  | "iterm2"
  | "sixel"
  | "sextant"
  | "quadrant"
  | "halfblock"
  | "braille"
  | "none";

/** Explicit environment snapshot; detection never reads ambient globals. */
export interface TermGraphicsEnv {
  readonly term?: string;
  readonly termProgram?: string;
  readonly termProgramVersion?: string;
  readonly kittyWindowId?: string;
  readonly tmux?: string;
  readonly zellij?: string;
  readonly wtSession?: string;
  readonly xtermImageAddon?: boolean;
  readonly colorterm?: string;
  readonly fresh?: boolean;
}

export interface DetectedGraphicsCapabilities {
  readonly preferred: TermGraphicsProtocol;
  readonly supported: readonly TermGraphicsProtocol[];
  readonly bleedsApc: boolean;
  readonly sixelScrollCorrupted: boolean;
  readonly zellijSixelBroken: boolean;
  readonly maxSixelColors: number;
}

/** Pluggable custom encoder contract (for example a custom WASM backend). */
export interface TermImageEncoderOptions {
  cols?: number;
  rows?: number;
  maxColors?: number;
  background?: TermRgb;
  mode?: SymbolRenderMode;
}

export interface TermImageEncoder {
  readonly name?: string;
  readonly protocol?: TermGraphicsProtocol;
  encode(image: TermRgbaImage, options?: TermImageEncoderOptions): string;
  render?(
    grid: CellGrid,
    image: TermRgbaImage,
    rect: TermRect,
    options?: SymbolImageOptions,
  ): void;
}

const FALLBACK_GRAPHICS: readonly TermGraphicsProtocol[] = [
  "halfblock",
  "quadrant",
  "sextant",
  "braille",
];

function normalizedEnvValue(value: string | undefined): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function hasEnvValue(value: string | undefined): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Pure detection of inline graphics support and known terminal quirks,
 * following Chawan's quirk matrix (tmux Sixel scroll corruption, broken
 * Zellij Sixel, APC-bleeding legacy terminals, Fresh cell-only buffers).
 */
export function detectGraphicsCapabilities(
  env: TermGraphicsEnv,
): DetectedGraphicsCapabilities {
  const term = normalizedEnvValue(env.term);
  const termProgram = normalizedEnvValue(env.termProgram);
  const tmuxPresent =
    hasEnvValue(env.tmux) || term === "tmux" || term.startsWith("tmux-");
  const zellijPresent =
    hasEnvValue(env.zellij) || term === "zellij" || term.startsWith("zellij-");

  if (env.fresh === true) {
    return {
      preferred: "halfblock",
      supported: ["halfblock", "quadrant", "sextant", "braille"],
      bleedsApc: false,
      sixelScrollCorrupted: false,
      zellijSixelBroken: false,
      maxSixelColors: 256,
    };
  }

  const legacyMinimal =
    term === "linux" ||
    term.startsWith("linux-") ||
    term === "dumb" ||
    term.startsWith("dumb-") ||
    term.startsWith("vt100") ||
    term.startsWith("vt220") ||
    term.startsWith("vt420") ||
    term.startsWith("rxvt") ||
    term.startsWith("urxvt") ||
    term === "st" ||
    term.startsWith("st-") ||
    term.startsWith("st_") ||
    term.startsWith("st.");

  const isKitty =
    term === "xterm-kitty" ||
    term.startsWith("xterm-kitty") ||
    term === "kitty" ||
    termProgram === "kitty" ||
    hasEnvValue(env.kittyWindowId);
  const isGhostty =
    term === "xterm-ghostty" ||
    term.startsWith("xterm-ghostty") ||
    term === "ghostty" ||
    termProgram === "ghostty";
  const isWezTerm = termProgram === "wezterm" || term === "wezterm";
  const isItermOrVscode =
    termProgram === "iterm.app" ||
    termProgram === "iterm2" ||
    termProgram === "vscode" ||
    termProgram.startsWith("vscode-");
  const isSixelTerminal =
    term.startsWith("foot") ||
    term.startsWith("mlterm") ||
    term.startsWith("mintty") ||
    term.startsWith("contour") ||
    term.startsWith("konsole") ||
    term.startsWith("xterm") ||
    termProgram === "mintty" ||
    termProgram === "contour" ||
    termProgram === "konsole" ||
    termProgram === "foot";
  const isWindowsTerminal = hasEnvValue(env.wtSession);

  let supported: TermGraphicsProtocol[];
  let bleedsApc = false;

  if (env.xtermImageAddon === true) {
    supported = ["iterm2", "sixel", "sextant", "quadrant", "halfblock", "braille"];
  } else if (isKitty || isGhostty) {
    supported = ["kitty", ...FALLBACK_GRAPHICS];
  } else if (isWezTerm) {
    supported = [
      "kitty",
      "iterm2",
      "sixel",
      ...FALLBACK_GRAPHICS,
    ];
  } else if (isItermOrVscode) {
    supported = ["iterm2", "sixel", ...FALLBACK_GRAPHICS];
  } else if (legacyMinimal) {
    bleedsApc = true;
    supported = [...FALLBACK_GRAPHICS];
  } else if (isSixelTerminal) {
    supported = ["sixel", ...FALLBACK_GRAPHICS];
  } else if (isWindowsTerminal) {
    supported = ["sixel", ...FALLBACK_GRAPHICS];
  } else {
    supported = [...FALLBACK_GRAPHICS];
  }

  const zellijSixelBroken = zellijPresent;
  if (zellijSixelBroken) {
    supported = supported.filter((protocol) => protocol !== "sixel");
  }

  const sixelScrollCorrupted = tmuxPresent;
  if (sixelScrollCorrupted) {
    // Raw Kitty is disabled through tmux; fall back to the next supported mode.
    supported = supported.filter((protocol) => protocol !== "kitty");
  }

  if (supported.length === 0) supported = [...FALLBACK_GRAPHICS];
  const preferred = supported[0] ?? "none";
  return {
    preferred,
    supported,
    bleedsApc,
    sixelScrollCorrupted,
    zellijSixelBroken,
    maxSixelColors: 256,
  };
}
