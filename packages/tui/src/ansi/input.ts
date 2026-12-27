/**
 * Pure ANSI input parser: keyboard/CSI/SS3/CSI-u/SGR-1006 mouse sequences →
 * `TuiEvent[]`. No streams or side effects; safe everywhere.
 */
import type {
  TuiEvent,
  TuiKeyEvent,
  TuiMouseButton,
  TuiPointerEvent,
  TuiTextEvent,
} from "../types.ts";

interface ModFlags {
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
  meta?: boolean;
}

function keyEvent(key: string, mods: ModFlags = {}, text?: string): TuiKeyEvent {
  const event: TuiKeyEvent = { type: "key", key };
  if (mods.ctrl) event.ctrl = true;
  if (mods.alt) event.alt = true;
  if (mods.shift) event.shift = true;
  if (mods.meta) event.meta = true;
  if (text !== undefined) event.text = text;
  return event;
}

function parseModParam(raw: string | undefined): { bits: number; mods: ModFlags } {
  if (raw === undefined || raw === "") return { bits: 0, mods: {} };
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 1) return { bits: 0, mods: {} };
  const bits = Math.floor(value) - 1;
  const mods: ModFlags = {};
  if (bits & 1) mods.shift = true;
  if (bits & 2) mods.alt = true;
  if (bits & 4) mods.ctrl = true;
  if (bits & 8) mods.meta = true;
  return { bits, mods };
}

function mouseButtonFromBits(bits: number): TuiMouseButton {
  switch (bits & 3) {
    case 0:
      return "left";
    case 1:
      return "middle";
    case 2:
      return "right";
    default:
      return "none";
  }
}

function mouseMods(cb: number): ModFlags {
  const mods: ModFlags = {};
  if (cb & 4) mods.shift = true;
  if (cb & 8) mods.alt = true;
  if (cb & 16) mods.ctrl = true;
  return mods;
}

function parseSgrMouse(params: string, final: string): TuiPointerEvent | null {
  // params looks like "<Cb;Cx;Cy"
  const body = params.slice(1);
  const parts = body.split(";");
  if (parts.length < 3) return null;
  const cb = Number(parts[0]);
  const cx = Number(parts[1]);
  const cy = Number(parts[2]);
  if (!Number.isFinite(cb) || !Number.isFinite(cx) || !Number.isFinite(cy)) return null;
  const col = Math.max(0, Math.floor(cx) - 1);
  const row = Math.max(0, Math.floor(cy) - 1);
  const mods = mouseMods(cb);
  const wheel = (cb & 64) !== 0;
  const motion = (cb & 32) !== 0;
  const buttonBits = cb & 3;

  if (wheel) {
    const event: TuiPointerEvent = {
      type: "pointer",
      kind: "wheel",
      col,
      row,
      button: "none",
      ...mods,
    };
    if (buttonBits === 0) event.deltaY = -1;
    else if (buttonBits === 1) event.deltaY = 1;
    else if (buttonBits === 2) event.deltaX = -1;
    else if (buttonBits === 3) event.deltaX = 1;
    return event;
  }

  if (final === "m") {
    return {
      type: "pointer",
      kind: "up",
      col,
      row,
      button: mouseButtonFromBits(buttonBits),
      ...mods,
    };
  }

  if (motion) {
    return {
      type: "pointer",
      kind: "move",
      col,
      row,
      button: mouseButtonFromBits(buttonBits),
      ...mods,
    };
  }

  if (buttonBits === 3) {
    return {
      type: "pointer",
      kind: "up",
      col,
      row,
      button: "none",
      ...mods,
    };
  }

  return {
    type: "pointer",
    kind: "down",
    col,
    row,
    button: mouseButtonFromBits(buttonBits),
    ...mods,
  };
}

