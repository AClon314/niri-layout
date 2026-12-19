# Architecture & behavior notes

This file collects detailed, non-universal notes that used to live in `README.md`
and `AGENTS.md`. The caller-facing guide is [`../README.md`](../README.md); the
short contributor handbook is [`../AGENTS.md`](../AGENTS.md). Visual/ARIA/UX
audits and research notes live in [`UX.md`](./UX.md).

## 1. Document model

- `LayoutDoc` is a flat serializable model: `nodes: Record<NodeId, Pipe | Pane>`
  plus ordered `layers` and `activeLayerId`. There is no persisted `parentId` or
  index; tree position is derived by `LayoutIndex` (`layoutIndex(doc)`, cached
  per immutable doc with a `WeakMap`).
- A `Layer` is one full-viewport niri workspace:
  `{ id, rootId, activePaneId, visible?, detached? }` (array order = bottom→top
  z; no `Layer.style`/CSS semantics in the doc). `visible:false` hides the layer
  while keeping its mounted DOM and state; `detached:true` means it lives in a
  pop-out surface. Live = `visible !== false && !detached`; `activeLayerId`
  always names a live layer and documents always retain at least one live layer
  (construction/repair normalize; hide/detach/remove of the last live layer is
  rejected; hiding active falls back to the topmost live layer; showing never
  focuses). `focus-layer` rejects hidden/detached; `focus-pane` updates the
  owning layer's `activePaneId` but never points `activeLayerId` at a hidden or
  detached layer. `insert-layer` accepts an optional `index` (default append);
  hidden inserts do not steal the active layer. Hidden layers stay mounted with
  `data-layer-hidden="true"`/`.is-layer-hidden`, `inert`, `aria-hidden="true"`,
  `visibility:hidden`, `opacity:0`, `pointer-events:none` so scroll/editor/
  iframe state survives hide/show. `move-layer` changes z/order only; DOM layer
  order and `zIndex` (array index + 1, background slot z0) follow `layers` and
  DOM nodes are only moved when the order actually differs (moving an ordered
  layer would release pointer capture). `filterDocForLayer` strips `visible`
  so a detached pop-out renders its own layer independently of main visibility.
  Hosts attach wallpaper/background via `hooks.renderBackground(slot, { root })`
  in the `.nl-background` slot beneath every layer; it never enters `LayoutDoc`,
  focus, or undo. `Layer` has no custom renderer/factory closure: arbitrary
  content uses `paneType` registries/hooks or host slots. `ViewLayer.visible`,
  shell `LayerInfo.visible` + `layer.set(...)`, and TUI hidden skipping stay in
  sync.
- `Pipe` is both a tab group and a scroll tunnel. `flowAxis` is the flowing axis;
  `flow: "scroll" | "tabs"` controls whether children stack/scroll or only the
  active tab is presented. Nested pipes are nested groups; there is no `Tabs`
  node.
- Every pipe has a non-empty `label` (`pipeName`). Roots default to `niri`,
  `niri 2`, …; core fallback for unlabelled nested pipes is `Group N`.
  Host/DOM-created pipes without explicit `pipeName`/`color` receive a
  deterministic identity from `autoPipeIdentity`: FNV-1a hue from `pipe.id`,
  color `oklch(var(--_nl-group-l, 0.57) var(--_nl-group-c, 0.15) <hue>)` (only
  hue is generated; lightness/chroma stay theme-token controlled), and a color
  word from `dom.pipeHueColors` (红/橙/黄/绿/青/蓝/紫). On a direct sibling
  pipeName collision it walks the remaining color words, then suffixes the
  initial color word with 1, 2, … (`红1`…`红10`). Singleton non-root pipes do
  not show a strip; their parent chip shows the sole member's title while the
  stored `pipeName` remains for when a second child joins.
- `Pane.paneType?: string` is host-owned metadata. The DOM renderer never
  infers types from titles or ids; demos/hosts resolve pane kinds from it.
