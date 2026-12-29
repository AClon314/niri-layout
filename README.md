# niri-layout

在线 Demo：<https://AClon314.github.io/niri-layout/>

`niri-layout` 是一个 **niri / Dockview 风格的空间布局引擎**：无头 core + 原生 DOM adapter。
它用「图层（Layer）→ 管道（Pipe = 标签组 + 滚动隧道）→ 窗格（Pane）」描述可滚动的平铺工作区，
支持标签组嵌套、拖拽重组、弹出窗口、无限画布相机、图层属性与 Mod+ 指针手势、主题/密度、快捷键与宿主定制；不绑定框架，也不接管原生滚动。

```text
Layer (z 栈；每层 rootId 指向 Pipe 或 StackNode 图层组，可独立弹窗 PiP / 独立窗口 / 新标签)
  ├─ Pipe (flowAxis x|y；scroll 堆叠滚动 或 tabs 仅显示当前 tab；ungroupable?/floatable?/popoutable?)
  │    ├─ Pane（叶子窗格；closeable?/floatable?/popoutable?，可选 stackId 附着窗格内叠加栈）
  │    ├─ Pipe（嵌套标签组）
  │    └─ StackNode（嵌套 z 堆叠容器）
  └─ StackNode（PS 风格图层组：items[] 按底→顶堆叠，支持 follow 跟随或钉住父滚动框/相机）
```

## 安装与构建

当前仓库版本为 **`0.1.0`**，尚未发布 npm；推荐在 monorepo 中通过 workspace 引用：

- `packages/core` `@niri-layout/core`：零依赖、无 DOM 的模型/几何/命令/历史/视图投影；提供零 `Pipe` 依赖的轻量堆叠图层子入口 `@niri-layout/core/stack`（`createStackLayout`/`applyStackCommand`/`createStackHistory`/`computeStageGeometry`/`createStackLayerManagerDataSource`/画布与移动规划，打包体积较完整版缩减 ~58%）。
- `packages/dom` `@niri-layout/dom`：原生 DOM 挂载与交互（仅依赖 core + 内部 i18n）；提供零 `Pipe`/Splitter/DnD/Settings 依赖的轻量堆叠图层子入口 `@niri-layout/dom/stack`（`mountStage`/`mountStackLayerManager`/`STAGE_STYLES`/`ensureStageStyles`，打包体积较完整版缩减 ~84%）。
- `packages/i18n` `@niri-layout/i18n`：纯 JSON 中文/英文词典与零依赖 helper。
- `packages/shell` `@niri-layout/shell`：零 DOM/零 Node 的无头 JS shell 核心（Host API、runner、状态存储、inspector、补全、launcher/session；仅依赖 core + i18n）。
- `packages/tui` `@niri-layout/tui`：宿主无关终端渲染包（依赖 core + i18n + `polyterm-js`；Unicode 宽度/颜色/CellGrid/TuiFrame/ANSI 输入与 node driver 转发自 `polyterm-js`；全模型布局渲染、TUI hit map；`@niri-layout/tui/ansi` 重导出 `polyterm-js/ansi|input|node`，`@niri-layout/tui/shell` 提供基于 headless shell 的 launcher/REPL 交互；主入口零 Node/DOM/计时器全局）。
- `polyterm-js`（已抽离至独立 sibling 仓库 [`../polyterm-js`](../polyterm-js)，无 scope，发布名 `polyterm-js`）：零 `@niri-layout/*` 与第三方运行时依赖的通用终端基元库（宽度、OKLCH 颜色、CellGrid/TuiFrame、ANSI、图像、流式输入解析、手势；隔离适配子路径 `./node`、`./xterm`、`./fresh`），核心可在 Browser/xterm.js、Node/Bun、QuickJS 运行；`./fresh` 提供 Fresh 虚拟缓冲适配（`mountTuiInFresh`、`defineMode` 键位/鼠标/滚动/resize/buffer_closed、`freshKeySpec`、UTF-8 字节列→显示列、`TuiFrame` 样式条目）。原 `@niri-layout/fresh` 已移除并并入 `polyterm-js/fresh`；本仓通过 `"polyterm-js": "link:polyterm-js"` 依赖：先在 `../polyterm-js` 运行一次 `bun link`，本仓 `tsconfig.base.json` 的 `customConditions: ["source"]` 与 `fresh:build` 的 `--conditions=source` 会命中其 `"source"` export condition，直接消费 `../polyterm-js/src/*.ts`，无需预构建 `polyterm-js/dist/`。
- `packages/dom` 子路径 `@niri-layout/dom/shell` / `@niri-layout/dom/codemirror`：可选 DOM shell 编辑面与唯一 CodeMirror 6 适配层（可选 peerDependencies，动态 import；主入口保持隔离）。
- `packages/demo`：统一验收 demo（Web Vite + Playwright、TUI `bun run tui`、Fresh 插件 `bun run fresh:build`；不发布）。

```bash
bun install
bun run demo        # Web 本地试用，Vite 开发服务器
bun run tui         # 交互式 TUI demo（--snapshot/--scenario/--theme/--lang）
bun run fresh:build # 构建 packages/demo/dist-fresh/niri-layout.js（Fresh IIFE 插件）
bun run e2e:tui     # @microsoft/tui-test 真实 PTY 验收 TUI demo
bun run e2e:fresh   # fresh:build + 真实 fresh 0.5.13 隔离 XDG PTY E2E
# 构建 5 个发布包（core/i18n/shell/dom/tui）用 bun run build；构建发布包、demo 与 Fresh 插件用 bun run demo:build && bun run fresh:build（polyterm-js 直接消费 ../polyterm-js/src/*.ts，无需预构建 dist/；在 ../polyterm-js 运行一次 bun link 即可）
```

各包 `exports` 的 `bun`/`development` 条件指向 `src/`，`types/import/default` 指向 `dist/`；
Vite 开发直接消费 TS 源码，生产构建消费 `dist/`。

## 快速开始

**试用 demo**：按 `Alt+T` 新建窗格，拖动标题栏到另一窗格中央组成分组。按 `Alt+V` 把当前窗格/管道浮为内置窗口图层，再按一次停靠回布局；按 `Alt+Shift+V` 按当前方式打开独立弹窗。`Alt+Shift+L` 打开图层面板；按住 `Alt`（可在 Keys 快捷键列表的 `Mod+ 修饰键` 行改为 Control/Meta）进入 Mod+ 指针手势：左键拖当前目标窗格/管道、右键相对调整大小、滚轮上下选择父级；`Alt+中键` 平移画布。点击条带上的 `niri` 打开根设置；`F1` 查看帮助。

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
| **Layer** | z 栈中的独立工作空间：`id`、`rootId`（`Pipe` 或 `StackNode` 图层组）、`activePaneId`、`visible?`（省略=true）、`detached?`、`name?`（trim 非空，省略回退 id）、`opacity?`（0..1，默认 1 省略）、`pointerEvents?`（`"auto" \| "none"`，默认 auto 省略；`none` = 鼠标穿透/锁定）、`follow?`（`boolean`，省略=true 随画布相机平移；`false` 钉住视口/HUD 且不计入 `canvasBounds`，仍可显式移动）、`world?`（`{x,y}`，默认 0,0 省略，画布世界坐标）、`window?`（`{width,height,state?}`，省略 = 画布图层；`state` 省略=normal、`"minimized"`/`"maximized"`）。`layers` 数组顺序即 z（底→顶）；live = `visible !== false && !detached && !minimized`；interactive = live 且 `pointerEvents !== "none"`。`activeLayerId` 必须指向 interactive live 层，文档至少保留一个 interactive live 层；只有它接收输入。隐藏层保留 DOM/状态但 `data-layer-hidden`、`inert`、`aria-hidden`、不可见且不命中；穿透层保持可见但 `pointer-events:none`、不接收输入/焦点、不计入 active 回退候选，也不触发 `focusLayer`/相对层切换。无 `Layer.style`（视觉样式由 host/CSS 管理）。 |
| **Window Layer（内置窗口图层）** | 带 `Layer.window` 的一等图层（不是独立文档/包）：`window.width`/`height` 是 normal 恢复尺寸（positive finite），省略 `state` = normal；`maximized` 由 DOM 钉在当前视口、`minimized` 不 live/不交互且不参与 canvas bounds，但保留 DOM/状态；位置由 `Layer.world` 决定，层级由 `layers` 顺序决定。省略 `window` = 全画布/视口图层。全无 interactive live 层时 `ensureInteractiveLiveLayer` 会把顶层窗口恢复 normal 并保留尺寸。 |
| **Pipe** | 同时是标签组与滚动隧道：`flowAxis: "x" \| "y"`，`flow: "scroll" \| "tabs"`，`label`（`pipeName`，默认 root `niri` / 嵌套 `Group N`），`color`，`children`，`ungroupable?`（默认 true 省略；`false` 阻止拆组/解散/拖出子项，用于受保护容器如 `_settings`）、`floatable?`/`popoutable?`（默认 true 省略；`false` 禁止浮动/弹窗并沿祖先/后代传播保护）。每个 root pipe 永远显示 strip（横向/纵向、0/1/多个子节点）；非 root pipe 在 `children.length > 1` 时显示 strip。 |
| **StackNode** | 解耦的 z 堆叠容器（`kind: "stack"`）：`items: StackItem[]`（`id`/`nodeId`/`name?`/`visible?`/`opacity?`/`pointerEvents?`/`follow?`/`world?`）、`activeItemId`。可作为顶层 `Layer.rootId`（PS 风格图层组）、嵌套在 `Pipe.children` 内，或通过 `Pane.stackId` 附着在窗格内部；嵌套在可滚动容器内时 `follow: true` 随内容滚动、`follow: false` 钉住容器视框。 |
| **Pane** | 叶子窗格：`title`、`paneType`（宿主自定义字符串）、`size`、`crossSize`、`minWidth`/`minHeight`、`closeable?`（默认 true 省略；`false` 禁止关闭/移除）、`floatable?`/`popoutable?`（默认 true 省略；`false` 禁止浮动/弹窗）、`stackId?`（可选窗格内 `StackNode` 叠加栈）。 |
| **`_` 隐藏前缀约定** | id 以 `_` 开头（`isHiddenId`）的图层/节点/栈项默认对用户隐藏（如 `_settings`、`_layers`）；`LayoutHistory` 默认 `syncHidden: false`（隐藏对象命令不进撤销栈、`stripHiddenFromDoc` 导出时剔除，undo/redo 经 `preserveHiddenEntities` 保留其状态），开启 `setSyncHidden(true)` 后统一纳入撤销与导出。 |
| **Size** | `size` 沿父 pipe `flowAxis`：`number \| "fit" \| "fill"`；省略时使用父 pipe 的 `defaultLength`。`crossSize` 沿交叉轴：`number \| "fit" \| "fill" \| CSS 长度`（x 父默认 `100cqmin`，y 父默认 `"fill"`）。 |
| **Strip** | `stripPosition: "bottom" \| "top" \| "left" \| "right"`（默认 bottom）；strip 厚度与 `scrollPadding` 从盒中扣除后得到 `NodeBox.inner`。 |


