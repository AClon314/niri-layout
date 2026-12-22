# niri-layout

在线 Demo：<https://AClon314.github.io/niri-layout/>

`niri-layout` 是一个 **niri / Dockview 风格的空间布局引擎**：无头 core + 原生 DOM adapter。
它用「图层（Layer）→ 管道（Pipe = 标签组 + 滚动隧道）→ 窗格（Pane）」描述可滚动的平铺工作区，
支持标签组嵌套、拖拽重组、弹出窗口、主题/密度、快捷键与宿主定制；不绑定框架，也不接管原生滚动。

```text
Layer (z 栈；每层一个 niri 实例，可独立弹窗 PiP / 独立窗口 / 新标签)
  └─ Pipe (flowAxis x|y；scroll 堆叠滚动 或 tabs 仅显示当前 tab)
       ├─ Pane（叶子窗格）
       └─ Pipe（嵌套标签组）
```

## 安装与构建

当前仓库版本为 **`0.1.0`**，尚未发布 npm；推荐在 monorepo 中通过 workspace 引用：

- `packages/core` `@niri-layout/core`：零依赖、无 DOM 的模型/几何/命令/历史/视图投影。
- `packages/dom` `@niri-layout/dom`：原生 DOM 挂载与交互（仅依赖 core + 内部 i18n）。
- `packages/floating` `@niri-layout/floating`：可选页面内悬浮窗包（纯 `FloatingDoc`/几何/命令 + 独立 `/dom` 原生控制器；不依赖 core/dom，状态不进 `LayoutDoc`）。
- `packages/i18n` `@niri-layout/i18n`：纯 JSON 中文/英文词典与零依赖 helper。
- `packages/shell-web` `@niri-layout/shell-web`：可选 Web JS shell/编辑器宿主（零外部运行时依赖）。
- `packages/shell-codemirror` `@niri-layout/shell-codemirror`：唯一允许引用 CodeMirror 6 的可选适配层（peerDependencies，动态 import）。
- `packages/demo`：验收 demo（Vite + Playwright，不发布）。

```bash
bun install
bun run demo        # 本地试用，Vite 开发服务器
# 构建库用 bun run build；构建库和 demo 用 bun run demo:build
```

各包 `exports` 的 `bun`/`development` 条件指向 `src/`，`types/import/default` 指向 `dist/`；
Vite 开发直接消费 TS 源码，生产构建消费 `dist/`。

## 快速开始

**试用 demo**：按 `Alt+T` 新建窗格，拖动标题栏到另一窗格中央组成分组。按 `Alt+V` 悬浮当前窗格到页面内悬浮窗，再按一次停靠；按 `Alt+Shift+V` 按当前方式打开独立弹窗。点击条带上的 `niri` 打开根设置；`F1` 查看帮助。

**接入自己的页面**：先给容器一个高度，例如 `<div id="layout" style="height: 80vh"></div>`。宿主持有唯一的文档，交互和「+」都先写入同一份历史，再更新视图。Svelte 5 宿主可参考 [`docs/svelte-integration.md`](./docs/svelte-integration.md)（现有 API 即可接入真实 Svelte 组件，无需额外适配包）。

```ts
import {
  createHistory, createLayout, insertionCommands, nextId, planPaneInsertion,
} from "@niri-layout/core";
import { mountLayout } from "@niri-layout/dom";

const doc = createLayout({
  layers: [{
    id: "workbench",
    root: {
      kind: "pipe", id: "root", flowAxis: "x",
      children: [
        { kind: "pane", id: "graph", title: "调用图" },
        { kind: "pane", id: "source", title: "源码" },
      ],
    },
  }],
});

const history = createHistory(doc, { recordFocus: false });
const handle = mountLayout(document.querySelector<HTMLElement>("#layout")!, {
  doc: history.doc,
  hooks: {
    renderPane(pane, slot) {
      slot.textContent = pane.title ?? pane.id;
    },
  },
  callbacks: {
    onCommand(command) {
      if (history.apply(command)) handle.layout.update(history.doc);
    },
    onAddPane({ pipeId }) {
      const plan = planPaneInsertion(history.doc, { targetPipeId: pipeId });
      if (!plan) return;
      const commands = insertionCommands(plan, {
        kind: "pane", id: nextId("pane"), title: "新窗格",
      });
      if (history.applyBatch(commands)) handle.layout.update(history.doc);
    },
  },
});
```

`insertionCommands` 一次插入并激活新窗格。撤销时同样调用 `if (history.undo()) handle.layout.update(history.doc)`。卸载页面组件时调用 `handle.destroy()`。

## 模型与默认值

| 概念 | 说明 |
| --- | --- |
| **Layer** | z 栈中的独立 niri 实例：`rootId`、`activePaneId`、`visible?`（省略=true）、`detached?`。`layers` 数组顺序即 z（底→顶）；只有指向 live 层（`visible !== false && !detached`）的 `activeLayerId` 接收输入。隐藏层保留 DOM/状态但 `data-layer-hidden`、`inert`、`aria-hidden`、不可见且不命中；至少保留一个 live 层。无 `Layer.style`（视觉样式由 host/CSS 管理）。 |
| **FloatingDoc**（可选） | 独立于 `LayoutDoc` 的浮动窗口文档：`windows` 数组顺序即 z（底→顶）、`focusedId`；`FloatingWindow` 有 `id`、`title?`、`paneType?`、`paneRef?`、`bounds`（始终存 normal 恢复矩形）、`state?: "normal" \| "minimized" \| "maximized"`、`minSize?`、`resizable?`、`draggable?`、`workAreaId?`。焦点永远为 `null` 或非最小化窗口；关闭/最小化 focused 自动回退最顶层剩余窗口。 |
| **Pipe** | 同时是标签组与滚动隧道：`flowAxis: "x" \| "y"`，`flow: "scroll" \| "tabs"`，`label`（`pipeName`，默认 root `niri` / 嵌套 `Group N`），`color`，`children`。横向 root 永远显示 strip；非 root pipe 在 `children.length > 1` 时显示 strip。 |
| **Pane** | 叶子窗格：`title`、`paneType`（宿主自定义字符串）、`size`、`crossSize`、`minWidth`/`minHeight`。 |
| **Size** | `size` 沿父 pipe `flowAxis`：`number \| "fit" \| "fill"`；省略时使用父 pipe 的 `defaultLength`。`crossSize` 沿交叉轴：`number \| "fit" \| "fill" \| CSS 长度`（x 父默认 `100cqmin`，y 父默认 `"fill"`）。 |
| **Strip** | `stripPosition: "bottom" \| "top" \| "left" \| "right"`（默认 bottom）；strip 厚度与 `scrollPadding` 从盒中扣除后得到 `NodeBox.inner`。 |

