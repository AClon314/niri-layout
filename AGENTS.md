# niri-layout — 开发指南（AGENTS.md）

本文件讲**开发这个库**：结构、命令、边界、不变量、测试与踩过的坑。
**怎么使用**（模型、API、CSS 变量、集成）见 [`README.md`](./README.md)；需求与里程碑见 [`TODO.md`](./TODO.md)。

## 模型速记（改代码前先对齐）

```text
Layer (z 栈, 每层一个 root Pipe, 自己的 activePaneId + host style + detached?)
  └─ Pipe { flowAxis, children, size?, flow?, label?, color?, gap?, stripPosition?, maxLength?, newPaneType? }   ← Pipe 同时是 TabGroup 和隧道
       ↑ flow / gap / stripPosition / maxLength / newPaneType 省略=继承父 pipe；显式覆盖；null=重置默认（maxLength null=无限制；newPaneType 默认 "shell"）；resolvePipeTraits 缓存解析结果
LayoutDoc { version, resizeMode?: "extend"|"resize", titleDoubleClick?: "niri"|"web"|"screen", singleTabsBar?: boolean, doubleClickInterval?: number, longPressDuration?: number, layers, nodes, activeLayerId }   ← 全局属性不继承
       ├─ Pipe (嵌套 = 另一个标签组)
       └─ Pane { title?, size? }                                  ← 叶子 / 组员, 标题在底栏
```

- **一个 Pipe 就是一个 TabGroup**：`label`（`pipeName`）/`color` 是组身份，子节点是组员（`flow:"scroll"` 沿 `flowAxis` 堆叠/滚动；`flow:"tabs"` 只显示当前 tab，其他隐藏可通过 strip 切换）。
  多个组 = 嵌套 pipe，**没有 Tabs 节点**。
- **每个 pipe 都有 `pipeName`**：**layer root 缺省为 `niri`**（`nextRootPipeLabel(nodes)`，多层为
  `niri 2`…）；嵌套 pipe 缺省为唯一/确定性的 `Group N`（`nextPipeLabel(nodes)`）；
  `set-pipe-meta { label: null }` 重置为对应默认名（root → `niri`）。`validate` 要求每个 pipe 的
  `label` 是非空字符串。可继承字段是 `flow` / `gap` / `stripPosition` / `maxLength` / `defaultLength` / `minLength` / `newPaneType`：省略=继承父 pipe，显式=覆盖，
  `null` 对 flow/gap/stripPosition 重置回默认（`scroll` / 根布局 gap / `bottom`），对 `newPaneType` 重置默认 `"shell"`，
  对 `maxLength` 则是**无限制**状态（不再使用 `"none"` 或空串；默认 `"100%"`，显式 `"100%"` 可重置回默认上限）。
  `maxLength` 是沿父 pipe `flowAxis` 的 CSS 长度上限（`100%`=父可见内容长度（扣除 strip/scroll padding），支持 `100cqmin/100cqmax/px/%` 与 `100vw/100vh/vmin/vmax`（解析保持兼容））；`defaultLength` 是子节点省略 `size` 时的默认 flow 轴长度（CSS 长度 / `"fit"` / `"fill"`，root niri 默认 `"50%"`，纵向 pipe 自动默认 `"fit"`；显式 `size` 优先）；`minLength` 是子节点 flow 轴最小长度硬限制（CSS 长度 / `null` 不限制最小，root 默认 `null`）；显式与默认长度都会被 `minLength`/`maxLength` 硬夹取（min 优先）。
  `newPaneType` 是宿主 `paneType` 字符串（默认 `"shell"`；空串非法、用 null 重置），驱动所有默认新建 tab/pane 的调用方。
  `resizeMode` / `titleDoubleClick` / `singleTabsBar` / `doubleClickInterval` / `longPressDuration` 不是 pipe trait：它们是 `LayoutDoc` 顶层全局属性（默认 `"extend"` / `"niri"`；
  命令 `set-resize-mode` / `set-title-double-click`），不继承、不存节点。`stripPosition` 取
  `"bottom" | "top" | "left" | "right"`，与 `flowAxis` 正交。净室开发：无旧 schema 迁移/兼容别名，当前 `LAYOUT_VERSION="0.1.0"`（直接读取 `packages/core/package.json` 的 `version`，workspace 包版本统一 0.1.0；不兼容字段按 SemVer bump major）。`label` 在 DOM 里是 `.nl-pipe-strip-label.is-settings-tab`（固定设置 tab，
  不可关闭），点击打开 `.nl-pipe-settings` 并额外回调 `onPipeLabelClick`；面板 Rename 走 `onPipeRenameRequest`。
  `pipeName` 与 pane 标题都保留原始大小写（不要在 CSS 强制 uppercase；`.nl-pane-header` 只可保留 tail 等辅助文字大写）。
- Strip：`pipeHasStrip(pipe, isRoot)`：非 root 在 `children.length > 1` 时为 true；**横向 root
  （`isRoot && flowAxis === "x"`）永远为 true**（0/1 个子节点也显示，settings tab/`+` 是启动入口）；
  竖向 root 不显示。单成员普通 pipe（即使带 label/color）不显示 strip——只是普通列/pane；父级 strip 中它的 chip 显示唯一成员的 title（递归到 pane title），但 `pipeName` 仍保存在 doc 中，加入第二个成员后自动恢复显示。
  条带边由 `stripPosition` 决定（bottom/top 扣高度，left/right 扣宽度），几何统一给出 `NodeBox.inner` /
  `stripRect` / `stripWidth` / `stripHeight`；子节点、splitter、drop indicator、scroll plan 都基于 `inner`。
  Strip DOM = `[.nl-pipe-strip-tabs 滚动轨道（横向或纵向；首项 .nl-pipe-strip-label.is-settings-tab sticky + 子 chips）]
  [.nl-pipe-strip-add 固定 +]`；`+` 绝不能放进滚动容器里；`.nl-pipe[data-strip-position]` 切换 flex 方向/order。设置 tab 是 runtime UI：点击打开
  `.nl-pipe-settings`（`.nl-pipe.is-settings-open` 隐藏 body，面板在 pipe 内、不进 doc），支持勾选批量关闭/
  Open/Close selected/Close others/Close all/Rename/+ Pane，以及 actions 行：Full niri / Web fill / Screen /
  Expand / Center / Center follow / Ungroup / Strip `<select>`；设置 tab 不可关闭；激活时用不透明 `--layout-settings-tab-active-bg`（覆盖滚动 chips）。
  设置面板内容是受保护的舞台 pipe（`.nl-pipe-settings-embed`）包住居中的内嵌竖向多 pane pipe（`.nl-pipe-settings-pipe`，默认固定 720px 阅读宽并受 root `maxLength` 上限约束——窄屏自动铺满；用 `.nl-settings-width-handle` 左右边缘调整并保持居中，双击恢复 720px；`data-flow-mode="scroll"`，复用 `.nl-pipe` / `.nl-pipe-body[data-flow="y"]` 原生滚动 / `.nl-pipe-track` / `.nl-pipe-strip`）：root 分区是 `tabs` / `fields` / `keys` / `import json`（非 root 无 `fields`），各是一个受保护的 `.nl-pane.nl-settings-pane`（默认 fit-content 高度，含 pane header；隐藏 pane 保留 DOM），**根 niri root 才有 keys/import 等宿主 tabs；非 root pipe 只有 `tabs` + `fields`，条带尾部追加“根设置”超链接**。`fields` 用原生 `<form>` 按 `<fieldset>` 分为 identity（label/color，无继承链）、Global（resizeMode + titleDoubleClick + singleTabsBar，仅 root 显示，文档级不继承；singleTabsBar=true 时只有 root pipe 显示 strip，嵌套 group 的 strip 在 geometry 中隐藏，type 标签通过 settings tabs tree 管理）与 Inherited traits（flow/gap/stripPosition/maxLength/defaultLength/minLength/newPaneType + datalist；非 root 留空 = 继承父级：input placeholder 与 select 首项为 `继承:<父级计算值>`，清空发 `inherit:true` 删除显式字段；root maxLength 留空 = null 无限制、defaultLength 留空 = 默认 50%、minLength 留空 = null 不限制最小）；`pipeSettingsTabs` 宿主钩子追加 tabs；内嵌 tab/pane 头栏 reorder 共用文档 title/chip 的 4px 阈值 + 主题化 `.nl-drag-ghost`，拖出内层 pipe 取消。
  `settingsPipeId` / `settingsActiveTab` 是 runtime 状态，不要写进 `LayoutDoc`；内嵌 pipe 为 `data-protected="true"`，
  无 doc `data-node-id`，tabs 无 `data-pipe-id`/`data-child-id`，pointer 禁止拖动/作为 drop target，命令不可解散它；
  真实 doc 增删仍作用于底层 pipe。宿主扩展用 `renderPipeSettingsActions` 往 actions 行加按钮、用 `pipeSettingsTabs`
  加设置 tabs（cleanup 在面板关闭/重绘时调用）；`pipeName` 显示保留原始大小写（不要在 CSS 强制 uppercase）。
- 沿 `flowAxis` 排布、交叉轴铺满；`size: number | "fit" | "fill"`（`fill` 平分剩余）；
  `flow` 只有 `"scroll"`（默认）和 `"tabs"`：`tabs` 只呈现包含 layer activePane 的子节点（否则第一个），
  其余子节点保留 DOM 但隐藏（`.is-tab-hidden`），几何用 `hidden:true` 零尺寸占位 box，
  `LayerGeometry.panes` 只含可见 pane。`flow` 只接受 `"scroll" | "tabs" | null`（null=重置默认）。
  `gap` 是 `number | null`，`stripPosition` 接受 `"bottom" | "top" | "left" | "right" | null`（见继承规则）；
  `maxLength` 是 CSS 长度或 `null`（无限制），`newPaneType` 是非空字符串或 `null`（重置 `"shell"`）。`resizeMode` / `titleDoubleClick` 不在 Pipe 上，见顶层全局字段。
  **省略 `size` 的默认值**：父 Pipe 沿 x → 约 50% 可见长度（`(innerFlow-gap)/2`，两列+gap 铺满，更多列滚动）；
  父 Pipe 沿 y → `"fit"`（尊重子元素高度）。这就是「横向 root 里的竖向子 pipe 默认 50% 宽」的来源。
  **交叉轴 `crossSize`**：`Pane`/`Pipe` 可选 `crossSize: Size | CSS length`（省略与显式均可）；父 Pipe 沿 x 时省略默认 `100cqmin`（相对父 pipe 可见 inner 盒，横向 root 通常=满高，竖屏取较小边），父 Pipe 沿 y 时省略默认 `"fill"`。非 flowAxis 不再强制拉伸满；值 clamp 到父交叉轴长度与节点最小值之间。四个角点拖拽在找不到该轴祖先 pipe 时调整节点自身 `crossSize`（`resize-nodes` 条目可带 `crossSize`，同 node 可同时带 `size`/`crossSize` 单步 undo）；Resize preview 同时支持 `size`/`crossSize`。交叉轴移动/包装清除旧 `crossSize`，跨轴 Ungroup 传播 pipe 的 `size` + `crossSize`。
- `"fit"` = 内容自适应（pane 靠 DOM 测量回填，pipe 靠子节点累加）。
- 几何不含滚动偏移；滚动是 DOM 原生行为，按 pipe 独立（每个 pipe 包括 root 都在 `.nl-pipe-body` 滚；
  `.nl-layer` 是固定视口 frame；strip 在 `.nl-pipe-body` 外所以保持 fixed）。
- 弹出是 runtime 概念（`Surface`）：`layer.detached` 是唯一进 doc 的标记。
- 全局 `LayoutDoc.resizeMode`：默认 `extend`（拖边只改前一个子节点）；`resize` 同时改前后两个兄弟、总和不变；所有 pipe 的 splitter 共享该文档级模式。
  每个 pipe 的最后一个可见子节点也有沿 `flowAxis` 的尾边（`data-trailing="true"`，拖它调整该末尾节点），
  尾边永远是 extend-only，不能长按/双击切换 resizeMode。
- edge 视觉默认隐藏（`--layout-splitter-opacity: 0`），碰撞箱始终存在；普通单击无动作（不再有 `.is-edge-armed` /
  两段式点击）；**长按松手**直接切 `extend ↔ resize`，无需先激活；按住后拖动按 resize 提交。
  **双击 edge** 在 `fit` 与 `maxLength` 间切换（`null`/无限制回退 100% 父可见长度）。
  **双击标题栏/pane title/strip label/chip** 执行全局 `LayoutDoc.titleDoubleClick`（`niri` 默认 Full niri，root pipe 标题回退原生全屏；`web` Web 铺满；`screen` 非 root 调 `activateScreenFill`、root 只 request native fullscreen）；标题槽内交互控件双击不触发。
  激活 pane 是 accent 粗外 border（`.nl-pane.is-active`），**始终显示**（调整大小/edge 高亮时也不再隐藏）；
  edge 悬停/拖动时在真实节点本地 CSS `::after` 叠加：对侧 `.is-edge-target.is-edge-peer` 圆角 2px dashed，active/调整侧
  `.is-edge-target.is-edge-fade[data-edge-dir]` 同一圆角虚线 + 方向 mask 渐变；含 active pane 的节点按被拖边缘方向
  （trailing 节点 right/down，resize next 节点 left/up），不按 active pane 与其中心相对位置；无 `.nl-resize-bbox` /
  `.nl-resize-fade` 覆盖层；拖拽/调整期间关闭 transform transition。不要退回旧 `.is-resize-before/after`。
- **激活态 vs resize 高亮必须可区分**：正常 active = 粗实线 accent 外 border；edge 激活期间由节点本地圆角虚线（peer）
  与方向渐变虚线（active/调整侧）替代实线 border；所有圆角统一走 `--layout-radius`。drop target 背景只涂 `.nl-pipe-body`，绝不涂外层 pipe 盒（外层含 strip，
  会超出滚动范围）。
- 长按 edge **松手时判定**：按住 ≥`splitterLongPressMs` 且期间 `moved === false` 直接在 pointerup 切
  `extend ↔ resize`（无需预激活）；按下后等一会儿再拖动会取消长按并按 resize 提交（`moved` 越过阈值即永久取消长按）。
  双击 edge 切 `fit` ↔ `maxLength`（`null`/无限制回退 100%）。
- Fill 是 runtime 状态：`fillNodeId`/`fillMode("niri"|"web")`/`fillScreen`；用合成 doc（横向 root wrapper +
  目标固定 viewport 尺寸）重新算目标子树几何后二次 `renderNode`；目标 DOM 位置不变、CSS fixed 铺满
  **`.nl-root` 区域（niri）** 或 **浏览器视口（web）**；`Screen` 追加 `container.requestFullscreen()`。
  双击 pane header / strip 标题/设置 tab / chip 默认触发 Full niri；root pipe 设置 tab 双击走原生全屏；
  `Esc` 退出。状态不进 `LayoutDoc`。
- Expand 是单目标 runtime 状态 `expandedPipeId`：`planPipeExpand(doc, targetId, options)` 纯函数按
  root→target 路径 + target 子树递归计算每层 100% 流动尺寸（每层扣自己的 stripHeight）；`computeGeometry`
  第 4 参 `{ sizes }` 精确覆盖并绕过 min/max clamp；不改 doc、保 scroll、目标删除自动清理；`Esc` 收起。
- `dissolve-pipe` 是纯命令（可 undo）：非 root pipe 的子节点提升到父 pipe 原槽位，保留各自 metadata/size；
  空父链按 `keepEmptyPipes` 清理；root 校验拒绝。
- 主题是 runtime/UI 状态：`mountLayout` option `theme: "auto" | "night" | "day" | "warm"` 默认 `auto`，
  `prefers-color-scheme` 解析 `night`（OLED 纯黑）/`day`（水墨纯白），支持 `warm`（淡黄护眼）；
  `handle.setTheme()` 改 `data-theme`，`onThemeChange` 通知宿主壳；库自带三套主题 CSS 变量，
  宿主可覆盖 `.nl-root[data-theme=...]` 或自定义变量。demo 壳用 `:root[data-theme]` 主题 token 同步。
- 密度 / DPI 是 runtime/UI 状态：`mountLayout` option `density: "auto" | "compact" | "default" | "touch"`
  默认 `auto`（coarse pointer → touch）；预设只改私有 `--_nl-density-*`，公开 `--layout-font-size*` /
  `--layout-control-size` / `--layout-ui-gap` / `--layout-gap` / `--layout-padding` / `--layout-scroll-padding` / `--layout-header-size`
  由它们派生，单独覆盖公开变量仍生效；`handle.setDensity()` 改 `data-density` 并重算几何（gap/padding/scrollPadding/header 被几何读取）。
  `--layout-scroll-padding`（默认 4px，DOM 读不到时 fallback 4；core `LayoutOptions.scrollPadding` 默认 0 保持纯几何测试）
  默认控件 32px（strip 34px），compact 26/28px，touch 44/46px。demo 壳另有自己的 `--ui-control` 等 token 同步。
- 相机滚动/transform 动画：默认开启；`cameraAnimation` / `cameraDuration` / `cameraEasing`（mount option）
  与 `handle.setCameraAnimation()` 覆盖 CSS `--layout-camera-duration` / `--layout-camera-easing`；
  曲线解析在 `packages/dom/src/easing.ts`（CSS easing 子集：linear / ease* / cubic-bezier / steps / linear()）。
  `applyScrollPlan` 用 rAF 补间并支持 `prefers-reduced-motion`；`data-camera-motion="off"` 关 transform transition；
  用户 `wheel`/`pointerdown`/`touchstart` 会打断相机动画。
- 视觉语言：active pane=accent 粗外 border；edge 激活时节点本地 CSS 圆角虚线（peer）/方向渐变（active 或调整侧），
  resize 相邻两节点用 `.is-edge-pair[data-edge-side]` 连成一个外框虚线 bbox（纯 CSS 延伸半 gap、去掉共享边、只留外侧圆角）；
  不再有 `.nl-resize-bbox`/`.nl-resize-fade` overlay；drop 目标只涂 `.nl-pipe-body`；X 二层 outer/inner 菱形
  data-zone/kind+语义色；条带位置 `data-strip-position`。完整审计与参考见 `UX.md`。
- 鼠标中键关闭子 tab 默认开启（`middleClickClose`），只关子 chip（pane→`remove-pane`，pipe→`remove-pipe`）；
  设置 tab 不可关闭。三指滚动默认开启（`threeFingerScroll`）：根节点 touchstart/touchmove 统计 3 指并滚动
  root 的 scroller（root 的 `.nl-pipe-body`，横向 root 滚 `.scrollLeft`），期间取消进行中的 pointer 手势；不引入第三方库。

## 仓库结构