**Layer 扩展字段与不变量**：

- 字段校验/规范化：`name` 必须 trim 非空（空串/非法丢弃），`opacity` 必须是 0..1 有限数（`1` 省略），`pointerEvents` 仅 `"auto"`/`"none"`（`auto` 省略），`world` 必须是仅含有限 `x`/`y` 的 plain object（`0,0` 省略），`window` 必须是仅含 positive finite `width`/`height` 与可选 `state: "minimized" | "maximized"` 的 plain object（无额外键；normal 省略 `state`）；`repair`/`serialize` 按上述规范化并丢弃未知/非法字段。
- helper：`resolveLayerOpacity`、`resolveLayerPointerEvents`、`resolveLayerWorld`（返回新副本）、`resolveLayerWindow`（返回新副本或 `null`）、`isLayerWindow`、`isLayerWindowMinimized`、`isLayerWindowMaximized`、`isLayerInteractive`；`isLayerLive` = `visible !== false && !detached && !minimized`；`interactiveActiveLayerId` / `ensureInteractiveLiveLayer`（保留历史别名 `liveActiveLayerId` / `ensureLiveLayer`；全被阻止时会把顶层窗口恢复 normal 并保留原尺寸）。锁定时 `activeLayerId` 自动回退最顶层 interactive live；`focusPane` 对穿透/隐藏/minimized 层只更新该层自己的 `activePaneId`，不改 `activeLayerId`；全部可见层锁定时 repair 解除最顶层 live 层的穿透；`insertLayer` 校验并规范化新字段（含 `window`），hidden/through/minimized 插入不抢 active。
- 新命令（均可撤销、校验、no-op 返回同 doc 引用、带 `describeCommand`）：`setLayerName { layerId, name: null|string }`（trim、空串/`null` 清除）、`setLayerOpacity { layerId, opacity: null|number }`（`null`/`1` 清除）、`setLayerPointerEvents { layerId, pointerEvents }`（禁止锁定最后一个 interactive live 层）、`setLayerWorld { layerId, world: null|{x,y} }`（`null`/`(0,0)` 清除）、`setLayerWindow { layerId, window: LayerWindow|null }`（`null` 清除为画布层；规范 `state` 省略；会拒绝使文档失去最后一个 interactive live 层的变更）、`setLayerWindowState { layerId, state: "normal"|"minimized"|"maximized" }`（要求已有有效 `window`；`normal` 清除 `state`；使最后一个 interactive live 层消失时拒绝；active 被最小化时自动回退 interactive live 层）。
- `ViewLayer` 增加 `name?`/`opacity`/`pointerEvents`/`interactive`/`world`/`window`（world/window 为新副本）；shell `LayerInfo`/`ShellLayerPatch`/`LayerSearchQuery` 支持 `name`/`opacity`/`pointerEvents`/`interactive`（`layer.set` 生成对应命令，`name:null`/`opacity:null`/`pointerEvents:"auto"` 清除；窗口字段尚未暴露给 shell API）；TUI 图层列表显示名称、active/hidden/through/out 状态与不透明度。
- `filterDocForLayer` 切片删除 `visible`/`detached` 及画布展示字段 `world`/`opacity`/`pointerEvents`/`window`（切片始终可交互且从本地原点开始），保留 `name`、其它全局字段与 `ui`（强制 `ui.fullPage=false`），主文档原值不变。

**无限画布与相机（runtime）**：

- `Layer.world` 是图层世界坐标；`canvasFrameForLayer` 决定世界 frame：普通画布层 = `world` 原点 + viewport 尺寸；normal window layer = `world` + `window.width`/`height`；maximized window layer = `{x:0,y:0,width:viewportWidth,height:viewportHeight}`（DOM 再钉到当前视口）。`LayerGeometry.frame: CanvasRect` 为该世界坐标 frame；`NodeBox` 仍是 layer-local（不含 world 偏移）。`LayoutGeometry.canvasBounds` 是所有 live 层 frame 的并集（live = `visible && !detached && !minimized`，包含 pointer-through 可见层与正常/最大化窗口层，排除 hidden/detached/minimized；无 live 层为 `null`）。
- core `canvas.ts` 纯 helper：`computeCanvasBounds`、`resolveCameraBounds`、`clampCanvasCamera`、`panCanvasCamera`、`canvasFrameForLayer`、`canvasCameraForRect`（类型 `CanvasRect`/`CanvasBounds`/`CanvasCamera`/`CanvasCameraBounds`）。相机视口 `[x,x+vw]×[y,y+vh]` 必须完全落在内容 bbox 四周各扩 100% 视口的允许域内：`minX=left-vw`、`maxX=right`、`minY=top-vh`、`maxY=bottom`——每个方向最多可平移一屏，可让所有图层刚好全部移出屏幕后停止；空内容回退视口矩形。
- DOM 结构为 `.nl-root > .nl-canvas > .nl-layer`：相机用 `.nl-canvas` 的 `translate3d(-cam.x,-cam.y,0)`，layer 按 frame 定位并带 `data-layer-opacity`/`data-layer-pointer-events`/`data-layer-name`（非零 `data-layer-world-x/y`）、opacity 内联与可选 `aria-label`；窗口图层另带 `.is-window`/`data-layer-window="true"`/`data-window-state="normal|minimized|maximized"`，maximized 的 `left/top` 随相机同步钉在当前视口，minimized 带 `data-layer-minimized="true"`/`.is-layer-minimized`（`inert`/`aria-hidden`/hidden，不命中）。隐藏层仍保留 DOM/inert/aria-hidden/visibility+opacity important；非 active 仍 inert + pointer-events none；穿透层始终 `pointer-events:none`。
- “无限画布”当前是 **pan-only**（无 zoom），图层只能通过新图层自动排布或命令定位，跨层同时交互仍未开放（单一 active interactive 输入模型）。架构选择 **B**：Layer（含内置窗口图层）持有世界坐标与窗口几何 + host/runtime camera + core 共享纯 spatial helper；窗口与图层同属一份 `LayoutDoc`，不再维护独立窗口文档/包或双文档组合历史。未来若扩展统一场景投影，走共享 spatial/scene 层而不改变文档/命令。
- 相机是 runtime 状态，不进 `LayoutDoc`/undo：`controls` 提供 `getCamera`/`setCamera(camera,{animate?})`/`panCamera(dx,dy,{animate?})`/`fitCamera({animate?})`/`revealLayer(layerId,{animate?})`/`getCanvasBounds`；doc 更新/窗口 resize 自动重新 clamp 相机并更新 layer frame；rAF 动画遵守 reduced-motion / `data-camera-motion="off"` / camera animation 关闭，文档/打印投影令 `.nl-canvas transform:none` 并取消动画，退出恢复相机。demo 新图层放在当前 live bbox 右侧 +64px，`focusLayer`/`toggleOverlay` 调用 `revealLayer`，图层面板提供适应画布按钮。

**17 个可继承 Pipe traits**（省略继承父 pipe，显式覆盖，`null` 重置/默认；原全局设置字段全部迁入 Pipe，`LayoutDoc` 顶层不再保存这些字段）：

- `flow`（默认 `"scroll"`，`null` → 默认）
- `gap`（非负 number 或 CSS length token：`0`/`8px`/`50%`/`2cqmin`/`1vw` 等，或显式密度感知别名 `"var(--layout-gap)"`；`%` 相对 pipe inner flow extent，cqmin/cqmax 相对容器，vw/vh 相对 viewport，`var(--layout-gap)` 用 `LayoutOptions.gap`；默认 `null` → 根 `--layout-gap`（随 density 8/6/12px 变化）；`isGapValue`/`resolveGapPx`）
- `stripPosition`（`null` → `"bottom"`）
- `maxLength`（默认 `"100%"`，相对父 pipe 扣 strip+scrollPadding 后的 inner 长度；`null` = 无限制）
- `defaultLength`（root 横向默认 `"50%"`，纵向 pipe 默认 `"fill"`；支持 CSS 长度/`"fit"`/`"fill"`；只从同轴祖先继承，`null` 重置为轴默认）
- `fillMinLength`（默认 `"33%"`；只从同轴祖先继承；`fill` 子项软下限：每份将低于此值时保持已有份额、新子项追加并滚动，百分比按每屏 N 个（`33%` ≈ 3）不受视口/gap 影响，px 随视口自适应；`null` = 无软下限、始终均分）
- `minLength`（默认 `null` 不限制最小；与 `maxLength` 同时生效时最小优先）
- `newPaneType`（默认 `"shell"`；驱动空布局点击、`Alt+T`、strip/settings `+`、shell 省略 kind 等默认新建入口）
- `autoCloseEmpty`（默认 `true`；独立弹窗 carrier layer 没有任何 pane/pipe（carrier 根 children 为空）且解析为 true 时自动关闭窗口并同批移除 carrier layer（单步 undo）；false 保持空独立窗口打开。`planBranchDetach` 将来源全部 17 项解析 traits 带入 carrier root：pane 取 source parent pipe，pipe 取自身；与默认不同的显式写入，默认值省略）
- `resizeMode`（默认 `"push"`：splitter 拖拽只改前一个节点；`"split"` 同时改相邻两节点并保持总和；旧 `extend`/`resize` 无别名）
- `titleDoubleClick`（默认 `"niri"`：`"niri"` Full niri / root 回退原生全屏、`"web"` Web fill、`"screen"` 原生全屏）
- `singleTabsBar`（默认 `false`；`true` 时隐藏嵌套 group strip，只保留 root 唯一标签栏）
- `doubleClickInterval`（默认 `200` ms；双击最大间隔）
- `longPressDuration`（默认 `500` ms；鼠标/触摸/触控笔长按触发时长）
- `dragOutPopout`（默认 `"auto"`：电脑端优先 `"pip"`、不支持回退 `"window"`，移动端优先 `"tab"`；可显式 `"pip"`/`"window"`/`"tab"`/`"none"`；`"none"` 仅宿主内部禁用，DOM radio 不提供，解析为 none 时只读展示）
- `dragBackend`（默认 `"auto"`：`"auto"|"pointer"|"native"`；`"auto"` 按环境选择 Chromium 移动端 → `pointer`，其他 → `native`；DOM `resolveEffectiveDragBackend(doc, configured?)` 优先 pipe trait 显式值，auto 时 host `interaction.dragBackend` 其次，否则环境默认）
- `inputPriority`（默认 `shortcuts/gestures` 均为 `["layout","pane","host"]`；从高到低必须是三作用域排列）