function parseLegacyMouse(
  cbRaw: number,
  cxRaw: number,
  cyRaw: number,
): TuiPointerEvent | null {
  const cb = cbRaw - 32;
  if (!Number.isFinite(cb) || !Number.isFinite(cxRaw) || !Number.isFinite(cyRaw)) return null;
  const col = Math.max(0, Math.floor(cxRaw) - 32 - 1);
  const row = Math.max(0, Math.floor(cyRaw) - 32 - 1);
  const mods = mouseMods(cb);
  const wheel = (cb & 64) !== 0;
  const motion = (cb & 32) !== 0;
  const buttonBits = cb & 3;
  if (wheel) {
    const event: TuiPointerEvent = {
      type: "pointer",
      kind: "wheel",
      col,
      row,
      button: "none",
      ...mods,
    };
    if (buttonBits === 0) event.deltaY = -1;
    else if (buttonBits === 1) event.deltaY = 1;
    else if (buttonBits === 2) event.deltaX = -1;
    else if (buttonBits === 3) event.deltaX = 1;
    return event;
  }
  if (motion) {
    return {
      type: "pointer",
      kind: "move",
      col,
      row,
      button: mouseButtonFromBits(buttonBits),
      ...mods,
    };
  }
  if (buttonBits === 3) {
    return { type: "pointer", kind: "up", col, row, button: "none", ...mods };
  }
  return {
    type: "pointer",
    kind: "down",
    col,
    row,
    button: mouseButtonFromBits(buttonBits),
    ...mods,
  };
}

const F_KEYS: Record<number, string> = {
  1: "f1",
  2: "f2",
  3: "f3",
  4: "f4",
  5: "f5",
  6: "f6",
  7: "f7",
  8: "f8",
  9: "f9",
  10: "f10",
  11: "f11",
  12: "f12",
};

function tildeCodeToKey(code: number): string | null {
  switch (code) {
    case 1:
    case 7:
      return "home";
    case 2:
      return "insert";
    case 3:
      return "delete";
    case 4:
    case 8:
      return "end";
    case 5:
      return "pageup";
    case 6:
      return "pagedown";
    case 11:
      return F_KEYS[1]!;
    case 12:
      return F_KEYS[2]!;
    case 13:
      return F_KEYS[3]!;
    case 14:
      return F_KEYS[4]!;
    case 15:
      return F_KEYS[5]!;
    case 17:
      return F_KEYS[6]!;
    case 18:
      return F_KEYS[7]!;
    case 19:
      return F_KEYS[8]!;
    case 20:
      return F_KEYS[9]!;
    case 21:
      return F_KEYS[10]!;
    case 23:
      return F_KEYS[11]!;
    case 24:
      return F_KEYS[12]!;
    default:
      return null;
  }
}

function keyFromCodepoint(code: number, mods: ModFlags): string {
  switch (code) {
    case 8:
    case 127:
      return "backspace";
    case 9:
      return "tab";
    case 13:
      return "enter";
    case 27:
      return "escape";
    case 32:
      return "space";
    default:
      if (code < 32) return String.fromCharCode(code + 96);
      {
        const ch = String.fromCodePoint(code);
        if ((mods.ctrl || mods.meta) && /^[A-Z]$/.test(ch)) return ch.toLowerCase();
        return ch;
      }
  }
}

function processCsi(params: string, final: string, events: TuiEvent[]): void {
  // SGR 1006 mouse: CSI < Cb ; Cx ; Cy M/m
  if ((final === "M" || final === "m") && params.startsWith("<")) {
    const pointer = parseSgrMouse(params, final);
    if (pointer) events.push(pointer);
    return;
  }
  // Private terminal reports are ignored.
  if (params.startsWith("?")) return;

  if (final === "I") {
    events.push({ type: "focus", focused: true });
    return;
  }
  if (final === "O") {
    events.push({ type: "focus", focused: false });
    return;
  }

  if (final === "u") {
    const parts = params.split(";");
    const code = Number(parts[0]);
    if (!Number.isFinite(code)) return;
    const { bits, mods } = parseModParam(parts[1]);
    const eventType = parts[2] !== undefined ? Number(parts[2]) : 1;
    if (eventType === 3) return; // key release
    const special =
      code === 8 || code === 9 || code === 13 || code === 27 || code === 127 || code === 32;
    if (special) {
      events.push(keyEvent(keyFromCodepoint(code, mods), mods));
      return;
    }
    if (bits === 0 && code >= 32 && code !== 127) {
      const text: TuiTextEvent = { type: "text", text: String.fromCodePoint(code) };
      events.push(text);
      return;
    }
    events.push(keyEvent(keyFromCodepoint(code, mods), mods));
    return;
  }

  if (final === "Z") {
    const parts = params.split(";");
    const parsed = parseModParam(parts.length >= 2 ? parts[1] : undefined);
    events.push(keyEvent("tab", { ...parsed.mods, shift: true }));
    return;
  }

  if (final === "A" || final === "B" || final === "C" || final === "D" || final === "H" || final === "F") {
    const parts = params.split(";");
    const modParam = parts.length >= 2 ? parts[1] : undefined;
    const { mods } = parseModParam(modParam);
    const keyMap: Record<string, string> = {
      A: "up",
      B: "down",
      C: "right",
      D: "left",
      H: "home",
      F: "end",
    };
    const key = keyMap[final];
    if (key) events.push(keyEvent(key, mods));
    return;
  }

  if (final === "~") {
    const parts = params.split(";");
    const code = Number(parts[0]);
    if (!Number.isFinite(code)) return;
    const key = tildeCodeToKey(code);
    if (!key) return;
    const { mods } = parseModParam(parts.length >= 2 ? parts[1] : undefined);
    events.push(keyEvent(key, mods));
    return;
  }
}

