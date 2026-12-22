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
  so a detached pop-out renders its own layer independently of main visibility,
  preserves every other global field and `ui` field, but forces
  `ui.fullPage=false` (without mutating the shared `doc.ui`) so nested/slice
  mounts never open a competing top-layer popover.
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
- Pipe inheritable traits (8): `flow`, `gap`, `stripPosition`, `maxLength`,
  `defaultLength`, `minLength`, `newPaneType`, `autoCloseEmpty`. Omitted = inherit
  from parent; explicit value overrides; `null` resets:
  - `flow` → default `"scroll"`; `stripPosition` → `"bottom"`; `maxLength` →
    unlimited (`null`) when explicit, otherwise default cap `"100%"`;
    `defaultLength` → auto default (root x `"50%"`, vertical pipes `"fit"`);
    `minLength` → no floor (`null`); `newPaneType` → default `"shell"`;
    `autoCloseEmpty` → default `true`.
  - `gap` → default `null` = root `--layout-gap` (`LayoutOptions.gap`, density-aware
    8/6/12px). Accepted values are a non-negative finite number or a CSS length
    token (same syntax as `maxLength`: `"0"`, `"8px"`, `"50%"`, `"2cqmin"`,
    `"1vw"`, …) plus the explicit density-aware alias `"var(--layout-gap)"`.
    `isGapValue` validates; geometry resolves to px via `resolveGapPx` (`%` of the
    pipe inner flow extent, container units against the container box, viewport
    units against the viewport, `var(--layout-gap)`/null/undefined against
    `LayoutOptions.gap`). `NodeBox.autoCloseEmpty` carries the resolved trait.
  - `autoCloseEmpty` semantics: a standalone pop-out carrier layer whose root has
    no children is auto-closed (window closed and carrier layer removed in the
    same undo batch) when the resolved value is `true`; `false` keeps the empty
    pop-out open for adding content. `planBranchDetach` writes the source pipe's
    resolved value onto the carrier root (pane branch → source parent pipe; pipe
    branch → itself), storing only explicit `false` and omitting default `true`.
- `reset-layout { doc }` is the undoable full-document replacement primitive
  (validate target doc; history undo restores the prior doc reference, redo
  reapplies the target). Root settings "Reset all" uses this command rather
  than `history.reset`.
  Resolution is cached per immutable doc in `resolvePipeTraits`; all DOM/TUI/
  geometry consumers read the resolved values, not raw pipe fields.
- Global document fields (not inherited, never on nodes; validation rejects them on node objects and branch payloads exclude them): `resizeMode`
  (`"extend"` default | `"resize"`), `titleDoubleClick` (`"niri"` | `"web"` |
  `"screen"`), `singleTabsBar`, `doubleClickInterval` (ms, default 200),
  `longPressDuration` (ms, default 500), `dragOutPopout` (default `"pip"`;
  `"pip" | "window" | "tab"` choose the pop-out surface, `"none"` is a
  host-only disable and DOM settings show it read-only only when the current
  doc resolves to it), `dragBackend` (default omitted = `"auto"`;
  `"auto" | "pointer" | "native"`; command `set-drag-backend` is a normal
  undoable document command persisted in doc/JSON/export, `"auto"` deletes the
  field; `resolveDragBackend`), `inputPriority` (default
  `{ shortcuts: ["layout","pane","host"], gestures: ["layout","pane","host"] }`),
  and optional `ui` (see below).
- `LayoutDoc.ui?: UiPreferences` stores whitelisted UI preferences only:
  `theme` (`auto|day|night|warm`), `density` (`auto|compact|default|touch`),
  `dragPreview` (`label|element`), `shellEditor` (`auto|plain`), `flush`, and
  `fullPage`. Omitted fields resolve through `resolveUiPreferences(doc)` to
  defaults (`auto`/`auto`/`label`/`auto`/`false`/`false`); only explicitly
  stored fields are serialized. `set-ui-preferences { patch }` merges a patch
  and is history-neutral (`isHistoryNeutralCommand`): it applies without
  pushing an undo entry or clearing redo, and is excluded from batch replay.
  Undo/redo/discardLast use `preserveUiPreferences(target, source)` so layout
  history never rolls back current UI preferences; an explicit document restore
  (`reset-layout`, import) replaces `ui` as part of the document. Validation
  reports unknown keys/non-objects/invalid values under `ui.<key>`; `repair`
  drops invalid subfields and forbids `ui` on nodes. Runtime-only state
  (shortcuts overrides, settings open state, fill/expand, presentation, demo
  language) never enters `ui`; `dragBackend` is a document-global field, not
  `ui` and not runtime storage.
