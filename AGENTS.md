# niri-layout 开发指南（AGENTS.md）

本文件是**本仓库的开发者速查**：结构、命令、边界、不变量与关键坑。调用者文档在
[`README.md`](./README.md)，详细行为/设计笔记在 [`docs/architecture.md`](./docs/architecture.md)，
UX/ARIA/调研在 [`docs/UX.md`](./docs/UX.md)，路线在 [`TODO.md`](./TODO.md)。

## 0. 通用约定（所有任务先遵守）

- 当前版本统一 **`0.1.0`**（根与各包 `package.json`、`LAYOUT_VERSION`、demo storage key 同步）；
  **本轮不发布 npm**。净室开发：不保留旧 schema 迁移、旧字段别名或兼容 CSS 类；不兼容变更按 SemVer bump major。
- 文档/注释中文说明为主；API/CLI/CSS/数据 id 保持英文稳定标识。不要翻译 `LayoutDoc` 中的数据文本、pane title、command/action id、CSS class。
- `LayoutDoc` 必须可序列化：不放 DOM/函数/Promise/滚动/拖拽/测量/runtime 状态。宿主偏好、快捷键覆盖、settings 开关、fill/expand、拖拽预览都是 runtime/host 状态。
- `applyCommand` / `applyCommands` 纯函数：非法/无变化必须返回同一个 doc 引用；不可变 doc 可安全用于 WeakMap 缓存（`LayoutIndex`/traits）。
- 几何唯一来源是 core `computeGeometry`。DOM 只写 transform/尺寸，不推导位置；唯一允许回写的是 `.nl-pane-content` 高度测量（`"fit"`）。
- 改完代码最低验证：`bun run typecheck && bun run test`；改 DOM/交互/样式必须再 `bun run demo:build && bun run e2e`。
- 脚本用 `bun run <script>`（或 `bunx playwright ...`）；**不新增 `.sh`** 或 `.mjs`/`.py` 构建脚本。删除文件用 `trash`，禁止 `rm`。
- 不提交生成产物（`dist/`、包 `src/` 中误生成的 `*.js`/`*.d.ts`/`*.map`、Playwright `test-results/`）。
- 样式颜色统一 OKLCH/OKLab：作者色用 `oklch(...)`，混色用 `color-mix(in oklab, ...)`；禁止新增 hex/rgb/hsl/in srgb（demo/perf/shell/dom 同步）。
- 改 model/命令/API/CSS/交互时按「文档同步」更新 README、AGENTS/docs、TODO。

## 1. 模型速记

```text
Layer (z 栈, 每层独立 niri 实例; rootId/activePaneId/visible?/detached?; 无 style)
  └─ Pipe (flowAxis x|y; 标签组 + 滚动隧道; flow scroll|tabs; label=pipeName, color, children)
       ├─ Pane { title?, paneType?, size?, crossSize?, minWidth?, minHeight? }
       └─ Pipe (嵌套分组)
```

