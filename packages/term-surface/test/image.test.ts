import { describe, expect, test } from "bun:test";
import { CellGrid } from "../src/index.ts";
import { ANSI_QUERY_SIXEL_COLORS } from "../src/ansi/index.ts";
import {
  createKittyImageCache,
  detectGraphicsCapabilities,
  encodeBase64,
  encodeITerm2Image,
  encodeKittyDeleteImages,
  encodeKittyImage,
  encodeSixelImage,
  renderBrailleImage,
  renderHalfBlockImage,
  renderQuadrantImage,
  renderSextantImage,
  renderSymbolImage,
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


function pixelImage(
  width: number,
  height: number,
  pixel: (x: number, y: number) => readonly [number, number, number, number],
): TermRgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const rgba = pixel(x, y);
      const offset = (y * width + x) * 4;
      data[offset] = rgba[0];
      data[offset + 1] = rgba[1];
      data[offset + 2] = rgba[2];
      data[offset + 3] = rgba[3];
    }
  }
  return { width, height, data };
}

describe("iTerm2 inline image protocol", () => {
  test("encodes default inline payload with BEL and pure base64", () => {
    const data = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
    const out = encodeITerm2Image(data);
    expect(out).toBe(`\u001b]1337;File=inline=1;size=7:${encodeBase64(data)}\u0007`);
    expect(out.startsWith("\u001b]1337;File=inline=1;size=7:")).toBe(true);
    expect(out.endsWith("\u0007")).toBe(true);
    expect(encodeITerm2Image(data, { inline: false })).toContain("File=inline=0;");
  });

  test("encodes name base64, dimensions and aspect ratio flags", () => {
    const data = new Uint8Array([1, 2, 3]);
    const out = encodeITerm2Image(data, {
      name: "图.png",
      width: 40,
      height: "50%",
      preserveAspectRatio: false,
    });
    expect(out).toContain(`name=${encodeBase64(new TextEncoder().encode("图.png"))}`);
    expect(out).toContain("width=40;height=50%");
    expect(out).toContain("preserveAspectRatio=0:");
    expect(out).not.toContain("preserveAspectRatio=1");
    const auto = encodeITerm2Image(data, { width: "auto", preserveAspectRatio: true });
    expect(auto).toContain("width=auto");
    expect(auto).toContain("preserveAspectRatio=1");
    const defaultAspect = encodeITerm2Image(data);
    expect(defaultAspect).not.toContain("preserveAspectRatio=0");
  });

  test("supports ST terminator, cursor move and tmux passthrough", () => {
    const data = new Uint8Array([9, 8, 7]);
    const st = encodeITerm2Image(data, { st: "st" });
    expect(st.endsWith("\u001b\\")).toBe(true);
    expect(st.endsWith("\u0007")).toBe(false);

    const moved = encodeITerm2Image(data, { col: 4, row: 2 });
    expect(moved.startsWith("\u001b[3;5H\u001b]1337;File=inline=1;")).toBe(true);

    const wrapped = encodeITerm2Image(data, {
      col: 1,
      row: 1,
      st: "st",
      tmuxPassthrough: true,
    });
    expect(wrapped.startsWith("\u001bPtmux;")).toBe(true);
    expect(wrapped.endsWith("\u001b\\")).toBe(true);
    expect(wrapped).toContain("\u001b\u001b[2;2H");
    expect(wrapped).toContain("\u001b\u001b]1337;File=inline=1;");
    expect(wrapped).toContain("\u001b\u001b\\");
  });
});

