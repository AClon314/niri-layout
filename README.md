# niri-layout

在线 Demo：<https://AClon314.github.io/niri-layout/>

niri 式空间布局库：**图层（Layer，z 轴）→ Pipe（一个标签组 + 一条滚动隧道）→ Pane**。

headless core + 原生 DOM adapter：布局算法与文档模型不碰 DOM、不绑定框架；DOM 层只用原生能力
（Pointer Events、`ResizeObserver`、rAF、原生滚动、CSS transform），不接管浏览器滚动。

```
Layer 2 (overlay)        ← z 轴堆叠；每层是一个独立的 niri 实例，可弹出成 PiP / 新窗口 / 新标签
┌──────────────────────────────────────────────────────────────┐
│  Layer 1 (workbench)  root pipe = x 轴流动（横向滚动）        │
│  ┌──────────────┐ ┌──────────────┐ ┌──────────────────────┐  │
│  │ pipe A       │ │ pipe B       │ │ pipe C (无组名)       │  │
│  │ ↓ flow:tabs  │ │ ↓ fit 栈     │ │  ↓                    │  │
│  │ ┌──────────┐ │ │ ┌──────────┐ │ │ ┌──────────────────┐  │  │
│  │ │ pane     │ │ │ │ pane fit │ │ │ │ ▸ pipe "Editors" │  │  │
│  │ └──────────┘ │ │ └──────────┘ │ │ │   pane · pane     │  │  │
│  │ ┌──────────┐ │ │ ┌──────────┐ │ │ └──────────────────┘  │  │
│  │ │ pane     │ │ │ │ pane fit │ │ │ ┌──────────────────┐  │  │
│  │ └──────────┘ │ │ └──────────┘ │ │ │ ▸ pipe "Docs"     │  │  │
│  │ [OUTPUT] tabs│ │ [FILES] tabs │ │ │   pane            │  │  │
│  └──────────────┘ └──────────────┘ └──────────────────────┘  │
└──────────────────────────────────────────────────────────────┘
```

一句话回忆模型：**Pipe 同时是一个 TabGroup 和一个滚动隧道** —— flowAxis 以外的交叉轴不再强制铺满（每个子节点有独立 `crossSize`），
箭头那轴畅通（默认 `flow:"scroll"` 堆叠滚动；`flow:"tabs"` 只呈现当前 tab、其他 tab 通过 strip 切换）；
**pipe 里的子节点就是这个组的“标签”**，条带（strip）列出它们、点击聚焦；条带默认在底部，也可以用 `Pipe.stripPosition` 放到顶/左/右（详见下文；**想要多个标签组就嵌套 pipe**）。每个 pipe 都有 `pipeName`
（`label`，默认 `Group N`），在成为真正的标签组（>1 个子节点）时显示为 strip 最左端/最上端的**固定设置 tab**（不可关闭）；
**只有一个 pane 的普通 pipe 不显示 tabs / strip**，看起来就是普通一列/一块 pane，等第二个 tab 加入才出现 tabs 栏；
例外是**横向 root pipe**：它始终显示 tabs 栏（即便只有一个子节点），因为 root 栏里的 settings tab / `+` 是启动其他 pipe/pane 的入口。
每个 pipe 的 tabs 栏最左侧是固定的 `pipeName` **设置 tab**（不可关闭），点击进入该 pipe 的设置面板。
strip 的 chip 可以像 Chrome tab 一样拖拽重排、拖进别的 pipe 加入、拖出布局脱离成新 pipe；`+` 固定在右端不被遮挡，
chip 轨道可横向滚动。

| 概念 | 含义 |
| --- | --- |
| **Layer** | z 轴上的一个平面，一个 Layer 就是一个 niri 实例：自己的 `rootId`、`activePaneId`、宿主 `style`（opacity/filter/transform…）。`doc.layers` 从底到顶，`activeLayerId` 决定谁接收输入；`detached` 表示它正住在弹出窗口里。 |
| **Pipe** | 既是 **标签组**（`pipeName`=`label` / `color` / `gap` / `stripPosition` / `maxLength` / strip）又是**隧道**：`flowAxis: "x" \| "y"` 是畅通轴（可滚动），交叉轴由子节点 `crossSize` 决定（默认 `100cqmin` / `"fill"`）。子节点可以是 Pane 或嵌套 Pipe。**非 root 且 `children > 1` 的 pipe 才显示 strip/tabs**（单成员普通 pipe = 普通列，不显示 tabs，即使带 label/color；父级 strip 里代表它的 chip 显示其唯一成员的 title，但 `pipeName` 仍保存在 doc 中，加入第二个成员后自动恢复显示）；**横向 root pipe 始终显示 strip**（特例）。strip 里第一个固定 tab 是 `pipeName` 设置 tab（不可关闭，点击打开设置面板），后面是子节点 chips。文档规范化时没有 `label` 的 pipe 自动获得默认名：**layer root 为 `niri`**（多层自动编号 `niri 2`…），嵌套 pipe 为 `Group N`。 |
| **Pane** | 叶子瓦片 / 一个标签。`title` 渲染在**底栏**；`size` 决定它沿父 Pipe 的 `flowAxis` 占多少，`crossSize` 决定交叉轴长度。 |
| **Size / CrossSize** | `size` 沿父 Pipe flowAxis：`number`（固定 px）\| `"fit"`（内容自适应）\| `"fill"`（平分剩余空间）；`crossSize` 沿交叉轴额外支持 CSS 长度（如 `100cqmin`/`100cqmax`/`100%`）。 |
| **Pipe.flow** | `"scroll"`（默认，按 `size` 排布、超出则滚动）\| `"tabs"`（只呈现当前 tab，当前 tab = 包含 layer activePane 的子节点，否则第一个子节点；其他子节点仍挂载但隐藏，通过 strip 切换）。**可继承**：省略时继承父 pipe，显式值覆盖，`null` 重置回默认 `"scroll"`。 |
| **Pipe.gap / stripPosition / maxLength / defaultLength / minLength / newPaneType** | 同样继承：`gap` 是当前 pipe 子节点间距（px），省略继承父级，`null` 回退到根布局 `--layout-gap`/`LayoutOptions.gap`；`stripPosition` 接受 `"bottom" \| "top" \| "left" \| "right"`，默认 `"bottom"`，`null` 重置回 `"bottom"`，与 `flowAxis` 正交；`maxLength` 是沿父 pipe `flowAxis` 的子节点最大长度（CSS 长度如 `"100%"` / `"100cqmin"` / `"100cqmax"` / `"320px"`（旧视口单位 `vw/vh/vmin/vmax` 解析仍支持）；**`null` 表示无限制**，不再接受 `"none"`/空串；省略继承，显式 `"100%"` 可重置回默认上限；默认 `"100%"` 相对父 pipe 可见内容长度（已扣除 strip 与 scroll padding，保证 100% 不会撑出滚动条））；`defaultLength` 是子节点未在代码中指定 `size`/长宽时的 flow 轴默认长度（CSS 长度或 `"fit"`/`"fill"`；root niri 默认 **`"50%"`**，纵向 pipe 自动默认 `"fit"`；显式 `size` 始终优先）；`minLength` 是沿 flow 轴的最小长度硬限制（CSS 长度或 **`null` = 不限制最小**，root 默认 `null`）；显式/默认长度都会被 `minLength`/`maxLength` 硬夹取（min 优先）；`newPaneType` 是宿主自定义 `paneType`，省略继承、显式字符串覆盖、`null` 重置默认 **`"shell"` (JS shell)**，统一决定新建 tab/pane 的默认类型（空布局点击、toolbar/Alt+T、strip/settings `+`、shell 省略 kind 的 `niri.addPane()/addPipe()`、pop-out 与 TUI）。 |
| **LayoutDoc 全局属性（resizeMode / titleDoubleClick / singleTabsBar / doubleClickInterval / longPressDuration）** | **全局文档属性，不继承**：`resizeMode` 默认 `"extend"`（或 `"resize"` 同时调整相邻节点保持总和），作用于文档所有 splitter，命令 `set-resize-mode`；`titleDoubleClick` 默认 `"niri"`（Full niri；root 标题回退原生全屏），可选 `"web"`（Web 铺满）或 `"screen"`（原生 Fullscreen API + Full niri），命令 `set-title-double-click`；`singleTabsBar` 默认 `false`（每个 group pipe 各自显示 strip），设为 `true` 时全局只保留 **root pipe 的唯一 tabs 栏**，嵌套 group pipe 全部隐藏 strip；该唯一栏像 Chrome/Firefox 标签页组一样把嵌套 pipe 渲染为**可展开/收起的彩色分组**（分组色点 + 着色下划线 + 标签 + 成员数 badge + 展开箭头；默认组色以稳定 **`pipe.id` 做 FNV-1a 随机种生成 OKLCH hue**，按主题取 L/C，显式 `pipe.color` 仍覆盖；点击分组头切换展开，不激活布局；**拖分组头可重排/移动 pipe，拖拽嵌套叶子按真实父 pipe 与锚点落位，微小拖动不会再被 ungroup 到 root**，拖到其他分组成员则加入该组；**长按 pipe chip/分组头/pipeName 标签（松手且未移动）进入该 pipe 的 settings 面板**；折叠且包含 active pane 时显示 Firefox 式 active-tab proxy；点击叶子激活对应 pane；**展开/收起淡入缩放动画遵循 `cameraAnimation`（`data-camera-motion=off` 关闭）与 `prefers-reduced-motion`**；展开状态是 mount runtime、不进 doc），嵌套标签也仍可在 settings tabs 树中管理，命令 `set-single-tabs-bar`；`doubleClickInterval` 默认 `200` ms（双击最大间隔，命令 `set-double-click-interval`）；`longPressDuration` 默认 `500` ms（鼠标/触摸/触控笔长按触发时长，命令 `set-long-press-duration`）。全部只存储在 `LayoutDoc` 顶层；root fields Global 中 `doubleClickInterval` / `longPressDuration` 各配 `<input number>` + 节拍检测器（反复双击采样平均间隔 / 按住松手采样平均时长，松手后检测器才改变形态）。 |
| **Surface** | runtime 概念：一个 layer 渲染在哪 —— 主文档 layer / Document PiP / 新窗口 / 新标签（见「弹出（pop-out）」）。 |

## 安装

当前**未发 npm**（保持 `0.1.0` 源码/构建布局，本轮不执行发布），以 monorepo 内部包消费；仓库已具备 M8 打包产物：

- `bun run build` 依次用 `tsc` 构建 `@niri-layout/core`、`@niri-layout/i18n`、`@niri-layout/dom`、`@niri-layout/shell-web`、`@niri-layout/shell-codemirror` 到各自 `dist/`，产出 ESM `.js`、`.d.ts`、`.js.map` 与 `.d.ts.map`。
- 各包 `exports` 的 `types/import/default` 指向 `dist/`，同时保留 `bun`/`development` 条件指向 `src/`，所以 workspace 单测/类型检查/dev 仍直接消费 TS 源码，不会读到旧产物；`bun run demo:build` 会先执行 `bun run build` 再 Vite 打包 demo（Vite 生产构建走 `import` → `dist`）。
- 包元数据补了 `repository` / `homepage` / `bugs` / `engines` / `publishConfig.access = public` / `files`（i18n 含 `locales` + `dist`）；真正 `npm publish` 留给后续发布窗口。
- i18n 的 `dist/index.js` 仍引用包根 `../locales/*.json`，所以 `files` 同时携带 `locales/`；`package.json` 与 `LAYOUT_VERSION` 仍为 `0.1.0`。

## 快速开始

```ts
import { createHistory, createLayout, serialize } from "@niri-layout/core";
import { mountLayout } from "@niri-layout/dom";

const doc = createLayout({
  layers: [
    {
      id: "workbench",
      root: {
        kind: "pipe",
        flowAxis: "x",                      // root：横向滚动
        children: [
          {
            kind: "pipe", id: "left", flowAxis: "y", size: 360, label: "Files", color: "#4aa8ff",
            children: [
              { kind: "pane", id: "graph", title: "Graph", size: "fit", minHeight: 200 },
              { kind: "pane", id: "symbols", title: "Symbols" },
            ],
          },
          {
            // 一个列里放两个标签组 → 嵌套 pipe
            kind: "pipe", id: "right", flowAxis: "y", size: 380, children: [
              {
                kind: "pipe", id: "editors", flowAxis: "y", size: "fill", label: "Editors", color: "#5eead4",
                children: [
                  { kind: "pane", id: "source", title: "layout.ts", size: "fill" },
                  { kind: "pane", id: "test", title: "layout.test.ts" },
                ],
              },
              {
                kind: "pipe", id: "docs", flowAxis: "y", size: "fill", label: "Docs", color: "#f0a",
                children: [{ kind: "pane", id: "notes", title: "Notes", size: "fill" }],
              },
            ],
          },
        ],
      },
      activePaneId: "graph",
    },
    {
      id: "overlay",
      style: { opacity: "0", transform: "translateY(12px)", pointerEvents: "none" },
      root: {
        kind: "pipe", flowAxis: "y",
        children: [{ kind: "pane", id: "palette", title: "Command palette" }],
      },
      activePaneId: "palette",
    },
  ],
  activeLayerId: "workbench",
});

const history = createHistory(doc, { recordFocus: false });

const handle = mountLayout(document.querySelector("#layout")!, {
  doc,
  onCommand(command) {
    if (history.apply(command)) handle.update(history.doc);
  },
  onAddPane({ pipeId }) {
    // strip 上的 “+” 按钮：宿主决定新 pane 长什么样
    const pane = { kind: "pane", id: `pane-${Date.now()}`, title: "untitled" } as const;
    if (history.apply({ type: "insert-pane", pane, parentId: pipeId })) handle.update(history.doc);
  },
  renderPane(pane, slot) {
    const view = createMyContent(pane);
    slot.append(view.el);              // 每个 pane 元素只调用一次
    return () => view.destroy();       // pane 被关闭时调用
  },
});
```

容器自己要有限定高度（`flex: 1; min-height: 0` 或固定高）。库会把它变成布局根。

## 布局语义（`computeGeometry`）

- 父 Pipe 沿 `flowAxis` 依次摆放子节点；交叉轴（垂直方向）不再强制铺满，每个子节点可有自己的 `crossSize`。
- 子节点沿父 Pipe 流动轴的长度：
  - `number` → 固定像素；
  - `"fit"` → 内容自适应：pane 用**测量到的内容高度 + 底栏高度**，pipe 用子节点累计 + gap；
  - `"fill"` → 平分「父 Pipe 可见长度 − 固定/自适应子节点 − gap」剩下的部分；
  - **省略 `size`**：
    - 父 Pipe 沿 **x 轴**（例如横向 root 里的竖向子 pipe / 列 / 直接子 pane）→ 默认 **约 50% 可见长度**
      （`(可见长度 − gap) / 2`，两列 + gap 刚好铺满；第三列开始横向滚动 —— niri 的默认列宽）。
    - 父 Pipe 沿 **y 轴** → 默认 `"fit"`（尊重子元素高度：pane 按内容高度、pipe 按子节累计）。
- **交叉轴长度 `crossSize`**（`Pane` / `Pipe` 都支持 `number | "fit" | "fill" | CSS 长度`）：
  - 省略时：父 Pipe 沿 **x 轴** → 默认 `100cqmin`（相对父 pipe 可见 inner 盒的较小边，横向 root 通常等于满高，竖屏取较小边）；父 Pipe 沿 **y 轴** → 默认 `"fill"`（铺满宽度）；
  - **flow 轴默认长度来自父 pipe 继承的 `defaultLength`**：root niri 默认 `50%`（按减 gap 后的可用长度均分，两列正好铺满），纵向 pipe 默认 `fit`；代码里显式给的 `size`（长宽）优先，但渲染时会被父 pipe 解析出的 `minLength` 与 `maxLength` 硬性夹取；
  - 显式 `number` / `"fill"` / `"fit"` / CSS 长度（`"100%"` 相对父交叉轴可见长度；`cqmin`/`cqmax` 相对父可见盒）；结果 clamp 到父交叉轴长度与节点最小值之间；
  - 非 flowAxis 方向仍只放 **一个元素**；需要多个沿交叉轴排列的元素时，仍然组合成嵌套 pipe。
- 因此「横向 root → 竖向子 pipe → pane」不再是新 pane 的强制形态：`closeAll` 后新建 pane 直接作为 root 子节点（无 wrapper pipe），默认高度 `100cqmin`；四个角点拖拽可直接调整每个 root 子节点的 `crossSize` 高度。
- **默认 `flow: "scroll"`**：子节点按上面的 `size` 规则依次排布；超出时该 Pipe 自己**原生滚动**
  （`.nl-pipe-body` 的 `overflow: auto`，只滚 `flowAxis`）。`size: "fill"` 仍然表示平分剩余空间，
  与 `Pipe.flow` 无关（要“平均铺满”给子节点设 `size:"fill"` 即可）。
- **`flow: "tabs"`（标签页模式）**：该 pipe 始终只呈现**一个当前 tab** —— 包含当前 layer
  `activePaneId` 的那个子节点（没有/不在此 pipe 时回退到第一个子节点），它填满 pipe 的 flow 轴 inner 长度，
  交叉轴按该节点的 `crossSize`（默认 `100cqmin` / `"fill"`，仍扣掉自己的 strip）；其他子节点在 doc 树里保留、DOM 仍挂载但隐藏（`.is-tab-hidden`，
  `display:none`，不参与测量/导航/滚动），通过 tabs strip 点击切换。点击其他 chip 会 `focus-pane`
  到该子树的 active pane，从而把当前 tab 切过去。几何里隐藏 tab 的 placeholder `NodeBox` 标记 `hidden:true`
  且宽高为 0，`LayerGeometry.panes` 只列出可见 pane。
- strip 规则：非 root pipe 在 `children.length > 1` 时有 strip；**横向 root pipe（`flowAxis: "x"`）始终有 strip**
  （0/1 个子节点也保留，用于 settings tab 与启动其他 pipe/pane）；竖向 root pipe 无 strip。条带位置由
  `stripPosition` 决定：`bottom/top` 扣 `headerSize` 高度，`left/right` 扣 `headerSize` 宽度；NodeBox 统一给出
  `inner`（排除 strip 后的可用矩形/track 原点）、`stripRect`（绝对坐标）、`stripWidth`/`stripHeight` 和
  `stripPosition`。当前所有几何（子节点排布、splitter、drop indicator、scroll plan、Expand、dropIndex）都基于
  `inner`，加/删成员或切换条带边时几何同步变化。
- `"fit"` 需要一次测量回填：DOM adapter 观察 `.nl-pane-content` 并只回填**内容高度**（`.nl-pane-content`
  宽度是铺满 pane 的 block 宽度，回填宽度会让 pane 每帧缩 2px 直到 `minPaneWidth` 形成“慢慢收缩”动画，
  已去掉）；无测量环境（终端/worker）用 `minWidth/minHeight/defaultPaneExtent` 兜底。

`computeGeometry(doc, options, measurement)` 返回：

```ts
{
  layers: LayerGeometry[],           // 每层一份，按 doc.layers 顺序
  byId: Map<NodeId, NodeBox>,        // 所有层的节点
  layerById: Map<LayerId, LayerGeometry>,
}
```

`NodeBox`（扁平面板：每层 `LayerGeometry.boxes` 是 preorder 数组，直接子节点只存 id 于 `childIds`，统一经 `LayoutGeometry.byId` 查询）：`{ id, kind, parentId, layerId, depth, x, y, width, height, flowAxis, childIds,
contentWidth, contentHeight, overflowX, overflowY, sizeMode, extent, autoSize,
body?, stripHeight, stripWidth, stripPosition, stripRect, inner,
flowMode?, resizeMode?, gap?, maxLength?, defaultLength?, minLength?, newPaneType?, label?, color?, hidden? }`。
坐标是「层内容坐标」（不含滚动偏移，滚动由 DOM 承担）；`inner` 是去掉条带后的内容矩形（track 坐标原点）。

### 尺寸与边界