- Branch payload protocol (`branch.ts`, pure data): `serializeBranch` snapshots
  a subtree as a self-contained payload
  (`format:"niri-layout/branch"`, `version:1`, `layoutVersion`, `rootKind`,
  `rootId`, `nodes`) including pane/pipe fields and all 8 traits (including
  `autoCloseEmpty`) but excluding layers, globals (including `dragBackend`),
  `ui` and runtime state. `validateBranchPayload` /
  `parseBranchPayload` reject unknown or global fields, prototype-pollution
  keys, dangling/duplicate/cyclic/shared references, unreachable nodes and
  default byte/node/depth limits. `remapBranchIds` deterministically allocates
  collision-free `import-pane-N` / `import-pipe-N` ids in preorder for a target
  doc, avoiding existing node ids plus optional `reservedIds` iterables
  (`remapBranchIds(doc, payload, { reservedIds })` / `planBranchImport`
  target `reservedIds`); `planBranchImport` returns only
  `[insert-branch, focus-pane?]` commands (clamped index, appends by default).
  `insert-branch` is a normal validated, undoable command.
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
- `gap` is resolved from the trait to px with `resolveGapPx(value, options,
  parentExtent, container)`: numeric values pass through, `null`/undefined and
  `"var(--layout-gap)"` use `LayoutOptions.gap`, CSS lengths reuse the
  `maxLength` grammar (`%` against the pipe inner flow-axis extent, `cqmin`/
  `cqmax` against the container box, viewport units against options viewport);
  `NodeBox.gap` stores the resolved px value and `NodeBox.autoCloseEmpty` the
  resolved trait.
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
  hooks, callbacks }`; interaction adds `dragBackend` (`"auto"` default, or
  explicit `"pointer"` | `"native"`) and optional `nativeDrag` config (MIME
  overrides, `origin` resolver, `onExternalDrop`, `reservedNodeIds`).
  `resolveEffectiveDragBackend(doc, configured?, source?)` resolves the effective
  backend: explicit `doc.dragBackend` wins; when the doc is `"auto"`, explicit
  host `interaction.dragBackend` applies next; otherwise the environment default
  (`selectDragBackendForEnvironment`). `mountLayout` syncs root
  `data-drag-backend` initially and whenever the document field changes;
  runtime `controls.setDragBackend` remains available until the document field
  changes again (then the doc wins). `LayoutHandle` exposes
  `{ element, layout, dom, controls, overlays, destroy }`; controls include
  `setDragBackend` / `dragBackend`, `setPresentation` / `presentation`,
  `setDragPreview`, theme/density, input exclusive and activation controls;
  internals (scheduler/scroller/interactions) are not root exports. Pane
  factories use `createPaneTypeRegistry(definitions, options)`. Pane type
  definitions are host factories returning cleanup; instances never enter
  `LayoutDoc`.
- UI preferences are applied automatically from `doc.ui`: `theme`, `density`
  and `dragPreview` resolve from explicit `doc.ui` fields first, falling back to
  `appearance`/`interaction` mount options only when the field is absent; runtime
  `controls.set*` can override until the document's own field changes again.
  `ui` updates propagate to main mounts, pop-out/PiP mounts and floating mini
  layouts. `flush` is a host/CSS consumer (the demo applies `data-flush` and
  the zeroed `--layout-padding`/`--layout-scroll-padding` before calling
  `layout.update`, so geometry reads the new values in the same update);
  `fullPage` is applied by `mountLayout` and is forced off on
  `filterDocForLayer` slices while other `ui` fields stay intact.
- `fullPage` turns the layout root into a fixed top-layer frame: when supported
  it uses `popover="manual"` + `showPopover()` and otherwise falls back to the
  fixed CSS rules, without remounting DOM; DOM `elementsFromPoint`/focus/scroll
  state survive. The popover is suspended while printing or while runtime
  document presentation is active. `controls.setPresentation("document" |
  "layout")` (runtime-only, not persisted and not in `doc.ui`) toggles a
  read-only flowing document projection over the same DOM: interactive chrome
  (settings, splitters, floating overlay, hints, drop indicators, pane action
  buttons/title slot) is hidden, root strip becomes sticky in screen preview and
  hidden in print, and print/media rules force readable light/day tokens even in
  night/warm themes. Pane headers are ordered before pane bodies with
  page-break avoidance; the content of custom iframes/canvas/CodeMirror panes
  remains host-owned (no second print DOM; complex content and page headers/
  footers remain host responsibility). Document mode marks the layout root
  `inert` (saving and restoring any pre-existing inert value), blurs focus
  inside it, suppresses pointer/keyboard interaction, cancels in-flight native
  drag and clears `draggable` marks; leaving the mode restores prior inert
  state, scroll offsets, DOM and interaction. Mount also listens to window
  `beforeprint`/`afterprint`: `beforeprint` records the current presentation and,
  when in `layout`, switches to `document` (suspending the fullPage popover);
  `afterprint` restores the previously recorded mode once (a manually-entered
  document mode stays document); `destroy` clears the print state. Every actual
  change through `controls.setPresentation` (including automatic print switches)
  fires `callbacks.onPresentationChange(mode)` so hosts can sync their own chrome.
  The demo Help sheet is shown as its own manual top-layer popover above a
  full-page layout (with `#app` inert), removes the popover attribute on close,
  and restores the prior focus.
