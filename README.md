# niri-layout

在线 Demo：<https://AClon314.github.io/niri-layout/>

`niri-layout` 是一个 **niri / Dockview 风格的空间布局引擎**：无头 core + 原生 DOM adapter。
它用「图层（Layer）→ 管道（Pipe = 标签组 + 滚动隧道）→ 窗格（Pane）」描述可滚动的平铺工作区，
支持标签组嵌套、拖拽重组、弹出窗口、主题/密度、快捷键与宿主定制；不绑定框架，也不接管原生滚动。

```text
Layer (z 栈；每层一个 niri 实例，可弹出 PiP / 新窗口 / 新标签)
  └─ Pipe (flowAxis x|y；scroll 堆叠滚动 或 tabs 仅显示当前 tab)
       ├─ Pane（叶子窗格）
       └─ Pipe（嵌套标签组）
```

## 安装与构建

当前仓库版本为 **`0.1.0`**，尚未发布 npm；推荐在 monorepo 中通过 workspace 引用：

- `packages/core` `@niri-layout/core`：零依赖、无 DOM 的模型/几何/命令/历史/视图投影。
- `packages/dom` `@niri-layout/dom`：原生 DOM 挂载与交互（仅依赖 core + 内部 i18n）。
- `packages/floating` `@niri-layout/floating`：可选浮动窗口包（纯 `FloatingDoc`/几何/命令 + 独立 `/dom` 原生控制器；不依赖 core/dom，状态不进 `LayoutDoc`）。
- `packages/i18n` `@niri-layout/i18n`：纯 JSON 中文/英文词典与零依赖 helper。
- `packages/shell-web` `@niri-layout/shell-web`：可选 Web JS shell/编辑器宿主（零外部运行时依赖）。
- `packages/shell-codemirror` `@niri-layout/shell-codemirror`：唯一允许引用 CodeMirror 6 的可选适配层（peerDependencies，动态 import）。
- `packages/demo`：验收 demo（Vite + Playwright，不发布）。

```bash
bun install
bun run build       # 各包 tsc → dist（ESM/d.ts/sourcemap）
bun run demo:build  # 先 build 各包，再构建 demo
```

各包 `exports` 的 `bun`/`development` 条件指向 `src/`，`types/import/default` 指向 `dist/`；
Vite 开发直接消费 TS 源码，生产构建消费 `dist/`。

## 快速开始

```ts
import { applyCommand, createHistory, createLayout } from "@niri-layout/core";
import { mountLayout } from "@niri-layout/dom";

const doc = createLayout({
  layers: [
    {
      id: "workbench",
      root: {
        kind: "pipe",
        id: "root",
        flowAxis: "x",
        label: "niri",
        children: [
          {
            kind: "pipe",
            id: "pipe-graph",
            flowAxis: "y",
            label: "Graph",
            flow: "tabs",
            children: [
              { kind: "pane", id: "graph", title: "graph · call graph", paneType: "graph" },
              { kind: "pane", id: "symbols", title: "list · symbols", paneType: "list" },
            ],
          },
          { kind: "pane", id: "source", title: "code · source.ts", paneType: "code" },
        ],
      },
    },
  ],
});

const history = createHistory(doc);

const handle = mountLayout(document.querySelector("#layout")!, {
  doc: history.doc,
  geometry: { bounds: {} },
  interaction: {
    onDragOut(info) {
      // 拖出布局时由宿主决定是否弹出 surface；返回 true 跳过默认的布局内脱离。
      return false;
    },
  },
  hooks: {
    renderPane(pane, slot) {
      slot.textContent = pane.title ?? pane.id;
    },
    renderPipePreferences(pipe, slot) {
      slot.textContent = "host preferences";
    },
  },
  callbacks: {
    onCommand(command) {
      if (history.apply(command)) handle.layout.update(history.doc);
    },
    onAddPane({ pipeId }) {
      const pane = { kind: "pane" as const, id: `pane-${Date.now()}`, title: "New", paneType: "blank" };
      handle.layout.update(applyCommand(history.doc, { type: "insert-pane", pane, parentId: pipeId }));
    },
  },
});
```