describe("Unicode symbol renderers", () => {
  test("quadrant finds solid, top/bottom split, checkerboard and diagonal patterns", () => {
    const solid = solidImage(2, 2, [255, 0, 0, 255]);
    const solidGrid = new CellGrid(1, 1);
    renderQuadrantImage(solidGrid, solid, { x: 0, y: 0, width: 1, height: 1 });
    expect(solidGrid.toPlainText()).toBe("█");
    expect(solidGrid.toFrame().lines[0]![0]!.fg).toEqual([255, 0, 0]);

    const topBottom = pixelImage(2, 2, (_x, y) =>
      y === 0 ? [255, 0, 0, 255] : [0, 0, 255, 255],
    );
    const tbGrid = new CellGrid(1, 1);
    renderQuadrantImage(tbGrid, topBottom, { x: 0, y: 0, width: 1, height: 1 });
    expect(tbGrid.toPlainText()).toBe("▀");
    const tbRun = tbGrid.toFrame().lines[0]![0]!;
    expect(tbRun.fg).toEqual([255, 0, 0]);
    expect(tbRun.bg).toEqual([0, 0, 255]);

    const checker = pixelImage(2, 2, (x, y) =>
      (x + y) % 2 === 0 ? [255, 0, 0, 255] : [0, 0, 255, 255],
    );
    const checkerGrid = new CellGrid(1, 1);
    renderQuadrantImage(checkerGrid, checker, { x: 0, y: 0, width: 1, height: 1 });
    expect(checkerGrid.toPlainText()).toBe("▚");
    const checkerRun = checkerGrid.toFrame().lines[0]![0]!;
    expect(checkerRun.fg).toEqual([255, 0, 0]);
    expect(checkerRun.bg).toEqual([0, 0, 255]);

    const diagonal = pixelImage(2, 2, (x, y) =>
      x === 0 && y === 0 ? [255, 0, 0, 255] : [0, 0, 255, 255],
    );
    const diagGrid = new CellGrid(1, 1);
    renderQuadrantImage(diagGrid, diagonal, { x: 0, y: 0, width: 1, height: 1 });
    expect(diagGrid.toPlainText()).toBe("▘");
  });

  test("sextant handles solid, row split, left/right halves and checkerboard", () => {
    const solid = solidImage(2, 3, [0, 255, 0, 255]);
    const solidGrid = new CellGrid(1, 1);
    renderSextantImage(solidGrid, solid, { x: 0, y: 0, width: 1, height: 1 });
    expect(solidGrid.toPlainText()).toBe("█");

    const rows = pixelImage(2, 3, (_x, y) =>
      y === 0 ? [255, 0, 0, 255] : [0, 0, 255, 255],
    );
    const rowGrid = new CellGrid(1, 1);
    renderSextantImage(rowGrid, rows, { x: 0, y: 0, width: 1, height: 1 });
    expect(rowGrid.toPlainText()).toBe("\u{1fb02}");
    const rowRun = rowGrid.toFrame().lines[0]![0]!;
    expect(rowRun.fg).toEqual([255, 0, 0]);
    expect(rowRun.bg).toEqual([0, 0, 255]);

    const leftHalf = pixelImage(2, 3, (x) =>
      x === 0 ? [255, 0, 0, 255] : [0, 0, 255, 255],
    );
    const leftGrid = new CellGrid(1, 1);
    renderSextantImage(leftGrid, leftHalf, { x: 0, y: 0, width: 1, height: 1 });
    expect(leftGrid.toPlainText()).toBe("▌");
    const rightHalf = pixelImage(2, 3, (x) =>
      x === 1 ? [255, 0, 0, 255] : [0, 0, 255, 255],
    );
    const rightGrid = new CellGrid(1, 1);
    renderSextantImage(rightGrid, rightHalf, { x: 0, y: 0, width: 1, height: 1 });
    expect(rightGrid.toPlainText()).toBe("▐");

    const checker = pixelImage(2, 3, (x, y) =>
      (x + y) % 2 === 0 ? [255, 0, 0, 255] : [0, 0, 255, 255],
    );
    const checkerGrid = new CellGrid(1, 1);
    renderSextantImage(checkerGrid, checker, { x: 0, y: 0, width: 1, height: 1 });
    expect(checkerGrid.toPlainText()).toBe(String.fromCodePoint(0x1fb17));
    expect(checkerGrid.toFrame().lines[0]![0]!.fg).toEqual([255, 0, 0]);
  });

  test("braille thresholds local luminance midpoint and assigns fg/bg means", () => {
    const solid = solidImage(2, 4, [255, 0, 0, 255]);
    const solidGrid = new CellGrid(1, 1);
    renderBrailleImage(solidGrid, solid, { x: 0, y: 0, width: 1, height: 1 });
    expect(solidGrid.toPlainText()).toBe("\u28ff");
    const solidRun = solidGrid.toFrame().lines[0]![0]!;
    expect(solidRun.fg).toEqual([255, 0, 0]);
    expect(solidRun.bg).toEqual([0, 0, 0]);

    const half = pixelImage(2, 4, (_x, y) =>
      y < 2 ? [255, 255, 255, 255] : [0, 0, 0, 255],
    );
    const halfGrid = new CellGrid(1, 1);
    renderBrailleImage(halfGrid, half, { x: 0, y: 0, width: 1, height: 1 });
    expect(halfGrid.toPlainText()).toBe("\u281b");
    const halfRun = halfGrid.toFrame().lines[0]![0]!;
    expect(halfRun.fg).toEqual([255, 255, 255]);
    expect(halfRun.bg).toEqual([0, 0, 0]);
  });

  test("alpha blending, bounds clamping and renderSymbolImage dispatch", () => {
    const translucent = pixelImage(1, 1, () => [255, 0, 0, 128]);
    const quadGrid = new CellGrid(3, 2);
    renderQuadrantImage(
      quadGrid,
      translucent,
      { x: 1, y: 1, width: 1, height: 1 },
      { background: [10, 20, 30] },
    );
    const lines = quadGrid.toPlainText().split("\n");
    expect(lines[0]).toBe("   ");
    expect(lines[1]).toBe(" █ ");
    const quadRun = quadGrid.toFrame().lines[1]!.find((run) => run.text.includes("█"));
    expect(quadRun?.fg).toEqual([133, 10, 15]);

    const outOfBounds = new CellGrid(2, 1);
    renderSextantImage(
      outOfBounds,
      solidImage(2, 3, [0, 255, 0, 255]),
      { x: 1, y: 0, width: 3, height: 1 },
    );
    expect(outOfBounds.toPlainText()).toBe(" █");

    const dispSolid = solidImage(1, 2, [255, 0, 0, 255]);
    const halfGrid = new CellGrid(1, 1);
    renderSymbolImage(halfGrid, dispSolid, { x: 0, y: 0, width: 1, height: 1 });
    expect(halfGrid.toPlainText()).toBe("▀");
    const modeGrid = new CellGrid(1, 1);
    renderSymbolImage(
      modeGrid,
      dispSolid,
      { x: 0, y: 0, width: 1, height: 1 },
      { mode: "quadrant" },
    );
    expect(modeGrid.toPlainText()).toBe("█");
    const sextGrid = new CellGrid(1, 1);
    renderSymbolImage(
      sextGrid,
      solidImage(2, 3, [255, 0, 0, 255]),
      { x: 0, y: 0, width: 1, height: 1 },
      { mode: "sextant" },
    );
    expect(sextGrid.toPlainText()).toBe("█");
    const brailleGrid = new CellGrid(1, 1);
    renderSymbolImage(
      brailleGrid,
      solidImage(2, 4, [255, 0, 0, 255]),
      { x: 0, y: 0, width: 1, height: 1 },
      { mode: "braille" },
    );
    expect(brailleGrid.toPlainText()).toBe("\u28ff");
  });
});