所有尺寸命令（`resize-node`、拖 splitter、`Alt+Minus/Equal`）都经过 `CommandBounds` 夹取。
**几何和 reducer 必须用同一套边界**，否则「预览的尺寸」和「落库的尺寸」会不一致：

```ts
const options = defaultLayoutOptions({ minPipeSize: 160, maxPipeSize: 2400, defaultPipeSize: 420 });
const bounds = boundsFromOptions(options);          // core 提供
const history = createHistory(doc, { bounds });
applyCommand(doc, command, bounds);                 // 同一个 bounds
```

浏览器里不用手写：`mountLayout` 的 `bounds` 不传时会跟随 `--layout-min-pipe-size` /
`--layout-max-pipe-size` 等 CSS 变量。非像素宿主（终端以“字符格”为单位）应当自己给
`options`、`bounds` 和 `history` 传同一组数值。

## 命令

| 命令 | 字段 | 行为 |
| --- | --- | --- |
| `insert-pane` | `pane, parentId, index?` | 插入 Pipe（成为该组的成员 / 标签） |
| `remove-pane` | `paneId` | 删除；空 Pipe 一并清理（`keepEmptyPipes` 可保留） |
| `move-pane` | `paneId, parentId, index?` | 同 Pipe 重排或跨 Pipe/跨组移动；index 是**移除后**目标容器中的插入位置 |
| `wrap-pane` | `paneId, pipe, parentId, index?, paneSize?` | **脱离/包装**：把 pane 从原 pipe 拆出、装进一个**新 pipe**（`pipe.id` 必须未使用；`label` 缺省自动分配 `Group N`），插入 `parentId` 的 `index`；原 pipe 空了会按 `keepEmptyPipes` 清理。**槽位/长度记忆**：同轴包装继承 pane 旧 `size`；从嵌套列拆到父 pipe 时继承源列 pipe 的槽位 `size`；跨轴移动的 pane 清掉旧轴 token；拖拽可传 `paneSize` 把隐式默认宽/高物化为新 pipe `flowAxis` 上的数值，避免拆出后缩小（显式 `fit`/`fill`/数字 token 保留语义） |
| `group-panes` | `paneIds, pipe, parentId, index?, anchorPaneId?, paneSizes?` | **组合**：把 ≥2 个已有 pane（可来自不同父 pipe）装进同一个**新 pipe**（`pipe.id` 必须未使用；子节点顺序 = `paneIds`；朝向由 `pipe.flowAxis` 决定），插入 `parentId` 的 `index`；原 pipe 空了按 `keepEmptyPipes` 清理；**新 pipe 的槽位 `size` 继承 anchor（默认目标/第一个仍在父 pipe 的）pane 的旧 size**，跨轴子 pane 清掉旧轴 size；`paneSizes` 可显式指定子 pane 在新 pipe `flowAxis` 上的长度（拖拽同轴组合时把默认/隐式宽度物化，保持原长度不缩小）；如果 `parentId` 是非 root pipe 且其子节点被全部组合走，则新 pipe 直接替换该空父 pipe 的槽位并继承父 pipe 的槽位 size（折叠空壳，避免无意义嵌套）；一步 undo |
| `focus-pane` | `paneId` | 设置所属 Layer 的焦点 + 切换 `activeLayerId` |
| `resize-node` | `nodeId, size` | 夹到节点自己的范围（pipe 用 `minPipeSize/maxPipeSize`；pane 按父 pipe 轴向用 `minWidth/minHeight`），把任意节点变成固定尺寸 |
| `resize-nodes` | `sizes: { nodeId, size }[]` | 一次事务设置多个节点尺寸（对角拖拽：pane + 祖先 pipe），单步 undo，按各自父 pipe 轴夹取 |
| `resize-pair` | `firstId, firstSize, secondId, secondSize` | 同时调整同一父 pipe 下的两个兄弟节点（`resize` 拖拽提交，一步 undo） |
| `set-node-size` | `nodeId, size` | 显式设为 `number \| "fit" \| "fill"`；`null` 清除显式 token、回到省略 `size` 的默认语义（例如 pop-out 收回原尺寸） |
| `set-pipe-flow` | `pipeId, flow` | `"scroll" ↔ "tabs"`；`null` 重置回默认 `"scroll"`（长按 edge 并松手触发；默认 scroll） |
| `set-resize-mode` | `mode` | 切换**全局**（整个 LayoutDoc，非 per-pipe、不继承）splitter 拖动模式：`"extend"`（默认，删除字段）↔ `"resize"`（长按 edge 松手或 fields 表单触发） |
| `set-title-double-click` | `mode` | 切换**全局**标题双击动作：`"niri"`（默认，删除字段；Full niri，root 标题回退原生全屏）、`"web"`（Web 铺满）或 `"screen"`（原生 Fullscreen API + Full niri） |
| `set-single-tabs-bar` | `enabled` | 切换**全局**唯一 tabs 栏：`true` 启用（只渲染 root pipe strip，展开在 root 层），`false` 恢复每 pipe 各自 strip（删除字段） |
| `set-double-click-interval` | `interval` | 设置**全局**双击最大间隔（ms，正有限数；设回 200 删除字段） |
| `set-long-press-duration` | `duration` | 设置**全局**长按触发时长（ms，正有限数，鼠标/触摸/触控笔共用；设回 500 删除字段） |
| `set-pipe-new-pane-type` | `pipeId, newPaneType` | 设置可继承的新建 tab/pane 默认 `paneType`：非空宿主类型字符串（如 `"shell"` / `"blank"` / `"graph"`）或 `null` 重置默认 `"shell"` |
| `set-pipe-max-length` | `pipeId, maxLength` | 设置可继承子节点最大长度：CSS 长度（`"100%"` / `"100cqmin"` / `"100cqmax"` / `"320px"` 等）或 **`null` = 无限制**（不用 `"none"`/`""`）；要重置回默认上限显式传 `"100%"`；可选 `inherit: true` 删除显式覆盖恢复继承父级 |
| `set-pipe-default-length` | `pipeId, defaultLength` | 设置子节点省略 `size` 时的默认 flow 轴长度：CSS 长度 / `"fit"` / `"fill"` 或 **`null` = 重置默认**（root x `50%`，纵向 `fit`）；可选 `inherit: true` 恢复继承父级 |
| `set-pipe-min-length` | `pipeId, minLength` | 设置子节点 flow 轴最小长度硬限制：CSS 长度或 **`null` = 不限制最小**；可选 `inherit: true` 恢复继承父级 |
| `set-pipe-strip-position` | `pipeId, position` | 切换条带边：`"bottom" \| "top" \| "left" \| "right" \| null`（`null` 重置为 `"bottom"`）；继承规则同其他 pipe traits（省略继承，显式覆盖，`null` 重置） |
| `set-pipe-meta` | `pipeId, label?, color?, gap?` | 改标签组的 `pipeName`/组色/子节点间距；`label: null` 重置默认名（root 为 `niri`，嵌套为新的 `Group N`；pipe 永远有名字），`color: null` 清除组色，`gap: null` 回退根布局默认间距 |
| `insert-pipe` | `pipe, parentId, index?, panes?` | 原子地建 Pipe + 新 pane |
| `insert-nodes` | `nodes, rootId, parentId, index?` | 插入整棵**新**子树（新的嵌套组、带初始内容）；子树必须自包含 |
| `remove-pipe` | `pipeId` | 删除整棵子树（root pipe 需走 `remove-layer`） |
| `dissolve-pipe` | `pipeId` | **解体（Ungroup）** 非 root pipe：把它的子节点按原顺序提升到父 pipe 的原槽位（保留 metadata）；**跨轴解体时把被解 pipe 的槽位 `size` 传给每个子节点**（例如竖列宽度变成每个子 pane 在横向 root 中的宽度，减少记忆负担；同轴解体保留各自 size）；删除该 pipe；空父链按 `keepEmptyPipes` 清理；root 拒绝 |
| `move-pipe` | `pipeId, parentId, index?` | 重排/嵌套；禁止移进自己的子树 |
| `insert-layer` | `layer, nodes` | 注册一整层（`activePaneId` 必须属于该层） |
| `remove-layer` / `move-layer` / `focus-layer` | `layerId, index?` | 图层 z 序与激活 |
| `set-layer-style` | `layerId, style` | 合并宿主样式（opacity/filter/…） |
| `set-layer-detached` | `layerId, detached` | 标记/收回“住在弹出窗口里”的层 |
| `scroll` | `pipeId, left, top` | **运行时命令**：reducer 原样返回，适配器自己滚动 |

`applyCommand(doc, cmd)` 纯函数：非法/无变更返回**同一个引用**。

## `@niri-layout/core` API 速查

```ts
// 文档
createLayout(input) / emptyLayout() / createPane / createPipe
nextPipeLabel(nodes) / nextRootPipeLabel(nodes, excludeId?)   // 嵌套默认 Group N / root 默认 niri
resolvePipeTraits(doc, pipeId)                              // 继承后的 { flow, gap, stripPosition, maxLength }（WeakMap 缓存）
resolveResizeMode(doc)                                      // 全局 resizeMode：doc.resizeMode ?? "extend"
resolveTitleDoubleClick(doc)                                // 全局标题双击：doc.titleDoubleClick ?? "niri"
resolveNewPaneType(doc, pipeId)                             // 继承后的 newPaneType（默认 "shell"）
nodeDisplayTitle(doc, nodeId)                               // pane/pipe 显示名（单成员 pipe 递归显示唯一成员）
planPaneInsertion(doc, { targetPipeId?, activePaneId? })     // 统一插入计划（显式 pipe / 嵌套插入 / root 直插，不再自动包 pipe）
insertionCommands(plan, pane, wrapPipe?)                     // 由插入计划生成 insert-pane/insert-pipe + focus-pane 命令批
rootBranchInsertIndex(doc, rootId, activePaneId?)            // active 分支后的 root 插入位
closePipeChildrenCommands(doc, pipeId?)                      // 关闭管道全部子节点（默认 active root）的命令批
planLayoutAction(doc, geometry, action)                      // 纯动作规划：focus/move-pane/move-pipe/resize/close/toggle/cycle/layer → 命令批 + reason/label
resolveLayoutKey(event)                                      // 共享键盘解析：Alt 焦点/移动/resize（DOM/TUI/Web 同一套默认键位）
DEFAULT_KEYBINDINGS / LAYOUT_KEYBINDINGS / DEFAULT_ACTION_KEYS // 单一默认键位表（core 导出，demo keymap/TUI 共用）
getNode / getPane / getPipe / getLayer / activeLayer / activePaneId
parentOf / findNodePosition / pathOf / isAncestor / layerNodeIds / layerPaneIds
firstPaneInSubtree / focusTargetInSubtree / detachedPaneIds / paneCount
nextId / resetIdCounter

// 命令
applyCommand / applyCommands / validateCommand / resolveBounds / clampPipeSize
boundsFromOptions / isRuntimeCommand / isFocusCommand

// 几何
computeGeometry(doc, options?, measurement?, overrides?) / defaultLayoutOptions
planPipeExpand(doc, targetId, options?)                    // Expand 动作的纯尺寸计划（runtime-only）
pipeHasStrip(pipe, isRoot)                                  // strip 规则
dropIndexInPipe(geometry, pipeId, offset, excludeId?)       // 拖拽命中
slotOffsetInPipe(geometry, pipeId, nodeId)
scrollPlanForNode(geometry, nodeId, align, currentOffsets)   // 外→内滚动计划（pane/pipe 分支）
intrinsicExtent / nodeExtent / layerPaneBoxes

// 导航
neighborPane(geometry, paneId, dir) / focusCommandFor(geometry, paneId, dir)
moveCommandFor(doc, paneId, dir) / movePipeCommandFor(doc, pipeId, dir)
resizeCommandFor(doc, nodeId, delta, geometry?) / readingOrder / nextPaneId

// 语义视图（扁平 preorder，DOM/TUI/host 共用）
createLayoutView(doc, { geometry?, state? }) / createViewState / updateViewState / viewSingleTabsBar
layoutIndex(doc) / layerNodeIds / layerPaneIds

// 历史 / 校验 / 序列化
createHistory(doc, { limit?, bounds?, recordFocus? })
validate / assertValid / repair / clone / serialize / deserialize
```

`LayoutOptions`：`gap` 8、`padding` 8、`headerSize` 34、`minPaneWidth` 120、`minPaneHeight` 96、
`defaultPaneExtent` 160、`defaultPipeSize` 420、`minPipeSize` 160、`maxPipeSize` 2400、
`viewportWidth/Height`。core `DEFAULT_LAYOUT_OPTIONS` / `DEFAULT_BOUNDS` 与 DOM 默认值（CSS 变量）共用
同一组默认几何常量（minPipeSize 160）；改默认值只改 core 常量并同步 CSS。

## `@niri-layout/dom` API

### `mountLayout(container, options)`

| option | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `doc` | `LayoutDoc` | 必填 | 初始文档；之后用 `handle.update()` |
| `onCommand` | `(cmd) => void` | – | 手势命令；**必须同步落库并 `update()`** |
| `onFocus` | `(paneId, layerId) => void` | – | active layer / pane 变化 |
| `renderPane` | `(pane, slot, context) => void \| cleanup` | – | 每个 pane 元素创建时一次；返回清理函数（`slot` 是 `.nl-pane-content`）。第三参 `PaneRenderContext` 直接给出 `{ paneId, pane, root, body, content, header, title, titleText, titleSlot, actions, tail }`，宿主无需查询内部 DOM 层级（shell 的 `titleSlot` / iframe host 都改用 context） |
| `renderPaneTitle` | `(pane, slot, context) => void \| cleanup \| false` | – | 自定义 pane 标题内容（第三参同上 `PaneRenderContext`）。`slot` 是专用 `.nl-pane-title-slot[data-drag-handle]`（不再塞进默认文本节点）；默认文本 `.nl-pane-title-text` = `pane.title ?? pane.id`，slot 有内容时自动隐藏默认文本。返回 `false` 表示不接管、保留默认标题（shell 在 `renderPane` 里挂 `titleSlot` 时仍使用该 slot）；返回清理函数随标题重建/pane 销毁调用。标题/操作槽都在底栏 header 内，输入/按钮自动排除拖拽；TUI 不消费此 DOM hook，而通过 core `nodeDisplayTitle` 与 `TermRenderHooks` 渐进覆盖 `paneTitle/paneLines/chipLabel` |
| `renderPaneActions` | `(pane, slot, context) => void \| cleanup` | – | 在 pane 头栏最右侧的 `.nl-pane-header-actions` 槽里追加按钮/控件（排在大小 tail 之后，所以关闭按钮天然在右下角）；按钮不会触发拖动。`context` 同样是完整 `PaneRenderContext`（超集包含 `header/actions/titleSlot/...`）与 `paneId/pane` |
| `renderStripChip` | `(node, chip, context) => void \| cleanup` | – | 自定义 strip chip 内部内容；库仍拥有 `.nl-pipe-strip-tab[data-child-id]`、激活态和点击/拖拽委托（`context: { pipeId, childId, title, active, kind, node }`） |
| `onAfterRender` | `(context) => void` | – | 渲染管线后置节点：每帧 render 完成后拿到 `{ root, doc, geometry }`，可做二次 DOM 调整（不要写入 layout 状态） |
| `onAddPane` | `({ pipeId }) => void` | – | 组 strip 上的 “+” 按钮：往这个 pipe 加成员 |
| `onPipeLabelClick` | `(pipeId) => void` | – | `pipeName` 设置 tab 被点击（设置面板会自动打开；可作额外通知） |
| `onPipeRenameRequest` | `(pipeId) => void` | – | 设置面板里点 `Rename` 时回调宿主（例如弹出重命名输入框） |
| `renderPipeSettingsActions` | `(pipe, slot, context) => void \| cleanup` | – | 在内置设置面板的 `.nl-pipe-settings-actions` 行追加宿主按钮；`context: { pipeId, root }`，面板关闭/重绘时调用 cleanup |
| `pipeSettingsTabs` | `(pipe, context) => { id, label, render }[]` | – | 向内嵌 settings tabs pipe 追加宿主分区 tab（demo:`keys`/`import`）；`render(slot, { pipeId, root })` 可返回 cleanup，标签重绘时更新 |
| `paneClass` | `(pane) => string \| undefined` | – | 额外 class（pane 对象变化时重算） |
| `paneTypes` | `ReadonlyArray<{ id, label? }> \| (() => ...)` | – | 宿主提供给 settings `fields` 的 `newPaneType` 单选分组选项（demo 传 `ALL_PANE_KINDS` + i18n 标签）；省略时至少包含默认 `"shell"` 与当前值 |
| `paneExclusive` | `(pane) => boolean` | – | 独占 hook：返回 true 的 pane（demo: iframe game）拥有原始输入；跳过 layout 的 body 拖拽/背景滚轮/键盘快捷键（Esc/fill/expand 保留），**标题栏仍可拖拽移动**；Demo 同时让窗口快捷键让路 |
| `options` / `bounds` | `Partial<LayoutOptions>` / `Partial<CommandBounds>` | CSS 变量 | 覆盖几何/钳制；`bounds` 不传则跟随 CSS |
| `interactive` | `InteractionConfig \| false` | `{}` | 手势开关与参数（含 `chipLongPressMs`、`splitterLongPressMs`、`middleClickClose`、`threeFingerScroll`、`dragPreview: "label" \| "element"`） |
| `measure` | `boolean` | `true` | 观察 pane 内容以支持 `"fit"` |
| `showSplitters` | `boolean` | `false` | 默认隐藏 splitter 视觉条（碰撞箱仍生效）；设为 `true` 显示可选视觉条（也可用 `handle.setShowSplitters()`、`data-splitters="visible"` 或 CSS 变量） |
| `maxSplitterChildren` | `number` | `12` | 超过该子节点数的 pipe 不渲染 splitter DOM（长栈保持 60fps） |
| `autoResize` | `boolean` | `true` | 容器尺寸变化重算 |
| `theme` | `"auto" \| "night" \| "day" \| "warm"` | `"auto"` | 主题：`auto` 默认随 `prefers-color-scheme` 在夜间 OLED 纯黑 / 日间水墨纯白间切换；`warm` 是淡黄色护眼主题 |
| `onThemeChange` | `(theme, mode) => void` | – | 解析后的实际主题（`night`/`day`/`warm`）或模式变化时回调，便于同步宿主壳的主题 |
| `onActivate` | `(event) => void` | – | 每次激活（点击、strip、滚轮、键盘、settings、API…）回调 `{ targetId, paneId, by, camera }`，便于宿主记录来源/埋点 |
| `density` | `"auto" \| "compact" \| "default" \| "touch"` | `"auto"` | DPI/密度预设：统一缩放文字 + 间距 + 内置按钮尺寸；`auto` 在 coarse pointer 上用 `touch`，否则 `default` |
| `onDensityChange` | `(density, mode) => void` | – | 解析后的实际密度（`compact`/`default`/`touch`）变化回调 |
| `cameraAnimation` | `boolean` | `true` | 相机滚动/布局 move 动画开关；`false` 让聚焦/滚动立即到位并关闭 transform transition |
| `cameraDuration` | `number` (ms) | 读 `--layout-camera-duration`，180 | 相机滚动补间时长 |
| `cameraEasing` | `string` | 读 `--layout-camera-easing`，`cubic-bezier(.2,.8,.2,1)` | 相机滚动曲线，支持 CSS 的 `linear` / `ease*` / `cubic-bezier()` / `steps()` / `linear()` |
| `cameraCenter` | `"off" \| "continuous"` | `"off"` | 持续居中：焦点/布局变化时自动把 active pane 居中（一次性居中用 `handle.centerActive()`）；不阻止手动滚轮 |
| `injectStyles` / `styleNonce` | `boolean` / `string` | `true` / – | 内置样式注入与 CSP |

### `LayoutHandle`