## 模型与默认值

| 概念 | 说明 |
| --- | --- |
| **Layer** | z 栈中的独立 niri 实例：`rootId`、`activePaneId`、`visible?`（省略=true）、`detached?`。`layers` 数组顺序即 z（底→顶）；只有指向 live 层（`visible !== false && !detached`）的 `activeLayerId` 接收输入。隐藏层保留 DOM/状态但 `data-layer-hidden`、`inert`、`aria-hidden`、不可见且不命中；至少保留一个 live 层。无 `Layer.style`（视觉样式由 host/CSS 管理）。 |
| **FloatingDoc**（可选） | 独立于 `LayoutDoc` 的浮动窗口文档：`windows` 数组顺序即 z（底→顶）、`focusedId`；`FloatingWindow` 有 `id`、`title?`、`paneType?`、`paneRef?`、`bounds`（始终存 normal 恢复矩形）、`state?: "normal" \| "minimized" \| "maximized"`、`minSize?`、`resizable?`、`draggable?`、`workAreaId?`。焦点永远为 `null` 或非最小化窗口；关闭/最小化 focused 自动回退最顶层剩余窗口。 |
| **Pipe** | 同时是标签组与滚动隧道：`flowAxis: "x" \| "y"`，`flow: "scroll" \| "tabs"`，`label`（`pipeName`，默认 root `niri` / 嵌套 `Group N`），`color`，`children`。横向 root 永远显示 strip；非 root pipe 在 `children.length > 1` 时显示 strip。 |
| **Pane** | 叶子窗格：`title`、`paneType`（宿主自定义字符串）、`size`、`crossSize`、`minWidth`/`minHeight`。 |
| **Size** | `size` 沿父 pipe `flowAxis`：`number \| "fit" \| "fill"`；省略时使用父 pipe 的 `defaultLength`。`crossSize` 沿交叉轴：`number \| "fit" \| "fill" \| CSS 长度`（x 父默认 `100cqmin`，y 父默认 `"fill"`）。 |
| **Strip** | `stripPosition: "bottom" \| "top" \| "left" \| "right"`（默认 bottom）；strip 厚度与 `scrollPadding` 从盒中扣除后得到 `NodeBox.inner`。 |

**7 个可继承 Pipe traits**（省略继承父 pipe，显式覆盖，`null` 重置/无限制）：

- `flow`（默认 `"scroll"`，`null` → 默认）
- `gap`（px，`null` → 根 gap）
- `stripPosition`（`null` → `"bottom"`）
- `maxLength`（默认 `"100%"`，相对父 pipe 扣 strip+scrollPadding 后的 inner 长度；`null` = 无限制）
- `defaultLength`（root 横向默认 `"50%"`，纵向 pipe 自动默认 `"fit"`；支持 CSS 长度/`"fit"`/`"fill"`）
- `minLength`（默认 `null` 不限制最小；与 `maxLength` 同时生效时最小优先）
- `newPaneType`（默认 `"shell"`；驱动空布局点击、`Alt+T`、strip/settings `+`、shell 省略 kind 等默认新建入口）

