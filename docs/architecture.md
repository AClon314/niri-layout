# Architecture & behavior notes

This file collects detailed, non-universal notes that used to live in `README.md`
and `AGENTS.md`. The caller-facing guide is [`../README.md`](../README.md); the
short contributor handbook is [`../AGENTS.md`](../AGENTS.md). Visual/ARIA/UX
audits and research notes live in [`UX.md`](./UX.md).

## 1. Document model

- `LayoutDoc` is a flat serializable model:
  `nodes: Record<NodeId, Pipe | Pane | StackNode>` plus ordered `layers` and
  `activeLayerId`. There is no persisted `parentId` or index; tree position is
  derived by `LayoutIndex` (`layoutIndex(doc)`, cached per immutable doc with a
  `WeakMap`).
- **Decoupled `StackNode`, `Layer.follow`, and Move System**:
  `StackNode` (`kind: "stack"`, `items: StackItem[]`, `activeItemId`) decouples
  z-stacked layer layout from niri scrolling `Pipe`s. A `StackNode` can serve
  as a top-level `Layer.rootId` (PS-style layer group via `groupLayers` /
  `ungroupLayers`), sit inside `Pipe.children`, or attach to a `Pane` via
  `Pane.stackId`. `Layer.follow` (and `StackItem.follow`) defaults to `true`
  (omitted): `false` pins a top-level layer to the camera/viewport (excluded
  from `canvasBounds`, synced recursively by `syncPinnedLayers`) or pins a
  nested stack item to its nearest scrollable container frame
  (`syncNestedStackScrollers`) while still allowing explicit movement via the
  generalized Move System (`packages/core/src/move.ts`, `packages/dom/src/move.ts`),
  which separates `panCanvas` from `moveElements` (`camera | layer | node`
  targets + `MoveNodeAdapter`, linked layers in `#layers`).