- Pipe inheritable traits (7): `flow`, `gap`, `stripPosition`, `maxLength`,
  `defaultLength`, `minLength`, `newPaneType`. Omitted = inherit from parent;
  explicit value overrides; `null` resets:
  - `flow` → default `"scroll"`; `gap` → default layout gap;
  - `stripPosition` → `"bottom"`; `maxLength` → unlimited (`null`) when explicit,
    otherwise default cap `"100%"`; `defaultLength` → auto default (root x
    `"50%"`, vertical pipes `"fit"`); `minLength` → no floor (`null`);
  - `newPaneType` → default `"shell"`.
- `reset-layout { doc }` is the undoable full-document replacement primitive
  (validate target doc; history undo restores the prior doc reference, redo
  reapplies the target). Root settings "Reset all" uses this command rather
  than `history.reset`.
  Resolution is cached per immutable doc in `resolvePipeTraits`; all DOM/TUI/
  geometry consumers read the resolved values, not raw pipe fields.
- Global document fields (not inherited, never on nodes): `resizeMode`
  (`"extend"` default | `"resize"`), `titleDoubleClick` (`"niri"` | `"web"` |
  `"screen"`), `singleTabsBar`, `doubleClickInterval` (ms, default 200),
  `longPressDuration` (ms, default 500), `dragOutPopout` (default `"pip"`;
  `"none"` disables drag-out pop-out), `inputPriority` (default
  `{ shortcuts: ["layout","pane","host"], gestures: ["layout","pane","host"] }`).
- `LAYOUT_VERSION` reads the package version (`0.1.0`) so schema and storage key
  stay in sync. Current-schema `repair()` rebuilds defensively; no legacy schema
  migration or aliases are kept. Any incompatible schema change bumps the major
  SemVer.

## 2. Sizes & geometry

- `computeGeometry(doc, options, measurement)` is the single geometry source.
  DOM only writes transforms/sizes and never derives positions. The sole DOM
  measurement feedback is pane content height for `"fit"`.
- `NodeBox.childIds` is flat; `Geometry.layer.boxes` is a preorder flat list and
  `geometry.byId` indexes every box. No recursive `children` boxes.
- `size` is along the parent pipe's `flowAxis`: fixed number, `"fit"`, or
  `"fill"`. Missing `size` uses the pipe's resolved `defaultLength` (% of the
  visible flow extent after strip and scroll padding). `minLength`/`maxLength`
  hard-clamp all flow sizes (min wins over max); fixed/default sizes are also
  clamped by these traits plus node minimums.
- `crossSize` is along the non-flow axis: number, `"fit"`, `"fill"`, or CSS
  length. Defaults: parent x → `100cqmin`; parent y → `"fill"`. Explicit
  `crossSize` is clamped to parent cross extent and minimum. Cross-axis moves
  clear stale flow-axis size tokens; cross-axis ungroup propagates pipe size +
  crossSize to children.
- `NodeBox.inner` is the visible content rect after `stripPosition` and
  `scrollPadding` inset; all splitters, drop targets, indicators, scroll plans
  and Expand calculations use `inner`. Root `maxLength: "100%"` resolves to the
  same inner extent so the root does not overflow when a pane is dragged to fill.
- `planPipeExpandOverrides` computes exact 100% flow sizes for the path from
  root to target and its subtree; `computeGeometry` accepts `{ sizes,
  crossSizes }` overrides bypassing min/max clamping (Expand runtime state is
  not persisted). Target removal falls back along the original parent chain.
- `"fit"` pane heights come from measured `.nl-pane-content` height written to
  `measurement.panes[id]`; 0×0 measurements (hidden settings panel bodies) are
  skipped so stale values do not silently shrink/scroll. Width is never fed back
  (avoids shrink loop).

## 3. DOM adapter

- Every pipe (including the root) scrolls inside its own `.nl-pipe-body`; the
  layer is a fixed viewport frame. Strips live outside `.nl-pipe-body` and stay
  fixed while content scrolls. Splitter hit boxes belong to the parent pipe's
  track, not the pipe element.