```text
packages/core/src/
  doc.ts        模型 + createLayout（嵌套 input 扁平化）+ 树查询/路径 + 默认名（root niri / nested Group N）
  commands.ts   28 个命令 union（含 dissolve-pipe / group-panes / set-pipe-strip-position / scroll）+ 纯 reducer + validateCommand + bounds
  geometry.ts   递归布局、size 分配、stripPosition/inner/stripRect 预留、drop/scroll 命中、planPipeExpand /
                GeometryOverrides、解析后 pipe traits（NodeBox.flowMode/resizeMode/gap/stripPosition/inner）
  navigate.ts   几何焦点导航 + 树操作生成命令
  validate.ts   validate / repair（当前 schema 容错重建）/ serialize / deserialize / clone
  history.ts    undo/redo（保存文档引用；recordFocus）
  index.ts      公开入口
packages/core/test/          bun test + fast-check 不变量
packages/dom/src/
  activation.ts 统一激活原语类型（ActivateOptions / ActivationBy / ActivationCamera / ActivationEvent）
  mount.ts      mountLayout：层/pipe/pane 投影、fit 测量、splitter、pipe strip（四边位置）、density/theme/camera、activate、
                renderPaneTitle/Actions、renderStripChip、onAfterRender、getPaneParts/getPipeParts
  easing.ts     相机滚动用 CSS easing 解析器（无第三方依赖）
  surface.ts    openSurface / mountPopoutPage：layer / PiP / window / tab 统一弹出
  index.ts      公开入口
  pointer.ts    拖拽（label / whole-DOM 克隆预览；X 二层 outer/inner 菱形 + hoist）/ splitter 激活/调整与虚线/渐变高亮 / 纵向条带手势 / 键盘 / 焦点
  scroll.ts     边缘 auto-scroll（可同时作用于多层滚动容器）
  resize.ts     rAF scheduler + 单个 ResizeObserver
  styles.ts     LAYOUT_STYLES + ensureStyles
  dom.ts        小工具（el/translate/readVar/prefersReducedMotion…）
packages/demo/             验收现场，不发布
  index.html src/main.ts   浏览器 demo（code-graph / blender 双场景 + overlay）
  src/shortcuts.ts         全局快捷键注册/录制/冲突/localStorage（demo 原型，后续可抽包）
  src/keymap.ts            Web/TUI 共享默认键位（Alt ≈ niri Super；demo 动作 + 布局键位）
  src/i18n.ts              demo locale 存取 / 创建 @niri-layout/i18n 实例 / document lang 同步
  src/scenarios.ts         scenario registry（code-graph / blender seed）
  src/blenderScenario.ts   mock Blender 场景 seed + 面板 HTML（纯 core 类型 + SVG/CSS）
  src/extraPanes.ts        交互式 history list pane（JS shell 已抽到 @niri-layout/shell-web）
  src/layoutDoc.ts         code-graph 种子 + mock pane 内容 + ALL_PANE_KINDS 单一注册表（含 iframe）
  popout.html src/popout.ts  弹出窗口入口页（mountPopoutPage）
  src/term.ts              纯 core 终端适配器（ASCII / 交互 TUI；可 import 测试）
  test/term.test.ts        TUI parser/keymap parity/session/几何/CLI 测试（bun test）
  perf.html src/perf.ts    性能基线页
  e2e/*.spec.ts            Playwright（含 scenarios.spec.ts：双场景 / iframe 压测 / i18n / 默认快捷键）
packages/shell-web/src/     可选 Web JS shell 基础包（零外部运行时依赖）
  shell.ts / editor.ts / runner.ts / state.ts / styles.ts / types.ts
packages/shell-web/test/    bun test（runner/format/state/bridge）
packages/shell-codemirror/src/  可选 CodeMirror 6 适配层（唯一引用 @codemirror/* 的包）
  index.ts / completions.ts
packages/shell-codemirror/test/  bun test（completion source）
packages/i18n/              可选纯 JSON 国际化词典 + 零依赖 helper
  locales/en_US.json / zh_CN.json   纯数据词典（dom / shell / completions / demo）
  src/index.ts                       createI18n / interpolate / mergeCatalog / normalizeLocale
  test/                              词典 key/placeholder parity + helper 单测
```

## 命令

```bash
bun install
bun run typecheck   # 全仓 tsc strict（core/dom/demo/src + e2e + demo 根级 ts）
bun run test        # core + i18n + shell-web + shell-codemirror + demo/test（bun test）
bun run demo        # Vite dev :5173
bun run demo:build  # dist（index.html + perf.html）
bun run e2e         # Playwright（自动起 preview :4173）
bun run perf        # 性能基线 100/500/2000 pane
bun run term        # 终端渲染器（--interactive 进 TUI）
```

- 改完代码的最低门槛 `bun run typecheck && bun run test`；碰 DOM/交互必须再跑 `bun run e2e`。
- 脚本一律 `bun run <script>`（npm scripts + Bun 直跑 TS），**不写 `.sh`**，也不用 `.mjs`/`.py`。
- Playwright 浏览器缓存由 `packages/demo/chromium.ts` 按平台解析（`PLAYWRIGHT_CHROMIUM_EXECUTABLE` 可覆盖）。
- 没有 lint 工具链；CI 只跑 typecheck/test/build/e2e。

## 包边界

- `core`：零运行时依赖、零 DOM、无 `Date.now()/Math.random()` 参与状态（id 用 `nextId`）。
  必须能在 Node/Bun/Worker 跑；`bun test` 就是这条线。
- `dom`：只依赖 core + 内部零依赖 `@niri-layout/i18n`；只用原生能力（Pointer Events、`setPointerCapture`、`ResizeObserver`、rAF、
  原生滚动、CSS transform / 自定义属性）；不导出组件、不引框架；可选 `i18n?: LayoutI18n` 注入（默认 en_US）。
- `shell-web`：可选 shell 基础包，**零外部运行时依赖**（peer 仅类型 `@niri-layout/core` + 内部 workspace `@niri-layout/i18n`）；DOM 原生、
  内含 textarea fallback、`ShellEditorLoader` 注入点、`ShellHost`、`ShellStateStore`；不 import CodeMirror；可选 `i18n` 注入用于 UI/status/completion。
- `shell-codemirror`：可选叶子包，唯一允许引用 CodeMirror 6 的包；CodeMirror 模块必须放 **`peerDependencies`**
  （宿主共享唯一实例，避免重复 `@codemirror/state`/`view`/language facet 身份冲突），开发用 `devDependencies`
  仅用于本仓类型检查/测试；模块加载使用动态 `import()`，不要顶层实例化。
- `i18n`：纯 JSON 数据（`en_US` / `zh_CN`）+ 零依赖 helper；任何框架可直接消费 JSON，也可注入 `{ t(key, params), locale?, revision? }`；不引入任何 i18n 框架；稳定 id/命令/CSS/API/mock pane title 不翻译。
- `demo`：验收用，不发布；`src/term.ts` **只能 import core**（无头证明）；`keymap.ts` 是 Web/TUI 默认键位单一来源（TUI 内复制 `TERM_ACTION_KEYS` 并由 `demo/test/term.test.ts` 断言 parity）。

## 不变量（测试 & review 按这个查）

- `LayoutDoc` 全部可序列化：不放 DOM 节点/函数/Promise；滚动、拖拽、resize 预览、测量值都不进 doc。
- `applyCommand` 纯函数：非法/无变更返回**同一个引用**；`update(sameDoc)` 不触发渲染。
- 稳定 id；树无环、每层一个 root pipe、每个 pane 最多出现一次（`validate` 会报）。
- 几何唯一来源：DOM 只写 transform/尺寸，不自行推导位置；唯一允许从 DOM 读回的是 **pane 内容尺寸**
  （`"fit"` 语义所需，写入 `measurement` 再交给几何）。
- 高频路径合帧：pointermove 只更新 overlay / preview；命令在 `pointerup` 提交。
- 动画只动 transform / opacity，遵守 `prefers-reduced-motion`。
- 单个 `ResizeObserver`（`createSizeWatcher`）同时观察容器与所有 `.nl-pane-content`。
- 手势期间不移动持有 pointer capture 的节点（见坑 #2）。
- 非 active 层必须 `inert` + `pointer-events:none`，否则拖拽会命中下层。

## 实现要点与坑

1. **Pipe 的 containment 只能是 `layout`**。splitter 跨进 gap（`-6px`），`contain: paint` 会把
   命中与绘制一起裁掉，表现为「拖不动」。root pipe 例外：`contain: none` + `overflow: visible`。
2. **不要无脑重排 DOM 节点**：对持有 pointer capture 的元素 `insertBefore/appendChild` 会静默释放
   capture，gesture 被取消。渲染只移动「父节点确实不对」的节点。
3. **每个 pipe（包括 root）都在自己的 `.nl-pipe-body` 滚动**；`.nl-layer` 只是固定视口 frame，
   `.nl-layer-track` 尺寸 = viewport，不再有滚动条。这样 root strip 与 body 同级放在外面，横向滚动时
   tabs 栏不会跟着滚走（早期把 root 滚动放在 `.nl-layer` 上会让 root strip 变成内容的一部分）。
   `scrollPlanForPane` / `scrollOffsets` / pointer drag 都直接取 `scrollerOf(pipeId) = record.body`。
4. **fit 测量是回填不是布局**：`.nl-pane-content` 自然高度 → `measurement.panes[id]` → 几何重算。
   渲染时不要给 content 设 `height:100%`；测量变化 <0.5px 忽略，避免抖动。测量回填后**不要**再
   触发一次「结构性 update」，只 `render()`。**DOM 只回填 height**：content 是宽度铺满的 block，若把
   `rect.width` 也写回 `measurement`，pane 每帧按边框宽度缩小直到 `minPaneWidth`，表现为宽度慢慢收缩。
5. **底栏/条带**：pane 头栏固定在底部；pipe 的 strip 可位于 `bottom|top|left|right`（`Pipe.stripPosition`），
   strip 厚度从 pipe 盒子里扣掉得到 `NodeBox.inner`：**任何布局/splitter/indicator 计算都用 `box.inner` 和
   `inner.width/height`，不要再写 `height - stripHeight` 或假设 strip 在底部**。横向 root pipe 始终有 strip；
   竖向 root 无 strip；单成员非 root 无 strip。strip 的 flex order/圆角/边框随 `data-strip-position` 切换。
   `layoutTabs` / `Tabs` 节点已删除，别再引入。
6. **splitter 属于父 pipe 的 track**（不是 pipe 元素），否则 pipe 滚动时它不跟随内容。
   默认 `extend` 模式拖拽只改**前一个兄弟节点**的 `size`（`resize-node`）；`resize` 模式拖拽提交
   `resize-pair` 同时改前后两个兄弟并保持总和（预览用 `previewSizes` 多节点 override）。
   **普通点击 edge 无动作（不再有两段式点击激活/`.is-edge-armed`）**；**长按 edge**（`splitterLongPressMs`，默认 500ms）
   期间不移动、**松手时**直接提交全局 `set-resize-mode` 在 `extend` ↔ `resize` 间切换——不需要先激活 edge；
   按住后拖动取消长按并按 resize 提交；pointerdown 先等 `dragThreshold`（默认 4px）才 commit 预览，未移动的短按忽略。
   每个 pipe 的最后一个可见子节点都生成 `data-trailing="true"` 尾边（包括单成员 pipe 与 tabs 模式唯一可见 tab），
   `nextNodeId` 为 `null`、`mode` 强制为 `extend`；拖拽提交 `resize-node`，长按/双击都不切 `resizeMode`。
   **双击 edge** 切换被调整子节点的 `size`：`fit`（fit-content）↔ 解析后的父 pipe `maxLength` 数值（`null`/无限制回退
   100% 父可见长度；含 `scrollPadding` 修正）。
   **双击标题栏/pane title/条带 label 或 chip** 执行 `activateDefaultFill`，按全局 `resolveTitleDoubleClick(doc)`：`"niri"`（默认）非 root 切 Full niri、root pipe requestNativeFullscreen；`"web"` 切 Web fill；`"screen"` 非 root 调 `activateScreenFill`、root 只 requestNativeFullscreen；标题槽交互控件（`isInteractiveTarget`）不劫持。
   edge 默认只做碰撞箱（`::after` 透明）；**高亮全部是真实节点本地 CSS pseudo**（无 JS overlay divs / 坐标拷贝）：
   不含 active 的对侧节点 `.is-edge-target.is-edge-peer`（圆角 2px dashed），含 active/调整侧
   `.is-edge-target.is-edge-fade` + `data-edge-dir="left|right|up|down"`（同一圆角 dashed primitive + 方向 mask
   0–50% 透明→可见），fade 透明度固定 50%（`opacity:.5`）；`data-kind`/`data-axis` 不再挂在 overlay 上；root 有 `.is-edge-active`、`data-edge-mode`；
   拖拽/调整期间 `.nl-root.is-resizing` / `.is-dragging` 关闭 transform transition；`updateResize` 不再每帧创建/刷新 overlay。
   右下 width×height `.nl-pane-header-tail` 默认 `display:none`，仅在 `.nl-root.is-resizing` 时显示；header 设容器查询，窄 pane（`@container nl-pane-header (max-width:360px)`）调整时隐藏尾标，避免挤压标题/工具条。
   pipe 可改变 `maxLength`（`set-pipe-max-length`）；`PipeTraits`/`NodeBox` 都带解析后的 `maxLength`。
7. **拖拽命中用 `elementFromPoint`** 找最深的 `.nl-pipe`，再用 `dropIndexInPipe(geometry, pipeId,
   offset, draggedId)` 算插入点；`offset` 必须加回该 pipe 的 `scrollLeft/scrollTop`（元素矩形已经含滚动）。
8. **pane 拖拽 vs chip 拖拽**：pane 拖拽从 pane header（或整块，`dragSource:"pane"`）开始，pointerdown
   先 `focus-pane`；strip chip 拖拽在 `pointer.ts` 单独实现：鼠标 4px 阈值；触屏 pending 时横向滑动
   滚 `.nl-pipe-strip-tabs`（`touch-action:none` 自定义滚动），长按 `chipLongPressMs`（默认 320ms）才
   进 drag，轻点走 click。`+` 按钮走 click → `onAddPane`。chip drop 三类：目标 strip 按 chip 中线算
   index（`.nl-drop-line`）；pipe body 用 `dropIndexInPipe`（`.nl-drop-indicator`）；拖出 `.nl-root`
   外 → pane 走 `wrap-pane`（新 pipe 插在源 pipe 位置/之后），嵌套 pipe 走 `move-pipe` 到 layer root。
   滚轮监听把 strip 上的 `deltaY` 转横向滚动，`ctrlKey` 不拦截（留给 pinch-zoom）。
9. **层样式**：`Layer.style` 直接 `style.setProperty`，切换样式时要移除上一轮多余的 key。
10. **几何 viewport 用 `clientWidth/clientHeight`**：滚动条出现会改变可用高度；由 ResizeObserver 收敛。
11. **键盘守卫**：`input/textarea/select/button/a[href]/[contenteditable]/[data-no-drag]` 不劫持。
12. **`scroll` 命令是运行时命令**：reducer 原样返回 doc，别让它进 undo 栈。
13. **弹出（surface.ts）**：主窗口是唯一 source of truth；`window/tab` 用 `BroadcastChannel`（同源），
    消息序列 `hello→doc / doc / command / bye`；`pip` 同一 realm 直接 mount 第二份，**不搬 DOM**
    （搬 layer 元素会绕过 `.nl-root` 上的监听器与 CSS 作用域）。`layer.detached` 是唯一进 doc 的标记；
    失败（弹窗拦截 / 无 PiP API）不得留下 detached 层。
14. **触屏手势的隐式 pointer capture**：touch pointerdown 会在手指下的元素上隐式 capture；开始拖 pane
    时 `setPointerCapture(grabEl)` 会让旧元素触发 `lostpointercapture`——`onLostCapture` 必须比对
    `event.target === grabEl` 再取消，否则触屏拖 pane 一移动就被当成取消（踩过）。
15. **pop-out 文档缺主题/样式**：PiP 复制 `.nl-root` 的 `--layout-*` 与 body 主题 + 宿主 stylesheet；
    新窗口入口页自备样式。
16. **长栈 splitter 上限** `maxSplitterChildren`（12）：2000 pane/45 pipe 下它是 60fps 的关键；
    2000 pane 的滚动 p95 曾因逐间隙 DOM 从 16.7ms 掉到 33ms。改阈值前先跑 `bun run perf`。
17. **render 期间禁止同步读布局**：`syncStrip` 重建 strip 时不要读 `scrollWidth/clientWidth/offsetLeft`，
    也不要给新建的空 strip 赋 `tabs.scrollLeft = 0`（赋值也会逼浏览器算滚动范围 → 每个 pipe 一次
    同步 layout，2000 pane mount 从 35ms 变 180ms）。活跃 chip 的滚动可见用一帧 rAF 批处理
    （先读全部、再写全部）；`scrollLeft > 0` 才恢复。`pointer.ts` 的 rAF 循环同理：pointermove 不测量。
18. **move 会重挂 DOM 节点、浏览器会 blur 它**：`applyDoc` 里只要手势前焦点在布局内，
    render 后就要把焦点还给 active pane（否则 Ctrl+→ 之后的 Alt+→ 会失效）。
19. **drop 指示线的方向跟 pipe 的 flowAxis 一致**：`axis:"x"` 的切割是**竖线**（宽 3、高=pipe 高），
    `axis:"y"` 是横线；CSS 的 `[data-axis]` 规则别写反。
20. **点击 pane 不要自动滚动**：`pointerdown` 聚焦走 `host.focusPane(paneId, true, false)`，
    `applyDoc` 不自动 `ensureVisible`，`LayoutHandle.focusPane` 也不滚动（显式滚动用 `scrollToPane`）。
    否则部分可见的大 pane 每次点击都会在 top/bottom 对齐间横跳，也会打断子 DOM 的点击。
21. **三种占满别混**：`Full niri`（`fill-niri`）铺满 `.nl-root` 区域（用 `container.getBoundingClientRect()`
    写 `--nl-fill-left/top/width/height`，合成几何用容器尺寸）；`Web fill`（`fill-web`）铺满浏览器视口
    （`0/0/innerWidth/innerHeight`，合成几何用 `innerWidth/Height`）；`Screen` 在 Full niri 上追加
    `container.requestFullscreen()`，失败回滚、`fullscreenchange` 退出时清 overlay。API 为
    `toggleFill(nodeId, mode)` / `exitFill()` / `fill` getter（无兼容别名）；双击默认 `niri`。
22. **full niri 只中和祖先，不要让目标子树溢出**：早期对所有 `.nl-pipe`/`.nl-pipe-body` 强制
    `overflow: visible` 导致目标 body 内容穿过自己的 strip 并超出 root。现在只给目标祖先加
    `.is-fill-ancestor`（transform/contain/overflow 解除），目标自身 `overflow:hidden`、内部 body 保持正常
    `overflow:auto` 滚动；CSS 不能再用 blanket `.nl-pipe-body { overflow:visible !important }`。
23. **Expand 用纯尺寸计划，不要 DOM 推导**：`planPipeExpand` 只依赖 options + tree/pipeHasStrip，
    从 root 向下算每层 innerWidth/innerHeight（strip 每层扣一次），路径边与目标子树递归填满 100%；
    通过 `computeGeometry` 第4参 `{ sizes }` 作为 exact override，**绕过 min/max clamp**（demo maxPipeSize=1200
    而 viewport 可能更大，若走 doc size 会被夹住）。路径外兄弟保持原尺寸、scroll offsets 不动；
    该状态不进 doc/undo，目标消失或 Esc 清理。设置面板按钮移除后焦点会掉到 body，所以关闭面板做 view action
    前要把焦点还给 container（否则 Esc 收不到）。
24. **设置 tab 激活背景必须不透明**：sticky 设置 tab 会盖在滚动 chips 上，`--layout-tab-active` 是半透明的；
    激活 settings 专用 `--layout-settings-tab-active-bg`（三套主题都给出不透明混色），否则底层 chip 文字透出来。