`update(doc)`（同引用直接返回）· `setOptions` · `getNodeElement` / `getPaneElement` /
`getLayerElement` · `getPaneParts(paneId)` / `getPipeParts(pipeId)`（稳定 DOM 部件引用，见「渐进式定制」）·
`setShowSplitters(visible)` · `setDragPreview("label" | "element")` · `openPipeSettings(pipeId | null)`（`pipeSettings` 只读当前值）·
`toggleFill(nodeId, "niri" | "web")` / `exitFill()` / `requestFullscreen()`（`fill` 只读当前 `{ nodeId, mode, screen } | null`）·
`togglePipeExpand(pipeId)`（`expandedPipe` 只读当前值；Esc 或再次 toggle 收起）·
`setTheme(mode)`（`theme` / `themeMode` 只读当前解析主题与模式；`auto` 跟随系统日夜）·
`setDensity(mode)`（`density` / `densityMode` 只读当前密度与模式）·
`setCameraAnimation(next)`（`boolean` 或 `{ enabled?, duration?, easing? }`；`cameraAnimation` 只读解析后的 `{ enabled, duration, easing }`）·
`centerActive(nodeId?)`（一次性把所有祖先滚动容器居中的 active pane 或指定节点；嵌套 pipe 逐层独立居中）·
`setCameraCenter("off" | "continuous")`（`cameraCenter` 只读当前模式；持续居中在 focus/布局变化时重新居中）·
`scrollOffsets()` / `restoreScroll(offsets)` · `scrollToPane(id, align)` · `focusPane(id)` ·
`activate(targetId, options?)`（统一激活原语：target 可为 Pipe 或 Pane；返回实际激活的 PaneId 或 `null`）·
`invalidate()` · `destroy()` · `geometry` / `doc` / `options`。

### DOM 结构与类名

```html
<div class="nl-root" role="group">
  <div class="nl-layer is-active" data-layer-id="workbench" data-flow="x">
    <div class="nl-layer-track">
      <div class="nl-pipe is-root" data-node-id="root" data-flow="x">
        <div class="nl-pipe-body" data-flow="x">
          <div class="nl-pipe-track">
            <div class="nl-pipe" data-node-id="editors" data-flow="y">
              <div class="nl-pipe-body" data-flow="y">
                <div class="nl-pipe-track">
                  <div class="nl-pane is-active" data-node-id="source" data-pane-id="source"
                       role="group" aria-roledescription="panel" tabindex="0">
                    <div class="nl-pane-body"><div class="nl-pane-content"><!-- renderPane slot --></div></div>
                    <div class="nl-pane-header"><span class="nl-pane-title">layout.ts</span>
                      <span class="nl-pane-header-tail">fill 412×286</span></div>
                  </div>
                  <div class="nl-splitter" data-node-id="source" data-axis="y"></div>
                </div>
              </div>
              <div class="nl-pipe-strip" role="tablist" data-pipe-id="editors" style="--group-color:#5eead4">
                <div class="nl-pipe-strip-tabs">   <!-- 横向滚动容器 -->
                  <button class="nl-pipe-strip-label is-settings-tab" role="tab"
                          data-settings-tab="true" data-pipe-id="editors">Editors</button>
                  <button class="nl-pipe-strip-tab is-active" role="tab" data-child-id="source" data-pipe-id="editors">
                    <span class="nl-pipe-strip-tab-text">layout.ts</span>
                  </button>
                  <button class="nl-pipe-strip-tab" role="tab" data-child-id="test" data-pipe-id="editors">
                    <span class="nl-pipe-strip-tab-text">layout.test.ts</span>
                  </button>
                </div>
                <button class="nl-pipe-strip-add" data-pipe-id="editors">+</button>  <!-- 固定右端，不随 chip 滚动 -->
              </div>
            </div>
          </div>
        </div>
        <div class="nl-pipe-strip" role="tablist" data-pipe-id="root">  <!-- root 的 strip 在 body 外，滚动时固定 -->
          <div class="nl-pipe-strip-tabs">
            <button class="nl-pipe-strip-label is-settings-tab" data-pipe-id="root">niri</button>
            <button class="nl-pipe-strip-tab is-active" data-child-id="editors">Editors</button>
            ...
          </div>
          <button class="nl-pipe-strip-add" data-pipe-id="root">+</button>
        </div>
      </div>
    </div>
  </div>
</div>
```

- pane 头栏（标题）在**底部**；pipe 的**组条带**（`.nl-pipe-strip`）也在底部，且位于 `.nl-pipe-body` **外面**：
  body 负责滚动，strip 固定在 pipe 底部（横向 root 滚动时 tabs 栏保持不动）。`.nl-layer` 只是固定视口 frame，不滚动。
- strip 结构：`[可横向滚动的 `.nl-pipe-strip-tabs`][固定 “+”]`；tab 轨道里第一个是
  `.nl-pipe-strip-label.is-settings-tab`（`pipeName` 设置 tab，sticky 固定在左端、不可关闭），后面是子节点 chips。
  “+” 不随 chip 滚动、有自己的背景和分隔线，永远不会被某个 tab 盖住；按钮触达为 `control-size + 8px`、
  字形 `font-size + 4px`（比早期更醒目）；左侧分隔阴影只在 chips 实际溢出
  （`data-tabs-overflow="true"`）时显示，未满时不显示。非 root 单成员 pipe 不显示 strip；横向 root pipe 始终显示 strip。
- 点击设置 tab 打开 `.nl-pipe-settings`（挂在同一个 `.nl-pipe` 内，`.nl-pipe.is-settings-open` 会隐藏
  `.nl-pipe-body`）。设置面板本身是**受保护的舞台 pipe + 内嵌居中竖向 pipe**：外层 `.nl-pipe-settings-embed` 包住 `.nl-settings-inner-wrap`（默认固定 `720px` 阅读宽；受 root `maxLength` 上限约束，窄屏/手机自动铺满可用宽度；左右 `.nl-settings-width-handle` 拖拽调整并保持居中，双击恢复 720px），内层 `.nl-pipe-settings-pipe[data-flow="y"][data-flow-mode="scroll|tabs"][data-protected="true"]` 才是可滚动 tabs pipe；其 `data-flow-mode` 跟随当前被设置 pipe 的解析后 `flow` trait（`scroll` 时全部 stack 并原生滚动，滚动位置会同步更新底部激活 tab；`tabs` 时只显示当前设置分区 pane、点 chip 切换，不滚动）。**滚动分区时（scroll-spy）底部 tabs 栏实时高亮对应分区；字段/节拍器变更导致面板重建时保留内层/外层滚动位置，不会把相机瞬移回开头**。root 分区为 `tabs` / `fields` / `keys` / `import json`；**非 root pipe 只有 `tabs` / `fields` 两个分区**，并在设置条带尾部追加真实的 `<button type=button>`“根设置”控件（类名 `.nl-settings-root-link`，样式与 JS shell Clear 的紧凑描边按钮一致：无 UA 蓝色下划线、`min-height: control-size - 8`、`padding: 0 7px`、边框 accent hover / focus 2px outline；点击跳转并打开 root 设置面板）。设置内 tab 重排与普通 pipe tabs 栏一致：拖拽 chip 时在 tab 轨道显示 accent 插入线、高亮条带并自动滚动，仅允许在设置 pipe 内重排，拖出内层 pipe 即取消（不能 ungroup/拖到外部）。每个分区都是受保护的 `.nl-pane.nl-settings-pane`（默认 fit-content 高度、保留 pane header），全部堆叠可见并由原生滚动区一起滚动；`fields` 用原生 HTML `<form>` 按 `<fieldset>` 分成三组：**Root pipe only（无继承链）** = `label`/`color`；**Global（全局，不继承）** = `resizeMode`（作用于整个文档）、`titleDoubleClick`（标题双击动作：Full niri / Web fill / Screen）、`singleTabsBar`（全局唯一 tabs 栏：开启后隐藏所有嵌套 group 的条带，只留 root tabs 栏）、`doubleClickInterval`（ms 数字输入 + 双击节拍检测器）与 `longPressDuration`（ms 数字输入 + 长按节拍检测器，release 后才改变检测器形态）；**Inherited traits（新子 pipe 继承）** = `flow`、`gap`、`stripPosition`、`maxLength`（datalist 预设 100% / 100cqmin / 100cqmax，root 留空 = `null` = 无限制）、`defaultLength`（默认 50%，输入 `fit`/`fill`/CSS 长度）、`minLength`（留空 = 不限制最小）、`newPaneType`（新标签页 pane 类型，选项来自 `MountOptions.paneTypes`，默认 JS shell）。fields 中所有枚举项（`resizeMode` / `titleDoubleClick` / `singleTabsBar` / `flow` / `stripPosition` / `newPaneType`）都是**一键单选 radio 分组**（不再用需要点两次的 `<select>`），文本/数字仍为原生 input。非 root pipe 的 fields 中，所有可继承字段留空 = **继承父级**：文本输入 placeholder 为 `继承:<父级计算值>`，radio 首项为 `继承:<父级计算值>`，显式值覆盖父级、清空后恢复继承；root 没有 Global 之外的文档级项重复出现，非 root 不显示 Global section。`tabs` 分区现在是层级树（`tabs tree`），列出当前 pipe 的全部后代 group/pane：可折叠/展开分组（`[data-settings-tree-toggle]`，control-size 点击区 + 放大箭头）、勾选节点后 Close selected、聚焦任意嵌套 pane、点分组齿轮打开该 group 设置或关闭单个嵌套节点；`stripPosition` 等字段只出现在 `fields` 里，不在 tabs 动作行重复。可在设置管道内拖动 pane 头栏/条带 chip 重排（同文档 drag 的 4px 阈值/主题化 ghost，拖出即取消）、拖 `.nl-settings-splitter` 调整高度（双击恢复 fit），不会脱离布局或新建嵌套 pipe。复用 `.nl-pipe` /
  `.nl-pipe-body[data-flow="y"]`（原生可滚动、滚动条/overscroll 与普通 pipe 相同）/ `.nl-pipe-track` /
  `.nl-pipe-strip` 机制；面板是 runtime UI，不写进 `LayoutDoc`：
  `settingsPipeId` / `settingsActiveTab` 只在 DOM runtime，带 `data-protected="true"`、没有 doc `data-node-id`；
  不允许被解散，其内 tabs 没有 `data-pipe-id`/`data-child-id` 也不会被拖出或加入其它 pipe；
  真实 doc 节点的拖拽也不会把设置面板当作 drop target。`Esc` 或再次点击设置 tab 关闭。
- 设置 tab 激活时背景使用不透明的 `--layout-settings-tab-active-bg`（sticky 覆盖在滚动 chips 上，不能透出下层文字）。
- **全局唯一 tabs 栏的浏览器标签组参考与 OKLCH/树语义落地**：Chrome 2020 发布博客（<https://blog.google/products-and-platforms/products/chrome/manage-tabs-with-google-chrome/>）与移除分组前导的文章确立了「彩色 chip + 组内 tab 着色下划线 + 点击组名折叠」模型；Chromium `tab_group_header.cc` 用语义 color token（而非裸 hex）并保证 solid-color 控件有 outline+ring 双层 focus，collapsed group 被当成单个可操作项；Firefox 的 tab groups（<https://blog.mozilla.org/en/firefox/tab-groups-community/>、<https://support.mozilla.org/en-US/kb/tab-groups>）在折叠时保留 **active tab 可见**（active proxy），并遵循 ARIA disclosure 的 `aria-expanded`/名称中包含数量与当前状态；Chrome Modern Web Guidance 的 tabs 规范要求不要只靠颜色表达选中（需形状/下划线），并管理 overflow。本库据此在 `singleTabsBar` 中实现：嵌套 pipe = 彩色分组容器（OKLCH hue 由稳定 `pipe.id` 种子生成，`pipe.color` 覆盖；色点/着色下划线 + 分组头 `aria-expanded`/`aria-controls` + count badge + 展开箭头，折叠保留 active proxy；点击分组头切换展开、点击叶子才激活；拖拽分组头移动/重排 pipe，嵌套叶子按最近真实父 pipe 的锚点落位而非 root；长按 pipe 打开 settings；展开/折叠动画只作用于被切换的分组并跟随 `data-camera-motion=off`/reduced-motion），并保留 settings tabs 树做批量管理；不引入浏览器式常显关闭 X/中键关整组（避免误删空间容器）。
- 宿主可通过 `renderPipeSettingsActions(pipe, slot, { pipeId, root })` 往 `.nl-pipe-settings-actions` 追加按钮，
  并通过 `pipeSettingsTabs(pipe, { pipeId, root }) => [{ id, label, render(slot, ctx) }]` 追加设置面板 tabs；
  demo 用后者提供 `keys` / `import json`，用前者在 root 放置 **Layers**（不再占顶栏）。
  `pipeName` 与 pane 标题都保持用户输入/文档中的大小写（不再强制 `text-transform: uppercase`）。
- **设置面板动作（`.nl-pipe-settings-actions`）**：

| 按钮 | `data-settings-action` | 名称/行为 |
| --- | --- | --- |
| **Full niri** | `fill-niri` | 目标 100% 占满 `.nl-root` 区域（不覆盖宿主在布局外的工具栏）；root 本身禁用；再点退出 |
| **Web fill** | `fill-web` | 目标 100% 占满当前浏览器视口（`window.innerWidth × innerHeight`，会盖住 demo 上下栏）的“网页全屏”；再点退出 |
| **Screen** | `screen` | 请求原生 Fullscreen API（`container.requestFullscreen()`）并把目标按 Full niri 填满全屏后的 root；失败自动回退，成功后再点/退出浏览器全屏清除 |
| **Expand** | `expand` | **快速拉大且保持滚动**：纯布局方式临时放大（见下）；再点 **Collapse** 或 `Esc` 收起 |
| **Center** | `center` | 一次性把当前 active pane/管道在每个祖先 pipe 中原生滚动居中（嵌套逐层组合）；和 Fill/Expand 一样关闭设置面板 |
| **Center follow** | `center-follow` | 切换持续居中（`aria-pressed` 表示开启）；开启时关闭面板并立即居中，之后焦点/布局变化自动回到居中；再次开启面板可关闭 |
| **Ungroup** | `dissolve` | 解体该 pipe：发出 `dissolve-pipe`（可 Undo；跨轴解体时把 pipe 槽位宽度传给子节点）；root pipe 禁用 |
| **Strip 位置** | `select[data-settings-strip]` | 原生 `<select>` 选择 `bottom / top / left / right`，change 时发出 `set-pipe-strip-position`（不再循环按钮） |
| 宿主按钮 | `data-host-settings-action` | demo 仅 root 注入 `layers`（图层面板；Layers 面板嵌在 `.nl-root` 顶层内）；Keys/Import JSON 改为设置面板 tabs |

  “Full niri / Web fill / Screen”三种占满都进入同一个 runtime fill 状态（`fill.mode` 区分
  `niri`/`web`，screen 额外带原生全屏标记），目标 DOM 位置不变，用合成 viewport 几何二次渲染并加
  `.is-fill-target`；**只把目标祖先**标记 `.is-fill-ancestor` 来解除 transform/clip，目标自身保持
  `overflow:hidden` + 内部 `.nl-pipe-body` 正常滚动，所以内容不会溢出 root 或盖住自己的 strip。
- **Expand 的纯几何方案**：`planPipeExpand(doc, targetId, options)` 从上到下只根据
  viewport、`padding`、`gap`、`headerSize` 和树的 `pipeHasStrip` 计算每层可用流动长度：
  - root → target 路径上每个子节点沿父 `flowAxis` 设为父可用长度的 100%（x=innerWidth；y=height−stripHeight）；
  - target 子树内递归让每条边的子节点都填满父的可用流动长度（因此不同层级/不同 `flowAxis` 自动层层传导）；
  - 每经过一个有 strip 的 pipe 就扣一次 `headerSize`（root strip + column strip = 扣 2 次）；
  - 路径外的兄弟分支保持原尺寸，root/父 pipe 仍可原生滚动；**不改 `LayoutDoc`、不进 undo、几何用
    `computeGeometry(..., { sizes })` 精确覆盖（绕过 min/max clamp）**。Expand 是单目标 runtime 状态，
    目标被删除自动清除；保持当前 scroll offsets，`Esc`/Collapse 恢复原尺寸。
- `splitter` 插在同一个 Pipe 的相邻子节点之间，拖它调整**前一个**节点的 `size`；每个 Pipe 的**末尾子节点**沿 `flowAxis` 的尾边也生成一个 `data-trailing="true"` 的 edge，
  所以只有一个 pane 的 column 也能拖动调整高度/宽度；超过 `maxSplitterChildren`（默认 12）的长栈不渲染 splitter DOM。
- **edge 默认不可见 & 长按切换模式**：`.nl-splitter` 本身是透明碰撞箱（保留 hover / 拖拽 / 长按/dblclick），
  视觉条 `::after` 默认 `opacity: 0`。需要显示时传 `showSplitters: true`（或
  `handle.setShowSplitters(true)` / 给 `.nl-root` 设 `data-splitters="visible"`），或直接覆盖
  `--layout-splitter-opacity`；`.nl-splitter` 仍带 `data-resize-mode="extend|resize"`、
  `role="separator"`、`aria-orientation` 和说明 `title`。
- **edge 长按切换 / 双击 fit ↔ max-length**：普通单击无关（不再预激活、无 `.is-edge-armed`）；
  直接**长按** edge（`splitterLongPressMs`，默认 500ms，期间不移动、松手时判定）在
  `extend` ↔ `resize` 间切换全局 `LayoutDoc.resizeMode`（`set-resize-mode`）。按下后等一会儿再拖动仍按 resize 处理；
  **双击 edge** 在调整子节点的 fit-content（`size:"fit"`）与 `maxLength` 上限长度之间切换
  （`size` 为数字时设 `"fit"`；为 `"fit"` 时设为解析后的 `maxLength`，`null`/无限制回退 100% 父容器可见长度）。
  **双击标题栏/条带标题** 执行全局 `LayoutDoc.titleDoubleClick`（`"niri"` Full niri；root pipe 标题回退原生全屏；`"web"` Web 铺满；`"screen"` Full niri + 原生 Fullscreen API）；标题槽内的 input/button 等交互控件保留自己的双击行为。双击/长按都使用自定义时间判定并读取全局 `doubleClickInterval`（默认 200ms）/ `longPressDuration`（默认 500ms，鼠标与触摸统一），不是仅依赖浏览器原生 dblclick。
  末尾 `data-trailing="true"` 尾边永远 extend-only，长按/双击不切 `resizeMode`。
- 拖拽期间：`.nl-drag-ghost`（挂 body；复制当前 root 的 `--layout-*`/theme/density 变量，背景/文字/边框随当前主题；title 与 tab 拖拽完全同一套尺寸/字体/内边距，拖出布局时 `.is-detach`）、
  `.nl-drop-indicator`（挂在目标 pipe 的 track 里）、`.nl-drop-line`（挂在目标 strip 的
  `.nl-pipe-strip-tabs` 里）、`.nl-root.is-dragging` / `.is-resizing` / `.is-detaching`。