- **Protection & `_` hidden-prefix self-hosting**:
  `Pipe.ungroupable?: boolean` (default `true` omitted; `false` blocks
  ungroup/dissolve/drag-out/removing stacks with non-closeable panes),
  `Pane.closeable?: boolean` (default `true` omitted; `false` blocks
  `removePane`/`removeStack`/`removeStackItem`), and
  `floatable?`/`popoutable?` (default `true` omitted; `false` blocks
  floating/pop-out on pane/pipe, inheriting through ancestor pipes and
  propagating up from protected descendants via `resolveNodeFloatable` /
  `resolveNodePopoutable`) let protected meta structures live cleanly inside
  `LayoutDoc` (`buildSettingsPipeModel` legacy export, and core
  `buildSettingsLayoutDoc` for the genuine validated protected settings doc
  mounted by both DOM (`mountLayout` with `embedded:true` / `settingsPanel:false`
  / `embeddedSettings`) and TUI (`renderLayoutIntoRect` + `blitGrid`).
  `setPipeFlowAxis` switches a pipe between `x`/`y` (non-inherited,
  undoable) and clears incompatible direct-child size/crossSize fields.
  Global/pipe-scoped layer-manager rows and command planning are unified in
  `packages/core/src/layerManager.ts` (`createLayerManagerDataSource`). Any layer, node, or stack item whose ID starts with `_`
  (`isHiddenId`) is hidden by default in UI lists (`Show hidden (_)` toggle in
  both settings Tabs tree and `#layers`), excluded from undo/redo and export by
  default (`syncHidden: false`, `isHiddenCommand`, `preserveHiddenEntities`,
  `stripHiddenFromDoc`), and opt-in synchronized when `syncHidden` is enabled.
  The web demo (`packages/demo/src/metaLayers.ts`) mirrors `_layers` and
  `_settings` as hidden meta layers and mounts `toolbar` and `status` as
  non-hidden camera-pinned demo chrome layers.
- A `Layer` is one viewport-sized niri workspace sitting on a world canvas,
  optionally styled as a first-class **window layer**:
  `{ id, rootId, activePaneId, visible?, detached?, name?, opacity?, pointerEvents?: "auto" | "none", world?: { x, y }, window?: { width, height, state?: "minimized" | "maximized" } }`
  (array order = bottom→top z; no `Layer.style`/CSS semantics in the doc).
  `visible:false` hides the layer while keeping its mounted DOM and state;
  `detached:true` means it lives in a pop-out surface (window/tab/PiP), NOT a
  window layer; `name` is a trimmed non-empty display name (omitted = id);
  `opacity` is 0..1 (omitted = 1); `pointerEvents:"none"` locks a visible layer
  for pointer-through input; `world` is its finite world-space frame origin
  (omitted = 0,0); `window` marks a window layer: positive finite
  `width`/`height` are its normal frame size, omitted `state` = normal,
  `"minimized"` and `"maximized"` are the other display states; omitting
  `window` keeps a full viewport canvas layer. Serialization/repair canonicalize
  defaults away (`name` empty, `opacity:1`, `pointerEvents:"auto"`,
  `world:(0,0)`, normal window state omitted) and drop invalid/unknown fields.
  Helpers: `resolveLayerOpacity`, `resolveLayerPointerEvents`,
  `resolveLayerWorld`, `resolveLayerWindow` (fresh copy or null),
  `isLayerWindow`, `isLayerWindowMinimized`, `isLayerWindowMaximized`,
  `isLayerInteractive`; `isLayerLive` is
  `visible !== false && !detached && !minimized`;
  `interactiveActiveLayerId` / `ensureInteractiveLiveLayer` carry the
  active-layer invariant (historical `liveActiveLayerId` / `ensureLiveLayer`
  remain as interactive-semantics aliases). A live interactive layer = live and
  not pointer-through. `activeLayerId` always names an interactive live layer
  and documents always retain at least one interactive live layer
  (construction/repair normalize; locking/hiding/detaching/minimizing/removing
  the last interactive live layer is rejected; hiding or locking active falls
  back to the topmost interactive live layer; showing/unlocking never focuses).
  If every visible non-detached layer is locked, repair clears `pointerEvents`
  on the topmost live layer; if none is live, the topmost layer becomes
  visible/non-detached/interactive and a minimized topmost window becomes
  normal while preserving `width`/`height`.
  `focusLayer` and relative layer actions reject/skip hidden, detached,
  pointer-through and minimized layers; `focusPane` updates a
  hidden/detached/through/minimized owning layer's `activePaneId` but never
  points `activeLayerId` at it.
  `insertLayer` accepts an optional `index` (default append), validates and
  canonicalizes the new fields (including `window`), and hidden/through/
  minimized inserts do not steal the active layer. Hidden layers stay mounted with
  `data-layer-hidden="true"`/`.is-layer-hidden`, `inert`, `aria-hidden="true"`,
  `visibility:hidden`, `opacity:0`, `pointer-events:none` so scroll/editor/
  iframe state survives hide/show; pointer-through layers remain visible but
  get `pointer-events:none`, `inert` and `aria-hidden`, and clicks fall through
  to the lower active layer. `moveLayer` changes z/order only; DOM layer
  order and `zIndex` (array index + 1, background slot z0) follow `layers` and
  DOM nodes are only moved when the order actually differs (moving an ordered
  layer would release pointer capture). New layer commands are all undoable,
  validated, no-op same-reference and described by `describeCommand`:
  `setLayerName { layerId, name: null | string }` (trim; empty/null clears),
  `setLayerOpacity { layerId, opacity: null | number }` (`null`/`1` clears),
  `setLayerPointerEvents { layerId, pointerEvents }` (`auto` clears; locking
  the last interactive layer is rejected), and
  `setLayerWorld { layerId, world: null | { x, y } }` (`null`/`(0,0)`
  clears), `setLayerWindow { layerId, window: LayerWindow | null }` (`null`
  turns the layer back into a canvas layer; strict window shape accepts only
  `state: "minimized" | "maximized"` and normal is encoded by omitting `state`;
  rejects changes that would leave no interactive live layer), and
  `setLayerWindowState { layerId, state: "normal" | "minimized" | "maximized" }`
  (requires an existing valid `window`; `"normal"` removes `state`; validates
  the same interactive-live invariant, falls back active when minimized, and
  no-ops identical states). All are undoable, validated, return the same doc
  reference on no-op and are described by `describeCommand`.
  `ViewLayer` adds `name?`, `opacity`, `pointerEvents`, `interactive`, fresh
  `world` and resolved `window`; shell `LayerInfo` exposes resolved
  `name?`/`opacity`/`pointerEvents`/`interactive`, `LayerSearchQuery` supports
  `name`/`opacity`/`pointerEvents`/`interactive`, and
  `ShellLayerPatch`/`layer.set` dispatch the matching layer commands
  (`name:null`/`opacity:null`/`pointerEvents:"auto"` clear; locking does not
  steal active, locked layers cannot be activated); shell API does not expose
  window fields yet. TUI shows the display name, active/hidden/through/out
  state and non-default opacity, and skips hidden/detached layers.
  `filterDocForLayer` removes `detached`/`visible` and the canvas presentation
  fields `world`/`opacity`/`pointerEvents`/`window` so a detached pop-out renders
  its own layer independently of main visibility, always interactive and
  starting at the local origin; it preserves `name`, every other global field
  and `ui` but forces `ui.fullPage=false` (without mutating the shared
  `doc.ui`) so nested/slice mounts never open a competing top-layer popover.
  The main document keeps its original layer values.
  Hosts attach wallpaper/background via `hooks.renderBackground(slot, { root })`
  in the `.nl-background` slot beneath every layer; it never enters `LayoutDoc`,
  focus, or undo. `Layer` has no custom renderer/factory closure: arbitrary
  content uses `paneType` registries/hooks or host slots. `ViewLayer`,
  shell `LayerInfo` + `layer.set(...)`, and TUI stay in sync.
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
- Pipe inheritable traits (17): `flow`, `gap`, `stripPosition`, `maxLength`,
  `defaultLength`, `fillMinLength`, `minLength`, `newPaneType`, `autoCloseEmpty`,
  `resizeMode`, `titleDoubleClick`, `singleTabsBar`, `doubleClickInterval`,
  `longPressDuration`, `dragOutPopout`, `dragBackend`, `inputPriority`.
  Omitted = inherit from parent; explicit value overrides; `null` resets:
  - `flow` → default `"scroll"`; `stripPosition` → `"bottom"`; `maxLength` →
    unlimited (`null`) when explicit, otherwise default cap `"100%"`;
    `defaultLength` → axis default (root x `"50%"`, vertical `"fill"`, inherited
    only from same-axis ancestors); `fillMinLength` → soft floor for `fill`
    children (default `"33%"`, `null` = always split, inherited only from
    same-axis ancestors); `minLength` → no floor (`null`); `newPaneType` →
    default `"shell"`; `autoCloseEmpty` → default `true`.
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
- `resetLayout { doc }` is the undoable full-document replacement primitive
  (validate target doc; history undo restores the prior doc reference, redo
  reapplies the target). Root settings "Reset all" uses this command rather
  than `history.reset`.
  Resolution is cached per immutable doc in `resolvePipeTraits`; all DOM/TUI/
  geometry consumers read the resolved values, not raw pipe fields.
- **Unified 17 inheritable `Pipe` traits (0.1.0 clean-room model)**: all
  formerly document-global settings now live on `Pipe` alongside the earlier
  eight traits and resolve through the same ancestor chain (`pipe → parentPipe
  → … → layer rootPipe`; omitted inherits, explicit overrides, `null` resets to
  the schema default). `defaultLength` and `fillMinLength` inherit only from
  same-axis ancestor pipes (`flowAxis` match); `defaultLength` resets to the
  axis default (`x` `"50%"`, `y` `"fill"`), `fillMinLength` defaults to `"33%"`
  and `null` means no soft floor (always split). The full set is `flow`, `gap`,
  `stripPosition`, `maxLength`, `defaultLength`, `fillMinLength`, `minLength`,
  `newPaneType`, `autoCloseEmpty`,
  `resizeMode` (`"push"` default | `"split"`), `titleDoubleClick` (`"niri"` default
  | `"web"` | `"screen"`), `singleTabsBar` (default `false`),
  `doubleClickInterval` (ms, default `200`), `longPressDuration` (ms, default
  `500`), `dragOutPopout` (default `"auto"`: desktop prefers `"pip"` with
  `"window"` fallback and mobile `"tab"` via `selectPopoutForEnvironment` /
  `resolveEffectiveDragOutPopout`; `"none"` is host-only disable shown read-only
  when resolved), `dragBackend` (default `"auto"` | `"pointer"` | `"native"`),
  and `inputPriority` (default `{ shortcuts: ["layout","pane","host"],
  gestures: ["layout","pane","host"] }`). `PIPE_TRAIT_KEYS`,
  `ResolvedPipeTraits`/`PipeTraits`, `defaultPipeTraits`, `resolvePipeTraits`
  and `resolveParentPipeTraits` cover all 17. `LayoutDoc` no longer stores any
  of these fields; its only optional document-level field is `ui` (validation
  rejects legacy top-level globals as unknown fields, repair drops them, branch
  payloads reject them). `resolveResizeMode` / `resolveTitleDoubleClick` /
  `resolveSingleTabsBar` / `resolveDoubleClickInterval` /
  `resolveLongPressDuration` / `resolveDragOutPopout` / `resolveDragBackend` /
  `resolveInputPriority` accept optional `pipeId?`; omitted resolves from
  `activeRootPipeId(doc)` (walking `StackNode` root layers to active/first pipe),
  falling back to defaults, and `resolveInputPriority` returns a fresh copy.
  Eight convenience commands (`setResizeMode`, `setTitleDoubleClick`,
  `setSingleTabsBar`, `setDoubleClickInterval`, `setLongPressDuration`,
  `setDragOutPopout`, `setDragBackend`, `setInputPriority`) accept
  optional `pipeId?` (default active root pipe) and apply the same pipe trait
  update; `setPipeTraits` supports all 17 with `value`/`null`/`inherit:true`.
  `createLayout(input)` accepts the old eight top-level keys only as
  convenience defaults written onto initial layer root pipe(s) (defaults
  omitted); they never enter `LayoutDoc`. Geometry boxes carry per-pipe
  `resizeMode` and compute strips from per-pipe `singleTabsBar`.
  `planBranchDetach` carries all resolved traits that differ from defaults onto
  the carrier root (pipe branch from itself; pane branch from source parent
  pipe) so popped-out/floating windows preserve inherited settings.
- **Lazy/iterative & cancellable async tree engine (`core/src/tree.ts`)**:
  `iterateLayoutTree(doc, options)` is a pull-based generator over
  `LayoutTreeScope`:
  `{ kind: "pipe-tabs", pipeId }` (direct children under the pipe),
  `{ kind: "pipe-layers", pipeId }` (root pipe plus recursive descendants), and
  `{ kind: "global-layers" }` (all layers top-to-bottom, lazy recursion into
  root/nested `StackNode`s, `Pipe`s, `Pane`s, `StackItem`s and
  `Pane.stackId` overlay stacks). Rows carry stable keys (`layer:` / `node:` /
  `stack-item:`), kind, depth, parent key, layer/stack/pane ids, label,
  structural child count, expanded state, hidden-prefix flag, closeable/
  ungroupable/active/activePath/visible metadata; hidden `_` entities are
  skipped unless `showHidden`, collapsed rows are never descended into,
  `maxDepth` caps traversal and cycle guards tolerate corrupted graphs.
  `takeTreePage(iter, pageSize)` pulls at most `pageSize` rows and peeks one
  buffered step for `hasMore`; `collectActivePathKeys(doc, scope)` returns the
  minimal key set leading to the active layer/pane. `searchLayoutTreeAsync(doc,
  options)` traverses lazily with `expandAll:true` in `chunkSize` slices,
  yields to the host between slices (`yieldToHost` defaults to a microtask),
  matches case-insensitive substring/token queries over label/id/paneType,
  stops immediately at `limit` or `maxVisited`, and cancels via `signal`
  (`TreeAbortSignal`, structurally compatible with `AbortSignal`, keeping core
  free of DOM/Node libs).
- `LayoutDoc.ui?: UiPreferences` stores whitelisted UI preferences only:
  `theme` (`auto|day|night|warm`), `density` (`auto|compact|default|touch`),
  `dragPreview` (`label|element`), `shellEditor` (`auto|plain`), `flush`, and
  `fullPage`. Omitted fields resolve through `resolveUiPreferences(doc)` to
  defaults (`auto`/`auto`/`label`/`auto`/`false`/`false`); only explicitly
  stored fields are serialized. `setUiPreferences { patch }` merges a patch
  and is history-neutral (`isHistoryNeutralCommand`): it applies without
  pushing an undo entry or clearing redo, and is excluded from batch replay.
  Undo/redo/discardLast use `preserveUiPreferences(target, source)` so layout
  history never rolls back current UI preferences; an explicit document restore
  (`resetLayout`, import) replaces `ui` as part of the document. Validation
  reports unknown keys/non-objects/invalid values under `ui.<key>`; `repair`
  drops invalid subfields and forbids `ui` on nodes. Runtime-only state
  (shortcuts overrides, settings open state, fill/expand, presentation, demo
  language) never enters `ui`; `dragBackend` is an inheritable Pipe trait, not
  `ui` and not runtime storage.
- Branch payload protocol (`branch.ts`, pure data): `serializeBranch` snapshots
  a subtree as a self-contained payload
  (`format:"niri-layout/branch"`, `version:1`, `layoutVersion`, `rootKind`,
  `rootId`, `nodes`) including pane/pipe fields and all 17 traits but excluding layers,
  document fields (`ui`) and runtime state. `validateBranchPayload` /
  `parseBranchPayload` reject unknown or document fields, prototype-pollution
  keys, dangling/duplicate/cyclic/shared references, unreachable nodes and
  default byte/node/depth limits. `remapBranchIds` deterministically allocates
  collision-free `import-pane-N` / `import-pipe-N` ids in preorder for a target
  doc, avoiding existing node ids plus optional `reservedIds` iterables
  (`remapBranchIds(doc, payload, { reservedIds })` / `planBranchImport`
  target `reservedIds`); `planBranchImport` returns only
  `[insertBranch, focusPane?]` commands (clamped index, appends by default).
  `insertBranch` is a normal validated, undoable command.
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
- `LayerGeometry.frame: CanvasRect` is the world-space layer frame:
  `canvasFrameForLayer` returns `world` + viewport size for canvas layers,
  `world` + `window.width`/`height` for normal window layers, and
  `{ x: 0, y: 0, width: viewportWidth, height: viewportHeight }` for maximized
  window layers; `NodeBox` coordinates stay layer-local (no world offset).
  `LayoutGeometry.canvasBounds` is the union of frames of every live layer
  (`visible && !detached && !minimized`; pointer-through visible layers and
  normal/maximized window layers included; hidden/detached/minimized excluded;
  `null` when empty).
- Infinite-canvas pure helpers live in `packages/core/src/canvas.ts` (zero
  DOM/side effects): `computeCanvasBounds`, `resolveCameraBounds`,
  `clampCanvasCamera`, `panCanvasCamera`, `canvasFrameForLayer`,
  `canvasCameraForRect` with `CanvasRect`/`CanvasBounds`/`CanvasCamera`/
  `CanvasCameraBounds`. Camera viewport `[x,x+vw]×[y,y+vh]` must lie fully
  inside the content bbox expanded by 100% of the viewport on every side:
  `minX=left-vw`, `maxX=right`, `minY=top-vh`, `maxY=bottom` (each direction
  allows at most one viewport of pan so all content can just leave the screen);
  empty content falls back to the viewport rect `{0,0,vw,vh}` with the same
  clamp; non-finite inputs clamp to finite values and never produce NaN.
  `canvasCameraForRect` centers a rect (clamped; optional explicit content
  bounds), used by fit/reveal.
- Architecture decision **B**: layers (canvas layers and built-in window layers)
  own persisted world coordinates/window geometry, host/runtime camera lives
  outside `LayoutDoc`, and core exposes shared pure spatial helpers. Window
  geometry, z order, undo, persistence and rendering all use the single
  `LayoutDoc`; there is no second document, combined history or mini-layout
  sync path. If a wider scene projection is needed later, move to
  shared spatial/scene helpers without changing the document/command model.
  The current "infinite canvas" is **pan-only** (no zoom); canvas layers are
  positioned only by newLayer auto placement or explicit commands, while
  normal window layers can also be moved/resized via DOM pointer gestures;
  simultaneous cross-layer interaction is still closed (single active
  interactive input model).
- `size` is along the parent pipe's `flowAxis`: fixed number, `"fit"`, or
  `"fill"`. Missing `size` uses the pipe's resolved `defaultLength` (% of the
  visible flow extent after strip and scroll padding). `minLength`/`maxLength`
  hard-clamp all flow sizes (min wins over max); fixed/default sizes are also
  clamped by these traits plus node minimums. Vertical pipes default to
  `defaultLength: "fill"` and `fillMinLength: "33%"`: `fill` children share the
  available extent equally; when a share would drop below the soft floor
  `L_eff = max(fillMinLength, minLength, nodeMin)`, geometry freezes `k` complete
  shares (`k = floor(1/p)` for `%`, adaptive for px/cq/viewport tokens) and
  appends extra children into scroll overflow without shifting the first `k`
  heights (percentage tokens mean "N per screen" independent of extent/gap;
  `fillMinLength: null` disables the soft floor and always splits down to hard
  minimums; `estimateFillVisibleCount` reports the N-per-screen count).
  `equalizePipe { pipeId }` clears explicit `size` tokens on direct children so
  fill/default splitting applies again (undoable, same-ref no-op). Cross-axis
  wrap/group does not materialize horizontal pane sizes as vertical heights.
  `defaultLength`/`fillMinLength` inherit only from same-axis ancestors;
  `resolveInheritedDefaultLength` / `resolveInheritedFillMinLength` expose the
  inherited values.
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

