/**
 * Node/Bun TTY driver around injected streams (or the host's ambient
 * stdio streams when available). Only this isolated subpath touches streams,
 * raw mode and environment variables; the frame serializer and input parser
 * stay pure.
 */
import type { TermEvent, TermFrame } from "../types.ts";
import { createAnsiInputParser } from "../input/index.ts";
import {
  ANSI_CLEAR_SCREEN,
  ANSI_DISABLE_BRACKETED_PASTE,
  ANSI_DISABLE_FOCUS_EVENTS,
  ANSI_DISABLE_KITTY_KEYBOARD,
  ANSI_DISABLE_MODIFY_OTHER_KEYS,
  ANSI_DISABLE_MOUSE_BUTTON_MOTION,
  ANSI_DISABLE_MOUSE_SGR,
  ANSI_ENABLE_BRACKETED_PASTE,
  ANSI_ENABLE_FOCUS_EVENTS,
  ANSI_ENABLE_KITTY_KEYBOARD,
  ANSI_ENABLE_MODIFY_OTHER_KEYS,
  ANSI_ENABLE_MOUSE_BUTTON_MOTION,
  ANSI_ENABLE_MOUSE_SGR,
  ANSI_ENTER_ALT_SCREEN,
  ANSI_LEAVE_ALT_SCREEN,
  frameToAnsi,
} from "../ansi/index.ts";

export interface AnsiInputLike {
  isTTY?: boolean;
  setRawMode?(mode: boolean): unknown;
  setEncoding?(encoding: string): unknown;
  resume?(): unknown;
  pause?(): unknown;
  on?(event: "data", listener: (chunk: string | Uint8Array) => void): unknown;
  addListener?(event: "data", listener: (chunk: string | Uint8Array) => void): unknown;
  off?(event: "data", listener: (chunk: string | Uint8Array) => void): unknown;
  removeListener?(
    event: "data",
    listener: (chunk: string | Uint8Array) => void,
  ): unknown;
}

export interface AnsiOutputLike {
  isTTY?: boolean;
  columns?: number;
  rows?: number;
  write(data: string): unknown;
  on?(event: "resize", listener: () => void): unknown;
  addListener?(event: "resize", listener: () => void): unknown;
  off?(event: "resize", listener: () => void): unknown;
  removeListener?(event: "resize", listener: () => void): unknown;
}

export type MouseMode = "auto" | "any" | "button" | "none";

export interface AnsiTerminalDriverOptions {
  /** Injected input stream; `null` disables input, omitted uses ambient stdin. */
  input?: AnsiInputLike | null;
  /** Alias for `input`. */
  stdin?: AnsiInputLike | null;
  /** Injected output stream; `null` disables output, omitted uses ambient stdout. */
  output?: AnsiOutputLike | null;
  /** Alias for `output`. */
  stdout?: AnsiOutputLike | null;
  /** Enter alternate screen on start and leave on stop (default true). */
  altScreen?: boolean;
  /** Compatibility toggle: `false` disables mouse tracking (default true). */
  mouse?: boolean;
  /** Mouse tracking mode (`"auto"` downgrades in tmux/zellij/screen). */
  mouseMode?: MouseMode;
  /** Kitty keyboard protocol (default false for safe compatibility). */
  kittyKeyboard?: boolean;
  /** xterm modifyOtherKeys mode (default false). */
  modifyOtherKeys?: boolean;
  /** Bracketed paste mode (default false). */
  bracketedPaste?: boolean;
  /** Focus in/out events (default false). */
  focusEvents?: boolean;
  /** Environment override used by `mouseMode: "auto"`. */
  env?: Record<string, string | undefined>;
  /** Truecolor ANSI output when true; 256-color fallback otherwise. */
  truecolor?: boolean;
  /** Diff only dirty rows when frames carry `dirtyRows` (default true). */
  diffOnly?: boolean;
  /** Wrap each frame in synchronized-update markers (default true). */
  syncUpdate?: boolean;
  /** Start immediately on create (default true). */
  autoStart?: boolean;
  /** Receives parsed events for every input chunk. */
  onInput?: (events: TermEvent[]) => void;
  /** Alias for `onInput`. */
  onEvents?: (events: TermEvent[]) => void;
  /** Alias for `onInput`. */
  onEvent?: (events: TermEvent[]) => void;
  /** Receives raw decoded input text. */
  onData?: (data: string) => void;
  /** Fires on terminal resize (and once at start with the initial size). */
  onResize?: (cols: number, rows: number) => void;
}