- **激活 pane 与 resize 高亮（节点本地 CSS，无 JS 覆盖层几何）**：
  - 激活 pane：`.nl-pane.is-active` 用 accent 粗外 border（`box-shadow: 0 0 0 var(--layout-active-border-width, 3px) var(--layout-accent)`）
    + 标题 accent。
  - 悬停/拖动 edge 时，高亮直接画在真实节点的 `::after` 上（跟随滚动、预览、transform 过渡、Expand/fill 合成几何）：
    不含激活 pane 的对侧节点是 `.is-edge-target.is-edge-peer`（圆角 2px 虚线框）；含激活 pane / 被调整侧是
    `.is-edge-target.is-edge-fade` + `data-edge-dir="left|right|up|down"`（同一圆角虚线 primitive + 方向 mask 渐变透明 0–50%→可见，fade 透明度固定 50% / `opacity:.5`）。
    对角拖拽 hover 时 `.nl-root[data-corner-cursor="nwse|nesw"]` 覆盖 splitter 的水平/垂直 cursor，显示 `nwse-resize`（↖↘）/`nesw-resize`（↗↙）。
    **resize 配对（两个相邻节点）现在连接成一个外框虚线 bbox**：两节点都加 `.is-edge-pair` + `data-edge-side="trailing|leading"`，root `data-edge-axis="x|y"`，CSS 用 `--_nl-edge-pair-gap` 把共享侧各延伸半个 gap 并去掉中间边框，圆角只留外侧——纯 CSS 伪元素，无 overlay div、无 JS 坐标复制。
  - **激活 pane 的实线粗 border 始终显示**（包括 edge 悬停/调整大小期间，不再被隐藏）；`data-edge-mode="extend|resize"`。
    被调整节点含 active pane 时 fade 方向指向被拖边缘（水平边缘→右半、垂直边缘→下半；resize 配对的 next 侧→左/上半）。
    `.nl-resize-bbox` / `.nl-resize-fade` / `.nl-fade-line` 已移除。
  - Pane 右下的 width×height tail 默认隐藏，仅 `.nl-root.is-resizing`（实际拖动边缘改变大小时）显示。
  - `extend` 调整前一个节点；`resize` 同时调整前后两个兄弟并保持总和。尾边（`data-trailing="true"`）永远 extend-only。
  - 拖拽/调整期间 `.nl-root.is-resizing` / `.is-dragging` 禁用 transform transition，splitter 碰撞箱与节点不错位。
- 点击 pane 内容只聚焦不滚动父 pipe（`pointerdown` 的 focus 路径 `reveal=false`，`applyDoc` 不自动
  scrollIntoView，`handle.focusPane()` 也不滚动）；否则部分可见的大 pane 会每次点击在顶部/底部对齐之间反复横跳。
- **标题栏/条带自定义渲染与拖拽区域**：`.nl-pane-title` 是 named inline-size container（`container-name: nl-pane-title`），内部固定为 `.nl-pane-title-text`（默认标题）+ `.nl-pane-title-slot[data-drag-handle]`（宿主自定义标题/工具条区域）；slot 非空时自动隐藏默认标题。`data-drag-handle` 是显式拖拽手柄契约：命中它时 pane 拖动优先于角点 resize；`[data-no-drag]` 可排除区域；`input/textarea/select/button/a[href]/[contenteditable]` 始终由控件自己处理。独占 pane（如 iframe）仍可拖标题栏，只禁止 body 拖拽/背景滚轮/快捷键。shell 工具条按容器宽度分级收纳：标题宽度 ≤220px 隐藏 runtime select，≤150px 时 Run/Clear 收起为 24px 图标按钮（▶ / ⌫，保持文本与 aria-label），标题文本与控件永不被裁；`titleSlot` 挂在 `.nl-pane-title-slot`，不再和默认标题争抢外层。resize 尺寸尾标在窄 panes（header ≤360px）自动隐藏，避免挤压控件。tabs 的外层 `.nl-pipe-strip-tab` 仍由库控制外框、最大宽度（156px）与 `overflow:hidden`，`renderStripChip(node, chip, ctx)` 只替换内部内容；自定义子元素默认 `min-width:0; max-width:100%` 并在需要时用自己的 ellipsis/响应式；若自定义 chip 内嵌控件或 `[data-no-drag]` 区域，pointerdown/click 会让该控件本地处理，不触发 chip 拖拽/切换（避免嵌套 `<button>` 语义问题，优先放图标/徽标/span）。
- **独占 pane hook**：`mountOptions.paneExclusive(pane)` 返回 true 的 pane 会标记 `.is-exclusive`，layout 跳过其 body 拖拽/背景滚轮/键盘快捷键，**但保留标题栏拖拽**（Demo 对 iframe 启用并让窗口快捷键让路；iframe 地址栏/刷新仍是交互控件，local mock 徽标等标题槽区域可拖动）；iframe 的 sandbox 额外允许 `allow-pointer-lock allow-presentation`，让 FPS/3D 游戏可捕获鼠标。这是 host hook 而不是 core schema/独占模式字段。
- **空布局提示**：`NO PANES` 的 `#empty-hint` 在 root settings 打开时由 CSS `:has(.nl-pipe.is-root.is-settings-open)` 隐藏，不会透在设置面板底下。
- **双击标题**：双击 pane 标题栏（`.nl-pane-header`）或 pipe 标题/chip，切换 **Full niri**（目标 100%
  占满 `.nl-root` 区域；不是浏览器视口，demo 上下工具栏不会被盖住）；目标以合成 root 几何重绘
  （pane/pipe 都可），其余内容 `visibility:hidden`，`Esc` 或再次双击退出。双击 **root pipe** 的管理
  tab/标题则直接调用 `container.requestFullscreen()`（原生 Fullscreen API）。
  三种“占满”的文案/入口区分：**Full niri**（root 区域）、**Web fill**（浏览器视口）、**Screen**（原生
  Fullscreen API）；都暂放在 `.nl-pipe-settings` 的 actions 行里，双击默认走 Full niri。

### 手势与键盘

| 操作 | 指针 / 触屏 | 键盘 |
| --- | --- | --- |
| 聚焦 / 激活 tab | 点击 pane 或 chip | `Alt` + `←→↑↓` / `hjkl`（niri 的 Mod 在 Web/TUI 用 `Alt` 代替 `Super`） |
| 移动 pane / X 二层拖拽 | 拖 pane 头栏（≥4px，边缘自动滚动）；触屏直接拖。悬停到另一个 pane 时只有**两层**：**外层 X**（命中区，未激活时视觉隐藏，无 X 分界线）匹配父轴时在当前父 pipe 内重排/加入，不匹配轴向与内层菱形 union 新建嵌套 pipe；**内层菱形**（淡色参考，指向方向决定 `flowAxis`）创建新的嵌套子 pipe（同轴也嵌套，上/下=`y`，左/右=`x`；`Shift + 菱形` 尝试 hoist 到最近同轴祖先分支）。高亮按**同方向内菱形与外 X 的 action 是否相同**决定：两者相同（一般两者都是 new pipe，例如方向轴 ≠ 父 pipe 轴）→ 高亮对应方向的**整块 X 楔形**（如左侧整个左三角）；两者不同（一般内=new pipe / 外=reorder，即方向轴 = 父 pipe 轴）→ 只有内菱形对应方向的小 kite 小段高亮，外 X 不显示 overlay，改用已有管道 edge 插入线 `.nl-drop-indicator[data-axis]` 指示。group new pipe 显示 `New vertical/horizontal pipe · …` hint（在指针**左下方**，不遮挡鼠标）；拖到普通 pipe body 仍是沿 pipe 轴的插入条 | `Alt+Shift` + 方向 / `HJKL` |
| 移动整个 Pipe | 拖嵌套 pipe 的 chip 到别的 pipe（加入）/ 拖出布局（拆到 root） | `Alt+Ctrl` + `H`/`L`（或 `←→`） |
| 调整尺寸 | 拖相邻节点之间的 edge（触屏直接拖；命中带 `--layout-edge-hit-size: calc(var(--layout-control-size) * .65)` 随 density 缩放）；每个 pipe 最后一个子节点拖其 `data-trailing="true"` 尾边（仅 extend，不可切模式）；悬停/拖动时在真实节点上以 CSS `::after` 画圆角虚线与方向渐变，resize 相邻两节点连成一个外框虚线 bbox；长按切 `extend`/`resize`，双击切 `fit`/`maxLength`；拖 pane/pipe 的四个对角点（↖↗↙↘）可同时调整该节点与拥有其交叉轴的祖先 pipe 尺寸（单步 `resize-nodes`） | `Alt` + `-` / `=`（`Alt+Minus`/`Alt+Equal`） |
| 背景滚动 | 在无可交互内容的背景区域（gap、padding、空 pane 画布、header 空白等）滚轮会沿最近可滚动 pipe 的 `flowAxis` 滚动；正交方向也映射（横向 root 上竖向滚轮 → 横向滚动）；同轴内容/嵌套滚动区保持原生滚动 | 触屏三指滚动仍滚 root `flowAxis` |
| 组内切换成员 | 点 strip 的 chip（聚焦并让相机滚动到可见）；在 `pipeName` 设置 tab 上**滚轮**快速切换前后 tab（新激活 tab 若超出相机范围，相机会以 `nearest` 跟随滚动） | `Alt` + 方向 / `HJKL` |
| 设置 tab | 点 `pipeName` tab 打开受保护的内嵌竖向多 pane pipe `.nl-pipe-settings`（默认 720px 居中，受 root maxLength 上限约束；拖左右边缘调宽并保持居中、双击恢复 720px；root 分区 `tabs` / `fields` / `keys` / `import json` 默认 `flow:scroll` 全部堆叠可见、原生滚动，各是 fit-content `.nl-settings-pane`；内嵌 settings pipe 的 `flow` 跟随被设置 pipe 的解析后 `flow`（改成 `flow:tabs` 时只显示 active 设置 pane、点底部 chip 切换）；滚动时底部 tabs 栏实时高亮当前分区（scroll-spy），字段/节拍器更新导致重建时保留滚动位置不跳回开头；`fields` 是原生表单分 Root-only / Global（resizeMode + titleDoubleClick + singleTabsBar + timing）/ Inherited traits（含 newPaneType 默认 shell）三组，枚举项均为一键 radio 分组，新子 pipe 继承 inherited traits；可拖 pane 头栏/chip 在设置 pipe 内重排、拖 `.nl-settings-splitter` 调整高度并双击恢复 fit，拖出会取消；点底部 strip chip 滚动聚焦对应 pane）；`tabs` 区改为 tabs tree（层级管理全部后代 group/pane；折叠箭头放大），支持批量关闭/打开/改名/加 pane/Full niri/Web fill/Screen/Expand/Center/Center follow/Ungroup；`stripPosition` 在 `fields` Inherited traits 中设置；`import json` 只保留 Load layout / Fill with current（去掉 Cancel，Esc 关闭面板）；内容随 `.nl-pipe-body` 原生滚动；`Esc` 关闭 | `Esc` |
| 移动整个 Pipe | 除拖 chip 外，也可以直接**拖 `pipeName` 设置 tab**（拖到别的 pipe 成为嵌套组，拖出布局拆到 root）；全局唯一 tabs 栏中拖分组头按分组头左右侧重排/移入其他组成员；长按（松手未移动）pipe chip/分组头/pipeName 打开对应 settings | `Alt+Ctrl` + `H`/`L` |
| 全局唯一 tabs 栏 | 分组头短按展开/收起；拖分组头重排/移动 pipe；拖嵌套叶子按真实父 pipe 定位并显示锚定插入线（小移动不变更父级）；长按分组头进入其 settings；折叠动画随 `cameraAnimation` / `prefers-reduced-motion`；分组默认 hue 由 `pipe.id` 种子生成 | — |
| 关闭 tab | **鼠标中键**点击任意子 tab chip（默认开启，`middleClickClose:false` 可关）；设置 tab 不可关闭 | — |
| 双击标题全屏 | 双击 pane 标题栏或 pipe 标题/设置 tab：进入/退出 **Full niri**（目标 100% 占满 `.nl-root` 区域，而非整个浏览器视口；demo 的上下工具栏不会被盖住）；双击 root pipe 标题 → 原生 `requestFullscreen()`；Web fill / Screen / Expand 在设置面板 actions 行 | — |
| **chip 重排** | 鼠标：拖 chip 沿 strip 移动（`.nl-drop-line` 指示插入点）；触屏：**长按 ~320ms** 后拖 | —（`Alt+Shift+方向` 重排 pane） |
| **chip 加入 / 脱离** | 拖到另一个 pipe 的 strip 或 body → 加入；拖出 `.nl-root` 外 → pane **默认套一个新 pipe**（`wrap-pane`），嵌套 pipe 拆到 root。**拖 pane 头栏出界**同样默认 `wrap-pane`；两个单成员 pipe 的 pane 通过拖头栏并入同一 pipe（空 pipe 自动清理，合并后出现 strip/2 个 chip） | — |
| **splitter 模式** | 普通单击无关；**长按** edge（`splitterLongPressMs`，默认 500ms，期间不移动、松手判定）直接在该 pipe 的 `extend` ↔ `resize` 间切换，无需先激活/点击；未移动的拖动取消长按并按当前模式 resize；`extend`=只增长前一个兄弟，`resize`=前后两个 `+/-` 总和不变；悬停/拖动用节点本地 CSS 圆角虚线（peer 全框，active/调整侧方向渐变）；**尾边 `data-trailing="true"` 只支持 extend，长按/双击不切模式** | — |
| **splitter 切 fit/max-length** | **双击 edge** 在 `fit`（fit-content）与 `maxLength` 上限长度之间切换；`maxLength: null`（无限制）回退 100% 父容器可见长度 | — |
| 三指触屏滚动 | 默认开启（`threeFingerScroll: false` 可关）：三指拖动按 root pipe 的 `flowAxis` 滚动 root `.nl-pipe-body`（横向 root 横向滚，strip 固定） | — |
| strip 滚动 / 方向 | 横向条带（bottom/top）：垂直滚轮转横向，chip 横滑/拖空白轨道；纵向条带（left/right）：按纵向滚轮/竖滑滚动，chip 拖拽与插入线也沿纵向；条带边用设置面板 fields 的 Strip radio 或 `set-pipe-strip-position` 任意切换；设置面板内嵌 tabs pipe 复用同一套 strip/body 滚动机制 | — |
| 命名/设置 tab | 点 strip 左端 `pipeName` 设置 tab 打开/关闭 `.nl-pipe-settings`（`onPipeLabelClick` 额外通知；Rename 走 `onPipeRenameRequest`） | `Esc` 关闭面板 |
| 取消手势 | `Esc` / `pointercancel` / 失焦 | `Esc` |

### 默认快捷键（niri 风格，Web/TUI 用 Alt 代替 Super）

`packages/demo/src/keymap.ts` 是 Web/TUI 共享的默认键位定义；DOM 内置键盘与 TUI 解析器按同一套表匹配：

| 动作 | 默认键 | 说明 |
| --- | --- | --- |
| 焦点移动 | `Alt+H/J/K/L`、`Alt+Arrows` | 几何最近 pane，跨嵌套 pipe（对应 niri `Mod+hjkl`） |
| 移动 pane | `Alt+Shift+H/J/K/L`、`Alt+Shift+Arrows` | `move-pane`：沿 pipe 交换或加入相邻 sibling pipe |
| 移动所属 pipe | `Alt+Ctrl+H/L`、`Alt+Ctrl+Arrows` | `move-pipe`；TUI 同时保留 `[`/`]` fallback |
| 调整尺寸 | `Alt+Minus` / `Alt+Equal`（`+`） | `resize-node`；Web resizeStep、TUI ±2 格 |
| 添加 / 关闭 | `Alt+T` pane · `Alt+Shift+T` pipe · `Alt+Q` pane · `Alt+Shift+Q` pipe | 默认新 pane = JS shell；顶栏类型/数量/`+` 可按数量批量添加所选类型（单步 undo） |
| 历史 / 撤销 | `Alt+E` 历史 pane · `Alt+Shift+E` JS shell pane · `Alt+Z` / `Alt+Shift+Z` undo/redo | 焦点变更不进 undo；`recordFocus:false` |
| pipe / 组 / 条带 | `Alt+R` cycle meta · `Alt+Shift+W` scroll↔tabs · `Alt+S` strip edge 循环 | Web 也可通过 settings / edge 交互触发 |
| 图层 / 视图 / 帮助 | `Alt+U`/`Alt+I` 图层上/下 · `Alt+O` overlay · `Alt+Shift+O` Layers · `Alt+Y` theme · `Alt+D` density · `Alt+G` drag preview · `Alt+?`/`?` help · `Alt+/` Keys sheet | 全部可在 Keys 面板改键、搜索、冲突提示、持久化 |

所有快捷键在 input/textarea/select/contenteditable（含 CodeMirror `.cm-content`）内自动让键；overrides 存 `localStorage`。

触屏细节：chip 上**横向滑动 = 滚动 strip**、**长按后拖动 = 重排/加入/脱离**、轻点 = 聚焦；
pane 头栏、splitter、chip 都设了 `touch-action: none`（由 Pointer Events 接管），pane 内容区保持原生
滚动；`pointercancel` 回滚手势。

```ts
interactive: {
  dragThreshold: 4,
  dragSource: "header",        // "pane" 可整块拖
  dragPreview: "label",        // "label"=标题文字 ghost；"element"=克隆整个 pane/pipe DOM
  resizeStep: 40,
  chipLongPressMs: 320,        // 触屏长按多久开始拖 chip
  splitterLongPressMs: 500,    // 长按并松手（期间不动）切换 extend/resize
  middleClickClose: true,      // 鼠标中键关闭子 tab
  threeFingerScroll: true,     // 三指触屏滚动 root pipe
  autoScroll: { edge: 56, maxSpeed: 26 },
  drag: true, resize: true, keyboard: true,
}
```

### Demo：全局快捷键、历史面板与 JS Shell