`resolveResizeMode` / `resolveTitleDoubleClick` / `resolveSingleTabsBar` / `resolveDoubleClickInterval` / `resolveLongPressDuration` / `resolveDragOutPopout` / `resolveDragBackend` / `resolveInputPriority` 均可传可选 `pipeId`；省略时从活动交互层 root pipe（root 为 `StackNode` 时按 active/first 递归找 pipe）解析。8 个旧全局命令（`setResizeMode` / `setTitleDoubleClick` / `setSingleTabsBar` / `setDoubleClickInterval` / `setLongPressDuration` / `setDragOutPopout` / `setDragBackend` / `setInputPriority`）保留并支持可选 `pipeId?`，省略时写活动 root pipe，默认值清除该 pipe 显式字段；`setPipeTraits` 支持全部 17 项 + `inherit:true`。`defaultLength`/`fillMinLength` 通过 `resolveInheritedDefaultLength` / `resolveInheritedFillMinLength` 仅沿同轴祖先解析（`defaultLengthForAxis` 给出 x `"50%"` / y `"fill"`）；`estimateFillVisibleCount` 估算 `fillMinLength` 下整份可见数量；`equalizePipe { pipeId }` 清空该 pipe 直接子项的显式 `size`，恢复 `fill`/`defaultLength` 均分（可撤销、no-op 返回同引用）。`createLayout(input)` 顶层旧 8 字段仅作便利默认值写入初始 layer root pipe(s)（默认值省略），不会存入 `LayoutDoc`。

**唯一的文档级字段 `ui`**（不继承、禁止挂节点；branch payload 拒绝 document 字段）：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `ui` | 省略字段按默认解析：`theme:"auto"`、`density:"auto"`、`dragPreview:"label"`、`shellEditor:"auto"`、`flush:false`、`fullPage:false` | 白名单 UI 偏好（只序列化显式设置字段；不继承、禁止挂节点）。命令 `setUiPreferences` **历史中立**：不新增 undo 步、不清空 redo，撤销/重做保留当前 `ui`。 |

`LayoutDoc` 顶层只允许 `version`/`ui`/`layers`/`nodes`/`activeLayerId`；旧顶层全局字段会被 `validate` 报 unknown field、`repair` 丢弃、branch 校验拒绝。

`ui` 由 `resolveUiPreferences(doc)` 解析默认值；`preserveUiPreferences(target, source)` 在撤销/重做时保留当前 UI 偏好。`setUiPreferences` 在批量命令中也不进入 undo 记录/重放。非法或未知 `ui` 字段由校验报错、`repair()` 丢弃。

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
createPane(input) / createPipe(input) / createStack(input)
createHistory(doc, options?) → LayoutHistory   // 支持 syncHidden / setSyncHidden
applyCommand(doc, command)          // 纯函数；无变化返回同一引用
applyCommands(doc, commands)
validate(doc) / assertValid(doc) / repair(input) / serialize(doc) / deserialize(text) / clone(doc)
computeGeometry(doc, options?, measurement?) → LayoutGeometry
planLayoutAction(doc, geometry, action)
resolvePipeTraits(doc, pipeId) / resolveParentPipeTraits(doc, pipeId)
defaultLengthForAxis / resolveInheritedDefaultLength / resolveInheritedFillMinLength / estimateFillVisibleCount
resolveResizeMode / resolveTitleDoubleClick / resolveSingleTabsBar
resolveDoubleClickInterval / resolveLongPressDuration / resolveDragOutPopout
resolveInputPriority / resolveInputPriorityWinner / inputPriorityPrefers
resolveUiPreferences(doc) / preserveUiPreferences(target, source)
resolveLayerOpacity / resolveLayerPointerEvents / resolveLayerFollow / resolveLayerWorld
resolveLayerWindow / isLayerWindow / isLayerWindowMinimized / isLayerWindowMaximized
isLayerInteractive / interactiveActiveLayerId / ensureInteractiveLiveLayer
isPipeUngroupable / isPaneCloseable / isHiddenId / isHiddenCommand
stripHiddenFromDoc / preserveHiddenEntities
isDocDragBackend / resolveDragBackend / resolveGapPx / isGapValue
// 无限画布 & 通用移动系统纯 helper（canvas.ts / move.ts）
computeCanvasBounds / resolveCameraBounds / clampCanvasCamera / panCanvasCamera
canvasFrameForLayer / canvasCameraForRect
planMoveDelta / resolveMoveActionKind / createMoveSession / updateMoveSession / commitMoveSession
layoutIndex(doc) → LayoutIndex
createLayoutView(doc, options?) / createViewState / updateViewState
scrollPlanForNode(geometry, nodeId, align, current) / dropIndexInPipe(...)
// 分支 JSON 协议（跨布局/窗口分支导入安全校验；纯数据，不读写 DOM）
serializeBranch / parseBranchPayload / validateBranchPayload / validateBranchNodes
remapBranchIds / planBranchImport
// 懒加载/迭代/可取消异步树引擎（tabs 树、pipe-scoped layers 树、全局 layers 树；tree.ts / @niri-layout/core/tree）
iterateLayoutTree(doc, { scope, expandedIds?, expandAll?, showHidden?, maxDepth?, ... })
takeTreePage(iter, pageSize) / collectActivePathKeys(doc, scope)
searchLayoutTreeAsync(doc, { scope, query, limit?, chunkSize?, maxVisited?, signal?, yieldToHost? })
```

命令类型（`LayoutCommand`，除运行时 `scroll` 外都可撤销）：

- 节点/树：`insertPane`、`removePane`、`movePane`、`wrapPane`、`groupPanes`、`insertPipe`、`removePipe`、`dissolvePipe`、`movePipe`
- 堆叠与图层组：`groupLayers`、`ungroupLayers`、`insertStack`、`removeStack`、`insertStackItem`、`removeStackItem`、`moveStackItem`、`setStackItem`
- 焦点/尺寸：`focusPane`、`resizeNode`、`resizeNodes`、`resizePair`、`setNodeSize`（`size: null` 清除显式 size）、`equalizePipe { pipeId }`（清空该 pipe 直接子项的显式 `size`，恢复 `fill`/`defaultLength` 均分；可撤销）
- Pipe traits：`setPipeTraits { pipeId, patches: PipeTraitPatch[] }`（多 trait 原子修改；支持 `{ trait, inherit: true }`）；`setPipeFlowAxis { pipeId, flowAxis: "x"\|"y" }`（非继承，清理直接子项跨轴尺寸，可撤销）
- Pipe trait 快捷命令（可选 `pipeId?`，省略=活动 root pipe）/整文档：`setResizeMode`、`setTitleDoubleClick`、`setDragOutPopout`、`setDragBackend`、`setSingleTabsBar`、`setDoubleClickInterval`、`setLongPressDuration`、`setInputPriority`、`setUiPreferences`（历史中立）、`resetLayout`（用目标文档整份替换，可 undo/redo，恢复出厂设置走此原语）
- 分支导入：`insertBranch { parentId, index, rootId, nodes }`（校验整棵子树、所有节点 id 已由 `remapBranchIds` 在目标文档中分配且无冲突；普通可撤销命令）
- 图层：`insertLayer`（可带 `index`，默认追加顶部；校验并规范化 `name`/`opacity`/`pointerEvents`/`follow`/`world`/`window`，hidden/through/minimized 插入不抢 active）、`removeLayer`、`moveLayer`、`focusLayer`、`setLayerVisible`、`setLayerDetached`、`setLayerName`、`setLayerOpacity`、`setLayerPointerEvents`、`setLayerFollow`（`follow: boolean`，省略=true）、`setLayerWorld`、`setLayerWindow`（`window: LayerWindow|null`）、`setLayerWindowState`（`normal|minimized|maximized`）（最后 interactive live 层的锁定/隐藏/分离/最小化/移除被拒绝；`focusLayer`/相对层切换跳过 hidden/detached/pointer-through/minimized；`focusPane` 可更新非交互层自身 activePaneId）
- 运行时（不进 undo）：`scroll`（用 `isRuntimeCommand` 判断）

`LayoutDoc` 是纯可序列化数据；滚动偏移、fill/expand、settings 打开状态、presentation/打印预览、画布相机、快捷键、Mod+ 修饰键偏好、语言等 runtime/host 状态不进文档（拖拽后端偏好是 pipe 继承 trait `dragBackend`）；demo 的 JSON 导出信封在顶层额外携带全量 `shortcuts` 与 `modifierKey`。`LayoutDoc.ui` 只保存白名单 UI 偏好；`isHistoryNeutralCommand` 仅标记 `setUiPreferences`。

分支 payload 是自包含纯 JSON 子树快照（`format:"niri-layout/branch"`, `version:1`, `layoutVersion`），含 pane/pipe 字段与全部 17 个 traits，不含 layers/document 字段/ui/runtime 状态；解析校验拒绝未知/document 字段、原型污染键、悬空/重复/环/共享引用、超字节/节点数/深度限制。`planBranchImport` 只产 `insertBranch` + 可选 `focusPane` 命令；id 按 preorder 确定性分配 `import-pane-N`/`import-pipe-N`，跳过目标文档已有 id，并支持 `reservedIds`（`remapBranchIds` 选项 / `planBranchImport` target）避让宿主其它切片中的节点。

### 纯 Stack/Pane 内核（`@niri-layout/core/stack`）

`@niri-layout/core/stack` 提供零 Pipe 依赖的轻量图层管理内核：`createStackLayout` 生成标准 `LayoutDoc`（`version/layers/nodes/activeLayerId/ui`，可直接交给完整 `@niri-layout/core`），并导出 `stack/commands`（全部非 Pipe 命令与校验/应用）、`computeStageGeometry`、`createStackHistory`、栈图层管理器数据源与规划器、纯 Layer/Stack/Pane/UI helper，以及复用 `canvas.ts` / `move.ts`。打包后不包含任何 Pipe 代码。

### 保护/管理层/Settings 文档辅助（core）

- `resolvePaneFloatable` / `resolvePanePopoutable` / `resolvePipeFloatable` / `resolvePipePopoutable` / `resolveNodeFloatable` / `resolveNodePopoutable`：解析 `floatable`/`popoutable` 与 `ungroupable` 的节点/祖先/后代保护。
- `createLayerManagerDataSource(getDoc, scope)`：统一全局/pipe-scoped 图层管理器数据源（`getRows` 基于 `iterateLayoutTree` + `takeTreePage`，`planAction` 统一层/堆叠/节点命令，严格作用域隔离）；并集中导出 `planNewLayer` / `planDuplicateLayer` / `planDeleteLayer` / `planGroupLayers` / `planUngroupLayer` / `planMoveLayer` / `planLayerOpacity` / `planLayerRename` / `planActivateLayer` 及堆叠 planners。
- `buildSettingsLayoutDoc(options)`：构建受保护（`ungroupable/floatable/popoutable/closeable: false`、`singleTabsBar: true` 保底 strip）且 `validate` 零错误的设置面板 `LayoutDoc`；DOM 设置面板通过 `mountLayout(..., { embedded: true, settingsPanel: false, embeddedSettings })` 真实挂载它，内部重排/调整大小走 core 命令，关闭/浮动/弹窗/拖出被保护规则拒绝；TUI 通过 `renderLayoutIntoRect(...)` 渲染同一受保护 doc 子矩形。
- `setPipeFlowAxis` i18n：`dom.settings.fields.flowAxis/flowAxisX/flowAxisY`。

## `@niri-layout/dom` API

- `mountLayerManager(container, props)` / `renderLayerManagerInto`：统一 DOM 图层管理器组件，主输入为 JS 引用 `props.dataSource: LayerManagerDataSource`（`createLayerManagerDataSource(getDoc, scope)`），支持 `variant: "hud" | "settings"`；pipe-scoped settings 与全局 HUD 复用同一行/树/搜索/分页/action 逻辑，默认 `createLayerManagerDataSource` 同一 source 只能看到对应 scope 的行并拒绝越界命令。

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
    resizeStep, keymapModifier, modifierKey, chipLongPressMs, splitterLongPressMs,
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
- `controls`: `isPaneExclusive`, `setShowSplitters`, `setDragPreview`, `setDragBackend` / `dragBackend`, `modifierKey` / `setModifierKey`, `setPresentation` / `presentation`, `setInputExclusive`, `toggleInputExclusive`, `inputExclusive`, `setTheme` / `themeMode` / `theme`, `setDensity` / `densityMode` / `density`, `setCameraAnimation` / `cameraAnimation`, `centerActive`, `setCameraCenter` / `cameraCenter`, `getCamera` / `setCamera` / `panCamera` / `fitCamera` / `revealLayer` / `getCanvasBounds`, `requestFullscreen`, `scrollOffsets`, `restoreScroll`, `scrollToPane`, `focusPane`, `activate`
- `overlays`: `openPipeSettings(pipeId, tabId?)`, `pipeSettings`, `toggleFill`, `exitFill`, `fill`, `togglePipeExpand`, `expandedPipe`
- `destroy()`

`createPaneTypeRegistry(definitions, options?)` 将 pane 类型声明为工厂定义（`id`、`label`、`builtin`、`defaultTitle`、`renderPane`/`renderPaneTitle`/`renderPaneActions`/`renderStripChip`、`exclusive`）；返回的 registry 提供 `entries/get/resolve/options()/hooks()`，可直接通过 `hooks.paneTypeRegistry` 挂载。Pane 实例与清理函数不会进入 `LayoutDoc`。

拖拽环境辅助导出：`normalizeDragBackend`、`resolveEffectiveDragBackend`、`selectDragBackendForEnvironment`、`isChromiumMobileEnvironment`、`DragBackendEnvironmentSource`、`CHROMIUM_MOBILE_DND_BUG_URL`（`https://issues.chromium.org/issues/363930156`）、`CHROMIUM_MOBILE_DND_BUG_FORM_URL`（`https://issues.chromium.org/issues/new?component=1363614&template=0`）；`NATIVE_DRAG_ORIGIN_MIME`（`application/x-niri-layout+origin`）、`serializeNativeDragOrigin`/`parseNativeDragOrigin`/`isNativeDragOrigin`。`resolveEffectiveDragBackend(doc, configured?)` 优先 doc 显式值，`auto` 时使用 host 显式 `interaction.dragBackend`，否则环境默认；`normalizeDragBackend` 对省略/`null`/非法值回退环境默认（显式 `"pointer"`/`"native"` 保留）。`mountLayout` 初始与 `layout.update` 随 doc 字段变化同步 root `data-drag-backend`；runtime `controls.setDragBackend` 仍可用，但文档字段再变化时以 doc 为准。

