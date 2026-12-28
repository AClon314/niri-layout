import { describe, expect, test } from "bun:test";
import { CellGrid } from "../src/index.ts";
import {
  encodeBase64,
  encodeKittyDeleteImages,
  encodeKittyImage,
  encodeSixelImage,
  renderHalfBlockImage,
  type TermRgbaImage,
} from "../src/image/index.ts";

function solidImage(width: number, height: number, rgba: readonly [number, number, number, number]): TermRgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = rgba[0];
    data[i * 4 + 1] = rgba[1];
    data[i * 4 + 2] = rgba[2];
    data[i * 4 + 3] = rgba[3];
  }
  return { width, height, data };
}

function extractKittyPayloads(text: string): string[] {
  const payloads: string[] = [];
  let cursor = 0;
  while (true) {
    const start = text.indexOf("\u001b_G", cursor);
    if (start < 0) break;
    const end = text.indexOf("\u001b\\", start);
    if (end < 0) break;
    const body = text.slice(start + 3, end);
    const semi = body.indexOf(";");
    if (semi >= 0) payloads.push(body.slice(semi + 1));
    cursor = end + 2;
  }
  return payloads;
}

describe("pure base64", () => {
  test("matches known vectors and byte arrays", () => {
    expect(encodeBase64(new Uint8Array([]))).toBe("");
    expect(encodeBase64(new TextEncoder().encode("f"))).toBe("Zg==");
    expect(encodeBase64(new TextEncoder().encode("fo"))).toBe("Zm8=");
    expect(encodeBase64(new TextEncoder().encode("foo"))).toBe("Zm9v");
    expect(encodeBase64(new TextEncoder().encode("hello"))).toBe("aGVsbG8=");
    const bytes = new Uint8Array([0, 1, 2, 253, 254, 255]);
    expect(encodeBase64(bytes)).toBe(Buffer.from(bytes).toString("base64"));
  });
});

describe("Kitty graphics protocol", () => {
  test("encodes raw RGBA with placement options in a single APC chunk", () => {
    const image = solidImage(2, 2, [255, 0, 0, 255]);
    const out = encodeKittyImage(image, { id: 7, cols: 4, rows: 2 });
    expect(out.startsWith("\u001b_G")).toBe(true);
    expect(out.endsWith("\u001b\\")).toBe(true);
    expect(out).toContain("a=T");
    expect(out).toContain("f=32");
    expect(out).toContain("s=2");
    expect(out).toContain("v=2");
    expect(out).toContain("i=7");
    expect(out).toContain("c=4");
    expect(out).toContain("r=2");
    expect(out).toContain("m=0");
    expect(out).toContain(encodeBase64(image.data));
  });

  test("encodes PNG payloads, quiet flag and cursor placement", () => {
    const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
    const out = encodeKittyImage(
      { format: "png", data: png },
      { quiet: 2, col: 4, row: 2, id: 9 },
    );
    expect(out.startsWith("\u001b[3;5H")).toBe(true);
    expect(out).toContain("f=100");
    expect(out).not.toContain("f=32");
    expect(out).toContain("q=2");
    expect(out).toContain("i=9");
    expect(out).toContain(encodeBase64(png));
  });

  test("chunks large payloads with m=1 continuations and m=0 final", () => {
    const data = new Uint8Array(2400);
    for (let i = 0; i < data.length; i += 1) data[i] = i & 0xff;
    const image: TermRgbaImage = { width: 400, height: 1, data };
    const expected = encodeBase64(data);
    const out = encodeKittyImage(image, { chunkSize: 512 });
    const chunks = extractKittyPayloads(out);
    expect(chunks.length).toBe(Math.ceil(expected.length / 512));
    expect(chunks.join("")).toBe(expected);
    const apcCount = out.split("\u001b_G").length - 1;
    expect(apcCount).toBe(chunks.length);
    expect(out).toContain("m=1;");
    // First chunk includes control params; continuation chunks are minimal.
    const secondApcStart = out.indexOf("\u001b_G", out.indexOf("\u001b_G") + 1);
    expect(out.slice(secondApcStart, secondApcStart + 12)).toContain("\u001b_Gm=");
    const lastChunk = chunks[chunks.length - 1]!;
    const lastApc = out.slice(out.lastIndexOf("\u001b_G"));
    expect(lastApc).toContain("m=0;");
    expect(lastChunk.length).toBeLessThanOrEqual(512);
  });

  test("deletes one image or all images", () => {
    expect(encodeKittyDeleteImages()).toBe("\u001b_Ga=d,d=a\u001b\\");
    expect(encodeKittyDeleteImages({ all: true })).toBe("\u001b_Ga=d,d=a\u001b\\");
    expect(encodeKittyDeleteImages({ id: 42 })).toBe("\u001b_Ga=d,d=i,i=42\u001b\\");
  });
});

