# Svelte 5 接入说明

`@niri-layout/core` 与 `@niri-layout/dom` 不依赖框架；Svelte 5 宿主只需要：

1. 用 `createHistory` 持有唯一的 `LayoutDoc`；
2. 在 `onMount` 中调用 `mountLayout(container, options)`，并在清理函数里调用 `handle.destroy()`；
3. 在 `callbacks.onCommand` 中**同步**应用命令并调用 `handle.layout.update(history.doc)`；
4. 通过 `hooks.paneTypeRegistry` 把宿主 pane 渲染为真实 Svelte 组件。

已在真实消费仓 `graph-ui-svelte`（Svelte 5.60.2 / Vite 7.3.8 / TypeScript 6.0.3）验证；包版本统一为 `0.1.0`。

## 依赖与模块解析

消费仓将本地包作为 `file:` 依赖，并覆盖 `@niri-layout/dom` 的 `workspace:*` 依赖：

```json
{
  "dependencies": {
    "@niri-layout/core": "file:../../niri-layout-js/packages/core",
    "@niri-layout/dom": "file:../../niri-layout-js/packages/dom",
    "@niri-layout/i18n": "file:../../niri-layout-js/packages/i18n"
  },
  "overrides": {
    "@niri-layout/core": "file:../../niri-layout-js/packages/core",
    "@niri-layout/i18n": "file:../../niri-layout-js/packages/i18n"
  }
}
```

- `exports` 的 `bun`/`development` 条件指向 `src/`，`types`/`import`/`default` 指向 `dist/`。
  Vite 开发与 Bun 测试会直接读源码，生产构建读 `dist/`；因此 CI 需要先构建库（`bun run build`），
  或者确保消费仓依赖目录中的 `dist/` 与当前源码同步。
- `file:` 依赖在消费仓安装后可能是拷贝/硬链接快照。**库新增源码文件后**（例如 `packages/core/src/pipe-colors.ts`），
  只重跑库构建不会把新文件补进旧消费仓的 `node_modules`；需要刷新该消费仓的依赖（本仓不自动执行）。
  症状：消费仓 `bun test` 报 `Cannot find module './pipe-colors.ts'`，`vite build` 报
  `Could not resolve "./pipe-colors.js"`。

## 最小宿主组件

```svelte
<script lang="ts">
  import { onMount } from "svelte";
  import { createHistory, type LayoutCommand, type LayoutDoc } from "@niri-layout/core";
  import {
    mountLayout,
    type LayoutHandle,
    type PaneTypeRegistry,
  } from "@niri-layout/dom";

  let {
    initialDoc,
    registry,
  }: { initialDoc: LayoutDoc; registry: PaneTypeRegistry } = $props();

  let host: HTMLDivElement;
  const history = createHistory(initialDoc, { recordFocus: false });
  let handle: LayoutHandle | null = $state(null);

  function apply(command: LayoutCommand): boolean {
    if (!history.apply(command)) return false;
    // 必须同步更新，指针手势结束后依赖最新几何。
    handle?.layout.update(history.doc);
    return true;
  }

  onMount(() => {
    const mounted = mountLayout(host, {
      doc: history.doc,
      appearance: { theme: "auto", density: "auto" },
      hooks: { paneTypeRegistry: registry },
      callbacks: {
        onCommand(command) {
          apply(command);
        },
        onFocus(paneId, layerId) {
          // 宿主可同步高亮/标题/状态
        },
      },
    });
    handle = mounted;
    return () => {
      mounted.destroy();
      handle = null;
    };
  });
</script>

<div bind:this={host} style="height: 100%"></div>
```

`MountOptions` 是命名空间结构（`geometry` / `camera` / `appearance` / `interaction` / `hooks` / `callbacks`）；
`interaction.modifierKey` 可配置 Mod+ 指针手势的单键修饰键（默认 `"Alt"`，`null` 禁用；单键 `"Alt" | "Control" | "Meta"`，运行时用 `controls.setModifierKey` 更新）。
`LayoutHandle` 是 `{ element, layout, dom, controls, overlays, destroy }`。容器需要明确高度。
`controls` 提供无限画布 runtime 相机 API：`getCamera` / `setCamera` / `panCamera` / `fitCamera` / `revealLayer` / `getCanvasBounds`（相机不进文档/undo；doc 更新或 resize 自动重新 clamp；`getCamera()`/`getCanvasBounds()` 返回副本）；另有 `modifierKey`/`setModifierKey` 以及既有 dragBackend/presentation/theme/density/inputExclusive 等控制。

## Pane 类型与 Svelte 实例

```ts
import { mount, unmount } from "svelte";
import { createPaneTypeRegistry, type PaneTypeDefinition } from "@niri-layout/dom";
import GraphPane from "./GraphPane.svelte";

const definitions: PaneTypeDefinition[] = [
  { id: "shell", label: "JS shell", builtin: true },
  { id: "blank", label: "Blank", builtin: true },
  {
    id: "graph",
    label: "Graph",
    defaultTitle: "Graph",
    renderPane(pane, slot) {
      const instance = mount(GraphPane, {
        target: slot,
        props: { paneId: pane.id },
      });
      return () => unmount(instance);
    },
  },
];

const registry = createPaneTypeRegistry(definitions, { fallback: "graph" });
```