**8 个可继承 Pipe traits**（省略继承父 pipe，显式覆盖，`null` 重置/默认）：

- `flow`（默认 `"scroll"`，`null` → 默认）
- `gap`（非负 number 或 CSS length token：`0`/`8px`/`50%`/`2cqmin`/`1vw` 等，或显式密度感知别名 `"var(--layout-gap)"`；`%` 相对 pipe inner flow extent，cqmin/cqmax 相对容器，vw/vh 相对 viewport，`var(--layout-gap)` 用 `LayoutOptions.gap`；默认 `null` → 根 `--layout-gap`（随 density 8/6/12px 变化）；`isGapValue`/`resolveGapPx`）
- `stripPosition`（`null` → `"bottom"`）
- `maxLength`（默认 `"100%"`，相对父 pipe 扣 strip+scrollPadding 后的 inner 长度；`null` = 无限制）
- `defaultLength`（root 横向默认 `"50%"`，纵向 pipe 自动默认 `"fit"`；支持 CSS 长度/`"fit"`/`"fill"`）
- `minLength`（默认 `null` 不限制最小；与 `maxLength` 同时生效时最小优先）
- `newPaneType`（默认 `"shell"`；驱动空布局点击、`Alt+T`、strip/settings `+`、shell 省略 kind 等默认新建入口）
- `autoCloseEmpty`（默认 `true`；独立弹窗 carrier layer 没有任何 pane/pipe（carrier 根 children 为空）且解析为 true 时自动关闭窗口并同批移除 carrier layer（单步 undo）；false 保持空独立窗口打开。`planBranchDetach` 将来源解析值带入 carrier root：pane 取 source parent pipe，pipe 取自身；仅 false 显式写入，默认 true 省略）

**全局文档字段（不继承、不能写在节点上；branch payload 同样拒绝全局字段）**：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `resizeMode` | `"extend"` | splitter 拖拽只改前一个节点；`"resize"` 同时改相邻两节点并保持总和。命令 `set-resize-mode`。 |
| `titleDoubleClick` | `"niri"` | 标题双击：`"niri"`（Full niri，root 回退原生全屏）、`"web"`（Web fill）、`"screen"`（原生全屏）。命令 `set-title-double-click`。 |
| `singleTabsBar` | `false` | `true` 时隐藏所有嵌套 group strip，只保留 root 唯一标签栏（递归分组树）；命令 `set-single-tabs-bar`。 |
| `doubleClickInterval` | `200` | 双击最大间隔 ms；命令 `set-double-click-interval`。 |
| `longPressDuration` | `500` | 长按触发时长 ms（鼠标/触摸/触控笔）；命令 `set-long-press-duration`。 |
| `dragOutPopout` | `"pip"` | 独立弹窗（拖出浏览器）方式：`"pip"`（默认，画中画）\| `"window"`（独立窗口）\| `"tab"`（新标签页）\| `"none"`（仅宿主内部禁用拖出弹窗；DOM 设置 radio 不提供，当前文档解析为 none 时只读展示）。命令 `set-drag-out-popout`。 |
| `dragBackend` | 省略 = `"auto"` | 全局拖拽后端偏好（不继承）：`"auto"`（按环境选择）\| `"pointer"`\| `"native"`。`"auto"` 保留环境默认：Chromium 系移动端（Android Chrome/WebView/Edge/Samsung/Brave、iPad Chrome/CriOS 保守）→ `pointer`；其他（桌面任意浏览器、Android Firefox/FxiOS、非浏览器）→ `native`；显式值覆盖环境。命令 `set-drag-backend`（普通可撤销，写 doc/JSON/export，`auto` 删除字段）；`resolveDragBackend`；DOM 用 `resolveEffectiveDragBackend(doc, configured?)`：doc 显式优先，auto 时 host `interaction.dragBackend` 其次，否则环境默认。 |
| `inputPriority` | `{ shortcuts: ["layout","pane","host"], gestures: ["layout","pane","host"] }` | 每种交互输入的优先级列表（从高到低，必须是 `layout`/`pane`/`host` 的排列）。命令 `set-input-priority`。 |
| `ui` | 省略字段按默认解析：`theme:"auto"`、`density:"auto"`、`dragPreview:"label"`、`shellEditor:"auto"`、`flush:false`、`fullPage:false` | 白名单 UI 偏好（只序列化显式设置字段；不继承、禁止挂节点）。命令 `set-ui-preferences` **历史中立**：不新增 undo 步、不清空 redo，撤销/重做保留当前 `ui`。 |

`ui` 由 `resolveUiPreferences(doc)` 解析默认值；`preserveUiPreferences(target, source)` 在撤销/重做时保留当前 UI 偏好。`set-ui-preferences` 在批量命令中也不进入 undo 记录/重放。非法或未知 `ui` 字段由校验报错、`repair()` 丢弃。

`inputPriority` 行为：

- **layout 最优先（默认）**：布局快捷键/手势先处理，例如 `Alt+ArrowLeft` 被布局消费，不触发浏览器后退，也不传给 pane 内子应用。
- **host 最优先**：布局不拦截快捷键/手势；浏览器可原生处理 `Alt+ArrowLeft` 后退、F5 刷新等（事件不 `preventDefault`）。
- **pane 最优先**：布局跳过快捷键与 pane body 手势，等价于独占输入；iframe/游戏直接接收原始输入。
- 运行时还可用 `handle.controls.setInputExclusive(bool)` / `toggleInputExclusive()` / `inputExclusive` 切换独占模式；DOM 默认快捷键为 **`Ctrl+Shift+Enter`**（宿主可用 `interaction.exclusiveShortcut` 改绑或设为 `null` 禁用；demo 把它作为 Keys 中的 **Exclusive input / 独占输入** 动作，默认 `Ctrl+Shift+Enter`，可重绑/清除/重置并持久化）。启用时 `.nl-root[data-input-exclusive="true"]`，active pane 的内外边框改用可覆盖 token **`--layout-exclusive-color`**（三套主题分别给出 OKLCH 值）；`--layout-transition` 驱动颜色渐变，`data-camera-motion="off"` / `prefers-reduced-motion` 时立即切换。

### 新管道自动身份（颜色 + pipeName）

当宿主/适配器新建一个分组 pipe 且未指定 `pipeName`/`color`（拖拽 wrap/group、`Alt+Shift+T`/添加管道、popout shell `addPipe`、TUI 等）时：