- `MountOptions` is grouped: `{ doc, geometry, camera, appearance, interaction,
  hooks, callbacks }`. `LayoutHandle` exposes `{ element, layout, dom, controls,
  overlays, destroy }`; internals (scheduler/scroller/interactions) are not root
  exports. Pane factories use `createPaneTypeRegistry(definitions, options)`.
  Pane type definitions are host factories returning cleanup; instances never
  enter `LayoutDoc`.
- DOM public hooks: `renderBackground`, `renderPane`, `renderPaneTitle`,
  `renderPaneActions`, `renderStripChip`, `renderPipeSettingsActions`,
  `pipeSettingsTabs`, `renderPipePreferences`, `paneExclusive`, `paneTypes`,
  `paneTypeRegistry`. `renderBackground(slot, { root })` mounts host-owned
  wallpaper/background in `.nl-root > .nl-background` (z0, pointer-events
  none); its cleanup runs on destroy.
  Custom DOM slots are exposed through `getPaneParts/getPipeParts` and stable
  `data-nl-part` markers. Title slots are drag handles (`data-drag-handle`);
  interactive controls stay native.
- Number of splitter DOM nodes per pipe is capped (`maxSplitterChildren`, default
  12) for the 2000-pane performance target; longer pipes still support keyboard
  resizing.
- Settings panel is a protected runtime structure inside `.nl-pipe-settings`,
  not document nodes. It contains a centered `.nl-settings-inner-wrap` (default
  720px capped by root `maxLength`) with width handles and an embedded protected
  vertical tabs pipe. The embedded pipe mirrors the configured pipe's resolved
  `flow`: in `scroll` all sections stack and scroll-spy updates the active tab;
  in `tabs` only the active section shows. Its tabs strip also follows the
  target pipe's resolved `stripPosition` (bottom/top/left/right); left/right
  renders a vertical side rail with axis-aware chip reorder/auto-scroll/keyboard
  navigation and narrower content body, while content panes still stack
  vertically. Rebuilds preserve scroll
  positions, scroll-spy, and focused control/selection. Scroll positions are
  remembered per pipe in runtime memory across close/switch/reopen; an explicit
  tab jump skips memory and scrolls to that tab. Runtime state lives in
  `settings-state.ts` (`PipeSettingsState`), UI helpers/snapshots in
  `settings-ui.ts`, pointer/keyboard/scroll bindings in `settings-interactions.ts`
  (returning a cleanup), click/change handling in `settings-events.ts`,
  fields in `settings-fields.ts`, and orchestration in `settings-panel.ts`;
  `mount.ts` only wires the panel.
- Settings content is never capped with `max-height`/internal scroll: the
  settings pane itself, tag tree, history list and shortcut list show their full
  natural height; only the outer settings viewport scrolls and tabs jump to
  sections. JS clamps optional settings-pane resizing against computed bounds;
  splitter double-click restores natural fit-content. Typography and spacing in
  settings panes use layout tokens (`--layout-font-size*`, `--layout-ui-gap`,
  `--layout-padding`, `--layout-control-size`), so they follow density.
  Switching flow between scroll and tabs keeps the visible pane and relative
  in-pane offset: scroll→tabs selects the top scroll-spy anchor pane and
  restores its relative scrollTop; tabs→scroll positions that pane at its stacked
  slot plus the relative offset; same-flow rebuilds preserve scrollTop in both
  modes. Explicit tab-chip clicks in tabs mode reset the body scrollTop to 0.