- **Pipe = TabGroup**（无独立 Tabs 节点）。`flow:"scroll"` 沿 `flowAxis` 排布/原生滚动；`flow:"tabs"` 只显示 active tab（其余保留 DOM 但 `.is-tab-hidden` 零尺寸占位）。
- 每个 pipe 都有非空 `label`：root 默认 `niri` / `niri 2`…，嵌套默认 `Group N`；非 root 单成员 pipe 不显示 strip（父 chip 显示唯一成员 title，保留 `pipeName`）。横向 root pipe 永远显示 strip。
- `stripPosition: bottom|top|left|right`；strip 在 `.nl-pipe-body` 外固定，不随内容滚动。`scrollPadding` 内缩 + strip 扣除后的 `NodeBox.inner` 是所有布局/命中/滚动/Expand 的共同盒。
- **7 个可继承 Pipe traits**：`flow`、`gap`、`stripPosition`、`maxLength`（默认 `"100%"`，显式 `null`=无限制）、`defaultLength`（root x `"50%"`，纵向 `"fit"`）、`minLength`（默认 `null`）、`newPaneType`（默认 `"shell"`）。省略=继承、显式覆盖、`null`=重置。统一走 `resolvePipeTraits`（按不可变 doc WeakMap 缓存）。
- `size` 沿父 `flowAxis`（`number|"fit"|"fill"`）；省略用解析后的 `defaultLength`；显式/默认都按 `minLength`/`maxLength` 硬夹（min 优先）。`crossSize` 沿交叉轴（x 父默认 `100cqmin`，y 父默认 `"fill"`）。
- **全局文档字段（不继承，禁止挂节点）**：`resizeMode`（`"extend"` 默认 | `"resize"`）、`titleDoubleClick`（`"niri"|"web"|"screen"`）、`singleTabsBar`、`doubleClickInterval`（默认 200ms）、`longPressDuration`（默认 500ms）、`dragOutPopout`（默认 `"pip"`；`"none"` 禁用拖出弹出）、`inputPriority`（默认 shortcuts/gestures 都是 `["layout","pane","host"]`）。
- 命令：`insert/remove/move/wrap/group-*`、`insert/remove/move/dissolve-pipe`（`move-pane`/`move-pipe` 支持可选 `keepSourcePipe: true` 保留源 pipe 不自动 ungroup，供浮动切换/精确还原）、`focus-pane`、`resize-node(s)/pair`、`set-node-size`、`set-pipe-traits`（tagged patch 数组，`inherit:true`）、`set-resize-mode`、`set-title-double-click`、`set-drag-out-popout`、`set-single-tabs-bar`、`set-double-click-interval`、`set-long-press-duration`、`set-input-priority`、`reset-layout { doc }`（整文档替换，恢复出厂设置也必须走此可撤销原语）、`insert/remove/move/focus-layer`（`insert-layer` 可带 `index`）、`set-layer-visible`、`set-layer-detached`；运行时 `scroll` 用 `isRuntimeCommand` 排除 undo。
- 新 pipe 自动身份：宿主/DOM 新建 pipe 不指定 `pipeName`/`color` 时用 core `autoPipeIdentity({ id, takenLabels: siblingPipeLabels(doc,parentId), colorNames })`：id FNV-1a → OKLCH hue，颜色为 `oklch(var(--_nl-group-l, 0.57) var(--_nl-group-c, 0.15) hue)`（L/C 由主题 token 控制）；`pipeName` 取 `dom.pipeHueColors.<key>`（红/橙/黄/绿/青/蓝/紫，中文不带“色”）；同父直接子 pipe 重名时轮询其余颜色词，全占满后加数字 `红1`…`红10`。

## 2. 仓库结构

```text
packages/core/src/
  doc.ts schema.ts validate.ts commands.ts history.ts navigate.ts geometry.ts actions.ts
  operations.ts view.ts keymap.ts index.ts
packages/floating/src/  纯 FloatingDoc/命令/几何 + DOM 控制器（不依赖 core/dom；独立可选包）
  model.ts commands.ts geometry.ts index.ts dom.ts styles.ts i18n.ts
packages/dom/src/
  mount.ts mount-options.ts mount-options-resolve.ts layout-handle.ts pane-types.ts
  settings-fields.ts single-tabs.ts single-bar-target.ts gestures.ts drag-preview.ts
  pointer.ts scroll.ts resize.ts activation.ts surface.ts styles.ts dom.ts i18n.ts easing.ts
packages/shell-web/src/       textarea-first shell host / state / API / inspector / runner
packages/shell-codemirror/src/ 唯一 CodeMirror 6 适配层（dynamic import, peer deps）
packages/i18n/                locales/en_US.json zh_CN.json + zero-dep helper
packages/demo/                Vite 验收 demo + src/{main,layoutDoc,demoHooks,extraPanes,demoHistory,floatingDemo,keymap,term,scenarios,blenderScenario,i18n}.ts + e2e/
docs/                         UX.md architecture.md
```

## 3. 命令与包边界

```bash
bun install
bun run typecheck           # 全仓 strict tsc
bun run test                # core/dom/i18n/shell-web/shell-codemirror/floating/demo/test
bun run build               # 6 包 tsc → dist（ESM + d.ts + map）
bun run demo:build          # build + demo Vite build
bun run e2e                 # Playwright（preview :4173；自动构建需先 demo:build）
bun run perf                # 性能基线 100/500/2000 pane
bun run term                # TUI 渲染器（--interactive）
```