- 以 `pipe.id` 做 FNV-1a 得到 OKLCH 色相（0–360°），颜色写作 `oklch(var(--_nl-group-l, 0.57) var(--_nl-group-c, 0.15) <hue>)` —— **只有色相来自 id**，亮度/彩度由主题 CSS 变量控制（随主题切换）。
- `pipeName` 取该色相对应的本地化颜色词（`dom.pipeHueColors`：红/橙/黄/绿/青/蓝/紫，英文 Red/Orange/…，中文不带“色”字）。
- 若同一父 pipe 的直接子 pipe 已有同名 `pipeName`，按色环轮询其余颜色词；七个颜色词都被占用后，改为在初始颜色词后加数字：`红1`…`红9`、`红10`…
- core 暴露无依赖辅助函数：`pipeHueFromId` / `pipeHueColor` / `pipeHueColorKey` / `siblingPipeLabels` / `autoPipeIdentity`。

## `@niri-layout/core` API

主要导出：

```ts
createLayout(input)
emptyLayout()
createPane(input) / createPipe(input)
createHistory(doc, options?) → LayoutHistory
applyCommand(doc, command)          // 纯函数；无变化返回同一引用
applyCommands(doc, commands)
validate(doc) / assertValid(doc) / repair(input) / serialize(doc) / deserialize(text) / clone(doc)
computeGeometry(doc, options?, measurement?) → LayoutGeometry
planLayoutAction(doc, geometry, action)
resolvePipeTraits(doc, pipeId) / resolveParentPipeTraits(doc, pipeId)
resolveResizeMode / resolveTitleDoubleClick / resolveSingleTabsBar
resolveDoubleClickInterval / resolveLongPressDuration / resolveDragOutPopout
resolveInputPriority / resolveInputPriorityWinner / inputPriorityPrefers
resolveUiPreferences(doc) / preserveUiPreferences(target, source)
isDocDragBackend / resolveDragBackend / resolveGapPx / isGapValue
layoutIndex(doc) → LayoutIndex
createLayoutView(doc, options?) / createViewState / updateViewState
scrollPlanForNode(geometry, nodeId, align, current) / dropIndexInPipe(...)
// 分支 JSON 协议（跨布局/窗口分支导入安全校验；纯数据，不读写 DOM）
serializeBranch / parseBranchPayload / validateBranchPayload / validateBranchNodes
remapBranchIds / planBranchImport
```

命令类型（`LayoutCommand`，除运行时 `scroll` 外都可撤销）：

- 节点/树：`insert-pane`、`remove-pane`、`move-pane`、`wrap-pane`、`group-panes`、`insert-pipe`、`remove-pipe`、`dissolve-pipe`、`move-pipe`
- 焦点/尺寸：`focus-pane`、`resize-node`、`resize-nodes`、`resize-pair`、`set-node-size`（`size: null` 清除显式 size）
- Pipe traits：`set-pipe-traits { pipeId, patches: PipeTraitPatch[] }`（多 trait 原子修改；支持 `{ trait, inherit: true }`）
- 全局字段/整文档：`set-resize-mode`、`set-title-double-click`、`set-drag-out-popout`、`set-drag-backend`、`set-single-tabs-bar`、`set-double-click-interval`、`set-long-press-duration`、`set-input-priority`、`set-ui-preferences`（历史中立）、`reset-layout`（用目标文档整份替换，可 undo/redo，恢复出厂设置走此原语）
- 分支导入：`insert-branch { parentId, index, rootId, nodes }`（校验整棵子树、所有节点 id 已由 `remapBranchIds` 在目标文档中分配且无冲突；普通可撤销命令）
- 图层：`insert-layer`（可带 `index`，默认追加顶部）、`remove-layer`、`move-layer`、`focus-layer`、`set-layer-visible`、`set-layer-detached`
- 运行时（不进 undo）：`scroll`（用 `isRuntimeCommand` 判断）

`LayoutDoc` 是纯可序列化数据；滚动偏移、fill/expand、settings 打开状态、presentation/打印预览、语言等 runtime/host 状态不进文档（拖拽后端偏好是文档全局字段 `dragBackend`）。`LayoutDoc.ui` 只保存白名单 UI 偏好；`isHistoryNeutralCommand` 仅标记 `set-ui-preferences`。

分支 payload 是自包含纯 JSON 子树快照（`format:"niri-layout/branch"`, `version:1`, `layoutVersion`），含 pane/pipe 字段与 traits，不含 layers/全局字段/ui/runtime 状态；解析校验拒绝未知/全局字段、原型污染键、悬空/重复/环/共享引用、超字节/节点数/深度限制。`planBranchImport` 只产 `insert-branch` + 可选 `focus-pane` 命令；id 按 preorder 确定性分配 `import-pane-N`/`import-pipe-N`，跳过目标文档已有 id，并支持 `reservedIds`（`remapBranchIds` 选项 / `planBranchImport` target）避让宿主其它切片中的节点。

## `@niri-layout/dom` API

### `mountLayout(container, options)` → `LayoutHandle`

`MountOptions` 按命名空间分组：

```ts
mountLayout(el, {
  doc,
  geometry: { options, bounds, autoResize, measure, maxSplitterChildren },
  camera: { animation, duration, easing, center },
  appearance: { i18n, className, theme, density, injectStyles, styleNonce, showSplitters },
  interaction: {
    dragThreshold, dragSource, dragPreview, dragBackend, nativeDrag, autoScroll,
    resizeStep, keymapModifier, chipLongPressMs, splitterLongPressMs,
    exclusiveShortcut, middleClickClose, threeFingerScroll, drag, resize, keyboard,
    i18n, onDragOut,
  } | false,
  hooks: {
    renderBackground, renderPane, renderPaneTitle, renderPaneActions, renderStripChip,
    renderPipeSettingsActions, pipeSettingsTabs, renderPipePreferences,
    paneExclusive, paneTypes, paneTypeRegistry,
  },
  callbacks: {
    onCommand, onFocus, onActivate, onThemeChange, onDensityChange,
    onPresentationChange, onAddPane, onPipeLabelClick, onPipeRenameRequest,
    onResetAll, onAfterRender,
  },
});
```

`LayoutHandle`：

- `element`
- `layout`: `doc`, `geometry`, `options`, `update(doc)`, `setOptions(partial)`, `onUpdate(listener)`, `invalidate()`
- `dom`: `getNodeElement`, `getPaneElement`, `getLayerElement`, `getPaneParts`, `getPipeParts`
- `controls`: `isPaneExclusive`, `setShowSplitters`, `setDragPreview`, `setDragBackend` / `dragBackend`, `setPresentation` / `presentation`, `setInputExclusive`, `toggleInputExclusive`, `inputExclusive`, `setTheme` / `themeMode` / `theme`, `setDensity` / `densityMode` / `density`, `setCameraAnimation` / `cameraAnimation`, `centerActive`, `setCameraCenter` / `cameraCenter`, `requestFullscreen`, `scrollOffsets`, `restoreScroll`, `scrollToPane`, `focusPane`, `activate`
- `overlays`: `openPipeSettings(pipeId, tabId?)`, `pipeSettings`, `toggleFill`, `exitFill`, `fill`, `togglePipeExpand`, `expandedPipe`
- `destroy()`