describe("Sixel graphics protocol", () => {
  test("emits DCS header, palette registers, RLE bands and transparency", () => {
    const image = solidImage(12, 6, [255, 0, 0, 255]);
    const out = encodeSixelImage(image, { maxColors: 4 });
    expect(out.startsWith("\u001bPq")).toBe(true);
    expect(out.endsWith("\u001b\\")).toBe(true);
    expect(out).toContain('"1;1;12;6');
    expect(out).toContain("#0;2;100;0;0");
    expect(out).toContain("#0");
    // 6-bit full column (`~`) RLE compressed across all 12 columns.
    expect(out).toContain("!12~");

    const transparent = new Uint8Array([
      255, 0, 0, 255,
      0, 255, 0, 0,
    ]);
    const twoPixel: TermRgbaImage = { width: 2, height: 1, data: transparent };
    const transparentOut = encodeSixelImage(twoPixel, { maxColors: 2 });
    expect(transparentOut).toContain("#0;2;100;0;0");
    expect(transparentOut).toContain("@?");
  });

  test("quantizes gradients to at most maxColors and clamps to 256", () => {
    const width = 32;
    const height = 4;
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      data[i * 4] = (i * 7) & 0xff;
      data[i * 4 + 1] = (i * 13) & 0xff;
      data[i * 4 + 2] = (i * 29) & 0xff;
      data[i * 4 + 3] = 255;
    }
    const image: TermRgbaImage = { width, height, data };
    const limited = encodeSixelImage(image, { maxColors: 8 });
    const registers = limited.match(/#\d+;2;\d+;\d+;\d+/g) ?? [];
    expect(registers.length).toBeGreaterThan(1);
    expect(registers.length).toBeLessThanOrEqual(8);
    // Raster band separators for height=4 are absent (single band), height=7 adds one.
    const twoBands = encodeSixelImage(solidImage(1, 7, [0, 255, 0, 255]));
    expect(twoBands).toContain("\u001bPq");
    const overLimit = encodeSixelImage(image, { maxColors: 999 });
    const overRegisters = overLimit.match(/#\d+;2;\d+;\d+;\d+/g) ?? [];
    expect(overRegisters.length).toBeLessThanOrEqual(256);
  });

  test("handles an all-transparent image", () => {
    const image = solidImage(3, 2, [0, 0, 0, 0]);
    const out = encodeSixelImage(image);
    expect(out.startsWith("\u001bPq")).toBe(true);
    expect(out.endsWith("\u001b\\")).toBe(true);
    expect(out).not.toContain("#0;2;");
  });
});

describe("Unicode half-block rendering", () => {
  test("renders top row as fg and bottom row as bg", () => {
    const data = new Uint8Array([
      255, 0, 0, 255,
      255, 0, 0, 255,
      0, 0, 255, 255,
      0, 0, 255, 255,
    ]);
    const image: TermRgbaImage = { width: 2, height: 2, data };
    const grid = new CellGrid(2, 1);
    renderHalfBlockImage(grid, image, { x: 0, y: 0, width: 2, height: 1 });
    expect(grid.toPlainText()).toBe("▀▀");
    const frame = grid.toFrame();
    const run = frame.lines[0]![0]!;
    expect(run.text).toBe("▀▀");
    expect(run.fg).toEqual([255, 0, 0]);
    expect(run.bg).toEqual([0, 0, 255]);
  });

  test("alpha blends against background and respects clip bounds", () => {
    const data = new Uint8Array([
      255, 0, 0, 128,
      0, 0, 255, 0,
    ]);
    const image: TermRgbaImage = { width: 1, height: 2, data };
    const grid = new CellGrid(4, 2);
    renderHalfBlockImage(
      grid,
      image,
      { x: 1, y: 1, width: 1, height: 1 },
      { background: [10, 20, 30] },
    );
    const lines = grid.toPlainText().split("\n");
    expect(lines[0]).toBe("    ");
    expect(lines[1]).toBe(" ▀  ");
    const frame = grid.toFrame();
    const cellRun = frame.lines[1]!.find((run) => run.text.includes("▀"));
    expect(cellRun?.fg).toEqual([133, 10, 15]);
    expect(cellRun?.bg).toEqual([10, 20, 30]);
  });
});