25. **splitter 尺寸用 `box.inner`**：x 轴 splitter 高度用 `inner.height`，y 轴宽度用 `inner.width`；
   track 子节点/indicator/bbox 坐标也以 `inner.x/y` 为原点（left/top/right 条带都会偏移原点），否则会盖住 strip
   或错位。
26. **`syncStrip` 设置 tab 开关不重建 label DOM**：否则双击 pipeName 时两次 click 落在不同元素上，
    浏览器不派发 dblclick（全屏失效）；只切换 `.is-active`/aria 与 `.nl-pipe-settings`。
27. **圆角只用单一 token**：`--layout-radius` 统一 pipe/pane/strip/tab/control/settings-row/fill/root/ghost；
    已删除分部件 `--layout-*-radius` 别名（避免多套圆角重叠）；不要在样式里写死 `6px`/`5px` 等。
28. **`flow:"tabs"` 的 DOM 不能卸载隐藏 tab**：几何给非当前 tab 生成 `hidden:true` 的零尺寸 placeholder
    box（整棵子树递归），`renderPipe`/`renderPane` 遇到 `box.hidden` 仍创建并保留 DOM 记录，只加
    `.is-tab-hidden`（`display:none`）；隐藏 pane 取消 observe/measure，重新可见时清零 measuredWidth 再观察，
    保证同一个 pane 元素/content 状态跨 tab 切换保留。`syncSplitters` 只看可见 children，所以 tabs 只有一个
    可见子节点时生成 trailing edge（末尾子节点沿 flowAxis 的尾边；位置落在末尾 8px 命中带内，不额外撑大内容）；
    `LayerGeometry.panes` 过滤 hidden，方向导航不会跑到隐藏 tab。
29. **主题用 CSS 变量 + data-theme**：mount 把解析后的 `night|day|warm` 写 `.nl-root[data-theme]`；
    auto 监听 `matchMedia("(prefers-color-scheme: dark)")` 实时切换；宿主壳用 `onThemeChange` 同步自己的
    `:root[data-theme]`。demo CSS 不要写死颜色 token；改主题时同时检查 graph/代码对比度。
30. **净室纪律**：不保留旧 schema 迁移、旧字段别名（如 flow fill / resizeMode redistribute /
    Group 1 root 归一化 / toggleWebFullscreen）或兼容的 CSS 类；当前 schema 由 `repair` 容错重建。
31. **density 改变必须走几何重算**：`--layout-gap` / `--layout-padding` / `--layout-header-size` 被
    `measureOptions` 从 computed style 读取（CSS 变量经 `var(--_nl-density-*)` 派生也能 resolve）；
    `handle.setDensity()` 改完 `data-density` 后要 `render()`，否则 DOM transform 与几何不同步。
    新增几何相关尺寸也要进 density 预设/文档，保持 32px 默认控件与 44px 触摸控件。
32. **继承解析不要散落到 DOM**：可继承 traits `flow` / `gap` / `stripPosition` / `maxLength` / `newPaneType` 统一走 core 的
    `resolvePipeTraits(doc, pipeId)`（WeakMap per immutable doc 缓存；新 doc 自然失效）；全局属性走
    `resolveResizeMode(doc)`（`doc.resizeMode ?? "extend"`）与 `resolveTitleDoubleClick(doc)`（`doc.titleDoubleClick ?? "niri"`），
    几何给 `NodeBox` 写 `flowMode/gap/maxLength/stripPosition/newPaneType/inner/stripRect` 以及全局 `resizeMode`；
    pointer/mount 的 splitter、drop indicator、strip 方向、长按模式切换、标题双击都读几何或 resolver，别直接读 `pipe.flow`/`pipe.stripPosition` 或把 resizeMode/titleDoubleClick 当 pipe trait。
    ECMAScript 的 signal 草案/第三方运行时都不引入（core 零依赖 + doc 可序列化）。
33. **相机动画与输入抢占**：`applyScrollPlan(plan, animate)` 的 rAF 补间必须能被新的 plan 或用户
    `wheel`/`pointerdown`/`touchstart` 取消（`cancelCameraAnimation`）；`restoreScroll`/关闭动画/`destroy`
    也要取消；`prefers-reduced-motion` 强制 `enabled:false`。transform transition 用 `--layout-camera-easing`，
    关闭时用 `data-camera-motion="off"` 禁用；不要把滚动动画写进 core/scroll offsets（保持 runtime）。
34. **激活统一走 `activate(target, { by, camera, focusDom, emitCommand, closeSettings })`**：pointer/mount/settings
    不再各自拼 `emit(focus-pane) → focusPane → ensureVisible`。`target` 可为 Pane 或 Pipe（Pipe 用 layer 的
    activePane 若在子树内否则第一个 pane；返回 paneId）；顺序固定 closeSettings → emit → 用**更新后的** geometry
    做 camera plan/DOM focus → onActivate。点击 pane/API focus 用 `camera:"none"`；strip/keyboard/settings/wheel/drag
    用 `"nearest"`。注意 pipeName 滚轮：pointer 的 wheel handler 先 `activate` 再 `preventDefault`，mount 的
    `cancelCameraOnWheel` 监听必须检查 `event.defaultPrevented` 才取消旧动画，否则会误杀同一 wheel 刚启动的相机补间。
    未来多 seat/多指针调研结论见 README「多指针 / Wayland multiseat」：浏览器无多鼠标网页多焦点 API，保留 `by` 来源字段。

35. **渐进式定制只暴露稳定 facade**：slot hooks（`renderPaneTitle` / `renderPaneActions` / `renderStripChip`）
    的清理函数必须在 pane/pipe dispose 或 strip 重建前调用；`getPaneParts/getPipeParts` 只返回 DOM 部件引用，
    不把内部 `PaneRecord/PipeRecord` 给宿主；`onAfterRender` 在 render 最后调用，宿主不得写布局状态。
    标题栏在 `createPaneRecord` 中**先** `syncPaneChrome`（默认 `.nl-pane-title-text` / `renderPaneTitle` / `renderPaneActions`）
    **再** `renderPane`，这样宿主在 `renderPane` 里可把按 pane 状态绑定的控件（如 shell 工具条 `titleSlot`）挂进已存在的
    `.nl-pane-title-slot`；`renderPane`/`renderPaneTitle`/`renderPaneActions` 第三参统一收到 `PaneRenderContext`（`PaneParts` + `paneId/pane`，宿主用 `context.titleSlot`/`context.root` 不查内部 DOM 层级）；`renderPaneTitle(pane, slot, context)` 的 `slot` 是专用 `.nl-pane-title-slot[data-drag-handle]`，返回 `false` =
    不接管保留默认标题文本（iframe 接管，其他 pane 返回 `false`；shell 在 `renderPane` 里向 slot append 工具条时保留默认文本节点但 CSS 在 slot 非空时隐藏它），
    DOM 自定义标题不影响 TUI 仍按 `pane.title` 渲染。默认标题更新只改 `.nl-pane-title-text`；`syncPaneChrome` 遇到
    `!customTitle && titleSlot.childElementCount>0` 时保留宿主 slot 内容（shell bar），自定义 hook（iframe）才重建 slot。
    `PaneParts` 现包含 `titleText` / `titleSlot`。
    自定义 `renderPaneActions` 里的 `button/a/input` 由 pointer 的 `isInteractiveTarget` 自动排除拖拽/激活。
36. **whole-DOM 拖拽预览**：ghost 挂在 `<body>` 会被 `.nl-root` scoped 样式漏掉，所以外层 ghost 同时挂
    `.nl-root` 并复制宿主 `--layout-*`/`--_nl-*` 计算值 + data-theme/density；克隆必须剥掉
    `data-node-id/data-pane-id/data-layer-id/id/tabindex/role` 等身份，否则测试选择器和 `elementFromPoint`
    会把 ghost 当成真实节点；同时把 clone 根的内联 `transform/left/top` 重置为相对定位。拖拽逻辑仍移动原节点
    的坐标记录，不能搬原 DOM（pointer capture 会丢）。
37. **pane 脱离默认套 pipe / X 二层组合**：`wrap-pane` 是 pane 脱离的唯一形态；chip 拖出和 pane 头栏拖出共用
    `detachPaneIntoNewPipe`。悬停任意 pane 只分两层（`|nx|+|ny| <= 0.75` 为内层菱形）：
    - 外层 X（命中区；未激活时楔形/对角线隐藏）：方向轴 == 目标直接父 pipe.flowAxis 时
      在当前父 pipe `move-pane` 插到目标前/后（上/左 before，下/右 after）；方向轴 != flowAxis 时**与内层菱形 union**，
      按 `group-panes` 新建嵌套子 pipe（消除横向 root 上下 reorder 无效方向）。此处 inner 与同向 outer 都是
      group → action 相同 → 两者都高亮对应方向**整块 X 楔形**（如 y 父 pipe 的左/右整个三角）。move/hoist
      （匹配父轴 reorder/join）**不显示 `.nl-drop-hint` 或 pane-zone overlay**，改用已有管道 edge 插入线
      `.nl-drop-indicator[data-axis]`（`placePipeIndicator` 按目标 `parentId/index` 画）。
    - 内层菱形（75% 宽高 ≈28% 面积）分上/右/下/左 4 个 kite 小段，**总是 `group-panes`
      新建嵌套子 pipe**（同轴也允许，如 x>x>x 多层 strip），`flowAxis` 由指针主导轴决定（上/下 y，左/右 x），
      `anchorPaneId = targetPaneId` 让新 pipe 继承目标 pane 槽位宽度；包住 `[dragged,target]`（上/左）或
      `[target,dragged]`（下/右）；目标父 pipe 变空且非 root 时替换父槽位。高亮规则：同向 outer 也是 group
      （方向轴 ≠ 父 flowAxis）→ action 相同 → 高亮整块对应 X 楔形；同向 outer 是 move（方向轴 = 父 flowAxis）
      → action 不同 → 只高亮内菱形当前 kite 小段，outer 交给 pipe edge 插入线。
    - `Shift`（`drag.hoist`）+ 菱形：沿父链找最近同轴祖先，把 dragged 插到包含目标的子分支前/后（`move-pane`，
      hoist 也是 move/reorder：用祖先管道的 edge 插入线，不显示额外 hint）；无匹配祖先退回新建。
    - DOM：`.nl-drop-indicator.is-pane-zone` 仍生成 4 `.nl-pane-drop-zone` + `.nl-pane-drop-diamond`（4 段）+
      2 `.nl-pane-drop-x`；`data-zone="inner|outer"`、`data-direction`、`data-kind="move|group|hoist"` 驱动 CSS。
      **高亮按同向 action 是否相同**：`placePaneZoneIndicator` 算 `directionAxis === parentBox.flowAxis ? "move" : "group"`
      作为同向 outer action，与 `target.mode` 比较写 `data-highlight="wedge|kite"`。`wedge`（action 相同，通常两者
      都 new pipe）：`[data-highlight="wedge"][data-direction]` 显示对应 `.nl-pane-drop-zone` 整块 X 楔形，菱形四段
      保持淡色参考；`kite`（action 不同，内 new pipe/外 reorder）：隐藏所有 `.nl-pane-drop-zone`，仅
      `[data-highlight="kite"][data-direction]` 高亮对应 `.nl-pane-drop-diamond-part`。2 `.nl-pane-drop-x` 始终隐藏；
      全部用 `--layout-accent`（**不要再引入 green/purple drop tokens**；删除 `--layout-drop-new-color` /
      `--layout-drop-hoist-color`）。
      `.nl-drop-hint` 挂在 body、定位在指针**左下方**（`translate3d(x - 18, y + 18)` + `translateX(-100%)`），
      不遮挡鼠标。视觉 parent 是目标直接父 track；move 用目标 `parentId` 的 track。Pane/Pipe 不合并。
    - **尺寸记忆**：`size` 永远沿当前父 pipe.flowAxis；跨轴移动清旧 token（`move-pane/move-pipe`）；`group-panes`
      新 pipe 继承 anchor/父槽位 size；`wrap-pane` 同轴继承 pane size、拆列继承源 pipe 槽位 size；`dissolve-pipe`
      跨轴把 pipe 槽位 size 传给每个子节点。**同向新建 pipe 保留原 pane flowAxis 长度**：pointer 在 `group-panes`
      传 `paneSizes`、在 `wrap-pane` 传 `paneSize`，只对 `pane.size === undefined`（隐式默认）用当前几何 `box.width/height`
      物化数值；显式 `fit`/`fill`/数字 token 保留语义，不要一律覆盖（否则 seed 的 `"fill"` pane 会失去填充）。
      不要恢复 `makeFreshPipe` 的默认 `"fill"`。
    - **统一 ungroup 原语**：`promotePipeIntoParent` + `normalizeTouchedPipes`（commands.ts）服务 dissolve/remove/move/
      wrap/group/remove-pipe/move-pipe：非 root pipe 变空按 `keepEmptyPipes` 清理，剩 1 个子节点自动提升到父槽位并
      传播 size（两 pane 组拖出一个 pane => 直接同级 pane1 pane2，不残留 singleton Group）。root 永不被 ungroup。
      不要重新引入只在某些 reducer 调用的 ad-hoc prune。
    - 共享 core 原语：`isRootPipe` / `layerOfRootPipe` / `isAncestor` / `layerOfNode` / `firstPaneInSubtree` /
      `describeCommand`；geometry 的 `pipeStripGeometry` 统一 strip-inner；DOM 的 `stripAxis` / `stripChips` /
      `activateAfterDrag`，不要复制本地 `containsNode` 或 strip 方向判断。
38. **默认新增 pane = JS shell + launcher API**：demo 的 `newPane()` 统一使用 `makePane("shell")`，`Alt+T`/`Alt+Shift+T`/
    strip `+`/settings `+ Pane` 都走它；`niri.addPane/addPipe/runAction/close_all` 通过 `ShellPaneEnv` 注入 AsyncFunction，
    使用 `launchedPane(kind, options)` 校验 kind/id 后复用 `addPaneWith`/`addPipeOfKind`；demo 顶栏不保留 `+100 panes`/`+8 iframes` 按钮，改走
    `newCyclePane()` 保持 mock 类型循环。新增 pane 类型必须同时加入 `ALL_PANE_KINDS` 与 layoutDoc 的
    `PaneKind/KIND_SET/SLUGS`。
38.1 **demo pane 类型集合**：`ALL_PANE_KINDS` / `PaneKind` / `KIND_SET` / `SLUGS` 必须同时包含 `blank`（`KINDS` 也含它）；`blank` 的 `paneBodyHtml` 返回空串，pane 仅剩 header/空 body，用于减少干扰/截图。新建 JS shell 的默认 `state.code` 是可直接运行的 `niri.addPane("blank", …)` 示例并列出 kinds（ShellPaneEnv 注入 kinds），不要退回 hello/answer 示例。
39. **demo 快捷键系统**：修饰键单独的 keydown（Control/Alt/Shift/Meta）在 `comboFromEvent` 必须返回空串，
    否则录制绑定会先被 `Control` 键截胡；typing target（input/textarea/select/contenteditable）全局跳过；
    录制态用 window capture + `stopImmediatePropagation` 抢占，Esc 取消、Ctrl+Backspace 清除；
    默认键位已统一改为 Alt ≈ niri Super（`Alt+H/J/K/L` 焦点、`Alt+Shift+...` 移动 pane、`Alt+Control+H/L` 移动 pipe、
    `Alt+Minus/Equal` resize、`Alt+T/Q` 增删、`Alt+E`/`Alt+Shift+E` 历史/shell），不要再把 Alt+方向 分配给 resize；
    demo 动作表与 TUI 复制的 `TERM_ACTION_KEYS` 必须保持 keymap parity（`packages/demo/test/term.test.ts`）。
40. **history label/futureEntries**：`HistoryEntry.label` 与 `LayoutHistory.futureEntries` 是 core 的可选扩展
    （不破坏原接口）；demo 的 history pane 同时渲染 past 与 dimmed future 行，测试断言 past 要排除 `.is-future`。
41. **tree shaking**：`core` 导出级 tree-shake 有效；`dom` 受 `mount.ts/pointer.ts/styles.ts` 的单一
    `mountLayout` 可达图和内嵌 CSS 限制，运行时 `interactive:false` 不会删代码。新增可选大依赖（编辑器、
    launcher、runtime bridge）必须拆独立 package / 独立入口，不放进 core/dom 主入口；新增纯导出保持
    ESM named + `sideEffects:false`，避免模块顶层实例化/副作用。CodeMirror 6 已按此落地为
    `@niri-layout/shell-codemirror`（peer CM + 动态 import），demo 只在 shell mount 时动态加载；
    `@niri-layout/shell-web` 保持零外部运行时依赖，后续同类大依赖继续沿用此边界。

42. **滚动区必须留内圈 inset，否则激活 pane 的粗 border 会被裁掉**：`LayoutOptions.scrollPadding`（DOM 从
    `--layout-scroll-padding` 读取，默认 4px）在 `pipeStripGeometry` 里统一把 `inner` 四周收缩；`track` 在
    renderPipe 里同步设置相同 `margin`，所以 `contentWidth/contentHeight` 与滚动最大值仍然匹配（`maxScroll =
    content - inner` 两边都扣了 2×inset）。所有子节点布局、splitter、drop indicator、Expand 都继续基于 `inner`，
    不要再额外减 padding；`Intrinsic` pipe extent 也要加 `2 × scrollPadding`。Fill 合成几何用加宽的 wrapper
    viewport 抵消 wrapper 自身 inset，让 fill 目标外盒仍精确等于 root/viewport。
43. **demo 顶栏与 root settings 分工**：顶栏不再放 Group/Clear/Keys/Import/Layers；顶栏 `+` 控件 = pane kind `<select>`
    （全部 `ALL_PANE_KINDS`）+ 数量 `<input type=number>` + `+` 按钮，一次向当前 pipe 添加 N 个所选类型（如 blank ×5，单步 undo；
    取代原 `+8 iframes` 按钮）。设置面板是内嵌竖向 tabs pipe，每个分区是受保护 fit-content `.nl-settings-pane`；
    `tabs` / `keys` / `import json` 通过 `pipeSettingsTabs` 提供（后两者 demo 宿主 tab），root 仅通过
    `renderPipeSettingsActions` 注入 `layers`（`data-host-settings-action="layers"`）。`Layers` 面板 DOM 是 `.nl-root`
    的顶层子元素（`#layout > #layers`，z-index 15），不是 `#stage` 的兄弟。空 root（NO PANES）点击空白直接
    `addPane()`；`clear` 动作已移除，清空走 root settings Close all 或 JS shell `niri.close_all()`/`closeAll()`。
    顶栏空布局点击守卫要排除 `#layers`、settings、strip 交互控件与表单控件。