`createPaneTypeRegistry(definitions, options?)` 将 pane 类型声明为工厂定义（`id`、`label`、`builtin`、`defaultTitle`、`renderPane`/`renderPaneTitle`/`renderPaneActions`/`renderStripChip`、`exclusive`）；返回的 registry 提供 `entries/get/resolve/options()/hooks()`，可直接通过 `hooks.paneTypeRegistry` 挂载。Pane 实例与清理函数不会进入 `LayoutDoc`。

拖拽环境辅助导出：`normalizeDragBackend`、`resolveEffectiveDragBackend`、`selectDragBackendForEnvironment`、`isChromiumMobileEnvironment`、`DragBackendEnvironmentSource`、`CHROMIUM_MOBILE_DND_BUG_URL`（`https://issues.chromium.org/issues/363930156`）、`CHROMIUM_MOBILE_DND_BUG_FORM_URL`（`https://issues.chromium.org/issues/new?component=1363614&template=0`）；`NATIVE_DRAG_ORIGIN_MIME`（`application/x-niri-layout+origin`）、`serializeNativeDragOrigin`/`parseNativeDragOrigin`/`isNativeDragOrigin`。`resolveEffectiveDragBackend(doc, configured?)` 优先 doc 显式值，`auto` 时使用 host 显式 `interaction.dragBackend`，否则环境默认；`normalizeDragBackend` 对省略/`null`/非法值回退环境默认（显式 `"pointer"`/`"native"` 保留）。`mountLayout` 初始与 `layout.update` 随 doc 字段变化同步 root `data-drag-backend`；runtime `controls.setDragBackend` 仍可用，但文档字段再变化时以 doc 为准。

`renderStripChip` 与 `renderPaneTitle` 一样，返回 `false` 使用默认标题；返回 `void` 或清理函数表示接管渲染。未注册自定义 chip 的类型保留默认标题。

### 行为要点