- **core**：零运行时依赖、零 DOM、无 `Date.now()/Math.random()` 参与 id；必须能 Node/Bun/Worker 运行。所有几何/命令/查询集中在此。
- **dom**：只依赖 core + 内部 i18n；只用原生 API（Pointer Events、`setPointerCapture`、`ResizeObserver`、rAF、原生滚动、transform、CSS 变量）；不导出组件/框架。
- **floating**：可选经典堆叠浮窗包；纯入口无 core/dom 依赖（内部 i18n 仅供 DOM 默认文案），`/dom` 原生 Pointer Events/`setPointerCapture`/rAF，`/styles` OKLCH token；`FloatingDoc` 不进 `LayoutDoc`，宿主自己组合 undo；不依赖第三方窗口库（`wmkit`/`deskpane`/`donneko`/`dockview` 审计见 TODO/UX）。
- **shell-web**：零外部运行时依赖；textarea 先挂载，`loadEditor` 可选异步升级，失败保留 textarea；`ShellStateStore`/宿主机 `getDoc`/`dispatch` 注入。
- **shell-codemirror**：仓库中唯一 import CodeMirror 6 的包；CM 模块必须列 `peerDependencies`（devDependencies 仅供本仓类型/测试），内部动态 import。
- **i18n**：纯 JSON 词典 + 零依赖 helper；DOM/shell/demo 接受 `{ t, locale?, revision? }` 注入；默认 en_US。
- **demo**：不发布；`packages/demo/src/term.ts` **只能 import core**（TUI 无头边界）；demo 仅在 `demoHooks` 等处接入 shell 包。
- 条件 exports：`bun`/`development` → `src/`，`types/import/default` → `dist/`；新增可选大依赖必须独立包/入口，不塞进 core/dom 主入口。

## 4. 不变量与实现边界