44. **Web JS shell / CodeMirror 6 分层**：`@niri-layout/shell-web`（DOM/runtime/state/textarea fallback）
    保持 zero runtime deps；CodeMirror 6 仅在可选 `@niri-layout/shell-codemirror`，它直接 import 的 CM
    模块全列 `peerDependencies`（宿主唯一实例，禁止在 core/dom/shell-web 引入 CM），devDependencies 只供
    本仓 tsc/test。适配层内部动态 import CM，demo 在 `mountShellPane` 的 `loadEditor` 里动态 import 适配层；
    `loadEditor` 异步升级编辑器，mount 仍同步返回 cleanup，加载失败保留 textarea，销毁时 `next.destroy()`，
    保留代码/焦点；状态按 paneId 存在 `ShellStateStore`，关闭不删（undo 恢复代码），宿主可自行 delete/持久化。
    Shell 样式由 `ensureShellStyles` 懒注入 `.nl-shell-*`；编辑器/补全 tooltip 走 `var(--nl-shell-*, var(--layout-*))`
    主题变量；补全 tooltip 用 `tooltips({ parent: .nl-root })` 避开 pane transform 与 `.nl-pipe-body` overflow 裁切；
    `.cm-content[contenteditable]` 必须被快捷键/pointer typing guard 视为输入区；补全 source 保留 JS 语言自身
    snippets/局部变量 + niri/console/print/kinds/actions/options keys。

   CodeMirror 编辑器命令（`createCodeMirrorEditor` 的 `keybindings()` 回调）默认 `cm-run: Mod+Enter`、`cm-delete-line: Shift+Backspace`（`deleteLine`，删整行含换行）、`cm-complete: Alt+Space`（`startCompletion`）；键位每 keydown 读取，Keys 设置的 **CodeMirror** section 可重绑即时生效。默认 Ctrl/Cmd+Space 补全仍保留。`shortcuts.ts` 的 `normalizeCombo`/`comboFromEvent` 必须为特殊键保留 Shift（如 `Shift+Backspace`），不能只对字母处理 Shift。 Shell 布局保持紧凑：`.nl-shell-bar` 单行（tag + runtime + Run/Clear + status），footer 仅视觉隐藏 a11y DOM，空输出 `.nl-shell-output[data-empty="true"]` display:none，CodeMirror 默认高度 140px（textarea fallback 100px）；不要恢复旧的多行 head/toolbar/foot。
45. **默认快捷键 = Alt 作为 niri Mod/Super**：`packages/demo/src/keymap.ts` 定义 `Alt+H/J/K/L` 焦点、`Alt+Shift+...` 移动 pane、`Alt+Control+H/L` 移动 pipe、`Alt+Minus/Equal` resize、`Alt+T/Q` 增删、`Alt+Z/Shift+Z` undo/redo 等；DOM 内置键盘（`pointer.ts`）和 TUI 解析器消费同一语义。`pointer.ts` 不再用 Ctrl 移动或 Alt+Arrow resize；TUI 用 ESC 前缀解析 Alt、CSI modifier 解析 Alt+Shift+Arrows；`term.ts` 不 import keymap（保持只 import core），但 `demo/test/term.test.ts` 强制 keymap parity。不要恢复旧的裸 N/X/F/R/T/D/G 作为布局默认（`?` 和 `1-9`/`[`/`]` 保留为帮助/图层/pipe fallback）。`Alt+ArrowLeft/Right` 即使没有邻居或空布局也必须在 pointer `onKeyDown` 里 `preventDefault()` 接管（demo window 也兜底），否则浏览器会后退/前进；不要改默认 Mod 为 Ctrl（Ctrl+T/W/H/J/K/L 与浏览器冲突更大）。
46. **i18n 纯 JSON + 注入，不引框架**：`@niri-layout/i18n` 只提供 JSON 词典和零依赖 helper（nested lookup、`{var}`、`one/other`、locale normalize/fallback、prototype pollution 防护、`revision`）；DOM/shell/demo 只接受 `{ t, locale?, revision? }`。默认 en_US 保证原有测试/宿主不变；DOM 的 stripKey/settingsKey 必须包含 `i18n.revision`，locale 切换时 demo 调 `i18n.setLocale` + `handle.invalidate()` 才能重建 settings/strip 文本；splitter title/容器 aria 在 render 时刷新。`LayoutDoc` 中的 pane title、command/action id、CSS class、localStorage key、mock data 不翻译；新增 UI 文案必须同时补 en_US/zh_CN 并保持 key/placeholder parity（`i18n` 测试会查）。
47. **iframe pane 是 demo/host 层能力，不进 core schema**：标题 detail 为 http(s) 时作为真实 `src`，否则本地确定性 `srcdoc`；iframe 必须 `sandbox`（真实 URL 不给 allow-same-origin；mock srcdoc 只 allow-same-origin）、`loading="lazy"`、`referrerpolicy="no-referrer"`；非激活 iframe 由 CSS `pointer-events:none` 让第一次点击先激活 pane；嵌入内容不冒泡布局键盘/拖拽事件，这是嵌入边界限制。不要给 Pane 加通用 url 字段；**地址栏 + reload 通过 `renderIframeTitle` / `renderPaneTitle` 放进 `.nl-pane-title-slot`**（`.demo-iframe-url[list]` + `IFRAME_PRESETS` datalist + `.demo-iframe-reload`；title 内 `.demo-iframe-source` 显示 external url/local mock）；标题槽是 drag handle，所以即使 iframe 是独占 pane，拖 local mock 徽标仍可移动 pane（输入/重载按钮保持交互），body 只保留 `.demo-iframe-frame` 并通过 `.nl-pane.pane-kind-iframe > .nl-pane-body > .nl-pane-content` flex 填满高度（fit 时 min-height 140px；不要回到固定 height:200px 留白）。标题与内容通过 pane 根节点上的 `nl-iframe-address` / `nl-iframe-reload` CustomEvent 解耦（`renderPaneContent` 监听并集 cleanup，校验/沙箱/srcdoc 恢复都在内容侧）；切换 URL 即时更新 `src`/`srcdoc`/sandbox，清空恢复本地 mock；`renderPaneContent` cleanup 清空 src 并移除 iframe 释放资源；不虚拟化离屏 iframe（保留 DOM/状态，`loading="lazy"` + 浏览器自行节流；深挖需宿主 hook，不是 core 职责）。压测使用顶栏 kind=`iframe`+count N（单步 undo）和 `e2e/scenarios.spec.ts` 的 8→16→undo 渐进流程，不把几十个 iframe 放进常规 seed/perf。
48. **双场景 demo**：`scenarios.ts` 是 scenario registry；`layoutDoc.ts` 保持 code-graph 默认 seed 与 pane kind 单一注册表 `ALL_PANE_KINDS`，`blenderScenario.ts` 是纯 core 类型 + 确定性 SVG/CSS mock（无外部资源/WebGL）；切换 scenario 必须 `closeAllSurfaces()` + `history.reset(scenarioSeed(id))` + 持久化 scenario key；code-graph 默认 seed id/结构不能改，否则旧 e2e 全崩。Blender 可复用新 pane kinds（viewport/outliner/properties/timeline/toolbar），这些也必须在 `ALL_PANE_KINDS`/`SLUGS`/`paneBodyHtml` 中注册。
49. **core 树查询缓存/共享原语**：`doc.ts` 用 `WeakMap<LayoutDoc, TreeIndex>` 缓存 parent/position/layerOwner/layerNodes/layerPanes/firstPane/tin-tout（isAncestor O(1)、findNodePosition/parentOf/layerOfNode 不再全表扫）；不可变 doc 换引用自动失效，绝不在索引里缓存可变对象。reducer 用 `findNodePositionInNodes`/`collectSubtreeIds`/`collectSubtreePaneIds`/`firstPaneInNodes`/`parentPipeOf` 共享原语，不要复制遍历；`geometry` 的 pane 固定尺寸仍按旧语义用 `minPaneHeight` clamp（有测试固化），不要擅自改 `clampSize` 轴规则，resize 命令用 `nodeSizeLimits`。`boundsFromOptions(options, overrides)` 供 mount currentBounds 复用。

50. **背景滚轮按 flowAxis 滚动**：pointer `onWheel` 除 strip 标签/轨道外，对没有可交互内容的背景区域（gap、layer padding、空 pane 画布、非 button/input 的 header 空白）把滚轮主 delta 映射到最近可滚动 pipe 的 `flowAxis`（横向 root 上竖向滚轮会滚 `scrollLeft`），并 `preventDefault()`；若内部滚动元素能在该方向消费滚轮、或事件与 pipe 同轴且目标在 scroller 内，则不拦截交给原生滚动。不要拦截 `.nl-pipe-strip` / `.nl-pipe-settings` / 表单控件 / `.cm-editor` / iframe。
51. **单成员 pipe 的显示名**：`nodeTitle` / TUI `chipName` 遇到 `children.length === 1` 的非 root/嵌套 pipe 时递归显示唯一成员的 title（pane.title，或继续深入 singleton pipe）；不要改写或清空 `pipe.label`。第二个子节点加入后 strip 出现/父 chip 回显原 `pipeName`（默认仍是 `Group N`）。root 设置 tab 仍显示 root 自己的 pipeName。

52. **设置面板内嵌 protected 竖向多 pane pipe**：`.nl-pipe-settings` 内是 `.nl-pipe.nl-pipe-settings-embed[data-flow="y"][data-flow-mode="scroll"][data-protected="true"]`，body 用 `data-flow="y"` 走原生 `overflow-y:auto` 滚动，track 用 `.nl-pipe-track.nl-settings-track`（flex column），strip 用 `.nl-pipe-strip` + `.nl-pipe-strip-tabs`；三个分区各是可见的 `.nl-pane.nl-settings-pane[data-settings-panel]`（fit-content 高度、受保护、含 pane header），同时渲染全部内容（keys/import 不再切换时重建）。每个 pane 后跟 `.nl-settings-splitter[data-settings-splitter=<tab>]`（拖拽改该 pane 高度、双击恢复 fit）；拖 pane header 或 strip chip 可在设置 pipe 内重排（document listeners 仅此期间，drop 标记用 `data-settings-drop` box-shadow），拖出 embed body 取消，绝不 emit wrap/group/move-pipe；点击 strip chip 只滚动/聚焦已有 pane（不重渲染）。受保护节点仍无 doc id/不进 doc。它**不是** `LayoutDoc` 的节点，没有 `data-node-id`；内置/宿主 tabs 无 `data-pipe-id`/`data-child-id`，pointer 的 chip 拖拽/drop target 必须忽略 `.nl-pipe-settings`，`dissolve-pipe` 等 doc 命令也无法指向它。不要为了“复用”把设置面板塞进 doc 或引入 core schema 字段；`settingsActiveTab` 只保存在 mount runtime，重绘/关闭菜单时清理 host render cleanup。`Strip` 动作是 `<select data-settings-strip>`（bottom/top/left/right），不是循环按钮。根 `.nl-root` 必须 `overflow:hidden; overflow:clip`，否则空布局时隐藏 overlay 的 transform 会让 `#layout` 产生 12px 可滚动溢出；strip `+` 阴影由 rAF 测量的 `data-tabs-overflow="true"` 控制，不要在 render 内同步读 `scrollWidth`。

53. **统一拖拽原语**：pane title/header、strip chip、pipeName 拖拽共用 `NodeDragState` + `createNodeDragState` + `beginNodeDrag` + `resolveDragTarget` + `updateDrag`/`finishDrag`，不要恢复两套 `drag`/`chipDrag` 分支。解析目标顺序：root 外→`detach`；`.nl-pipe-settings`→null；`.nl-pipe-strip`→`strip` 插入（pane pipe label 都可，显示 `.nl-drop-line`）；否则 `.nl-pipe`；pane 拖动（`!isPipe`）在 pane 上走同一套 X 菱形 group/reorder/hoist，pipe 拖动只按 parent/index。ghost label 对所有来源共用 `.nl-drag-ghost` 同一尺寸/字体/内边距（不再用 `.is-chip` 缩小）；drop 到 target 时 title 与 tab 用同一套 indicator/hint；detach 样式 `.is-detach` 对两者一致。`beginNodeDrag` 仍对 chip/label 调 `suppressNextClick`，pane title 不抑制。

54. **命名：settings panel（不再叫 manager）**：代码、CSS/data 属性、i18n 和文档统一用 settings：`.nl-pipe-settings` / `.nl-pipe-settings-*`、`.nl-pipe.is-settings-open`、`.nl-pipe-strip-label.is-settings-tab`、`data-settings-*`、`data-host-settings-action`、`settingsPipeId`/`settingsSelection`/`settingsActiveTab`、`renderPipeSettingsActions`/`pipeSettingsTabs`/`openPipeSettings`/closeSettings、`dom.settings.*`。无障碍 aria 用 "Pipe settings panel"/"管道设置面板"。`ShortcutManager`（demo 快捷键注册表）与窗口管理器/通用 host 管理语义不是本面板，不要一起改。strip `+` 尺寸为 `control-size + 8px`、字形 `font-size + 4px`，别改回 32px 小按钮。

55. **edge 长按/双击 + node-local CSS 高亮**：见 #6。pointer 不维护 `activeEdge`/`.is-edge-armed`/几何 overlay；
    `applyEdgeHighlight` 只在 splitter hover/drag 开始/结束时切换真实 pane/pipe 节点的 `.is-edge-target` /
    `.is-edge-peer` / `.is-edge-fade` + `data-edge-dir`；CSS `::after` 用统一 `--layout-radius` 与同一 `border: 2px dashed`
    primitive + mask 方向渐变；active pane 的实线 border 永远保留。方向：含 active pane 的 trailing 节点 right/down、
    resize next 节点 left/up（被拖边缘方向）；active 在调整节点外时才按 active center 相对方向。双击 inset 由 resolver 计算
    `maxLength`（null/无限制→100% 父可见长度）并 emit `set-node-size`；不要把 overlay 几何搬回 JS。
56. **maxLength trait（null = 无限制）**：`Pipe.maxLength`（及 `PipeTraits`/`NodeBox`）默认 `"100%"`；省略继承、
    `null` = **无限制**、CSS 长度 = 显式上限（`"100%"` 可显式重置回默认上限）；不再接受 `"none"` 或 `""`
    （`isMaxLengthValue` 只校验 CSS 长度子集；`set-pipe-max-length` 允许 `null` 或合法长度）。这是全系统空/无状态
    的统一选择：数据模型用 **`null`**，不用字符串 sentinel（UI 输入框留空映射 null，显示为空）。`resolveMaxLengthPx`
    在 core 解析 `null`→Infinity、`%`（相对父 pipe 可见内容长度 = strip + scrollPadding 后的 inner 长度，保证 100% 不产生滚动）、
    `vw/vh/vmin/vmax/cqmin/cqmax/d*/s*/l*`、px；`cqmin/cqmax` 以父 pipe 可见盒（设置面板用 stage/root 可见盒）为容器单位；geometry 只做上限收缩，不抬高小于上限的显式/最小尺寸；`set-pipe-max-length`
    命令可 undo/serialize。
57. **settings 分区 = protected panes + demo 批量添加**：`.nl-settings-pane` 里包 `.nl-pane-body > .nl-pane-content.nl-pipe-settings-panel`
    + `.nl-pane-header`（title = tab label），CSS 覆盖 `.nl-pane` 的绝对定位为相对/自适应高度，embed body 原生滚动承载；显式设高 pane 自身 `.nl-pane-body` 内部滚动；允许 runtime reorder/resize 但绝不拖出/新建嵌套 pipe；
    `.nl-pipe-settings` 自身 flex 0 + margin-top:auto 贴底，最大高度扣外层 strip；不要把它们注册进 `LayoutDoc`/加 `data-node-id`。
    顶栏 add 控件用 `ALL_PANE_KINDS`（i18n `demo.panes.kinds.*.label`），按钮一次 batch 插入并 focus 最后一个；
    不保留 `+100 panes` 按钮。demo `.btn-primary` 必须用 `--btn-primary-fg`（不要用 `--active-fg` 导致黑底黑字）；
    strip/标签文字 `line-height >= 1.35` 保证 `j` 等下伸部不被裁剪。

58. **resize 尾标只在调整时显示**：`.nl-pane-header-tail` 默认 `display:none`；只有实际拖动边缘越过阈值触发 `.nl-root.is-resizing` 时可见（悬停不显示，结束隐藏）；窄 header（`@container nl-pane-header (max-width:360px)`）在调整时隐藏尾标，避免挤压 shell 工具条/标题；不要常显 width×height 占空间。

59. **四种 pop-out 弹出当前激活的 root 分支（demo/host 层）**：library `openSurface` 仍以 layer 为单位；demo 的 Layer/PiP/Window/Tab 不再固定弹 overlay 层，而是取当前 active pane 所在的 **root-level branch**（直接 root pane 或包含它的顶层 pipe），在文档里建临时 carrier layer（id `popout`/`popout-N`，root `popout-root` flowAxis `y` 无 strip），`insert-layer` + `move-pipe`/`move-pane` 把 branch 移入 + 临时 `set-node-size:"fill"` + `focus-pane`；`Layer` 只是把该临时层设为 active 并加 `OVERLAY_SHOWN` style（再次点 Layer 关闭），`PiP/Window/Tab` 调 `openSurface` detach carrier。记录 `PopoutOrigin`（sourceLayer/Root/index、branchId/isPipe、原 branchSize、activePaneId）；关闭时 move branch 回原槽位、恢复 size（`set-node-size:null` 清除原 undefined）、`focus-pane` 原 pane、`remove-layer` carrier、恢复 source layer focus。`docForStorage()`/Copy JSON/import fill 总是把分支还原后的纯布局导出，不能把 runtime carrier 层/临时 size 写进 localStorage 或剪贴板；`window.__niriDemo.serialize()` 也走它。open/close 用 history batch 记录；打开前先关闭已有 carrier；carrier 层存在时 `openSurface` 会把它标 detached。窗口/tab/PiP 传同一套 `createDemoPaneHooks`（共享 renderPane/Title/Actions/paneClass），popout.ts 自己的 shell host 通过 BroadcastChannel postCommand；`mountPopoutPage` 的 options 类型现在继承 `PopoutMountOptions` 并整体转发（不要把 hooks/theme/density 再手动漏掉）。PiP 样式由 `openSurface` 的 copyDocumentStyles 负责，不再重复 copyHostStylesToPip。

60. **标题栏控件渐进式注入（iframe address bar + shell toolbar）与专用 title slot**：`mountLayout` 在 createPaneRecord 里先渲染 title/actions，再调用 `renderPane`。`.nl-pane-title` 内固定为默认文本 `.nl-pane-title-text` + 专用宿主槽 `.nl-pane-title-slot[data-drag-handle]`；`renderPaneTitle(pane, slot)` 收到 slot（不是整个 title），返回 `false` = 不接管保留默认文本（demo 对非 iframe 返回 false），否则接管并可返回 cleanup。slot 有内容时 CSS 隐藏默认文本并占满 title；`syncPaneChrome` 在 `!customTitle && slot 非空` 时保留宿主内容（shell bar 不被 pane 对象更新清掉）。`renderPaneActions` 追加 close 等按钮。demo 的 iframe title 由 `renderIframeTitle` 创建地址 input+datalist+reload+source tag（都在 slot 内），内容用 paneEl 的 `nl-iframe-address`/`nl-iframe-reload` 事件响应；shell-web `MountShellPaneOptions.titleSlot` 把单行 shell bar 挂进 `.nl-pane-title-slot`，原 `.nl-shell` body 只留 editor/output（CSS 变量块必须同时在 `.nl-shell, .nl-shell-bar` 上声明；cleanup `bar.remove()` + `root.remove()`）。默认标题更新只改 `.nl-pane-title-text`，否则 `title.textContent` 变化会把 shell bar 清掉；header/title 里的 input/select/button 由 `isInteractiveTarget` 排除拖拽，双击也不会误触发。TUI/term.ts 不消费 DOM title hook，仍显示 `pane.title`，这就是渐进式渲染的降级边界。
61. **拖拽 ghost 主题化 / fade 透明度 50%**：label ghost 也调用 `copyRootVars(ghost)` 并复制 `data-theme`/`data-density`；`.nl-drag-ghost` 用 `var(--layout-tab-active)` 背景、`var(--layout-fg)` 文字、accent 边框（detach 用 accent 虚线+混色），不再写死暗色 chip。虚线 fade（`.is-edge-fade::after`）opacity 固定 `.5`（50%），peer `.is-edge-target::after` 保持 `.82`；改 opacity 时同步更新 edges e2e。