- **激活**：`handle.controls.activate(target, options)` 是统一激活原语（Pane 或 Pipe；`camera: "none" | "nearest" | "start" | "center"`，`focusDom`、`emitCommand`、`closeSettings`）。点击窗格仅聚焦激活，不自动滚动。
- **Layer / 背景**：Layer 可见性是一等字段（`visible:false` 隐藏但保留 DOM/滚动/编辑器状态），显示不抢焦点，隐藏 active 层自动回退到最顶层 live 层，隐藏/解除 detached/移除最后一个 live 层被拒绝；即使 host CSS 设 `pointer-events:auto` 隐藏层也不命中。`move-layer` 保持 active pane/焦点不变，DOM 顺序与 `zIndex` 同步到 `layers` 数组（背景 `z0`，层从 `z1` 起）。宿主通过 `hooks.renderBackground(slot)` 在 `.nl-root > .nl-background` 挂壁纸/背景（不进入 `LayoutDoc`、不参与焦点/undo，清理函数在 destroy 调用）；任意窗格内容仍走 `paneType` registry/hooks，不把 `renderFactoryFunc` 放进文档。pop-out 切片强制显示其 detached 层，主文档的 `visible` 与 `detached` 正交。
- **分割条**：默认不可见但始终可交互；悬停/拖动时真实节点本地 `::after` 显示虚线/渐变高亮与连体 resize bbox（无 JS overlay）。长按松手在 `extend ↔ resize` 切换全局模式；**双击 flow 轴边缘循环 100% → fit-content → 100%**：当前 `size` 已是数值上限（继承 `maxLength`，`null`/无限制回退父可见 100% inner 长度）时切到 `fit`，其余（默认/隐式 fit/`fit`/`fill`/其他数值）先切到该 100% 上限；交叉轴边界仍不响应双击；末尾 trailing edge 仅 extend。**交叉轴边缘统一规则**：根 pipe 的每个直接子节点始终有下方（x 流）/右侧（y 流）交叉轴边缘，无论是否唯一子节点或是否满高——拖拽向内容区内侧收缩 `crossSize`、再拖回可恢复，组/解散后提升回根的 pane 也保持同一行为；嵌套子节点仅在 `crossSize` 小于父 pipe 可见交叉轴（已收缩）时显示该边缘。边缘拖拽/方向键/Home/End 调整该节点 `crossSize`（`resize-nodes` 单步 undo，带 ARIA 值）；流轴尾边与交叉轴尾边正交，分别调整 `size` 与 `crossSize`，四角对角点拖拽则同时调整两轴。
- **拖拽**：`label` 紧凑标题 chip 或 `element` 整棵 DOM 克隆预览（`doc.ui.dragPreview` 自动应用）；4px 阈值；拖出布局调用 `onDragOut`（抛错按 false 回退布局内 wrap/detach），默认 `"pip"` 时 demo 打开 Document PiP（不支持时回退）；`wrap-pane`/`group-panes`/`move-pane` 保持单次 undo 与尺寸记忆。当拖拽真正离开布局根且解析后的 `dragOutPopout !== "none"` 时，DOM 适配器内置在布局内显示高对比提示 **`.nl-popout-hint`**（主文案 `松开可独立弹窗` / `Release to pop out` + 当前方式标签：画中画/独立窗口/新标签页，带 `data-drop-kind="popout"`/`data-popout`）；`"none"` 或普通布局内目标不显示，拖回布局内或结束立即移除。该提示属于 builtin 交互能力，demo 只提供 `onDragOut` 实现。
- **原生 HTML5 拖拽后端 / `dragBackend`**：`doc.dragBackend` 显式值优先（`"auto"` 默认按环境选择），否则 host `interaction.dragBackend` 显式配置，再回退环境默认（`selectDragBackendForEnvironment`）：**Chromium 系移动端**（Android Chrome/WebView/Edge/Samsung/Brave、iPad Chrome/CriOS 保守处理）默认 `"pointer"`；**其他环境**（桌面任意浏览器、Android Firefox/FxiOS 等移动非 Chromium、非浏览器运行时）默认 `"native"`。`controls.setDragBackend` / root `data-drag-backend` 仍可用但 doc 字段变化时以 doc 为准。原生后端仅接管鼠标拖拽（触屏/触笔仍走 pointer）：使用与 Pointer 同款自定义 `.nl-drag-ghost` 预览并通过 `dataTransfer.setDragImage()` 捕获自定义预览快照，同样遵守 `doc.ui.dragPreview`（label chip ↔ element 整 DOM clone）；`iframe/canvas` 上方覆盖 `.nl-dnd-shield`；同布局拖拽复用统一 drop target/drop 视觉与单步命令。跨布局/独立窗口通过 `dataTransfer` 的 `application/x-niri-layout+branch+json`（kind MIME `application/x-niri-layout+branch-kind`，可用 `nativeDrag` 改）传分支 payload；origin MIME 为 `application/x-niri-layout+origin`（`nativeDrag.origin` 回调返回 `{layerId,nodeId,kind}`，payload `{format:"niri-layout/origin",version:1,layerId,nodeId,kind}`，`originMimeType` 可改；`surface.ts` 自动为 PiP 与 `mountPopoutPage` 配置 `nativeDrag.origin`，普通主窗口 mount 不写 origin）。接收端严格解析 payload 与 origin（校验 origin 与 payload rootId/rootKind 匹配，否则 null），有有效 target 时先调 `nativeDrag.onExternalDrop({payload,target,origin})`；返回 true 跳过低层复制，否则默认 `planBranchImport` / `insert-branch` 复制导入（id 重映射且可用 `nativeDrag.reservedNodeIds` 避让外部节点，`focus-pane` 同批）；pop-out 页的切片快照同步携带主文档 `reservedNodeIds`，避免导入 id 与背景布局冲突；非法/未知/超限 payload 不修改文档并播报忽略提示。demo 主窗口注入 `onExternalDrop`：仅当 origin 匹配当前 doc 的 detached popout carrier（surfaces record popout、节点属于该层、payload root 匹配）时执行 move（pane `move-pane` / pipe `move-pipe`，使用主布局 drop target parent/index，保留原 id、无 import 副本；顶层分支回到同轴父 pipe 时恢复原 `size` 与数值 `crossSize`，聚焦目标 layer/pane；carrier 变空且 `autoCloseEmpty` true 则同批 `remove-layer` 并关闭 popup（无 restore），false 保持空 popup；单步 undo/redo；失败返回 false 走 copy fallback）；其它跨窗/跨主布局/浮窗 drop 仍默认 copy。**Pointer 跨窗限制**：独立 window/document 之间没有共享 Pointer Event drop target（pointer capture 绑定源文档，`elementFromPoint` 只能查当前文档），Pointer 无法检测跨窗 drop 落点，跨窗 drop 定位/复制依赖 Native HTML5 DnD；但从独立弹窗（window/tab/PiP）用 pointer 拖出（触发 `onDragOut`）会走 `SurfaceOptions.onDockRequest` 归位主布局（回原槽位或激活 pane 前方，不是跨窗 drop 定位，见下）。Pointer/Native 共享 `drag-preview.ts` 的场景/构建/偏移/主题 token/克隆净化/detach 外观；Native 快照 DOM 下一 task 移除，dragend/cancel/destroy 立即清理；已捕获的 OS 图像不随 detach 动态改文案（root class/popout hint 仍共享更新）；Native 拖到页面内 root 外（toolbar/status/body）即时显示 detach/popout 反馈，drop 调用 `onDragOut` 打开独立弹窗（默认 PiP）；跨布局根仍 copy 不误触发；拖出浏览器窗口外浏览器不派发 drop，native 通过 dragend 兜底（dropEffect="none"、最后 target 为 detach、未被 Escape 取消）触发 `onDragOut` 打开独立弹窗；跨窗/跨布局成功 drop（copy/move）不误触发；rootOwner 忽略 `.nl-drag-ghost`，hitTest 忽略提示元素；document 模式禁用预览/拖拽。已知边界：popout→main move 的 undo 会恢复 detached carrier 分支但不自动重建已关闭的 popup 窗口（隐藏孤儿 carrier 直到 reload/redo）。
- **UI 偏好 / 全页 / 文档投影 / 打印**：`mountLayout` 自动应用 `doc.ui` 的 `theme`/`density`/`dragPreview`（appearance option 仅作省略字段的 fallback；运行时 `controls` 可临时覆盖，直到 doc.ui 字段再变化）；pop-out/PiP/floating mini 随 `doc.ui` 同步；`filterDocForLayer` 保留其它 `ui` 字段但强制 `ui.fullPage=false`，切片挂载不会抢占顶层 popover。`fullPage` 自动把布局根作为顶层 manual popover + 固定定位回退（不重挂 DOM；文档投影/打印时暂停 popover）。运行时 `controls.setPresentation("document"|"layout")`（`presentation`）切换到只读文档流投影：复用同一 DOM，隐藏交互 chrome、屏幕预览保留 sticky 根条带、打印隐藏 strip，打印强制浅色/day token，pane header 排在内容前；不生成第二套打印 DOM，iframe/canvas/CodeMirror 内容由宿主负责，复杂内容/页眉页脚保真仍是宿主责任。document 模式令布局根 `inert`（记录并恢复原 inert 状态、移出根内焦点）、暂停指针/快捷键、取消 native 拖拽与预览、清除 `draggable` 标记，退出恢复原滚动与交互。mount 监听 `beforeprint`/`afterprint`：`beforeprint` 记录当前 presentation，layout 时自动切到 `document` 并暂停 fullPage popover；`afterprint` 恢复之前模式（之前手动 document 保持 document）；destroy 清理状态；`controls.setPresentation` 实际切换（含自动打印）触发 `callbacks.onPresentationChange(mode)`，宿主可据此同步自身 chrome；`@media print` 仍共享同一投影 CSS。
- **全页下帮助**：demo Help 打开时作为独立 manual top-layer popover 显示（`#app` inert），在 `fullPage` 之上仍可点击；关闭/Unmount 时移除 popover 属性并恢复原焦点。
- **Drop 视觉**：不整块涂色；edge 插入线（4px + 端点 caps/halo）、pipe body/空目标指针旁 `.nl-drop-hint`、内层菱形/外层 X 楔形；均带 `data-drop-*` 语义属性并支持 forced-colors/reduced-motion。
- **Strip 与设置面板**：root 设置面板是受保护的 runtime 竖向 tabs pipe，包含居中内嵌阅读列（默认 720px，可拖左右手柄调宽/双击恢复，受 root `maxLength` 上限）。**设置 pipe 的 tabs 栏跟随被设置 pipe 的解析 `stripPosition`（bottom / top / left / right）**：左右时变为竖排侧栏，内容区相应收窄；tabs 模式的方向键导航/重排/自动滚动也按轴适配。目标 `stripPosition=left` 时设置面板紧跟左侧条带（不再整体被挤到右侧），right 保持贴右。**设置 pipe 内各分区全量展示：`nl-settings-pane`、标签树、历史列表、快捷键列表等均不设 `max-height`/内部滚动**，由外层设置管道原生滚动、底部 tabs 快速跳转；在 `flow: scroll ↔ tabs` 切换时保留当前可见分区与相对滚动偏移（scroll 模式下按当前顶部锚点 pane 计算，tabs 模式下保留单 pane 内滚动位置；切回 scroll 时重定位到同一 pane 槽位 + 相对偏移），不跳到别的 pane；tabs 模式下显式点击 chip 切换到某分区时该分区回到顶部。字号与间距统一走 layout 字号/间距 token（header/body/表单/列表随密度缩放；宿主偏好和 pane 内 mock 内容同样使用 `--layout-font-size*` / `--ui-font*`，无写死 px）。root 分区：`tabs`（标签页）、`preferences`（偏好，包含原生 pipe 表单 + 宿主通过 `renderPipePreferences` 注入的偏好）、`history`（demo 历史）、`keys`、`import json`；非 root 仅 `tabs` + `preferences` 与尾部真实 `<button>` “根设置”链接。原生表单 Global 含 `dragBackend` 3 个 radio（自动/指针/原生 DnD，默认自动）及既有全局字段；Inherited traits 含 8 项（`gap` 为 text + datalist，纯数字字符串存 number、CSS string 存 string，root 留空=默认、非 root 留空=继承；`autoCloseEmpty` 为 checkbox 默认勾选、非 root 显式值有「继承」重置；`newPaneType` 非根把继承 radio 与 builtin 合并同一行、host 第二行，root 仍 builtin/host 两行）。宿主偏好直接并入 Global fieldset；theme/density/dragPreview/shellEditor/flush/fullPage 存于 `doc.ui`，语言/快捷键留在宿主 runtime key。设置内重排/拖拽只在设置 pipe 内有效，不改文档。
- **滚动记忆**：根设置面板会在关闭/切换 pipe 设置后临时记忆滚动位置，下次重新打开恢复；显式跳转某个 tab 则不恢复旧偏移而滚动到目标 tab。
- **Pop-out**：`openSurface` / `mountPopoutPage` 支持 `pip`（Document PiP 同 realm 直接 `mountLayout`，无序列化）、`window`/`tab`（独立窗口/标签页打开 pop-out 页，通过 `BroadcastChannel` 接收单层 `LayoutDoc` 快照并只发送命令批次；主窗口是唯一真相源，校验整批后原子 apply 并回传快照）。关闭恢复分支到原槽位/尺寸，导出/存储会剔除 carrier 层。Pointer 从独立弹窗（window/tab 经 `SurfaceOptions.onDockRequest` + BroadcastChannel `{t:"dock",nodeId,isPipe}`；PiP 同 realm 直接调用 `onDockRequest`）拖出视为归位主布局：demo 执行 move（保留 id、不复制），顶层分支若源 layer 仍 live 且原父 pipe 存在则回原父原槽位（同轴恢复 `size`/数值 `crossSize`）；否则（源层不可见/删除/原父不存在，或拖出嵌套节点）插到当前活动 live layer 的激活 pane 前方（无有效 active pane 回退该层根 pipe index 0）；carrier 变空且 `autoCloseEmpty=true` 同批 `remove-layer` 并关闭弹窗，false 保留空弹窗；单步 undo/redo；`dragOutPopout="none"` 保持弹窗内原 fallback。独立弹窗 carrier 根为空且解析 `autoCloseEmpty=true` 时自动关闭窗口并同批移除 carrier layer（单步 undo；false 保持空独立窗口可继续添加内容）。页面内悬浮窗（`@niri-layout/floating`）同页共享组合历史；传输层未来可替换（如 penpal）而不改命令协议。
- **主题/密度/相机**：三套主题（`auto` 跟随 `prefers-color-scheme`、`day` 水墨、`night` OLED、`warm` 护眼）、密度（`auto`/`compact`/`default`/`touch`）；公开 CSS 变量覆盖仍生效。相机滚动动画可配置并由用户输入打断，遵守 `prefers-reduced-motion`。
- **可访问性**：普通 strip 为 navigation + 按钮 `aria-current`；单栏分组树、嵌入 settings 的双模式（scroll navigation / tabs tablist）与键盘/roving tabindex、pane/root 标签关联、splitter 键盘调整与 ARIA 值、live region 拖拽播报均已实现。

