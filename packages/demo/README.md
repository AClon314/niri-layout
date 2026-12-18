# @niri-layout/demo

Vanilla TS + Vite acceptance fixture for the layout model (layers → pipes →
panes): two scenarios — a mock **code-graph workbench** (default) and a mock
**Blender workspace** — plus iframe panes and en_US/zh_CN i18n. No framework, no CDN, no CSS framework.

> Internal fixture, not published. Usage docs for the library live in the repo
> root [`README.md`](../../README.md); development workflow in
> [`AGENTS.md`](../../AGENTS.md).

```bash
bun install                                   # repo root, once (links the workspace)
bun run demo                                  # dev server, http://localhost:5173
bun run demo:build                            # static build -> packages/demo/dist
cd packages/demo && bun run preview           # serve dist on :4173
cd packages/demo && bun run e2e               # playwright: smoke + interaction suites
bun run perf                                  # baseline: 100/500/2000 panes (p50/p95)
```

## What the seed shows

Two layers, and every layout concept has a dedicated branch in the bottom layer:

| branch | id | demonstrates |
| --- | --- | --- |
| graph + symbols | `pipe-graph` (`flowAxis: "y"`, scroll, `size: "fill"`) | default scroll mode; two fill-sized panes split the height; Flow toggle switches to `flow:"tabs"` |
| source + diagnostics + imports | `pipe-source` (`flowAxis: "y"`, scroll) | `size: "fit"` panes take only what they need, the pipe scrolls |
| editors / docs | `pipe-column` → `editors`, `docs` | two nested groups with their own strips in one column |
| timeline + notes | `pipe-notes` | tall fit panes → the pipe scrolls vertically |
| outline | `pipe-rail` (`size: 240`) | numeric size → fixed-width rail |

The top layer `overlay` is hidden by a **host-owned `style`** (`opacity: 0`,
`translateY(12px)`, `pointerEvents: none`) and holds one full-bleed
`palette` pane. Exactly one layer is active at a time; the renderer sets `inert`
on the others, so the layer switcher / `overlay` toggle also moves which layer
receives input.

Pane bodies are deterministic mock material (SVG call graph, syntax-coloured
code, symbol/import lists, diagnostics, session timeline, overlay palette) derived
from the pane id + title, so a pane renders identically after reorder, resize,
undo or reload. Bodies are **intrinsic height** on purpose: `size: "fit"` panes are
measured by the renderer, and a `height: 100%` body would make that measurement
circular.

## Toolbar → commands