- Every pipe (including the root) scrolls inside its own `.nl-pipe-body`. The
  DOM stage is `.nl-root > .nl-canvas > .nl-layer`: each layer element is
  absolutely positioned from its `LayerGeometry.frame` (`left`/`top`, width/
  height) and `.nl-canvas` applies the runtime camera transform
  `translate3d(-cam.x, -cam.y, 0)`. Layer elements carry inline opacity plus
  `data-layer-opacity`, `data-layer-pointer-events`, `data-layer-name`,
  non-zero `data-layer-world-x`/`y` and optional `aria-label`; hidden layers
  keep `data-layer-hidden="true"`/`.is-layer-hidden`, `inert`, `aria-hidden`,
  `visibility`/`opacity:0!important` and `pointer-events:none!important`;
  pointer-through layers also force `pointer-events:none`.
  Window layers additionally get `.is-window`,
  `data-layer-window="true"`, `data-window-state="normal" | "minimized" |
  "maximized"`, and minimized windows get `data-layer-minimized="true"`/
  `.is-layer-minimized` with `inert`/`aria-hidden`/pointer-events none while
  retaining their DOM/editor state. Their root pipe is always given a strip
  (`computeGeometry` passes `forceStrip` for any layer with `window` and keeps
  the resolved `stripPosition`); the root strip blank area is the pointer drag
  bar, and each layer mounts `.nl-window-resize[data-window-resize="e"|"s"|"se"]`
  (CSS displays handles only for normal interactive window layers). A maximized
  window layer's world frame is `(0,0,vw,vh)`; because the canvas is translated
  by `-camera`, `syncMaximizedWindowLayers()` pins its `left`/`top` to the
  current camera origin and its track to viewport size whenever camera/output
  changes. Strips live outside `.nl-pipe-body` and stay fixed while content
  scrolls. Splitter hit boxes belong to the parent pipe's track, not the pipe
  element.
- `MountOptions` is grouped: `{ doc, geometry, camera, appearance, interaction,
  hooks, callbacks }`; `PaneRenderContext` includes `layerId` and the owning
  `layer` snapshot (alongside `paneId`/`pane`/`root`/`titleText`/`titleSlot`)
  and pane chrome/actions are rebuilt when the pane or its layer identity/name/
  window state key changes, so hosts can render window controls per pane from
  `context.layer.window`. Interaction adds `dragBackend` (`"auto"` default, or
  explicit `"pointer"` | `"native"`), `modifierKey` (`"Alt"` default |
  `"Control"` | `"Meta"` | `null` to disable the standalone Mod+ gesture layer),
  and optional `nativeDrag` config (MIME overrides, `origin` resolver,
  `onExternalDrop`, `reservedNodeIds`). `DEFAULT_MODIFIER_KEY` is exported;
  `resolveMountOptions` defaults omitted `modifierKey` to Alt while preserving
  explicit `null`.
  `resolveEffectiveDragBackend(doc, configured?, source?)` resolves the effective
  backend: explicit `doc.dragBackend` wins; when the doc is `"auto"`, explicit
  host `interaction.dragBackend` applies next; otherwise the environment default
  (`selectDragBackendForEnvironment`). `mountLayout` syncs root
  `data-drag-backend` initially and whenever the document field changes;
  runtime `controls.setDragBackend` remains available until the document field
  changes again (then the doc wins). `LayoutHandle` exposes
  `{ element, layout, dom, controls, overlays, destroy }`; controls include
  `setDragBackend` / `dragBackend`, `modifierKey` / `setModifierKey`,
  `setPresentation` / `presentation`, `setDragPreview`, theme/density, input
  exclusive, activation controls, and the runtime canvas camera API
  `getCamera()`, `setCamera(camera, { animate? })`,
  `panCamera(dx, dy, { animate? })`, `fitCamera({ animate? })`,
  `revealLayer(layerId, { animate? })`, `getCanvasBounds()` (fresh copies;
  camera is runtime-only and never enters doc/undo). Runtime camera is
  re-clamped and re-rendered whenever geometry/doc/viewport changes; rAF
  animation honors camera animation config, `prefers-reduced-motion` and
  `data-camera-motion="off"`, and document/print presentation cancels animation
  and writes `.nl-canvas { transform: none }` until layout mode returns.
  Maximized window layers are re-pinned to the visual viewport after every
  camera transform update.
  Internals (scheduler/scroller/interactions) are not root exports. Pane
  factories use `createPaneTypeRegistry(definitions, options)`. Pane type
  definitions are host factories returning cleanup; instances never enter
  `LayoutDoc`.