`PaneRenderContext` 含 `paneId`/`pane`/`layerId`/`layer`/`root`/`titleText`/`titleSlot`；pane 变化或所属层 `id`/`name`/窗口状态变化时会重建 pane chrome/actions，宿主可在 `renderPaneActions` 中按 `context.layer.window` 输出窗口控制按钮。`renderStripChip` 与 `renderPaneTitle` 一样，返回 `false` 使用默认标题；返回 `void` 或清理函数表示接管渲染。未注册自定义 chip 的类型保留默认标题。

### 行为要点

- **激活**：`handle.controls.activate(target, options)` 是统一激活原语（Pane 或 Pipe；`camera: "none" | "nearest" | "start" | "center"`，`focusDom`、`emitCommand`、`closeSettings`）。点击窗格仅聚焦激活，不自动滚动。
- **Layer / 背景 / 画布 / 窗口图层**：Layer 可见性、穿透、透明度、名称、世界坐标与 `window` 是一等字段；隐藏层保留 DOM/滚动/编辑器状态，显示不抢焦点；穿透层可见但 `pointer-events:none`、不接收输入/焦点、点击落到下层 active 层；隐藏 active 或锁定 active 自动回退最顶层 interactive live 层，隐藏/锁定/解除 detached/最小化/移除最后一个 interactive live 层被拒绝；`focusLayer` 与相对层切换跳过 hidden/detached/pointer-through/minimized（demo 点击恢复最小化是显式先 normal 再 focus 的批处理），`focusPane` 只更新非交互层自身 `activePaneId` 不改 `activeLayerId`。即使 host CSS 设 `pointer-events:auto` 隐藏层也不命中。`moveLayer` 保持 active pane/焦点不变，DOM 顺序与 `zIndex` 同步到 `layers` 数组（背景 `z0`，层从 `z1` 起；`.nl-layer` 位于 `.nl-canvas` 内并按 `LayerGeometry.frame` 定位）。**Window Layer DOM**：window 层的 root pipe 永远显示 strip（`forceStrip`，并遵守解析后的 `stripPosition`），strip 空白区域作为拖动条（`setLayerWorld`，拖动中 root `data-window-drag`，按下非 active 层先 focus）；`.nl-layer` 内始终挂载 `.nl-window-resize[data-window-resize="e"|"s"|"se"]`，仅 normal 且 interactive 的窗口显示并可调用 `setLayerWindow` 缩放（最小 160×120，预览/取消恢复，释放单步 commit）；maximized 由 DOM 钉在当前视口随相机同步；minimized 保留 DOM 但 hidden/inert/aria-hidden/pointer-events:none。document/print 投影重置窗口定位/尺寸与外观，隐藏 resize 把手与 minimized 层。宿主通过 `hooks.renderBackground(slot)` 在 `.nl-root > .nl-background` 挂壁纸/背景（不进入 `LayoutDoc`、不参与焦点/undo，清理函数在 destroy 调用）；任意窗格内容仍走 `paneType` registry/hooks，不把 `renderFactoryFunc` 放进文档。`filterDocForLayer` 切片删除 `visible`/`detached`/`world`/`opacity`/`pointerEvents`/`window`（保留 `name`、其它 global 与 `ui`，`ui.fullPage=false`），pop-out/PiP 始终显示自己的层且从本地原点开始。
- **画布相机与 Alt+中键平移**：`controls` 相机 API 见上；相机是 runtime 状态不进 doc/undo，doc 更新/viewport resize 自动重新 clamp，文档/打印投影 `.nl-canvas transform:none`，reduced-motion/`data-camera-motion="off"` 立即切换。仅鼠标 `Alt+中键` 平移（内容跟手、clamp、root `data-canvas-panning`、grabbing cursor；非 Alt 中键保留 chip 关闭），pointerup/pointercancel/Esc/blur/destroy/独占/document/非 layout gestures/pane exclusive/settings/面板均禁用或清理；普通 wheel 仍走 pipe 滚动（Mod+ 按住时由 Mod+ 拦截）。
- **Mod+ 指针手势（runtime host）**：`InteractionConfig.modifierKey?: LayoutModifier | null`（默认 `"Alt"`，`null` 禁用；`controls.modifierKey`/`setModifierKey`；导出 `DEFAULT_MODIFIER_KEY`），单键 Alt/Control/Meta。仅在 layout gestures 最优先、非 `inputExclusive`、非 document、非 settings/图层/面板/输入控件/CodeMirror 时激活；按住修饰键在活动 interactive live 层创建指针拦截层 `.nl-mod-shield`（阻止 iframe/内容）与 root `data-mod-active="true"`，默认选指针下最深 pane/pipe 并加 `.is-mod-target` 节点本地高亮；移动保留仍在路径上的已选节点，否则回最深；滚轮每事件一步、向上变浅到父 pipe（止于 root 直接子节点，root 不选）、向下深入，边界也 `preventDefault` 不滚动 pipe/页面。左键从当前目标（可从 pane 内容起拖，不 focus/click 内容）复用 drag core 完成 move/group/wrap/detach/`onDragOut`（`DragSource` 新增 `"mod"`），即使 `dragBackend=native` 也强制 pointer 路径（跨窗 drop 仍 native 专属）。右键按住相对拖拽调整当前目标自身：按父 pipe `flowAxis` 将 dx/dy 映射到主 `size` 与交叉 `crossSize`、从起点重算、clamp `nodeSizeLimits` 与 parent.inner 交叉轴、`previewSizes` 预览、释放只提交一条 `resizeNodes` 且仅写变化字段（原 fit/fill/CSS token 未变不写数字），不改邻居、不用 pair/resizeMode、抑制 contextmenu；取消/Esc/blur/keyup/独占/document 清理。仅鼠标左右键；键盘 resize 仍走 splitter。
- **分割条**：默认不可见但始终可交互；悬停/拖动时真实节点本地 `::after` 显示虚线/渐变高亮与连体 resize bbox（无 JS overlay）。长按松手在 `push ↔ split` 切换全局模式；**双击 flow 轴边缘循环 100% → fit-content → 100%**：当前 `size` 已是数值上限（继承 `maxLength`，`null`/无限制回退父可见 100% inner 长度）时切到 `fit`，其余（默认/隐式 fit/`fit`/`fill`/其他数值）先切到该 100% 上限；交叉轴边界仍不响应双击；末尾 trailing edge 仅 push。**交叉轴边缘统一规则**：根 pipe 的每个直接子节点始终有下方（x 流）/右侧（y 流）交叉轴边缘，无论是否唯一子节点或是否满高——拖拽向内容区内侧收缩 `crossSize`、再拖回可恢复，组/解散后提升回根的 pane 也保持同一行为；嵌套子节点仅在 `crossSize` 小于父 pipe 可见交叉轴（已收缩）时显示该边缘。边缘拖拽/方向键/Home/End 调整该节点 `crossSize`（`resizeNodes` 单步 undo，带 ARIA 值）；流轴尾边与交叉轴尾边正交，分别调整 `size` 与 `crossSize`，四角对角点拖拽则同时调整两轴。
- **拖拽**：`label` 紧凑标题 chip 或 `element` 整棵 DOM 克隆预览（`doc.ui.dragPreview` 自动应用）；4px 阈值；拖出布局调用 `onDragOut`（抛错按 false 回退布局内 wrap/detach），默认 `"pip"` 时 demo 打开 Document PiP（不支持时回退）；`wrapPane`/`groupPanes`/`movePane` 保持单次 undo 与尺寸记忆。当拖拽真正离开布局根且解析后的 `dragOutPopout !== "none"` 时，DOM 适配器内置在布局内显示高对比提示 **`.nl-popout-hint`**（主文案 `松开可独立弹窗` / `Release to pop out` + 当前方式标签：画中画/独立窗口/新标签页，带 `data-drop-kind="popout"`/`data-popout`）；`"none"` 或普通布局内目标不显示，拖回布局内或结束立即移除。该提示属于 builtin 交互能力，demo 只提供 `onDragOut` 实现。
- **原生 HTML5 拖拽后端 / `dragBackend`**：`doc.dragBackend` 显式值优先（`"auto"` 默认按环境选择），否则 host `interaction.dragBackend` 显式配置，再回退环境默认（`selectDragBackendForEnvironment`）：**Chromium 系移动端**（Android Chrome/WebView/Edge/Samsung/Brave、iPad Chrome/CriOS 保守处理）默认 `"pointer"`；**其他环境**（桌面任意浏览器、Android Firefox/FxiOS 等移动非 Chromium、非浏览器运行时）默认 `"native"`。`controls.setDragBackend` / root `data-drag-backend` 仍可用但 doc 字段变化时以 doc 为准。原生后端仅接管鼠标拖拽（触屏/触笔仍走 pointer）：使用与 Pointer 同款自定义 `.nl-drag-ghost` 预览并通过 `dataTransfer.setDragImage()` 捕获自定义预览快照，同样遵守 `doc.ui.dragPreview`（label chip ↔ element 整 DOM clone）；`iframe/canvas` 上方覆盖 `.nl-dnd-shield`；同布局拖拽复用统一 drop target/drop 视觉与单步命令。跨布局/独立窗口通过 `dataTransfer` 的 `application/x-niri-layout+branch+json`（kind MIME `application/x-niri-layout+branch-kind`，可用 `nativeDrag` 改）传分支 payload；origin MIME 为 `application/x-niri-layout+origin`（`nativeDrag.origin` 回调返回 `{layerId,nodeId,kind}`，payload `{format:"niri-layout/origin",version:1,layerId,nodeId,kind}`，`originMimeType` 可改；`surface.ts` 自动为 PiP 与 `mountPopoutPage` 配置 `nativeDrag.origin`，普通主窗口 mount 不写 origin）。接收端严格解析 payload 与 origin（校验 origin 与 payload rootId/rootKind 匹配，否则 null），有有效 target 时先调 `nativeDrag.onExternalDrop({payload,target,origin})`；返回 true 跳过低层复制，否则默认 `planBranchImport` / `insertBranch` 复制导入（id 重映射且可用 `nativeDrag.reservedNodeIds` 避让外部节点，`focusPane` 同批）；pop-out 页的切片快照同步携带主文档 `reservedNodeIds`，避免导入 id 与背景布局冲突；非法/未知/超限 payload 不修改文档并播报忽略提示。demo 主窗口注入 `onExternalDrop`：仅当 origin 匹配当前 doc 的 detached popout carrier（surfaces record popout、节点属于该层、payload root 匹配）时执行 move（pane `movePane` / pipe `movePipe`，使用主布局 drop target parent/index，保留原 id、无 import 副本；顶层分支回到同轴父 pipe 时恢复原 `size` 与数值 `crossSize`，聚焦目标 layer/pane；carrier 变空且 `autoCloseEmpty` true 则同批 `removeLayer` 并关闭 popup（无 restore），false 保持空 popup；单步 undo/redo；失败返回 false 走 copy fallback）；其它跨窗/跨主布局 drop 仍默认 copy。**Pointer 跨窗限制**：独立 window/document 之间没有共享 Pointer Event drop target（pointer capture 绑定源文档，`elementFromPoint` 只能查当前文档），Pointer 无法检测跨窗 drop 落点，跨窗 drop 定位/复制依赖 Native HTML5 DnD；但从独立弹窗（window/tab/PiP）用 pointer 拖出（触发 `onDragOut`）会走 `SurfaceOptions.onDockRequest` 归位主布局（回原槽位或激活 pane 前方，不是跨窗 drop 定位，见下）。Pointer/Native 共享 `drag-preview.ts` 的场景/构建/偏移/主题 token/克隆净化/detach 外观；Native 快照 DOM 下一 task 移除，dragend/cancel/destroy 立即清理；已捕获的 OS 图像不随 detach 动态改文案（root class/popout hint 仍共享更新）；Native 拖到页面内 root 外（toolbar/status/body）即时显示 detach/popout 反馈，drop 调用 `onDragOut` 打开独立弹窗（默认 PiP）；跨布局根仍 copy 不误触发；拖出浏览器窗口外浏览器不派发 drop，native 通过 dragend 兜底（dropEffect="none"、最后 target 为 detach、未被 Escape 取消）触发 `onDragOut` 打开独立弹窗；跨窗/跨布局成功 drop（copy/move）不误触发；rootOwner 忽略 `.nl-drag-ghost`，hitTest 忽略提示元素；document 模式禁用预览/拖拽。已知边界：popout→main move 的 undo 会恢复 detached carrier 分支但不自动重建已关闭的 popup 窗口（隐藏孤儿 carrier 直到 reload/redo）。
- **UI 偏好 / 全页 / 文档投影 / 打印**：`mountLayout` 自动应用 `doc.ui` 的 `theme`/`density`/`dragPreview`（appearance option 仅作省略字段的 fallback；运行时 `controls` 可临时覆盖，直到 doc.ui 字段再变化）；pop-out/PiP 随 `doc.ui` 同步；`filterDocForLayer` 保留其它 `ui` 字段但强制 `ui.fullPage=false`，切片挂载不会抢占顶层 popover。`fullPage` 自动把布局根作为顶层 manual popover + 固定定位回退（不重挂 DOM；文档投影/打印时暂停 popover）。运行时 `controls.setPresentation("document"|"layout")`（`presentation`）切换到只读文档流投影：复用同一 DOM，隐藏交互 chrome、屏幕预览保留 sticky 根条带、打印隐藏 strip，打印强制浅色/day token，pane header 排在内容前；不生成第二套打印 DOM，iframe/canvas/CodeMirror 内容由宿主负责，复杂内容/页眉页脚保真仍是宿主责任。document 模式令布局根 `inert`（记录并恢复原 inert 状态、移出根内焦点）、暂停指针/快捷键、取消 native 拖拽与预览、清除 `draggable` 标记，退出恢复原滚动与交互。mount 监听 `beforeprint`/`afterprint`：`beforeprint` 记录当前 presentation，layout 时自动切到 `document` 并暂停 fullPage popover；`afterprint` 恢复之前模式（之前手动 document 保持 document）；destroy 清理状态；`controls.setPresentation` 实际切换（含自动打印）触发 `callbacks.onPresentationChange(mode)`，宿主可据此同步自身 chrome；`@media print` 仍共享同一投影 CSS。
- **全页下帮助**：demo Help 打开时作为独立 manual top-layer popover 显示（`#app` inert），在 `fullPage` 之上仍可点击；关闭/Unmount 时移除 popover 属性并恢复原焦点。
- **Drop 视觉**：不整块涂色；edge 插入线（4px + 端点 caps/halo）、pipe body/空目标指针旁 `.nl-drop-hint`、内层菱形/外层 X 楔形；均带 `data-drop-*` 语义属性并支持 forced-colors/reduced-motion。
- **Strip 与设置面板**：root 设置面板是受保护的 runtime 竖向 tabs pipe，包含居中内嵌阅读列（默认 720px，可拖左右手柄调宽/双击恢复，受 root `maxLength` 上限）。**设置 pipe 的 tabs 栏跟随被设置 pipe 的解析 `stripPosition`（bottom / top / left / right）**：左右时变为竖排侧栏，内容区相应收窄；tabs 模式的方向键导航/重排/自动滚动也按轴适配。目标 `stripPosition=left` 时设置面板紧跟左侧条带（不再整体被挤到右侧），right 保持贴右。**设置 pipe 内各分区全量展示：`nl-settings-pane`、标签树、历史列表、快捷键列表等均不设 `max-height`/内部滚动**，由外层设置管道原生滚动、底部 tabs 快速跳转；在 `flow: scroll ↔ tabs` 切换时保留当前可见分区与相对滚动偏移（scroll 模式下按当前顶部锚点 pane 计算，tabs 模式下保留单 pane 内滚动位置；切回 scroll 时重定位到同一 pane 槽位 + 相对偏移），不跳到别的 pane；tabs 模式下显式点击 chip 切换到某分区时该分区回到顶部。字号与间距统一走 layout 字号/间距 token（header/body/表单/列表随密度缩放；宿主偏好和 pane 内 mock 内容同样使用 `--layout-font-size*` / `--ui-font*`，无写死 px）。root 分区：`tabs`（标签页，懒分页树 + 异步搜索）、`layers`（当前分组的 pipe-scoped 图层/堆叠管理器）、`preferences`（偏好，包含扁平原生 pipe 表单 + 宿主通过 `renderPipePreferences` 注入的偏好）、`history`（demo 历史）、`keys`、`import json`；非 root 仅 `tabs` + `layers` + `preferences` 与尾部真实 `<button>` “根设置”链接。`fields` 是单一扁平 `<form class="nl-pipe-settings-form" data-settings-form="pipe">`（无 fieldset/legend/section 包装）：`label`、`color` 与全部 17 个可继承 Pipe traits 在每个 pipe 上渲染（非 root 空值=继承，`{ trait, inherit: true }` 重置），宿主偏好直接并入同一扁平表单（root）。`tabs` 使用 `tree-view.ts` 的懒展开/分页与可取消异步搜索（`data-settings-tree-more` / `data-settings-tree-search`）；`layers` 使用统一 `mountLayerManager` + `createLayerManagerDataSource(getDoc, { kind: "pipe", pipeId })`（`data-settings-layers-more` / `data-settings-layers-search`）并与全局 HUD 共用组件；`layers` 严格限定在当前 pipe 子树内并可增删/排序/显隐/锁定/跟随/透明度堆叠项（与全局图层 HUD 共用统一 `@niri-layout/dom` 组件 `mountLayerManager` + `createLayerManagerDataSource(getDoc, { kind: "pipe", pipeId })`，作用域隔离不可见外部图层）；`_settings` 仍为 `ungroupable:false` + `closeable:false` 受保护结构，树里的打开设置按钮为特殊字符齿轮 `⚙︎`（`span.nl-icon-gear`；除 GitHub 标志外所有 UI 图标均为特殊字符，不使用内联 SVG）。偏好扁平表单还包含非继承 `flowAxis`（`x` 横向 / `y` 竖向，命令 `setPipeFlowAxis`，可撤销）单选组，位于 label/color 之后、flow 之前；TUI preferences 对应 `Direction: Horizontal/Vertical`（`排列方向：横向/竖向`）行。theme/density/dragPreview/shellEditor/flush/fullPage 存于 `doc.ui`，语言/快捷键仍保存在宿主 runtime key（demo JSON 导出信封顶层另含全量 `shortcuts`/`modifierKey`）。设置内重排/拖拽只在设置 pipe 内有效，不改文档。设置枚举值（resizeMode push/split、flow scroll/tabs、stripPosition bottom/top/left/right）均本地化；所有 `auto` 选项显示解析值（如 `Auto (Picture-in-Picture)` / `Auto (Pointer)` / `Auto (Native DnD)` / `Auto (Day)` / `Auto (Standard)` / `Auto (CodeMirror)` / `Auto (English)`）。**根条带位置同步**：`.nl-root[data-root-strip-position="bottom|top|left|right"]` 跟随活动 interactive 层 root pipe 解析的 `stripPosition`，pane 标题栏随之为底/顶横向或左/右竖向 rail（document/print 投影重置为顶部横向标题）；demo 同步 `#stage[data-root-strip-position]` 与 `#layers[data-strip-position]`，图层面板把非 header 内容包进 `.layer-panel-main` 并让 `.layer-panel-head` 跟随条带在底/顶/左/右。
- **滚动记忆**：根设置面板会在关闭/切换 pipe 设置后临时记忆滚动位置，下次重新打开恢复；显式跳转某个 tab 则不恢复旧偏移而滚动到目标 tab。
- **Pop-out**：`openSurface` / `mountPopoutPage` 支持 `pip`（Document PiP 同 realm 直接 `mountLayout`，无序列化）、`window`/`tab`（独立窗口/标签页打开 pop-out 页，通过 `BroadcastChannel` 接收单层 `LayoutDoc` 快照并只发送命令批次；主窗口是唯一真相源，校验整批后原子 apply 并回传快照）。关闭恢复分支到原槽位/尺寸，导出/存储会剔除 carrier 层。Pointer 从独立弹窗（window/tab 经 `SurfaceOptions.onDockRequest` + BroadcastChannel `{t:"dock",nodeId,isPipe}`；PiP 同 realm 直接调用 `onDockRequest`）拖出视为归位主布局：demo 执行 move（保留 id、不复制），顶层分支若源 layer 仍 live 且原父 pipe 存在则回原父原槽位（同轴恢复 `size`/数值 `crossSize`）；否则（源层不可见/删除/原父不存在，或拖出嵌套节点）插到当前活动 live layer 的激活 pane 前方（无有效 active pane 回退该层根 pipe index 0）；carrier 变空且 `autoCloseEmpty=true` 同批 `removeLayer` 并关闭弹窗，false 保留空弹窗；单步 undo/redo；`dragOutPopout="none"` 保持弹窗内原 fallback。独立弹窗 carrier 根为空且解析 `autoCloseEmpty=true` 时自动关闭窗口并同批移除 carrier layer（单步 undo；false 保持空独立窗口可继续添加内容）。窗口图层属于主布局 `LayoutDoc`（不是 detached pop-out），不走该跨窗协议；传输层未来可替换（如 penpal）而不改命令协议。
- **主题/密度/相机**：三套主题（`auto` 跟随 `prefers-color-scheme`、`day` 水墨、`night` OLED、`warm` 护眼）、密度（`auto`/`compact`/`default`/`touch`）；公开 CSS 变量覆盖仍生效。相机滚动动画可配置并由用户输入打断，遵守 `prefers-reduced-motion`。
- **可访问性**：普通 strip 为 navigation + 按钮 `aria-current`；单栏分组树、嵌入 settings 的双模式（scroll navigation / tabs tablist）与键盘/roving tabindex、pane/root 标签关联、splitter 键盘调整与 ARIA 值、live region 拖拽播报均已实现。