| control | command(s) |
| --- | --- |
| scenario selector | switches `code-graph` ↔ `blender` (mock viewport / outliner / properties / timeline / tool rail), closes pop-outs, resets history, persists scenario |
| lang selector | switches `en_US` ↔ `zh_CN` from pure JSON catalogs in `@niri-layout/i18n`; refreshes demo chrome + injected DOM/shell labels |
| `Alt+T` / `Alt+Shift+T` | `insert-pane` next to the active pane + `focus-pane` / `insert-pipe` (new y-flow pipe at the active branch); both default to a JS shell pane, other kinds (incl. `blank`, `viewport`, `iframe`) via `niri.addPane(kind, opts)` in the shell; default shell code is a runnable `niri.addPane("blank", …)` example; shell uses optional CodeMirror 6 (lazily loaded, textarea fallback) |
| `Alt+Q` / `Alt+Shift+Q` | `remove-pane` / `remove-pipe` |
| `↶` / `↷` | `createHistory({ recordFocus: false })` |
| `Reset` | reseed the workbench |
| `Flow: scroll|tabs` | `set-pipe-flow` on the pipe that owns the active pane |
| `size: fit/fill/420/240` | `set-node-size` on the active pane |
| `Layers` (root settings) | toggles the layer switcher panel (`focus-layer`, `set-layer-style`); panel lives at the top of `.nl-root` |
| kind + count + `+` | Add N panes of the selected `ALL_PANE_KINDS` type to the current pipe as one undo step (e.g. `blank` ×5 or `iframe` ×8) |
| iframe title bar | Address input + datalist presets (Three.js demos, niri-layout Pages/repo, OSM, etc.) + reload live in the pane title/header; frame fills the body; close blanks/removes the iframe |
| JS shell surface | runtime select + Run + Clear (`titleSlot`) live in `.nl-pane-title-slot`, right-aligned; at ≤220px title width runtime select hides, at ≤150px Run/Clear collapse to 24px icon buttons (▶ / ⌫) with aria labels; narrow resize headers hide the size tail; Run/Clear never clip. Body is ONE full-bleed editor/input surface (CodeMirror 6 or native textarea fallback): CodeMirror renders the host output inline as an end-of-document block widget inside `.cm-content` (fallback docks it in the shared surface), so code + output share one scroll without separate cards. Browser eval is expression-first (`1+1` / top-level `await` need no `return`), Enter smart-runs a complete single-line snippet, Shift+Enter newlines, Mod+Enter always runs, Mod+K clears the inline transcript keeping the draft. Top-bar **Editor** toggles lazily loaded CodeMirror 6 ↔ plain textarea (loader failure also falls back). |
| Layer / PiP / Window / Tab | pop out the currently active pane/pipe root branch into a temporary carrier layer (`popout`, `popout-root`); Layer toggles in-document, others use `openSurface`; closing restores slot/size/focus and removes carrier |
| `Close all` (root settings) / `niri.close_all()` | clears the active root pipe (no demo toolbar Clear button) |
| `Copy JSON` / `Import JSON` (settings `import json` tab) | pure `LayoutDoc` tree `serialize` / `deserialize` (+ repaired-issue warning); `Pipe.maxLength` round-trips, host shortcut/theme/density settings stay in their own localStorage, runtime pop-out carrier is excluded (`docForStorage`) |
| settings panes | tabs tree over nested groups/panes + fields (enums are one-click radio groups; Global includes singleTabsBar + doubleClickInterval/longPressDuration with number inputs and tap/hold detectors; stripPosition only in fields; settings pipe flow follows the configured pipe; scroll-spy updates bottom tabs; rebuilds preserve scroll; import has no Cancel button) + protected embedded stage pipe wrapping a centered inner vertical multi-pane pipe (fixed 720px default capped by root maxLength; width handles resize while centered, double-click resets 720px): root `tabs` (batch settings), `fields` (native HTML form split by fieldset into root-only identity label/color, global resizeMode + titleDoubleClick Full niri/Web fill/Screen, and inherited traits flow/gap/stripPosition/maxLength/defaultLength/minLength/newPaneType default JS shell; non-root pipes expose only tabs + fields with blank = inherit parent (placeholder `Inherit: <computed>`) plus a real `<button type=button>` Root settings control styled like the JS shell Clear button; root maxLength empty = null/unlimited, defaultLength defaults to 50%, minLength empty = no minimum), `keys` (shortcut editor), `import json` (import doc) stacked/scrollable fit-content panes; internal reorder uses the same themed ghost/threshold as title drags and cancels outside; resize splitters (double-click resets fit); actions include Center (one-shot) / Center follow (continuous); root action row injects `Layers`; fixed strip |
| global single tabs bar (`singleTabsBar=true`) | only the root strip renders; nested pipes become recursive OKLCH-colored groups whose fallback hue is seeded from stable `pipe.id` (explicit `pipe.color` wins); group header click toggles expand/collapse, drag reorders/moves the pipe, nested leaf drags resolve their true parent pipe + anchor (no accidental ungroup), long-press (hold without moving, release) opens that pipe's settings panel; collapsed groups keep an active leaf proxy; expand/collapse animation follows `data-camera-motion` / `prefers-reduced-motion`; header exposes `aria-expanded`/`aria-controls`; settings rebuilds keep focus while scrolling position is preserved |
| `Theme` | cycles Auto → Day ink → Night OLED → Warm (persisted separately); all CSS color tokens are OKLCH-authored and mixed `in oklab` |
| `Density` | cycles Auto → Compact → Default → Touch (typography + spacing + control size; persisted separately) |
| `Drag: title/whole DOM` | cycles drag preview style (`label` chip ↔ whole pane/pipe DOM clone; persisted separately) |
| toolbar is one horizontally scrollable row grouped state → layout → context → popout, with state indicators first and no divider clutter; the kind `<select>` in `<select><number> [+]` is compact (86px). `keys` (settings panel / `Alt+/`) | opens the VSCode-style shortcut editor pane in the settings panel (search, record, conflict, reset; includes CodeMirror editor commands) |
| empty layout click | NO PANES: clicking blank layout space inserts a pane (`Alt+T` also works) |
| drag pane onto another pane | two hit layers, only the inner diamond is visible (accent color, four highlight segments): matching-axis outer zones reorder/join in the current parent pipe using the existing pipe edge insertion line (no hint/overlay); mismatched outer zones union with the diamond and emit `group-panes`; inner diamond (75% width/height, ~28% area) always creates a nested pipe even same-axis (Shift hoists via edge line). Same-direction new pipes preserve original implicit pane widths/heights (`paneSizes`/`paneSize`); combining inherits target width; Ungroup and dragging a pane out of a two-pane group flatten singletons into the parent |

`window.__niriDemo = { handle, history, doc(), serialize() }` is exposed for the
e2e suite, which polls document state instead of pixels where possible.

## Keys & gestures

Defaults follow niri with **Alt as Mod** (Super on Wayland):

- `Alt+H/J/K/L` or `Alt+Arrows` focus the nearest pane; `Alt+Shift+H/J/K/L` / arrows move the pane
  (along its pipe, or into the neighbouring sibling pipe / group); `Alt+Ctrl+H/L` moves the whole owning pipe.
  `Alt+ArrowLeft/Right` is always claimed so browser Back/Forward never navigates.