- **全局快捷键系统**（`packages/demo/src/shortcuts.ts` + `keymap.ts`）：动作只声明一次（id/default keys），默认键位按 niri 习惯重设计，Web/TUI 的布局修饰键用 `Alt` 代替 Super；`Alt+ArrowLeft/Right` 即使到边缘/空布局也被布局 `preventDefault` 接管，不会触发浏览器后退/前进（不改为 Ctrl 是因为 Ctrl+T/W/H/J/K/L 冲突更多）；详见上方「默认快捷键」。输入框/`textarea`/`select`/`contenteditable`（含 CodeMirror）内自动让键；覆盖写 `localStorage`。`Alt+/`（或 root settings 的 **keys** tab）打开仿 VSCode 的快捷键设置：搜索、点击录制新组合、冲突提示、单条清除（`Ctrl+Backspace`）、`Reset all`。**所有默认新增（`Alt+T`、`Alt+Shift+T`、strip `+`、settings `+ Pane`）默认创建 JS shell pane**；顶栏单行可横向滚动，用 4 个无分隔线 `.toolbar-group` 把同类控件分组：**state 状态在前**（Flow、Size、Theme、Density、Drag、Editor，方便截图诊断）→ **layout**（undo/redo/reset + 类型 `<select>` + 数量 `<input type="number">` + `+`，可一次添加 N 个所选类型 pane，单步 undo；该 kind select 宽度收窄到 86px）→ **context**（scenario / lang / Copy JSON）→ **popout**（Layer/PiP/Window/Tab）。不再放 `+100 panes` 按钮；不再放 Pane/Pipe +/-、Group、Clear、Keys、Import JSON、Layers 按钮（入口移至 root settings；Undo/Redo 用 `↶`/`↷`；清空等价于 root settings **Close all** 或 JS shell `niri.close_all()`）。空布局显示 NO PANES，点击空白区域直接新增 pane。
- **双场景 demo**：顶栏 **scenario** 选择器在 `code-graph`（默认：call graph / source / diagnostics / notes / overlay）与 `blender`（mock Blender 工作区：viewport、outliner、properties、timeline、tool rail；SVG/CSS 纯 mock，无外部资源）间切换并持久化；切换会关闭 pop-out 并重置 history。
- **iframe pane**：新 demo pane kind `iframe`。标题 `iframe · https://…` 用真实 URL（`sandbox="allow-scripts allow-forms allow-popups"`、`loading=lazy`、`referrerpolicy=no-referrer`）；普通标题使用本地确定性 `srcdoc` mock。**地址栏与刷新按钮通过 `renderPaneTitle` 渐进式放进 pane 标题槽 `.nl-pane-title-slot[data-drag-handle]`**（`input[list]` 下拉预设：Three.js FPS/animation/ocean demo、niri-layout GitHub Pages demo、GitHub 仓库（外链，GitHub 自身禁止被 frame）、OpenStreetMap embed、example.com；`datalist`/重载按钮都在 title 内），body 只保留 iframe frame 并 flex 填满剩余高度（fit 时最低 140px）。标题与 body 用 pane 根节点上的自定义事件解耦；输入 http(s) URL 即时切换 sandbox/src，清空恢复本地 mock；`renderPaneContent` 返回 cleanup，关闭 pane 时清空并移除 iframe 释放资源。非激活 iframe 设 `pointer-events:none`，先点 header/body 激活再交互；iframe 是独占 pane（body 不拖拽/滚轮/快捷键），但标题槽中的 local mock 徽标等非输入区域可拖拽移动 pane。嵌入内容无法触发布局快捷键/拖拽（嵌入边界限制）。工具栏类型 + 数量 + `+` 控制可一次添加 N 个 iframe（如 8 → 16 → undo 渐进压测），不改变 core schema。TUI 仍只渲染 `pane.title`。
- **国际化（纯 JSON 数据）**：`@niri-layout/i18n` 提供 `locales/en_US.json` / `zh_CN.json`（`dom` / `shell` / `completions` / `demo` 命名空间）和零依赖 `createI18n`（嵌套点路径、`{name}` 插值、`one/other` 复数、`zh-CN → zh_CN` 归一化、fallback en_US、危险 key 防护、`revision`）。任何 i18n 框架都可直接消费 JSON；本仓 `mountLayout` / `mountShellPane` / `mountPopoutPage` 接受 `{ i18n: { t, locale?, revision? } }`（默认 en_US），demo 的 **lang** 选择器实时切换 `en_US` / `zh_CN` 并持久化。稳定 action/command id、CSS class、API 符号、`LayoutDoc` 中的 pane 标题/mock 数据不翻译；DOM settings/strip/splitter/aria、drop hint、shell UI、completion info、demo chrome/help 走词典。
- **历史操作记录 pane**：core `LayoutHistory` 的 `HistoryEntry` 增加可选 `label`，`apply/applyBatch` 可传 label，并暴露 `futureEntries`（redo 栈）。demo 的历史 pane 实时列出 past/future 操作（批处理显示 ×N），支持 Undo/Redo 按钮与**点击某条历史回退到该步**；每条记录随 `handle.onUpdate` 事件刷新。
- **空白 pane（`blank`）**：`niri.addPane("blank")` / `niri.addPipe("blank")` 可创建无 mock 内容的空白 pane（body 为空、无额外信息干扰，适合截图/纯布局验证）；`paneKindOf` 识别 `blank` 前缀，默认标题如 `blank · canvas`。
- **JS eval shell pane**（已抽为可选包 `@niri-layout/shell-web` + `@niri-layout/shell-codemirror`；采用 **single full-bleed surface** 设计，参考 TempleOS 的直接、Typora 的单一编辑面、IPython 的 prompt/结果语义与 Chrome DevTools console：`runtime/Run/Clear` 单行工具条通过 `mountShellPane(..., { titleSlot })` 放进 pane 标题栏/header（挂进 `.nl-pane-title-slot`，控件右对齐；tag 在 title 中隐藏省宽度；≤220px 隐藏 runtime 下拉，≤150px Run/Clear 变 24px 图标按钮 ▶/⌫，永不被裁切），**pane body 只保留一个铺满 pane 的 editor/input 组件**——CodeMirror 或 textarea fallback；没有单独的 editor 卡片、output 卡片或可见 footer，安全提示仅保留在视觉隐藏 DOM 中供读屏）：CodeMirror 模式把宿主持有的 `.nl-shell-output` 作为**行内文档末尾 block widget** 渲染在 `.cm-content` 内（不污染 EditorState 文档/undo/全选；展开的惰性检查器 DOM 在重绘时保持），fallback 把同一输出停靠在共享 surface 内，因此代码与输出在同一组件/滚动容器里；浏览器内用 `AsyncFunction` **表达式优先**执行（`1 + 1`、顶层 `await`、`niri.pane.add(...)` 无需 `return` 即显示结果；多语句/显式 `return` fallback 到程序体；可捕获 `console.log`/返回值，错误 inline 显示；**不是沙箱**，仅 demo 用）。运行时选择 `browser · Chrome/Firefox/...`；`nodejs` / `bun` 需要宿主注入 `window.__niriShellBridge = { run: async ({runtime, code}) => ({ output, error }) }`，未注入时显示明确错误。顶栏 **Editor: CodeMirror / plain textarea** 切换新 JS shell 使用的编辑器（`localStorage["niri-layout-demo/shellEditor"]`）：CodeMirror 懒加载失败或选 plain 时自动回退原生 `<textarea>`；宿主可用 `MountShellPaneOptions.loadEditor` 可选注入。新建 shell 的代码区默认回填如何新增 pane 的可运行示例（`niri.pane.add("blank", { title: "blank · from shell" })`）。shell 现在提供面向 launcher（rofi/krunner 风格）的层级原语：`niri.pane.search(query?) / list() / get(target) / activate(target?) / close(target) / add(kind?, options?)`、`niri.pipe.search/list/get/activate/close/ungroup/add/set(target, patch)`、`niri.layer.search/list/get/activate`、`niri.action.list()/run(id)`、`niri.help()`；`target` 可为 id、RegExp 或 `{ id?, title?, paneType?/type?, pipeId?, layerId?, text?, active? }`；`activate` 返回结构化 `PaneInfo`/`PipeInfo` 对象，`pipe.set` 可批量修改 label/color/gap/flow/stripPosition/maxLength/defaultLength/minLength/newPaneType/size。旧原语 `niri.kinds / addPane / addPipe / runAction / close_all / closeAll` 保留兼容。示例：`niri.pane.activate({ title: /js shell/ })`、`niri.pane.search({ type: "graph" })`、`niri.pipe.set("root", { maxLength: "100%" })`。显式 kind 优先于自定义 title 的前缀（例如 `niri.addPane("iframe", { title: "blank · from shell" })` 仍创建 iframe pane，即使标题以 `blank ·` 开头；生成的 `iframe-N` id 也携带 kind）；**省略 kind** 时由宿主解析目标 pipe 的继承 `newPaneType`（默认 JS shell），demo 的空布局点击、工具栏/Alt+T、strip/settings `+`、pop-out 与 TUI 共用同一套解析/创建原语（`resolveNewPaneKind` + `insertNewPane`/`addPipeOfKind`）。demo 的 shell 代码区使用 **CodeMirror 6**：JavaScript 语法高亮、`niri.*` / `console.*` / `print` / pane kinds / action ids / options keys 自动补全（`Ctrl/Cmd+Space` 与 `Alt+Space`，输入 `.` / `("` 自动触发），`Mod+Enter` 运行，`Shift+Backspace` 删除光标所在整行（含换行）；这些编辑器命令在 Keys 设置的 **CodeMirror** 分区中可搜索/录制重绑（通过 host `keybindings` 回调即时生效）。CodeMirror 适配层和模块在首次打开 shell 时异步加载，加载失败或未提供 `loadEditor` 时回退为原生 textarea。
- demo 通过 `renderPaneActions` 中加一个 `×` 按钮演示 pane 头栏定制（每个 pane 可直接关闭；action 槽排在大小 tail 之后，关闭按钮位于右下角）；iframe 用 `renderPaneTitle` 注入地址栏+重载（返回 cleanup），非 iframe 返回 `false` 保留默认标题；shell 用 `titleSlot` 把工具条放进标题栏，证明 DOM 渐进定制不影响 TUI 只用 `pane.title`。
- **扁平语义视图（`LayoutView` / `ViewState`）**：core 导出 `createLayoutView(doc, { geometry?, state? })`，生成 renderer-neutral 的扁平 preorder `ViewNode[]`（id/kind/parentId/layerId/depth/index/title/root/active/hidden/box?/flow/traits/paneType/collapsed/settings/fill/expanded/scroll/children）、`byId`、`layers`、`nodesByLayer`，并用 `createViewState`/`updateViewState` 描述 runtime 状态（scroll/fill/expand/settings/collapsed/cameraCenter）。DOM/TUI/shell API/agent introspection 可共享同一语义投影；`shell-web` 的 pane/pipe 列表已改为消费 `createLayoutView`。原始 `LayoutDoc` 仍是 flat `nodes` map + `children` id 列表（不持久化 parentId/index）。
- **渐进式 API 分层**：DOM 的 strip 仅在结构（条目/标题/标签/i18n）变化时重建，active/settings 状态切换原地更新 `.is-active`/`aria-current`，不会重建宿主 `renderStripChip` DOM；`renderStripChip(node, content, ctx)` 只拿到内层 `.nl-pipe-strip-tab-content` slot（`ctx.chip` 为外层按钮、`ctx.content` 为内层 slot），pane 自动写 `data-pane-type`，关键 DOM 节点提供稳定 `data-nl-part`（pane/pipe/settings 各部件），不再需要 `paneClass`；`PaneRenderContext` 收窄为 `{ paneId, pane, root, titleText, titleSlot }`，`getPaneParts/getPipeParts` 保留完整 parts。settings 面板 memo key 是结构化对象（i18n/tab/order/sizes/tabs/pipe traits/selection/children），避免字符串拼接碰撞。DOM 的丰富 HTML 渐进槽（`renderPane` / `renderPaneTitle` / `renderPaneActions` / `renderStripChip` / parts / settings tabs）保留在 `@niri-layout/dom`；共享语义下沉 core（`nodeDisplayTitle` / `planPaneInsertion` / `rootBranchInsertIndex` / `closePipeChildrenCommands` / traits）。TUI 提供对应的语义级渐进 hooks（`createTermSession(..., hooks?: TermRenderHooks)`：`paneTitle` / `paneLines` / `chipLabel`，返回 `undefined` 回退默认渲染），不复制 DOM 概念；`term.ts` 仍只 import core。
- **新建 tab/pane 语义统一**：`Pipe.newPaneType` 继承 trait 默认 `"shell"`（root fields 可改为其它宿主 paneType，子 pipe 自动继承）；新建 pane 只有一条判断链：显式 kind 优先，否则 `resolveNewPaneKind(doc, targetPipeId)`（core `resolvePipeTraits(...).newPaneType` → demo kind 校验 → 默认 shell）。demo 的 `insertNewPane` 统一空布局点击、Alt+T/Pane +、settings `+ Pane`、strip `+` 与 JS shell `niri.addPane()`；`addPipeOfKind()` 统一 Alt+Shift+T 与 `niri.addPipe()`；pop-out 与 TUI 复用同一 trait 解析（`shell-web` runner 不再硬编码 `"list"`，省略 kind 透传 `undefined` 让宿主决定）。
- **Copy/Import JSON = 纯布局状态树**：`serialize(history.doc)` 仅输出 `LayoutDoc`（`version/resizeMode?/titleDoubleClick?/layers/nodes/activeLayerId`），不包含快捷键、主题、密度、场景等宿主全局设置（它们各自 localStorage；快捷键仍用 `niri-layout-demo/shortcuts`）。`Pipe.maxLength` 是节点字段，已随 `nodes.<pipeId>.maxLength` 序列化/反序列化并保留（`Pane` 没有 `maxLength`，只有 `minWidth/minHeight/size`）。运行时 pop-out carrier 层不会进入导出/存储（`docForStorage()` 在序列化前把当前分支还原回原槽位并移除 carrier）。

### Web JS Shell 包（`@niri-layout/shell-web` + `@niri-layout/shell-codemirror` + `@niri-layout/i18n`）

**包边界**

- `@niri-layout/shell-web`：**零外部运行时依赖**（仅 type-only peer `@niri-layout/core`）。包含浏览器/bridge 执行器、`ShellHost` API 包装、`ShellStateStore`、shell DOM（`.nl-shell-*`）与 textarea fallback，以及 `ShellEditor` 注入协议；不 import 任何 CodeMirror。
- `@niri-layout/shell-codemirror`：**唯一可选 CodeMirror 6 包**。直接 import 的 `@codemirror/state|view|language|commands|autocomplete|lang-javascript` 与 `@lezer/highlight` 全部列 `peerDependencies`（宿主拥有唯一实例，可安全共享/注入 `Extension`）；内部再动态 import CodeMirror 模块，挂载编辑器时才加载。`core` / `dom` / `shell-web` / demo 首屏包都不带 CodeMirror。
- 关于是否用 peerDependency 引入现成 console/CodeMirror 实现：继续使用现有的 **CodeMirror 6 可选 peer 包** 即可（Chrome DevTools 前端本身并不是可直接 npm 复用的独立 console 组件；`console-feed` 绑定 React、`eruda` 是自带全局生命周期的整套 devtools UI，都较重且难以满足 getter 安全/主题契约）；inspector 保持 `@niri-layout/shell-web` 内的零依赖实现，CodeMirror 仅在 `@niri-layout/shell-codemirror` 通过 peerDependencies 共享唯一实例不变。
- `@niri-layout/shell-codemirror` 依赖 `@niri-layout/shell-web`，提供 `createCodeMirrorEditor(options)`（返回 `Promise<ShellEditor>`，可传 `keybindings?: () => Record<string, string[]>` 为 `cm-run` / `cm-delete-line` / `cm-complete` 提供实时键位）和便捷入口
  `mountShellPaneWithCodeMirror(slot, { pane, host, store }, { extensions?, dark? })`。

**宿主直接接入（推荐动态加载）**

```ts
import {
  createMemoryShellStateStore,
  mountShellPane,
  type ShellEditorLoader,
  type ShellHost,
} from "@niri-layout/shell-web";

const shellStore = createMemoryShellStateStore();
const loadEditor: ShellEditorLoader = async (editorOptions) => {
  const { createCodeMirrorEditor } = await import("@niri-layout/shell-codemirror");
  return createCodeMirrorEditor(editorOptions);
};

const host: ShellHost = {
  kinds: ["graph", "code", "list", "blank"],
  actions: ["help", "theme"],             // 供 niri.runAction(...) 补全（可选）
  addPane: (kind, options) => /* insert-pane → PaneId | null */ null,
  addPipe: (kind, options) => /* insert-pipe → PaneId | null */ null,
  runAction: (actionId) => /* host action */ false,
  closeAll: () => {/* clear active root */},
};

function renderPane(pane, slot) {
  if (paneKindOf(pane) !== "shell") return renderOtherPane(pane, slot);
  return mountShellPane(slot, { pane, host, store: shellStore, loadEditor, titleSlot }); // 可选 titleSlot：工具条进 pane 标题栏
}
```

- **Console inspector 与安全**：浏览器 Shell 输出不再是扁平 `<pre>`，而是类似 eruda/devtools console 的惰性检查器：对象/数组只显示摘要，用户点击后才用属性描述符（`Reflect.ownKeys` + `Object.getOwnPropertyDescriptor`）读取；accessor getter 永不调用（显示 `(…)`），读取也不走 `[[Get]]` 所以不会触发 Proxy 的 `get` trap；再次展开会重新读取普通数据属性以保持实时快照。大对象分块读取（rAF 让出），busy 时出现 Cancel 按钮中止（`AbortSignal`）；`formatShellValue` 同样使用描述符格式化，不再用会触发 getter 的 `JSON.stringify`。同一 realm 下 Proxy 的 `ownKeys`/`getOwnPropertyDescriptor` trap 无法从 JS 侧完全规避（仅在用户明确展开时触发，不做自动遍历）；安全模型与 eruda/页面内 devtools console 一致（`AsyncFunction` 不是沙箱）。
- `mountShellPane` 同步返回 cleanup（满足 `renderPane` 契约）：立即显示 textarea fallback，`loadEditor` 解析后（`createCodeMirrorEditor` 再异步加载 CodeMirror）才替换为 CodeMirror；加载失败保留 textarea；若在加载完成前销毁则立刻 `next.destroy()`；已聚焦会还给新编辑器；保留已输入代码。
- 状态按 `pane.id` 存在 `ShellStateStore`：`{ code, runtime, output, running, entries? }`（`entries` 保存结构化 console 记录以恢复交互检查器）；默认 `createMemoryShellStateStore()`。关闭 pane 不删状态，便于 undo 恢复 shell 代码；宿主可按需 `store.delete(id)` 或替换为 localStorage 持久化。
- `ShellEditor` 仅暴露 `element / getValue / setValue / focus / destroy`（可选 `attachOutput(element)` 让 CodeMirror 把宿主输出挂成 inline end-of-document block widget，不泄漏 `EditorView`）；`CodeMirrorEditorOptions` 接受 `extensions?: Extension[]` 与 `dark?`（默认从 `.nl-root[data-theme]` 推断，night 为 dark；编辑器/补全 tooltip 颜色走 CSS 变量，主题切换自动跟随）。
- 自动补全保留 JavaScript 语言自身 snippets/局部变量补全，并通过 `languageData` 追加：
  `niri.pane / pipe / layer / action / help / kinds / addPane / addPipe / runAction / close_all / closeAll`、`niri.addPane|addPipe("...")` 内补全 `host.kinds`、`niri.runAction("...")` 内补全 `host.actions`、`addPane/addPipe({ ... })` 选项键 `id/title/size/pipeId`、`console.*` 与 `print` / `niri` / `console` 全局。
- 键盘：`Mod+Enter` 总是运行、`Enter` 对完整单行片段执行 IPython 式 smart-run（不完整/多行/补全激活时保持换行）、`Shift+Enter` 强制换行、`Mod+K` 清空行内输出并保留草稿、`Shift+Backspace` 删除整行（含换行）、`Alt+Space` 打开补全；通过 `Prec.highest` keymap/domEventHandlers 每帧读取 host `keybindings()`，所以 Keys 设置里重绑立即生效（未被配置的 id 回退默认）；`.cm-content[contenteditable]` 被现有快捷键/pointer typing guard 忽略（输入时不会触发 `Alt+T` 等全局动作）；补全 tooltip 使用 `tooltips({ parent: .nl-root })`，避免被 `.nl-pane` transform/`.nl-pipe-body` overflow 裁切，并继承布局主题变量。

**Shell CSS 变量**（`ensureShellStyles` / `.nl-shell`）

`--nl-shell-bg` `--nl-shell-fg` `--nl-shell-muted` `--nl-shell-border` `--nl-shell-soft-border`
`--nl-shell-accent` `--nl-shell-code-bg` `--nl-shell-output-bg` `--nl-shell-button-bg` `--nl-shell-button-fg`
`--nl-shell-font` `--nl-shell-mono`
`--nl-shell-syntax-keyword` `--nl-shell-syntax-string` `--nl-shell-syntax-number` `--nl-shell-syntax-comment` `--nl-shell-syntax-invalid`

默认回退到 `--layout-pane-bg` / `--layout-fg` / `--layout-pane-border` / `--layout-accent` / `--layout-font-family`，因此三套主题自动适配。

**零运行时 / tree shaking 验证**

- `packages/dom/package.json`、`packages/core/package.json`、`packages/shell-web/package.json` 无 CodeMirror；
- `@niri-layout/i18n` 是纯 JSON 词典 + 零运行时依赖 helper（`en_US` / `zh_CN`），`dom` / `shell-web` / `shell-codemirror` / demo 仅把它当作内部 workspace 依赖或通过 `{ t }` 注入；调用方也可只 import JSON 文件接任意 i18n 框架。
- `packages/shell-codemirror/package.json` 的 CodeMirror 模块均在 `peerDependencies`（`devDependencies` 仅供本仓类型检查/测试）；
- demo `renderDemoPane` 动态 `import("@niri-layout/shell-codemirror")`，适配包内部再动态 `import("@codemirror/*")`；`bun run demo:build` 产物把 CodeMirror 拆成独立 async chunk，首屏 `main-*.js` 未包含；e2e 记录打开 shell 后才出现 script 请求。
- `packages/shell-codemirror/test/completions.test.ts` 覆盖 niri 成员/kinds/actions/options/console/globals；`packages/shell-web/test/shell-web.test.ts` 覆盖执行器、状态存储与 bridge fallback。

### Pane 拖拽 X 区语义（两层：外层 X 重排 / 内层菱形 + 不匹配外楔新建嵌套）

目标 pane 只分两层，命中和绘制共用同一几何：

- 归一化 `nx = dx/(w/2)`、`ny = dy/(h/2)`；`|nx| + |ny| <= 0.75` 为**内层菱形**（宽高各占 pane 75%，
  面积约 28%，既容易命中又给外层留出足够面积）；菱形外为**外层 X 四楔形**（沿两条对角线分上/右/下/左）。