**全局文档字段（不继承、不能写在节点上）**：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `resizeMode` | `"extend"` | splitter 拖拽只改前一个节点；`"resize"` 同时改相邻两节点并保持总和。命令 `set-resize-mode`。 |
| `titleDoubleClick` | `"niri"` | 标题双击：`"niri"`（Full niri，root 回退原生全屏）、`"web"`（Web fill）、`"screen"`（原生全屏）。命令 `set-title-double-click`。 |
| `singleTabsBar` | `false` | `true` 时隐藏所有嵌套 group strip，只保留 root 唯一标签栏（递归分组树）；命令 `set-single-tabs-bar`。 |
| `doubleClickInterval` | `200` | 双击最大间隔 ms；命令 `set-double-click-interval`。 |
| `longPressDuration` | `500` | 长按触发时长 ms（鼠标/触摸/触控笔）；命令 `set-long-press-duration`。 |
| `dragOutPopout` | `"pip"` | 拖出布局根后的弹出方式：`"pip"`（默认）\| `"layer"` \| `"window"` \| `"tab"` \| `"none"`（禁用弹出入，布局内脱离/wrap）。命令 `set-drag-out-popout`。 |
| `inputPriority` | `{ shortcuts: ["layout","pane","host"], gestures: ["layout","pane","host"] }` | 每种交互输入的优先级列表（从高到低，必须是 `layout`/`pane`/`host` 的排列）。命令 `set-input-priority`。 |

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
layoutIndex(doc) → LayoutIndex
createLayoutView(doc, options?) / createViewState / updateViewState
scrollPlanForNode(geometry, nodeId, align, current) / dropIndexInPipe(...)
```

命令类型（`LayoutCommand`，除运行时 `scroll` 外都可撤销）：

- 节点/树：`insert-pane`、`remove-pane`、`move-pane`、`wrap-pane`、`group-panes`、`insert-pipe`、`remove-pipe`、`dissolve-pipe`、`move-pipe`
- 焦点/尺寸：`focus-pane`、`resize-node`、`resize-nodes`、`resize-pair`、`set-node-size`（`size: null` 清除显式 size）
- Pipe traits：`set-pipe-traits { pipeId, patches: PipeTraitPatch[] }`（多 trait 原子修改；支持 `{ trait, inherit: true }`）
- 全局字段/整文档：`set-resize-mode`、`set-title-double-click`、`set-drag-out-popout`、`set-single-tabs-bar`、`set-double-click-interval`、`set-long-press-duration`、`set-input-priority`、`reset-layout`（用目标文档整份替换，可 undo/redo，恢复出厂设置走此原语）
- 图层：`insert-layer`（可带 `index`，默认追加顶部）、`remove-layer`、`move-layer`、`focus-layer`、`set-layer-visible`、`set-layer-detached`
- 运行时（不进 undo）：`scroll`（用 `isRuntimeCommand` 判断）

`LayoutDoc` 是纯可序列化数据；滚动偏移、拖拽预览、fill/expand、settings 打开状态、宿主偏好不进文档。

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
    dragThreshold, dragSource, dragPreview, autoScroll, resizeStep,
    keymapModifier, chipLongPressMs, splitterLongPressMs, exclusiveShortcut,
    middleClickClose, threeFingerScroll, drag, resize, keyboard,
    i18n, onDragOut,
  } | false,
  hooks: {
    renderBackground, renderPane, renderPaneTitle, renderPaneActions, renderStripChip,
    renderPipeSettingsActions, pipeSettingsTabs, renderPipePreferences,
    paneExclusive, paneTypes, paneTypeRegistry,
  },
  callbacks: {
    onCommand, onFocus, onActivate, onThemeChange, onDensityChange,
    onAddPane, onPipeLabelClick, onPipeRenameRequest, onResetAll, onAfterRender,
  },
});
```

`LayoutHandle`：

- `element`
- `layout`: `doc`, `geometry`, `options`, `update(doc)`, `setOptions(partial)`, `onUpdate(listener)`, `invalidate()`
- `dom`: `getNodeElement`, `getPaneElement`, `getLayerElement`, `getPaneParts`, `getPipeParts`
- `controls`: `isPaneExclusive`, `setShowSplitters`, `setDragPreview`, `setInputExclusive`, `toggleInputExclusive`, `inputExclusive`, `setTheme` / `themeMode` / `theme`, `setDensity` / `densityMode` / `density`, `setCameraAnimation` / `cameraAnimation`, `centerActive`, `setCameraCenter` / `cameraCenter`, `requestFullscreen`, `scrollOffsets`, `restoreScroll`, `scrollToPane`, `focusPane`, `activate`
- `overlays`: `openPipeSettings(pipeId, tabId?)`, `pipeSettings`, `toggleFill`, `exitFill`, `fill`, `togglePipeExpand`, `expandedPipe`
- `destroy()`

