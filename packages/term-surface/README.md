# term-surface

Runtime-agnostic terminal surface primitives. Zero runtime dependencies, zero `@niri-layout/*` dependencies.

- `.` — Unicode width, OKLCH/RGB color math, `CellGrid`, `blitGrid`, generic terminal types.
- `./ansi` — pure ANSI frame serializer, protocol constants (including `ANSI_QUERY_SIXEL_COLORS` XTSMGRAPHICS query), `./input` streaming parser.
- `./image` — pure base64, Kitty graphics (+ `createKittyImageCache` id reuse / deferred clears), iTerm2 OSC 1337 (`encodeITerm2Image`, with BEL/ST and tmux passthrough), Sixel, Unicode symbol fallbacks (`renderHalfBlockImage`, `renderQuadrantImage`, `renderSextantImage`, `renderBrailleImage`, `renderSymbolImage`), terminal graphics capability/quirk detection (`detectGraphicsCapabilities`), and the pluggable `TermImageEncoder` contract.
- `./input` — streaming ANSI/CSI-u/Kitty keyboard + SGR/X10 mouse + paste/focus parser.
- `./gestures` — deterministic pointer gesture engine (injected clock).
- `./node` — TTY driver over injected/ambient streams (tmux/zellij mouse downgrade, Kitty keyboard, paste/focus).
- `./xterm` — duck-typed `@xterm/xterm` adapter (`mountInXterm`), no DOM/runtime dependency.
- `./fresh` — Fresh editor virtual-buffer adapter (`mountTuiInFresh`), QuickJS/IIFE friendly.

```ts
import { CellGrid } from "term-surface";
import { frameToAnsi, ANSI_BEGIN_SYNC_OUTPUT, ANSI_END_SYNC_OUTPUT } from "term-surface/ansi";
import {
  encodeITerm2Image,
  encodeKittyImage,
  renderSymbolImage,
  createKittyImageCache,
  detectGraphicsCapabilities,
} from "term-surface/image";
import { createAnsiInputParser } from "term-surface/input";
import { createPointerGestureEngine } from "term-surface/gestures";
```

All core/subpath modules run in Browser, Node.js, Bun, Workers and QuickJS without Node/browser globals or timers. Host adapters live in isolated subpaths.