- **内层菱形（inner）**：分成上/右/下/左 4 个 kite 小段，鼠标落在哪一段就**只高亮该小段**；指向的方向决定
  `flowAxis`（上/下=`y`，左/右=`x`）并创建新的嵌套子 pipe（`group-panes`），顺序上/左让 dragged 在前，下/右在后。
  同轴嵌套也允许（如 `x > x > x` 产生多层 strip）；若目标父 pipe 是单成员非 root 且被全部组合走，仍折叠替换空父 pipe。
  `Shift + 菱形`：沿父链找最近同轴祖先 pipe，把 pane 插到包含目标的子分支前/后（`move-pane`，hint `Hoist into …`）；
  没有匹配祖先则回退新建。
- **外层 X（outer，未激活时命中区视觉隐藏）**：
  - 当落点方向轴 == 目标 pane 直接父 pipe 的 `flowAxis`（如横向 pipe 的左/右、纵向 pipe 的上/下）：
    在当前父 pipe 内 `move-pane` 插到目标前/后（上/左在前，下/右在后）；**不显示额外 hint / pane overlay**，
    直接复用已有管道 edge 插入线 `.nl-drop-indicator[data-axis]` 指示前/后位置。
  - 当方向轴 != 父 pipe 的 `flowAxis`（如横向 root 上的上/下）：**与内层菱形 union**，按 group 语义创建新的嵌套子 pipe
    （`group-panes`，`flowAxis` = 落点方向轴）；因为内菱形与同向外部 X 都是 group new pipe，二者 action 相同，
    所以无论指针在 inner 还是 outer 都高亮该方向**整块 X 楔形**（如左侧整个左三角 `<|` 的反向）；即只有与父 pipe
    轴一致的方向才 reorder，其余方向都是 group new pipe。
- **普通 pipe body / strip chip**：仍按 pipe 轴插入/重排，不新建 pipe；**拖出 root**：`wrap-pane` 包一层新 pipe。
- **组合时的尺寸记忆**：`group-panes` 传 `anchorPaneId = targetPaneId`，新 pipe 的 `size` 继承目标 pane 原来的槽位宽度（例如把 pane2 拖到 pane1 下方，新的竖向 pipe 宽度 = pane1 宽度）；Ungroup 时跨轴把该宽度传回子 pane。**新增同向 pipe（`fresh.flowAxis === 旧父轴`）时**，若子 pane 的 `size` 是省略的默认值，拖拽端把当前几何长度通过 `paneSizes` 传下并物化为新 pipe `flowAxis` 上的数值（例如 root 内 pane1/pane2，把 pane2 拖到 pane1 右侧新建同向 x pipe，pane2 保持原宽度而不是缩成新 pipe 的一半）；显式 `fit`/`fill`/数字 token 保持语义。`wrap-pane` 同轴拆出也通过 `paneSize` 做同样的事。
- **Ungroup 原语统一**：`dissolve-pipe` 与所有会减少成员的结构命令（`remove-pane` / `move-pane` / `wrap-pane` /
  `group-panes` / `remove-pipe` / `move-pipe`）共用同一个 promote/ungroup 原语：非 root pipe 变空按
  `keepEmptyPipes` 清理，变成只剩 1 个子节点时**自动把该子节点提升到父 pipe 原槽位（等同 Ungroup）**并传播槽位
  size——所以两 pane 组里拖出一个 pane 后直接得到同级 pane1 pane2，而不是残留一个 singleton `Group` 包裹。
- **视觉（按同向 action 是否相同，`data-highlight`）**：
  - `data-highlight="wedge"`：同方向的内菱形与外 X action 相同（方向轴 ≠ 父 pipe `flowAxis`，两者都是 `group`
    new pipe；通常为 outer 不匹配轴）→ 高亮对应方向的**整块 X 楔形**（如左侧整个左三角、右侧 `<|` 三角、顶部上三角），
    无论鼠标在 inner 还是 outer 都如此；内菱形四段只作低透明度参考。
  - `data-highlight="kite"`：同方向 action 不同（方向轴 = 父 pipe `flowAxis`：内 group new pipe、外 move reorder）
    → 只高亮内菱形当前方向的 kite 小段，外 X 楔形与 X 分界线隐藏；鼠标在外 X 时没有 pane overlay，直接由已有管道
    edge 插入线 `.nl-drop-indicator[data-axis]` 指示前/后。
  - group 的 `.nl-drop-hint` 显示动作与目标 pipe 名，位于**指针左下方**（不遮挡鼠标）；move/hoist（reorder/join）
    改用管道 edge 插入线且不显示 hint。所有高亮统一用 **主体色 accent**（`--layout-accent`，不再使用绿色/紫色 drop CSS token）。
  - `.nl-drop-indicator.is-pane-zone` 含 4 `.nl-pane-drop-zone`（仅 wedge 模式当前方向 `display:block`）+
    `.nl-pane-drop-diamond`（4 `.nl-pane-drop-diamond-part`）+ 2 `.nl-pane-drop-x`（始终 `display:none`），
    带 `data-zone="inner|outer"`、`data-direction`、`data-kind="move|group|hoist"`、`data-highlight="wedge|kite"`。
- 尺寸依据/参考实现与设计原则见 [`UX.md`](./UX.md)（Dockview compass、VS Code drop target、Atlassian hitbox、GridStack nested、dnd-kit nested）。

### 弹出（pop-out surfaces）

一个能力、四种目标，统一在 `openSurface(handle, options)`：

| kind | 形态 | 机制 | 状态同步 | 可用性 |
| --- | --- | --- | --- | --- |
| `"layer"` | 同文档 layer | 不弹出，只 `focus-layer` + `style` | 无需 | 全平台（已有） |
| `"pip"` | Document Picture-in-Picture | `documentPictureInPicture.requestWindow()` + 在新文档里再 mount 一个实例 | **不需要**（同 realm，直接调用） | Chromium 116+；一次一个 |
| `"window"` | 新浏览器窗口 | `window.open(url, name, features)` → 新文档加载 pop-out 入口页 | `BroadcastChannel` 传 doc + command | 全平台 |
| `"tab"` | 新浏览器标签 | 同 `"window"`，只是 `features` 为空（`windowName="_blank"`） | 同上 | 全平台 |

`window` 与 `tab` **是同一套实现**（同一入口页、同一协议），只有 `window.open` 参数不同。

```ts
import { openSurface, mountPopoutPage } from "@niri-layout/dom";

// 主窗口：点“弹出”时调用（必须在用户手势里同步调 openSurface，否则会被弹窗拦截）
const surface = openSurface(handle, {
  layerId: "overlay",
  kind: "window",                          // "pip" | "window" | "tab"
  url: new URL("popout.html", location.href).href,   // window/tab 的入口页（同源）
  dispatch: (cmd) => { if (history.apply(cmd)) handle.update(history.doc); },
  mount: { renderPane, paneClass, options, bounds, interactive, onAddPane }, // PiP 文档里的挂载参数
  pipSize: { width: 760, height: 520 },
  onClose: () => { /* 恢复 main 里该层的样式/显隐 */ },
});
surface.window;   // Window | null
surface.close();  // 收回 layer + 关闭窗口

// 入口页 popout.html：PopoutPageOptions 继承 PopoutMountOptions（renderPane/renderPaneTitle/
// renderPaneActions/pipeSettingsTabs/renderPipeSettingsActions/theme/density/interactive/…全量转发）
mountPopoutPage(document.getElementById("popout")!, {
  renderPane, renderPaneTitle, renderPaneActions, paneClass, options, bounds,
  interactive, onAddPane, onHandle: (popupHandle) => { /* 可选 */ },
});
```

**语义与协议**

- `openSurface` 发 `set-layer-detached { layerId, detached: true }`；主窗口渲染器跳过 `detached` 的层，
  弹出窗口只渲染 `filterDocForLayer(doc, layerId)`（该 layer 的子树）。
- `filterDocForLayer(doc, layerId)` 保留全部文档级全局属性（`version`、`resizeMode`、`titleDoubleClick`、`singleTabsBar` 及未来字段），只切 `layers/nodes/activeLayerId`；pop-out/PiP 不会回退全局设置。
- 主窗口是唯一 source of truth。`window/tab` 用 `BroadcastChannel("niri-layout:" + channel)`：
  `hello → doc`（pop-out 挂载时拉取）、`doc`（主窗口每次 `onUpdate` 广播）、`commands`（弹窗内手势/JS shell 发送 LayoutCommand 数组 → 主窗口按顺序 validate 后交给 `dispatchBatch` 作为一个事务/一步 undo）、`bye`（`pagehide`）与 `close`。`channel`/`layer` 走 URL query。
- `pip` 不需要协议：在 PiP 文档里建容器、复制 `--layout-*` 变量与 body 主题、直接 `mountLayout`，
  命令直接调 `dispatch`，主窗口 `onUpdate` 直接 `pipHandle.update(filtered)`。
- 每个 layer 同时只应存在于一个 surface（宿主管理；再次弹出前先 `close()`）。
- 关闭路径：窗口 `pagehide` → `bye`；主窗口每 400ms 轮询 `win.closed` 兜底；`surface.close()` 主动关。
  三者都会 `set-layer-detached { detached: false }` 并回调 `onClose`。

**已知边界（参考 dockview 的坑，但我们的模型让它更薄）**

- 入口页必须与主页面**同源**（`BroadcastChannel`）；跨源 pop-out 需要换成 `postMessage` + `targetOrigin`。
- 弹窗被拦截：`window.open` 返回 null → `openSurface` 抛错；`documentPictureInPicture` 不存在 → 抛错。
  在用户手势里同步调用；出错就留在 layer 形态。
- 样式/主题不会自动跟着走：PiP 会复制 `.nl-root` 上的 `--layout-*` 与 body 主题；
  新窗口/新标签的入口页**必须自己 import 宿主样式**（demo 的 `popout.html` 引用了同一份 `style.css`）。
- `window.open` 窗口里 `opener` 不保证存在（`noopener`），所以通信只用 `BroadcastChannel`。
- 跨窗口拖拽**不做**：原生不支持，改为菜单/命令「弹出到窗口 / 收回」。
- 一个窗口里如果有多层，弹出的是**该层整棵树**（单层），不是多个层。
- **demo 工具栏的四种弹出目标**：`Layer / PiP / Window / Tab` 现在弹出**当前激活 pane/pipe 所在的 root 分支**（直接 root pane，或含 active pane 的顶层 pipe），不是固定 overlay 层。Demo 在文档顶部创建临时 carrier layer（根 pipe `popout-root` flowAxis `y`，无 strip）：把该分支移入、临时 `size:"fill"`、记下原 parent/index/size/activePane；`Layer` 表示在当前文档聚焦该临时层（再次点击 Layer 或切换场景/关闭收回）；`PiP/Window/Tab` 用 `openSurface` detach 该 carrier layer 并用共享 `createDemoPaneHooks` 在弹窗里渲染同一分支（close 按钮、iframe 标题地址栏、shell 标题工具条都一样）。关闭后命令把分支 move 回原槽位、恢复 size（原 undefined 用 `set-node-size:null` 清除）、恢复原 active pane、删除 carrier layer 并聚焦原层。`docForStorage()`/Copy JSON 永远把 branch 还原后的纯布局写入存储/剪贴板，不泄漏运行时 carrier；popout 交互仍经 BroadcastChannel/主 history 写回真实节点。

### 主题（3 套 + 自动日夜）

库内置三套主题，通过 `.nl-root[data-theme="…"]` 切换，全部照明/边框/表面颜色都由主题 token 提供：

| 主题 | `data-theme` | 视觉 |
| --- | --- | --- |
| 夜间 OLED 纯黑 | `night` | 背景/层/pipe/pane 全部 `oklch(0 0 0)`，低亮度中性灰边框，冷蓝 accent `oklch(0.7478 0.1357 248.99)`（适合 OLED 省电/夜间） |
| 日间水墨屏纯白 | `day` | 背景/pane `oklch(1 0 0)`，墨黑文字 `oklch(0.1776 0 0)`，灰阶边框与灰阶 accent（接近墨水屏/纸面） |
| 淡黄色护眼 | `warm` | 米黄纸面 `oklch(0.947 0.0278 88.75)` / `oklch(0.971 0.0196 87.51)`，暖棕文字与琥珀 accent `oklch(0.5516 0.1068 68.89)`（降低蓝光） |

- **色彩 token 只用 OKLab 家族**（不考虑老浏览器）：内置 DOM 主题、shell-web、shell-codemirror 与 demo/perf 的 CSS 颜色字面量全部用 `oklch(...)` 作者色，派生/透明混合统一 `color-mix(in oklab, ...)`，不再保留 hex/rgb/hsl/`in srgb` 或旧浏览器 fallback。DOM 三主题现在只覆写种子色（bg/fg/pipe-bg/pane-bg/border/header/tab-bg/accent + 私有数值 mix 参数/group L,C），`--layout-tab-active`、`--layout-settings-tab-active-bg`、`--layout-splitter-color`、`--layout-resize-border-color` 在共享 token 块一次派生；ghost/hint 通过 `.nl-drag-ghost`/`.nl-drop-hint` 的同一 token scope + `data-theme`/`data-density` 继承，不再做每次手势 computed style 全量拷贝。`--group-color` 别名已移除，统一为 `--nl-group-color`（普通 strip 无显式 color 时回退 accent；单栏默认由 `pipe.id` 种子生成 hue `--nl-group-hue`，显式 `pipe.color` 内联覆盖，`cssColor` 裸词 `var(--name-color)` 魔改已删除并改为 `CSS.supports("color")` 校验）。
- 默认 `theme: "auto"`：`prefers-color-scheme: dark` → `night`，light → `day`；监听媒体查询实时切换。
- `mountLayout(el, { theme: "auto" | "night" | "day" | "warm" })` 设置初始主题；之后 `handle.setTheme(mode)`；
  `handle.theme` 返回解析后的 `night|day|warm`，`handle.themeMode` 返回原始模式；`onThemeChange` 通知宿主壳。
- 不用 JS 也可用纯 CSS：给 `.nl-root` / 宿主根设 `data-theme="night|day|warm"`；没有属性时 CSS media query
  自动按系统明暗选 `night`/`day`。
- demo 工具栏 `Theme` 按钮（或 `Alt+Y` 键）按 `Auto (日夜) → Day ink → Night OLED → Warm` 循环并写入独立 localStorage；
  整个 demo 壳、toast、面板、mock 内容都随主题切换；pop-out / PiP 也会继承主题。
- 旁边的 `Density` 按钮（或 `Alt+D` 键）循环 `Auto → Compact → Default → Touch` 并持久化；demo 工具栏按钮同样默认 32px、
  触屏 44px；pop-out / PiP 也会继承 `density` 模式。

### 密度 / DPI、文字与间距

库把「文字、间距、按钮尺寸」拆成三组可独立覆盖的 CSS 变量，再用一个 **density 预设**作为整体 DPI 旋钮
（`DPI = 文字 + 间距 + 控件`），而不是把一切绑死在一个 scale 上：

| density | 根 `data-density` | 文字（base / sm / xs） | 间距（gap / padding） | 内置控件高度 | 典型场景 |
| --- | --- | --- | --- | --- | --- |
| `compact` | `compact` | 11 / 10 / 9px | 6 / 6px | 26px | 鼠标键盘、信息密集桌面 |
| `default` | `default` | 12 / 11 / 10px | 8 / 8px | 32px | 默认桌面 / 键鼠 |
| `touch` | `touch` | 14 / 13 / 12px | 12 / 12px | 44px | 触屏 / 触摸笔 |

- 默认 `density: "auto"`：`(pointer: coarse)` 为真选 `touch`，否则 `default`，并监听 media query 实时更新。
- 预设内部只覆盖 `--_nl-density-*` 私有变量，公开变量由它们派生；因此宿主或单个部件仍可覆盖：
  ```css
  .nl-root {
    --layout-font-family: "Inter", sans-serif;  /* 只换字体 */
    --layout-font-size: 15px;                   /* 只换正文 */
    --layout-control-size: 40px;                /* 只换按钮最小高度 */
    --layout-gap: 14px;                         /* 只换节点间距 */
  }
  ```
- 公开变量：`--layout-font-family`、`--layout-font-size` / `--layout-font-size-sm` / `--layout-font-size-xs`、
  `--layout-control-size`、`--layout-ui-gap`、`--layout-gap`、`--layout-padding`、`--layout-scroll-padding`、`--layout-header-size`。
  其中 `--layout-gap` / `--layout-padding` / `--layout-scroll-padding` / `--layout-header-size` 会被几何读取（density 改变会重算几何）；
  `--layout-scroll-padding`（默认 `4px`，对应 `LayoutOptions.scrollPadding`）是每个 pipe 滚动 body 内部预留的呼吸间隙，
  由 `NodeBox.inner` 统一扣除，保证激活 pane 的 3px 粗外 border 与 resize bbox 不被 `overflow` 裁掉；
  所有内置按钮（pipe 设置面板、strip label/chip/`+`、pane header）默认最小高度 32px（touch 44px）。
- 宿主壳不必跟库的密度耦合：demo 自己的工具栏按钮也有 `--ui-control` / `--ui-font` / `--ui-space`，
  通过 `onDensityChange` / `document.documentElement.dataset.density` 同步，默认同样是 32px。

### 间距：统一模型 + 每 pipe 覆盖

- **统一公式**：所有兄弟节点（pane↔pane、pane↔pipe、pipe↔pipe）在一个 pipe 内共用同一个间距；
  根布局 `--layout-gap`（`LayoutOptions.gap`）是默认值，`--layout-padding` 是 layer 外圈 inset。
  这样几何、splitter 命中、drop 指示线、auto-scroll 都只读一个 `gap`，不会出现「视觉间距和拖拽判定打架」。
- **按 pipe 覆盖**：`Pipe.gap?: number | null` 可给某个 pipe 单独设置子节点间距，**省略时继承父 pipe**，
  `null` 回退到根布局 `--layout-gap`。`computeGeometry` 解析进 `NodeBox.gap`，DOM 的 splitter / drop indicator
  也使用解析后的 `box.gap`；拖拽提交的 `resize-node`/`resize-pair` 数值仍由几何算出，因此与间距一致。
- 不建议给 pane/pipe 分成两套独立 gap：同一 pipe 里两类节点可能混排，双 gap 会让等分公式、拖拽索引和布局
  预览都不一致；需要「内紧外松」时用嵌套 pipe + `Pipe.gap` 更清晰。

### 可继承的 Pipe 特性（为什么不需要信号运行时）

`Pipe` 的可继承字段**按树继承**：`flow`（默认 `"scroll"`）、`gap`（默认回退根 gap）、`stripPosition`（默认 `"bottom"`）、`maxLength`、`defaultLength`、`minLength`、`newPaneType`（默认 `"shell"` = JS shell；`null` 重置默认；空串非法）。
新插入的子 pipe 不写字段就自动继承父 pipe；显式值覆盖；`null` 对 flow/gap/stripPosition 显式重置为默认值（停止继续向上继承），对 maxLength 则是无限制状态。
**`resizeMode` / `titleDoubleClick` / `singleTabsBar` / `doubleClickInterval` / `longPressDuration` 不在此列**：它们是 `LayoutDoc` 顶层全局属性（默认 `"extend"` / `"niri"` / `false` / `200` / `500`），不沿树继承、不存储在 Pipe 节点上；分别由 `set-resize-mode` / `set-title-double-click` / `set-single-tabs-bar` / `set-double-click-interval` / `set-long-press-duration` 修改。

```ts
resolvePipeTraits(doc, pipeId): {
  flow: "scroll" | "tabs";
  gap: number | null; stripPosition: StripPosition; maxLength: string | null; newPaneType: string
}
```