- 稳定 id；树无环；每层单 root pipe；pane 最多放置一次（`validate` 报告未放置 pane）；每层 activePaneId 指向该层 pane（空布局为 null）；`activeLayerId` 指向 live 层（`visible !== false && !detached`）；`applyCommand` 自动 fallback，且文档至少保留一个 live 层（createLayout/repair 保证；隐藏/解除 detached/移除最后一个 live 层被拒绝）。
- `NodeBox.childIds` 扁平 + `LayerGeometry.boxes` preorder 扁平 + `geometry.byId`；不要恢复递归 `children` box。
- **Layer Phase 1（visible / 顺序 / host 背景）**：`Layer { id, rootId, activePaneId, visible?: false, detached?: true }`，删除 `Layer.style` / `LayerStyle` / `set-layer-style`（未知旧 `style` 被当前 schema 拒绝并由 repair 丢弃）。`visible` 省略=true；live = `visible !== false && !detached`。`set-layer-visible`：隐藏 active 层回退到最顶层 live 层；show 不抢焦点；`focus-layer` 拒绝 hidden/detached；`focus-pane` 可更新隐藏层自己的 `activePaneId` 但绝不把 `activeLayerId` 指向隐藏层（detached 同理）；`layer-prev/next` 跳过 hidden/detached；`insert-layer` 默认追加顶部并支持可选有限 `index`，插入 hidden 层不改变当前 live active；`remove-layer`/hide/detach 不能让文档失去最后一个 live 层；validate 报错、repair 会将顶层非 detached 层恢复可见并选 live active。`layers` 数组顺序即 z；DOM 每次 render 只在相对顺序不一致时重排 `.nl-layer`（避免 pointer capture 丢失），zIndex = index+1，背景槽 `.nl-background` z0。隐藏层**不能 unmount**：保留 DOM/编辑器/滚动状态，`data-layer-hidden="true"` / `.is-layer-hidden` + `inert` + `aria-hidden=true`，CSS `visibility:hidden!important; opacity:0!important; pointer-events:none!important`；仍参与 render 以保持文档/状态同步，但不接收输入/focus/ARIA。`renderBackground(slot,{root})` 挂载在 `.nl-root > .nl-background[data-nl-part="background"]`，位于所有层后方、`pointer-events:none`、不写入 doc；`destroy` 调用 cleanup 并移除槽。`filterDocForLayer` 删除 `visible`（detached 弹窗总能显示自己的层）；`ViewLayer.visible` / shell `LayerInfo.visible`、`LayerSearchQuery.visible`、`layer.set(target,{visible,index})` 同步；TUI 跳过 hidden/detached。不要给 Layer 加 render factoryFunc/闭包；任意内容用 `paneType` registry/hooks 或 host slot。
- **Floating Phase 2（可选包 `@niri-layout/floating`）**：`FloatingDoc { version, windows[], focusedId }`（`windows` 数组顺序即 z 底→顶；`FloatingWindow.bounds` 永远是 normal 恢复矩形；`state?` 省略=normal；`minimized` 保留 DOM/几何但不可见；`focusedId` 只能是 `null` 或非最小化窗口 id）；`FLOATING_VERSION` 读 `packages/floating/package.json`。`applyFloatingCommand` 纯函数（非法/无变化返回同一引用）；命令 `add-window`/`remove-window`/`focus-window`（raise+恢复 minimized）/`blur-window`/`move-window-in-stack`/`set-window-bounds`/`set-window-state`/`update-window`；`focus-window`/`blur-window` 用 `isFloatingFocusCommand` 可排除 undo。`validateFloatingDoc`/`repairFloatingDoc`/`serializeFloatingDoc`/`deserializeFloatingDoc` 与 core 同规则；几何 `resolveFloatingGeometry(doc,{workAreas|getWorkArea,minWidth,minHeight})` 把 normal 矩形完整夹进工作区并满足 minSize、maximized=工作区、minimized `visible:false`；`resizeFloatingRect` 8 向夹取、`resolveFloatingSnapTarget` 左右半屏/顶边最大化。DOM `mountFloating({root,doc,renderWindow,onCommand,getWorkArea?|workAreas?,minimizedDock?,snapThreshold?,i18n?,theme?,density?,onFocusChange?,onRequestClose?,onRequestPopout?,onRequestDockBack?})` 是 controlled mount：创建 `.nl-floating-root`（需挂在定位容器，demo 挂 `.nl-root`），每个 id 创建一次 `<section role=dialog aria-modal=false>` + 标题栏/按钮/8 缩放把手/body，最小化保留 DOM 用 `hidden`+`inert`+`aria-hidden`，`renderWindow(id,slot,window)` cleanup 只在关闭/destroy 调用；根上 stopPropagation 隔离布局指针/键盘/滚轮/focusin。指针手势 4px 阈值、`setPointerCapture`、rAF 合帧预览、pointerup 单命令提交、Esc/pointercancel/blur 取消；标题栏双击最大化；方向键移动（Shift 1px）/Ctrl+方向键缩放；dock 点击 `focus-window` 还原聚焦；`onRequestPopout`/`onRequestDockBack` 回调存在时才创建对应按钮；`FloatingHandle` 含 update/setI18n/setTheme/setDensity/focusWindow/blurWindow/minimize/restore/toggleMaximize/closeWindow/getWindowElement/getWindowBody/destroy；`createFloatingFocusArbiter({setLayoutInputExclusive,onChange?})` 让 floating 焦点设置 `handle.controls.setInputExclusive(true)`、layout 焦点释放。demo 用 `DemoHistory` 组合 `{layout,floating}` 快照实现单步 undo（拖/缩放/停靠回布局）；`FloatingDoc` 独立存 `niri-layout-demo/v0.1.0/floating`，导出 JSON 顶层 `floating` 可导入导出；布局命令程序化 focus 恢复期间用 `syncingDom` 防止误触浮动 blur；`floatingOpen=false` 时布局 focusin 不修改 floating.focusedId。demo Floating 工具栏动作 `inKeys:false`。**布局 pane/pipe ↔ 浮动层切换**：demo 动作 `toggle-floating` 默认 `Alt+V`（Keys 可见可重绑，`DEFAULT_ACTION_KEYS["toggle-floating"]`；`term.ts` 纯 core 不实现浮动所以不加入 `TERM_ACTION_KEYS`）；`window.__niriDemo.toggleFloating(nodeId?)` 支持任意 pane/pipe id。浮出当前活动 pane（或指定 pipe）时创建唯一 `detached:true` carrier layer/root pipe，`move-pane`/`move-pipe` 带 `keepSourcePipe:true` 移入并 `set-node-size fill`，`focus-pane` 指向分支 pane（detached 层不改主 activeLayerId），`FloatingWindow.paneRef.layerId = carrierLayerId`，`add-window` 与布局命令经 `DemoHistory.applyCombined` 成一步 undo；overlay 若关闭则自动打开。`renderFloatingWindowContent` 对 `paneRef.layerId` 存在窗口创建 `.nl-floating-layout-host` 并隔离 `mountLayout` 挂载 `filterDocForLayer(doc, carrierId)`（删除 slice 的 `singleTabsBar` 避免 carrier root 显示 strip），内层 `interactive` 使用 demo 互动配置但 `callbacks.onCommand` 转发主 `history.apply` + `refreshFromHistory`；`floatingMiniLayouts` 在每次文档刷新/主题密度/locale 变更同步 update/controls/invalidate，窗口移除 cleanup destroy。停靠 `dockFloatingLayoutWindow`：按 runtime `floatingLayoutOrigins` 的 sourceLayer/parent/index/size + `fallbackAnchors` 找仍存在父 pipe（否则活动 live 层 root），移动 carrierRoot survivors 回去并恢复尺寸、`remove-layer`、`focus-pane`/`focus-layer`、浮动 `remove-window`+`blur-window` 一步组合；关闭布局来源浮窗则 `remove-layer` carrier + `remove-window` 组合；reload/import 无 origin 时回退 active live root（carrier 保留内容）。主 `focusin/pointerdown` 的 `onLayoutOwnershipStart` 在 `floatingOpen=false` 或 `syncingDom` 时不 blur 浮动；`toggle-floating` 在全局动作 capture 中与 `input-exclusive` 一样豁免 `shortcutsAllowedByPriority()`（浮动焦点 inputExclusive=true 仍能 Alt+V 切回），typing guard 仍生效；inner `.nl-root` 不与 `.nl-root` 全局选择器混淆，测试用 `#layout`。浮窗 DOM 根守卫只拦截会到达主 root 的事件，不拦 pointermove/pointerup/keyup 以免阻断 inner mount 的 window 级拖拽监听；`onOverlayPointerDownCapture`/`onOverlayKeyDown` 对嵌套 `.nl-root` 内 target 不做外层滚动/聚焦/键盘移动。顶栏：移除 index.html 固定 `#help-button`，`buildToolbar` 在 `state` 组最前创建 `#github-link`（GitHub 仓库外链新窗口 + SVG 图标）和 `#help-button`（`?`，F1 帮助，i18n `demo.app.helpButton.*` / `githubLink.*`），均在 `#actions` 横向滚动容器内、`Flow` 之前；`helpButton` 变量可空，wiring 用 `need("#help-button")`。
- **双击 flow edge 顺序**：`100% → fit-content → 100%`；当前 `node.size` 为数值且与解析后的 `maxLength` 目标（`null`/无限制回退父 inner 100% 长度）误差 ≤1px 时切 `fit`，否则写入该数值上限（因此默认/隐式 fit/fit/fill/其他宽度先到 100%，而不是先 fit）。cross-axis edge 双击仍 no-op。
- 所有可继承 trait 解析集中 `resolvePipeTraits`；DOM/pointer/mount/term 不自己沿父链查 trait。全局属性用 `resolve*`；`resizeMode`/`titleDoubleClick`/`singleTabsBar`/timings/`dragOutPopout`/`inputPriority` 不是 pipe trait。
- `maxLength` 无限制用 `null`；`newPaneType` 空状态用 `null`（空串非法）；不接受 `"none"`/空字符串 sentinel。
- 默认新增 pane = JS shell；统一解析/插入原语 `resolveNewPaneKind` + `insertNewPane`/`addPipeOfKind`（空布局点击、`Alt+T`、strip/settings `+`、shell 省略 kind、pop-out、TUI）。demo pane kind 集合 `ALL_PANE_KINDS`、`BUILTIN_PANE_KINDS`、`SLUGS` 保持同步：第一行内置 `shell/blank/iframe`，第二行宿主类型。
- `paneType` 是宿主类型唯一依据；绝不从 title 前缀或 id 猜 kind。
- 历史视图是根设置内的 runtime host tab（`history`），不是文档调色板里的 Pane kind。
- 设置面板是 runtime-only protected 结构（`.nl-pipe-settings`），无 `data-node-id`、不可 dissolve、不参与文档拖拽/undo。内嵌竖向 pipe 的 `flow` 跟随目标 pipe 解析后的 `flow`（scroll 堆叠 + scroll-spy / tabs 只显示当前分区），其 `data-strip-position` / tabs 栏位置跟随目标 pipe 的解析 `stripPosition`（bottom/top/left/right；左右为竖排侧栏，重排/自动滚动/方向键按轴适配），所有设置面板共用同一逻辑。`stripPosition=left` 时 `.nl-pipe.is-settings-open[data-strip-position="left"] { justify-content:flex-start }` 让面板紧跟左条带；right/top/bottom 维持 `flex-end`。
- **设置内容全量展示**：settings pipe 内的 pane、标签树、历史列表、快捷键列表等**不得设置 `max-height` 或内部滚动**（`--layout-settings-pane-max-height` 已删除、`.nl-settings-pane { max-height:none }`、`.nl-pipe-settings-list/.history-list { max-height:none; overflow:visible }`）；仅外层 `.nl-pipe-settings`/embed/inner scrolling viewport 保留视口约束，由外层原生滚动 + tabs 跳转。settings 内容字号/间距统一用 `--layout-font-size`、`--layout-ui-gap`、`--layout-padding`、`--layout-control-size` 等 layout tokens；demo mock panes、built-in shell 与 settings 内 keys/history/import/preferences 的所有字体必须使用 layout/ui density token（不写死 px），随 `data-density` 同步变化。
- **根设置合并偏好**：内置 `fields` tab 的显示标签为「偏好/preferences」，宿主偏好通过 `Context.renderPreferences -> hooks.renderPipePreferences` 注入 **Global fieldset 内**（`data-settings-preferences="host"`，非 root 无 Global 不渲染）；root 顺序 `tabs → preferences(fields) → history → keys → import`（demo host tabs），非 root 仅 `tabs + preferences + 根设置按钮`。偏好中只有 2 个选项的字段（dragPreview / shellEditor）用 radio，3+ 选项（theme/density/language）用 select；native 字段枚举一律 radio（inputPriority 6 种有序排列仍为 select）。
- 根设置滚动位置按 pipe 临时记忆（runtime Map），关闭/切换/重开恢复；显式 `openPipeSettings(pipe, tabId)` 跳过旧滚动记忆并滚到目标 tab。`renderSettingsPanel` 在 flow 由 `scroll↔tabs` 切换时读取旧 flow/当前锚点 pane（scroll 模式按 scroll-spy 阈值取顶部 pane，tabs 模式取当前 active tab）和 pane 内相对偏移：切到 tabs 保留该 pane 与相对 scrollTop，切回 scroll 重定位到该 pane 的绝对槽位 + 相对偏移（同 flow 重建保留原 scrollTop，不再重置 tabs 为 0）；tabs 模式显式点 chip 切换分区仍把 body scrollTop 复位 0。
- settings 中字段/radio/Checkbox 重建必须保留焦点与选区；`syncStrip` 对 active/settings 变化原地更新，不重建宿主 chip DOM；`SettingsRenderKey` 是结构化对象比较。
- DOM 拖拽/高亮：edge 高亮为真实节点本地 `::after` CSS（peer 虚线 / active 方向渐变，fade 固定 .5），连体 resize pair `.is-edge-pair`；禁止恢复 JS overlay bbox。drop 不整块涂色；edge 插入线 4px + caps/halo，pipe body/空目标用指针旁 `.nl-drop-hint`。玻璃/气泡/提示都从 root token scope 继承，不复制 computed style。
- **交叉轴 edge + active 边框层级**：`syncSplitters` 额外维护 `crossSplitters`（`data-resize-field="crossSize"`）：x 流节点底边（axis y）/ y 流节点右边（axis x）。**统一规则：根 pipe 的每个可见直接子节点始终生成交叉轴 edge**（单子节点、多子节点、满高都生成，可向内收缩 `crossSize`；组/解散后提升回根的 pane 与新建根 pane 行为一致）；嵌套 pipe 的子节点仅在交叉轴小于父可见盒（已收缩）时生成（满跨由角点或包围它的 pipe edge 处理）。这样根 pane 的流轴尾边（改 `size`）与交叉轴尾边（改 `crossSize`）始终是一对正交拖拽目标，不再依赖「根只有 1 个可见子节点」特例。命中带为 `--layout-edge-hit-size * .5` 居中在边界，覆盖 title bar 底边但不吞按钮；tooltip 明确流轴/交叉轴与底/右边语义。`beginResize`/`updateResize`/`finishResize` 的 cross 分支预览+提交 `resize-nodes [{nodeId,crossSize}]`（单步 undo，clamp 到 parent.inner 交叉轴与 `nodeSizeLimits`）；长按不切 resizeMode，double-click 对 cross 无 flow-size 动作；`handleSplitterKeyboard` 用跨轴方向键/Home/End；`applyEdgeHighlight` 只标目标 `.is-edge-target.is-edge-fade`（active 优先）方向 down/right，无 pair；i18n `dom.splitter.tooltip.crossSize` + aria-valuemin/max/now。active pane 的 1px 内圈边框改由 `.nl-pane.is-active::before`（z-index 5, pointer-events none）画在子元素/title bar 之上，外圈 3px box-shadow 保留。
- 相机动画只改 transform/scroll、rAF 补间可被新 plan/wheel/pointer/touch 取消；`prefers-reduced-motion` / `data-camera-motion="off"` 禁用。`centerActive`/continuous 用 `scrollPlanForNode` 逐层居中。
- **输入优先级**：`resolveInputPriority(doc)` 返回独立副本；DOM shortcuts 仅当 `shortcuts[0] === "layout"` 时处理，gestures 仅当 `gestures[0] === "layout"` 时处理；host 优先不 `preventDefault`；pane 优先跳过 pane-body 手势；运行时独占 `handle.controls.inputExclusive` 默认 `Ctrl+Shift+Enter` 切换并抑制全部布局输入。demo 把独占切换注册为 shortcut action `input-exclusive`（Keys 可见可重绑/清除/重置，持久化到 shortcuts localStorage；capture listener 即使在 inputExclusive/非 layout 优先级下也允许它切回），主窗口 mount 传 `interaction.exclusiveShortcut: null` 防内置默认与重绑冲突；库级 `InteractionConfig.exclusiveShortcut` 仍供其它宿主配置默认/禁用。独占态 `.nl-root[data-input-exclusive="true"]` active pane 外圈与 `::before` 内圈改用公开 token `--layout-exclusive-color`（day/night/warm OKLCH 值；宿主可覆盖），transition 用 `--layout-transition`/`--layout-camera-easing`，`data-camera-motion="off"`/reduced-motion/拖拽调整时 `transition:none`。
- **Keys 列表精简**：`ToolbarAction.inKeys: false` 标记不出现在快捷键列表但工具栏/shell/`runAction` 仍可用的无键动作（add-pipe、reset、popout-pip/window/tab、drag-preview、shell-editor）；`shortcutDefinitions` 过滤这些项。仅 `copy/import/theme/density` 保留为未分配行，外加默认 `Control+Shift+Enter` 的 `input-exclusive`；`DEFAULT_ACTION_KEYS`/`TERM_ACTION_KEYS` 已移除空数组条目，`input-exclusive` 同步加入两张表。
- demo 动作快捷键在 capture 阶段先于布局 keymap（仅 layout 优先且非独占时；`input-exclusive` 例外，可随时关闭独占）；与核心导航冲突的组合以 demo 动作为准。`Alt+T` 是 add-pane；因不能区分 `Alt+T`/`Alt+t`，pipe-flow 使用 `Alt+W`。动作 `shell-pane` 的用户可见名称是「新建标签页 / New tab」（仍插入 JS shell pane）。空布局 NO PANES 提示文案从 `shortcuts.get("add-pane")` 实时格式化（重绑/清除同步更新，清除时用 `bodyNoShortcut`）。根设置恢复出厂设置走 `reset-layout` 命令（不是 `history.reset`），可 undo/redo。
- **拖出默认 PiP + built-in 提示**：`dragOutPopout` 省略= `"pip"`；pointer detach 调 `onDragOut`，返回 `true` 才跳过默认 detach/wrap。demo 的 `openPopout` 返回是否成功打开；失败返回 false 落回布局内默认行为。拖出 `.nl-root` 且解析 `dragOutPopout !== "none"` 时，pointer 在 `.nl-root` 内创建 `.nl-popout-hint[data-drop-kind="popout"][data-popout=<kind>]`（文案 `dom.drop.popoutHint`「松开可独立弹窗 / Release to pop out」+ `dom.drop.popoutKinds.*`，aria-hidden、pointer-events none、居中高对比），ghost/announce 同步用 popout 文案；`dragOutPopout="none"` 保持原 detach ghost（new group/移出管道）且不显示弹窗提示；离开 detach、取消、drop 或 blur 时移除（`popoutHint` 字段随 drag state 清理）。
- pop-out：主窗口是唯一真源；window/tab 通过 `BroadcastChannel` 发送 `{t:"commands",cmds}` 批量协议，主窗口校验后原子 apply；PiP 同 realm 直接 mount 第二份。关闭枚举 carrier root survivors 回源槽位并删 carrier，导出/存储不含 runtime carrier 层/临时 size。
- `docForStorage()` 永远输出纯 LayoutDoc（存储/导出布局部分）；demo 导出 JSON 额外附加顶层 `preferences`（theme/density/dragPreview/shellEditor/language/flush/overflow），导入恢复合法偏好；快捷键覆盖保持独立 localStorage key。
- 原生表单 fields：枚举用 radio（inputPriority 是有序 list 的 6 排列 `<select>`，每通道一个）；非 root 空值=继承（placeholder `Inherit:<computed>`/`继承:<value>`）；非法 gap/length 用 `setCustomValidity` + `reportValidity`，不提交 doc。
- 文本/输入控件（`input/textarea/select/button/a[href]/[contenteditable]/[data-no-drag]`）始终拦截布局键盘/手势；CodeMirror `.cm-content` 视为输入区。独占 pane 仍允许从其标题栏/标题槽拖拽（`data-drag-handle`）。
- 触摸 pointer capture 守卫：只处理 `lostpointercapture` 且 `event.target === grabEl`，避免隐式 touch capture 误取消；拖拽/调整期间持有 capture 的节点不能被 reparent。
- `syncStrip` / 面板重建不要在同步路径强读布局（`scrollWidth`/`offsetLeft` 等），活跃 chip reveal 用 rAF 批处理；`renderSettingsPanel` 重建保存焦点+选区+滚动。