`createPaneTypeRegistry(definitions, options?)` 将 pane 类型声明为工厂定义（`id`、`label`、`builtin`、`defaultTitle`、`renderPane`/`renderPaneTitle`/`renderPaneActions`/`renderStripChip`、`exclusive`）；返回的 registry 提供 `entries/get/resolve/options()/hooks()`，可直接通过 `hooks.paneTypeRegistry` 挂载。Pane 实例与清理函数不会进入 `LayoutDoc`。

### 行为要点

- **激活**：`handle.controls.activate(target, options)` 是统一激活原语（Pane 或 Pipe；`camera: "none" | "nearest" | "start" | "center"`，`focusDom`、`emitCommand`、`closeSettings`）。点击窗格仅聚焦激活，不自动滚动。
- **Layer / 背景**：Layer 可见性是一等字段（`visible:false` 隐藏但保留 DOM/滚动/编辑器状态），显示不抢焦点，隐藏 active 层自动回退到最顶层 live 层，隐藏/解除 detached/移除最后一个 live 层被拒绝；即使 host CSS 设 `pointer-events:auto` 隐藏层也不命中。`move-layer` 保持 active pane/焦点不变，DOM 顺序与 `zIndex` 同步到 `layers` 数组（背景 `z0`，层从 `z1` 起）。宿主通过 `hooks.renderBackground(slot)` 在 `.nl-root > .nl-background` 挂壁纸/背景（不进入 `LayoutDoc`、不参与焦点/undo，清理函数在 destroy 调用）；任意窗格内容仍走 `paneType` registry/hooks，不把 `renderFactoryFunc` 放进文档。pop-out 切片强制显示其 detached 层，主文档的 `visible` 与 `detached` 正交。
- **分割条**：默认不可见但始终可交互；悬停/拖动时真实节点本地 `::after` 显示虚线/渐变高亮与连体 resize bbox（无 JS overlay）。长按松手在 `extend ↔ resize` 切换全局模式；**双击 flow 轴边缘循环 100% → fit-content → 100%**：当前 `size` 已是数值上限（继承 `maxLength`，`null`/无限制回退父可见 100% inner 长度）时切到 `fit`，其余（默认/隐式 fit/`fit`/`fill`/其他数值）先切到该 100% 上限；交叉轴边界仍不响应双击；末尾 trailing edge 仅 extend。**交叉轴边缘统一规则**：根 pipe 的每个直接子节点始终有下方（x 流）/右侧（y 流）交叉轴边缘，无论是否唯一子节点或是否满高——拖拽向内容区内侧收缩 `crossSize`、再拖回可恢复，组/解散后提升回根的 pane 也保持同一行为；嵌套子节点仅在 `crossSize` 小于父 pipe 可见交叉轴（已收缩）时显示该边缘。边缘拖拽/方向键/Home/End 调整该节点 `crossSize`（`resize-nodes` 单步 undo，带 ARIA 值）；流轴尾边与交叉轴尾边正交，分别调整 `size` 与 `crossSize`，四角对角点拖拽则同时调整两轴。
- **拖拽**：`label` 紧凑标题 chip 或 `element` 整棵 DOM 克隆预览；4px 阈值；拖出布局调用 `onDragOut`，默认 `"pip"` 时 demo 打开 Document PiP（不支持时回退）；`wrap-pane`/`group-panes`/`move-pane` 保持单次 undo 与尺寸记忆。当指针真正离开布局根且解析后的 `dragOutPopout !== "none"` 时，DOM 适配器内置在布局内显示高对比提示 **`.nl-popout-hint`**（主文案 `松开可独立弹窗` / `Release to pop out` + 当前方式标签，如画中画/新窗口/新标签页，带 `data-drop-kind="popout"`/`data-popout`）；`"none"` 或普通布局内目标不显示，拖回布局内或结束立即移除。该提示属于 builtin 交互能力，demo 只提供 `onDragOut` 实现。
- **Drop 视觉**：不整块涂色；edge 插入线（4px + 端点 caps/halo）、pipe body/空目标指针旁 `.nl-drop-hint`、内层菱形/外层 X 楔形；均带 `data-drop-*` 语义属性并支持 forced-colors/reduced-motion。
- **Strip 与设置面板**：root 设置面板是受保护的 runtime 竖向 tabs pipe，包含居中内嵌阅读列（默认 720px，可拖左右手柄调宽/双击恢复，受 root `maxLength` 上限）。**设置 pipe 的 tabs 栏跟随被设置 pipe 的解析 `stripPosition`（bottom / top / left / right）**：左右时变为竖排侧栏，内容区相应收窄；tabs 模式的方向键导航/重排/自动滚动也按轴适配。目标 `stripPosition=left` 时设置面板紧跟左侧条带（不再整体被挤到右侧），right 保持贴右。**设置 pipe 内各分区全量展示：`nl-settings-pane`、标签树、历史列表、快捷键列表等均不设 `max-height`/内部滚动**，由外层设置管道原生滚动、底部 tabs 快速跳转；在 `flow: scroll ↔ tabs` 切换时保留当前可见分区与相对滚动偏移（scroll 模式下按当前顶部锚点 pane 计算，tabs 模式下保留单 pane 内滚动位置；切回 scroll 时重定位到同一 pane 槽位 + 相对偏移），不跳到别的 pane；tabs 模式下显式点击 chip 切换到某分区时该分区回到顶部。字号与间距统一走 layout 字号/间距 token（header/body/表单/列表随密度缩放；宿主偏好和 pane 内 mock 内容同样使用 `--layout-font-size*` / `--ui-font*`，无写死 px）。root 分区：`tabs`（标签页）、`preferences`（偏好，包含原生 pipe 表单 + 宿主通过 `renderPipePreferences` 注入的偏好）、`history`（demo 历史）、`keys`、`import json`；非 root 仅 `tabs` + `preferences` 与尾部真实 `<button>` “根设置”链接。设置内重排/拖拽只在设置 pipe 内有效，不改文档。
- **滚动记忆**：根设置面板会在关闭/切换 pipe 设置后临时记忆滚动位置，下次重新打开恢复；显式跳转某个 tab 则不恢复旧偏移而滚动到目标 tab。
- **Pop-out**：`openSurface` / `mountPopoutPage` 支持 `layer`（文档内临时 carrier 层）、`pip`（Document PiP 同 realm 挂载）、`window`/`tab`（`BroadcastChannel` 批量命令桥接，主窗口校验并原子 undo）；关闭恢复分支到原槽位/尺寸，导出/存储会剔除 carrier 层。
- **主题/密度/相机**：三套主题（`auto` 跟随 `prefers-color-scheme`、`day` 水墨、`night` OLED、`warm` 护眼）、密度（`auto`/`compact`/`default`/`touch`）；公开 CSS 变量覆盖仍生效。相机滚动动画可配置并由用户输入打断，遵守 `prefers-reduced-motion`。
- **可访问性**：普通 strip 为 navigation + 按钮 `aria-current`；单栏分组树、嵌入 settings 的双模式（scroll navigation / tabs tablist）与键盘/roving tabindex、pane/root 标签关联、splitter 键盘调整与 ARIA 值、live region 拖拽播报均已实现。