- Native HTML5 drag backend: environment defaults are selected through
  `selectDragBackendForEnvironment()` / `isChromiumMobileEnvironment()` (accepts
  an optional `DragBackendEnvironmentSource`): Chromium-family mobile browsers
  (Android Chrome/WebView/Edge/Samsung/Brave, conservative iPad Chrome/CriOS)
  resolve to `"pointer"` because of native DnD issue 363930156; every other
  environment (desktop any browser, non-Chromium mobile such as Android
  Firefox/FxiOS, non-browser runtimes) resolves to `"native"`. Exported
  constants `CHROMIUM_MOBILE_DND_BUG_URL` and
  `CHROMIUM_MOBILE_DND_BUG_FORM_URL` point at the tracking issue and new-bug
  form. Effective selection is `resolveEffectiveDragBackend`: explicit
  `doc.dragBackend` (`"pointer"`/`"native"`) wins, `"auto"` uses explicit host
  `interaction.dragBackend` when provided, otherwise the environment default;
  invalid/omitted config falls back to the environment default. `"pointer"`
  keeps the Pointer Events core; `"native"` handles mouse drags via HTML5 DnD
  (touch/pen remain on pointer) using the same custom `.nl-drag-ghost` preview
  captured through `dataTransfer.setDragImage()` (explicit custom snapshot
  instead of browser fallback appearance), honoring `doc.ui.dragPreview`
  (`label` chip vs `element` whole-DOM clone) in both backends. Shared
  `drag-preview.ts` owns backend-agnostic scene creation, preview building/
  offset geometry, root theme/theme-token snapshots, clone identity scrubbing,
  detach visuals and pointer/native presenters; the native presenter snapshots
  the ghost at the viewport origin and removes the transient DOM next task
  (dragend/cancel/destroy clean up immediately, and `setDragImage` failures
  degrade silently). A captured OS image cannot update detach text dynamically,
  so native keeps the initial preview styling while root class/pop-out hint
  still follow shared DragCore updates; document presentation disables preview/
  drag. Drag sources serialize their branch to `dataTransfer` under
  `application/x-niri-layout+branch+json` (kind MIME
  `application/x-niri-layout+branch-kind`; both overridable via `nativeDrag`)
  and, when a `nativeDrag.origin` resolver returns a valid origin, attach
  `application/x-niri-layout+origin` (payload
  `{format:"niri-layout/origin",version:1,layerId,nodeId,kind}`, MIME
  overridable via `originMimeType`; `parseNativeDragOrigin` strictly checks
  exact keys/types/non-empty ids). `surface.ts` automatically configures
  `nativeDrag.origin` for PiP mounts and `mountPopoutPage` to report the current
  layer/node/kind; an ordinary main-window mount writes no origin unless its
  host configures one. An iframe/canvas shield `.nl-dnd-shield` keeps hit-testing
  on the layout. Within the same layout the shared drag core resolves targets/
  feedback and commits the usual move/group/wrap/detach commands; external
  drops parse/validate the payload and origin (origin becomes `null` when its
  `nodeId`/`kind` do not match the payload `rootId`/`rootKind`). With a valid
  drop target, `nativeDrag.onExternalDrop({payload,target,origin})` runs first;
  returning `true` takes ownership and skips the default copy, otherwise the
  receiver applies `planBranchImport` (`insert-branch` with fresh ids plus
  optional focus/`reservedIds`) as a copy, never mutating on invalid/oversized
  payloads (announced in the live region). `NativeDragConfig.reservedNodeIds`
  supplies extra ids to avoid; pop-out pages receive the main document's full
  node-id list in each `sendDoc` snapshot and inject it into the slice mount's
  native drag config so cross-window imports never collide with nodes outside
  the mounted layer. The demo injects `onExternalDrop` on its main mount: only
  when the origin names a detached pop-out carrier owned by the demo surfaces
  (node belongs to that layer and payload root matches) does it move the
  existing branch back — pane via `move-pane` / pipe via `move-pipe`, preserving
  ids (no import copy), using the main-layout drop target parent/index, restoring
  the original same-axis `size` and numeric `crossSize` for the top branch when
  the target parent has the same flow axis, focusing the target layer/pane, and
  when the carrier root becomes empty with resolved `autoCloseEmpty=true`
  appending `remove-layer` in the same batch and closing the popup without
  restore (false keeps the empty popup); all as one undo/redo step. Other drops
  across windows, layouts or floating mini layouts still fall back to copy
  import. Pointer cross-window limitation: separate windows/documents have no
  shared Pointer Event drop target (pointer capture is bound to the source
  document and `elementFromPoint` only sees the current document), so the
  pointer backend cannot detect cross-window drops; cross-window drop
  positioning/copy relies on Native HTML5 DnD. However, a pointer drag-out from
  an independent pop-up (window/tab/PiP) triggers `onDragOut` and is treated as
  a dock-back request: `SurfaceOptions.onDockRequest` receives
  `{layerId,nodeId,isPipe}` — window/tab pop-out pages relay it over
  `BroadcastChannel` as `{t:"dock",nodeId,isPipe}` (gated by the `dockBack`
  capability flag sent in doc snapshots), and PiP (same realm) invokes
  `onDockRequest` directly. The main-window host moves the existing node while
  preserving ids (no copy): a top branch returns to its original parent/index
  when its source layer is still live and the original parent pipe exists
  (restoring same-axis `size`/numeric `crossSize`); otherwise (source layer
  hidden/deleted, parent missing, or dragging a nested node) it inserts before
  the active pane in the active live layer (the active pane's parent pipe at its
  current index; no valid active pane falls back to that layer's root pipe index
  0). An emptied carrier with `autoCloseEmpty=true` appends `remove-layer` and
  closes the popup in the same batch, `false` keeps the empty popup, all as one
  undo/redo step; `dragOutPopout="none"` keeps the pop-up's own fallback. Known
  edge: undo of a popout→main move restores
  the detached carrier branch from history but does not recreate the auto-
  closed popup window/surface record (the layer stays an orphan detached layer
  until reload or redo). Runtime switching (`controls.setDragBackend`) updates
  root `data-drag-backend` and cancels any in-flight gesture; it is overridden
  when the document's `dragBackend` preference changes, and the persisted
  document command `set-drag-backend` is what enters JSON/export. Document
  presentation disables native drag marks/events and previews until layout mode
  returns.