62. **`set-node-size` 支持 `null` 清除**：命令 union `{ type:"set-node-size"; nodeId; size: Size | null }`，`null` 删除节点的显式 `size` 回到默认语义（不是 schema 允许 null；serialize 仍省略 undefined）；`validateCommand` 拒绝非法字符串/非有限数，便于 popout 恢复原 undefined size。core test 覆盖 clear + no-op + invalid。

63. **direct root pane / 交叉轴**：新 pane 不再自动套 pipe：`planPaneInsertion` 不再返回 wrapper pipe（`insertionCommands` 直接 `insert-pane` + `focus-pane`）；closeAll 后新建 pane 是 root direct child，高度默认 `100cqmin`，每个 root 子节点可通过角点拖拽调整自身 `crossSize`（非 flowAxis 仍只放 1 个元素，多个元素必须组合成 pipe）。因此原「单成员 pipe 拖到跨轴 pipe 背景保持 wrapper」特例已删除，`finishDrag` 一律 `move-pane`（源 singleton 自动 ungroup）；`detach` 仍可用显式 `wrap-pane`。
64. **版本单一来源 / SemVer schema**：`LAYOUT_VERSION` 在 `packages/core/src/doc.ts` 直接读 `../package.json` 的 `version`（当前 `"0.1.0"`）；`LayoutDoc.version` 是字符串，validate/repair/deserialize/serialize 统一使用，schema 不兼容时按 SemVer bump major，greenfield 阶段保持 0.1.0。所有 workspace 包与根 package.json 版本同步 0.1.0；demo storage key 为 `niri-layout-demo/v0.1.0`。不要退回数字版本或另起 schema 常量。
65. **相机居中 action（含嵌套 pipe）**：core `scrollPlanForNode(geometry, nodeId, align, current)` 接受任意节点（pane/pipe），`scrollPlanForPane` 只是别名；`center` 对每个祖先 pipe 独立把直接子节点居中到其 `inner`，所以嵌套 pipe 天然逐层组合，无额外相机数学。DOM `handle.centerActive(nodeId?)` 一次性居中（`applyScrollPlan(..., true)`），`handle.setCameraCenter("off" | "continuous")` / mount `cameraCenter` 持续居中：激活/文档/布局变化时重算同一计划（`render()` 末尾调用；activate 用 `suppressContinuousCenter` 避开与 onCommand 的 render 重复并仍走相机补间）；手动 wheel 不拦截。settings actions `center` / `center-follow` 与 Fill/Expand 一样先 `closeSettingsForViewAction()` 再 render，避免在隐藏的 `.nl-pipe-body`（display:none）上写 scroll；`cameraCenterMode` 进 settingsKey 以更新标签/`aria-pressed`。
66. **settings 居中内嵌竖向 pipe + 宽度调整**：`.nl-pipe-settings-embed` 是受保护舞台 pipe（外层 body 不滚动），`.nl-settings-inner-wrap` 由外层 track 水平居中，默认固定 720px（后由 #69 加 root maxLength cap；`--nl-settings-width` 由 `renderSettingsPanel` 每次同步）；内部 `.nl-pipe-settings-pipe` 才是真正滚动的 protected vertical tabs pipe（`data-flow="y"`/`data-flow-mode="scroll"`/inner body+track+strip）。左右 `.nl-settings-width-handle`（`data-settings-width-handle="left|right"`）拖动按 `2 * (pointerX - centerX)` 调整宽度 px 并存 `settingsPaneWidths`，双击恢复默认 720px；宽度变化只写 CSS 变量，不重建 DOM。内嵌 tabs/标题重排同样走 4px 阈值 + 主题化 `.nl-drag-ghost` + `data-settings-drop`，窗口 blur/Esc/拖出内层 `innerWrap` 都取消。settings 内层滚动/聚焦查询用 `.nl-pipe-settings-pipe > .nl-pipe-body`。
67. **pane 四边框不占几何**：core 几何只扣 header/strip，不含 CSS border 厚度；DOM `.nl-pane` 用 `border: 0; box-shadow: inset 0 0 0 1px var(--layout-pane-border)` 画四边 1px，active 再加 `inset ... accent` + 外层 3px ring（不要再删 top/bottom border 或写 `border-top-width:0` 特例）。`measureOne` 遇到 0×0 rect（如 settings 打开时被 CSS display:none 隐藏的 pipe body）要跳过，不能把上次 fit 测量覆盖成 0，否则关闭设置后的 camera/center 会按瞬时错误几何滚动。
68. **shell kind 优先于自定义标题前缀**：demo `paneKindOf` 先识别生成 id（`iframe-12` / `pop-2-iframe-12` 的 `kind-N`），再回退标题前缀；因此 `niri.addPane("iframe", { title: "blank · from shell" })` 仍是 iframe（不会因标题以 `blank ·` 开头被误判成 blank）。改生成 id 格式或新增 pane kind 时同步此规则与测试。

69. **settings 内嵌竖管宽度 = 固定 720px 且受 root maxLength 上限**：`settingsWidthLimits` 用 root pipe 的 `resolveMaxLengthPx` 对 `root.inner.width + 2*scrollPadding` 夹取；`settingsPaneWidths` 存 px（默认 720），`renderSettingsPanel` 每次 render 同步 `--nl-settings-width`（窗口 resize 也不会丢失 cap）；左右手柄按对称 `2*(pointerX - centerX)` 改宽并写 map，双击删除 map 恢复 720；`settingsPaneSizes` 仍是内部 pane 高度。不要把默认改回 50% 或比例。
70. **fields tab = 原生 HTML 表单（root/non-root 共用，当前实现见 #94）**：所有 pipe 都有内建 `fields` tab（与 `tabs` 一起在 local built-ins；host tabs 过滤 `tabs`/`fields` 且仅 root 渲染；非 root 只有 `tabs`/`fields`）；`renderPipeFieldsPane` 用 `<form>` + `<fieldset data-settings-section="identity"|"global"|"inherited">` + `<label>` + `<input>`/`<select>` + `<datalist>`：`identity` = label/color（无传递链）；`global` = resizeMode（`set-resize-mode`）与 titleDoubleClick（`set-title-double-click`，options niri/web/screen，label 用 `dom.settings.fields.titleDoubleClickOptions.*`；文档级全局，不继承）；`inherited` = flow/gap/stripPosition/maxLength/defaultLength/minLength/newPaneType（maxLength 预设 100% / 100cqmin / 100cqmax，**root 留空 = null 无限制**，不用 none；defaultLength root 留空 = 默认 50%，minLength root 留空 = null 不限制最小；非 root 留空 = 继承父级 placeholder `继承:<computed>`；newPaneType 选项来自 `MountOptions.paneTypes`（可为数组或函数以便 i18n/locale 重渲染刷新 label），至少补齐当前值与默认 `shell`）。`onSettingsChange` 通过 `data-settings-field` 分发到 `set-pipe-meta`（label/color/gap）、`set-pipe-flow`、`set-resize-mode`、`set-title-double-click`、`set-pipe-new-pane-type`、`set-pipe-strip-position`、`set-pipe-max-length`、`set-pipe-default-length`、`set-pipe-min-length`（非 root 留空带 `inherit:true`）；非法 gap/maxLength 用 `setCustomValidity` + `reportValidity` 且不改 doc；`submit` 只 `preventDefault` + blur 触发 change；新子 pipe 通过 `resolvePipeTraits` 自动继承 flow/gap/stripPosition/maxLength/newPaneType（root 无需“继承”选项；commands 的 null 对 flow/gap/stripPosition 是 reset default，对 newPaneType 重置 shell，对 maxLength 是无限制）。`settingsKey` 包含全局 resizeMode/titleDoubleClick 与解析后的 newPaneType。
71. **拖拽 edge 命中带按 density 用 CSS calc**：`--layout-edge-hit-size: calc(var(--layout-control-size) * .65)`；`syncSplitters` 不再把命中宽度写死为 8px，而是把 boundary 放到 gap/边缘并设置 `transform: translateX(-50%|-100%)`/`translateY(...)`，宽度/高度交给 CSS var（trailing 边只用半带 `calc(var(...) / 2)` 以免盖住 header 按钮）；opt-in 可见条仍居中 2px。settings splitter 和宽度手柄也用同一 var。对角命中另用 `readVar(control) * .35`（约 11px，避免正常 header/内容点击被吞）。
72. **resize 连体 bbox（纯 CSS）**：`applyEdgeHighlight` 在 `mode==="resize"` 给两相邻节点加 `.is-edge-pair`、`data-edge-side="trailing|leading"`、`--_nl-edge-pair-gap=gap px`，root `data-edge-axis=x|y`；CSS `::after` 在共享侧延伸 `half gap` 并只保留外侧 border/圆角，形成单外框虚线（不新增 overlay div / 不复制坐标）。`clearEdgeHighlightClasses` 必须清掉 `.is-edge-pair`/`data-edge-side`/gap 变量和 root edgeAxis；peer/fade 颜色与 mask 仍保留。
73. **四对角点拖拽 + `resize-nodes` 命令**：pointer 在 pointerdown 用 `elementsFromPoint` 查最近的 `.nl-pane`/`.nl-pipe` 节点（排除 root/protected/隐藏；`isInteractiveTarget` 跳过按钮/输入；`[data-drag-handle]` 命中也跳过角点 resize，保证标题/自定义槽拖拽）并判断是否在角点命中区；hover 时 `updateCornerCursor` 写 `.nl-root[data-corner-cursor="nwse|nesw"]`，CSS 用 `!important` 覆盖 splitter/header 的 cursor（↖/↘ = nwse，↗/↙ = nesw；离开角点/交互控件/blur/destroy 清除）；`beginCornerResize` 对每个轴沿父链找最近“父 pipe.flowAxis === axis”的祖先作为该轴尺寸对象（例如竖列内 pane 的 y 对象是 pane，x 对象是顶层列 pipe），sign 由指针相对目标中心决定（trailing 正、leading 反）；预览用 `previewSizes`，松手一次 emit `{type:"resize-nodes", sizes:[{nodeId,size}]}`（core 单一事务/单 undo，按各自父轴 clamp；不要拆成多条 `resize-node`）。无额外 DOM 手柄（避免 2000 pane 压力），命中/计算在 JS，视觉仍 CSS。
74. **paneType 取代 title 前缀推断**：core `Pane`/`PaneInput` 新增可选 `paneType?: string`（host-defined，core 不解释，validate/serialize/repair/createPane/clone 透传）；demo `paneKindOf` 只看 `pane.paneType`，缺失时按 id hash fallback，**绝不看 title/生成 id**；所有 seed/overlay/blender pane 与 `makePane(kind)` 必须写 paneType，`launchedPane(kind,{title})`/popout 保留；`blenderPaneKindOf` 也只看 `paneType`。新增 pane kind 要同时更新 ALL_PANE_KINDS/SLUGS/seed paneType。
75. **独占 pane hook + iframe 鼠标捕获**：`MountOptions.paneExclusive?: (pane) => boolean`，renderPane 维护 `.is-exclusive`/`data-exclusive` 与 `PaneRecord.exclusive`，InteractionHost 提供 `isPaneExclusive(paneId)`；pointer 跳过 exclusive active 的 layout 键盘快捷键、背景滚轮，以及 **body** 的 pane 拖拽；**标题栏/标题槽仍允许拖拽**（`if (host.isPaneExclusive(paneId) && !inHeader) return;`），所以 iframe 的 local mock 徽标可拖动窗口；`LayoutHandle.isPaneExclusive(paneId)` 暴露同一 predicate 给宿主（demo 主窗口快捷键使用它，不再硬编码 iframe），demo `isExclusivePane` 统一传给 main/popout/PiP；demo window 快捷键也对 active iframe 让路（仍保留 Alt+Arrow 防浏览器导航）；demo 对 iframe 开启 `paneExclusive`，并给外链 iframe `sandbox` 加 `allow-pointer-lock allow-presentation`。这是 host hook，不进 core schema/LayoutDoc；不要叫“独占模式命令”。
76. **shell 编辑器可选包装 / plain 回退**：`@niri-layout/shell-web` 始终先挂零依赖 `<textarea>`，`loadEditor` 可选且异步失败 `.catch` 保留 textarea；demo 顶栏 `shell-editor` 动作在 `localStorage["niri-layout-demo/shellEditor"]` 切 `"auto"`（CodeMirror 6 懒加载）↔ `"plain"`（不传 `loadEditor`），由 `createDemoPaneHooks.shouldLoadEditor` 在新 shell mount 时决定；main/popout 共享该偏好。不要把 CodeMirror 打进 shell-web 或 core。
77. **空布局提示被 root settings 覆盖**：`#empty-hint` 在 `#stage` 下、与 `.nl-root` 同级，用 `#stage:has(.nl-layer.is-active .nl-pipe.is-root.is-settings-open) #empty-hint { display:none; }` 隐藏，避免 settings 面板底下透出 NO PANES。
78. **样式层间边界**：`pane` 四边 1px 仍由 inset box-shadow + `border:0 solid var(--layout-pane-border)`（保留计算 borderColor token 给主题测试）；不要恢复 `border-top-width:0`。`.nl-pane`/`.nl-pipe` 的圆角统一 `--layout-radius`；`.nl-settings-width-handle` 与 settings splitter 共用 `--layout-edge-hit-size`。

79. **Title 栏容器查询与 shell 工具条不消失契约**：`.nl-pane-title` 设 `container-type: inline-size; container-name: nl-pane-title`；其子节点为 `.nl-pane-title-text`（默认文本，flex 1 1 auto min-width 0）与 `.nl-pane-title-slot`（专用 host 槽，默认 `display:none`，`:not(:empty)` 时 `display:flex; flex:1 1 0; justify-content:flex-end; min-width:0; max-width:100%`，slot 非空时默认文本 `display:none`）。`.nl-pane-header` 也设 `container-type: inline-size; container-name: nl-pane-header`，窄 header（≤360px）在 `.nl-root.is-resizing` 时隐藏 `.nl-pane-header-tail` 防止尺寸尾标挤掉工具条。shell-web `.nl-shell-bar.is-in-title` `flex:0 0 auto; max-width:100%`、runtime select `flex:0 1 auto; min-width:0; max-width:128px`、按钮 `flex:0 0 auto`；`@container nl-pane-title (max-width:220px)` 隐藏 runtime select；`(max-width:150px)` 时 Run/Clear 变为 24px 图标按钮（`display:inline-flex; width/min-width:24px; padding:0; font-size:0`，`::before` 分别显示 ▶ / ⌫；文本节点保留原有 "▶ Run"/"Clear" 与 aria-label/title）。这样即使 pane 在最小宽度，标题文本先隐藏、select 隐藏、按钮收成图标，Run/Clear 永不裁切消失（不要靠固定宽 + overflow hidden 硬裁）。tabs 仍由库拥有 `.nl-pipe-strip-tab` 外框/最大宽（156px）/`overflow:hidden`，`renderStripChip(node, chip, ctx)` 只填内部；自定义子元素 `min-width:0; max-width:100%`，内嵌交互控件/`[data-no-drag]` 在 pointerdown/click 中被本地跳过（chip 不拖拽/不激活），避免嵌套 button 语义问题。
80. **fields section 分类**：可继承的有 7 项：`flow`、`gap`、`stripPosition`、`maxLength`、`defaultLength`、`minLength`、`newPaneType`；`label`/`color` 是分组身份（仅当前 root pipe，无传递链）；`resizeMode`、`titleDoubleClick`、`singleTabsBar` 是全局文档属性，放在 `data-settings-section="global"`（仅 root），不继承。form 用原生 `<fieldset><legend>` 分组，别把 label/color 或全局属性放进 inherited。
81. **全局 resizeMode / titleDoubleClick / singleTabsBar（不继承）**：`LayoutDoc.resizeMode?: "extend" | "resize"`（默认 `"extend"`；命令 `set-resize-mode`）、`LayoutDoc.titleDoubleClick?: "niri" | "web" | "screen"`（默认 `"niri"`；命令 `set-title-double-click`）与 `LayoutDoc.singleTabsBar?: boolean`（默认 `false`；命令 `set-single-tabs-bar`）是唯一存储位置；默认值用删除字段表达（no-op 返回同 doc）。`Pipe`/`PipeInput`/`createPipe` 没有这些字段；`resolvePipeTraits` 返回 flow/gap/stripPosition/maxLength/defaultLength/minLength/newPaneType（不含任何全局属性）；`resolveResizeMode(doc)` / `resolveTitleDoubleClick(doc)` / `resolveSingleTabsBar(doc)` 返回全局值；`computeGeometry` 给所有 pipe `NodeBox.resizeMode` 写全局值；`pipeHasStrip(pipe, isRoot, singleTabsBar)` 在 singleTabsBar=true 时只有 root 返回 true（纵向 root 也会得到 strip），`planPipeExpand`/intrinsic 同样传 `resolveSingleTabsBar(doc)`；`syncSplitters`/pointer hover/beginResize/长按都读全局（长按 emit `set-resize-mode`）；`activateDefaultFill` 按 `resolveTitleDoubleClick` 分派（niri/web/screen；root pipe 的 niri/screen 回退原生 requestFullscreen，web 走 Web fill；标题槽交互控件不触发）。`validate` 拒绝节点上的 `nodes.*.resizeMode/titleDoubleClick/singleTabsBar` 并校验顶层字段；`repair`/`clone`/`serialize` 保留顶层字段。
82. **空/无状态统一用 null**：数据模型里 maxLength 的无限制状态是 `null`（不是 `"none"`、不是空串 `""`）；`newPaneType` 的空状态也用 `null`（重置默认 `"shell"`，空串非法），`isMaxLengthValue` 只接受 CSS 长度，`resolveMaxLengthPx(null)` 返回 Infinity；UI maxLength `<input>` 留空显示 empty 并提交 `maxLength: null`；datalist 不含 none；`validate` 接受 null 或合法 CSS 长度并拒绝 `"none"` / 空串 newPaneType。默认上限仍 `"100%"`（root 省略时由 `DEFAULT_MAX_LENGTH` 提供；子 pipe 重置默认上限用显式 `"100%"`，因为它和 null 不再同义）。其他空值同样优先用 `null`/缺失字段表达，避免引入字符串 sentinel。
83. **拖拽区域暴露契约**：`.nl-pane-title-slot` 与 `.nl-pane-title-text` 都带 `data-drag-handle="true"`，`findCornerNode`/`updateCornerCursor` 命中 `[data-drag-handle]` 时跳过角点 resize；`isInteractiveTarget` 里的 `input/textarea/select/button/a[href]/[contenteditable]/[data-no-drag]` 永远优先（保持控件自身交互）。自定义标题/工具条默认放在 title slot 内即可拖动 pane；需要整块不拖用 `data-no-drag`，需要明确拖拽优先用 `data-drag-handle`。独占 pane 仅阻止 body 拖拽（标题槽仍可拖）。
84. **继承 newPaneType + 新建语义统一**：`DEFAULT_NEW_PANE_TYPE = "shell"`，`Pipe.newPaneType` 可继承（省略继承，显式宿主 paneType 覆盖，`null` 重置 `"shell"`，空串非法）；`PipeTraits`/`NodeBox` 带解析后的 `newPaneType`，`resolveNewPaneType(doc, pipeId)` 直接读取 trait；`set-pipe-new-pane-type` 命令可 undo/serialize，`createPipe`/`createLayout`/`validate`/`repair`/`serialize`/`clone` 全部保留。**调用方统一**：demo `layoutDoc.ts#resolveNewPaneKind(doc, pipeId)` 将 trait 转成合法 demo `PaneKind`（未知类型回退 shell）；`main.ts#insertNewPane` 是空布局点击、Alt+T/Pane +、settings `+ Pane`、strip `+`、JS shell `niri.addPane()` 的唯一入口，`addPipeOfKind(kind?, options)` 统一 Alt+Shift+T 与 `niri.addPipe()`；显式 kind 优先（工具栏类型+数量的批量插入仍显式）；`popout.ts` 同样用 `resolveNewPaneKind` 处理 `addPaneToPipe`/shell host `addPane(kind?)`/`addPipe(kind?)`/`runAction(add-pane/add-pipe)`；`term.ts` 用 `resolvePipeTraits(doc, targetPipeId).newPaneType` 创建带 `paneType` 的 Pane；`@niri-layout/shell-web` runner 的 `addPane/addPipe` 不再硬编码 `"list"`，省略 kind 透传 `undefined` 让 host 决定（错误文案用 `"default"`）。宿主通过 `MountOptions.paneTypes` 提供字段选项。