主题、ARIA、交互审计与调研细节见 [`docs/UX.md`](./docs/UX.md)。

## 可选浮动窗口（`@niri-layout/floating`）

经典堆叠浮动窗口是独立可选包（不依赖 core/dom，零第三方运行时依赖；内部 i18n 与 dom 一致）。它**不把窗口写入 `LayoutDoc`**：窗口位置、z 栈、最小化/最大化在 `FloatingDoc` 中；需要统一 undo 的宿主自己组合两份不可变快照（demo 的 `createDemoHistory` 即示例，单次拖拽/缩放/停靠回布局只产生一步 undo）。pop-out 仍复用 `Layer.detached`/`BroadcastChannel` 协议。

- 纯入口 `@niri-layout/floating`：
  - `FLOATING_VERSION`、`createFloatingDoc(windows, { focusedId? })`、`emptyFloatingDoc`、`cloneFloatingDoc`、`getFloatingWindow`、`nextFloatingWindowId`、`validateFloatingDoc`、`repairFloatingDoc`、`serializeFloatingDoc` / `deserializeFloatingDoc`；
  - `applyFloatingCommand(doc, cmd)` 纯 reducer（非法/无变化返回同一引用）、`applyFloatingCommands`、`validateFloatingCommand`、`describeFloatingCommand`、`isFloatingFocusCommand`；
  - 命令：`add-window`、`remove-window`、`focus-window`（raise + 恢复 minimized）、`blur-window`、`move-window-in-stack`、`set-window-bounds`、`set-window-state`、`update-window`；
  - 几何：`resolveFloatingGeometry(doc, { workAreas? | getWorkArea?, minWidth?, minHeight? })` → `FloatingBox`（`rect` 为实际渲染矩形；maximized=工作区、normal 夹在工作区内且满足 `minSize`；minimized 仍保几何但 `visible:false`）、`clampFloatingRect`、`moveFloatingRect`、`resizeFloatingRect`（8 方向）、`resolveFloatingSnapTarget`（左右半屏 / 顶边最大化）。