- Cross-axis trailing splitters (`crossSplitters`, `data-resize-field="crossSize"`)
  follow one uniform rule: **every visible direct child of the root pipe**
  always gets one (bottom edge for x-flow children, right edge for y-flow
  children), even when full-span or there are several siblings, so a root pane
  can always shrink its `crossSize` by dragging inward and keeps that edge
  across group → ungroup promotion. Nested children get one only when their
  cross extent is smaller than the parent's visible cross extent (already
  shrunk; full-span nested children use corner drag or the wrapping pipe edge).
  Root panes therefore consistently expose orthogonal flow trailing edge
  (`size`) and cross trailing edge (`crossSize`). Pointer/keyboard drags emit a
  single `resize-nodes` crossSize command; double-click does not touch
  flow-axis sizes. Flow-axis edge double-click cycles 100% → fit-content → 100%:
  if the node's explicit numeric `size` is within 1px of the resolved
  `maxLength` target (`null`/unlimited falls back to 100% of parent inner flow
  extent) it switches to `"fit"`; otherwise it writes that numeric 100% target
  first (default/implicit fit/fit/fill/other numeric widths all start at 100%,
  never fit-content first). The active pane paints its 1px inner accent frame
  on `::before` above children/header so the title bar cannot cover the active
  border.
- With a left strip, an open settings panel is anchored immediately after the
  strip (`justify-content:flex-start`) rather than packed against the right edge.
- `syncStrip` updates active/settings state in place (never rebuilds host chip
  DOM for active changes); `SettingsRenderKey` is a structured key and rebuild
  happens only on structural changes. Global single tabs bar renders nested
  groups as a recursive disclosure tree with stable seeded OKLCH hues (FNV-1a
  of pipe id), explicit `pipe.color` override, collapse animation gated by camera
  motion/reduced motion, and drag targets based on real owning pipe + anchor.
- Selection/ARIA follows APG conventions: strips are navigation buttons with
  `aria-current`; embedded settings uses navigation in scroll mode and
  tablist/tab/tabpanel with roving tabindex in tabs mode; tabs tree is a
  list/listitem; active pane uses `data-pane-active`; splitters are focusable
  separators with keyboard resize and ARIA values; polite live region announces
  drag/drop fallbacks. See `UX.md`.
- Theme/tokens: OKLCH author colors + OKLab color-mix only (no legacy
  hex/rgb/hsl fallbacks). Three theme seeds (`night`, `day`, `warm`) derive shared
  semantic and layout tokens; ghost/hint/root scopes share tokens so JS does not
  copy computed style trees. `validCssColor()` checks via `CSS.supports`.

## 4. Input priority, gestures & shortcuts

- `inputPriority.shortcuts` and `.gestures` are ordered highest-first lists
  containing each of `"layout"`, `"host"`, `"pane"` exactly once. Default
  layout → pane → host:
  - layout first: layout shortcuts/gestures win; Alt+ArrowLeft/Right is claimed
    and never becomes browser history navigation; pane content still receives
    normal editing keys because typing controls are excluded;
  - host first: layout skips shortcut/gesture interception; browser Back/Forward
    and F5 refresh behave natively (events stay unprevented);
  - pane first: layout shortcuts are skipped and pane-body gestures are left to
    the active pane/app (equivalent to exclusive input).
- Runtime exclusive input mode is available independent of the doc field:
  `handle.controls.setInputExclusive(bool)` / `toggleInputExclusive()` /
  `inputExclusive`, default shortcut `Ctrl+Shift+Enter` (disable/rebind with
  `interaction.exclusiveShortcut`). It sets `data-input-exclusive="true"` on the
  root and suppresses layout shortcuts/gestures until toggled again; `Esc`/fill
  still have their normal escape hatches. The demo registers it as the
  rebindable Keys action `input-exclusive` (default `Control+Shift+Enter`,
  persisted overrides) and passes `interaction.exclusiveShortcut: null` on the
  main mount so the built-in does not shadow restores/clears; the capture
  listener still lets this action turn exclusive mode back off. Exclusive mode
  colors the active pane outer ring and `::before` inner border with the public
  token `--layout-exclusive-color` (day/night/warm defaults, host-overridable)
  and transitions via `--layout-transition` unless camera motion is off or
  reduced motion is requested.
- Keys settings only lists actions with `inKeys !== false`: assigned actions,
  the exclusive toggle, CodeMirror commands, and four deliberately Unassigned
  actions (Copy JSON, Import, Theme, Density). Toolbar/shell-only actions
  without defaults (add pipe, reset, pop-out variants, drag preview, shell
  editor) remain in the action map for UI/shell use but are filtered out of the
  shortcut registry; empty default-key entries were removed from the shared
  keymap tables.