85. **共享 headless operations（core/operations.ts）**：`nodeDisplayTitle(doc,nodeId)`（singleton 递归显示名，DOM/TUI 共用，删除 mount.nodeTitle/TUI chipName 副本）、`activeRootPipe`、`activePipeOf`、`removablePipeOf`、`rootBranchInsertIndex`、`planPaneInsertion(doc,{targetPipeId?,activePaneId?}) -> {traitPipeId,parentId,index} | null`（无 wrapper pipe）、`closePipeChildrenCommands(doc,pipeId?)`。demo 的 `main.ts#insertNewPane`/`addPipeOfKind`、`popout.ts#addPaneFromShell`/`addPipeFromShell`/`addPaneToPipe`/`closeAll`、`term.ts#addPane`/`addPipe` 全部使用这些原语（不再各自实现 active owner/root wrap/branch index）；显式 targetPipeId 仍直接 append；active 直挂 root 或无 pane 时直接插入 root，不再包新竖 pipe。`pipeTypeChoices` 合成 `layoutDoc.paneTypeChoices(tx)` 供 main/popout 复用。
86. **渐进式 API 分层与 TUI hooks**：DOM 的 HTML slot hooks（`renderPane`/`renderPaneTitle`/`renderPaneActions`/`renderStripChip`/settings tabs/parts）保留 `@niri-layout/dom`；共享语义放 core。TUI `createTermSession(doc, cols, rows, hooks?: TermRenderHooks)` 新增语义级 hook：`paneTitle(pane, box, ctx)`、`paneLines(pane, box, width)`、`chipLabel(node, box, ctx)`，返回 `undefined` 回退默认；`term.ts` 仍只 import core（用 core `nodeDisplayTitle`/`planPaneInsertion`/`rootBranchInsertIndex`/`resolvePipeTraits`）。不要强制 TUI 复刻 DOM 槽位；也不要让 DOM parts 进入 core。
87. **pop-out surface 保真/批量协议/独占判定**：`filterDocForLayer` 用解构 spread 保留全部顶层全局字段（`resizeMode`/`titleDoubleClick`/未来字段），只切 `layers/nodes/activeLayerId`；BroadcastChannel 使用 `{t:"commands", cmds: LayoutCommand[]}`，主窗口用 `applyCommand`+`validateCommand` 对模拟 doc 顺序校验整批后交给 `SurfaceOptions.dispatchBatch`（main 用 `history.applyBatch` 一步 undo）；`popout.ts` 的 `nextPane` 不再调用 `makePane(kind,()=>true)`（会死循环），生成 `pop-*` id；`closeAll` 用 `closePipeChildrenCommands` 一批发送；弹出页 onCommand 包成单元素 `commands`；`SurfaceOptions.dispatchBatch`/`PopoutPageOptions` 同步；`LayoutHandle.isPaneExclusive(paneId)` 暴露 mount predicate，demo 主窗口快捷键使用它，`isExclusivePane` 谓词统一传给 main/popout/PiP。`surface.ts` 删除 dead `popoutUnload` 与冗余 `KNOWN_CSS_VARS`（computed style 遍历已覆盖全部 `--*`），window/tab 的 `pagehide` listener 在 cleanup 正确移除。

88. **单一 schema 字段表（core/schema.ts）**：`PANE_FIELDS` / `PIPE_FIELDS` / `PIPE_STRUCTURAL_FIELDS` / `LAYER_FIELDS` / `DOC_GLOBAL_FIELDS` 驱动 `createPane`/`createPipe`/`createLayout`、`validate`、`repair`、`clone`、`serialize` 与 commands 的 `sanitizePane/sanitizePipe`；新增持久字段只改类型 + 表 + 对应 reducer/命名字段，不要恢复多处白名单。`validate` 的历史错误文案逐条保留（`fieldError` 路径前缀 + 精确 kind 文案）；`isMaxLengthValue` 由 schema 定义并从 doc 重导出。repair 对未知/非法字段丢弃，pipe label 仍由分层命名补齐。
89. **reducer 工作副本索引与 detached focus 收口**：reducer 内禁止构造 `{...doc, nodes}` 临时 doc（会污染 WeakMap TreeIndex）；改用 working nodes 上的 `workingIndexFor`/`workingPosition`/`replacePipeChildren`/`forgetWorkingNode`（WeakMap-per-working-map，`replacePipeChildren` 维护 parent/position，支持 normalizeTouchedPipes 级联）。`applyCommand` 统一保证 `activeLayerId` 指向非 detached 层（`liveActiveLayerId` fallback）；`focus-pane` 到 detached 层只更新该层 activePane 不抢占主层，`focus-layer` 对 detached 层 no-op；pop-out 主窗口不再需要 surface 侧 detached fallback 补丁。demo 的 reload reattach 仍属于存储恢复清理。
90. **core keymap + action planner**：`packages/core/src/keymap.ts` 是默认键位单一来源（`NIRI_MODIFIER`/`LAYOUT_KEYBINDINGS`/`DEFAULT_ACTION_KEYS`/`DEFAULT_KEYBINDINGS` + `resolveLayoutKey`/`directionFromKeyboardKey`）；demo `keymap.ts` 只 re-export core 并保留 `EDITOR_KEYBINDINGS`；`term.ts` 仍只 import core（`TERM_ACTION_KEYS = DEFAULT_KEYBINDINGS`，无需复制表）。`packages/core/src/actions.ts#planLayoutAction(doc, geometry, action)` 把 focus/move-pane/move-pipe/resize/close-pane/close-pipe/toggle-pipe-flow/cycle-pipe-meta/cycle-strip-position/focus-relative-layer/focus-layer 统一成命令批 + `focusPaneId`/`targetLayerId`/`reason`/`label`；pointer 键盘、TUI press、main toolbar 全部消费该 planner（main 保留自身 notice/refresh 策略）；`insertionCommands` 统一 main/popout/TUI 的 insert-pipe/insert-pane 命令批。不要让 DOM/TUI 各自维护第三套键位或动作语义。
91. **active strip 原地更新 / settings 结构化 memo**：`syncStrip` 的 `stripKey` 只含结构（label/color/children kind/title/i18n），active/settings 状态变化走 in-place 分支更新 `.is-active`/`aria-selected` 并 scheduleReveal，**不得重建宿主 renderStripChip DOM**（e2e 断言 chip 节点 identity 保持）。`renderSettingsPanel` memo key 是 `SettingsRenderKey` 对象（i18n/tab/order/sizes/tabs/pipe traits/global modes/selection/children），用 `sameSettingsRenderKey` 比较而不是拼接巨型字符串；关闭/重建时置 null。`stripActive` 每次 sync 都更新，避免漏 reveal。
92. **默认几何常量单一来源**：core `DEFAULT_LAYOUT_OPTIONS.minPipeSize` 与 `DEFAULT_BOUNDS.minPipeSize` 统一为 160（README/CSS 已对齐），`DEFAULT_BOUNDS` 直接从 `DEFAULT_LAYOUT_OPTIONS` 取 min/max/default/minPane；DOM `measureDefaults()` 直接展开 `DEFAULT_LAYOUT_OPTIONS`（仅 scrollPadding 默认 4），`measureOptions` 的 CSS var fallback 引用 core 常量并读取 `--layout-default-pane-extent`（默认 160）。改默认值只动 core 常量并同步 CSS 变量。

93. **交叉轴尺寸 / 无 wrapper / 主题化 hint / maxLength 容器单位**：`Pane`/`Pipe` 新增 `crossSize?: CrossSize`（`number | "fit" | "fill" | CSS 长度`，schema/validate/repair/serialize/clone 自动透传）；geometry 按 `resolveNodeCrossExtent` 解析（父轴 x 默认 `100cqmin`、父轴 y 默认 `"fill"`，并 clamp 到 `[min, parentCross]`），tabs 模式仅 flow 轴填满、交叉轴也按同一规则；`NodeBox` 子盒高度/宽度不再强制满 cross。`computeGeometry` 支持 `overrides.crossSizes`，`planPipeExpandOverrides` 同时返回 `sizes`/`crossSizes`（`planPipeExpand` 仍只返回 flow sizes 兼容）；DOM preview 支持 `size`/`crossSize`。`resize-nodes` 条目改为可选 `size`/`crossSize`（同一 node 可同时两项，保留旧错误文案并新增 crossSize finite 校验）；`clearSizeIfCrossAxis` 同时清 `size`/`crossSize`；跨轴 dissolve 传播 pipe 的 `crossSize`。`resolveMaxLengthPx` 支持 `cqmin`/`cqmax`（可选 `container` 参数；geometry 传父 visible 盒，mount settings 传 root 可见盒）；设置 datalist 预设更新为 `100%`/`100cqmin`/`100cqmax`（解析仍兼容旧 vw/vh/vmin/vmax）；demo 移除 `--layout-max-pipe-size: 1200px` 与 `DEMO_BOUNDS.maxPipeSize` 上限，geometry fixed clamp 允许 maxLength cap 高于 maxPipeSize（`maxLength` 优先）。`.nl-drop-hint` 卡在 body 上，pointer 创建时复制 root vars/theme/density，CSS 改用 `--layout-tab-active`/`--layout-fg`/`--layout-accent` 主题变量（不再固定蓝黑），修复拖入 group 时 hint 不跟随主题的回归。

94. **defaultLength/minLength + 非 root settings fields**：新增可继承 traits `defaultLength?: DefaultLength | null`（`MaxLength | "fit" | "fill"`，root x 默认 `"50%"`、竖向 pipe 自动默认 `"fit"`；解析时沿父链找最近显式值，否则按当前 pipe.flowAxis 自动；`null` 重置 auto）与 `minLength?: MinLength | null`（CSS 长度或 `null`，root 默认 `null` 不限制最小）。`PipeTraits`/`NodeBox` 带 `defaultLength`/`minLength`；schema 新增 `"defaultLength"`/`"minLength"` kind、`isDefaultLengthValue`、PIPE_FIELDS；命令新增 `set-pipe-default-length`/`set-pipe-min-length`，所有 set-pipe-* trait 命令及 `set-pipe-meta`（gap）支持可选 `inherit?: true` 删除显式字段（UI 非 root 留空恢复继承）。geometry：`defaultLength` 在 `node.size === undefined` 时生效（`%` 相对扣 gap 后可用长度，`fit`/`fill` 走原语义；显式 `size` 优先）；所有 flow entries（含 tabs active child）最终用父 pipe 解析的 `minLength`/`maxLength` 硬夹取（min>max 时 min 优先；fixed/default 不再强加 legacy minPane/minPipe 下限，只保留节点自身 minWidth/minHeight/minSize 与 trait minLength；fit/fill 在 minLength null 时仍保留默认 minExtent 安全下限）。DOM settings：根 pipe 才渲染 host tabs（`pipeSettingsTabs` 仅 root 调用），非 root 仅 tabs+fields 且在 embed strip 尾部追加 `[data-settings-root-link]` 按钮（M6.50/51 起为真实 `<button type=button>`，样式同 JS shell Clear 按钮，CSS 选择器 `.nl-pipe-settings-pipe > .nl-pipe-strip > .nl-settings-root-link`；点击 `setPipeSettings(rootId)` 并激活 root tabs；pointer.ts 对 `.nl-pipe-settings` 内 pointerdown 直接 return，避免 strip swipe 抢 pointer capture）。非 root fields 所有可继承字段留空=继承父级，placeholder/首 option 为 `继承:<computed>`（`inheritPlaceholder`）；SettingsRenderKey 增 `defaultLength`/`minLength`/`fieldsState`（含 raw+computed+parent traits 快照）确保父级变化刷新 placeholder；新增 defaultLength/minLength inputs + datalist + 校验。文档/帮助/i18n 同步（378 unit）。

95. **maxLength 100% 不溢出 + settings tabs 栏拖拽体验**：geometry 的 `maxLength`/百分比/defaultLength 参照从 strip 后 pre-scrollPadding 的 `visible` 改为 `inner`（strip + scrollPadding 后的可见内容长度，container units 也用 `inner`），因此横向 root 单 pane 拉到 100%（双击 trailing edge 或拖拽超过 100%）尺寸被夹到 `root.inner.width`，`root.contentWidth === inner.width`、`overflowX=false`；DOM 移除 root body 的 `scrollbar-gutter: stable`（它会额外占 ~10px 导致 100% 仍可滚动）。pointer 双击 edge 的 fit↔maxLength 目标与 container 同步改用 `parentBox.inner`；`maxLength:null` fallback 100% 也用 inner。settings 内嵌 tab 条拖拽复用普通 strip 交互语义：拖动 chip/header 时在 `.nl-settings-pipe > .nl-pipe-strip-tabs` 插入 `.nl-drop-line`（按剩余 chip 中点定位），条带加 `.is-drop-target`，源 chip 透明度 .32，靠近条带左右边缘自动滚动；拖到 pane body 时保留 `data-settings-drop` 并在 tabs 轨道镜像插入线；拖出内层 innerWrap 取消且不产生 detach/ungroup，仍不改 doc。之前 M6.45 的 X wedge 隐藏内菱形视觉已撤回（恢复所有内菱形段可见/淡色参考）。

96. **tabs/fields 整理 + 全局唯一 tabs 栏 + tabs tree + console inspector/launcher API**：全局字段新增 `singleTabsBar`（默认 false，schema `singleTabsBar` kind、DOC_GLOBAL_FIELDS、GLOBAL_FIELDS_FORBIDDEN_ON_NODES、set-single-tabs-bar 命令、validate/repair/serialize/clone 透传）；geometry `pipeHasStrip(pipe,isRoot,singleTabsBar)` 在启用时仅 root 保留 strip（含纵向 root），嵌套，`pipeIntrinsic`/`planPipeExpandOverrides` 同步；root fields Global 新增 select（`singleTabsBar`），`SettingsRenderKey` 增 singleTabsBar/tree/treeCollapsed；tabs 动作行移除重复的 Strip `<select>`（`stripPosition` 只在 fields Inherited traits 维护；strip-positions e2e 改从 fields 读取并按 geometry resolved trait 循环）。settings `tabs` 列表改为递归 tabs tree：`treeRows` 展开/折叠（`settingsTreeCollapsed` + `data-settings-tree-toggle`）、复选框 `data-settings-check`、focus、分组齿轮 `data-settings-open-pipe` 切换设置面板、任意后代关闭；`close-selected` 支持后代 id，`removeSettingsChild` 不再限制 direct child，选择清理用全部后代集合；`.nl-pipe-settings-list` 限制 max-height + 内部滚动避免树过大挤走 splitter。shell-web 新增 `api.ts`（`createNiriShellApi` 分层原语：`pane.search/list/get/activate/close/add`、`pipe.search/list/get/activate/close/ungroup/add/set`、`layer.search/list/get/activate`、`action.list/run`、`help()`；target=id/RegExp/query object；保留 legacy addPane/addPipe/runAction/close_all；host 增可选 `getDoc()`/`dispatch(commands)`，main/popout 接入），`inspector.ts`（`formatShellValue` 描述符安全格式化、`inspectOwnProperties` 分块可取消、不调用 accessor getter/Proxy get trap；`createInspectorSession` DOM 惰性树、再次展开实时重读、busy Cancel 按钮 `inspectBar` 绝对定位覆盖、rAF 分块；`entriesToText`），runner 新增 `runBrowserCodeEntries`/`runShellCodeEntries`，shell 输出从 `<pre>` 改 `.nl-shell-output` DOM 行 + `.nl-shell-entry`，`ShellState.entries?` 保留 transcript；shell 默认代码改用 `niri.pane.add("blank", ...)`；completions 增 pane/pipe/layer/action/help 顶层成员；i18n help/README/TODO 同步（384 unit / 128 e2e）。CodeMirror 仍仅保留可选 `@niri-layout/shell-codemirror` peerDependencies（不引入 React/eruda/devtools 整包）。

97. **full/pop-out action 目标消失回退父 DOM + 全局双击/长按时长字段**：fill overlay 渲染前若 `fillNodeId` 不可用（被 close/dissolve/移除或 layer detached），用 `applyDoc` 时从旧 doc 记录的 `fillFallbackChain` 找到最近仍存在且非 detached 的祖先节点并切换 `fillNodeId`（保持 `fillMode`/`fillScreen`；没有幸存祖先才退出并清 native fullscreen）；`expandedPipeId` 同样用 `expandedFallbackChain` 回退到最近可达的非 root pipe（否则清空）。demo pop-out 的 `restoreCommandsFor` 不再只认 `origin.branchId`：枚举 carrier root 当前所有顶层 survivors，逐个 `move-pane/move-pipe` 回 `sourceRoot` 原槽位（分支消失时把 `origin.branchSize` 赋给每个 survivor；分支仍在则仅恢复分支自身 size），`remove-layer` 清理 carrier，focus 原 active 或第一个 survivor pane，修复 pop-out 内 close/ungroup/auto-ungroup 后剩余节点在关闭窗口时被 remove-layer 孤儿化/lost 的问题（Layer/PiP/Window/Tab 统一）。新增全局文档字段 `doubleClickInterval`（默认 200ms，`set-double-click-interval`）与 `longPressDuration`（默认 500ms，`set-long-press-duration`；schema `duration` kind 正有限数、validate/repair/serialize/pickDocGlobalFields/commands/forbidden-on-nodes 全接入）；root Global fields 各配 `<input number>`（10..10000ms 校验）与节拍检测器 `.nl-settings-detector`（`settingsDetectorState` 运行时保存 samples：双击检测器按 pointerdown 配对采样双击间隔，长按检测器按住时不变形、pointerup 采样时长，平均 round 后同步输入框与命令，支持鼠标/touch/pen；关闭 settings 清状态）。pointer.ts 移除原生 `dblclick` 依赖，改为 pointerup 追踪 region key（splitter/label/chip/header）+ `resolveDoubleClickInterval(host.getDoc())` 自定义间隔，命中后 `setTimeout(0)` 延后执行以匹配 native `click,click,dblclick` 顺序（避免阻断第二下 click 的 label/settings/activation 语义）；settings 内 width handle/settings splitter 同样用 pointerup 自定义双击检测（`resolveDoubleClickInterval`）。长按逻辑改用 `longPressMsFor(kind)`：优先 `doc.longPressDuration`，其次 config override，默认 `resolveLongPressDuration` 500，作用于 splitter（mouse+touch+pen，`finishResize` release 判定）与 touch strip chip 长按拖拽（原 420ms e2e 等待改 620ms）。e2e 新增 full target close→parent pipe / ungroup→root fill 保持、pop-out close/ungroup survivor restore、timing fields 检测器+双击/长按行为测试（385 unit / 131 e2e）。