- DOM 入口 `@niri-layout/floating/dom`：
  ```ts
  const floating = mountFloating({
    root: layoutHandle.element,           // 容器；overlay 追加为 .nl-floating-root
    doc: floatingDoc,
    renderWindow(windowId, slot, window) { // 返回 cleanup；最小化/移动保留 DOM
      return renderMyContent(window, slot);
    },
    onCommand(cmd) { /* 宿主应用并 update(floatingDoc) */ },
    getWorkArea(window) { return { x: 0, y: 0, width, height }; }, // 或 workAreas
    i18n,
    onFocusChange(id) { /* 焦点仲裁 */ },
    onRequestDockBack(window) { /* 停靠回布局 */ },
    // 可选 onRequestClose / onRequestPopout；onRequest* 按钮按需出现
  });
  floating.update(nextFloatingDoc);
  ```
  - `FloatingHandle`：`element`、`container`、`doc`、`update`、`setI18n`、`setTheme`、`setDensity`、`focusWindow`、`blurWindow`、`minimizeWindow`、`restoreWindow`、`toggleMaximize`、`closeWindow`、`getWindowElement`、`getWindowBody`、`destroy`。
  - 标题栏（拖动、双击最大化/还原、按钮最小化/最大化/关闭，可选 popout/dockBack）、8 方向缩放把手、边缘吸附虚线预览、最小化窗口底部 dock（点击还原并聚焦）、键盘 `方向键` 移动 / `Ctrl+方向键` 缩放（`Shift` 1px 步进）/ `Esc` 取消手势。Pointer Events + `setPointerCapture`；拖动/缩放预览 rAF 合帧，`pointerup` 只提交一条命令；最小化保留窗口 DOM 与 iframe/编辑器状态（`hidden`/`inert`/`aria-hidden`）。
  - 样式 `FLOATING_STYLES` / `ensureFloatingStyles`：挂载在 `.nl-root` 内自动继承主题/密度与 `--layout-*`；独立挂载可用 `theme`/`density` option 或 `setTheme`/`setDensity`（OKLCH token，`data-floating-theme`/`data-floating-density`）。标题栏操作按钮位于 resize 命中带之上避免误触；无强制动画，遵守 reduced-motion 环境默认无过渡。
  - `createFloatingFocusArbiter({ setLayoutInputExclusive, onChange? })`：`focusFloating(id)` 进入浮动焦点并把布局切到 runtime exclusive input（`handle.controls.setInputExclusive(true)`，阻止布局快捷键/手势），`focusLayout()`/`focusFloating(null)` 释放；宿主点击布局区域时调用 `blurWindow`/`focusLayout` 即可完成互斥焦点。