export interface AnsiTerminalDriver {
  readonly started: boolean;
  readonly cols: number;
  readonly rows: number;
  size(): { cols: number; rows: number };
  start(): void;
  stop(): void;
  write(frame: TermFrame, options?: { diffOnly?: boolean }): void;
  writeFrame(frame: TermFrame, options?: { diffOnly?: boolean }): void;
  render?: (frame: TermFrame, options?: { diffOnly?: boolean }) => void;
  writeRaw(text: string): void;
  close(): void;
  dispose(): void;
}

function decodeChunk(chunk: string | Uint8Array): string {
  if (typeof chunk === "string") return chunk;
  if (typeof TextDecoder !== "undefined") {
    try {
      return new TextDecoder().decode(chunk);
    } catch {
      // Fall through to the byte loop below.
    }
  }
  let out = "";
  for (let index = 0; index < chunk.length; index += 1) {
    out += String.fromCharCode(chunk[index]!);
  }
  return out;
}

function defaultProcessStreams(): { stdin?: unknown; stdout?: unknown; env?: Record<string, string | undefined> } {
  const host = globalThis as {
    process?: {
      stdin?: unknown;
      stdout?: unknown;
      env?: Record<string, string | undefined>;
    };
  };
  const proc = host.process;
  if (!proc) return {};
  if (proc.env) return { stdin: proc.stdin, stdout: proc.stdout, env: proc.env };
  return { stdin: proc.stdin, stdout: proc.stdout };
}

function isMultiplexer(env: Record<string, string | undefined>): boolean {
  if (env.TMUX) return true;
  if (env.ZELLIJ) return true;
  const term = env.TERM ?? "";
  return term.startsWith("screen");
}

function resolveMouseMode(options: AnsiTerminalDriverOptions): MouseMode {
  if (options.mouseMode !== undefined) return options.mouseMode;
  if (options.mouse === false) return "none";
  return "auto";
}