- DOM public hooks: `renderBackground`, `renderPane`, `renderPaneTitle`,
  `renderPaneActions`, `renderStripChip`, `renderPipeSettingsActions`,
  `pipeSettingsTabs`, `renderPipePreferences`, `paneExclusive`, `paneTypes`,
  `paneTypeRegistry`. `renderBackground(slot, { root })` mounts host-owned
  wallpaper/background in `.nl-root > .nl-background` (z0, pointer-events
  none); its cleanup runs on destroy.
  Custom DOM slots are exposed through `getPaneParts/getPipeParts` and stable
  `data-nl-part` markers. Title slots are drag handles (`data-drag-handle`);
  interactive controls stay native.
- Pop-out synchronization: the main window is the single source of truth.
  `openSurface` supports `"pip"` (same-realm Document PiP mounting a second
  `mountLayout` directly, copying styles/theme vars), `"window"` and `"tab"`
  (separate pages mount one filtered layer; the opener sends a single-layer
  `LayoutDoc` snapshot via `BroadcastChannel`, the pop-out sends
  `{t:"commands",cmds}` batches back, and the main window validates the whole
  batch against the live doc before applying it atomically, then pushes a fresh
  snapshot). `SurfaceOptions.onDockRequest({layerId,nodeId,isPipe})` lets a
  pointer drag-out from a pop-up request docking the existing main-doc node;
  window/tab pages relay `{t:"dock",nodeId,isPipe}` over the channel when the
  host advertised `dockBack:true` in the snapshot, while PiP wires
  `onDockRequest` directly into its same-realm `onDragOut`. Closed surfaces
  restore surviving branches into their source slots and remove carrier layers.
  Optional `@niri-layout/floating` windows live in the same page and share the
  host's combined history; a future transport such as penpal can replace
  BroadcastChannel without changing the command/snapshot/dock protocol.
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
  (add pipe, reset, floating overlay, print preview, drag preview, drag backend,
  shell editor) remain in the action map for UI/shell use but are filtered out
  of the shortcut registry; empty default-key entries were removed from the
  shared keymap tables.