- **布局 pane/pipe ↔ 浮动窗口层切换（`Alt+V`）**：demo 的 `toggle-floating` 动作（默认 `Alt+V`，可在 Keys 重绑）把当前活动 pane 或通过 `window.__niriDemo.toggleFloating(nodeId)` 指定的任意 pane/pipe，在默认 niri-layout 滚动层与浮动窗口层之间切换；浮动窗口若来自布局树，`paneRef.layerId` 指向 `LayoutDoc` 中一个 `detached: true` 的 carrier layer/root pipe，内容通过隔离的 `mountLayout` 真实渲染为迷你 niri 布局（焦点/键盘/缩放/设置仍同步回主文档与历史）。浮出时 `move-pane`/`move-pipe` 带 `keepSourcePipe: true` 保留源容器（避免自动 ungroup 破坏原分组），切回时按运行时 origin + fallback anchor 还原原父管道/槽位尺寸/焦点并移除 carrier 层；两种变更与浮动窗口 `add/remove-window` 合为**一步组合 undo/redo**。浮动 overlay 在浮出时自动打开；浮动焦点时动作豁免布局 `inputExclusive` 仍可用，输入法/编辑器内按既有 typing guard 让键；关闭来自布局的浮动窗口会同时移除 carrier 层（可撤销）；重载后按 carrier root 内容回退停靠到当前活动布局。
- demo 工具栏 **Floating / 悬浮窗** 按钮切换 overlay demo（默认隐藏，状态独立持久化到 `niri-layout-demo/v0.1.0/floating`）：两个示例窗口、拖动/缩放/吸附/最大化/键盘、最小化 dock 与 DOM 保留、停靠回布局（布局+浮动单步组合 undo）、`Copy/Export JSON` 的顶层 `floating` 字段可导入导出。

## Demo 快捷键（默认，Alt ≈ niri Super）

demo 的快捷键在输入框/textarea/select/contenteditable（含 CodeMirror）内自动让键；动作可在根设置 `快捷键` 面板重新绑定/清除/恢复，覆盖存 `localStorage["niri-layout-demo/shortcuts"]`。顶栏的 **GitHub 图标**与 **`?`（F1 帮助）按钮**现在位于可横向滚动的 `#actions` state 组内（`Flow` 之前），不再固定在右上角。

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
| 浮出图层弹出（拖动出布局默认 PiP） | `Alt+P` |
| 浮动 / 取消浮动当前 pane 或 pipe（浮动窗口层 ↔ 默认 niri-layout 滚动图层） | `Alt+V` |
| 独占输入（运行时输入独占） | `Ctrl+Shift+Enter`（可在 Keys 重绑；绑定失效时仍可用 `handle.controls.toggleInputExclusive()`） |
| 复制 JSON / 导入 JSON / 主题 / 密度 | 未分配（仅这 4 个未分配动作显示在 Keys；工具栏按钮仍可点击） |
| 快捷键设置 / 帮助 | `Alt+/` / `F1` |
| CodeMirror：运行 / 删除当前行 / 补全 | `Ctrl+Enter`（`Mod+Enter`）/ `Shift+Backspace` / `Alt+Space` |