主题、ARIA、交互审计与调研细节见 [`docs/UX.md`](./docs/UX.md)。

## 内置窗口图层（Window Layer）

窗口图层是 `LayoutDoc.layers` 中的一等图层（无独立窗口文档/包或第二份文档）：

- **模型**：`Layer.window = { width, height, state?: "minimized" | "maximized" }`；位置存 `Layer.world`，z 存 `layers` 顺序；省略 `window` = 全画布图层。normal 尺寸即恢复尺寸；maximized 渲染为视口（世界 frame 在 `(0,0)`，DOM 钉在当前视口）；minimized 不是 live/interactive、不参与 canvas bounds，但保留 DOM/iframe/编辑器状态；文档始终保留至少一个 interactive live 层。
- **核心 API/命令**：`resolveLayerWindow`、`isLayerWindow`、`isLayerWindowMinimized`、`isLayerWindowMaximized`；`setLayerWindow { layerId, window: LayerWindow|null }`、`setLayerWindowState { layerId, state: "normal"|"minimized"|"maximized" }`（校验、no-op 同引用、单步 undo；最小化 active 时自动回退；禁止使文档失去最后一个 interactive live 层）；`insertLayer` 同样校验/规范化 `window`。
- **DOM**：`.nl-root > .nl-canvas > .nl-layer.is-window[data-layer-window="true"][data-window-state=normal|minimized|maximized]`；window root pipe 永远带 strip（可配置 `stripPosition`），strip 空白区域可拖动窗口（`setLayerWorld`），`[data-window-resize="e|s|se"]` 可缩放 normal 窗口（`setLayerWindow`，最小 160×120，单步提交）；窗口操作不触发 strip swipe；minimized 带 `data-layer-minimized="true"`（保留 DOM/hidden/inert/aria-hidden）；document/print 投影重置窗口外框/尺寸/定位并隐藏缩放把手与 minimized 窗口；`filterDocForLayer` 删除 `window`。
- **Demo 集成**：`Alt+V`（`toggleFloating` 动作，可重绑/撤销）把活动 pane/pipe 浮为窗口图层，再按一次或点击 Dock 还原/停靠；`window.__niriDemo.toggleFloating(nodeId)` 支持指定 pane/pipe。初始浮动用 `windowLayer.ts` 的 `windowLayerPlacement`/`withWindowLayerPlacement` 把视口偏移+当前相机换算为 `window`/`world`；窗口内 pane 标题栏由 `demoHooks.ts` 渲染 `.pane-window-action[data-window-action="minimize"|"maximize"|"dock"|"close"]`（maximized 时 maximize 按钮显示还原图标/文案/aria，点击回 normal）。最小化窗口由 `#stage` 内 HUD `#window-dock` 列出（`.window-dock-btn[data-window-restore]`，点击先恢复 normal 再 focus/reveal），无最小化时隐藏；图层面板 `#layers` 位于 `#stage` HUD 层（z-index 3000 高于 `#window-dock` 2500 与 canvas），可拖动标题栏/缩放 `[data-layer-resize="se|sw"]`，持久化到 host key `niri-layout-demo/layers-panel`，不进文档/JSON/undo。
- **持久化/导入**：窗口位置、尺寸、最小化/最大化状态和窗口内布局全部随 `LayoutDoc` 存入 `localStorage["niri-layout-demo/v0.1.0"]` 与 `layoutJson()`；JSON 导出为纯 `LayoutDoc` + 顶层 `modifierKey` + 全量 `shortcuts`，不再有顶层 `floating`（旧字段不迁移、报错忽略）。刷新/导入后全部按文档恢复；已打开 pop-out（detached carrier）仍按跨窗/autoCloseEmpty 规则处理。