- Demo-host action shortcuts (`alt+T` add pane, `alt+Q` remove pane, etc.) run in
  a capture listener before the layout keymap. `actionTarget.ts` routes each
action by the visible focus surface (layout vs floating):
  typing targets (`input`, `textarea`, `select`, contenteditable, `.cm-content`)
  keep their keys; the modal help sheet only allows `help`; `input-exclusive`
  and `toggle-floating` remain available in explicit-exclusive and host-first
  modes; explicit runtime exclusive or non-layout shortcut priority blocks
  ordinary actions. While a floating window owns focus, global host actions
  (undo/redo, preferences, layers, floating toggle, help) run, close closes the
  focused floating window, and layout-scoped actions are claimed/skipped so the
  background layout never changes. `Alt+T` is add-pane, so pipe flow is `Alt+W`
  (canonical combos are case-insensitive).
- Drag out of the layout root calls `InteractionConfig.onDragOut({ nodeId,
  isPipe, sourcePipeId, popout })` when `dragOutPopout !== "none"`. Default is
  `"pip"`; returning `true` means the host opened the corresponding surface and
  the pointer adapter skips the default in-layout detach/wrap. Returning false
  falls back to the classic in-layout behavior. The demo focuses the branch
  first, opens the requested surface via `openPopout`, and returns whether it
  succeeded. An accepted pending Document PiP request counts as handled so
  drag-out does not apply a second fallback mutation; rejection rolls back the
  carrier/history cleanly, while unsupported APIs still fall back. While
  dragging outside the root with `dragOutPopout !== "none"`,
  the DOM adapter renders a built-in `.nl-popout-hint` inside `.nl-root`
  (centered, high z-index, pointer-events none, `data-drop-kind="popout"`,
  `data-popout=<kind>`, text `dom.drop.popoutHint` + `dom.drop.popoutKinds.*`);
  ghost/announcement use popout wording, and moving back inside/canceling/
  dropping removes the hint. `dragOutPopout="none"` keeps the classic
  in-layout detach ghost and no hint.
- Drag preview modes: compact title chip (`"label"`) or whole pane/pipe DOM clone
  (`"element"`). Ghost clones remove identity attributes/ids and apply the root
  layout/theme variables; settings drags reuse the same primitives. Runtime
  drag-preview changes sync existing floating mini layouts and new same-realm
  pop-out mounts.
- Drops never add a full-body tint. Edge insertion line (with caps/halo),
  pointer-adjacent `.nl-drop-hint` for pipe bodies/empty pipes, and nested X
  diamond/wedge cues carry `data-drop-*` semantics. Reorder/join/hoist reuse the
  pipe's edge insertion line; X zones use `--layout-accent` only. `forced-colors`
  and reduced-motion rules are provided.
- Empty layout click, `Alt+T`, strip/settings `+`, shell omitted-kind calls,
  pop-outs and TUI all resolve the target pipe's `newPaneType` trait to create
  the default pane kind. Demo's chooser order: built-in row (`shell`, `blank`,
  `iframe`) first, host kinds second; toolbar `<select>` mirrors it.
- Touch: 4px drag threshold; strip chip swipe scrolls tabs, long-press starts
  chip drag (duration from `longPressDuration`/config), tap clicks; three-finger
  scroll moves the root pipe when layout owns gestures; pointer capture and
  `lostpointercapture` are guarded against implicit touch capture changes.
- Camera: focus/activation scroll tweens use CSS easing/duration overrides,
  can be cancelled by wheel/pointer/touch or a new plan, and honor
  `prefers-reduced-motion` and `data-camera-motion="off"`. `centerActive` /
  continuous centering computes scroll plans for each ancestor pipe via
  `scrollPlanForNode`.

## 5. Shell & demo integration