function processSs3(ch: string, events: TuiEvent[]): void {
  switch (ch) {
    case "P":
      events.push(keyEvent("f1"));
      break;
    case "Q":
      events.push(keyEvent("f2"));
      break;
    case "R":
      events.push(keyEvent("f3"));
      break;
    case "S":
      events.push(keyEvent("f4"));
      break;
    case "A":
      events.push(keyEvent("up"));
      break;
    case "B":
      events.push(keyEvent("down"));
      break;
    case "C":
      events.push(keyEvent("right"));
      break;
    case "D":
      events.push(keyEvent("left"));
      break;
    case "H":
      events.push(keyEvent("home"));
      break;
    case "F":
      events.push(keyEvent("end"));
      break;
    default:
      break;
  }
}

interface ParseBufferResult {
  events: TuiEvent[];
  /** Number of code units consumed; the remainder is an incomplete sequence. */
  consumed: number;
}

function parseInputBuffer(data: string, atEnd: boolean): ParseBufferResult {
  const events: TuiEvent[] = [];
  if (typeof data !== "string" || data.length === 0) return { events, consumed: 0 };
  let textBuffer = "";
  const flushText = (): void => {
    if (textBuffer.length > 0) {
      events.push({ type: "text", text: textBuffer });
      textBuffer = "";
    }
  };
  const incomplete = (index: number): ParseBufferResult => {
    flushText();
    return { events, consumed: index };
  };

  let index = 0;
  while (index < data.length) {
    const code = data.codePointAt(index);
    if (code === undefined) break;
    const ch = String.fromCodePoint(code);

    // Hold a trailing UTF-16 high surrogate until the next chunk arrives.
    if (!atEnd && code >= 0xd800 && code <= 0xdbff && index + 1 >= data.length) {
      return incomplete(index);
    }

    if (code === 0x1b) {
      flushText();
      if (index + 1 >= data.length) {
        if (!atEnd) return incomplete(index);
        events.push(keyEvent("escape"));
        index += 1;
        continue;
      }
      const next = data[index + 1]!;
      if (next === "[") {
        let cursor = index + 2;
        while (cursor < data.length) {
          const cc = data.charCodeAt(cursor);
          if (cc >= 0x40 && cc <= 0x7e) break;
          cursor += 1;
        }
        if (cursor >= data.length) {
          if (!atEnd) return incomplete(index);
          events.push(keyEvent("escape"));
          index += 1;
          continue;
        }
        const params = data.slice(index + 2, cursor);
        const finalChar = data[cursor]!;
        // Legacy X10/normal mouse: CSI M Cb Cx Cy (3 raw bytes after final M).
        if (finalChar === "M" && params === "") {
          if (cursor + 3 >= data.length) {
            if (!atEnd) return incomplete(index);
            events.push(keyEvent("escape"));
            index += 1;
            continue;
          }
          const cb = data.charCodeAt(cursor + 1);
          const cx = data.charCodeAt(cursor + 2);
          const cy = data.charCodeAt(cursor + 3);
          const pointer = parseLegacyMouse(cb, cx, cy);
          if (pointer) events.push(pointer);
          index = cursor + 4;
          continue;
        }
        // Bracketed paste: ESC[200~ ... ESC[201~
        if (finalChar === "~" && params.split(";")[0] === "200") {
          const endMarker = "\u001b[201~";
          const end = data.indexOf(endMarker, cursor + 1);
          if (end >= 0) {
            const pasted = data.slice(cursor + 1, end);
            if (pasted.length > 0) events.push({ type: "text", text: pasted });
            index = end + endMarker.length;
          } else {
            if (!atEnd) return incomplete(index);
            const rest = data.slice(cursor + 1);
            if (rest.length > 0) events.push({ type: "text", text: rest });
            index = data.length;
          }
          continue;
        }
        processCsi(params, finalChar, events);
        index = cursor + 1;
        continue;
      }
      if (next === "]") {
        // OSC response: skip until BEL or ST.
        let cursor = index + 2;
        let terminated = false;
        while (cursor < data.length) {
          const cc = data.charCodeAt(cursor);
          if (cc === 7) {
            cursor += 1;
            terminated = true;
            break;
          }
          if (cc === 0x1b && data[cursor + 1] === "\\") {
            cursor += 2;
            terminated = true;
            break;
          }
          cursor += 1;
        }
        if (!terminated && !atEnd) return incomplete(index);
        index = cursor;
        continue;
      }
      if (next === "O") {
        if (index + 2 >= data.length) {
          if (!atEnd) return incomplete(index);
          events.push(keyEvent("escape"));
          index += 1;
          continue;
        }
        const ss3 = data[index + 2]!;
        processSs3(ss3, events);
        index += 3;
        continue;
      }
      // Alt + printable character.
      const nextCode = data.codePointAt(index + 1);
      if (nextCode !== undefined && nextCode >= 0x20 && nextCode !== 0x7f && nextCode < 0x80) {
        events.push(keyEvent(String.fromCodePoint(nextCode), { alt: true }));
        index += 2;
        continue;
      }
      if (nextCode !== undefined && nextCode >= 0xa0) {
        const altCh = String.fromCodePoint(nextCode);
        events.push(keyEvent(altCh, { alt: true }));
        index += 1 + altCh.length;
        continue;
      }
      // ESC followed by a control byte: emit Escape and let the next loop
      // handle the remaining byte.
      events.push(keyEvent("escape"));
      index += 1;
      continue;
    }

    if (code === 0x0d || code === 0x0a) {
      flushText();
      events.push(keyEvent("enter"));
      index += ch.length;
      continue;
    }
    if (code === 0x09) {
      flushText();
      events.push(keyEvent("tab"));
      index += 1;
      continue;
    }
    if (code === 0x7f || code === 0x08) {
      flushText();
      events.push(keyEvent("backspace"));
      index += 1;
      continue;
    }
    if (code < 0x20) {
      flushText();
      if (code === 0) {
        events.push(keyEvent("space", { ctrl: true }));
      } else if (code >= 1 && code <= 26) {
        events.push(keyEvent(String.fromCharCode(96 + code), { ctrl: true }));
      } else if (code >= 28 && code <= 31) {
        const map = ["\\", "]", "^", "_"];
        events.push(keyEvent(map[code - 28]!, { ctrl: true }));
      }
      index += 1;
      continue;
    }
    if (code >= 0x80 && code <= 0x9f) {
      // C1 control code: ignore.
      flushText();
      index += ch.length;
      continue;
    }
    textBuffer += ch;
    index += ch.length;
  }
  flushText();
  return { events, consumed: data.length };
}