主题、ARIA、交互审计与调研细节见 [`docs/UX.md`](./docs/UX.md)。

## 可选悬浮窗（`@niri-layout/floating`）

经典堆叠悬浮窗是独立可选包（不依赖 core/dom，零第三方运行时依赖；内部 i18n 与 dom 一致）。它**不把窗口写入 `LayoutDoc`**：窗口位置、z 栈、最小化/最大化在 `FloatingDoc` 中；需要统一 undo 的宿主自己组合两份不可变快照（demo 的 `createDemoHistory` 即示例，单次拖拽/缩放/停靠回布局只产生一步 undo）。window/tab pop-out 仍复用 `Layer.detached` 与 `BroadcastChannel` 命令桥协议；PiP 同 realm 直挂。

- 纯入口 `@niri-layout/floating`：
  - `FLOATING_VERSION`、`createFloatingDoc(windows, { focusedId? })`、`emptyFloatingDoc`、`cloneFloatingDoc`、`getFloatingWindow`、`nextFloatingWindowId`、`validateFloatingDoc`、`repairFloatingDoc`、`serializeFloatingDoc` / `deserializeFloatingDoc`；
  - `applyFloatingCommand(doc, cmd)` 纯 reducer（非法/无变化返回同一引用）、`applyFloatingCommands`、`validateFloatingCommand`、`describeFloatingCommand`、`isFloatingFocusCommand`；
  - 命令：`add-window`、`remove-window`、`focus-window`（raise + 恢复 minimized）、`blur-window`、`move-window-in-stack`、`set-window-bounds`、`set-window-state`、`update-window`；
  - 几何：`resolveFloatingGeometry(doc, { workAreas? | getWorkArea?, minWidth?, minHeight? })` → `FloatingGeometry`（`boxes` 与 `byId` 提供各窗口的 `FloatingBox`；`rect` 为实际渲染矩形；maximized=工作区、normal 夹在工作区内且满足 `minSize`；minimized 仍保几何但 `visible:false`）、`clampFloatingRect`、`moveFloatingRect`、`resizeFloatingRect`（8 方向）、`resolveFloatingSnapTarget`（左右半屏 / 顶边最大化）。