- Optional packages: `@niri-layout/shell-web` (zero external runtime deps;
  textarea-first editor with optional async `loadEditor`, `ShellHost` bridge,
  `ShellStateStore`, safe console inspector, launcher primitives
  `niri.pane/pipe/layer/action/help`) and `@niri-layout/shell-codemirror` (only
  package importing CodeMirror 6; CM packages are peer dependencies and loaded
  via dynamic import). Shell single full-bleed surface puts output inline at the
  end of the editor block widget; expression-first browser evaluation; CodeMirror
  smart Enter, `Mod+Enter`, `Shift+Backspace` delete line, `Alt+Space`
  completion; `@niri-layout/i18n` holds pure JSON catalogs (`en_US`, `zh_CN`).
- Demo action label `shell-pane` is "New tab" / "新建标签页" (still inserts a JS
  shell pane via `Alt+R`). The NO PANES hint interpolates the live `add-pane`
  binding (or the no-shortcut sentence after clearing it) and refreshes on
  `shortcuts.onChange` and locale changes.
- Demo root settings tabs: `tabs` → `preferences` (label 偏好; native pipe/form
  fields + host preferences injected via `renderPipePreferences` **inside the
  Global fieldset**) → `history` (live operation history moved out of doc panes)
  → `keys` (shortcut manager) → `import json`. Non-root settings expose `tabs` +
  `preferences` plus a trailing real `<button type="button">` root-settings
  link. Host preferences include theme, density, drag preview, shell editor,
  language (Auto browser detection with explicit persistence), flush edges and
  allow overflow; two-option preferences (drag preview, shell editor) render as
  radio groups, while theme/density/language stay selects. They persist in
  separate localStorage keys and never enter `LayoutDoc`. Demo mocks, built-in
  shell and settings keys/history/import/preferences use layout/ui density font
  tokens so typography follows `data-density`.
- Copy/Export JSON produces a LayoutDoc-shaped object plus top-level
  `preferences` and optional `floating` objects. Import accepts a raw LayoutDoc
  or the envelope; exporting applies valid preferences and floating windows
  after loading, while shortcut overrides remain in their independent host key.
  Import UI buttons are `Load` and `Export & Copy` (the latter fills the textarea
  and copies the envelope). Runtime pop-out carrier layers and transient sizes
  are excluded from exported/stored documents by `docForStorage`.
- Demo host code is split by responsibility: `main.ts` orchestrates, `actionTarget.ts`
  routes shortcuts/focus, `branchTransfer.ts` plans detach/dock, `popout.ts` is the
  pop-out page, `demoHooks.ts` owns pane hooks, `demoHistory.ts` combines
  layout+floating snapshots. `floatingDemo.ts` owns floating boot/storage
  (`bootFloatingDoc` defaults to an empty doc), explicit `demo-float-*` samples
  (`demoFloatingCommands` adds only missing samples), `floatingWindowSummary` for
  toolbar discovery, `restoreWorkspace` ownership, and `mountFloatingEmptyState`.
- Svelte 5 hosts use the existing `createHistory` + `mountLayout` /
  `createPaneTypeRegistry` + serialize/deserialize/validate/repair APIs; real
  consumer verification lives in [`svelte-integration.md`](./svelte-integration.md)
  and requires no additional public API.
- Pop-outs: `openSurface`/`mountPopoutPage` support layer (temporary in-doc
  carrier), PiP (same-realm mount in Document PiP), window and tab
  (`BroadcastChannel` batch command bridge from the main window; main validates
  and applies atomic batches). Closing restores surviving branch nodes to their
  original source slot/size and removes carrier layers; detached layers are
  reattached on reload unless still owned by a restored floating window.

## 6. Optional floating windows (`@niri-layout/floating`)

- Phase 2 adopts an in-house optional package instead of a third-party window
  manager. Pure entry exports `FloatingDoc`/`FloatingWindow`/reducer/geometry;
  `/dom` exports `mountFloating` and `createFloatingFocusArbiter`; `/styles`
  exports `FLOATING_STYLES`/`ensureFloatingStyles`. The package has no runtime
  dependency on core/dom (only internal i18n for default DOM messages) and its
  state never enters `LayoutDoc` or core history.