- The demo keeps one `popout` action (default `Alt+Shift+V`) instead of separate
  per-mode buttons; it opens the surface resolved by `resolveDragOutPopout(doc)`
  (`pip`/`window`/`tab`, `none` disables it), and its toolbar label/title and
  hint follow the current mode and locale. DOM settings expose only
  `pip`/`window`/`tab`; `none` remains a host-only disable shown read-only only
  when the current doc resolves to it.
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
  the active backend skips the default in-layout detach/wrap. Returning false
  or throwing falls back to the classic in-layout behavior. The demo focuses the branch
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
  in-layout detach ghost and no hint. Native DnD handles page chrome/body
  outside the layout root (toolbar/status/body) the same way: dragenter/
  dragleave update detach/pop-out feedback immediately, drop invokes
  `onDragOut`, and the root owner ignores `.nl-drag-ghost` while hit-testing
  ignores hint/indicator/line/ghost nodes. Entering another layout root stays a
  cross-layout copy and never triggers pop-out. Dragging truly outside the
  browser window produces no drop event (only dragend); when dragend has
  `dropEffect="none"`, target detach, and no Escape cancel, native commits the
  pop-out through `core.commit` -> `onDragOut` (copy/move drops do not trigger;
  Chromium swallows Escape keydown during native drag, so a short delay + tail
  keyup guards cancellation). Document mode disables native drag-out.
- Drag preview modes: compact title chip (`"label"`) or whole pane/pipe DOM clone
  (`"element"`). Pointer and native share `drag-preview.ts` (scene/build/offset/
  tokens/clone scrubbing/detach visuals and presenters); native uses a transient
  `.nl-drag-ghost` snapshot with `setDragImage` and cleans it next task or
  immediately on dragend/cancel/destroy. Ghost clones remove identity
  attributes/ids and apply the root layout/theme variables; settings drags reuse
  the same primitives. The demo stores the preference in `doc.ui.dragPreview`;
  updates sync existing floating mini layouts and new same-realm pop-out mounts,
  and both backends read it per drag start. document mode disables preview/drag.
- Demo toolbar actions with no default shortcut are not in Keys
  (`inKeys:false`): `drag-backend` cycles the document-global preference
  `auto → pointer → native → auto`, committing the normal undoable
  `set-drag-backend` command (persisted in doc/JSON/export, `auto` deletes the
  field); the toolbar button shows preference plus resolved result (e.g.
  `Drag: Auto (Native DnD)`) and `data-drag-backend` reflects the actually
  resolved backend. The old `niri-layout-demo/dragBackend` localStorage key and
  `storage` sync are gone (clean-room, no migration); pop-out/PiP/floating mini
  mounts follow the doc snapshot/updates. DOM settings Global offers the three
  radios Auto/Pointer/Native DnD (default Auto). In Chromium mobile environments
  the button tooltip and aria-label include both the Chromium issue 363930156
  link and the new-bug form link. `print-preview` explicitly toggles the
  runtime document presentation (page chrome hidden, sticky exit affordance, no
  document/history mutation); mount `beforeprint`/`afterprint` also switch
  automatically and restore afterwards, and `callbacks.onPresentationChange`
  syncs demo chrome (presentation(), html/body data attribute, saved/restored
  page scroll, print-preview button state/label/aria) without firing a
  notification for automatic print switches. Demo exposes
  `window.__niriDemo.{dragBackend,dragBackendPreference,dragBackendDefault,setDragBackend,presentation,setPresentation}`
  for tests/host integration.