- DOM 入口 `@niri-layout/floating/dom`：
  ```ts
  import { applyFloatingCommand, createFloatingDoc } from "@niri-layout/floating";
  import { mountFloating } from "@niri-layout/floating/dom";

  const floating = mountFloating({
    root: handle.element, // 上面快速开始中的布局容器
    doc: createFloatingDoc([{
      id: "notes", title: "笔记",
      bounds: { x: 32, y: 32, width: 360, height: 240 },
    }]),
    renderWindow(id, slot, win) {
      const input = document.createElement("textarea");
      input.setAttribute("aria-label", win.title ?? id);
      slot.appendChild(input);
    },
    onCommand(cmd) {
      floating.update(applyFloatingCommand(floating.doc, cmd));
    },
  });
  ```
  - `FloatingHandle`：`element`、`container`、`doc`、`update`、`setI18n`、`setTheme`、`setDensity`、`focusWindow`、`blurWindow`、`minimizeWindow`、`restoreWindow`、`toggleMaximize`、`closeWindow`、`getWindowElement`、`getWindowBody`、`destroy`。
  - 标题栏（拖动、双击最大化/还原、按钮最小化/最大化/关闭，可选 popout/dockBack）、8 方向缩放把手、边缘吸附虚线预览、最小化窗口底部 dock（点击还原并聚焦）、键盘 `方向键` 移动 / `Ctrl+方向键` 缩放（`Shift` 1px 步进）/ `Esc` 取消手势。Pointer Events + `setPointerCapture`；拖动/缩放预览 rAF 合帧，`pointerup` 只提交一条命令；最小化保留窗口 DOM 与 iframe/编辑器状态（`hidden`/`inert`/`aria-hidden`）。
  - 样式 `FLOATING_STYLES` / `ensureFloatingStyles`：挂载在 `.nl-root` 内自动继承主题/密度与 `--layout-*`；独立挂载可用 `theme`/`density` option 或 `setTheme`/`setDensity`（OKLCH token，`data-floating-theme`/`data-floating-density`）。标题栏操作按钮位于 resize 命中带之上避免误触；无强制动画，遵守 reduced-motion 环境默认无过渡。
  - `createFloatingFocusArbiter({ setLayoutInputExclusive, onChange? })`：`focusFloating(id)` 进入浮动焦点并把布局切到 runtime exclusive input（`handle.controls.setInputExclusive(true)`，阻止布局快捷键/手势），`focusLayout()`/`focusFloating(null)` 释放；宿主点击布局区域时调用 `blurWindow`/`focusLayout` 即可完成互斥焦点。
- **平铺 ↔ 悬浮窗**：demo 按 `Alt+V` 把活动窗格悬浮到新建的页面内悬浮窗口，再按一次或点击 Dock back 停靠；整组切换用 `window.__niriDemo.toggleFloating(pipeId)`。悬浮/停靠与 `Alt+Z` 组合 undo 各一步；关闭悬浮窗会关闭其中的内容。停靠恢复原槽位与同轴 `size`/数值 `crossSize`；跨轴或 CSS 长度 token 原值当前命令无法写回，退回默认。悬浮窗焦点时宿主全局动作（含撤销/重做）仍作用于可见悬浮窗，`Alt+Q` 关闭当前悬浮窗，`Alt+V` 只停靠当前布局来源悬浮窗；布局限定动作被消费且不修改背景布局，独立悬浮窗不会让 `Alt+V` 穿透到背后的平铺窗格。输入框/编辑器、帮助模态、显式独占与 host-first 仍让键。
- **悬浮窗覆盖层**：工具栏 **Floating ({count}) / 悬浮窗 ({count})** 显示已保存悬浮窗数量（含最小化提示），刷新后不打开覆盖层也能发现；悬浮窗文档默认空，独立持久化在 `niri-layout-demo/v0.1.0/floating`。覆盖层不自动弹出，空态卡片只在用户显式打开时显示且带关闭按钮；最后一个窗口消失（含撤销）自动收起，从 0 恢复窗口的撤销/重做会重新打开并聚焦。空态提供「加载示例窗口」按钮（`demo-float-*`，只追加缺失示例、不改布局、一步 undo）；用户悬浮窗口用 `float-*`。支持拖动/8 向缩放/吸附/标题栏双击最大化/键盘移动缩放、最小化保留 DOM + 底部 dock 还原、Dock back 停靠回布局（布局+悬浮单步组合 undo）、`Copy/Export JSON` 顶层 `floating` 字段往返。刷新/导入后不保留停靠 origin，停靠落到活动 live 层根管道；已保存窗口的尺寸/最小化状态/焦点会恢复。

## Demo 快捷键（默认，Alt ≈ niri Super）

按 `Alt+/` 查看、重绑或清除 demo 快捷键。输入框和编辑器保留键盘输入。

| 动作 | 默认键 |
| --- | --- |
| 添加窗格 / 关闭窗格 / 关闭含当前窗格管道 | `Alt+T` / `Alt+Q` / `Alt+Shift+Q` |
| 撤销 / 重做 | `Alt+Z` / `Alt+Shift+Z` |
| 跳转到历史（根设置历史 tab） | `Alt+H` |
| 新建标签页（JS Shell 窗格） | `Alt+R` |
| 流模式 scroll ↔ tabs | `Alt+W` |
| 随机切换分组标签/颜色（set-pipe-meta + OKLCH hue） | `Alt+Shift+R` |
| 条带循环下→上→左→右 | `Alt+Shift+T` |
| 图层 − / 图层 + | `Alt+PageDown` / `Alt+PageUp` |
| 叠层显示/隐藏 | `Alt+L` |
| 图层 z 栈面板 | `Alt+Shift+L` |
| 按当前方式（画中画/独立窗口/新标签页）打开活动根分支的独立弹窗（`popout`；none 禁用） | `Alt+Shift+V` |
| 悬浮活动窗格 / 停靠当前布局悬浮窗 | `Alt+V` |
| 独占输入（运行时输入独占） | `Ctrl+Shift+Enter`（可在 Keys 重绑；绑定失效时仍可用 `handle.controls.toggleInputExclusive()`） |
| 复制 JSON / 导入 JSON / 主题 / 密度 | 未分配（仅这 4 个未分配动作显示在 Keys；工具栏按钮仍可点击） |
| 快捷键设置 / 帮助 | `Alt+/` / `F1` |
| CodeMirror：运行 / 删除当前行 / 补全 | `Ctrl+Enter`（`Mod+Enter`）/ `Shift+Backspace` / `Alt+Space` |

导航用 `Alt+方向键`，移动窗格用 `Alt+Shift+方向键`。demo 动作优先于 core 的同名键位，例如 `Alt+H` 打开历史、`Alt+L` 切换叠层。动作按可见焦点路由：悬浮窗焦点下 `Alt+Z`/`Alt+Shift+Z` 仍可撤销/重做悬浮窗组合历史，`Alt+Q` 只关当前悬浮窗，布局作用域动作（新建/关闭管道、流模式、图层/独立弹窗等）不会误伤背景；帮助打开时只允许关闭帮助。

## Demo：偏好、打印预览与 JSON 导入导出