- 这是纯函数 + `WeakMap<LayoutDoc, ...>` 的记忆化：一个不可变 `doc` 第一次查询时建立父节点索引和缓存，
  之后同一 `doc` 的解析 O(1)，新文档自然得到新缓存；`computeGeometry` 把继承结果写入 `NodeBox.flowMode/gap/maxLength/stripPosition/newPaneType`，而 `NodeBox.resizeMode` 来自全局 `resolveResizeMode(doc)`，
  DOM 的 splitter / strip / 长按切换直接读几何或 `resolvePipeTraits`，无需在每个组件里重复向上找。
- **不引入 signal 运行时**：布局状态的所有权是「不可变 `LayoutDoc` + 显式 `handle.update()` / `applyCommand()`」，
  没有需要细粒度订阅的派生图；`LayoutDoc` 本身是纯数据、必须可序列化、core 零依赖。引入 `@preact/signals-core`
  或类似库会打破 core 的零依赖与文档可序列化边界；宿主（Svelte/React/VSCode）可以自由使用自己的 store/signal，
  把新 `doc` 交给 `handle.update` 即可，`A/B` 两套响应式系统不必耦合。
- `set-pipe-flow` / `set-pipe-meta { gap }` / `set-pipe-max-length` 修改字段时遵循同一规则：已是目标有效值时是 no-op（返回同一 doc 引用）；显式切到默认值时会写入显式值/`null` 以切断继承。`set-resize-mode` 修改文档级 `resizeMode`（`"extend"` 删除字段回到默认）。

### 渐进式定制：从 CSS 到渲染管线

调用者有四层渐进式控制面，不需要修改核心包；层与层可以混用：

1. **样式/主题层**：CSS 变量（`--layout-*`，单一 `--layout-radius` 统一全部圆角，字体、密度、相机）与稳定的 DOM class/data 属性（`.nl-pane-header`、`.nl-pane-title`、`.nl-pipe-strip-tab`、`[data-node-id]`…）。适合主题、圆角、密度和纯视觉覆盖。
2. **槽位层（推荐默认）**：`renderPane`（body）、`renderPaneTitle`（标题，可返回 false 保留默认文本）、`renderPaneActions`（头栏按钮，按钮自动不触发拖拽）、`renderStripChip`（tabs chip 内容）、`paneClass`。库保留 DOM 壳、结构定位、事件委托与生命周期；每个渲染函数可返回 cleanup，pane 移除/demount 时统一调用。标题/操作槽在 pane 底栏 header 内，宿主可把输入框、select、按钮放进标题栏；`mountLayout` 先填充 chrome/title 再调用 `renderPane`，所以宿主可在 `renderPane` 里把按 pane 状态绑定的控件（例如 shell `titleSlot`）挂进已存在的标题/头栏。比如给每个 pane title 加按钮只需 `renderPaneActions`，不必接管整个 pane。
3. **稳定部件 + 后置管线层**：`handle.getPaneParts(id)` 返回 `{ root, body, content, header, title, titleText, titleSlot, actions, tail }`；`getPipeParts(id)` 返回 `{ root, body, track, strip }`；`handle.isPaneExclusive(paneId)` 暴露与 pointer/mount 同一份独占判定（宿主全局快捷键直接复用，不重复写 iframe 特判）。`onAfterRender({ root, doc, geometry })` 在每个 render 帧的最后执行，类似渲染管线的自定义流程节点，可对已渲染 DOM 做二次 HTML 调整；注意不要改布局状态（几何唯一来源仍是 core，下一帧 render 会重新投影）。
4. **完全自定义渲染器**：TUI/Svelte/Canvas 等直接使用 `@niri-layout/core` 的 `computeGeometry` + 命令 reducer，再参考 DOM adapter 消费 `geometry` 与 `activate`。`term.ts` 只依赖 core 就是这条路径的证明。

设计原则：**渐进暴露稳定 facade，不暴露内部可变实例**（例如不把 `PipeRecord`/`PaneRecord` 给宿主；只给稳定 DOM 部件和槽位）。TUI 侧不强行复用 DOM 类型，未来把“节点视图协议”抽成 renderer-agnostic 接口；DOM 与 TUI 共用 core 的几何/命令，自定义流程节点由各自 adapter 提供。这样 Pane 继续作为**叶子/子应用生命周期隔离容器**（外部内容挂载、measure、cleanup、pointer 事件边界），Pipe 继续作为**布局/分组/滚动容器**；两者不建议合并。合并后“内容生命周期”和“标签组/滚动隧道”耦合，外部子应用（编辑器、终端、iframe）会失去稳定宿主边界。两个 pane 重组用现有 `move-pane` 并入同一 pipe 即可（空源 pipe 会被 prune / 或 `wrap-pane` 建新组）；不需要把 Pane 溶进 Pipe。

### 拖拽预览：两套默认样式

`interactive.dragPreview`（或 `handle.setDragPreview(mode)`）：

- `"label"`（默认）：紧凑标题文字 ghost，轻量、不改 DOM；`pointer.ts` 会把当前 `.nl-root` 的 `--layout-*` / `--_nl-*` 变量、`data-theme`/`data-density` 复制到 body 上的 `.nl-drag-ghost`，所以背景/文字/边框跟随当前主题（day/warm/night 不再固定暗色 chip）。
- `"element"`：**克隆整个 pane 或 pipe DOM** 作为浮动预览（包含头栏、内容、strip；克隆会去掉 `data-node-id`/`data-pane-id`/`id` 等身份属性与激活态，放进 `.nl-root` 壳并复制宿主 CSS 变量，保证主题/密度/内容样式一致）。pane 头栏拖拽克隆 `.nl-pane`，chip 拖拽克隆被拖节点（pane 或整棵 pipe）。原 DOM 不搬动、pointer capture 不受影响；drop 逻辑和提交时机完全不变。

### 相机移动动画

- 默认开启：键盘/几何导航、strip chip 点击、`scrollToPane`、`ensureVisible` 等相机滚动会做补间；布局结构变化
  （transform 位移）也使用同一 `--layout-camera-easing`。用户手动 `wheel` / `pointerdown` / `touchstart`
  会立即打断正在进行的相机动画。
- 配置优先级：`mountOptions.cameraAnimation / cameraDuration / cameraEasing` > `handle.setCameraAnimation()` 
  > CSS 变量 `--layout-camera-duration`（默认 180ms）/ `--layout-camera-easing`（默认 `cubic-bezier(.2, .8, .2, 1)`）。
- 曲线支持 CSS 系统的 easing：`linear`、`ease`、`ease-in`、`ease-out`、`ease-in-out`、`cubic-bezier(x1,y1,x2,y2)`、
  `steps(n, position)`、`step-start` / `step-end`，以及现代 CSS `linear(...)` 分段点；解析在 `packages/dom/src/easing.ts`，
  不引入动画/补间依赖。无效曲线回退默认曲线。
- 关闭：`mountLayout(el, { cameraAnimation: false })` 或 `handle.setCameraAnimation(false)`；此时滚动立即到位，
  根元素设置 `data-camera-motion="off"` 关闭 transform/overlay transition。`prefers-reduced-motion: reduce`
  始终自动禁用相机动画（`handle.cameraAnimation.enabled === false`）。
- 单独调曲线/时长：`handle.setCameraAnimation({ duration: 260, easing: "ease-out" })`，
  传 `{ easing: undefined }` 可回到 CSS 变量默认值。
- **居中 action**：`handle.centerActive()`（或 settings actions 的 **Center**）一次性居中；`handle.setCameraCenter("continuous")`（或 **Center follow**）持续居中。嵌套 pipe 不需要特殊相机数学：`scrollPlanForNode(geometry, nodeId, "center")` 会从最内层到最外层为每个祖先 pipe 生成它自己的原生滚动偏移（例如竖向子 pipe 居中 active pane，横向 root 居中该列）；scroll 到内容末尾等物理上限处按 scroll max 夹取。持续模式在激活/文档/视口变化时重算同一计划，手动 `wheel` 仍可自由滚动，下一次变化回到居中；设置面板里的两个 action 和 Fill/Expand 一样会先关闭面板再执行。

### 统一激活原语 `activate(target, options)`

所有「激活某个目标」的输入路径现在都走同一个原语（`packages/dom/src/activation.ts` + `mount.ts` 的 `activate`）：

```ts
type ActivationCamera = "none" | "nearest" | "start" | "center";
interface ActivateOptions {
  by?: string;                    // 来源：api / pointer / strip / wheel / keyboard / settings / focus / drag
  camera?: ActivationCamera | null; // "none"=保持相机；nearest/start/center=把 pane 滚入视野
  focusDom?: boolean;             // 是否把 DOM 焦点移到 pane（preventScroll），默认 true
  emitCommand?: boolean;          // 是否 emit focus-pane 让 doc/layer 跟随，默认 true
  closeSettings?: boolean;         // 激活前是否关闭 pipe settings 面板，默认 false
}
handle.activate(targetId: NodeId, options?: ActivateOptions): PaneId | null;
```

- `target` 可以是 **Pane** 或 **Pipe**：Pane 直接作为目标；Pipe 解析成所属 layer 的 activePane（若在该子树内）否则该子树的第一个 pane；返回实际激活的 `PaneId`；不存在的 target / 无 pane 的 pipe 返回 `null`。
- 顺序固定：关闭 settings（可选）→ emit `focus-pane`（同步落库/更新 geometry）→ 按 `camera` 执行 `scrollPlanForNode` + 相机补间 → DOM focus（`preventScroll`）→ 通知 `onActivate`。宿主必须像现有约定一样在 `onCommand` 里同步 `handle.update()`，否则滚动计划会用旧几何。
- 内置调用点：

| 来源 `by` | target | camera | 其他 |
| --- | --- | --- | --- |
| `pointer`（点击 pane） | pane | `none` | 点击部分可见 pane 不抢相机 |
| `strip`（点 chip） | 子节点 | `nearest` | `closeSettings` |
| `wheel`（pipeName 滚轮） | 循环到的子节点 | `nearest` | `closeSettings`；滚轮事件 `preventDefault` 后不再被输入的取消相机监听误杀 |
| `keyboard`（方向键导航） | 邻居 pane | `nearest` | 键盘焦点随 pane |
| `settings`（settings Open/聚焦） | 子节点 | `nearest` | `closeSettings` |
| `drag`（拖放/脱离结束） | 被拖节点 | `nearest` | `focusDom:false, emitCommand:false`（只保持可见） |
| `focus`（Tab 进入 pane） | pane | `none` | `focusDom:false`，已 active 时跳过 |
| `api`（公开 `handle.focusPane`） | pane | `none` | `emitCommand:false`，仅聚焦 DOM |
| `api`（公开 `handle.activate`） | pane/pipe | 默认 `none` | 默认 emit；由调用者显式指定 camera |

- 这样避免了之前在 pointer.ts / mount.ts 各处复制 `emit({focus-pane})` → `focusPane(...)` → `ensureVisible(...)` 的顺序差异，也让「哪条路径要动相机」变成显式参数；`onActivate` 的 `by` 为后续来源追踪/多输入路由留出统一入口。

**CSS token / 圆角**

`--layout-gap` `--layout-padding` `--layout-scroll-padding` `--layout-radius` `--layout-transition` `--layout-header-size`
`--layout-font-family` `--layout-font-size` `--layout-font-size-sm` `--layout-font-size-xs`
`--layout-control-size` `--layout-ui-gap` `--layout-camera-duration` `--layout-camera-easing`
`--layout-fg` `--layout-accent` `--layout-bg` `--layout-layer-bg` `--layout-pipe-bg` `--layout-pane-bg`
`--layout-pane-border`（pane 四边 1px 框用 inset box-shadow 绘制，不占几何尺寸） `--layout-pane-header-bg` `--layout-pane-header-fg`
`--layout-tab-bg` `--layout-tab-active`（组 strip 的激活色；组色走 `pipe.color` → `--group-color`）
`--layout-settings-tab-active-bg`（设置 tab 激活时的不透明背景）
全局唯一 tabs 栏默认组色内部 token：`--_nl-group-l` / `--_nl-group-c`（按主题）与每组内联 `--nl-group-hue`（由稳定 `pipe.id` 生成，0–360），显式 `pipe.color` 写成内联 `--nl-group-color` 覆盖
`--layout-min-pane-width` `--layout-min-pane-height` `--layout-min-pipe-size`
`--layout-max-pipe-size` `--layout-collapsed-width`

主题 token 可在主题选择器内覆盖（例如 `.nl-root[data-theme="warm"]`），三套主题分别设置 `--layout-bg/fg/pipe-bg/
pane-bg/pane-border/pane-header-bg/pane-header-fg/tab-bg/tab-active/settings-tab-active-bg/accent` 等。

**圆角矩形（单一 CSS 变量 token）**

`--layout-radius` 是唯一圆角 token，pipe / pane / strip / tab / 控件 / 设置行 / 占满目标 / ghost 全部使用它；
不再提供按部件拆分的别名（避免不同圆角重叠套用）。

```css
/* 例：全布局统一 16px 圆角 */
.nl-root {
  --layout-radius: 16px;
  --layout-settings-tab-active-bg: oklch(0.36 0.06 255);
}
```

**edge / resize 高亮（默认隐藏 edge；节点本地 CSS 绘制）**

`--layout-splitter-opacity`（默认 `0`；设 `0.55` 或 `data-splitters="visible"` 显示视觉条）
`--layout-splitter-color` `--layout-splitter-active-color`
`--layout-active-border-width`（激活 pane 粗外 border 宽度，默认 `3px`）
`--layout-edge-hit-size`（边缘/对角拖拽命中厚度，默认 `calc(var(--layout-control-size) * .65)`，随 density 自动缩放）
`--layout-resize-border-color`（节点本地 peer 虚线框 / fade 渐变颜色）
激活 pane 是 accent 粗外 border（`.nl-pane.is-active`）；悬停/拖动 edge 时临时用节点本地 `::after` 高亮替代表达：
peer 节点 `.is-edge-target.is-edge-peer`（圆角 2px 虚线框），active/调整侧 `.is-edge-target.is-edge-fade[data-edge-dir="left|right|up|down"]`
（同一圆角虚线 primitive + 方向 mask 渐变）；resize 配对用 `.is-edge-pair` + `data-edge-side` 连接成一个外框虚线 bbox。
`.nl-resize-bbox` / `.nl-resize-fade` / `.nl-fade-line` 已移除。
条带边通过 `.nl-pipe[data-strip-position="bottom|top|left|right"]` 切换布局/圆角/边框。

```css
/* 示例：显示 edge 条 + 更亮的 resize 虚线色 */
.nl-root {
  --layout-splitter-opacity: .55;
  --layout-resize-border-color: oklch(0.78 0.12 240);
  --layout-active-border-width: 3px;
}
```

挂载时也可以 `mountLayout(el, { doc, showSplitters: true, ... })`，之后用
`handle.setShowSplitters(true/false)` 动态切换；不想用视觉条时保留默认即可，碰撞箱和 pane
高亮仍然完整工作。所有样式都可用 `.nl-pane.is-active`、`.nl-pane/.nl-pipe.is-edge-target`、
`.is-edge-peer` / `.is-edge-fade[data-edge-dir]` 与上述 `--layout-*` 变量（含 `--layout-radius`）覆盖，无需改库源码。

设置面板、root strip、全屏等可用 class 覆盖：`.nl-pipe-settings` / `.nl-pipe-settings-embed` /
`.nl-pipe-settings-pipe` / `.nl-settings-inner-wrap` / `.nl-settings-width-handle` / `.nl-pipe-settings-row` /
`.nl-pipe-settings-actions` / `.nl-pipe.is-settings-open` / `.nl-root.is-fill-active` /
`.is-fill-target` / `.is-fill-ancestor`。
三指滚动与中键关闭都用原生 Pointer/Touch/Mouse 事件实现，**不引入第三方手势库**（保持 core 零依赖、
dom 仅依赖原生能力；三指只需跟踪 `touches.length === 3` 与平均位移）。

分组颜色来自 `Pipe.color`（写进 `--group-color`）；`"blue"` 这类纯词会变成
`var(--blue-color, blue)`，方便宿主用主题变量覆盖。

## 交互设计思路（与 niri 的异同）

本库是 **DOM / 嵌入式布局库**，不是窗口管理器；"niri" 是致敬 niri 滚动平铺模型的名字。设计目标是让
一个网页/IDE Webview/终端里的面板树，拥有 niri 式的空间直觉，同时适配浏览器里的标签组、指针/触屏和宿主主题。

### 核心设计原则

1. **几何是唯一真相**：`computeGeometry(LayoutDoc, options, measurement, overrides)` 是纯函数，DOM 只把
   `x/y/width/height` 写成 transform / 尺寸；唯一从 DOM 读回的是 pane 内容高度（`"fit"`）。拖拽预览、
   scroll offset、Full/Web/Screen、Expand、settings、theme 都是 runtime state，不进 `LayoutDoc`。
2. **树结构表达一切**：`Layer (z 栈) → Pipe (flowAxis + 子节点) → Pane`。Pipe 同时是**标签组**和
   **滚动隧道**：底部 strip 是它的 tab 栏，里面第一个固定 tab 是 `pipeName` 设置 tab，后面是成员 chips
   和固定 `+`。多个组在同一列就用嵌套 pipe，没有单独的 tabs 节点。
3. **两种流动语义**：默认 `flow:"scroll"` 按 `size` 排布/原生滚动；`flow:"tabs"` 只呈现当前 tab 填满
   可用区域（扣掉每一层 strip），其他 tab 保留 DOM 但隐藏、由 strip 切换。`size` 的 `"fill"` 只在
   scroll 模式中做等分，不改变流动模式。
4. **操作按时间/位移分层**（避免误触）：
   - pane 头栏/整块拖拽：4px 阈值才进入 drag，pointerup 才提交命令；`Esc` / `pointercancel` 回滚；
   - edge：第一次点击只激活 edge，再次点击同一激活 edge 才切 `extend`/`resize`；任何移动（≥2px）取消
     点击判定，拖动按当前模式 resize（未激活 edge 的拖拽不会切模式）；长按 ≥500ms 且不移动、**松手时**才切
     `flow: scroll ↔ tabs`（按住再拖动自动取消长按，按 resize 处理）；edge 视觉默认隐藏，靠 bbox 高亮
     （extend=前一个节点，resize=两个相邻节点合围的圆角 bbox）表达可用性；
   - strip chip：鼠标点击切 tab / 4px 拖动重排；触屏 tap = 切 tab、横滑 = 滚 strip、长按 ~320ms = 拖拽；
   - 中键点击子 chip 关闭 tab（设置 tab 不可关）；滚轮划过 `pipeName` 循环切换 tab；三指触控滚 root。
5. **聚焦不抢相机**：点击部分可见的 pane 只聚焦，不自动 `scrollIntoView`（避免大 pane 每次点击在
   top/bottom 对齐间横跳）；需要滚动可见时由 strip 芯片点击 / 键盘导航显式调用 `ensureVisible`。
   root strip 位于 root scroller 之外，横向滚动时保持固定。
6. **尺寸动作分层**：拖 edge 调整槽位；设置面板里把“占满/组合”拆成语义明确的一组：
   - **Full niri**：通过合成 geometry + `position:fixed` 占满 `.nl-root` 区域（不盖住宿主工具栏）；
   - **Web fill**：占满当前浏览器视口（`innerWidth × innerHeight`）；
   - **Screen**：调用原生 Fullscreen API 并让目标填满全屏后的 root；
   - **Expand**：不改文档的纯几何临时拉大 —— 沿 root→目标路径 + 目标子树递归把子节点设为父级可用
     流动长度的 100%（每层扣自己的 strip），路径外分支保持原尺寸、保留滚动位置；`Esc`/再点收起；
   - **Ungroup**：`dissolve-pipe` 纯命令，把 pipe 的子节点提升到父级槽位（可撤销）。
