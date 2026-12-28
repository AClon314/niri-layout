/** @niri-layout/tui/ansi — re-exports upstream `term-surface` ANSI/input/node adapters. */
export {
  ANSI_BEGIN_SYNC_OUTPUT,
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
  ANSI_END_SYNC_OUTPUT,
  ANSI_LEAVE_ALT_SCREEN,
  ANSI_QUERY_KITTY_KEYBOARD,
  frameToAnsi,
  type FrameToAnsiOptions,
  type TermStyle,
} from "term-surface/ansi";
export {
  createAnsiInputParser,
  parseAnsiInput,
  type AnsiInputParser,
} from "term-surface/input";
export {
  createAnsiTerminalDriver,
  createNodeTerminalDriver,
  type AnsiInputLike,
  type AnsiOutputLike,
  type AnsiTerminalDriver,
  type AnsiTerminalDriverOptions,
  type MouseMode,
} from "term-surface/node";