- `renderPane` / `renderPaneTitle` / `renderPaneActions` / `renderStripChip` 都是**工厂**，返回清理函数；
  Svelte 实例、清理函数、状态对象不得写入 `LayoutDoc`。
- `renderPaneTitle` / `renderStripChip` 返回 `false` 保留库默认标题；返回 `void` 或清理函数表示宿主接管。
- registry 的 hook 按 pane 解析后的类型分派：未给 `outline` 定义 `renderStripChip` 时，`outline` 的 chip
  不会调用 `graph` 的定义；`fallback: "graph"` 会解析未知 `paneType` 到 `graph` 定义。
- `exclusive: true | ((pane) => boolean)` 会进入 `handle.controls.isPaneExclusive(paneId)`，
  并由 DOM 适配器统一处理输入让键。
- `renderPane` / `renderPaneTitle` / `renderPaneActions` 的 `context` 提供 `layerId` 与所属 `layer` 快照
  （含可选 `window`/`world`），可据此渲染窗口图层标题栏控制；窗口标题栏按钮通常通过 `set-layer-window-state`
  与 `set-layer-window` 命令修改文档。pane 或所属层 `id`/`name`/窗口状态变化时 pane chrome/actions 会重建。

## 焦点、更新、销毁

- `handle.controls.activate(nodeId, { camera: "none" })` 是统一激活原语，默认通过 `onCommand` 发出 `focus-pane`；
  宿主在 `onCommand` 中同步应用后，`onFocus(nextActive, layerId)` 和 `doc.activeLayerId/activePaneId` 同步更新。
- `handle.controls.focusPane(paneId)` **只**做 DOM 聚焦（`emitCommand: false`），不会修改文档活动 pane；
  需要文档焦点时用 `activate` 或 `apply` `focus-pane`。
- 插入/删除/移动等命令走 `history.apply`（或 `applyBatch`）后调用 `handle.layout.update(history.doc)`；
  `handle.layout.onUpdate(listener)` 可监听已应用的文档。撤销/重做同样需要把 `history.doc` 推回 `update`。
- 外部整份替换（导入/重置）可用 `reset-layout` 命令或 `handle.layout.update(nextDoc)`；替换会卸载被移除 pane
  的 Svelte 实例并调用其清理函数。
- `handle.destroy()` 移除根 DOM、注销全局监听并清理所有 pane / strip chip / 背景清理函数；Svelte 卸载时调用一次。
- `doc.ui` 中的 theme/density/dragPreview 会由 `mountLayout` 自动应用（显式 doc.ui 字段优先于 `appearance` 选项；运行时 `handle.controls.setTheme(...)` / `setDensity(...)` 可临时覆盖直到 doc 字段再变化），读取 `theme/themeMode/density/densityMode`；`prefers-reduced-motion`、`inputExclusive`、`presentation` 仍由 DOM 适配器处理。`doc.dragBackend`（省略=`auto`，`set-drag-backend` 写入/撤销并随 JSON 序列化）是文档全局字段：`resolveEffectiveDragBackend` 优先 doc 显式值，`auto` 时使用显式 `interaction.dragBackend`，否则环境默认（`selectDragBackendForEnvironment` / `isChromiumMobileEnvironment`：Chromium 移动端 `pointer`，其余 `native`）；运行时 `controls.setDragBackend` 可用，但 doc 字段再变化时以 doc 为准。浏览器 `beforeprint`/`afterprint` 会自动切入/恢复 document 投影；`callbacks.onPresentationChange(mode)` 在实际切换（含自动打印与手动 `controls.setPresentation`）时通知宿主同步自身 chrome，`@media print` 共享同一投影 CSS。

## JSON 持久化

`LayoutDoc` 是唯一布局真源；`doc.ui` 可保存白名单 UI 偏好（theme/density/dragPreview/shellEditor/flush/fullPage），Layer 的 `name`/`opacity`/`pointerEvents`/`world`/`window`（`{ width, height, state?: "minimized" | "maximized" }`，省略 `window` = 画布层）是可序列化图层字段并随文档往返；窗口图层的位置、尺寸、最小化/最大化与内部 pane 树都在这份文档里，不需要额外文档/API。相机滚动与无限画布相机、settings 打开状态、presentation/打印预览、快捷键覆盖与 Mod+ 修饰键偏好（host localStorage）、Svelte 实例不进文档；demo 的 JSON 导出在纯 `LayoutDoc` 外顶层附赠 `shortcuts`（全量 effective map）与 `modifierKey`，没有 `floating` 字段。`filterDocForLayer` 切片删除 `visible`/`detached`/`world`/`opacity`/`pointerEvents`/`window`，保留 `name`、其它全局字段与 `ui` 并强制 `ui.fullPage=false`。