- 点击根条带的 **niri → 偏好**。全局设置作用于整份文档；分组继承的字段可在子组覆盖。宿主偏好直接并入 Global（不继承）fieldset 呈现，无独立标题/说明面板：theme/density/dragPreview/shellEditor/flush/fullPage 通过历史中立的 `set-ui-preferences` 保存在 `doc.ui`；只有两个选项的字段用 radio，theme/density/language 用 select。
- **运行时状态**：语言偏好默认 `Auto (browser)`（`navigator.languages` 检测，`languagechange` 实时切换，`niri-layout-demo/locale` 持久化，不进 JSON）；快捷键覆盖独立保存。拖拽后端偏好存 `LayoutDoc.dragBackend`（默认省略=`auto`）：顶栏 `drag-backend` 循环 `auto → pointer → native → auto`，通过普通可撤销的 `set-drag-backend` 写入 doc/JSON/export（`auto` 删除字段）；按钮显示偏好/解析结果（如 `Drag: Auto (Native DnD)`），`data-drag-backend` 为实际 resolved；设置 Global 有 3 个 radio（自动/指针/原生 DnD，默认自动）。`auto` 按环境选择（Chromium 移动端 pointer，其余 native），显式值覆盖环境；popout/PiP/floating mini 通过 doc 快照/更新同步，已删除旧 `niri-layout-demo/dragBackend` key（不迁移、不再 storage 同步）。Chromium 移动端该按钮 tooltip/aria 仍附 Chromium issue 363930156 与提交新 bug 表单链接。`window.__niriDemo` 暴露 `dragBackend()`（resolved）、`dragBackendPreference()`、`dragBackendDefault()`、`setDragBackend(mode)`、`presentation()`、`setPresentation(mode)` 等测试/宿主钩子。`print-preview` 顶栏按钮显式切换只读文档投影供预览/打印（隐藏页面 chrome，提供退出按钮，不改文档/持久化）；浏览器 `beforeprint`/`afterprint` 自动进入 `document` 投影并恢复之前模式（之前手动 document 保持 document；自动打印不弹通知），demo 通过 `onPresentationChange` 同步自身 chrome（presentation()、html/body data attr、页面滚动保存/恢复、print-preview 按钮状态/文案/aria）；fullPage popover 在打印投影时暂停。`flush` 偏好先在 `layout.update` 前应用 CSS 变量/属性，使 padding/scrollPadding 更新即时生效。
- **历史**：操作历史视图已移入根设置 `history` 分区（不再是可插入的文档 pane 类型），支持撤销/重做/点击历史行跳转。重置/切换场景保留当前 `doc.ui`；重做重放 `reset-layout` 时也保留当前 UI 偏好。
- **新标签页类型**：选择器第一行是内置 `shell`、`blank`、`iframe`，第二行是宿主类型；顶栏 `<select>` 同序；设置里非 root 的 `newPaneType` 将「继承」radio 与 builtin 合并到同一 `[data-pane-type-row="builtin"]` 行、host 在第二行（root 仍 builtin/host 两行）；`newPaneType` trait 驱动所有默认新建入口。
- **JSON 导入导出**：`Copy JSON` / `Export & Copy` 输出纯 `LayoutDoc`（含 `doc.ui` 与全局 `dragBackend`）并附加顶层 `floating`（无顶层 `preferences`）。导入先校验可达根 pipe，然后解构 `floating`、其余交 `validate`/`repair`；旧版顶层 `preferences` 被忽略不做迁移，导入采用导入文档的 `ui`/默认值；`floating` 缺省保留当前悬浮窗。导入会替换工作区并清空撤销历史，建议先备份；快捷键/语言不随 JSON 往返，`dragBackend` 随文档往返。

## 可选 Shell / TUI

- `@niri-layout/shell-web`：textarea 优先的零依赖 shell 编辑器宿主，支持异步 `loadEditor` 升级 CodeMirror、`ShellHost` 命令桥、`ShellStateStore`、安全 console inspector 与 launcher API（`niri.pane/pipe/layer/action/help`，目标可用 id/RegExp/查询对象；失败抛结构化 `ShellApiError`）。单全出血编辑面 + inline output；表达式优先求值；`Mod+Enter` 运行、`Shift+Backspace` 整行删除、`Alt+Space` 补全。
- `@niri-layout/shell-codemirror`：唯一引用 CodeMirror 6 的叶子包；所有 `@codemirror/*` 与 `@lezer/highlight` 放在 `peerDependencies`，由宿主共享实例，内部动态 import，加载失败保留 textarea。
- `@niri-layout/i18n`：`en_US` / `zh_CN` 纯 JSON 词典 + `createI18n` / `interpolate` / `mergeCatalog` 等零依赖 helper；key/placeholder 双语一致性由测试保证。
- `packages/demo/src/term.ts`：纯 core 的 TUI 渲染/终端键盘适配器（仅 import core），`bun run term` 可运行；Web/TUI 共享默认键位。

## 性能

本机 Chromium/DOM 基准（`bun run perf`，更多数字见历史提交）：

| panes | 纯几何 p50 | mount 首帧 | 结构性 update p50 | 滚动/拖拽 p95 |
| --- | --- | --- | --- | --- |
| 100 | ~0.1ms | ~6ms | ~0.6ms | 16.7ms |
| 500 | ~0.2ms | ~13ms | ~1.7ms | 16.7ms |
| 2000 | ~0.6ms | ~36ms | ~9ms | ~16.8ms |

2000 pane / 45 pipe 仍保持 60fps 目标；不做虚拟化。长 pipe（儿童数 > `maxSplitterChildren` 默认 12）不渲染逐间隙 splitter DOM；大量 pane 建议宿主懒加载内容。

## 明确不做

- 不做系统级窗口管理、跨源 pop-out 或图布局算法。
- 不引入运行时框架/拖拽/手势/动画/状态管理第三方库；DOM 交互只依赖原生能力。
- 不把 CodeMirror/重依赖塞进 core/dom/shell-web。
- 不提供旧 schema 迁移或字段兼容别名（净室当前 schema；`repair()` 容错重建）。

## 开发

- 贡献与开发指南：[`AGENTS.md`](./AGENTS.md)（结构、命令、边界、不变量、测试、常见坑）
- 架构与行为细节：[`docs/architecture.md`](./docs/architecture.md)
- UX / ARIA / 调研审计：[`docs/UX.md`](./docs/UX.md)
- 路线与待办：[`TODO.md`](./TODO.md)

```bash
bun run typecheck && bun run test && bun run demo:build && bun run e2e
```

## 鸣谢

- [niri](https://github.com/YaLTeR/niri)（YaLTeR）：滚动平铺 Wayland 合成器；本项目的核心布局语义、管道/tabs 与交互默认键位灵感来源。
- [Dockview](https://github.com/mathuo/dockview)（mathuo）：强大的浏览器 dock/tab 工作区库；本项目在标签组、拖拽重排与宿主定制 API 上参考了其设计思路；本项目为独立实现，不包含其代码。

## License

[`MIT`](./LICENSE) © 2026 AClon314