## Demo 快捷键（默认，Alt ≈ niri Super）

按 `Alt+/` 查看、重绑或清除 demo 快捷键。输入框和编辑器保留键盘输入。

| 动作 | 默认键 |
| --- | --- |
| 添加窗格 / 关闭窗格 / 关闭含当前窗格管道 | `Alt+T` / `Alt+Q` / `Alt+Shift+Q` |
| 撤销 / 重做 | `Alt+Z` / `Alt+Shift+Z` |
| 跳转到历史（根设置历史 tab） | `Alt+H` |
| 新建标签页（JS Shell 窗格） | `Alt+R` |
| 流模式 scroll ↔ tabs | `Alt+W` |
| 随机切换分组标签/颜色（setPipeMeta + OKLCH hue） | `Alt+Shift+R` |
| 条带循环下→上→左→右 | `Alt+Shift+T` |
| 图层 − / 图层 + | `Alt+PageDown` / `Alt+PageUp` |
| 叠层（overlay 层）显示/隐藏 | `Alt+L` |
| 全局图层管理器（PS 风） | `Alt+Shift+L` |
| 按当前方式（画中画/独立窗口/新标签页）打开活动根分支的独立弹窗（`popout`；none 禁用） | `Alt+Shift+V` |
| 悬浮/停靠活动窗格或窗口图层（`toggleFloating`） | `Alt+V` |
| 独占输入（运行时输入独占） | `Ctrl+Shift+Enter`（可在 Keys 重绑；绑定失效时仍可用 `handle.controls.toggleInputExclusive()`） |
| 复制 JSON / 导入 JSON / 主题 / 密度 | 未分配（仅这 4 个未分配动作显示在 Keys；工具栏按钮仍可点击） |
| 快捷键设置 / 帮助 | `Alt+/` / `F1` |
| CodeMirror：运行 / 删除当前行 / 补全 | `Ctrl+Enter`（`Mod+Enter`）/ `Shift+Backspace` / `Alt+Space` |