/** Create a terminal driver around injected or ambient TTY streams. */
export function createAnsiTerminalDriver(
  options: AnsiTerminalDriverOptions = {},
): AnsiTerminalDriver {
  const ambient = defaultProcessStreams();
  const explicitInput =
    options.input !== undefined ? options.input : options.stdin;
  const explicitOutput =
    options.output !== undefined ? options.output : options.stdout;
  const input =
    explicitInput === undefined
      ? (ambient.stdin as AnsiInputLike | undefined)
      : explicitInput ?? undefined;
  const output =
    explicitOutput === undefined
      ? (ambient.stdout as AnsiOutputLike | undefined)
      : explicitOutput ?? undefined;
  const env = options.env ?? ambient.env ?? {};

  const altScreen = options.altScreen !== false;
  const mouseMode = resolveMouseMode(options);
  const mouseEnabled = mouseMode !== "none";
  const useButtonMotion =
    mouseMode === "button" || (mouseMode === "auto" && isMultiplexer(env));
  const mouseEnableSequence = useButtonMotion
    ? ANSI_ENABLE_MOUSE_BUTTON_MOTION
    : ANSI_ENABLE_MOUSE_SGR;
  const kittyKeyboard = options.kittyKeyboard === true;
  const modifyOtherKeys = options.modifyOtherKeys === true;
  const bracketedPaste = options.bracketedPaste === true;
  const focusEvents = options.focusEvents === true;
  const truecolor = options.truecolor === true;
  const syncUpdate = options.syncUpdate !== false;
  const defaultDiffOnly = options.diffOnly !== false;
  let started = false;
  let needsFullRedraw = true;
  const inputParser = createAnsiInputParser();

  const readSize = (): { cols: number; rows: number } => {
    const cols =
      typeof output?.columns === "number" && Number.isFinite(output.columns) && output.columns > 0
        ? Math.floor(output.columns)
        : 80;
    const rows =
      typeof output?.rows === "number" && Number.isFinite(output.rows) && output.rows > 0
        ? Math.floor(output.rows)
        : 24;
    return { cols, rows };
  };

  const writeOutput = (data: string): void => {
    if (!output) return;
    output.write(data);
  };

  const onData = (chunk: string | Uint8Array): void => {
    const text = decodeChunk(chunk);
    if (text.length === 0) return;
    options.onData?.(text);
    const events = inputParser.feed(text);
    if (events.length === 0) return;
    options.onEvents?.(events);
    options.onEvent?.(events);
    options.onInput?.(events);
  };

  const onResize = (): void => {
    needsFullRedraw = true;
    const size = readSize();
    options.onResize?.(size.cols, size.rows);
  };

  const attach = (): void => {
    if (!input) return;
    if (input.on) input.on("data", onData);
    else if (input.addListener) input.addListener("data", onData);
  };

  const detach = (): void => {
    if (!input) return;
    if (input.off) input.off("data", onData);
    else if (input.removeListener) input.removeListener("data", onData);
  };

  const attachOutput = (): void => {
    if (!output) return;
    if (output.on) output.on("resize", onResize);
    else if (output.addListener) output.addListener("resize", onResize);
  };

  const detachOutput = (): void => {
    if (!output) return;
    if (output.off) output.off("resize", onResize);
    else if (output.removeListener) output.removeListener("resize", onResize);
  };

  const driver: AnsiTerminalDriver = {
    get started() {
      return started;
    },
    get cols() {
      return readSize().cols;
    },
    get rows() {
      return readSize().rows;
    },
    size() {
      return readSize();
    },
    start() {
      if (started) return;
      started = true;
      needsFullRedraw = true;
      inputParser.reset();
      attach();
      attachOutput();
      input?.setEncoding?.("utf8");
      input?.setRawMode?.(true);
      input?.resume?.();
      if (altScreen) writeOutput(ANSI_ENTER_ALT_SCREEN);
      writeOutput(`${ANSI_CLEAR_SCREEN}\u001b[?25l`);
      if (mouseEnabled) writeOutput(mouseEnableSequence);
      if (bracketedPaste) writeOutput(ANSI_ENABLE_BRACKETED_PASTE);
      if (focusEvents) writeOutput(ANSI_ENABLE_FOCUS_EVENTS);
      if (kittyKeyboard) writeOutput(ANSI_ENABLE_KITTY_KEYBOARD);
      if (modifyOtherKeys) writeOutput(ANSI_ENABLE_MODIFY_OTHER_KEYS);
      const size = readSize();
      options.onResize?.(size.cols, size.rows);
    },
    stop() {
      if (!started) return;
      started = false;
      detach();
      detachOutput();
      if (modifyOtherKeys) writeOutput(ANSI_DISABLE_MODIFY_OTHER_KEYS);
      if (kittyKeyboard) writeOutput(ANSI_DISABLE_KITTY_KEYBOARD);
      if (focusEvents) writeOutput(ANSI_DISABLE_FOCUS_EVENTS);
      if (bracketedPaste) writeOutput(ANSI_DISABLE_BRACKETED_PASTE);
      if (mouseEnabled) {
        writeOutput(useButtonMotion ? ANSI_DISABLE_MOUSE_BUTTON_MOTION : ANSI_DISABLE_MOUSE_SGR);
      }
      if (altScreen) writeOutput(ANSI_LEAVE_ALT_SCREEN);
      writeOutput("\u001b[0m\u001b[?25h");
      input?.setRawMode?.(false);
      input?.pause?.();
    },
    write(frame: TermFrame, frameOptions?: { diffOnly?: boolean }) {
      const effectiveDiffOnly = needsFullRedraw
        ? false
        : (frameOptions?.diffOnly ?? defaultDiffOnly);
      needsFullRedraw = false;
      const ansi = frameToAnsi(frame, {
        truecolor,
        diffOnly: effectiveDiffOnly,
        syncUpdate,
      });
      writeOutput(ansi);
    },
    writeFrame(frame: TermFrame, frameOptions?: { diffOnly?: boolean }) {
      driver.write(frame, frameOptions);
    },
    render(frame: TermFrame, frameOptions?: { diffOnly?: boolean }) {
      driver.write(frame, frameOptions);
    },
    writeRaw(text: string) {
      writeOutput(text);
    },
    close() {
      driver.stop();
    },
    dispose() {
      driver.stop();
    },
  };

  if (options.autoStart !== false) driver.start();
  return driver;
}

/** Convenience alias for Node/Bun hosts. */
export const createNodeTerminalDriver = createAnsiTerminalDriver;