- `Alt+Minus` / `Alt+Equal` resize the owning slot; `Esc` cancels a gesture.
- `Alt+T` add pane · `Alt+Shift+T` add pipe · `Alt+Q` / `Alt+Shift+Q` close pane/pipe · `Alt+E` history pane · `Alt+Shift+E` JS shell pane.
- `Alt+R` cycle group meta · `Alt+S` cycle strip edge · `Alt+Shift+W` toggle flow · `Alt+U/I` next/previous layer · `Alt+O` overlay · `Alt+Shift+O` Layers.
- `Alt+Y` theme · `Alt+D` density · `Alt+G` drag preview · `Alt+?` (or `?`) help · `Alt+Z` / `Alt+Shift+Z` undo/redo · `Alt+/` shortcut settings.
- In the JS shell CodeMirror 6 editor: `Ctrl/Cmd+Enter` runs, `Shift+Backspace` deletes the cursor line including its newline, `Alt+Space` (or `Ctrl/Cmd+Space` / typing `.` / `("`) opens completion; these editor commands appear in the **CodeMirror** section of Keys settings and rebind live. The editor chunk is loaded on first shell mount and falls back to a textarea if loading fails.
- TUI (`src/term.ts`) uses the same Alt vocabulary (parsed from ESC prefix / CSI modifiers) and has headless tests in `test/term.test.ts` (`bun test`).
- Pointer: drag a pane header or tab (4px threshold, themed ghost following the current theme, edge insertion line + X diamond/wedge + pointer-side hint for pipe body/empty targets without any full-body translucent wash, edge auto-scroll; dragging a pane outside the layout wraps it in a new pipe; new panes insert directly into root with 100cqmin cross-axis height (no wrapper pipe), and dragging a pane onto a cross-axis pipe background flattens it to a direct child), click a splitter is inert; long-press (~500ms, no movement) then release toggles `extend`/`resize`, double-click toggles `fit`/`maxLength`, drag resizes, click a tab, click the strip `+` (separator shadow only when chips overflow), click the pane header `×` (bottom-right) to close that pane. New panes default to the target pipe's inherited `newPaneType` trait (default JS shell), shared by empty-space click, toolbar/Alt+T, strip/settings `+`, JS shell omitted kind, pop-outs and TUI; double-clicking a title follows the global `titleDoubleClick` action (Full niri / Web fill / Screen). Pane/pipe four corners (↖↗↙↘) show diagonal resize cursors and support diagonal resize across both axes; `data-drag-handle` title slots win over corner resize, and exclusive iframe panes still drag by their title slot (e.g. local mock badge) (own axis + nearest owning ancestor pipe; one `resize-nodes` undo). Splitter hit bands come from `--layout-edge-hit-size: calc(var(--layout-control-size) * .65)` and scale with density. Settings `fields` enum controls are one-click radio groups (including stripPosition bottom/top/left/right; core command `set-pipe-strip-position`); vertical strips scroll/drag along y. Settings panel is a protected runtime stage pipe wrapping a centered inner vertical multi-pane pipe (fixed 720px default capped by root maxLength, resizable by edge handles while staying centered; tabs/fields/keys/import json stacked fit-content panes; fields native form): it scrolls natively, cannot be dissolved, and its panes can be reordered/resized only inside it (same ghost/threshold drag primitive; never dragged out or into nested pipes). Actions include Center (one-shot) and Center follow (continuous). Iframe panes are host-exclusive (`paneExclusive` hook) and sandboxed with pointer lock for embedded games.

## Persistence & perf

`localStorage["niri-layout-demo/v0.1.0"]` (doc), `niri-layout-demo/scenario` (scenario), `niri-layout-demo/shellEditor` (CodeMirror/plain),
`niri-layout-demo/locale` (en_US / zh_CN), debounced 200 ms and flushed on
`pagehide`, restored through `deserialize()` (unparseable payloads fall back to
the seed; repaired ones are listed in the warning chip). The status bar shows
doc counts, the active layer/pane, the last command, viewport + root-child
extents + `scrollOffsets()` of the root, and fps p50/p95 from rAF deltas (last
60 frames).

`perf.html` (built alongside `index.html`) is the measurement harness:
`window.runPerf(n)` builds n `size: "fit"` panes across ~√n y-flow pipes, then
measures pure geometry, mount, a structural update, 900 ms of native root
scrolling and a 700 ms synthetic pointer drag. `perf.ts` at the package root
drives it in Chromium and prints the table; `columns` in its result is the number
of root-level pipes (kept for the driver).

Measured on this machine (1440×900, Chromium 1248), `bun run perf`:

```text
 panes  cols   dom  geom p50    mount  update p50  scroll p95  drag p95   fps
   100    10   100    0.10ms     5.6ms      2.90ms      16.8ms    16.8ms 59.52
   500    22   500    0.30ms    12.5ms     10.60ms      16.8ms    16.8ms 59.52
  2000    45  2000    0.60ms    32.4ms     45.70ms      33.3ms    16.7ms 30.03
```

Numbers are machine specific. The 2000-pane p95 is dominated by occasional long
frames (p50 stays at 16.7 ms); `update` is the renderer's full re-render plus its
post-update measurement pass over every observed pane, which is the main
rendering cost at that size.