导航用 `Alt+方向键`，移动窗格用 `Alt+Shift+方向键`。demo 动作优先于 core 的同名键位，例如 `Alt+H` 打开历史、`Alt+L` 切换叠层。默认 `Mod+` 为 `Alt`（Keys 快捷键列表中的 Mod+ 行可选 Alt/Control/Meta，宿主 runtime 偏好）；配置的 Mod+（默认 `Alt`）+左/右键/滚轮在布局内触发 Mod+ 手势，`Alt+中键` 始终用于画布平移。动作按单一布局可见焦点路由（窗口图层也是布局内图层）：窗口内 pane 与普通 pane 共用焦点/快捷键；`inputExclusive` 与 `toggleFloating` 在显式独占/host-first 下仍可用，其余动作按输入优先级/等待模式过滤；帮助打开时只允许关闭帮助。

## Demo：偏好、打印预览与 JSON 导入导出

- 点击根条带的 **niri → 偏好**。每个 pipe 的设置面板都按 `tabs → layers → preferences → host tabs` 排列；`preferences` 是扁平表单（无字段集/分组标题），所有 17 个 Pipe traits 在 root 与嵌套 pipe 上均直接渲染（嵌套空值/空白=沿用上级，可覆盖或重置继承）。宿主偏好直接并入 root 扁平表单，无独立标题/说明面板：theme/density/dragPreview/shellEditor/flush/fullPage 通过历史中立的 `setUiPreferences` 保存在 `doc.ui`；只有两个选项的字段用 radio，theme/density/language 用 select。
- **运行时状态**：语言偏好默认 `auto`，选项显示解析语言原生名（如 `Auto (English)` / `自动（简体中文）`）（`navigator.languages` 检测，`languagechange` 实时切换，`niri-layout-demo/locale` 持久化，不进 JSON）；快捷键覆盖独立保存（JSON 导出信封顶层包含全量 `shortcuts` 与 `modifierKey`）。拖拽后端偏好存 Pipe 继承 trait `dragBackend`（默认省略=`auto`）：顶栏 `dragBackend` 循环 `auto → pointer → native → auto`，通过普通可撤销的 `setDragBackend` 写入 doc/JSON/export（`auto` 删除字段）；按钮显示偏好/解析结果（如 `Drag: Auto (Native DnD)`），`data-drag-backend` 为实际 resolved；设置扁平表单中有 3 个 radio（自动/指针/原生 DnD，默认自动）。`auto` 按环境选择（Chromium 移动端 pointer，其余 native），显式值覆盖环境；popout/PiP 通过 doc 快照/更新同步，窗口图层随主文档更新；已删除旧 `niri-layout-demo/dragBackend` key（不迁移、不再 storage 同步）。Chromium 移动端该按钮 tooltip/aria 仍附 Chromium issue 363930156 与提交新 bug 表单链接。`window.__niriDemo` 暴露 `handle`/`history`/`doc()`/`serialize()`/`layoutJson()`/`runAction()`/`toggleFloating()`/`surface()`/`scenario()`/`dragBackend()`（resolved）`dragBackendPreference()`/`dragBackendDefault()`/`setDragBackend(mode)`/`presentation()`/`setPresentation(mode)` 等测试/宿主钩子。Keys 快捷键列表中包含一行 `Mod+ 修饰键`（Alt 默认 / Control / Meta；右侧触发器为 `<select>`；host localStorage `niri-layout-demo/modifier`，不进入 `LayoutDoc`/undo；Reset all 恢复 Alt；主窗口立即更新，pop-out window/tab 读取 localStorage 并监听 storage 同步；PiP 新打开读当前值，已打开 PiP 热切换为已知边界）。JSON 导出顶层包含全量 `shortcuts`（所有动作的 effective 映射，含默认/覆盖/清空数组）与 `modifierKey`；导入会应用它们并同步两个 localStorage key。`printPreview` 顶栏按钮显式切换只读文档投影供预览/打印（隐藏页面 chrome，提供退出按钮，不改文档/持久化）；浏览器 `beforeprint`/`afterprint` 自动进入 `document` 投影并恢复之前模式（之前手动 document 保持 document；自动打印不弹通知），demo 通过 `onPresentationChange` 同步自身 chrome（presentation()、html/body data attr、页面滚动保存/恢复、printPreview 按钮状态/文案/aria）；fullPage popover 在打印投影时暂停。`flush` 偏好先在 `layout.update` 前应用 CSS 变量/属性，使 padding/scrollPadding 更新即时生效。
- **全局图层管理器（PS 风 HUD，demo host chrome）**：`#layers.layers-panel` 位于 `#stage` 内、与 `#layout` 平级（`.nl-root` 外），z-index 3000（高于 canvas 窗口图层与 `#window-dock` 2500），不随相机 transform 移动；`Alt+Shift+L` 或根设置 Layers 按钮打开（无顶栏图层按钮），document/print 隐藏。标题栏 `.layer-panel-head` 使用统一 pane 风格（`.nl-pane-header` / `.nl-pane-title` / `.nl-pane-header-actions` / `.pane-close-btn`，与 pane header 同高/surface/文字/边框/字体 token，并跟随 `data-strip-position` 底/顶横向或左/右 `writing-mode: vertical-rl` rail），`#layers` 与 header 带 `data-no-drag="true"` + `draggable="false"`：拖动标题栏只移动 HUD panel，绝不触发布局 pointer/native 拖拽或落入任何 pipe/pane。底部 `[data-layer-resize="se"|"sw"]` 缩放，clamp 在 stage 内并随 stage resize 重新夹取；位置/尺寸持久化在 host localStorage `niri-layout-demo/layers-panel`（不进 `LayoutDoc`/JSON/undo）。顶层在上（`doc.layers` 反转），`selectedLayerId` 为 runtime 选区（与 active 分离）。面板含紧凑搜索框 `[data-layers-search]` 与统一懒树管理（通过 `mountLayerManager` + `createLayerManagerDataSource(getDoc, { kind: "global" })`，与 pipe 设置内 layers tab 共用同一组件与 core 数据源）：每个 layer 行都有 `[data-layer-tree-toggle]` chevron，懒展开 layer → root Pipe/StackNode → 递归 nested Pipe/Pane/StackNode/StackItem/Pane.stackId overlay stack（`--layer-depth` 缩进）；pipe/pane child rows 提供 Open/focus、关闭与 pipe `.nl-pipe-settings-open-pipe` 特殊字符齿轮 `⚙︎`（`span.nl-icon-gear` ≥15px）；行/树/按钮图标为特殊字符（`◉/○`、`🔒︎/·`、`⚓︎/↕`、`▤`、`+`、`⧉`、`×`、`⛶`、`✥`、`⊞/⊟`），仅 GitHub 顶栏标志保留 SVG，stack/stack-item 提供显隐/锁/跟随/透明度/展开；`hasMore` 时显示 `[data-layers-tree-more]` Load more 按批增长；搜索可取消并在清空后恢复展开树。每行含眼（显示/隐藏）、锁（`pointerEvents` 穿透）、几何示意图缩略图（最多 12 个 pane 百分比定位，不克隆 DOM）、名称按钮/inline rename（双击/F2）、z/active/hidden/through/detached/window/minimized/maximized/opacity 徽标（窗口行带 `data-window`/`data-window-state`）；属性条提供 opacity slider + number + % + 100% 重置与所选 meta；底部新建/复制/删除/适应画布（`fitCamera`）与提示；live region `role=status`。操作均走 core 命令单步 undo：eye `setLayerVisible`、lock `setLayerPointerEvents`（锁定 active 回退但选区保留；最后 interactive 禁止并提示；穿透可见层点击落到下层 active）、opacity 输入实时预览 DOM、change/number 一次提交（非法不提交、越界 clamp、100% 清字段、隐藏层也保存值）、rename trim/空清除/Enter/Esc/blur/焦点保持、新建空 root pipe（唯一 id/name `niri N`/world 放 live bbox 右侧 +64/置顶 active/reveal）、复制整树深拷贝并重映射 id（保留字段/traits/world/window/`name copy`/不复制 detached，插源层上方）、删除 `removeLayer`（最后 interactive 拒绝；detached 有打开的 surface 禁用）、激活最小化窗口行时先批处理恢复 normal 再 focus/reveal、pointer events 拖拽排序（不用 HTML5 DnD，插入线 + 单次 `moveLayer`）与 `Alt+ArrowUp/Down` 键盘重排。键盘/ARIA：roving tabindex、Arrow/Home/End、Enter/Space 激活 interactive live（或可恢复的 minimized 窗口）、F2/双击 rename、Delete/Backspace、Ctrl/Cmd+D duplicate、Ctrl/Cmd+Shift+N new、Alt+ArrowUp/Down、Esc 取消/关闭；面板内快捷键不泄漏布局/demo 动作（`Alt+Shift+L` 仍可关闭），打开焦点进选中行、关闭恢复原焦点、滚动/选区保持、`refreshFromHistory` 不抢焦点；窄屏/触屏、theme/density/OKLCH layout token、reduced-motion、document/print 隐藏；pointer/mod+/canvas 手势忽略 `.layers-panel`。`surfaceInfo` 只查询外部 popout surface 记录。
- **历史**：操作历史视图已移入根设置 `history` 分区（不再是可插入的文档 pane 类型），支持撤销/重做/点击历史行跳转。重置/切换场景保留当前 `doc.ui`；重做重放 `resetLayout` 时也保留当前 UI 偏好。
- **新标签页类型**：选择器第一行是内置 `shell`、`blank`、`iframe`，第二行是宿主类型；顶栏 `<select>` 同序；设置里非 root 的 `newPaneType` 将「继承」radio 与 builtin 合并到同一 `[data-pane-type-row="builtin"]` 行、host 在第二行（root 仍 builtin/host 两行）；`newPaneType` trait 驱动所有默认新建入口。
- **JSON 导入导出**：`Copy JSON` / `Export & Copy` 输出纯 `LayoutDoc`（含 `doc.ui`、pipe trait `dragBackend` 与窗口图层/世界坐标/窗口状态）并附加顶层 `modifierKey`（Alt/Control/Meta 始终导出）和全量 `shortcuts`（所有动作 id → `string[]` effective 映射，含默认/覆盖/清空空数组，无顶层 `preferences`、无顶层 `floating`）。导入先校验可达根 pipe，然后解构 `shortcuts`/`modifierKey`，其余交 `validate`/`repair`；旧顶层 `preferences` 被忽略不迁移，旧顶层 `floating` 会作为未知字段报错且不迁移（窗口信息只在 `layers` 中）；导入采用导入文档的 `ui`/默认值；`reattachDetachedLayers` 收回外部 pop-out 残留的非 window detached 层。`shortcuts` 为 plain object 时一次性替换全部已知动作（数组 normalize/filter，空数组=清空，缺失/非数组=重置默认，未知 id 忽略），字段缺失保持当前；非法类型记入 import errors 且不应用。`modifierKey` 合法时应用，非法记入 errors 并保持当前；导入后 `niri-layout-demo/shortcuts` 与 `niri-layout-demo/modifier` 同步更新。导入会替换工作区并清空撤销历史，建议先备份；语言不随 JSON 往返，`dragBackend` 与窗口图层随文档往返。

