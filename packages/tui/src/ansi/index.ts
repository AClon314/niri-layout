/** @niri-layout/tui/ansi — pure ANSI renderer/input parser + optional TTY driver. */
export {
  ANSI_CLEAR_SCREEN,
  ANSI_DISABLE_MOUSE_SGR,
  ANSI_ENABLE_MOUSE_SGR,
  ANSI_ENTER_ALT_SCREEN,
  ANSI_LEAVE_ALT_SCREEN,
  frameToAnsi,
  type FrameToAnsiOptions,
} from "./render.ts";
export {
  createAnsiInputParser,
  parseAnsiInput,
  type AnsiInputParser,
} from "./input.ts";
export {
  createAnsiTerminalDriver,
  type AnsiInputLike,
  type AnsiOutputLike,
  type AnsiTerminalDriver,
  type AnsiTerminalDriverOptions,
} from "./terminal.ts";