- Model: `windows` array is the bottom→top z stack (no numeric z persisted);
  `bounds` is always the normal restore rect; `state` omitted = normal;
  `focusedId` is null or an existing non-minimized window; minimizing/closing
  the focused window falls back to the topmost remaining non-minimized window;
  focus on a minimized window restores it and raises it. `validateFloatingDoc`/
  `repairFloatingDoc`/`serializeFloatingDoc`/`deserializeFloatingDoc` follow the
  same pure/immutable/no-op-same-reference rules as core. Commands:
  `add-window`, `remove-window`, `focus-window`, `blur-window`,
  `move-window-in-stack`, `set-window-bounds`, `set-window-state`,
  `update-window`. `isFloatingFocusCommand` lets hosts keep focus/raise/blur out
  of undo when `recordFocus` is false.
- Geometry: `resolveFloatingGeometry(doc, { workAreas | getWorkArea, minWidth,
  minHeight })` clamps normal windows fully inside their work area with
  `minSize` (or per-window defaults), renders maximized windows as the work
  area, and keeps minimized windows in geometry with `visible:false`.
  `moveFloatingRect` / `resizeFloatingRect` implement clamped drag and 8-way
  resize; `resolveFloatingSnapTarget` detects left/right half-screen and top
  maximize snaps.
- DOM controller: controlled mount (`doc` + `onCommand`, host calls `update`).
  Creates `.nl-floating-root` inside a positioned host (normally
  `.nl-root`), one `<section role="dialog" aria-modal="false">` per window with
  titlebar/action buttons/body/8 resize handles, a snap preview, and a minimized
  dock. Window DOM is created once per id and retained while minimized or
  hidden (`hidden`/`inert`/`aria-hidden`), preserving host content such as
  iframe/CodeMirror state; `renderWindow(id, slot, window)` gets one cleanup
  call on close/destroy. The floating root stops pointer/key/wheel/focus
  propagation so the layout underneath never interprets its gestures, and
  layout `focusin` handlers in hosts call `blurWindow`/focus arbiter when focus
  returns to layout.
- Interaction: pointerdown focuses/raises the window; titlebar drag (4px
  threshold) and 8-way resize use `setPointerCapture`; previews coalesce in rAF
  and commit one `set-window-bounds`/`set-window-state` on pointerup;
  pointercancel/blur/Escape cancel. Titlebar double-click toggles maximize;
  arrows move (Shift 1px, default 16px), Ctrl+arrows resize. Minimize retains
  DOM and falls back focus; dock restores+focuses; close delegates to
  `onRequestClose` or emits remove-window; optional popout/dockBack buttons
  only appear when callbacks are provided. Theme/density inherit `.nl-root`
  tokens or use explicit `theme`/`density` attrs; own CSS tokens are OKLCH.
- Host history/persistence: the demo composes `DemoHistory` snapshots of
  `{layout, floating}` so a single drag/resize, sample load or dock-back is one
  undo step; `floating` starts empty, persists under
  `niri-layout-demo/v0.1.0/floating` and is included in exported JSON envelopes.
  Sample windows use `demo-float-*` ids and are only added explicitly from the
  empty overlay (`demoFloatingCommands`, one floating undo); user floated windows
  use `float-N`. `mountFloatingEmptyState` adds a close button and only shows the
  empty card when the overlay was explicitly opened; the overlay never auto-opens
  on load/reload. When the last window disappears (close or undo) the overlay
  auto-closes instead of showing the empty card; undo/redo with 0→N windows
  reopens it and restores focus. `floatingWindowSummary` feeds the toolbar
  `Floating (n)` count and minimized hint so saved windows are discoverable after
  reload without opening the overlay. Minimized windows keep their DOM/state and
  restore with focus on reload. Layout remains pure and untouched by standalone
  floating-window drag/resize/snap/minimize operations.