describe("Kitty image cache", () => {
  test("uploads once per key and reuses compact placement commands", () => {
    const cache = createKittyImageCache();
    const image = solidImage(2, 2, [255, 0, 0, 255]);
    const first = cache.place("hero", image, { cols: 4, rows: 2 });
    expect(first.reused).toBe(false);
    expect(first.id).toBeGreaterThan(0);
    expect(first.sequence).toContain(`i=${first.id}`);
    expect(first.sequence).toContain("a=T");
    expect(first.sequence).toContain(encodeBase64(image.data));
    expect(cache.has("hero")).toBe(true);
    expect(cache.size).toBe(1);

    const second = cache.place("hero", image, { cols: 6, quiet: 2, col: 2, row: 1 });
    expect(second.reused).toBe(true);
    expect(second.id).toBe(first.id);
    expect(second.sequence).toBe(
      `\u001b[2;3H\u001b_Ga=p,i=${first.id},c=6,q=2\u001b\\`,
    );
    expect(second.sequence).not.toContain("a=T");
    expect(second.sequence).not.toContain(encodeBase64(image.data));
    expect(cache.size).toBe(1);

    const other = cache.place("other", image);
    expect(other.reused).toBe(false);
    expect(other.id).not.toBe(first.id);
    expect(cache.size).toBe(2);
  });

  test("queues release deletion, flushes clears and clears all", () => {
    const cache = createKittyImageCache();
    const image = solidImage(1, 1, [0, 255, 0, 255]);
    const a = cache.place("a", image);
    const b = cache.place("b", image);
    expect(cache.release("missing")).toBe(false);
    expect(cache.release("a")).toBe(true);
    expect(cache.release("a")).toBe(false);
    expect(cache.has("a")).toBe(false);
    expect(cache.has("b")).toBe(true);
    expect(cache.size).toBe(1);
    expect(cache.flushClears()).toBe(`\u001b_Ga=d,d=i,i=${a.id}\u001b\\`);
    expect(cache.flushClears()).toBe("");
    expect(cache.release("b")).toBe(true);
    expect(cache.clearAll()).toBe("\u001b_Ga=d,d=a\u001b\\");
    expect(cache.size).toBe(0);
    expect(cache.flushClears()).toBe("");
    expect(cache.release("b")).toBe(false);
    void b;
  });
});