- UI preferences are applied automatically from `doc.ui`: `theme`, `density`
  and `dragPreview` resolve from explicit `doc.ui` fields first, falling back to
  `appearance`/`interaction` mount options only when the field is absent; runtime
  `controls.set*` can override until the document's own field changes again.
  `ui` updates propagate to main mounts and pop-out/PiP mounts; window layers
  stay part of the main mount. `flush` is a host/CSS consumer (the demo applies `data-flush` and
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
  (settings, splitters, window resize handles/controls, hints, drop indicators,
  pane action buttons/title slot) is hidden, root strip becomes sticky in screen preview and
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
- Canvas pan and Mod+ gestures (runtime interactions): mouse `Alt+middle`
  starts a pan (only mouse, always Alt regardless of `modifierKey`), content
  follows the cursor (`camera = start - pointer delta`, clamped through the
  host), sets root `data-canvas-panning="true"` and grabbing cursors; it is
  ignored/cleaned on pointerup/pointercancel/Escape/blur/destroy, explicit
  inputExclusive, document presentation, non-layout gesture priority, pane
  exclusivity, interactive controls/settings and `.layers-panel`; non-Alt
  middle keeps the legacy chip-close path and ordinary wheel still scrolls
  pipes (unless a Mod+ modifier is held). The Mod+ layer is a standalone
  single-key modifier (`Alt`/`Control`/`Meta`, default Alt, `null` disables;
  `controls.setModifierKey` clears active state) that activates only when
  layout gestures are highest priority, not inputExclusive, not document mode,
  and not over settings/panels/typing controls/CodeMirror/layers panel. While held on the active interactive live layer it creates
  `.nl-mod-shield` inside that layer (blocks iframe/content pointer hits) and
  root `data-mod-active="true"`, selects the deepest pane/pipe under the
  pointer (or last pointer position on keydown) and highlights it with
  node-local `.is-mod-target`; pointer moves keep a still-valid selected node
  on the new path and otherwise reset to deepest. Wheel events are one step
  each, always `preventDefault()` even at boundaries, up (deltaY<0) walks to
  ancestor pipes stopping at a direct child of root (root itself is never
  selected) and down goes deeper. Left drag uses the existing drag core on the
  current target (starting from pane content without focusing/clicking it),
  with `DragSource` `"mod"` and move/group/wrap/detach/`onDragOut`; it forces
  the pointer backend even when `dragBackend="native"` (native dragstart is
  suppressed; cross-window drops remain native-only). Right drag relatively
  resizes the target from the pointer-down baseline: dx/dy map to the parent
  flow axis' `size` and cross-axis `crossSize`, clamped by `nodeSizeLimits`
  and parent.inner cross extent, previewed with `previewSizes`, and committed
  on release as one `resizeNodes` command containing only changed fields (an
  unchanged fit/fill/CSS token is never materialized); neighbors, resize pairs
  and `resizeMode` are untouched and `contextmenu` is suppressed. Cancel/Esc/
  blur/keyup/pointercancel/inputExclusive/document/destroy clear modifier and
  resize state without committing. Modifier gestures are mouse-only for
  left/right buttons; keyboard resize remains splitter-driven.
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
  receiver applies `planBranchImport` (`insertBranch` with fresh ids plus
  optional focus/`reservedIds`) as a copy, never mutating on invalid/oversized
  payloads (announced in the live region). `NativeDragConfig.reservedNodeIds`
  supplies extra ids to avoid; pop-out pages receive the main document's full
  node-id list in each `sendDoc` snapshot and inject it into the slice mount's
  native drag config so cross-window imports never collide with nodes outside
  the mounted layer. The demo injects `onExternalDrop` on its main mount: only
  when the origin names a detached pop-out carrier owned by the demo surfaces
  (node belongs to that layer and payload root matches) does it move the
  existing branch back — pane via `movePane` / pipe via `movePipe`, preserving
  ids (no import copy), using the main-layout drop target parent/index, restoring
  the original same-axis `size` and numeric `crossSize` for the top branch when
  the target parent has the same flow axis, focusing the target layer/pane, and
  when the carrier root becomes empty with resolved `autoCloseEmpty=true`
  appending `removeLayer` in the same batch and closing the popup without
  restore (false keeps the empty popup); all as one undo/redo step. Other drops
  across windows or layouts still fall back to copy import. Pointer cross-window limitation: separate windows/documents have no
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
  0). An emptied carrier with `autoCloseEmpty=true` appends `removeLayer` and
  closes the popup in the same batch, `false` keeps the empty popup, all as one
  undo/redo step; `dragOutPopout="none"` keeps the pop-up's own fallback. Known
  edge: undo of a popout→main move restores
  the detached carrier branch from history but does not recreate the auto-
  closed popup window/surface record (the layer stays an orphan detached layer
  until reload or redo). Runtime switching (`controls.setDragBackend`) updates
  root `data-drag-backend` and cancels any in-flight gesture; it is overridden
  when the document's `dragBackend` preference changes, and the persisted
  document command `setDragBackend` is what enters JSON/export. Document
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
  Window layers are ordinary main-document layers (`Layer.window`), never
  detached carriers and never sent through the BroadcastChannel bridge; a
  future transport such as penpal can replace BroadcastChannel without changing
  the command/snapshot/dock protocol.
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
  (returning a cleanup), click/change/input handling in `settings-events.ts`,
  flat fields in `settings-fields.ts`, pipe-scoped layers manager in
  `settings-layers.ts`, and orchestration in `settings-panel.ts`; shared lazy
  pagination/async-search helpers live in `tree-view.ts` (built on core
  `iterateLayoutTree`/`takeTreePage`/`searchLayoutTreeAsync`, exported from
  `@niri-layout/dom`). `mount.ts` only wires the panel. The panel itself mounts a
  real nested `mountLayout` over `buildSettingsLayoutDoc(...)` (protected
  `_settings` root/panes, no close/float/popout chrome); internal reorder/resize
  commands target that ephemeral settings doc and persist only runtime order/size
  state, never the main document or undo. TUI (`overlays/settings.ts`) builds the
  same protected doc and paints it via `renderLayoutIntoRect` with translated
  scoped hits and `renderPaneLines` content.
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
- In-pane resize crosshair (`mount.ts`/`styles.ts`): each `.nl-pane` mounts
  `.nl-pane-resize-crosshair` (`data-nl-part="resize-crosshair"`, hidden except
  under `.nl-root.is-resizing` and in document/print projections) with dashed
  centered X/Y axes, end ticks, center pip and live `<span class="nl-resize-dim"
  data-resize-dim="width|height">` pills plus `data-resize-width`/
  `data-resize-height` attributes updated from geometry/preview renders. Pane
  header `.nl-pane-header-tail` no longer displays resize dimensions (kept as
  an empty hidden API slot). Per-pipe trait resolution (`resolvePipeTraits(doc,
  pipeId)` / optional-`pipeId` helpers) is used in pointer/mount/dnd wherever a
  specific pipe is in scope (splitter resize mode, title double-click, drag
  backend, drag-out popout, double-click/long-press timings, input priority
  target, single tabs bar, settings double-click), falling back to the active
  root pipe when no pipe applies.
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
  single `resizeNodes` crossSize command; double-click does not touch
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
  rebindable Keys action `inputExclusive` (default `Control+Shift+Enter`,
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
  (add pipe, reset, print preview, drag preview, drag backend, shell editor) remain in the action map for UI/shell use but are filtered out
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
  action on the single layout focus surface (window layers live inside the main
  layout, so there is no separate window focus route):
  typing targets (`input`, `textarea`, `select`, contenteditable, `.cm-content`)
  keep their keys; the modal help sheet only allows `help`; `inputExclusive`
  and `toggleFloating` remain available in explicit-exclusive and host-first
  modes; explicit runtime exclusive or non-layout shortcut priority blocks
  ordinary actions. Window-layer panes share focus, shortcuts and layout-scoped
  actions with ordinary panes. `Alt+T` is addPane, so pipe flow is `Alt+W`
  (canonical combos are case-insensitive).
- Drag out of the layout root calls `InteractionConfig.onDragOut({ nodeId,
  isPipe, sourcePipeId, popout })` when `resolveEffectiveDragOutPopout(doc) !== "none"`. Default is
  `"auto"` (desktop prefers `"pip"` with `"window"` fallback; mobile prefers `"tab"`); returning `true` means the host opened the corresponding surface and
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
  updates sync new same-realm pop-out mounts and all window layers in the main mount,
  and both backends read it per drag start. document mode disables preview/drag.
- Demo toolbar actions with no default shortcut are not in Keys
  (`inKeys:false`): `dragBackend` cycles the active root pipe preference
  `auto → pointer → native → auto`, committing the normal undoable
  `setDragBackend` command (persisted in doc/JSON/export, `auto` deletes the
  field); the toolbar button shows preference plus resolved result (e.g.
  `Drag: Auto (Native DnD)`) and `data-drag-backend` reflects the actually
  resolved backend. The old `niri-layout-demo/dragBackend` localStorage key and
  `storage` sync are gone (clean-room, no migration); pop-out/PiP mounts follow
  the doc snapshot/updates; window layers stay in the main doc. DOM settings Global offers the three
  radios Auto/Pointer/Native DnD (default Auto). In Chromium mobile environments
  the button tooltip and aria-label include both the Chromium issue 363930156
  link and the new-bug form link. `printPreview` explicitly toggles the
  runtime document presentation (page chrome hidden, sticky exit affordance, no
  document/history mutation); mount `beforeprint`/`afterprint` also switch
  automatically and restore afterwards, and `callbacks.onPresentationChange`
  syncs demo chrome (presentation(), html/body data attribute, saved/restored
  page scroll, printPreview button state/label/aria) without firing a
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

- Optional packages: `@niri-layout/shell` (zero-DOM/zero-Node headless core:
  `ShellHost` bridge, `ShellStateStore`, safe console inspector, launcher
  primitives `niri.pane/pipe/layer/action/help`, headless completions and
  launcher/session; `LayerInfo` resolves `name?`/`opacity`/
  `pointerEvents`/`interactive`, `LayerSearchQuery` accepts
  `name`/`opacity`/`pointerEvents`/`interactive`, `ShellLayerPatch` accepts
  `name`/`opacity`/`pointerEvents`, and `layer.set` dispatches the matching
  `setLayer*` commands with no-op suppression while locked layers cannot be
  activated), `@niri-layout/dom/shell` (textarea-first DOM editor with optional
  async `loadEditor`) and `@niri-layout/dom/codemirror` (only
  module importing CodeMirror 6; CM packages are optional peer dependencies and
  loaded via dynamic import; the main `@niri-layout/dom` entry stays isolated
  from both subpaths). Shell single full-bleed surface puts output inline at the
  end of the editor block widget; expression-first browser evaluation; CodeMirror
  smart Enter, `Mod+Enter`, `Shift+Backspace` delete line, `Alt+Space`
  completion; `@niri-layout/i18n` holds pure JSON catalogs (`en_US`, `zh_CN`).
- Demo action label `shellPane` is "New tab" / "新建标签页" (still inserts a JS
  shell pane via `Alt+R`). The NO PANES hint interpolates the live `addPane`
  binding (or the no-shortcut sentence after clearing it) and refreshes on
  `shortcuts.onChange` and locale changes.
- Settings tabs order is `tabs` → `layers` → `preferences` (label 偏好) → host
  tabs. `tabs` and `layers` trees are lazy/paginated (`collectLazyTreePage`,
  `data-settings-tree-more` / `data-settings-layers-more`) with cancellable
  async search (`createAsyncTreeSearcher`, `data-settings-tree-search` /
  `data-settings-layers-search`) and render matching rows with early-stop caps.
  `layers` is a built-in protected (`closeable:false` pane in the
  `ungroupable:false` `_settings` pipe) per-pipe Layers Manager scoped downwards
  from the owning pipe (`pipe-layers` tree): `+ Stack` (`insertStack`), stack
  item add/remove/reorder/visible/lock/follow/opacity (`insertStackItem`,
  `removeStackItem`, `moveStackItem`, `setStackItem`), pane overlay-stack
  attach/expand, and a clean empty state. The `tabs` tree renders pipe rows
  with a special-character gear `⚙︎` (`span.nl-icon-gear`) — all UI chrome
  icons are text glyphs; only the GitHub toolbar logo keeps an inline SVG
  (pane mock content and the favicon are data/content). The flat preferences
  form also renders a non-inherited `flowAxis` radio group (`x` Horizontal /
  `y` Vertical, `setPipeFlowAxis`, undoable) after label/color and before
  flow; TUI preferences has the equivalent non-inherited Direction row. `preferences` is one flat `<form class="nl-pipe-settings-form"
  data-settings-form="pipe">` with NO fieldset/legend/section wrappers: label,
  color and all 17 inheritable Pipe traits render on every pipe (root and
  nested; non-root blanks inherit and reset via `{trait, inherit:true}`), and
  root-only host preferences (`renderPipePreferences`,
  `data-settings-preferences="host"`) append directly inside the same flat
  form. Demo root adds `history` (live operation history moved out of doc
  panes) → `keys` (shortcut manager) → `import json`. Non-root settings expose
  `tabs` + `layers` + `preferences` plus a trailing real `<button type="button">`
  root-settings link. The flat trait list includes `flow`, `gap`, `stripPosition`,
  `maxLength`, `defaultLength`, `fillMinLength`, `minLength`, `newPaneType`, `autoCloseEmpty`,
  `resizeMode`, `titleDoubleClick`, `singleTabsBar`, `doubleClickInterval`,
  `longPressDuration`, `dragOutPopout`, `dragBackend` (Auto / Pointer / Native
  DnD radios) and ordered `inputPriority` selects; all emit `setPipeTraits`
  with the target `pipeId` and non-root blank values map to `inherit:true`.
  Host preferences merge theme, density, drag preview, shell editor, flush
  edges and full-page mode in `doc.ui` via the history-neutral
  `setUiPreferences` command (two-option drag preview/shell editor render as
  radio groups; theme/density/language stay selects). `gap` is a text input
  with datalist suggestions (`var(--layout-gap)`, `8px`, `2cqmin`, `12px`),
  pure numeric input stores a number and CSS tokens store a string
  (`gapInvalid` + native validation on bad values); `fillMinLength` is a text
  input + datalist (`33%`, `25%`, `180px`, plus None/Inherit options) with a
  dynamic `≈N visible` placeholder, an inactive note when resolved
  `defaultLength !== "fill"`, and a per-pipe `Equalize` button emitting
  `equalizePipe` in one undo step; `autoCloseEmpty` is a
  checkbox default-checked from the resolved trait with an inline Inherit reset
  button when a non-root pipe stores an explicit value; `newPaneType` merges the
  non-root inherit radio into the builtin row (`data-pane-type-row="builtin"`,
  inherit first) with host kinds on the second row, while root keeps
  builtin/host rows. `flush` is applied to the layout root CSS before
  `layout.update` so padding/scrollPadding change in the same update. Language
  remains a host-runtime preference (`Auto` browser detection, explicit
  persistence key `niri-layout-demo/locale`) and never enters `doc.ui`.
  `dragBackend` is an inherited `Pipe` trait (see above), not `ui`/localStorage.
  The Keys panel embeds the `Mod+ modifier` row inside `#shortcuts-list` as a
  normal `.shortcut-row[data-shortcut-id="modifier"]` whose right-side trigger
  is a `<select id="modifier-preference-select" class="shortcut-key-btn
  shortcut-modifier-select">` (Gesture category, Alt default / Control / Meta;
  participates in search filtering by category/title/hint/option text, no
  clear button/conflict badge). It is stored in host localStorage
  `niri-layout-demo/modifier` (never in LayoutDoc/undo; Reset all restores Alt;
  the main window updates immediately; pop-out window/tab
  mounts read localStorage and listen to `storage`; a newly opened PiP reads
  the current value, live-syncing an already open PiP is a known boundary).
  Demo JSON exports include top-level `modifierKey` and full effective
  `shortcuts`; imports apply them and sync both localStorage keys. The Photoshop-style Layers panel (`layersPanel.ts`, `#layers.layers-panel`
  inside `#stage` as a sibling of `#layout`/`.nl-root`, z-index 3000 above
  canvas/window layers and `#window-dock` 2500, not moved by the camera, hidden
  in document/print and toggleable via `Alt+Shift+L` or the root settings Layers
  button — there is no toolbar layers button) lists layers top-first from
  reversed `doc.layers` with a runtime `selectedLayerId` separate from active;
  rows provide visibility eye, pointer-through lock, geometry-thumbnail blocks
  (up to 12 percent-positioned pane boxes, no DOM clone), name button/inline
  rename, z/active/hidden/through/detached/window/minimized/maximized/opacity
  badges (`data-window`/`data-window-state` on window rows); the properties
  strip previews opacity live on the layer DOM and commits one command on
  change, with slider/number/%/100% reset and invalid/clamped handling; the
  footer has New (empty root pipe with unique ids, `niri N` label, world at live
  bbox right +64, topmost active + reveal), Duplicate (deep-copied tree with
  fresh ids, preserved traits/fields/world/deep-copied `window`/`<name> copy`,
  no detached flag, inserted above source), Delete (guards last interactive
  layer and detached layers with an open surface), and Fit (`fitCamera`).
  Activating a minimized window row batches `setLayerWindowState normal` +
  `focusLayer`, then reveals/focuses it; `surfaceInfo` only inspects external
  pop-out surface records. The panel header `.layer-panel-head` uses the
  unified pane-style title bar (`.nl-pane-header` / `.nl-pane-title` /
  `.nl-pane-header-actions` / `.pane-close-btn`, mirroring pane header height,
  surface, text, border, typography tokens and bottom/top/left/right rail
  sync); `#layers` and the header carry `data-no-drag="true"` +
  `draggable="false"` and dragging the title bar only moves the floating HUD
  (`setFrame`), never starting layout pointer/native DnD or dropping into any
  pipe/pane. Bottom handles `[data-layer-resize="se"|"sw"]` resize it, frames
  clamp inside the stage (margin 8, minimum 260×220, shrink for small stages)
  and re-clamp on stage resize; the frame persists in host localStorage
  `niri-layout-demo/layers-panel` (runtime chrome only — never doc/JSON/undo).
  A compact `[data-layers-search]` box drives the same lazy/paginated/cancellable
  async tree engine (`global-layers` scope via `collectLazyTreePage` /
  shared `mountLayerManager` + `createLayerManagerDataSource(getDoc, {kind:"global"})`
  matching the pipe-scoped settings layers tab via `{kind:"pipe", pipeId}`): every layer row has a lazy
  `[data-layer-tree-toggle]` chevron that expands its root `Pipe`/`StackNode`
  recursively through nested pipes, panes, stacks, stack items and pane overlay
  stacks (`--layer-depth` indentation), pipe/pane rows offer Open/close (and a
  `.nl-pipe-settings-open-pipe` text gear `⚙︎` on pipes), stack/stack-item rows offer
  eye/lock/follow/opacity/expand controls, and `hasMore` renders a
  `[data-layers-tree-more]` Load more button that grows the page limit.
  Pointer-events row drag (no HTML5 DnD; insertion lines; auto-scroll) and
  Alt+ArrowUp/Down reorder emit single `moveLayer` commands;
  Eye/Lock/Opacity/Rename/New/Duplicate/Delete/Reorder all commit core commands
  as one undo step. Keyboard/ARIA: roving tabindex, Arrow/Home/End, Enter/Space
  activate an interactive live layer (or restore a minimized window),
  F2/double-click rename, Delete/Backspace, Ctrl/Cmd+D duplicate,
  Ctrl/Cmd+Shift+N new, Alt+ArrowUp/Down reorder, Esc cancels or closes; panel
  keydown stops propagation and demo capture ignores panel-originated actions
  except `layers`, while pointer/mod/canvas handlers ignore `.layers-panel`;
  open focuses the selected row, close restores prior focus, selection/scroll
  survive sync/history updates, and `refreshFromHistory` never steals panel
  focus; narrow/touch layouts, theme/density/OKLCH layout tokens, reduced motion
  and document/print hiding are covered. The panel replaces the old
  z-stack/overlay toggle UI; `Alt+Shift+L` is the panel shortcut and `Alt+L`
  still toggles the demo overlay layer.
  Help opens as an independent manual top-layer popover (works above
  `fullPage`), making `#app` inert; closing removes the popover attribute and
  restores the prior focus. Demo mocks, built-in shell and settings
  keys/history/import/preferences use layout/ui density font tokens so
  typography follows `data-density`.
- Copy/Export JSON produces a pure `LayoutDoc` (including `doc.ui`, pipe trait
  `dragBackend`, window layers with `window`/`world` states and their pane
  trees) plus top-level `modifierKey` (Alt/Control/Meta always emitted) and
  `shortcuts` (full effective `Record<actionId, string[]>` including defaults,
  overrides and cleared empty arrays in stable definition order); there is no
  top-level `preferences` or `floating` envelope. `layoutJson()`,
  `docForStorage()` and `serialize(docForStorage())` stay pure LayoutDoc
  (`docForStorage()` restores open pop-out carriers out of the stored copy).
  Layer `name`/`opacity`/`pointerEvents`/`world`/`window` round-trip with the
  document; `filterDocForLayer` slices strip the canvas/through/opacity/window
  presentation fields while keeping `name`. Import first checks that at least
  one layer resolves to a pipe root, then destructures `shortcuts`/
  `modifierKey` and passes the rest through `validate`/`repair`; legacy
  top-level `preferences` are ignored (no migration), legacy top-level
  `floating` is reported as an error and not migrated (window state lives only
  in `layers`), and the imported doc's `ui` (or defaults) becomes active.
  `reattachDetachedLayers` reattaches non-window detached layers on
  boot/import/reset/scenario. `shortcuts` as a plain object replaces all known
  actions once (`replaceAll`: string arrays are normalized/filtered, empty array
  clears, missing/non-array resets to default, unknown ids ignored); a
  non-object field records an import error and keeps current shortcuts; a
  missing field keeps current shortcuts. Valid `modifierKey` applies via host
  preference (persisting localStorage); invalid values record an import error
  and keep the current value; a missing field keeps current. Imports also
  refresh the empty hint/Keys panel and sync `niri-layout-demo/shortcuts` and
  `niri-layout-demo/modifier`. Language stays in its independent host key and
  never round-trips through JSON; `dragBackend` and window layers round-trip
  with the document. Reset and scenario switching preserve current `ui` via
  `preserveUiPreferences`; redo of a `resetLayout` entry also keeps current
  `ui`. Import UI buttons are `Load` and `Export & Copy` (fills the textarea and
  copies the JSON). Runtime pop-out carrier layers and transient sizes are
  excluded from exported/stored documents by `docForStorage`; window layers are
  ordinary doc layers and always stay in place.
- Demo host code is split by responsibility: `main.ts` orchestrates,
  `actionTarget.ts` routes shortcuts/focus, `branchTransfer.ts` plans
  detach/dock and `shouldAutoCloseCarrier`, `windowLayer.ts` owns pure window
  placement helpers (`windowLayerPlacement`/`withWindowLayerPlacement`),
  `popout.ts` is the pop-out page, `demoHooks.ts` owns pane hooks (including
  window title-bar controls driven by `PaneRenderContext.layer.window`),
  `demoHistory.ts` is the single-layout history wrapper, `dragBackend.ts` owns
  the pure preference cycle and environment helper re-exports (the preference
  itself lives in `LayoutDoc.dragBackend`, with no localStorage), `modifier.ts`
  owns the host-only Mod+ modifier storage/preference helpers, and
  `layersPanel.ts` creates the global `LayerManagerDataSource`, mounts the
  shared `@niri-layout/dom` `mountLayerManager` component and re-exports pure
  planning/frame helpers. TUI shares `overlays/layer-manager.ts` backed by the
  same core data source for rows/search/pagination/actions across settings and
  the global HUD. New demo layers are placed to the right of the live layer
  bbox (+64px); `focusLayer` and `toggleOverlay` call `revealLayer`, and the
  panel Fit button calls `fitCamera`. `syncEmptyHint` relocates `#empty-hint`
  into the live workbench (non-window/non-detached) layer DOM only while that
  root has no children. Window layers are created by `toggleFloatingNode`/
  `floatNodeFromLayout` (`planBranchDetach` + placement) and docked by
  `dockFloatingLayer` (`planBranchRestore`, runtime session origins
  `floatingLayoutOrigins`); the `#window-dock` HUD in `#stage` lists
  non-detached minimized windows for focus/restore.
- Svelte 5 hosts use the existing `createHistory` + `mountLayout` /
  `createPaneTypeRegistry` + serialize/deserialize/validate/repair APIs; real
  consumer verification lives in [`svelte-integration.md`](./svelte-integration.md)
  and requires no additional public API.
- Pop-outs: `openSurface`/`mountPopoutPage` support PiP (same-realm mount in
  Document PiP, no serialization), window and tab (separate JS heap pages mount
  one filtered layer (slice strips `visible`/`detached`/`world`/`opacity`/
  `pointerEvents`/`window`, keeps `name`, forces `ui.fullPage` off); `BroadcastChannel`
  carries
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
  active pane); `dragOutPopout="none"` keeps the popup's fallback. Window/tab
  pop-out pages read the host Mod+ modifier preference from localStorage and
  follow `storage` events; a newly opened PiP inherits the current mount
  options, while hot-syncing an already-open PiP remains a known boundary.
  Empty carriers with resolved `autoCloseEmpty=true` are auto-closed: the demo
  pre-simulates the batch, appends `removeLayer` for each emptied pop-out
  carrier, and closes the popup record without restoring the branch (single
  undo step); `false` leaves the empty popup open for adding content. Closing
  restores surviving branch nodes to their original source slot/size and
  removes temporary in-doc carrier layers; `reattachDetachedLayers` reattaches
  non-window detached layers on boot/import/reset/scenario. Window layers are
  never pop-out carriers and stay in the main document across reload/import.

## 6. Unified window layers & HUD

- **Why unified**: the old dual-document floating overlay was removed (已移除旧
  FloatingDoc / 独立 floating 覆盖层). Keeping windows in a second document
  split screen coordinates/lenses, z-order, focus, undo, persistence and reload
  restoration across two stores; making `window` a first-class `Layer` field
  gives one document, one history and one geometry/DOM pipeline. `Layer.window`
  is optional: omitted = full-viewport canvas layer; present = window layer
  with positive finite `width`/`height` and optional `state` (`"minimized"` |
  `"maximized"`; omitted = normal). `Layer.world` positions it on the canvas;
  `doc.layers` order is z. Validation/repair/serialization enforce the strict
  plain-object shape, normalize normal state away, and default other layer
  fields away. `window` is not part of branch payloads (branch snapshots carry
  only pane/pipe subtrees and traits, not layers/globals/UI); window layers are
  document-level copies, not branch snapshots.
- **Invariants & helpers**: `resolveLayerWindow` returns a fresh copy or
  `null`; `isLayerWindow`, `isLayerWindowMinimized`, `isLayerWindowMaximized`
  check shape/state. `isLayerLive` = `visible !== false && !detached &&
  !minimized`; `isLayerInteractive` = live and `pointerEvents !== "none"`.
  `activeLayerId` must always name an interactive live layer; documents retain
  at least one. `ensureInteractiveLiveLayer` (construction/repair) clears
  pointer-through on the topmost live layer when all are locked, and when no
  layer is live/visible/interactive it restores the topmost layer (removing
  visible/detached/pointerEvents and turning a minimized window back to normal
  while preserving `width`/`height`). Locking/hiding/detaching/minimizing/
  removing the last interactive live layer is rejected. Hiding or locking the
  active layer falls back to the topmost interactive live layer; showing/
  unlocking/minimizing another layer does not steal focus. `focusLayer` and
  relative layer actions skip hidden/detached/pointer-through/minimized layers;
  `focusPane` may update the owning layer's `activePaneId` even for
  non-interactive layers but never points `activeLayerId` at them.
  `insertLayer` validates/normalizes `window`; a visible interactive insert
  becomes active, while hidden/through/minimized inserts leave the current
  active untouched.
- **Commands**: `setLayerWindow { layerId, window: LayerWindow | null }`
  (null clears back to canvas; normalized; validates the interactive-live
  invariant; no-op same reference), `setLayerWindowState { layerId, state:
  "normal" | "minimized" | "maximized" }` (requires an existing valid window;
  normal removes `state`; validates the same invariant; active fallback when a
  minimized active layer loses interactivity; no-op same reference). Both are
  undoable/validated/described; invalid/no-op reducer calls return the same doc
  reference. `ViewLayer.window` exposes a resolved copy (or null).
  `filterDocForLayer` deletes `window` along with `world`/`opacity`/
  `pointerEvents`/`visible`/`detached` so pop-out/PiP slices always render
  interactive at the local origin; name/globals/ui survive with
  `ui.fullPage=false`.
- **Geometry/DOM**: `canvasFrameForLayer` gives canvas layers world+viewport,
  normal windows world+window size, maximized windows `(0,0,vw,vh)`.
  `canvasBounds` unions live frames (pointer-through included, hidden/detached/
  minimized excluded). DOM renders window layers inside `.nl-canvas > .nl-layer`
  (not a separate overlay): `.is-window[data-layer-window="true"]
  [data-window-state="normal"|"minimized"|"maximized"]`; window root pipe always
  gets a strip (`forceStrip` in geometry, resolved `stripPosition` respected)
  even with singleton/vertical/tabs roots. Minimized windows keep DOM/iframe/
  editor/scroll state but are `data-layer-minimized="true"`/`.is-layer-minimized`,
  `inert`, `aria-hidden`, hidden and pointer-transparent; they are not live/
  interactive and do not enter `canvasBounds`. Maximized windows use the
  viewport world frame and DOM pinning (`left/top = camera`, viewport size) so
  they visually fill the viewport while `.nl-canvas` translates by `-camera`.
  Normal interactive windows expose `.nl-window-resize[data-window-resize="e"|
  "s"|"se"]` (CSS hidden for maximized/minimized/non-window layers) and use the
  root strip blank area as a drag bar: pointer drag skips buttons/tabs/labels/
  add/no-drag controls, focuses a non-active layer first, tracks `world` with
  root `data-window-drag="true"`, restores styles on cancel/lost capture/blur/
  exclusive/document, and commits one `setLayerWorld` on release (rounded,
  no commit if unchanged). Resize drag is pointer-capture based, only for normal
  interactive windows, clamps to 160×120, previews `width`/`height`/track size,
  restores on cancel, and commits one `setLayerWindow { width, height }` when
  changed. Neither gesture triggers strip swipe. `PaneRenderContext` includes
  `layerId` and the owning `layer`; pane chrome/actions rebuild when the pane
  or layer identity/name/window-state key changes. Document/print projection
  resets window frames/styles (static flow, borders/background transparent,
  handles hidden, minimized hidden, maximized geometry flattened). Layer slices
  strip `window`; background slot remains host-owned.
- **Window layer vs detached pop-out**: window layers are normal layers in the
  main `LayoutDoc` (`detached` omitted), follow `doc.layers` z/active/focus/
  shortcuts, are always rendered by the main `mountLayout`, persist in storage/
  JSON/undo and can be minimized/maximized/restored/docked/closed by core/
  demo commands. Detached pop-out carriers keep `detached:true`, are excluded
  from the main DOM, mounted by `openSurface`/`mountPopoutPage` (PiP same
  realm; window/tab via BroadcastChannel command batches + single-layer
  snapshots), and only those carriers use the `autoCloseEmpty` auto-close rule.
  Dragging inside/out of a window layer in the canvas is layout interaction;
  `dragOutPopout` still applies when dragging a branch out of the layout root.
  `reattachDetachedLayers` on boot/import/reset/scenario reattaches non-window
  detached layers (external pop-out residue), leaving window layers intact;
  `docForStorage()` restores open pop-out carriers out of the serialized/stored
  copy first.
- **Demo integration**: `Alt+V` (Keys action `toggleFloating`, rebindable;
  English label "Float / unfloat", Chinese "浮动 / 停靠") / `toggleFloating`
  floats the active pane (or a specified pane/pipe via
  `window.__niriDemo.toggleFloating(nodeId)`) into a new carrier layer with
  `window` placement and no `detached` flag, or docks the active/window layer
  when it is already a window layer. `windowLayer.ts` pure helpers
  `windowLayerPlacement(bounds, camera)` / `withWindowLayerPlacement(commands,
  bounds, camera)` convert viewport-space bounds into `window:{width,height}`
  and `world = camera + bounds` (world omitted at 0,0, dimensions rounded,
  non-finite fallbacks), mapping only `insertLayer` commands.
  `floatNodeFromLayout` uses `planBranchDetach` (`keepSourcePipe` preserves the
  source slot, carrier root inherits resolved `autoCloseEmpty` storing only
  `false`), applies placement, commits one history batch, records the runtime
  `BranchOrigin` in session-only `floatingLayoutOrigins`, and focuses the branch
  pane. `dockFloatingLayer` uses `planBranchRestore` with `carrierLayerId` and
  `fallbackToLiveLayer: true` (origin missing/invalid after reload/import falls
  back to the active/fallback live layer root; same-axis `size`/numeric
  `crossSize` restore, cross-axis/CSS-length values cannot be written back),
  removes the carrier and updates history in one step; `closeWindowLayer` uses
  `removeLayer` while respecting the last-interactive invariant. Window-layer
  panes render title-bar controls from `demoHooks.ts` when
  `context.layer.window` exists: `.pane-window-action[data-window-action=
  "minimize"|"maximize"|"dock"|"close"][data-layer-id]`; maximize toggles
  normal↔maximized and shows restore icon/label/aria while maximized; minimize
  emits `setLayerWindowState minimized`; dock/close call the planners.
  `#window-dock.window-dock` is a `#stage` HUD (sibling of `#layout`, outside
  `.nl-canvas`, not camera-transformed, z-index 2500, below `#layers` 3000,
  hidden in document/print) listing non-detached minimized window layers as
  `.window-dock-btn[data-window-restore]`; clicking restores normal and focuses/
  reveals the layer (batch), hidden when no minimized windows. `#layers.layers-panel`
  is likewise a `#stage` HUD outside `.nl-root` (z-index 3000, not transformed,
  document/print hidden), opened by `Alt+Shift+L` or the root settings Layers
  button; `.layer-panel-head` (unified pane-style title bar, `data-no-drag` +
  `draggable="false"`, drag-only HUD move) drags the panel,
  `[data-layer-resize="se"|"sw"]` resizes it, frames clamp in stage coordinates
  (margin 8, min 260×220, shrink for small stages), and persist to host
  localStorage `niri-layout-demo/layers-panel` (never doc/JSON/undo); the layer
  tree is lazy/paginated/async-searchable across every layer. Rows expose
  window/minimized/maximized badges via `LayerRowState.window/minimized/
  maximized`; duplicate deep-copies `window`; minimized-row activation first
  restores normal then focuses/reveals; `surfaceInfo` queries only external
  pop-out surface records. `#empty-hint` is mounted into the live workbench
  layer DOM (`LAYER_WORKBENCH` or first non-window/non-detached layer) only when
  that layer's root has no children; if the active layer is a window layer the
  hint still lives below it and clicks on non-window blank space still create a
  pane. The toolbar has no layer-toggle group; only the single `popout`
  (`Alt+Shift+V`) action remains for detached surfaces.
- **Persistence/JSON**: `docForStorage()`/`layoutJson()`/`serialize(doc)` emit
  pure LayoutDoc containing full layers (window/world/state and pane trees),
  so window positions/sizes/minimize/maximize and inner layouts reload
  automatically from `niri-layout-demo/v0.1.0`; there is no separate window
  storage key or JSON field. Demo `exportJson()` adds only top-level
  `modifierKey` and full `shortcuts` map (no `preferences`, no `floating`).
  Import destructures `shortcuts`/`modifierKey`, validates/repairs the layout
  (legacy top-level `preferences` ignored; legacy top-level `floating` reported
  as an error and not migrated), reattaches non-window detached layers, and
  applies shortcuts/modifier preferences to localStorage. `window.__niriDemo`
  exposes `{ handle, history, doc(), serialize(), layoutJson(), runAction(),
  toggleFloating(nodeId?), surface(), scenario(), dragBackend(),
  dragBackendPreference(), dragBackendDefault(), setDragBackend(mode),
  presentation(), setPresentation(mode) }`; legacy independent-window document/
  overlay hooks are gone.
- **HUD vs scene layers**: `.nl-canvas > .nl-layer` (including window layers)
  lives in the camera-translated scene and follows `doc.layers` z order; window
  layers' resize handles and root-strip drag bar are scene affordances.
  `#window-dock` and `#layers` are fixed stage chrome positioned outside
  `.nl-canvas`, never camera-translated and never stored in `LayoutDoc` (only
  the panel frame localStorage is host chrome); `#layers` sits above
  `#window-dock`, both hidden in document/print, and `#empty-hint` belongs to
  the workbench layer DOM below window layers. This split keeps scene layers
  document-owned/undoable while task-manager-like HUD stays host-owned.

## 7. Testing / repository conventions

- `bun run typecheck` compiles all packages strict; `bun run test` runs core,
  DOM, i18n, shell packages and demo tests; `bun run demo:build` builds all
  packages plus Vite; `bun run e2e` runs Playwright against preview :4173;
  `bun run perf` drives `packages/demo/perf.html`.
- Current verification baseline: **898 unit tests / 77 test files**; **261 e2e tests / 23 spec files** (including `core/test/{move,stack,meta}.test.ts`, `dom/test/{move,stack,meta}.test.ts`, `demo/test/{extraPanes,metaLayers}.test.ts`). Core properties: random
  docs/commands must preserve id uniqueness, acyclic trees, pane uniqueness,
  valid active focus, non-overlapping geometry and serialize→repair stability.
  Pure reducer commands return the same doc reference on invalid/no-op input.
  Runtime `scroll` is separated from undo history.
- DOM/fixture tests cover settings runtime state (`settings-state.test.ts`), UI
  preference schema/neutral history (`ui-preferences.test.ts`), layer model
  fields/window fields/helpers/validation/repair/commands/view/branch (`layer-model.test.ts`),
  canvas bounds/camera/frames including window/maximized/minimized (`canvas.test.ts`),
  modifier gestures/canvas runtime bridge/window-layer DOM frames, drag/resize/
  min-size/cancel/projection (`modifier-canvas.test.ts`), shell layer primitives
  (`layer-primitives.test.ts`), model extensions
  (`model-extensions.test.ts`: `autoCloseEmpty` inheritance/validation/geometry/
  branch payload, inherited `dragBackend` trait default/undo/serialization,
  CSS string gaps + `resolveGapPx`, lazy tree/pagination/search in
  `tree.test.ts`), branch serialize/validate/remap/import
  (`branch.test.ts`), drag backend doc/resolve options, origin strict
  serialize/parse, `onExternalDrop` origin/return-true fallback copy and runtime
  switching/environment default selection (`dnd.test.ts` / `environment.test.ts`),
  print presentation transitions (`mount-print.test.ts`), shared drag preview
  scene/build/token/scrub/detach and pointer/native presenter lifecycle
  (`drag-preview.test.ts`), demo branch transfer plans including carrier
  `autoCloseEmpty` inheritance (`branchTransfer.test.ts`), demo window placement/
  float-dock plans (`windowLayer.test.ts`), single-layout history UI neutrality
  (`demoHistory.test.ts`), and layer-slice `ui` preservation with forced
  `fullPage:false` (`dom-surface.test.ts`). Demo unit coverage includes
  pipe `dragBackend` defaults/effective resolution/undo and environment
  fallback without localStorage (`dragBackend.test.ts`), shortcut manager
  `exportKeys`/`replaceAll`/`parseShortcutSettings` full-map import/export and
  storage roundtrip (`shortcuts.test.ts`), Mod+ modifier storage helpers
  (`modifier.test.ts`), and layers panel pure helpers/HUD frame persistence/
  window-row states/window duplication/styles (`layersPanel.test.ts`).
- DOM e2e covers arbitrary pane focus, X-zone drag semantics, edge mouse/touch
  long-press/double-click, corner resize, four strip positions, infinite-canvas
  stage/bounds/Alt+middle pan/clamp/fit/reveal/guards (`canvas.spec.ts`),
  Mod+ modifier row selection/filtering/persistence/wheel/drag/relative resize/guards/pop-out
  storage sync (`modifier.spec.ts`), Photoshop-style layers panel
  open/focus/selection-vs-active/pointer-through/opacity/rename/CRUD/keyboard/
  reorder/isolation/responsive (`layers-panel.spec.ts`), settings embed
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
  window layers (Alt+V creation/docking with world/window/no detached, root
  strip drag, e/s/se resize with 160×120 clamp/cancel, minimize/maximize/
  restore/dock/close header controls, `#window-dock` restore, layer persistence
  through reload/import, single-step undo/redo, workbench empty hint placement,
  document/print window reset), native DnD doc preference cycle +
  custom `setDragImage` `.nl-drag-ghost` (label/element via
  `doc.ui.dragPreview`, transient DOM cleanup, disabled in document mode) + real
  drag + cross-window copy + invalid payload/origin rejection + iframe shield +
  pop-out import id avoidance, native drag-out to in-page root chrome
  (immediate cue, PiP/window drop, Escape cancel, pop-out failure wrap fallback),
  pop-out→main move (origin MIME/match, preserved ids, restored same-axis
  size/numeric crossSize, one undo with the known orphan-carrier limitation),
  autoCloseEmpty false keeping an empty popup vs default true closing it and
  removing the carrier, and real out-of-browser-window dragend pop-out
  (`native-dnd.spec.ts`), environment defaults + doc preference cycle/undo/JSON/
  no-localStorage/legacy-key-unused override/clear fallback plus Chromium-mobile
  issue links (`drag-backend-default.spec.ts`; the default Playwright project
  uses an Android Chrome UA so existing pointer regressions stay stable, while
  desktop Chrome/Android Firefox cases create explicit-UA contexts), doc
  `dragBackend`/window layers following updates across mounts
  (`workbench.spec.ts`),
  fullPage/Help top-layer/document preview/print projection with preserved
  DOM/state, inert/native-drag disable-restore, multi-page PDF,
  beforeprint/afterprint automatic document switching + restore, fullPage popover
  suspension and manual-document preservation (`viewport-print.spec.ts`), and
  immediate flush updates (`chrome.spec.ts`); slice `ui.fullPage:false`,
  `reservedIds` remapping and inert restoration are also covered by core/dom
  unit tests.
- Keep generated build output out of git (`dist/`/stray `src/*.js|d.ts|map`);
  package manifests stay at version `0.1.0` until a deliberate release window.


## TUI 交互控制器与 Shell 子路径（Stage B2 / T2）

- `packages/tui/src/controller.ts`：`mountTuiLayout(TuiMountOptions)` 仅依赖 core/i18n/自身渲染与纯叠层，零 DOM/Node/计时器全局（时间由 `now?: () => number` 注入）。能力分级 `capabilities.pointer: "none" | "click" | "full"`：full 支持 pane/pipe 拖拽（移动/换位/wrap/group，遵守 `Pipe.ungroupable:false`）、flow/cross splitter 拖拽（flow push 发 `resizeNodes`、split 发 `resizePair`，cross 发 `resizeNodes [{crossSize}]`；双击 flow 切换 `100% ↔ fit`）、窗口层 strip 拖动世界坐标、`e/s/se` 缩放（最小 160×120）、`Alt+中键` 画布/联动图层移动（非联动时 `panCanvasCamera`，联动时 `planElementsMove` 批量 `setLayerWorld`）；click-only 支持全部单击动作、splitter ±60px nudge 与两步 pick→drop（边缘插入/wrap、中心 group）。键盘覆盖 core `resolveLayoutKey`/`planLayoutAction`、独占输入 `Ctrl+Shift+Enter`、`resolveInputPriority` 门控、`closeable:false`/`ungroupable:false` 保护、裁切/权限/切页/帮助/设置/图层快捷键。`controls` 暴露相机（clamp/canvasBounds/fit/reveal/pan）、moveElements、moveLinkedLayers、fillMode（runtime 预览不改文档）、主题/密度/i18n/独占/修饰键/showHidden/pick/toast；`overlays` 暴露设置/图层/帮助开关与状态快照。指针 move 的拖拽/缩放/图层 HUD 标题拖动预览经 `renderPreview()` 渲染：当宿主未注册 `onRender` 时不推进 `previousGrid` 差量基线，使外层显式 `render()`（如 ANSI CLI）仍携带 dirty rows 显示 crosshair/尺寸 pill/HUD 移动。
- `packages/tui/src/overlays/`：`chrome.ts`（窗口 Dock `[ ❐ name ]`、空布局提示、toast）、`help.ts`（i18n 帮助模态与快捷键列表，键盘/滚轮滚动）、`settings.ts`（`SettingsOverlayState`；tabs/preferences/history/keys/import 五页，preferences 为单一扁平 17 项可继承 pipe traits 列表（含 `fillMinLength` + Equalize 复位，无 Global/hdr-traits 分区标题）+ 宿主 preferences 循环 + history jump + shortcut 捕获重绑/过滤/重置 + import JSON 预览/编辑/应用；键盘与 overlay hit 指针）、`layers.ts`（`LayersOverlayState`；自上而下图层树、StackNode 递归展开/折叠、每行显隐/锁/跟随/联动/透明度与窗口徽标、底部新建/复制/删除/上下移/分组/解组/适应/显示隐藏/同步隐藏、inline rename、最小化窗口行激活恢复 normal + focus + reveal）。
- `packages/tui/src/shell/index.ts`（`@niri-layout/tui/shell`）：基于 `@niri-layout/shell` 的 `createShellSession`/`searchLauncherItems`/`getShellCompletions`/`entriesToText`；launcher 模式实时模糊搜索动作/窗格类型/文档 pane/pipe/layer 并 Enter/点击执行；repl 模式行编辑、历史、Tab 补全弹窗（键盘/点击接受）、Enter 智能运行 / Ctrl+Enter 强制运行、Ctrl+K 清空、滚轮/PageUp/PageDown 输出滚动；`Ctrl+Space`/模式 tab 切换；`renderPaneLines` 直接挂 shell pane，`renderOverlay` 绘制居中 rofi/krunner 风格弹层与完成弹窗；主入口 `@niri-layout/tui` 不 import 该子路径。
- `packages/demo/src/tui/`：共享宿主无关 demo `createTuiDemo`（chat-like mock panes、scenario/theme/density/locale、Settings/Layers/Help/Launcher、交互 JS shell、点击模式 pick→drop、导出/导入、快捷键与修饰键 runtime 状态），供 `bun run tui`（`cli.ts`，唯一接触 TTY/process 的模块）与 Fresh 插件复用。

## polyterm-js 上游基元与 Fresh 宿主适配（Stage C2；已抽离至 `../polyterm-js`）

- 独立 sibling 仓库 [`../polyterm-js`](../../polyterm-js/)（无 scope 包 `polyterm-js`，不再位于本仓）：零 `@niri-layout/*` 与第三方运行时依赖；3 运行时核心（Browser/xterm.js、Node/Bun、QuickJS）+ 隔离子路径 `. / ansi / image / input / gestures / node / xterm / fresh`。`@niri-layout/tui` 与 `@niri-layout/demo` 通过 `"polyterm-js": "link:polyterm-js"` 依赖并转发宽度/颜色/CellGrid/TuiFrame/泛型事件类型与 ANSI/input/node 适配（`src/ansi/index.ts`）；在 `../polyterm-js` 运行一次 `bun link`，本仓 `tsconfig.base.json` 的 `customConditions: ["source"]` 与 `fresh:build` 的 `--conditions=source` 命中其 `"source"` export condition，直接消费 `../polyterm-js/src/*.ts`，无需预构建 `dist/`。主入口不 import `polyterm-js/node` 或触达 Node/DOM/计时器全局。原 `@niri-layout/fresh` 已移除并并入 `polyterm-js/fresh`（`../polyterm-js/src/adapters/fresh/`）。`frame.ts` 把 `TuiFrame` 转为 Fresh `TextPropertyEntry[]`（逐 run 样式 + 显式 `\n` 条目）并保持 `lineTexts` 平铺；`utf8ByteOffsetToDisplayCol` 在纯 JS 中计算 UTF-8 字节偏移→终端显示列（处理 CJK/宽字符/emoji/越界 clamp）。`input.ts` 解析 Fresh 修饰键与键位映射（`DEFAULT_FRESH_MODE_BINDINGS` 覆盖导航/Alt+动作/可打印 ASCII/F1/Esc 等），`freshKeySpec` 将逻辑键位转为 Fresh 0.5.13 实际接受的紧凑 chord 语法（`A-`/`C-`/`S-`/`M-` 前缀与 `Minus`/`Plus`/`Equal`/`Space`/`Enter`/`Esc` 等键名，`mount.ts` 注册前按规范化键符去重，避免 verbose `Alt+…` 键位解析失败警告），把 `mouse_click`（兼容 `buffer_id`/`buffer_row`/`buffer_col` 与 `row`/`column` 字段、双击阈值）和 `mouse_scroll`（delta/direction/修饰键）转为 `@niri-layout/tui` 事件。`mount.ts` 的 `mountTuiInFresh` 注册 mode 键位与事件 handler，创建只读/禁编辑/无行号/无光标虚拟缓冲，初始 clamp `minCols=40`/`minRows=12`（默认 `120×36`），同步 `setVirtualBufferContent`，处理 `resize`、`buffer_closed`（仅匹配 bufferId）、异步 `dispatchEvent` settle 后重绘、关闭后停止写入并取消 `editor.on` 监听；`onClose` 在清理时回调。
- `packages/demo/src/fresh/index.ts`：`registerNiriFreshPlugin(editor, registerHandler, defaults?)` 通过 `mountTuiInFresh` 创建 `*niri-layout*` / 模式 `niri-layout-demo` / handlerPrefix `niri_layout_demo` 会话；`createApp` 使用 `createTuiDemo` 的 `capabilities:{pointer:"click",wheelModifiers:false,truecolor:true}`、`onToast→editor.setStatus`、`onQuit→session.destroy()`（关闭虚拟缓冲）。注册 4 个命令：Open Demo（默认场景或配置场景）、Open Demo (Blender)、Toggle Language（en_US↔zh_CN）、Cycle Theme（day→night→warm）；单一 live 会话复用时 `showBuffer` + 按需 `switchScenario` + `refresh`，关闭后重建；打开前清理同名遗留虚拟缓冲，带 `opening` 重入保护，所有 promise 内部捕获避免 QuickJS 未处理拒绝；`getActiveBufferId` 不匹配当前会话时语言/主题命令 no-op。默认 `scenario=code-graph`、`locale=en_US`、`theme=night`。
- `packages/demo/src/fresh/plugin.ts`：IIFE 入口仅读取 Fresh 注入的 `getEditor`/`registerHandler`（`typeof` 守卫）及可选 `NIRI_LAYOUT_FRESH_SCENARIO`/`NIRI_LAYOUT_FRESH_LANG`/`NIRI_LAYOUT_FRESH_THEME` 全局，规范化后调用 `registerNiriFreshPlugin`；不触碰 Node/DOM/计时器全局。`bun run fresh:build` 输出 `packages/demo/dist-fresh/niri-layout.js`（当前约 1.33 MB，未 minify），`.gitignore` 忽略 `dist-fresh/`。
- polyterm-js 独立测试（`../polyterm-js/test/{primitives,input,adapters,gestures,image,sandbox}.test.ts`，67 tests）覆盖宽度/颜色/CellGrid/ANSI/图像/输入/手势、Node/xterm/Fresh 适配与 QuickJS 零全局沙箱边界（含帧/样式转换、UTF-8 列换算、输入翻译、mount 生命周期/事件/边界）；`packages/demo/test/freshDemo.test.ts` 覆盖 `registerNiriFreshPlugin` 全部命令、场景切换、工具栏/设置/图层/帮助/launcher 点击、Pick→Drop、zh_CN CJK 字节列点击对齐、主题循环、退出清理与重开、IIFE 构建静态检查与最小 `new Function("getEditor","registerHandler", ...)` 沙箱执行、运行时配置全局，并在隔离 XDG/HOME 临时目录启动真实 `fresh 0.5.13`（PTY，无 fresh 二进制时 skip）：通过 `init.ts` 运行命令并回读 `getBufferText` 验证真实 QuickJS 加载与渲染，日志检查零插件 JS 错误；`packages/demo/e2e-tui/fresh.e2e.test.ts` + `freshHarness.ts` 进一步以 `@microsoft/tui-test` 驱动真实 Fresh PTY（120×38，隔离 XDG/HOME，无 fresh 二进制自动 skip），覆盖初始渲染、真实鼠标点击 Settings/Layers/展开懒树/+Pane/Theme、自定义模式 `Alt+S`/`Tab`/`Esc`/`Alt+Shift+L`/`Alt+V` 键盘导航及警告日志无键位解析失败。