## 5. 测试要点

- 单元：`packages/core/test`（含 fast-check property 不变量、traits、commands、validate/repair、history、actions、view、pipe-colors）、`packages/floating/test`（模型/校验/repair/序列化/命令/fast-check 不变量/几何/吸附/焦点仲裁）、`packages/dom/test`（API/registry/options）、`packages/i18n/test`（词典 key/placeholder parity，顶层含 `floating`）、`shell-web`/`shell-codemirror`/`demo/test`（含 TUI keymap parity/解析）。最近基线：**408 unit pass / 158 e2e pass**。
- 新命令/字段必须同时覆盖：创建/校验/repair/序列化、命令校验/reducer、history undo/redo、DTO 类型与相关 DOM 表单/i18n；全局字段不可挂节点。
- e2e（`packages/demo/e2e`）只使用 `data-node-id`/`data-pane-id`/`data-layer-id`/`.nl-*` 选择器。含 transition 用 `expect.poll`；精确点击需等待过 `doubleClickInterval`（≥280ms）避免误触双击；取消手势用 `PointerEvent("pointercancel")`；拖拽后等动画/存储防抖。
- 现有 e2e 覆盖：布局/拖拽/X 区域/edge 长按双击/四边 strip/settings 嵌入 resize+reorder+scrollMemory+焦点/singleTabsBar 树与 ARIA/主题/密度/相机/fill/expand/pop-out/iframe/偏好合并/JSON 偏好+浮动文档导出导入/输入优先级与独占切换/默认 PiP 拖出/历史根设置/快捷键面板/JS shell+CodeMirror/浮动 overlay 拖动/缩放/吸附/最大化/键盘/最小化 dock/DOM 保留/焦点仲裁/dock-back/重载/`Alt+V` pane+pipe 浮动切换与迷你布局命令同步/组合 undo-redo/顶栏 GitHub+F1 顺序。
- 性能基线：2000 pane/45 pipe geometry ~0.6ms、mount ~36ms、update ~9ms、scroll/drag p95 ~16.8ms；`maxSplitterChildren` 默认 12 是 2000-pane 60fps 的关键，改阈值前先 `bun run perf`。

## 6. 文档同步 & 平台约定

| 改动 | 更新 |
| --- | --- |
| 模型/命令/API/选项/全局字段/CSS 使用面（含 floating） | `README.md`（同步保持简洁） |
| 详细行为、边界、实现策略 | `docs/architecture.md` |
| 视觉/ARIA/交互审计与调研 | `docs/UX.md` |
| 待办/路线 | `TODO.md`（完成项及时清理，不堆积历史） |
| 开发流程/命令/坑 | `AGENTS.md`（保持高效，不写长历史） |

- Bun 1.x；`bun test` / `bunx` / `bun run --cwd` 可用。跨平台路径用 `node:path`/`node:os`，不硬编码 `/tmp` 或 `/`。
- Playwright 浏览器由 `packages/demo/chromium.ts` 按平台解析；预览端口 `4173`，若被残留进程占用先清理。
- 历史开发细节可从 git log 查阅；本轮已将完成里程碑从 `TODO.md` 清理，只保留开放事项。