describe("terminal graphics capability detection", () => {
  test("detects Kitty, Ghostty, WezTerm, iTerm2, VS Code and xterm addon", () => {
    expect(detectGraphicsCapabilities({ term: "xterm-kitty" }).preferred).toBe("kitty");
    expect(detectGraphicsCapabilities({ kittyWindowId: "1" }).preferred).toBe("kitty");
    expect(detectGraphicsCapabilities({ term: "xterm-ghostty" }).preferred).toBe("kitty");
    expect(detectGraphicsCapabilities({ termProgram: "ghostty" }).preferred).toBe("kitty");

    const wez = detectGraphicsCapabilities({ termProgram: "WezTerm" });
    expect(wez.preferred).toBe("kitty");
    expect(wez.supported).toContain("iterm2");
    expect(wez.supported).toContain("sixel");

    expect(detectGraphicsCapabilities({ termProgram: "iTerm.app" }).preferred).toBe("iterm2");
    expect(detectGraphicsCapabilities({ termProgram: "vscode" }).preferred).toBe("iterm2");

    const addon = detectGraphicsCapabilities({ xtermImageAddon: true });
    expect(addon.preferred).toBe("iterm2");
    expect(addon.supported).toEqual([
      "iterm2",
      "sixel",
      "sextant",
      "quadrant",
      "halfblock",
      "braille",
    ]);
    expect(addon.maxSixelColors).toBe(256);
  });

  test("detects Sixel terminals and legacy APC-bleeding terminals", () => {
    for (const term of ["foot", "mlterm", "mintty", "contour", "konsole", "xterm-256color"]) {
      const caps = detectGraphicsCapabilities({ term });
      expect(caps.preferred).toBe("sixel");
      expect(caps.supported).toContain("sixel");
      expect(caps.bleedsApc).toBe(false);
    }
    for (const term of ["linux", "vt100", "dumb", "rxvt", "st-256color"]) {
      const caps = detectGraphicsCapabilities({ term });
      expect(caps.bleedsApc).toBe(true);
      expect(caps.preferred).toBe("halfblock");
      expect(caps.supported).toContain("quadrant");
      expect(caps.preferred).not.toBe("kitty");
    }
  });

  test("handles Fresh, tmux and Zellij quirks", () => {
    const fresh = detectGraphicsCapabilities({ fresh: true, term: "xterm-kitty" });
    expect(fresh.preferred).toBe("halfblock");
    expect(fresh.supported).toEqual(["halfblock", "quadrant", "sextant", "braille"]);
    expect(fresh.bleedsApc).toBe(false);

    const tmuxKitty = detectGraphicsCapabilities({ term: "xterm-kitty", tmux: "1" });
    expect(tmuxKitty.sixelScrollCorrupted).toBe(true);
    expect(tmuxKitty.preferred).not.toBe("kitty");
    expect(tmuxKitty.supported).not.toContain("kitty");

    const tmuxXterm = detectGraphicsCapabilities({ term: "xterm-256color", tmux: "/tmp/tmux" });
    expect(tmuxXterm.sixelScrollCorrupted).toBe(true);
    expect(tmuxXterm.preferred).toBe("sixel");

    const zellij = detectGraphicsCapabilities({ term: "foot", zellij: "1" });
    expect(zellij.zellijSixelBroken).toBe(true);
    expect(zellij.supported).not.toContain("sixel");
    expect(zellij.preferred).not.toBe("sixel");
  });

  test("exports the XTSMGRAPHICS Sixel color query constant", () => {
    expect(ANSI_QUERY_SIXEL_COLORS).toBe("\u001b[?2;1;0S");
  });
});