98. **settings 与通用 pipe 对齐 + 全局唯一 tabs 栏分组 + demo 顶栏重排**：settings 内嵌 pipe 的 `data-flow-mode` 跟随被设置 pipe 的解析 `flow`（`scroll` 时全部 settings pane 堆叠原生滚动并作为 scroll-spy 在滚动时实时更新 `settingsActiveTab` 与底部 chip `is-active`/`.is-settings-focus`；`tabs` 时隐藏非 active pane/splitter 并点 chip 切换、不滚动），面板因字段/节拍器变化重建时捕获并恢复 `.nl-pipe-settings-pipe > .nl-pipe-body` / `.nl-pipe-settings-embed > .nl-pipe-body` scrollTop、settings tabs scrollLeft 与 tabs tree scrollTop，且 fresh panel 才自动滚动到 activeTab，避免相机跳回开头；fields 所有枚举（resizeMode/titleDoubleClick/singleTabsBar/flow/stripPosition/newPaneType）改为原生 radio `.nl-pipe-settings-radio-group` 一键单选（`input[type=radio][data-settings-field=key]`，仍复用 `onSettingsChange`），`[data-settings-tree-toggle]` 点击区为 `--layout-control-size` 且箭头字号放大到 `1.55×`。demo `import json` 去掉 Cancel 按钮（Esc 关面板）；demo 顶栏改为单行横向滚动 `.actions{flex-wrap:nowrap;overflow-x:auto}` + 4 个无分隔线 `.toolbar-group`（state: Flow/Size/Theme/Density/Drag/Editor → layout: undo/redo/reset + addMany → context: scenario/lang/Copy JSON → popout），state 优先，`.add-panes-field select` 固定 86px。`singleTabsBar` 模式 root strip 由 `syncSingleTabsBar` 渲染递归分组树：每个嵌套 pipe 是 `--nl-group-color` 彩色 `.nl-single-tab-group`（色点 + 着色下划线 + `.nl-single-tab-group-header` 标签 + count badge + chevron，`data-single-tab-group=pipeId`、`data-single-tab-group-wrap`、`data-collapsed`/`data-active-path`、`aria-expanded`），默认展开、click 分组头仅切换 runtime `singleTabsCollapsed`（不进 doc/undo，`InteractionHost.toggleTabGroup`），折叠时若含 active pane 显示 Firefox 式 `.nl-single-tab-proxy` active leaf；叶子复用 `.nl-pipe-strip-tab`/`data-child-id`/`data-pipe-id` 与 `renderStripChip` context，点击走现有 activate、双击仍走 pointer doubleClick（M6.51 起 group header 支持拖拽与长按 settings；仍不参与 doubleClick/middle-click close），`+` 与 settings label 保持 pinned；唯一栏 reset `role=tablist` 当 singleTabsBar 关闭。i18n `dom.strip.group.*` 补齐；README/UX/TODO/demo README/i18n help 同步，新增 settings scroll/flow/tabs/radio + topbar + singlebar 展开/折叠/代理测试（385 unit / 132 e2e）。

99. **dropzone 去 body 染色 + JS shell single full-bleed surface + 根设置按钮**：non-root settings 尾部 `[data-settings-root-link]` 文案精简为 `Root settings` / `根设置`，样式改成类似 `.nl-shell-btn` 的紧凑描边按钮（`min-height: control-size - 8`、`border: 1px solid pane-border`、`border-radius: var(--layout-radius)`、无下划线、hover/tab 边框 accent）。拖拽视觉移除 `.nl-pipe.is-drop-target > .nl-pipe-body` 的整块 9–10% accent 染色（`packages/dom/src/styles.ts` 与 `packages/demo/src/style.css` 双处），保留 `.is-drop-target` 语义类，并在 `highlightDrag` 上写/清 `data-drop-target-kind`；`placePipeIndicator`/`placePaneZoneIndicator`/drop line 写 `data-drop-kind`（`pipe|strip|pane-move|pane-group|pane-hoist`）、`data-drop-pipe-id`、`data-drop-index`、`data-drop-target-pane-id`、`data-drop-mode`，`resetIndicator` 清空；edge insertion line 加粗到 4px + canvas 分隔 halo + 两端 caps（仅非 pane-zone），pipe body/空 pipe 目标显示指针旁 `.nl-drop-hint`（`dom.drop.intoPipe` = `Drop into {pipe}` / `放入 {pipe}`），pane move/reorder 仍保持无 hint；forced-colors 用 `Highlight`/CanvasText 给 drop cues，reduced-motion 覆盖 diamond/wedge parts。JS shell 重设计为 single full-bleed surface：`.nl-shell` 100% 高无 padding/card，body 只含 `.nl-shell-editor` 单一 editor/input 组件与 sr-only `.nl-shell-foot`（titleSlot 仍挂 `.nl-shell-bar` 的 runtime/Run/Clear/status；无 titleSlot 时 bar 留在 body 顶部）；`ShellEditor` 新增可选 `attachOutput(element)`，`shell-codemirror` 用 `OutputWidget` + `StateField` 把宿主持有的 `.nl-shell-output` 作为 block widget 锚在 doc 末尾（`ignoreEvent`、`eq` 保留 DOM/展开状态，EditorState doc 仍纯代码），textarea fallback 把同一 output 停靠在 `.nl-shell-editor` 共享 surface；`.nl-shell-output` 透明无卡片/无 max-height，CM 内由 `.nl-shell-inline-output` 顶部柔分隔，`.nl-shell-inspect-bar` 改 output 内 sticky 且只在 busy 时挂载（避免隐藏 inspects 文案污染 output textContent）；`.nl-shell-code`/`.cm-editor` 无边框圆角全填 pane。浏览器 runner `runBrowserCodeEntries` 改 **expression-first**：先尝试 `return await (\n${code}\n)`，仅在 `AsyncFunction` 构造 SyntaxError 时 fallback 程序体，使 `1+1`/顶层 `await`/`niri.pane.add()` 无需 `return` 显示结果同时保留显式 return；shell catch 错误为 `kind:"error"` inline。`shell-web` 新增 `shouldSmartRunCode`（保守单行/括号引号平衡/无悬空操作符），CodeMirror `Prec.highest` keymap 绑定 Enter smart-run（completion `"active"` 时让位）、Mod-k 清空，textarea 同步；`ShellEditorOptions.onClear?`。docs/UX 调研（Apple HIG/NN/g/WCAG/Dockview/Atlassian/VS Code/Anthropic/OpenAI + TempleOS/Typora/IPython/DevTools/Jupyter/Observable）写入 UX.md，i18n/README/TODO/demo README 同步，新增 shell single surface/smart Enter/Mod+K 与 dropzone 无 wash 测试（386 unit / 133 e2e）。


100. **根设置按钮真实化 + OKLab-only CSS token + 单栏树语义拖拽/长按/动效 + 设置焦点/ARIA**：non-root “根设置” 控件由 `<a href="#">` 改为真实 `<button type=button>`，CSS 选择器修正为 `.nl-root .nl-pipe-settings-pipe > .nl-pipe-strip > .nl-settings-root-link`（之前误写 `.nl-pipe-settings-embed > .nl-pipe-strip` 导致从未命中），样式对齐 JS shell `.nl-shell-btn` Clear（`min-height: control-size - 8`、`padding: 0 7px`、1px pane-border 边框、radius、无下划线、hover accent 边框、focus-visible 2px accent outline offset 1px，无背景色 swap）。CSS 颜色体系全面 OKLCH/OKLab：`packages/dom/src/styles.ts` 三主题 + 规则、`packages/shell-web/src/styles.ts`、`packages/shell-codemirror/src/index.ts`（主题 fallback 与 selection）、`packages/demo/src/style.css`（三主题 + blender mock）、`packages/demo/perf.html` 中所有 hex/rgb/rgba/hsl 转 `oklch()` 作者色，所有 `color-mix(in srgb` 改 `in oklab`；无旧浏览器 fallback。全局唯一 tabs 栏组色：删除固定 8 色调色板，`singleBarGroupHue(pipe)` 对稳定 `pipe.id` 做 FNV-1a 32-bit 取 0–360 hue，`applySingleBarGroupColor()` 无显式 `pipe.color` 时写内联 `--nl-group-hue`/移除 `--nl-group-color`，有 `color` 时内联 `--nl-group-color` 覆盖；主题定义 `--_nl-group-l`/`--_nl-group-c`（day .57/.15, night .76/.145, warm .57/.125），CSS `.nl-single-tab-group { --nl-group-color: oklch(var(--_nl-group-l) var(--_nl-group-c) var(--nl-group-hue,250)) }`。单栏拖拽/长按：`resolveSingleBarStripTarget()` 按命中的分组头（pipe 拖拽按 header 左右侧锚定父级兄弟；pane 拖拽按 header 左右侧插入组首/组尾）、叶子/proxy（用真实 `data-pipe-id` 锚定真实父 pipe，不会因微小拖动 ungroup）、组成员空白（owner group + 最近子项锚点）、root track（root + 最近项）+ `singleBarInsertionIndexFromAnchor()`（anchor 为被拖节点时返回原位）计算；`DropTarget` strip 增 `singleBar/rootPipeId/anchorId/after/visualAnchorEl`，drop line 用锚定元素 rect 相对 tabs 视口 + scroll 计算 translate 并写 `data-drop-scope="single"` / `data-drop-anchor-id` / `data-drop-after`，在 `.nl-single-tab-group-members` 上 `position:relative`，vertical root strip 补 group/members `flex-direction:column`。pointerdown 不再排除 `.nl-single-tab-group-header`，group header 作为 pipe chip 进入统一 `createNodeDragState`（label 用 `pipe.label`），click 仍切换展开由 `suppressNextClick` 区分；`finishDrag` 同父同 index 直接 no-op 不发命令（pane 仍激活）。长按：`NodeDragState` 增 `startedAt/longPressDragStarted/movedAfterDragStart`；鼠标按住未移动或触摸 pending 计时器起拖后未移动、经过 `longPressMsFor("chip")` 松手时，`onPointerUp` 判定 `pipeLongPress` -> `finishDrag(false)` + `suppressNextClick()` + `host.setPipeSettings(pipeId)`，不改 doc 不切折叠；移动后仍按拖拽提交。单栏展开/折叠动画：`pendingSingleTabsToggle` 由 `toggleSingleTabsGroup` 记录，`syncSingleTabsBar` 仅给刚切换 group 写 `data-single-tab-animate="expand|collapse"` 并清空，CSS keyframes `nl-single-tab-expand/collapse/chevron-down/up` 作用于 members/proxy/chevron（opacity + translate/scaleX + rotate，无 width/height），`[data-camera-motion="off"]` 与 reduced-motion 覆盖为 `animation:none; transition:none`。焦点/ARIA：`renderSettingsPanel` 在 `replaceChildren` 前按子索引路径保存 panel 内 activeElement（含 input/textarea selectionStart/End），重建后恢复并 `setSelectionRange`；`focusOpenSettings` 聚焦 active embed tab，`setPipeSettings`/`togglePipeSettings` 打开时聚焦、关闭且焦点在 settings 内时 `restoreSettingsFocus` 回到 group header/pipe label/active pane；`syncSingleTabsBar` 保存 group/leaf(proxy)/settings focus 描述符并在重建后恢复；group wrapper 每次 mount 递增唯一 `id="nl-single-group-${instanceId}-${seq}"` 并给 header 加 `aria-controls`；drop line/indicator/hint 加 `aria-hidden`。`themes.spec` 改断言 OKLCH；新增 e2e 覆盖 seeded hue + nested leaf drag 不 ungroup、pipe header drag + long-press settings + collapse animation 在 cameraMotion off 下禁用、settings 重建焦点保持与关闭焦点归还（386 unit / 136 e2e）；`UX.md` 增补 OKLCH token 体系、ARIA APG 审计、v0.2 架构对抗评审，`TODO.md` 增补 v0.2.0 路线表。


101. **P0 第一批落地（发布打包 + Token 收敛 + APG 语义 + LayoutIndex）**：保持版本 `0.1.0` 且不发布 npm——`bun run build` 依次用 tsc 构建 core/i18n/dom/shell-web/shell-codemirror 到 `dist/`（ESM + d.ts + sourcemap + declaration map），新增 i18n/shell-web/shell-codemirror 包级 `tsconfig.json`（包构建 `paths:{}` 使 workspace 依赖解析到已构建 dist 类型），所有包 `exports` 的 `bun`/`development` 条件指向 `src/`、`types/import/default` 指向 `dist/`，`main/types` 指向 dist，补 `repository`/`homepage`/`bugs`/`engines`/`publishConfig.access=public`/`files`；根 `build` 串联五包、`demo:build` 先 build 再 Vite（Vite 生产走 import→dist、开发走 development→src）。DOM 三主题块收窄为种子色 + 少量私有 mix 参数（`--_nl-tab-active-mix`/`--_nl-settings-active-mix`/`--_nl-splitter-mix`/`--_nl-splitter-active-mix`/`--_nl-resize-border-mix`/`--_nl-group-l`/`--_nl-group-c`），共享 token 块一次派生 `--layout-tab-active`/`--layout-settings-tab-active-bg`/`--layout-splitter-color`/`--layout-splitter-active-color`/`--layout-resize-border-color`；token scope 覆盖 `.nl-root, .nl-drag-ghost, .nl-drop-hint` 并扩展 night/warm/暗色媒体/density 选择器到 ghost/hint，删除 pointer `copyRootVars` 与 mount `copySettingsGhostVars` 全量 computed style 拷贝；删除 `--group-color` 别名统一 `--nl-group-color`（普通 strip 在 `record.el` 上由合法 `box.color` 校验后设置，否则由 CSS 回退 accent；single bar 仍 seed hue/显式覆盖；`cssColor` 魔改换成 `validCssColor` 用 `CSS.supports("color")`）。APG/ARIA：普通 strip 改 `role=navigation` + 按钮 `aria-current`（移除 tablist/tab/aria-selected）；single bar 叶子/设置按钮改按钮 + `aria-current`/`aria-expanded`/`aria-controls`；settings 面板 `id=domId("settings",pipeId)`、tabindex=-1；嵌入 settings 条带按 `settingsFlow` 分模式：scroll=`navigation` 按钮 `aria-current`，tabs=`tablist` 定向 + `tab`/`tabpanel`、`id`/`aria-controls`/`aria-labelledby`、roving tabindex、Arrow/Home/End 在 `bindSettingsInteractions` 的 panel keydown 中切换；`syncSettingsActive` 按模式维护 role/aria-selected/aria-current/tabindex；settings tabs tree `role=list` + 行 `role=listitem`；root/nested pipe `aria-label` 用显示名（root 保留 `Layer {displayName}`）；pane 用 `aria-labelledby` 指向自身 `pane-title-text` 或 `pane-title-slot` 唯一 id（`domId(kind,key)` 带 mount instance 前缀防主窗/PiP 冲突），active 改 `data-pane-active` 不再用 `aria-current`；文档 splitter 加 `tabindex=0`/`aria-label`/`aria-valuemin/max/now/valuetext`，pointer `handleSplitterKeyboard` 支持方向键/Home/End 调整（resize 模式成对 clamp，emit resize-pair；否则 resize-node）；settings splitter/width handle 加 tabindex+aria 值，panel keydown 支持 Arrow/Home/End 调高/调宽并同步 aria；mount 增加 `.nl-live-region[role=status][aria-live=polite]`，pointer 按解析后的目标/动作（detach/intoPipe/reorder/join/newPipe/hoist）去重播报，finishDrag/finishCornerResize 清空，drop visuals 已 `aria-hidden`。core 导出缓存 `LayoutIndex` 类型与 `layoutIndex(doc)`（treeIndexFor 公开封装），shell-web/api.ts allPanes/allPipes 改用 core `layerNodeIds` 遍历消除递归。测试更新 strips API active aria-current、ghost/hint 改为主题 token probe 对比，新增 chrome e2e「APG semantics: navigation strips, aria relationships, tree list, splitter keyboard and live drop announcements」与 core layoutIndex 缓存测试（387 unit / 137 e2e）。


102. **P1 起步 + DOM 渐进 API 收窄（M6.53）**：core 新增 `view.ts` 扁平语义投影——`createLayoutView(doc, { geometry?, state? })` 返回 `LayoutView`（`nodes: ViewNode[]` preorder flat list、`byId`、`layers`、`layerById`、`nodesByLayer`、`activeLayerId`/`activePaneId`），每个 `ViewNode` 含 `id/kind/parentId/layerId/depth/index/title/root/active/hidden/box?/flowAxis?/flow?/stripPosition?/paneType?/label?/color?/collapsed/settingsOpen/settingsTab?/fillTarget/expanded/scroll/children`；`ViewState`/`createViewState`/`updateViewState` 统一 runtime 字段（scrollOffsets、fillNodeId/fillMode/fillScreen、expandedPipeId、settingsPipeId、settingsActiveTab、singleTabsCollapsed、cameraCenter），`viewSingleTabsBar(view)` 辅助；导出 core index 并新增 `core/test/view.test.ts`（389 unit）。`shell-web/src/api.ts` 的 `allPanes/allPipes` 改用 `createLayoutView` + `nodesByLayer`（active layer 优先、补齐未挂载节点），去掉本地层递归。DOM 渐进 API 收窄：删除 `MountOptions.paneClass` 与 demo `paneClassOf`/`demoHooks.paneClass`，pane 自动写 `data-pane-type`（demo CSS/e2e 选择器改 `[data-pane-type=…]`/`[data-pane-type="…"]`）；删除 `PaneHeaderContext` 别名并从 dom 根导出移除，`PaneRenderContext` 收窄为 `{ paneId, pane, root, titleText, titleSlot }`（不再泄漏 body/content/header/title/actions/tail，`PaneParts` 仍供 `getPaneParts`）；`renderStripChip` 改为 `(node, content, context)`，库创建 `.nl-pipe-strip-tab-content[data-nl-part="chip-content"]` 内层 slot 并追加进外层 button，context 增 `chip`/`content`，默认文本也放进 content；pane/pipe/settings 关键节点写稳定 `data-nl-part`（`pane-root/body/content/header/title/title-text/title-slot/actions/tail`、`pipe-root/body/track/strip`、`settings-panel/embed/pipe`），新增 CSS `.nl-pipe-strip-tab-content` 弹性布局；补充 README/AGENTS/TODO 说明（389 unit / 137 e2e）。