- Layout-node ↔ floating toggle (`Alt+V` demo action `toggle-floating`, also
  `window.__niriDemo.toggleFloating(nodeId)` for any pane/pipe) and pop-out/dock
  share the pure plans in `branchTransfer.ts`: `planBranchDetach` (move pane/pipe
  into a `detached: true` carrier with `keepSourcePipe: true`, `size: "fill"`,
  focus), `planActiveRootBranchDetach` (pop-out active root branch), and
  `planBranchRestore` (restore survivors to source parent/index/size and numeric
  `crossSize`, fallback through surviving ancestor anchors, remove the carrier,
  focus the restored pane/layer). On cross-axis restore the original CSS-length
  token cannot be written back by current commands (`resize-nodes` writes numeric
  `crossSize` only); only same-axis `size` and numeric `crossSize` restore. Plans
  emit only core `LayoutCommand`s and never mutate docs/DOM. The floating window renderer mounts an isolated `mountLayout`
  over `filterDocForLayer(doc, carrierId)` (with `singleTabsBar` cleared) and
  resyncs mini mounts from the main doc; inner commands land in the main history.
  Docking is a combined layout+floating history entry. Runtime docking origins are
  session-only and not persisted across reload/import: they resolve against the
  active live layer root (`fallbackToLiveLayer` for floating docking) while the
  carrier preserves branch content. Closing a layout-derived window removes both
  carrier layer and window atomically.
- Focus routing in the demo uses `actionTarget.ts`: typing surfaces keep keys;
  help is modal; floating focus still allows global host actions (undo/redo etc.),
  `Alt+Q` closes the focused floating window, `Alt+V` docks only the focused
  layout-origin floating window, layout-scoped actions are claimed without
  touching the background layout, and standalone floating windows never fall
  through to the layout. Explicit exclusive/host-first block ordinary actions;
  `input-exclusive` and `toggle-floating` remain available as escape hatches.
  Closing Help restores the originating focus (including floating panes) without
  changing the background active pane; the global Escape fallback skips
  floating-owned surfaces and host-first/explicit exclusive while layout-owned
  open settings still exit on Esc.
- On reload/import, `restoreWorkspace` keeps a floating window attached only to
  a detached carrier. Unclaimed detached layers rejoin the main layout. Reset
  removes orphaned windows in the same history entry; standalone windows stay.
  Import parses and checks for a usable root before replacing the workspace.
  New imports discard old window mounts and runtime docking origins.

## 7. Testing / repository conventions

- `bun run typecheck` compiles all packages strict; `bun run test` runs core,
  DOM, i18n, shell packages and demo tests; `bun run demo:build` builds all
  packages plus Vite; `bun run e2e` runs Playwright against preview :4173;
  `bun run perf` drives `packages/demo/perf.html`.
- Core properties: random docs/commands must preserve id uniqueness, acyclic
  trees, pane uniqueness, valid active focus, non-overlapping geometry and
  serialize→repair stability. Pure reducer commands return the same doc reference
  on invalid/no-op input. Runtime `scroll` is separated from undo history.
- DOM/fixture tests cover settings runtime state (`settings-state.test.ts`), demo
  branch transfer plans (`branchTransfer.test.ts`) and floating boot/sample/
  ownership helpers (`floatingDemo.test.ts`).
- DOM e2e covers arbitrary pane focus, X-zone drag semantics, edge mouse/touch
  long-press/double-click, corner resize, four strip positions, settings embed
  resize/reorder/scroll memory/focus, single global tabs bar tree/ARIA, themes,
  density, camera, fill/expand/ungroup/native fullscreen fallbacks, pop-outs,
  iframe/pane-kind behavior, floating focus routing (global undo/redo, close,
  dock, typing/exclusive/help/host-first gating), empty overlay sample loading,
  toolbar count discovery after reload, and floating overlay drag/resize/snap/
  maximize/keyboard/minimize-dock/DOM retention/dock-back/reload behavior.
- Keep generated build output out of git (`dist/`/stray `src/*.js|d.ts|map`);
  package manifests stay at version `0.1.0` until a deliberate release window.