7. **键盘与触屏等价**：`Alt` 作为 niri `Mod`（Super）的 Web/TUI 适配：`Alt+HJKL/Arrows` 几何导航、
   `Alt+Shift+HJKL/Arrows` 移动 pane、`Alt+Ctrl+H/L` 移动 pipe、`Alt+-/=` 调整尺寸、`Alt+Z/Alt+Shift+Z` 撤销重做、
   `Alt+T/Q` 等动作；TUI 解析 ESC 前缀/CSI modifier 序列并使用同一 keymap 表（`packages/demo/test/term.test.ts` 校验 parity）；触屏手势和鼠标同语义（无第三方拖拽库）。
   尊重 `prefers-reduced-motion`，交互目标带 ARIA role / roving focus。根布局 `.nl-root` 使用 `overflow: clip`（不成为滚动容器），空布局时隐藏层 transform 不会让整页/布局可滚动；设置面板内嵌 pipe 复用 `pipe-body[data-flow=y]` 原生滚动。
8. **UI 主题、密度与圆角可主题化**：三套主题（夜间 OLED 纯黑 / 日间水墨纯白 / 淡黄护眼）+ 默认自动日夜切换；
   密度预设统一控制文字/间距/控件（默认控件 32px，触屏 44px），单变量可独立覆盖；圆角、边框、header、tab
   等全部通过 `--layout-*` CSS 变量覆盖，圆角统一 `--layout-radius`，不写死颜色/圆角。
9. **行为也能继承，动画可关**：`flow` / `gap` / `stripPosition` / `maxLength` / `newPaneType` 沿 pipe 树解析（显式覆盖，`null` 对前四项回退默认、对 maxLength 为无限制），`resizeMode` / `titleDoubleClick` 为全局文档属性不继承，
   解析结果缓存在不可变文档的 WeakMap 里，不需要引入 signal 运行时；默认开启可配置曲线的相机动画，
   可一键关闭或由 prefers-reduced-motion 自动关闭。

### 与 niri 的相同点

| 维度 | 相同/相近的设计 |
| --- | --- |
| 滚动平铺模型 | 横向 root 管道放置竖向 column pipe，列沿 x 轴依次排布、默认约 50% 可见宽度，超出后**原生横向滚动**；列内子节点沿 y 轴堆叠，尊重各自尺寸并纵向滚动。 |
| 几何导航 | 方向键按几何位置找最近 pane（可跨嵌套组），焦点移动与视觉邻接一致；支持把 pane 移入相邻列/pipe、调整槽位尺寸。 |
| 布局直觉 | 窗口不会互相覆盖（非浮动/非 dock），空间不足时保持布局并滚动；`flow`/`size` 显式描述槽位如何占用可见长度，而不是绝对定位。 |
| 占满/放大 | 提供“占满可见区域”的动作（Full niri / Web fill / Screen），以及不破坏文档状态的临时拉大（Expand）；root 可请求原生全屏。 |
| 焦点与滚动独立 | scroll offset 是 runtime 状态，不改变文档几何；调整尺寸/切 tab/聚焦不会随意重置滚动位置（点击 pane 不自动滚动）。 |

### 与 niri 的不同点

| 维度 | 本库的选择 | 与 niri 的差异 |
| --- | --- | --- |
| 产品边界 | 只做浏览器/宿主容器内的布局树、弹出 surface 与交互适配，不实现 Wayland 合成器、屏幕输出、窗口协议、overview、workspace 切换、窗口规则。 | niri 是完整的 Wayland 合成器/窗口管理器；本库不管理真实窗口、多显示器或输入设备。 |
| 基本单元 | Pipe 既是**标签组**又是滚动隧道；`flow:"tabs"` 时只显示一个当前 tab，其余隐藏在 strip 后可切换；单成员普通 pipe 隐藏 strip 保持纯粹 pane 外观。 | niri 的列是窗口栈（同一列窗口可同时可见/按规则滚动），没有一等公民的 tab strip / pipe settings / tabs 模式。 |
| 嵌套与轴 | 任意 pipe 可嵌套 pipe，`flowAxis` 每层可不同（x/y 混合树）；组是结构性的，空/单成员也可以保留容器。 | niri 的层级更扁平：横向滚动列 + 列内垂直窗口布局，不支持任意正交嵌套管道。 |
| 标签页交互 | Chrome 式 chip 拖拽重排/加入/脱离、触屏长按拖拽、中键关闭、滚轮过 `pipeName` 切 tab、固定 `pipeName` 设置 tab（批量选择/Close selected/Close others/Close all/Rename/+ Pane）。 | niri 没有浏览器 tab 概念与 tab 设置面板。 |
| 布局尺寸原语 | `size: number \| "fit" \| "fill"`、`flow: "scroll" \| "tabs"`、全局 `resizeMode: "extend" \| "resize"`；`"fit"` 由内容高度测量回填（DOM 适配器负责）。 | niri 由窗口尺寸/用户拖拽/规则决定列宽，没有 fit 测量和 DOM 内容自适应语义。 |
| 边缘调整 | edge 默认不可见；普通点击无动作；长按松手直接切 `extend`（只改前一个）↔`resize`（前后总和不变）；双击切 `fit` ↔ `maxLength`；高亮用真实节点本地 CSS 圆角虚线与方向渐变。 | niri 有 compositor 边框/分隔条和窗口规则，交互/视觉由 compositor 控制；我们提供两套 resize 策略、长按防误触与可主题化 CSS 变量。 |
| 占满动作 | Full niri / Web fill / Screen / Expand / Ungroup 都在 Pipe 设置面板；`Full niri` 用合成几何只占满 `.nl-root`，`Web fill` 占浏览器视口，`Screen` 用 Fullscreen API；Expand 保持滚动与文档不变。 | niri 的全屏/最大化针对真实显示器上的窗口/列；没有 Web viewport vs layout root 的区分，也没有“纯几何 Expand + strip 扣减”的嵌套树传播。 |
| 层与弹出 | Layer 是 z 栈（宿主可设 opacity/filter/transform），可 detached 到 PiP / 新窗口 / 新标签；层间可叠放。 | niri 有 workspace/overview/多输出，不是同文档 z-stack layer；本库的 pop-out 是 DOM surface + BroadcastChannel。 |
| 其他 DOM 交互 | 三指触屏滚 root、中键关 tab、`prefers-reduced-motion`、`fit`/`fill` 约束、三套主题与圆角 CSS 变量、主题自动日夜切换。 | 这些属于浏览器/宿主适配与演示层，不是 compositor 功能。 |
| 主题 | 内置 night（OLED 纯黑）/ day（水墨纯白）/ warm（淡黄护眼），默认 auto 随 `prefers-color-scheme` 日夜切换。 | niri 的视觉主题由合成器/桌面主题或配置文件决定，不提供这三套 Web 主题。 |

### 主题与交互状态机小结

- **Pipe 状态机**：`flow = scroll`（默认，堆叠滚动）⇄ `tabs`（只显示当前 tab，strip 切换）；
  `settingsOpen` / `fillMode(niri|web|screen)` / `expandedPipe` /
  `settingsSelection` 都是 runtime-only，文档只保存 `LayoutDoc` 本身。
- **占满状态机**：`none → fill(niri|web, screen?) → none`；`Screen` 在 `fill(niri)` 上附加原生
  Fullscreen API，退出原生全屏或失败会回滚；Esc 退出 fill，再 Esc 收起 Expand / 关闭 settings。
- **主题状态机**：`auto`（按 `prefers-color-scheme` 解析为 day/night，媒体变化实时切换）或显式
  `day` / `night` / `warm`；宿主壳通过 `onThemeChange` 与 `handle.theme` 同步。

### 多指针 / Wayland multiseat：浏览器现状（调研）

浏览器目前**不支持**让多个真实鼠标设备同时在网页内容里产生独立指针/独立焦点（Wayland multiseat 的多 seat 鼠标事件无法通过标准 Web API 同时送到页面）：

- **Chromium**：在 W3C Pointer Events 官方 issue #343 的讨论中，Chrome 工程师明确说明 Chrome 在实现多 pointer 的兼容 mouse 事件时「最多 3 个 active pointer 同时存在，每个 `pointerType` 一个」；团队测过的每个 OS 在接多个鼠标时屏幕上仍然只有一个鼠标指针（Windows 只是记住每个鼠标各自的位置，但显示最后移动的那个）；因此兼容 mouse 的边界事件按「屏幕上单一指针」设计（<https://github.com/w3c/pointerevents/issues/343>，W3C 邮件归档 <https://lists.w3.org/Archives/Public/public-pointer-events/2020OctDec/0070.html>）。
- **Chrome 的多设备新特性不解决 multiseat 鼠标**：Chrome 128 新增 `PointerEvent.deviceProperties.uniqueId`（最初叫 `persistentDeviceId`）用于 **multi-pen inking**，只用来区分数位板上的多支笔，方便给不同笔分配颜色/笔形；它不提供多个鼠标 seat 或独立鼠标焦点语义（<https://developer.chrome.com/blog/new-in-chrome-128>，blink-dev Intent <https://groups.google.com/a/chromium.org/g/blink-dev/c/3eU-AHH8x4k>）。
- **Firefox / Gecko**：Bug 1967878（RESOLVED FIXED，Firefox 141 Branch）让 `PointerEventHandler` 按 `pointerId` 合成 `ePointerMove`，以支持多个**可悬停** pointer（如 pen 或 WebDriver 的合成多鼠标）——这是事件层的 per-pointerId 支持，不是 OS 级多鼠标 seat 的网页多焦点。Bug 1513769 同步的 WPT「Support multiple mouse pointers inputs」也来自 ChromeDriver 的测试输入，而不是桌面多鼠标。另一方面，Bug 2075886（Core::Widget: Gtk，已修复，Firefox 162 Branch）显示 Wayland 多 `wl_seat` 确实存在，但修复的是 Firefox 自身 GTK 拖拽要选对 seat 的 pointer；GTK 客户端默认只拿最近添加设备的单一 client pointer，网页里仍没有「每个 seat 一个独立鼠标/焦点」的 Web API（<https://bugzilla.mozilla.org/show_bug.cgi?id=1967878>、<https://bugzilla.mozilla.org/show_bug.cgi?id=2075886>、<https://bugzilla.mozilla.org/show_bug.cgi?id=1513769>）。
- **对本库的含义**：当前 DOM adapter 仍以「单一 active 层 + 单一 activePane + 一套 pointer/drag/resize 状态」为模型；`pointerId` 只在同一套指针流里区分 touch/pen/mouse。统一的 `activate(target, { by, camera })` 把激活入口与来源 `by` 收敛到一个地方，未来若宿主 shell（Wayland compositor 原生壳、WebView/Electron 原生桥、或未来浏览器 multi-pointer API）能注入多 seat 事件，可以按 seat 扩展 `by`/多 active 焦点与 pointer 状态；在那之前网页内容只能处理单鼠标指针。

### 模块体量与 tree shaking

当前仓库实测（`bun build --minify --target browser` 只导入单个入口）：

| 入口 | minified | gzip |
| --- | ---: | ---: |
| `@niri-layout/core` 仅 `computeGeometry`/`createLayout` | 11.3 KB | 3.8 KB |
| `@niri-layout/core` 全部导出 | 48.2 KB | 13.8 KB |
| `@niri-layout/dom` 仅 `mountLayout` | 105.0 KB | 29.9 KB |
| `@niri-layout/dom` 全部导出 | 119.5 KB | 34.0 KB |

`core` 的导出级 tree shaking 已经有效（geometry 子集比全量小约 77%）；`dom` 的瓶颈不在 barrel，而在 `mount.ts`（约 82 KB 源码）+ `pointer.ts`（约 65 KB 源码）+ 内嵌 `styles.ts` 字符串（约 30 KB）——`mountLayout` 单函数引用几乎所有渲染/管理/填充/拖拽代码，运行时选项（如 `interactive:false`）不会让 bundler 删掉分支。建议：

- 保持 ESM named exports + `"sideEffects": false`（已满足），避免模块顶层实例化/样式注入副作用；不要用 default 导出大对象。
- 已为 core/dom 增加 subpath exports（`@niri-layout/core/geometry|commands|validate|history|doc|navigate`、`@niri-layout/dom/mount|styles|pointer|surface|activation|easing|scroll|resize|dom`），宿主可深导入避免 barrel；构建时还可 `preserveModules`。可选大依赖已用独立包落地：`@niri-layout/shell-web`（零外部运行时依赖）+ `@niri-layout/shell-codemirror`（CodeMirror 6 peer + 动态 import）；未来 launcher / TUI 编辑器 / runtime bridge 仍按独立 package 拆，不放进 core/dom。
- `dom` 若要进一步变小，按**可选能力**拆入口/插件：如 `mountLayout` 核心渲染 vs `interactions`（拖拽/键盘）、`surface`（弹出）、内嵌 CSS（提供 `@niri-layout/dom/styles.css` 或可选注入入口），或提供无交互的 minimal mount；仅靠函数细化不够，因为 option 分支不是编译期常量。
- tree shaking 是**导出/模块可达性**而非函数内分支裁剪：函数颗粒度有影响在“是否被单一入口的可达图全部抓住”；把可选功能拆成独立导出/独立模块/动态 `import()`（确实需要按需加载时）才能自动移除。不要把状态实例建在模块顶层；用工厂/懒初始化。
- 参考：web.dev《Reduce JavaScript payloads with tree shaking》、Rollup/Webpack sideEffects 文档、Rich Harris《Tree-shaking versus dead code elimination》、HN 讨论（Tiny Treeshaker #27670859、esbuild #22335707）；可用 `agadoo` 验证库的 tree-shake 性。`code-graph` 索引了 46 文件/998 节点/3882 边（20 unresolved calls）；PageRank 热点是 `doc.ts` 查询函数、`mount.ts#render`、`resolvePipeTraits`，说明 core 查询是共享枢纽；分析器不建 import graph，做 tree-shaking 仍需 bundler 实测。

## 宿主集成

**图层**
- `Layer.style` 是宿主的展示层：`opacity`/`filter`/`transform` 直接写内联样式，库不解释。
- 只有 `activeLayerId` 那层可交互（其它层 `inert` + `pointer-events:none`）。
  切层 = `focus-layer`；淡入淡出 = `set-layer-style`；z 序 = `move-layer`。
- 每层有自己的 `activePaneId`，所以切层不会丢焦点。

**pane 内容与测量**
- `renderPane(pane, slot)` 每个 pane 元素只调用一次；切 tab / 关 pane / `destroy()` 时调用返回的清理函数。
- `"fit"` 依赖 `.nl-pane-content` 的自然高度：**不要让 slot 里的内容撑满父级**（不要 `height:100%`），
  否则测出来就是视口高度。需要内部滚动的内容自己加 `overflow:auto` 包一层。

**滚动**
- 每个 pipe（包括 root pipe）都在自己的 `.nl-pipe-body` 里滚动，strip 在 scroller 外固定；`.nl-layer` 只是 z 栈 frame。
  都用原生滚动，位置 runtime-only；`focusPane(id)` 只聚焦 DOM 不滚动，显式滚动用 `scrollToPane(id, align)`（点击 pane 内容不会移动父 pipe 的 camera）。
- 需要保存/恢复：`handle.scrollOffsets()` → 存储 → `update(doc)` 后 `handle.restoreScroll(...)`。
- `scrollToPane(id, align)` 会从最外层到最内层逐级滚动；`scrollPlanForNode(geometry, nodeId, align, current)` 同样适用于 pipe 分支。
- **居中**：`handle.centerActive()` 一次性居中（active pane 或指定节点），`handle.setCameraCenter("continuous")` / 设置面板 **Center follow** 持续跟随；嵌套 pipe 逐层生成各自滚动偏移即可，无需额外几何。

**`detached` 层**
- `layer.detached === true` 时主窗口不渲染该层（`geometry` 里仍在，宿主可据此取尺寸/焦点数据）。
- 宿主负责：弹出前设置可见 style、把主窗口 `focus-layer` 切到别的层；收回后恢复原 style。
- 恢复存档时若发现 `detached`,应主动 `set-layer-detached { detached: false }` 把层收回（窗口句柄不是持久状态）。

**CSP / VSCode webview**
- 默认注入 `<style>`；严格 CSP 二选一：`mountLayout(el, { styleNonce })`，或 `injectStyles:false` +
  把 `LAYOUT_STYLES` 打进自己的样式表。

**Svelte / React**
- 用 action/ref 挂容器，`LayoutDoc` 与命令留在你的 store；不要重渲染 `.nl-pipe`/`.nl-pane` 结构。

**终端 / worker / SSR**
- 只 import core：`computeGeometry` + 命令即可渲染任意表示（仓库内 `packages/demo/src/term.ts`）。TUI 现在用 `box.inner` / `box.stripRect` / `box.flowMode` / 四边 `stripPosition` 渲染，支持统一 Alt 快捷键、焦点/移动/移动 pipe、尺寸调整、flow/meta/strip 循环、添加/关闭 pane/pipe、图层切换/overlay、layers/help 覆盖层；`createTermSession` / `parseTerminalInput` 可 headless 测试（`packages/demo/test/term.test.ts` 覆盖 keymap parity、parser、undo 引用、四边条带、隐藏层等）。

## 性能

`bun run perf`（1440×900，Chromium，本机）——递归 pipe 布局，含 `"fit"` 测量与标签条：

| panes | root pipes | 纯几何 p50 | mount → 首帧 | 结构性 update p50 | 滚动 / 拖拽帧 p95 |
| --- | --- | --- | --- | --- | --- |
| 100 | 10 | 0.10ms | 6.5ms | 0.60ms | 16.7ms（60fps） |
| 500 | 22 | 0.20ms | 12.7ms | 1.70ms | 16.7ms（60fps） |
| 2000 | 45 | 0.60ms | 35.5ms | 9.00ms | 16.8ms（60fps） |

- 2000 pane / 45 个 pipe 仍然 60fps；**不做虚拟化**。优化入口是 `renderPane` 懒加载。
- 长栈（单个 pipe 子节点 > `maxSplitterChildren`，默认 12）不渲染逐间隙的 splitter DOM，
  用键盘或命令调整尺寸 —— 这是 2000-pane 压力下保持 60fps 的关键（每个间隙一个 DOM 会翻倍绘制量）。

## 当前 schema / 校验与修复

`LAYOUT_VERSION = "0.1.0"` 是当前且唯一的 schema；它直接读取 `@niri-layout/core/package.json` 的 `version`（仓库 workspace 包版本统一为 `0.1.0`，greenfield 阶段长期停留在此；字段不兼容时按 SemVer bump major）。净室开发，不保留旧版本迁移或兼容别名：

- 文档结构：`{ version: "0.1.0", layers, nodes, activeLayerId }`；每个 layer 的 root 是 Pipe；`Pane.paneType?: string` 是宿主自定义渲染类型（core 不解释；demo 用 `graph/code/iframe/shell/blank…` 而不是从标题前缀推断）；
  Pipe 必有非空 `label`（root 默认 `niri`，嵌套默认 `Group N`）；`flow` 只有 `"scroll" | "tabs"`，
  `resizeMode` 只有 `"extend" | "resize"`，`size` 支持 `number | "fit" | "fill"`。
- `validate(doc)` 给出结构化错误列表；`assertValid(doc)` 在信任边界抛错。
- `repair(input)` 对**当前 schema**做防御性重建（丢弃未知节点/悬挂引用/循环、去重 pane、重排 id 与 layer、
  修正 focus、补默认 pipeName），绝不抛错；`deserialize(text)` = `JSON.parse` + `validate` + `repair`
  并返回 `{ doc, errors }`。
- `serialize(doc)` 确定性输出（key 排序）；`clone(doc)` 深拷贝。
- 不再接受/迁移旧字段值：非法或不认识的字段由 `validate` 报告、`repair` 丢弃或重建为当前 schema。

## 明确不做

dockview / golden-layout 式的固定视口 + tab 工作区、浮动窗口、跨窗口拖出、通用窗口管理器、
图布局算法、跨窗口拖拽、多显示器窗口位置持久化、嵌套 pop-out。本库只负责
「图层 + 滚动 Pipe（= 标签组）+ 堆叠 pane」这类空间结构；弹出只做一层。

## 开发

本 README 只讲**怎么用**。仓库结构、开发命令、包边界、不变量与实现坑见 [`AGENTS.md`](./AGENTS.md)；
需求与里程碑见 [`TODO.md`](./TODO.md)。