- Drops never add a full-body tint. Edge insertion line (with caps/halo),
  pointer-adjacent `.nl-drop-hint` for pipe bodies/empty pipes, and nested X
  diamond/wedge cues carry `data-drop-*` semantics. Reorder/join/hoist reuse the
  pipe's edge insertion line; X zones use `--layout-accent` only. `forced-colors`
  and reduced-motion rules are provided.
- Empty layout click, `Alt+T`, strip/settings `+`, shell omitted-kind calls,
  pop-outs and TUI all resolve the target pipe's `newPaneType` trait to create
  the default pane kind. Demo's chooser order: built-in row (`shell`, `blank`,
  `iframe`) first, host kinds second; toolbar `<select>` mirrors it. In pipe
  settings, root `newPaneType` renders builtin row then host row, while non-root
  merges its inherit radio into the same `data-pane-type-row="builtin"` row
  (inherit first) and keeps host kinds on the second row.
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
  fields + host preferences injected via `renderPipePreferences` **directly
  inside the Global fieldset** with native field styling and no separate
  heading/note/top-divider panel) → `history` (live operation history moved out of doc panes)
  → `keys` (shortcut manager) → `import json`. Non-root settings expose `tabs` +
  `preferences` plus a trailing real `<button type="button">` root-settings
  link. Global native fields include resizeMode, titleDoubleClick,
  dragOutPopout, **dragBackend** (Auto / Pointer / Native DnD radios, default
  Auto), inputPriority, singleTabsBar and the timing fields; host preferences
  merge theme, density, drag preview, shell editor, flush edges and full-page
  mode; these live in `doc.ui` through the history-neutral `set-ui-preferences`
  command (two-option drag preview/shell editor render as radio groups;
  theme/density/language stay selects). Inherited traits render all 8 traits:
  `gap` is a text input with datalist suggestions (`var(--layout-gap)`, `8px`,
  `2cqmin`, `12px`), pure numeric input stores a number and CSS tokens store a
  string (`gapInvalid` + native validation on bad values); `autoCloseEmpty` is a
  checkbox default-checked from the resolved trait with an inline Inherit reset
  button when a non-root pipe stores an explicit value; `newPaneType` merges the
  non-root inherit radio into the builtin row (`data-pane-type-row="builtin"`,
  inherit first) with host kinds on the second row, while root keeps
  builtin/host rows. `flush` is applied to the layout root CSS before
  `layout.update` so padding/scrollPadding change in the same update. Language
  remains a host-runtime preference (`Auto` browser detection, explicit
  persistence key `niri-layout-demo/locale`) and never enters `doc.ui`.
  `dragBackend` is a document-global field (see below), not `ui`/localStorage.
  Help opens as an independent manual top-layer popover (works above
  `fullPage`), making `#app` inert; closing removes the popover attribute and
  restores the prior focus. Demo mocks, built-in shell and settings
  keys/history/import/preferences use layout/ui density font tokens so
  typography follows `data-density`.
- Copy/Export JSON produces a pure `LayoutDoc` (including `doc.ui` and global
  `dragBackend`) plus a top-level `floating` object; there is no top-level
  `preferences` envelope. Import first checks that at least one layer resolves
  to a pipe root, then destructures `floating` and passes the rest through
  `validate`/`repair`; legacy top-level `preferences` are ignored (no
  migration), and the imported doc's `ui` (or defaults) becomes active. Missing
  `floating` keeps the current floating doc. Shortcut overrides and language
  stay in their independent host keys and never round-trip through JSON;
  `dragBackend` round-trips with the document. Reset and scenario switching
  preserve current `ui` via `preserveUiPreferences`; redo of a `reset-layout`
  entry also keeps current `ui`. Import UI buttons are `Load` and
  `Export & Copy` (fills the textarea and copies the JSON). Runtime pop-out
  carrier layers and transient sizes are excluded from exported/stored documents
  by `docForStorage`.