103. **几何扁平化 + TUI 消费 LayoutView + 删除 scrollPlanForPane 别名（M6.54）**：core `NodeBox` 移除递归 `children: NodeBox[]`，改为 `childIds: NodeId[]`；层级 box 仍由每层 `LayerGeometry.boxes`（preorder 扁平数组）与 `LayoutGeometry.byId` 统一查询，`computeGeometry` 收集 preorder 时经 `childIds` + `byId` 遍历（仍保持 layer 隔离），hidden/tabs 子树 push 子 id，`dropIndexInPipe` 改为 `childIds → byId`。全仓适配：dom `pointer.ts`（edge 高亮 visible children、`placePipeIndicator`、`beginResize` index/next）、`mount.ts`（renderPipe hidden/visible 子循环、`syncSplitters` visibleChildren）、demo `main.ts` status widths、`term.ts` TUI 新增 `childrenOfBox(geometry, box)` 并让 `PaintContext` 持有 `createLayoutView(doc, { geometry })` 生成的 `LayoutView`（flow 与 chip title 读 `view.byId`，不再重复查 traits/拼接）；core tests `expand-dissolve`/`invariants.property`/`traits`/`strip-and-size`/`geometry` 全部改为 `childIds` + `byId`，`view.test` 断言 `NodeBox` 不再有 `children` 且 `LayerGeometry.boxes` 为 preorder flat。删除 `scrollPlanForPane` 别名与 core 导出，DOM/TUI/tests/`layoutDoc` 名称表统一改用 `scrollPlanForNode`。`TODO.md` v0.2 路线表同步状态（389 unit / 137 e2e）。


104. **P0/P1 清理批次（M6.55）：core 命令/keymap/API + 额外打磨**：core `LayoutCommand` 合并 7 个 `set-pipe-*` 为单一 `set-pipe-traits { pipeId, patches: PipeTraitPatch[] }`（tagged trait patch 数组，支持多 trait 原子修改；`inherit: true` 删除显式字段且不可与 value 同用；`null` 语义按 trait；校验未知/重复 trait 与所有值），移除 `insert-nodes`（仅测试使用，删除 union/validate/describe/reducer 与生成器分支）、把 runtime `scroll` 分离成 `LayoutRuntimeCommand`（`isRuntimeCommand(unknown)` guard，不在 undo union）、删除 `planPipeExpand` 兼容包装只保留 `planPipeExpandOverrides`；`LayoutDoc` 新增全局字段 `dragOutPopout?: "none"|"layer"|"pip"|"window"|"tab"`（schema/validate/repair/serialize/commands `set-drag-out-popout`/`resolveDragOutPopout`，不继承、禁止挂在节点），pointer 在拖出 `.nl-root` 且值非 `none` 时调用 `InteractionConfig.onDragOut({nodeId,isPipe,sourcePipeId,popout})`，返回 true 跳过默认 wrap/root 移动（demo 聚焦后调用 `openPopout`）。keymap：`DEFAULT_ACTION_KEYS` 从 core 移到 `demo/src/keymap.ts`（term.ts 保留本地 TUI action 表用于 only-core 边界与 parity 测试），core `DEFAULT_KEYBINDINGS` 仅 layout；`resolveLayoutKey(input, {modifier?: "Alt"|"Control"|"Meta"})` 可配 modifier，`InteractionConfig.keymapModifier` 接入 pointer 键盘门控。shell-web：`ShellApiError(code, details)` 结构化错误；统一 target resolver（`kind` 支持、RegExp g/y 克隆避免 lastIndex、未知字段不匹配、closure 方法不依赖 this、pipe.closeChildren 默认活动 root）；去除顶层 legacy `addPane/addPipe/runAction/close_all/closeAll` 与 `PaneInfo.type` 别名，`pipe.set` 仅处理 `!== undefined` 字段并生成单个 `set-pipe-traits` + size 批次，`PipeInfo` fallback；completions/help/default shell 代码/e2e 同步改用 `niri.pane.add/pipe.add/action.run/pipe.closeChildren`。DOM 额外打磨：`MountOptions.onResetAll` 在 root settings strip 渲染 `.nl-settings-reset-all` Reset all 按钮；`MountOptions.paneTypes` 支持 `builtin` 标记，settings newPaneType 分 `[data-pane-type-row=builtin|host]` 两行（demo `BUILTIN_PANE_KINDS=["shell","blank"]` 优先且顶栏 select 同序）；`--layout-settings-pane-max-height: max-content` 限制 settings pane 最大高度由 CSS 配置执行（JS px 上限只用于非 px 配置），双击 splitter 恢复 fit/max-content；edge hitbox `--layout-edge-hit-size` 调为 control*0.8，corner hit dustance 调为 max(12, control*0.55)；settings tree checkbox/select-all 改为 `syncSettingsSelectionUi` 局部更新（不重建面板）。root 样式/全局 token 更新见 TODO；测试更新 379 unit / 138 e2e。


105. **P1 续批（M6.56）：DOM 命名空间拆分、物理模块拆分、pane 类型工厂、demo preferences/flush**：DOM `MountOptions` 改为命名空间分组 `{ doc, geometry, camera, appearance, interaction, hooks, callbacks }`（`mount-options.ts` + 内部 `resolveMountOptions` 扁平化；旧扁平字段已删除，demo/popout/surface/perf/shell 全部迁移）；`LayoutHandle` 改为根 `{ element, layout, dom, controls, overlays, destroy }`（`layout-handle.ts`；`layout` 管 doc/geometry/options/update/setOptions/onUpdate/invalidate，`dom` 管 get*Element/get*Parts，`controls` 管 theme/density/camera/focus/activate/scroll/splitters/dragPreview/exclusive，`overlays` 管 settings/fill/expand），仓库内所有调用与 e2e inline cast 已迁移；DOM 根导出删除内部 `createInteractions`/`createAutoScroller`/`createFrameScheduler`/`createSizeWatcher`。物理拆分：`mount.ts` 抽出 `settings-fields.ts`（fields form 与节拍检测器上下文）、`single-tabs.ts`（全局唯一 tabs 栏渲染上下文）与 `mount-options*.ts`；`pointer.ts` 抽出 `drag-preview.ts`（主题化 label/DOM ghost 与身份剥离，settings ghost 共用）、`single-bar-target.ts`（单栏拖拽命中/锚点/插入线纯辅助）、`gestures.ts`（double-click tracker、pointer capture/release、`isLongPressRelease`、window pointer drag、pointer 距离），pointer/settings 的 double-click 与 ghost/capture 已共用。正式 pane 类型工厂 API：`createPaneTypeRegistry(definitions, { fallback?, resolve? })` + `PaneTypeDefinition`/`PaneTypeRegistry`/`PaneTypeOption` 从 dom 根导出；无 `renderStripChip` 定义的 registry 不会返回该 hook（保留默认 chip 文本），demo `createDemoPaneHooks` 改建在 registry 上并通过 `hooks.paneTypeRegistry` 挂载（内置 `shell`/`blank` 第一行、宿主类型第二行）。demo 新增宿主 `preferences` root settings tab（theme/density/dragPreview/shellEditor/language/Flush layout edges/Allow layout overflow，独立 localStorage，不进 LayoutDoc）与 `#layout[data-flush="true"]`/`[data-overflow="visible"]` 样式；e2e 更新 settings tabs 数量/顺序与新增 preferences 测试（381 unit / 139 e2e）。

106. **demo 自动语言检测（M6.57）**：`demo/src/i18n.ts` 新增 `LocalePreference = AppLocale | "auto"`、`LOCALE_PREFERENCES`、`appLocaleForLanguageTag` / `appLocaleFromLanguages` / `detectBrowserLocale` / `resolveLocalePreference` / `loadLocalePreference`；无存储或存储 `auto` 时按 `navigator.languages`（缺省 `navigator.language`）顺序取首个受支持语言：中文变体 `zh`/`zh-CN`/`zh-SG`/`zh-Hans`/`zh-TW` 等映射 `zh_CN`，英文变体映射 `en_US`，不支持的语言跳过并最终回退 `en_US`。显式 `en_US`/`zh_CN` 持久化后覆盖自动检测；工具栏与 root `preferences` 语言下拉首项为 `auto`（`demo.locales.auto` = Auto (browser) / 自动（浏览器）），选回 Auto 立即按当前浏览器语言解析，主窗口监听 `languagechange` 在 Auto 模式下实时切换 i18n/`html lang`/设置与状态栏。popout 启动同样走 `loadLocale()` 自动检测；新增 `packages/demo/test/i18n.test.ts` 与 e2e 中文浏览器模拟/实时切换/覆盖持久化测试（385 unit / 140 e2e）。


## 测试

- **单测**：`packages/core/test` + `packages/i18n/test` + `packages/shell-web/test` + `packages/shell-codemirror/test` + `packages/demo/test`，`bun test`
  （`bun run test`；当前 389 pass）。core `tree-index.test.ts` 覆盖 WeakMap 索引、共享 mutable helpers、跨 doc 失效。新命令/字段必须同时补 `commands`、`validate`、
  `history`（影响 undo 时）与 `invariants.property.test.ts`（fast-check，固定 seed）。
  `resize-node`/`resize-pair` 的夹取按节点轴向上限：pipe 用 `minPipeSize/maxPipeSize`，pane 用
  `minWidth/minHeight` 或 `CommandBounds.minPaneWidth/minPaneHeight`（与 CSS 变量对齐）。
  `resizeMode` 只接受 `"extend" | "resize"`；`flow` 只接受 `"scroll" | "tabs"`；
  净室开发不保留旧版本迁移、旧字段归一化或兼容别名。
- **不变量**：随机 doc + 随机命令序列（含非法命令），每步断言 id 唯一、无环、pane 不重复、
  active 有效、几何不重叠、serialize→repair 稳定、`applyCommand` 不改入参。
- **DOM e2e**：`packages/demo/e2e`，选择器只用 `[data-node-id]` / `[data-pane-id]` / `[data-layer-id]` /
  `.nl-*`；有 transition，几何断言用 `expect.poll`；取消手势用 `PointerEvent("pointercancel")`。
  `extras.spec.ts` 覆盖 root strip/设置 tab/批量操作/pipeName 滚轮与拖拽/中键关闭/双击全屏/三指滚动；
  `edges.spec.ts` 覆盖单击无效/长按直接切全局 extend↔resize、拖动不误切、双击 fit↔maxLength（null 无限制→100%）、
  节点本地 CSS 圆角虚线/方向渐变（peer/active/调整、两 pane / 两 pipe、无 overlay divs）、末尾 trailing edge（extend-only）、触屏 tap 无效+长按切模式；
  `settings-actions.spec.ts` 覆盖默认 root niri、不透明设置 tab、Full niri 不溢出、Web fill/Screen 区分、
  Expand 尺寸/滚动保持/Esc 恢复、flow:tabs 隐藏 DOM/切换、Ungroup + undo、单一 `--layout-radius` 覆盖；
  `workbench.spec.ts` 覆盖顶栏清理、shell 编辑器 plain textarea fallback 切换、窄 pane 标题槽/容器查询（runtime select 隐藏、≤150px 图标按钮 ▶/⌫、尾标不挤压、Run/Clear 可点）、两套 dragPreview、快捷键在 settings panel keys tab 重绑/持久化/Reset、历史 pane、JS shell、CodeMirror 默认快捷键（Shift+Backspace 整行、Alt+Space 补全）与 CodeMirror keys section
  （browser 执行/typing guard/无 bridge 报错；CodeMirror 高亮/niri 补全/懒加载 async chunk）、pane/pipe parts 与 pane 头栏按钮、pane 拖出自动 wrap + 两个
  单成员 pipe 重组、默认新增 = JS shell + `niri.addPane()` 启动其它 pane（显式 kind 优先于自定义 title 前缀）、X 菱形方向生成竖向/横向子 pipe、
  X 高亮按同向 action 是否相同（action 相同→整块 X 楔形；不同→仅内菱形 kite 小段、外 X 用 edge 线）、reorder 用管道 edge 插入线无 hint、
  同轴内嵌多层 strip + 匹配轴外层重排、同向新建 pipe 保留原 pane 宽度、Shift+菱形 hoist 到最近同轴祖先、
  两 pane 组拖出一个 pane 自动 ungroup、root dropzone 不涂 body 底色、使用 edge 插入线 + data-drop-* 、组合/解体宽度记忆；
  `strip-positions.spec.ts` 覆盖 root 条带四边循环几何、纵向条带 chip 拖拽重排/splitter 不盖条带、嵌套顶条带；`strips.spec` 另覆盖 title/tab 统一拖拽（ghost 样式一致、title→tabs 栏、tab→滚动区 X zones）、`+` 溢出才显示阴影；
  `chrome.spec.ts` 覆盖 fields 三 section（含 defaultLength/minLength 校验与继承、非 root 仅 tabs+fields + 继承 placeholder + root link 跳转）（identity/global/inherited、Global 含 resizeMode+titleDoubleClick、maxLength 空=null、datalist 无 none、newPaneType 选项默认 JS shell 与继承）、newPaneType 驱动所有默认新建入口（空布局点击/settings + Pane/Alt+T/Alt+Shift+T/strip +/JS shell 省略 kind 的 addPane/addPipe，显式 kind 优先）、内嵌竖向多 pane settings pipe（外层舞台 + 内层默认 720px 居中 pipe、受 root maxLength 上限约束且窄屏铺满；root 4 分区 tabs/fields/keys/import 为受保护 fit-content `.nl-settings-pane` 全部可见、可滚动；fields 原生表单/datalist/校验/继承；宽度手柄拖拽/双击重置且保持居中；settings 内 reorder 同 ghost、splitter resize/双击 fit、标题栏与 chip 拖出取消、不可解散/不改 doc）、primary 按钮对比度、条带文字 line-height 防裁剪，与 root Layers 注入、Layers 面板在 `.nl-root` 顶层、
  空布局不产生滚动溢出、
  NO PANES 点击空白新增 pane + 激活 border 不被滚动区裁切、pipeName 保留大小写、JS shell `close_all()`；
  `helpers.ts` 提供 root settings Close all 清空与宿主按钮点击 helper；
  `themes.spec.ts` 覆盖 auto 日夜跟随 prefers-color-scheme、三套主题循环/持久化/键盘 T；
  `design.spec.ts` 覆盖 density 预设/独立变量覆盖/按钮 32px、统一 gap + 每 pipe gap 继承、flow 继承与显式覆盖、
  相机动画默认/曲线/关闭、pipeName 滚轮激活时相机跟随、activate(target, options) 的 Pipe/Pane 解析与 camera 策略、center/center-follow（嵌套横竖管道居中、关闭面板后滚动、手动滚动不拦截、关闭 follow 恢复 none）；
  `extras.spec.ts` 覆盖标题默认双击（niri/root native）、全局 titleDoubleClick=web/screen/niri 行为；`scenarios.spec.ts` 覆盖 code-graph↔blender 场景与 mock 面板、顶栏类型+数量+`+` 批量添加（iframe 8→16、blank ×5）、iframe srcdoc/沙箱/渐进压测/undo 清理、en_US↔zh_CN 纯 JSON i18n（chrome/settings/strip/splitter/shell/help/persist）、Alt 默认快捷键与 settings keys tab、iframe title 地址栏/reload + tall body frame 填满、Copy/Import JSON 纯 LayoutDoc 且 `Pipe.maxLength` round-trip（shortcuts localStorage 独立）；`interactions/strips` 还覆盖背景 flowAxis 滚轮、Alt+ArrowLeft 不导航、strip `+` 只在溢出时显示阴影、ghost 随 day/warm 主题、empty 布局单 pane 拖 root 空白保持垂直 pipe；`interactions.spec.ts` 四种 pop-out 弹出 active root 分支并在 close 恢复（Layer toggle、window/tab/PiP、直接 shell 分支、serialize 不含 carrier）；`edges.spec.ts` 断言 fade opacity=0.5、resize 连体 bbox（`.is-edge-pair`/共享边 border 0/只留外侧圆角）、edge 命中带随 density calc、四对角点拖拽（`resize-nodes` 单 undo）。当前 e2e 140 pass。
  `demo/test/term.test.ts` 覆盖 TUI parser（ESC/CSI/多键）、Web/TUI keymap parity、focus/move/resize/flow/strip 四边/增删/图层/面板与 CLI scripted 烟测。
  core `traits.test.ts` 另覆盖 defaultLength/minLength 默认/继承/命令/序列化/几何夹取与 singleTabsBar 全局字段/geometry strip 隐藏；shell-web/test 覆盖 getter 安全格式化、分块取消 inspectOwnProperties、pane/pipe 原语 search/activate/set；core `actions.test.ts` 覆盖共享键盘解析、动作 planner（focus/move/resize/close/toggle/cycle）、`insertionCommands` 与 core/DOM 默认几何对齐；`traits.test.ts` / `max-length.test.ts` 覆盖 resolvePipeTraits（7 项可继承：flow/gap/stripPosition/maxLength/defaultLength/minLength/newPaneType；无 resizeMode）、全局 resizeMode 与 titleDoubleClick（resolve/commands/geometry 所有 pipe/文档级 validate/serialize/repair）、newPaneType 三态继承/null 重置 shell/空串非法、三态继承/缓存、gap 几何与序列化、maxLength CSS 长度解析/默认 100% 上限/null 无限制/拒绝 none/命令与校验；`history.test.ts` / `commands.test.ts` / `invariants.property.test.ts` 覆盖 set-title-double-click 与 set-pipe-new-pane-type（含 undo/redo 与随机命令序列，op 范围 0..29）；
  `strip-and-size.test.ts` 覆盖 stripPosition 四边几何/inner/scroll/drop/expand 与 group/wrap/dissolve/move 尺寸记忆。
  core `expand-dissolve.test.ts` 覆盖 dissolve 命令、默认命名与 `planPipeExpand` 数学性质（fast-check
  随机树证明所有 path/subtree 边都等于 parent innerFlow 且几何不重叠）；`geometry.test.ts` 覆盖
  `flow:"tabs"` 只显示当前 tab、隐藏占位、activePane 切换、空 tabs、内嵌隐藏子树与 fit intrinsic。
- **性能**：`perf.html` 暴露 `window.runPerf(n)`，`packages/demo/perf.ts` 驱动打印 p50/p95。
- 顺序：`typecheck → test → demo:build → e2e → perf`。

## 文档同步

| 改了什么 | 要更新 |
| --- | --- |
| 模型/命令/API/选项/CSS 变量/弹出形态 | `README.md`（使用面） |
| 交互行为（手势、键盘、提交时机） | `README.md` 手势表 + 本文件「实现要点」 |
| 需求、范围、取舍、里程碑 | `TODO.md` |
| 开发流程、测试方式、平台约定 | 本文件 |

## 平台与工具约定

- Bun 1.4.x；`bun:test`、`bunx`、`bun run --cwd` 可用，不要假设 `bash`。
- 跨平台路径用 `node:path` + `node:os`，不要硬编码 `/tmp`、`/`。
- 删除用 `trash`，禁止 `rm`。
- 构建产物（dist）未启用：`exports` 直接指向 TS 源码，由 Vite/Bun 消费；发布前补 M8。