/** Parse a raw terminal input chunk into TUI events. Pure function. */
export function parseAnsiInput(data: string): TuiEvent[] {
  return parseInputBuffer(data, true).events;
}

export interface AnsiInputParser {
  /** Feed a decoded chunk and return all fully-parsed events. */
  feed(chunk: string): TuiEvent[];
  /** Flush any held incomplete sequence (e.g. a lone trailing Escape). */
  flush(): TuiEvent[];
  /** Drop any buffered partial sequence. */
  reset(): void;
  /** Currently buffered incomplete sequence (empty when fully consumed). */
  readonly pending: string;
}

/**
 * Stateful streaming input parser: buffers incomplete escape/CSI/SGR/OSC and
 * bracketed-paste sequences across arbitrary chunk boundaries instead of
 * splitting or dropping them.
 */
export function createAnsiInputParser(): AnsiInputParser {
  let buffer = "";
  return {
    feed(chunk: string): TuiEvent[] {
      if (typeof chunk !== "string" || chunk.length === 0) return [];
      buffer += chunk;
      const result = parseInputBuffer(buffer, false);
      buffer = buffer.slice(result.consumed);
      return result.events;
    },
    flush(): TuiEvent[] {
      if (buffer.length === 0) return [];
      const result = parseInputBuffer(buffer, true);
      buffer = buffer.slice(result.consumed);
      return result.events;
    },
    reset(): void {
      buffer = "";
    },
    get pending(): string {
      return buffer;
    },
  };
}