## 可选 Shell / TUI

- `@niri-layout/shell`：无头 shell 核心（零 DOM/零 Node/零外部运行时依赖），支持 `ShellHost` 命令桥、`ShellStateStore`、安全 console inspector、launcher API（`niri.pane/pipe/layer/action/help`，目标可用 id/RegExp/查询对象；失败抛结构化 `ShellApiError`）、无头补全 `getShellCompletions`，以及通用 rofi/krunner 风格 launcher/session（`fuzzyScore`/`collectLauncherItems`/`searchLauncherItems`/`createShellSession`）。`LayerInfo` 暴露解析后的 `name?`/`opacity`/`pointerEvents`/`interactive`，`LayerSearchQuery` 支持 `name`/`opacity`/`pointerEvents`/`interactive`，`ShellLayerPatch` 支持 `name`/`opacity`/`pointerEvents`（`layer.set` 生成 `setLayerName`/`setLayerOpacity`/`setLayerPointerEvents`，锁定层不可激活）。
- `@niri-layout/dom/shell`：textarea 优先的零外部依赖 DOM shell 宿主，支持异步 `loadEditor` 升级 CodeMirror、单全出血编辑面 + inline output、表达式优先求值与 `Mod+Enter`/`Shift+Backspace`/`Alt+Space`；`@niri-layout/dom/codemirror`：唯一引用 CodeMirror 6 的适配子路径，所有 `@codemirror/*` 与 `@lezer/highlight` 为可选 `peerDependencies`（宿主共享实例），内部动态 import，加载失败保留 textarea。
- `@niri-layout/i18n`：`en_US` / `zh_CN` 纯 JSON 词典 + `createI18n` / `interpolate` / `mergeCatalog` 等零依赖 helper；key/placeholder 双语一致性由测试保证。
- `@niri-layout/tui`：宿主无关终端渲染与交互控制器（依赖 core + i18n + polyterm-js，无 Node/DOM/计时器全局，可在 Bun/Node/Browser/Worker/QuickJS 运行）；`renderLayoutToGrid`/`renderLayoutFrame` 将 `LayoutDoc` 投影为 `CellGrid` + `TuiFrame` + `TuiHitMap`，支持 4 向 strip、带底色的 pane 标题栏、StackNode/overlay、窗口图层、相机 follow、透明度与 `_` 隐藏过滤，并在调整大小时绘制 pane 内十字准星与尺寸 pill，wheel 按 core 几何 clamp pipe scroll 并优先滚动 pane 内容。`mountTuiLayout` 提供键盘/指针（full/click-only pick→drop）/拖拽缩放/相机平移/输入优先级与独占、Mod+ 指针手势（层级选择/滚轮、左键拖动、右键相对 size+crossSize resize）、`controls`/`overlays`；内置 Settings（嵌入目标 pipe 内部并贴靠其 strip，root tabs/layers/preferences/history/keys/import，非 root 仅 tabs/layers/preferences + [Root]；tabs/layers 基于 core lazy tree + 分页 + 搜索）、Layers（pane 风格可拖动 HUD 标题栏，仅移动自身不落入布局；global-layers lazy tree、搜索、分页、Stack 图层组展开、锁/显隐/跟随/联动/透明度/重命名/新建复制删除/分组解组/最小化窗口恢复）、Help、Dock、Toast/EmptyHint 叠层，并支持宿主 `history`/`shortcuts`/`preferences`/`serialization` 与上下 bar 钩子、可注入 `now` 时间。`@niri-layout/tui/shell` 子路径基于 `@niri-layout/shell` 提供 launcher（模糊搜索执行动作/窗格/图层）与 JS REPL（智能/强制运行、历史、Tab 补全弹窗与输出滚动）交互控制器及 pane/overlay 渲染（主入口不依赖 shell）。`@niri-layout/tui/ansi` 重导出 `polyterm-js/ansi|input|node`：`frameToAnsi`、流式 `createAnsiInputParser`、纯 `parseAnsiInput`（SGR 1006/X10 鼠标、CSI/SS3/CSI-u/Kitty/modifyOtherKeys、粘贴/focus、UTF-8）及可选 `createAnsiTerminalDriver`（tmux/zellij 鼠标降级与 Kitty/paste/focus 开关）。
- `packages/demo/src/tui/`：宿主无关 TUI demo（与 CLI 共享 `createTuiDemo`，含交互 shell、launcher、Settings/Layers/Help、场景、主题/密度/语言、导出/导入与点击模式）；`bun run tui` 启动终端 UI（无 TTY 或 `--snapshot` 时输出单帧 ANSI）。
- `polyterm-js/fresh`（独立仓库 `../polyterm-js`）+ `packages/demo/src/fresh/`：Fresh 插件入口构建为单个 IIFE（`bun run fresh:build` → `packages/demo/dist-fresh/niri-layout.js`），仅读取 Fresh 注入的 `getEditor()`/`registerHandler`，注册 4 个命令：`Niri Layout: Open Demo`、`Niri Layout: Open Demo (Blender)`、`Niri Layout: Toggle Language`、`Niri Layout: Cycle Theme`。虚拟缓冲名为 `*niri-layout*`、模式 `niri-layout-demo`；重复打开复用并聚焦现有会话（切换场景时刷新同一缓冲），退出动作关闭缓冲并清理监听。支持可选运行时全局 `NIRI_LAYOUT_FRESH_SCENARIO`（`code-graph|blender`）、`NIRI_LAYOUT_FRESH_LANG`（`en_US|zh_CN`）、`NIRI_LAYOUT_FRESH_THEME`（`day|night|warm`）。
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

- 不做系统级窗口管理、跨源 pop-out 或图布局算法；窗口图层是 `LayoutDoc` 内置图层，不再提供独立窗口文档/包。
- 不引入运行时框架/拖拽/手势/动画/状态管理第三方库；DOM 交互只依赖原生能力。
- 不把 CodeMirror/重依赖塞进 core/dom 主入口（仅隔离在可选 `@niri-layout/dom/codemirror` 子路径）。
- 不提供旧 schema 迁移或字段兼容别名（净室当前 schema；`repair()` 容错重建）。

## 开发

- 贡献与开发指南：[`AGENTS.md`](./AGENTS.md)（结构、命令、边界、不变量、测试、常见坑）
- 架构与行为细节：[`docs/architecture.md`](./docs/architecture.md)
- UX / ARIA / 调研审计：[`docs/UX.md`](./docs/UX.md)
- 路线与待办：[`TODO.md`](./TODO.md)

```bash
bun run typecheck && bun run test && bun run demo:build && bun run fresh:build && bun run e2e && bun run e2e:tui && bun run e2e:fresh
```

## 鸣谢

- [niri](https://github.com/YaLTeR/niri)（YaLTeR）：滚动平铺 Wayland 合成器；本项目的核心布局语义、管道/tabs 与交互默认键位灵感来源。
- [Dockview](https://github.com/mathuo/dockview)（mathuo）：强大的浏览器 dock/tab 工作区库；本项目在标签组、拖拽重排与宿主定制 API 上参考了其设计思路；本项目为独立实现，不包含其代码。

## License

[`MIT`](./LICENSE) © 2026 AClon314