- Demo host code is split by responsibility: `main.ts` orchestrates, `actionTarget.ts`
  routes shortcuts/focus, `branchTransfer.ts` plans detach/dock and
  `shouldAutoCloseCarrier`, `popout.ts` is the pop-out page, `demoHooks.ts` owns
  pane hooks, `demoHistory.ts` combines layout+floating snapshots,
  `dragBackend.ts` owns the pure preference cycle and environment helper
  re-exports (the preference itself lives in `LayoutDoc.dragBackend`, with no
  localStorage). `floatingDemo.ts` owns floating boot/storage
  (`bootFloatingDoc` defaults to an empty doc), explicit `demo-float-*` samples
  (`demoFloatingCommands` adds only missing samples), `floatingWindowSummary` for
  toolbar discovery, `restoreWorkspace` ownership, and `mountFloatingEmptyState`.
- Svelte 5 hosts use the existing `createHistory` + `mountLayout` /
  `createPaneTypeRegistry` + serialize/deserialize/validate/repair APIs; real
  consumer verification lives in [`svelte-integration.md`](./svelte-integration.md)
  and requires no additional public API.
- Pop-outs: `openSurface`/`mountPopoutPage` support PiP (same-realm mount in
  Document PiP, no serialization), window and tab (separate JS heap pages mount
  one filtered layer with `ui.fullPage` forced off; `BroadcastChannel` carries
  single-layer doc snapshots including the full document's `reservedNodeIds`
  plus command batches; the main validates and applies batches atomically).
  `surface.ts` automatically injects `nativeDrag.origin` for PiP and
  `mountPopoutPage` so a drag from a pop-out carries its detached layer identity
  and can be moved back into the main layout (demo `onExternalDrop`); ordinary
  main mounts do not write origin metadata. Pointer drag-out from a pop-up uses
  `SurfaceOptions.onDockRequest` (window/tab via BroadcastChannel
  `{t:"dock",nodeId,isPipe}` when `dockBack` is advertised; PiP directly) and
  the demo moves the existing node preserving ids: original slot/size for a top
  branch when its source layer is still live and parent exists, otherwise before
  the active pane in the active live layer (root pipe index 0 when no valid
  active pane); `dragOutPopout="none"` keeps the popup's fallback. Empty
  carriers with resolved `autoCloseEmpty=true` are auto-closed: the demo
  pre-simulates the batch, appends `remove-layer` for each emptied pop-out
  carrier, and closes the popup record without restoring the branch (single
  undo step); `false` leaves the empty popup open for adding content. Closing
  restores surviving branch nodes to their original source slot/size and
  removes temporary in-doc carrier layers; detached layers are reattached on
  reload unless still owned by a restored floating window.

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
  `niri-layout-demo/v0.1.0/floating` and is included as the top-level `floating` field in exported JSON.
  Sample windows use `demo-float-*` ids and are only added explicitly from the
  empty overlay (`demoFloatingCommands`, one floating undo); user floated windows
  use `float-N`. `mountFloatingEmptyState` adds a close button and only shows the
  empty card when the overlay was explicitly opened; the overlay never auto-opens
  on load/reload. When the last window disappears (close or undo) the overlay
  auto-closes instead of showing the empty card; undo/redo with 0→N windows
  reopens it and restores focus. `floatingWindowSummary` feeds the toolbar
  `Floating (n)` count and minimized hint so saved windows are discoverable after
  reload without opening the overlay. Minimized windows keep their DOM/state and
  restore with focus on reload. Floating mini layouts also follow `doc.ui`
  theme/density/dragPreview and the document-global `dragBackend` preference
  (synced through their doc slice/updates), while standalone floating-window
  drag/resize/snap/minimize operations never mutate the layout document.
- Layout-node ↔ floating toggle (`Alt+V` demo action `toggle-floating`, also
  `window.__niriDemo.toggleFloating(nodeId)` for any pane/pipe) and pop-out/dock
  share the pure plans in `branchTransfer.ts`: `planBranchDetach` (move pane/pipe
  into a `detached: true` carrier with `keepSourcePipe: true`, `size: "fill"`,
  focus, and the source pipe's resolved `autoCloseEmpty` copied onto the carrier
  root — only explicit `false` stored, default `true` omitted),
  `planActiveRootBranchDetach` (pop-out active root branch), and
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
- Current verification baseline: **523 unit / 212 e2e**. Core properties: random
  docs/commands must preserve id uniqueness, acyclic trees, pane uniqueness,
  valid active focus, non-overlapping geometry and serialize→repair stability.
  Pure reducer commands return the same doc reference on invalid/no-op input.
  Runtime `scroll` is separated from undo history.