```ts
import { deserialize, repair, serialize, validate } from "@niri-layout/core";

const json = serialize(history.doc);

const parsed = deserialize(json);
if (parsed.errors.some((error) => error.startsWith("parse:"))) {
  // JSON 语法错误：保留当前文档/种子，不要用空 boot doc 覆盖宿主状态
} else if (!validate(parsed.doc).ok) {
  const repaired = repair(json);
  if (validate(repaired).ok) history.reset(repaired);
} else {
  history.reset(parsed.doc);
}
handle?.layout.update(history.doc);
```

- `deserialize` 的 `parse:` 错误表示语法失败（返回 boot 文档）；宿主必须显式拒绝。
- 当前 schema 的校验错误可用 `repair(raw)` 修复并丢弃未知字段；修好后仍应 `validate`。
- 全局字段（如 `resizeMode`、`titleDoubleClick`、`singleTabsBar`、`dragBackend`、`inputPriority`、`ui`）随 `LayoutDoc` 序列化。
  `dragBackend` 通过命令 `{ type: "set-drag-backend", mode: "auto" | "pointer" | "native" }` 修改（`auto` 删除字段），
  不是 pipe trait，也不能挂在节点上。
  `inputPriority` 通过命令 `{ type: "set-input-priority", inputPriority: { shortcuts, gestures } }` 修改，
  不是 pipe trait，也不能挂在节点上。
- UI 偏好通过命令 `{ type: "set-ui-preferences", patch }` 修改；它是历史中立的（不产生 undo 步、不清空 redo），
  撤销/重做保留当前 `ui`。`repair()` 会丢弃非法 `ui` 子字段；Layer 字段也按当前 schema 校验/修复并省略默认值
  （`name` 空、`opacity:1`、`pointerEvents:"auto"`、`world:(0,0)`、normal 窗口 `state`）。窗口命令
  `set-layer-window { layerId, window: LayerWindow | null }` 与 `set-layer-window-state { layerId, state: "normal" | "minimized" | "maximized" }`
  普通可撤销并受 interactive-live 不变量校验（最小化 active 自动回退；不能失去最后一个 interactive live 层）。
  `filterDocForLayer` 删除 `visible`/`detached`/`world`/`opacity`/`pointerEvents`/`window`，
  保留 `name`、其它全局字段与 `ui`，但强制切片 `ui.fullPage=false`，避免嵌套/弹出挂载抢占顶层 popover；`controls.setPresentation("document")`
  令布局根 `inert` 并暂停交互/native 拖拽，退出恢复原 inert 与交互（仅运行时，不写入文档）；
  `beforeprint`/`afterprint` 自动进入/恢复 document 投影，宿主可用 `callbacks.onPresentationChange(mode)` 同步自身 chrome。
- demo 的导出格式是纯 `LayoutDoc`（含 `ui`、`dragBackend` 与窗口图层）外加顶层 `shortcuts`、`modifierKey`；没有顶层 `preferences`
  或 `floating` 信封。宿主导入时自行解构这些顶层字段并校验/修复布局部分（`shortcuts`/`modifierKey` 由 demo 应用，不进 LayoutDoc）；
  旧顶层 `floating` 字段不迁移，会作为未知字段报错并忽略，窗口状态只从 `layers[*].window` 读取。刷新/导入时宿主可参照 demo 的 `reattachDetachedLayers`
  把非 window detached 层收回主布局（窗口图层保持原样）。

## 验证记录与边界

在临时副本中用**当前本仓源码/dist** 运行真实消费仓验证（不修改外部源码/依赖）：

- 消费仓 `svelte-check`：0 errors / 0 warnings；
- 消费仓 `tests/niri-layout.test.ts`：12 pass / 0 fail；
- 消费仓 `vite build --mode web`：成功；
- 消费仓 Playwright `tests/web/niri-workspace.spec.ts`：2 pass（挂载真实 code-graph panes、切回、
  `?niri=1`、strip `+` 新增 pane 与刷新持久化）；
- 独立最小 Svelte 5 消费者（Vite 生产构建 + Chromium）：26 项检查全部通过，覆盖真实 Svelte 子组件
  mount/update/undo 清理、registry fallback/自定义 hook/exclusive、主题/密度、`activate` 焦点与 `onFocus`、
  `serialize/deserialize/validate/repair` 往返、`destroy` 清理与 DOM 移除。

尚未覆盖：消费仓全量测试/全量 e2e、真实 VS Code webview/CSP、复杂偏好信封、`>500` pane 性能。
原消费仓目录直接测试被其旧 `node_modules` 缺少 `pipe-colors` 文件阻塞（环境依赖快照问题，非集成代码错误）；
其 `oxlint` 另报既有测试 `tests/niri-layout.test.ts:266` 的 `no-unsafe-optional-chaining`，未修改外部文件。

**API 结论**：现有 `createPaneTypeRegistry` + `mountLayout`/`LayoutHandle` + `createHistory` +
`serialize/deserialize/validate/repair` 已足够支撑真实 Svelte 5 消费，不需要新增公开 API；后续若出现第二个
Svelte 消费仓，再考虑可选的官方适配包，而不是把 Svelte 依赖引入 core/dom。