> 说明：原按键需求中 `Alt+T`（添加窗格）与 `Alt+t`（流模式）在规范化组合键中冲突（大小写不敏感）；这里保留 `Alt+T` 给添加窗格，将流模式设为 `Alt+W`。空布局提示（NO PANES）里的“或按…”会实时读取当前 `add-pane`/新建标签页键位（重绑/清除后同步更新）。恢复出厂设置是 `reset-layout` 命令，可直接撤销/重做。Keys 列表不再列出无快捷键的工具栏/弹出动作（添加管道、重置、PiP/新窗口/新标签页弹出、拖拽预览、编辑器切换），只保留上述 4 个未分配动作与可配置的独占输入行。

核心布局导航仍保留 `Alt+Arrow`、`Alt+H/J/K/L` 等（见 `@niri-layout/core` 的 `LAYOUT_KEYBINDINGS`）；与 demo 动作同组合时 demo 动作优先。

## Demo：偏好、历史与 JSON 导入导出

- 根设置 **偏好**（`data-settings-embed-tab="fields"`）合并了原生管道字段（identity / Global / Inherited traits，全部枚举为 radio，max/default/min 输入带校验）与宿主偏好（主题、密度、拖拽预览、Shell 编辑器、语言、铺满布局边缘 flush、允许布局溢出）。**宿主偏好（Demo 偏好）位于 Global section 内**；只有 2 个选项的偏好（拖拽预览、Shell 编辑器）使用 radio，3 个及以上选项（主题/密度/语言）保持 `<select>`。宿主偏好不写入 `LayoutDoc`、不被管道继承，单独存 `localStorage`。
- **历史**：操作历史视图已移入根设置 `history` 分区（不再是可插入的文档 pane 类型），支持撤销/重做/点击历史行跳转。
- **新标签页类型**：选择器第一行是内置 `shell`、`blank`、`iframe`，第二行是宿主类型；顶栏 `<select>` 同序；`newPaneType` trait 驱动所有默认新建入口。
- **偏好与 JSON**：`复制 JSON` / 设置里的 **导出并复制** 输出 `LayoutDoc` 顶层字段 + `preferences` 对象 + `floating` 浮动文档（可选）；**加载** 接受纯 `LayoutDoc` 或带 `preferences`/`floating` 的对象，加载布局并恢复合法偏好/浮动窗口。快捷键覆盖仍独立保存于 `localStorage["niri-layout-demo/shortcuts"]`，不进入导出 JSON。运行时 pop-out carrier 层不会进入存储/导出；浮动文档另存 `niri-layout-demo/v0.1.0/floating`。
- **自动语言**：语言偏好默认 `Auto (browser)`，无显式存储时按 `navigator.languages` 映射 `zh_CN`/`en_US`，监听 `languagechange` 实时切换；显式选择持久化到 `localStorage["niri-layout-demo/locale"]`。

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

- 不是通用 OS 合成器 / docking workbench：可选 `@niri-layout/floating` 只提供经典堆叠浮动窗口（移动/8 向缩放/吸附/最小化/最大化/焦点/z/dock-back），不做多显示器系统级窗口管理、跨源 pop-out、Wayland layer-shell 协议、图布局算法；不依赖 Dockview/wmkit/deskpane（候选审计见 `TODO.md` 与 `docs/UX.md`）。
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
- 浮动窗口库审计（2026-12 registry/GitHub 快照）：`@surdeddd/wmkit`（裸 `wmkit` 不存在）架构上最接近 headless 状态机，但 single-maintainer/0.x 与独立 undo/focus/keymap 不适合作为基础依赖；`deskpane`、`@donneko/window-system` 因 DOM 自持/成熟度/iframe-only 被拒；`dockview` 是成熟 docking workbench，非自由浮窗 WM。最终 Phase 2 采用自研纯模型 + 原生 DOM 控制器，不包含第三方代码。

## License

[`MIT`](./LICENSE) © 2026 AClon314