- DOM/fixture tests cover settings runtime state (`settings-state.test.ts`), UI
  preference schema/neutral history (`ui-preferences.test.ts`), model extensions
  (`model-extensions.test.ts`: `autoCloseEmpty` inheritance/validation/geometry/
  branch payload, global `dragBackend` default/undo/serialization, CSS string
  gaps + `resolveGapPx`), branch serialize/validate/remap/import
  (`branch.test.ts`), drag backend doc/resolve options, origin strict
  serialize/parse, `onExternalDrop` origin/return-true fallback copy and runtime
  switching/environment default selection (`dnd.test.ts` / `environment.test.ts`),
  print presentation transitions (`mount-print.test.ts`), shared drag preview
  scene/build/token/scrub/detach and pointer/native presenter lifecycle
  (`drag-preview.test.ts`), demo branch transfer plans including carrier
  `autoCloseEmpty` inheritance (`branchTransfer.test.ts`), combined history UI
  neutrality (`demoHistory.test.ts`), floating boot/sample/ownership helpers
  (`floatingDemo.test.ts`), and layer-slice `ui` preservation with forced
  `fullPage:false` (`dom-surface.test.ts`). Demo unit coverage includes
  doc-level `dragBackend` defaults/effective resolution/undo and environment fallback
  without localStorage (`dragBackend.test.ts`).
- DOM e2e covers arbitrary pane focus, X-zone drag semantics, edge mouse/touch
  long-press/double-click, corner resize, four strip positions, settings embed
  resize/reorder/scroll memory/focus, merged Global preferences + `doc.ui`
  round-trip/legacy preference ignoring, dragBackend radio writes doc/undo/JSON,
  autoCloseEmpty checkbox + non-root inherit reset, gap string/datalist/invalid
  validation, root and non-root newPaneType row layout, single global tabs bar
  tree/ARIA, themes, density, camera, fill/expand/ungroup/native fullscreen
  fallbacks, pop-outs, iframe/pane-kind behavior, pointer drag-out from window/tab/PiP
  pop-outs docking the existing node back (top branch restores original slot/size
  and auto-closes, nested pane inserts before the active pane in its parent pipe,
  hidden source layer falls back to active live layer, `autoCloseEmpty=false`
  keeps the empty popup, PiP synthetic pointer drag-out) (`interactions.spec.ts`),
  floating focus routing (global
  undo/redo, close, dock, typing/exclusive/help/host-first gating), empty
  overlay sample loading, toolbar count discovery after reload, floating
  overlay drag/resize/snap/maximize/keyboard/minimize-dock/DOM
  retention/dock-back/reload behavior, native DnD doc preference cycle +
  custom `setDragImage` `.nl-drag-ghost` (label/element via
  `doc.ui.dragPreview`, transient DOM cleanup, disabled in document mode) + real
  drag + cross-window copy + invalid payload/origin rejection + iframe shield +
  floating/pop-out import id avoidance, native drag-out to in-page root chrome
  (immediate cue, PiP/window drop, Escape cancel, pop-out failure wrap fallback),
  pop-out→main move (origin MIME/match, preserved ids, restored same-axis
  size/numeric crossSize, one undo with the known orphan-carrier limitation),
  autoCloseEmpty false keeping an empty popup vs default true closing it and
  removing the carrier, and real out-of-browser-window dragend pop-out
  (`native-dnd.spec.ts`), environment defaults + doc preference cycle/undo/JSON/
  no-localStorage/legacy-key-unused override/clear fallback plus Chromium-mobile
  issue links (`drag-backend-default.spec.ts`; the default Playwright project
  uses an Android Chrome UA so existing pointer regressions stay stable, while
  desktop Chrome/Android Firefox cases create explicit-UA contexts), floating
  mini backend following doc `dragBackend` (`workbench.spec.ts`),
  fullPage/Help top-layer/document preview/print projection with preserved
  DOM/state, inert/native-drag disable-restore, multi-page PDF,
  beforeprint/afterprint automatic document switching + restore, fullPage popover
  suspension and manual-document preservation (`viewport-print.spec.ts`), and
  immediate flush updates (`chrome.spec.ts`); slice `ui.fullPage:false`,
  `reservedIds` remapping and inert restoration are also covered by core/dom
  unit tests.
- Keep generated build output out of git (`dist/`/stray `src/*.js|d.ts|map`);
  package manifests stay at version `0.1.0` until a deliberate release window.
