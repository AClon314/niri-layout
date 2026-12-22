# 交互 / 视觉模型审计（UX model）

本文记录 DOM 适配器的视觉语言、手势语义、主从对抗审计和用户旅程（Mermaid）。
目标不是堆功能，而是让**状态可区分、主动作可预测、布局记忆一致**。

## 视觉语言（简化后）

| 概念 | 视觉编码 | DOM / CSS | 说明 |
| --- | --- | --- | --- |
| 当前激活 pane | accent **粗外 border**（默认 3px）+ 标题 accent，**任何时候都显示**（含 edge 悬停/调整大小中） | `.nl-pane.is-active`（`--layout-active-border-width`） | niri 核心视觉；不再有 L 角标或琥珀色相 |
| 尺寸尾标 | width×height 默认隐藏，仅 `.nl-root.is-resizing`（拖动边缘实际调整大小）时显示 | `.nl-pane-header-tail` | 节省 header 空间；悬停/结束后不显示 |
| 滚动区呼吸间隙 | 每个 pipe body 四周内圈 inset（默认 4px，由 `NodeBox.inner` 扣除） | `--layout-scroll-padding` / `LayoutOptions.scrollPadding` | 保证激活 pane 粗 border 与 resize bbox 不被滚动容器裁切；空 niri pipe 新增 pane 也能看到完整四边 |
| pipeName / pane 标题显示 | 保留原始大小写，不强制大写 | `.nl-pipe-strip-label` / `.nl-pipe-settings-title` / `.nl-pane-title` | 用户输入或文档中的 `MixedCase` 原样显示；只有结构尾标（如 `fit 363`）仍可大写 |
| extend resize | 调整节点画朝向 active 侧的**圆角虚线渐变**（同一 `border: 2px dashed` primitive + mask，0–50% 透明→active 侧可见；fade opacity 50%） | `.is-edge-target.is-edge-fade[data-edge-dir="left|right|up|down"]::after` | 方向随 active 相对位置翻转；只调整前一个节点；节点本地 CSS 自动跟随滚动/预览 |
| resize pair（两 pane / 两 pipe） | 两相邻节点连接成**一个外框圆角虚线 bbox**：共享边无边框、各延伸半 gap、只留外侧圆角；active 侧仍可叠加方向渐变 | `.is-edge-pair[data-edge-side="trailing|leading"]::after` + root `data-edge-axis`；`.is-edge-target.is-edge-peer` / `.is-edge-fade[data-edge-dir]` | 整节点/整 pipe 包裹，不散列内部 pane；纯 CSS 连接，无 JS overlay div/坐标复制 |
| edge 长按 / 双击 | 普通单击无动作；长按松手直接切全局 `LayoutDoc.resizeMode` `extend↔resize`；双击 flow edge 循环 `100% → fit-content → 100%`（当前数值等于解析 `maxLength` 上限时切 `fit`，否则先写 100%；null 无限制回退父 inner 100%）；角点 hover 显示 diagonal cursor（nwse/nesw），`[data-drag-handle]` 优先拖 pane；fade 方向含 active 时朝被拖边缘（右/下/左/上） | `.nl-root.is-edge-active[data-edge-mode]`、`.nl-splitter[data-resize-mode]`、`.nl-root[data-corner-cursor]` | 无需点击预激活；active border 不隐藏；拖拽/调整期间关闭 transform transition |
| pane 外层 X（outer） | 匹配父轴 direction 时用管道 edge 插入线重排/加入（无 pane overlay/hint）；不匹配方向与菱形 union 新建嵌套 pipe，且与 inner 同向 action 相同 → 高亮对应方向**整块 X 楔形** | `.nl-pane-drop-zone.is-*`（wedge 时显示）, `.nl-drop-indicator[data-axis]` | 只有与父 pipe 轴一致的方向才 reorder/join；同向 action 相同才亮整块楔形（`data-highlight="wedge"`） |
| pane 内层菱形（inner） | 菱形（75% 宽高、约 28% 面积）分上/右/下/左 4 个 kite 小段；同向 action 不同（父轴方向 inner=new pipe / outer=reorder）时**只高亮当前 kite 小段**；action 相同（垂直父轴方向，两者都 new pipe）时由整块 X 楔形高亮取代 | `.nl-pane-drop-diamond`, `.nl-pane-drop-diamond-part`, `[data-highlight="kite|wedge"]` | 永远创建嵌套子 pipe（同轴也允许），方向取主导轴，Shift hoist 也用 edge 插入线；不再有 green/purple drop token |
| 拖拽目标 pipe | **无整块 body 半透明染色**；目标由 edge 插入线（加粗 + 端点 cap）、pane X 菱形/楔形以及 gap/空 pipe 的指针旁文本 hint 表达；`.is-drop-target` 保留为语义 hook + `data-drop-target-kind`，indicator/line 带 `data-drop-*` 供自动化；forced-colors 使用 Highlight 边框/填充 | `.nl-drop-indicator[data-axis]` / `.nl-drop-hint` / `.nl-drop-indicator.is-pane-zone` | 移除后不再像选中/分组 tint，也不再在 root gaps 出现整片 glow；空/sparse 目标用 hint 文案补足目标名 |
| 拖拽 ghost | Pointer/Native 共用同一 `.nl-drag-ghost` 预览（title / tab / pipeName 同尺寸字体，label chip 或 element 整 DOM clone；Native 通过 `dataTransfer.setDragImage()` 捕获同款快照）；拖出布局虚线 `.is-detach` | `.nl-drag-ghost` / `.nl-drag-ghost.is-detach` | 统一拖拽原语：pane header 可落 tabs 栏，chip 可落上方滚动区 X zones；Native 已捕获 OS 图像不随 detach 动态改文案，但 root class/popout hint 仍共享更新 |
| 展开模式 Expand | 虚线 accent 外框 | `.nl-pipe.is-expanded` | 临时、非 undo 状态有可见反馈 |
| 条带位置 | `bottom | top | left | right`，独立于 `flowAxis` | `.nl-pipe[data-strip-position]` / `.nl-pipe-strip[data-strip-position]` | 纵向条带在左/右；横向条带在底/顶；settings 面板的 Strip `<select>` 选择边缘 |

拖拽视觉统一用主体色 accent；reorder/join/hoist 用管道 edge 插入线且不显示增强提示。group 显示 `.nl-drop-hint`（位于指针左下方，避免遮挡鼠标）；同向内/外 action 相同 → 整块 X 楔形高亮，否则只亮内菱形 kite 小段（外 X 走 edge 插入线）。

## Pane X 区几何与参考

### 三分区

目标 pane 只分**两层**（命中与绘制共用）：

- `nx = dx/(w/2)`、`ny = dy/(h/2)`；`|nx| + |ny| <= 0.75` 为**内层菱形**（菱形宽高 = pane 的 75%，
  面积约 28%）；菱形外为**外层 X 四楔形**（按两条对角线分上/右/下/左）。
- 内层菱形分上/右/下/左 4 个 kite 小段；方向决定 `flowAxis`（上/下 y，左/右 x）并新建嵌套子 pipe；
  只高亮鼠标所在的小 kite 段（其余淡色参考）。
- 外层 X：落点方向轴 == 目标父 pipe.flowAxis 时在当前父 pipe 内 `move-pane` 插到目标前/后
  （上/左在前、下/右在后），不显示额外 hint/overlay，改用管道已有 edge 插入线指示目标槽位；
  方向轴 != 父 pipe.flowAxis 时（如 x 父 pipe 的上/下、y 父 pipe 的左/右）与内层菱形 union，按 group 新建嵌套 pipe。
- **按同向 action 是否相同高亮（`data-highlight`）**：
  - `wedge`：内菱形与同向外部 X 都 resolve 为同一 action（通常是两者都 new pipe，方向轴 ≠ 父 pipe 轴）→ 高亮
    对应方向的**整块 X 楔形**（左/右/上/下整个三角），无论指针在 inner 还是 outer；菱形四段只留淡色参考。
  - `kite`：二者 action 不同（方向轴 = 父 pipe 轴：内 new pipe、外 reorder/join）→ 只高亮内菱形当前 kite 小段；
    外 X 楔形不显示，外 X 落点靠管道 edge 插入线指示。
  - X 对角线与未选中的楔形始终隐藏；hint 固定在指针左下方（translateX(-100%) + y 下方）。
- 面积理由：早期中心菱形仅 44% 宽高（面积 ~10%）难命中，ring+inner+center 三层又增加理解成本；75% 宽高/28% 面积
  的内菱形较易瞄准，同时外层仍保留约 72% 面积给重排/加入。

### 参考研究与取舍

- **Dockview DnD Compass**（<https://dockview.dev/docs/core/dnd/dndCompass/>）：显式十字/网格 drop cell，只渲染合法落点，避免隐式象限“死区/重入区”。
- **VS Code `EditorDropTarget`**（<https://deepwiki.com/microsoft/vscode/4.6-drag-and-drop-system>）：中心 merge + 边缘 split；社区报告边缘 10–20% 太窄（<https://github.com/microsoft/vscode/issues/198603>），因此本库给 ring 设最小 8px、最大 56px、按短边 18% 过渡。
- **Atlassian pragmatic-drag-and-drop Hitbox**（<https://atlassian.design/components/pragmatic-drag-and-drop/optional-packages/hitbox/about>）：25/50/25 列表三分区、只在合法时显示区域、`reorder-before/after` 与 `combine` 分开；本库收敛为外层 X 表示 reorder/join、内层菱形表示“新建嵌套”。
- **GridStack nested grids**（<https://gridstackjs.com/demo/nested_advanced.html>）：完全覆盖=嵌套、部分覆盖=推挤，需要停顿区分；本库不用 pause/dwell，而用显式内外环 + `data-zone` + hint 去掉时间依赖。
- **dnd-kit nested sortable**（<https://github.com/clauderic/dnd-kit/issues/1780>）：嵌套 drop 要用 `pointerWithin`/同层过滤；本库仍用 `elementFromPoint` + `closest(.nl-pane)` + 祖先关系校验（不把 pipe 放进自己后代）。
- **Zendesk Garden / SAP Fiori**：同一时刻只显示一个明确指示（line 或 border，不叠加）；跨容器才给容器框，本库用 hint + semantic color 区分。

## 拖拽 dropzone 反馈（当前）

目标 pipe **不加整块半透明染色**；用 edge 插入线（4px + cap/halo）表达 reorder/join，指针旁 `.nl-drop-hint` 表达 pipe 背景/空目标，并暴露 `data-drop-kind` / `data-drop-pipe-id` / `data-drop-index` / `data-drop-target-pane-id` / `data-drop-mode`，保留 `.is-drop-target` 与 `data-drop-target-kind`。forced-colors 用 `Highlight`，reduced-motion 关闭 X/线条动画；drop 视觉 `aria-hidden`，由 polite live region 播报。

- pane reorder/join/hoist：edge insertion line；
- pane group：inner X diamond / outer wedge + pointer hint；
- pipe body / gap / empty pipe：edge insertion line + `Drop into <pipe>` hint；
- strip：strip inset 高亮 + `.nl-drop-line`；
- detach：ghost 虚线 + 文案（Native 快照保留初始预览外观；root class/popout hint 与共享 DragCore 仍更新）；settings/无效：清空所有 cue。

## JS shell single full-bleed surface（设计依据）

- **TempleOS / HolyC shell**：直接、无仪式、prompt 立即可用；保留 monospace/高对比/键盘优先，不复制复古观感（<https://templeos.org/>、<https://en.wikipedia.org/wiki/TempleOS>）。
- **Typora**：去掉 preview/mode switch 与多余 chrome，单一 live editing surface；因此 shell 去掉 editor/output 双卡片、外框 padding 和多余装饰，代码与输出在同一全出血 surface 中，输出行内跟随输入，无独立 output 卡片（<https://typora.io/>）。
- **IPython interactive tutorial**：In/Out 语义、自适应 Enter（完整即运行，否则换行）、Shift+Enter 换行、Tab completion、Mod+Enter 显式运行、历史/可复制结果；本库实现为表达式优先 eval（无需 `return` 显示 `1+1`/`await` 值，程序体 fallback）、smart Enter、`Shift+Enter` 换行、`Mod+Enter` 运行、`Mod+K` 清空 transcript（保留草稿），错误 inline 显示（<https://ipython.readthedocs.io/en/stable/interactive/tutorial.html>）。
- **Chrome DevTools console / Jupyter / Observable**：结果附着在产生它的代码后，表达式 cell 显示值，语句需显式输出/`return`；本库由 CodeMirror end-of-document block widget 把宿主 `.nl-shell-output` 放进 `.cm-content` 内，输出随代码同一 scroll，EditorState 文档保持纯代码（undo/全选不被输出污染）；惰性检查器保留描述符安全（不触发 getter/Proxy get trap）、rAF 分块与 Cancel；fallback textarea 把同一输出停靠在共享 `.nl-shell-editor` surface 内（<https://developer.chrome.com/docs/devtools/console/reference>、<https://jupyter-notebook.readthedocs.io/en/stable/notebook.html>、<https://github.com/observablehq/notebook-kit>）。
- **布局**：pane body 只包含 `.nl-shell-editor`（CodeMirror 或 textarea）+ sr-only 安全说明；runtime/Run/Clear 仍在 pane title slot；`.nl-shell` 全高 100%、无 padding/card border；CodeMirror `.cm-editor` 100% 高、无边（无边框/无圆角）；输出 `.nl-shell-output` 透明无边框，`.nl-shell-inline-output` 仅一条柔分隔线；busy Cancel bar 改为行内 sticky，不再绝对定位悬浮在编辑器上。

## 全局唯一 tabs 栏（`singleTabsBar`）与浏览器标签组参考

当 `LayoutDoc.singleTabsBar=true`，嵌套 group pipe 的独立 strip 全部隐藏，只保留 root strip；此时 root strip 不是扁平 chip 列表，而是一棵**运行时可展开的嵌套分组树**（状态只在 mount runtime 的 `singleTabsCollapsed`，不改 doc、不进 undo）：

- **分组视觉**：每个 pipe 一个彩色 `.nl-single-tab-group` 容器（`pipe.color` 优先；否则以稳定 `pipe.id` 做 FNV-1a 种子生成 0–360 **OKLCH hue**，按主题亮度/彩度 `--_nl-group-l`/`--_nl-group-c` 生成 `oklch(L C H)`，不再映射固定 8 色调色板；hue 在重命名/激活/折叠重建后保持不变），带圆角色点 + 着色下划线/容器底色 + 胶囊分组头（标签、成员 pane 数 badge、展开箭头 `▾`）；展开后成员叶子沿用组色下划线，active 叶子加强底色/字重/`aria-current`/`is-active`，不只靠颜色表达。
- **交互**：点击分组头切换展开/折叠（不激活布局），折叠且包含 active pane 时显示 Firefox 式 `.nl-single-tab-proxy` active leaf；点击叶子沿用通用 strip 激活路径（focus + camera nearest + 关设置）；双击标题仍按 `titleDoubleClick`；分组头不触发中键关闭整组。**拖拽**：分组头可作为 pipe 拖拽（按分组头左右侧锚定重排兄弟，拖到其他组成员上成为其子 pipe）；嵌套叶子按最近真实父 pipe + 叶子锚点解析（折叠 proxy 用其真实 `data-pipe-id`，不与外层 wrapper 混淆），微小拖动保持同父同序不会 ungroup 到 root；同槽位落点直接 no-op 不发命令。**长按**：在 pipe chip / 分组头 / pipeName 上按住不移动并松手（≥`longPressDuration`）打开对应 `.nl-pipe-settings`，不修改文档也不切换折叠；触摸长按后继续移动仍进入拖拽。**展开/折叠动画**：只给刚切换的 group 加 `data-single-tab-animate="expand|collapse"`，成员/proxy 使用 140–150ms opacity + 轻缩放/位移，chevron 旋转；遵循 `data-camera-motion="off"`（`setCameraAnimation(false)`）与 `prefers-reduced-motion`，不动 width/height、不影响滚动条。嵌套层级可独立展开/收起；全部展开时仍是一条可横向滚动的单行条带（strip 高度/几何不变）。
- **可访问性**：分组头是原生 `<button aria-expanded aria-controls aria-label>`，分组 wrapper 每次 mount 生成唯一 id（支持多实例/PiP）；设置重建保存结构路径 + 文本选区恢复焦点，打开设置聚焦当前 embed tab，Esc/关闭把焦点还给对应分组头或 pipe 标签；同步 strip 重建按 group/leaf/settings 描述符恢复焦点；drop line/indicator/hint 与 live region 均按 ARIA 注释。后续待办见 [`TODO.md`](../TODO.md)（settings 树披露按钮 `aria-controls`、单栏 roving 方向键/type-ahead、多实例 ARIA 自动化快照、更多键盘 drop 替代路径）。
- **设置树分工**：唯一栏负责「导航/展开」；settings 的 `tabs` tree 负责「批量管理（勾选 Close selected、打开任意 group 设置、重命名等）」。

### 参考规范（官方/开发者资料）

| 来源 | 采用要点 |
| --- | --- |
| Google Chrome 博客 "Keep tabs on your tabs in Google Chrome" (2020) / "Organize your tabs and stay productive in Chrome" (collapse) | 颜色只是组身份的一个通道；**彩色分组 chip + 组内 tab 着色下划线 + 点击组名折叠** 的经典三件套；组名短可截断；折叠组当作单个可操作项 |
| Chromium `chrome/browser/ui/views/tabs/tab_group_header.cc` / `tab_group_style.h` / `chrome/app/generated_resources.grd` | 语义化 group color token（主题双 shade）而非硬编码颜色；solid-color 控件使用 outline+ring 双层 focus；collapsed group 的 accessible name 包含 "Group <name> - ... - Collapsed" 结构；组内上下文进入 tab 名 |
| Chrome for Developers Modern Web Guidance — Tabs (`https://developer.chrome.com/docs/modern-web-guidance/guides/ui-components/tabs`) | 选中不要只靠颜色（加下划线/形状）；tab strip 溢出管理；键盘 focus 与 selection 分离 |
| Firefox 博客 "You asked, we built it: Firefox tab groups are here" (`https://blog.mozilla.org/en/firefox/tab-groups-community/`) 与 Firefox Tab groups 支持文档 (`https://support.mozilla.org/en-US/kb/tab-groups`) | 单击组标签折叠/展开；**collapsed group 仍保留 active tab 可见**（本库以 active leaf proxy 实现）；组色下划线/边线；标签可命名或仅按颜色 |
| Mozilla Bugzilla/Phabricator tab-grouping UX 讨论 | 折叠状态只显示组标签 + active tab（避免用户误以为当前页消失）；标签 hover/focus 轮廓不要与选中边框混淆；减少多余动画 |

**取舍**：浏览器没有任意递归嵌套的 tab group，本库不照搬「一个 group 只显示一个 active tab」的浏览器语义（pipe 仍可能是 `flow:scroll` 空间列），分组折叠只影响条带显示；不增加常显关闭 X/中键关整组等破坏性浏览器默认；分组展开状态不写入 LayoutDoc（避免污染 schema/undo）。

## 组合 / 解体时的尺寸记忆

- `size` 永远是沿**当前父 pipe.flowAxis** 的长度 token。
- `group-panes`：新 pipe 沿父轴的 `size` 继承 **anchor（目标）pane** 原来的 size；跨轴移动的子 pane 清掉旧轴 token；若把非 root 目标父 pipe 变空则新 pipe 替换它并继承父 pipe 的槽位 size。同轴新建 pipe 时，隐式默认尺寸的 pane 由拖拽传 `paneSizes` 把当前几何长度物化，保留原 flowAxis 长度（如 root 里 pane2 拖进 pane1 右侧后仍保持原宽度，而不是缩成新 pipe 的一半）；显式 token 保持语义。
- `wrap-pane`：同轴包装继承 pane 旧 size；从嵌套列拆出到父 pipe 时继承源列 pipe 的槽位 size；跨轴 pane size 被清除；隐式默认尺寸可用 `paneSize` 物化保留原长度。
- `dissolve-pipe`（Ungroup）：跨轴解体时把被解 pipe 的槽位 `size` 传给每个被提升的子节点，使「竖列宽度」变成每个子 pane 在横向 root 中的宽度；同轴解体保留各自 size。
- 跨轴 `move-pane` / `move-pipe` 清掉旧轴 token，避免把旧宽度误读成新高度。

## 原语统一（去重）

- core：`promotePipeIntoParent` + `normalizeTouchedPipes` 统一 `dissolve-pipe` / `remove-pane` / `move-pane` /
  `wrap-pane` / `group-panes` / `remove-pipe` / `move-pipe` 的 ungroup/prune 行为：非 root pipe 变空清理，剩 1 个子节点
  自动 Ungroup 到父槽位并传播 size；`pipeStripGeometry` 统一 layout / Expand / intrinsic 的 strip-inner 计算；
  `isRootPipe` / `layerOfRootPipe` / `describeCommand` 收敛重复查询与命令文案。
- dom：`nodeContains`→core `isAncestor`、本地 `layerOfNode/containsNode/firstPaneOf`→core helpers、
  `stripAxis` 统一条带方向、`stripChips` 统一 chip 过滤、`activateAfterDrag` 统一落点激活、
  `positionGhost` 统一 setTranslate；移除 dead classes（`.is-no-transition` / `.is-pressed` / `is-longpress-ready`）。
- demo：命令描述改用 core `describeCommand`，不再本地维护 switch。

## 主从对抗：冲突清单与简化决定

| 严重度 | 冲突（主 vs 从） | 现状/决定 |
| --- | --- | --- |
| 高 | 激活 pane 与 resize bbox 难以区分 | 已按 niri 核心回归：激活=accent 粗外 border；resize peer=虚线 bbox，active 侧保持实线；extend 对非 active 调整节点用朝向 active 的虚线渐变 |
| 高 | 拖拽目标 pipe 背景透明矩形 / body tint 语义含混 | 已再修：移除整块 `.nl-pipe-body` 9–10% tint；改用加粗 edge 插入线（caps+halo）+ X 菱形/楔形 + gap/空 pipe 指针旁文本 hint + `data-drop-*` 语义属性；forced-colors/reduced-motion 补齐 |
| 高 | X 三层语义过于复杂，同轴/异轴只能靠猜 | 已收敛为两层：outer X 匹配父轴时用 edge 插入线重排/join（无额外 hint/overlay），不匹配时与 inner 菱形 union 新建嵌套 group pipe；高亮按同向 action 是否相同——相同（都 new pipe）亮整块 X 楔形，不同（内 new pipe/外 reorder）只亮内菱形 kite 小段（统一 accent 色，删除 green/purple drop tokens） |
| 中 | 组合/解体重算宽度不记忆，横竖轴 token 互相误读 | 已统一：anchor 槽位 size 传播 + cross-axis clear + Ungroup 传播 pipe size |
| 中 | 条带只能在底部，不能纵向靠左/右或横向靠顶 | 已加 `stripPosition`（继承/null 重置）+ inner rect 几何 + 管理器 `Strip:` 循环切换；splitter/indicator/drop 均用 `inner` |
| 中 | Expand 无视觉状态 | 已加 `.nl-pipe.is-expanded` 虚线框（仍为 runtime/可 Esc） |
| 中 | Screen 与 Full niri 在 DOM 上相同 | 已加 `.nl-root[data-fill-screen="true"]` 供宿主/样式区分 |
| 中 | settings tab 一个按钮叠了 click 管理/dblclick 全屏/wheel 切 tab/drag 移 pipe | **保留能力但降低误触建议**：未来可把 drag grip 拆出或把全屏从设置 tab 移走；当前设置面板动作/快捷键和文档已明确 |
| 低 | 竖向 root 无 strip，settings 入口不可达 | 已知限制：兜底用 root settings chip 可后续加；目前文档建议横向 root 作为主布局 |

## Demo 入口迁移（主从收敛）

- demo 顶栏去掉 Group/Clear/Keys/Import JSON/Layers；快捷键、Import JSON、Layers 通过 `renderPipeSettingsActions`
  进入 root niri 的 settings panel（内嵌竖向 tabs pipe：`tabs` / `preferences` / `history` / `keys` / `import json`；`data-host-settings-action="layers"`），
  Clear 由 root settings **Close all** 或 JS shell `niri.close_all()` 取代。
- Layers 面板本身是 `.nl-root` 的顶层 DOM 子节点（`#layout > #layers`，z-index 15），独立于 `.nl-layer` 栈；
  Keys / Import JSON 现在是 settings panel 的内嵌 tabs；settings panel 是 protected runtime 面板，不可解散/拖出。内嵌竖向 pipe 默认固定 720px 阅读宽并由 root maxLength 上限夹取（窄屏自动铺满），可拖左右边缘手柄调整宽度且保持居中（双击恢复 720px）；root 另有 `fields` 原生表单 tab，分 Root-only（label/color）、Global（resizeMode/titleDoubleClick/dragOutPopout/dragBackend/inputPriority/singleTabsBar/timings + 宿主偏好，文档级不继承；dragBackend 为自动/指针/原生 DnD 3 radio，默认自动）与 Inherited traits（8 项：flow/gap/stripPosition/maxLength/defaultLength/minLength/newPaneType/autoCloseEmpty；gap 为 text + datalist 支持 CSS length/ `var(--layout-gap)`；autoCloseEmpty checkbox 默认勾选，非 root 显式值有 Inline 继承重置；maxLength 留空=null 无限制；newPaneType 默认 JS shell，非 root 继承 radio 与 builtin 合并同一行、host 第二行，统一驱动所有默认新建 tab/pane）三组；内嵌 tab 与 pane 标题栏 reorder 共用文档拖拽的 4px 阈值/主题化 ghost，拖出设置管道即取消。
- 空布局（NO PANES）点击空白区域直接新增 pane；同时 `--layout-scroll-padding` 在 track 内留出 4px 边距，
  避免激活外 border 被滚动容器上下裁切。
| 低 | 深层嵌套底部多 strip + pane header 同色叠在一起 | 通过 `stripPosition` 可把组条带上移/侧移；后续可再加 strip 与 pane header 字形差异（分组色 rail、normal-case 等） |
| 低 | 拖拽 ghost 为硬编码暗色，day/warm 主题下不统一 | 已修复：label ghost 也复制 root `--layout-*` vars + data-theme/density，使用 `--layout-tab-active`/`--layout-fg`/accent；detach 用 accent 虚线 |
| 低 | 悬停/拖拽 edge 与长按的反馈 | 节点本地圆角虚线/方向渐变 + 连体 resize bbox + `.is-resizing` 已可见；长按进度条尚未做（仍靠延时判定）；对角点拖拽靠角点命中区（约 control*0.35px），无额外 DOM 手柄 |

## 用户旅程（Mermaid）

### 1. Pane 激活 / edge 长按·双击 / resize

```mermaid
flowchart TD
  PD["pointerdown .nl-pane"] --> ACT["activate(paneId, {by:'pointer', camera:'none'})"]
  PD --> HDR{"header / dragSource?"}
  HDR -- yes --> DT{"move ≥ 4px?"}
  DT -- yes --> GHOST["ghost + .is-dragging; resolveTarget each rAF"]
  DT -- no --> UP0["pointerup: no command"]
  ACT --> J2["运行中：active pane 粗外 border（accent）"]
  ED["pointerdown .nl-splitter"] --> DRAG{"move ≥ 4px?"}
  DRAG -- yes --> PREV["previewSizes; node-local CSS ::after 自动跟随"]
  PREV --> REL["pointerup: resize-pair（resize+next）或 resize-node（extend/尾边）"]
  DRAG -- no --> REL2["release: move <2px"]
  REL2 --> HOLD{"held ≥500ms?"}
  HOLD -- yes --> MODE["emit set-resize-mode extend↔resize (全局文档属性, 直接生效, no arm)"]
  HOLD -- no --> NOOP["plain click: inert"]
  ED --> DBL["dblclick: 100% → fit-content → 100% (maxLength 上限；null→100% 父 inner 长度)"]
  TITLE --> ACT["global titleDoubleClick: niri Full niri / web Web fill / screen Screen (+root native)"]
  ED -. hover/drag .-> CLS["真实节点 .is-edge-target / .is-edge-peer / .is-edge-fade + data-edge-dir; root .is-edge-active"]
```

### 2. Pane / chip 拖拽与 X 分区

```mermaid
flowchart TD
  DRAG["拖动 pane 头栏（≥4px）"] --> HIT["elementFromPoint → closest .nl-pane"]
  HIT -- 是目标 pane --> ZONE["dropZone(rect, pointer)"]
  ZONE --> OUTER["外层 X 匹配父轴：move-pane 前后插入（edge 插入线指示，无 hint/overlay）"]
  ZONE --> INNER["内层菱形 4 段 / 外层不匹配轴 union：方向轴 → 新建嵌套 pipe"]
  INNER --> SHIFT{"Shift 且存在最近同轴祖先?"}
  SHIFT -- yes --> HOIST["move-pane 插到祖先中目标分支前/后（edge 插入线，无 hint）"]
  SHIFT -- no --> GROUP["group-panes 在目标槽位新建 flowAxis=axis 子 pipe（同轴也嵌套；保留原 pane 长度；空非 root 父 pipe 折叠）"]
  OUTER --> EDGE["已有 .nl-drop-indicator[data-axis] 管道 edge 插入线"]
  HOIST --> EDGE
  GROUP --> HINT["同向 action 相同→整块 X 楔形高亮；不同→仅内菱形 kite 小段（外 X 用 edge 线）+ .nl-drop-hint（指针左下方）"]
  DRAG --> CHIP["chip 拖拽"]
  CHIP --> S1{"落点"}
  S1 -- strip --> S2["chipIndexFromStrip（横向/纵向按条带方向）→ .nl-drop-line"]
  S1 -- pipe body --> S3["dropIndexInPipe（inner 坐标）→ .nl-drop-indicator"]
  S1 -- 出 root --> S4["wrap-pane（pane）/ move-pipe to root（pipe）"]
```

### 3. Strip 位置 / 设置面板 (settings panel) / fill & expand

```mermaid
stateDiagram-v2
  [*] --> Normal
  Normal --> SettingsOpen: click .nl-pipe-strip-label
  SettingsOpen --> SettingsOpen: click Strip: … → emit set-pipe-strip-position（bottom→top→left→right）
  SettingsOpen --> SettingsOpen: select / close selected/others/all / +Pane
  SettingsOpen --> Normal: click label / Esc / Open
  Normal --> TopStrip: stripPosition=top（body 向下缩进）
  TopStrip --> LeftStrip: stripPosition=left（body 向右缩进）
  LeftStrip --> RightStrip: stripPosition=right（body 向左缩进）
  RightStrip --> BottomStrip: stripPosition=bottom（body 向上缩进）
  BottomStrip --> Normal
  Normal --> Expand: settings Expand → planPipeExpand + .is-expanded
  Expand --> Normal: Esc / Collapse / target deleted
  Normal --> FillNiri: settings Full niri
  FillNiri --> FillWeb: settings Web fill
  FillWeb --> FillScreen: settings Screen（data-fill-screen=true）
  FillScreen --> Normal: fullscreenchange / Esc
  Normal --> ResizeMode: long-press edge extend↔resize (no arm)
  Normal --> FitMax: double-click flow edge 100% → fit-content → 100%
```

### 4. 尺寸记忆 / 历史（一条命令一步 undo）

```mermaid
flowchart LR
  A["root(x): pane1 width=W1, pane2 width=W2"] -->|inner diamond bottom + anchor pane1| B["group-panes: new pipe(y) size=W1; pane sizes cleared（跨轴）"]
  B -->|Ungroup| C["dissolve-pipe: root(x) children pane1,pane2 size=W1 each"]
  B -->|Undo| A
  C -->|Undo| B
```


## OKLCH / OKLab 色彩 token 体系（0.2 方向）

- **实现现状**：DOM 三主题、shell-web、shell-codemirror、demo shell + blender mock + perf.html 的 CSS 颜色字面量已全部转为 **`oklch()` 作者色**，所有混合改为 **`color-mix(in oklab, ...)`**；扫描 `packages/{dom,shell-web,shell-codemirror,demo}/src` 与 `packages/demo/*.html` 的样式无 hex/rgb/hsl/`in srgb` 残留（demo mock 数据的 SVG fill 与 `layoutDoc.ts` 内嵌 srcdoc 内容数据除外）。`themes.spec.ts` 改为断言 OKLCH 序列化值，并允许 Chrome 将部分颜色序列化为 `lab(...)`。
- **为什么用 oklch 作者 + oklab 混合**：OKLab 是感知均匀的笛卡尔空间，适合混合/透明过渡；OKLCH 是其柱坐标形式，固定 L/C 只转 hue 即可得到稳定、可读的随机组色。Tailwind CSS 在 v4 将所有 `color-mix()` 与 gradient 从 `in oklch` 改为 `in oklab`（<https://github.com/tailwindlabs/tailwindcss/pull/15201>），因为低彩度 neutral 在 oklch 下 hue 可能被视作 powerless 后与有色端混合产生 hue 漂移（Chromium issue <https://issues.chromium.org/issues/565837690>；Tailwind neutral hue `none` 讨论 <https://github.com/tailwindlabs/tailwindcss/issues/19830>）。
- **浏览器 baseline**：oklch/oklab/color-mix/light-dark 为 Baseline 可用；相对颜色语法 `oklch(from var(--x) ...)` 自 2024-09 Baseline；本库按用户要求只考虑现代浏览器，不保留 hex/`@supports` 回退。
- **组色随机种**：使用 `pipe.id`（稳定身份，label/color/顺序/尺寸变化都不改 id）做 FNV-1a 32-bit，取 `(hash % 3600) / 10` → 0–360° hue；主题定义 `--_nl-group-l`/`--_nl-group-c`，CSS `--nl-group-color: oklch(var(--_nl-group-l) var(--_nl-group-c) var(--nl-group-hue))`。显式 `Pipe.color` 仍以 `--nl-group-color` 内联覆盖；不持久化任何字段到 LayoutDoc。
- **后续可继续**：三主题可再收窄为“种子色 + 派生私有 token”（减少重复的 tab-active/settings-active/splitter/resize-border 手写值）；neutral token hue 可用 `none` 替代 `0`；`@property` 不要把主题 token 注册为 `<color> + inherits:true`（`light-dark()` 在 computed-value 时解析会破坏局部主题）；如需 P3 宽色域，按 sRGB-safe token 基础再 `@media (color-gamut: p3)` 覆写，并显式 clamp chroma。
- **参考**：web.dev “Color themes with Baseline CSS features” (<https://web.dev/articles/baseline-in-action-color-theme>)、CSS Color 5 (<https://www.w3.org/TR/css-color-5/>)、Tailwind PR #15201 (<https://github.com/tailwindlabs/tailwindcss/pull/15201>)、Chromium issue #565837690。

## 可访问性现状与待办

- 已落地：设置面板重建保留焦点/选区/滚动；打开设置聚焦 active embed tab，Esc/关闭把焦点还给分组头/pipe 标签/active pane；单栏 strip 分组头 `aria-expanded`/`aria-controls` 唯一 id，重建按描述符恢复焦点；分隔条为可聚焦 separator，带键盘调整与 `aria-valuenow/min/max`；pane/root 标签关联；polite live region 播报拖拽/落点；根设置链接为真实 `<button>`；drop 视觉 `aria-hidden`。
- 未做：settings 树披露按钮 `aria-controls`；单栏 roving 方向键/type-ahead；主窗 + PiP 多实例 ARIA 自动化快照；更多键盘 drop 替代路径；拖拽/设置语义的 Playwright ariaSnapshot 回归。

### 设置全量展示、密度联动与交叉轴 edge（当前）

- Settings pipe 内各分区与控制列表不再使用 `max-height`/内部滚动（`.nl-settings-pane`、`.nl-pipe-settings-list`、`.shortcuts-list`、`.history-list` 全量展开），由外层设置管道的原生纵向滚动承载，底部 tabs 仅做快速跳转；滚动记忆/scroll-spy 保持。
- Settings pane 的 header/body 字号、padding、gap、控件高度、行高统一走 layout tokens；demo mock 内容、builtin shell（含输出/工具栏）与 settings 内 keys/history/import/preferences 字体全部改为 density token，随 compact/default/touch 同步变化。
- Demo host preferences 直接并入 root fields 的 Global fieldset（`data-settings-preferences="host"`，使用 native 字段样式与间距，无独立标题/说明/顶部分隔面板）；只有两个选项的偏好（拖拽预览、Shell 编辑器）使用 radio，3+ 选项（主题/密度/语言）保留 select。theme/density/dragPreview/shellEditor/flush/fullPage 写入 `LayoutDoc.ui`（`set-ui-preferences` 历史中立，不进 undo 步但随文档导出/导入）；`flush` 在 `layout.update` 前应用到 CSS 变量以即时生效；语言保持宿主 runtime key。
- **交叉轴 edge 统一为「根直接子节点始终有，嵌套子节点收缩后才有」**：根 pipe 的每个可见直接子节点（含单子节点/多子节点/满高）始终显示底边（x 流）/右边（y 流）交叉轴 edge（`data-resize-field="crossSize"`），可向内拖拽收缩或拖回恢复，组/解散后提升回根的 pane 与新建根 pane 一致；嵌套子节点仅 `crossSize` 小于父可见交叉轴时显示，满跨用角点或外层 pipe edge。根 pane 的流轴尾边（右边/下边，改沿流轴 `size`）与交叉轴尾边（下边/右边，改 `crossSize`）正交并存；不再是「只有根唯一子节点才有底边」的特例。底边命中带半宽居中，覆盖 title bar 底边但不吞按钮；tooltip 标明流轴/交叉轴和底/右边。Active pane 的 1px 内圈 accent border 用 `::before` 画在 header 之上，外圈 3px 保留。
- 根条带在左时 settings panel 紧跟左侧 strip（`justify-content:flex-start`），右侧保持贴右。

### 独占输入 shortcut/主题色、Keys 精简与拖出弹窗提示

- **独占输入**：`input-exclusive` 作为 Keys 中可重绑动作（默认 `Control+Shift+Enter`），支持录制/清除/Reset all 并写入快捷键 overrides；主窗口禁用适配器内置默认避免重绑后旧键仍触发，capture 监听允许该动作随时切回非独占。启用时 `.nl-root[data-input-exclusive="true"]` 的 active pane 外圈与 `::before` 内圈使用 `--layout-exclusive-color`（day/night/warm 各自 OKLCH 值，可覆盖），过渡用 `--layout-transition`/easing；`data-camera-motion="off"`、`prefers-reduced-motion` 与拖拽/调整时禁用过渡。
- **Keys 精简**：只有 4 个无默认键动作保留为 Unassigned 行（Copy JSON、Import、Theme、Density）；add-pipe/reset/floating-windows/print-preview/drag-preview/drag-backend/shell-editor 通过 `inKeys:false` 从快捷键列表与 shortcut 注册表移除，仍保留工具栏/shell 动作与 i18n 文案；空默认键表项从 keymap/TUI keymap 清除。
- **设置 flow 切换保持位置**：scroll↔tabs 切换按旧流当前锚点 pane + 相对滚动偏移重定位（视觉不跳到别的 pane）；同流字段更新保留 scrollTop；tabs 模式点 chip 切换 pane 才回到顶部。
- **独立弹窗（拖出浏览器）**：设置字段中文「独立弹窗（拖出浏览器）」/英文 `Pop out (drag outside browser/layout)`，radio 仅提供画中画/独立窗口/新标签页；`none` 仅宿主内部禁用能力，当前文档解析为 none 时只读展示已禁用项。demo 工具条只保留单一 `popout` 动作（默认 `Alt+Shift+V`，无按模式拆分的重复按钮），按 `resolveDragOutPopout` 动态打开对应方式（none 禁用），label/title 与提示随模式与 locale 同步。
- **拖出布局提示（builtin）**：拖出 `.nl-root` 且 `dragOutPopout !== "none"` 时，DOM 适配器在 root 内显示居中高对比 `.nl-popout-hint`（“松开可独立弹窗 / Release to pop out” + 方式胶囊：画中画/独立窗口/新标签页，`data-drop-kind="popout"`/`data-popout`）；pointer ghost/announce 同步 popout 文案，native 已捕获 OS 图像不动态改文案但 root class/popout hint 仍由共享 DragCore 更新；Native 拖到页面内 root 外（toolbar/status/body）即时显示提示并在 drop 打开弹窗，跨布局根仍 copy 不误触发；拖出浏览器窗口外无 drop，通过 dragend 兜底触发弹窗（dropEffect="none"、最后 target detach、未被 Escape 取消；跨窗 copy/move 不误触发）；`none`/回到布局内/取消/完成即清理，属于适配器内置交互而非 demo 逻辑。独立弹窗（window/tab/PiP）内 pointer 拖出触发 `onDragOut` 时视为归位主布局（`SurfaceOptions.onDockRequest`；window/tab 经 BroadcastChannel `{t:"dock",nodeId,isPipe}`，PiP 同 realm 直接调用），不是跨窗 drop 定位。
- **全页与文档/打印投影**：`fullPage` 让布局根成为固定顶层 popover，跳出宿主祖先裁剪/transform，不退化为空白或重挂 DOM；进入文档预览/打印时临时暂停 popover 以便文档流扁平化；切片视图（`filterDocForLayer`）保留其它 `ui` 但强制 `fullPage:false`，避免嵌套/弹出挂载抢占顶层。顶栏 `print-preview` 显式切换只读文档投影（页面 chrome 隐藏、保留吸顶退出入口，document 模式令布局根 `inert`、移出其中焦点、暂停指针/快捷键并取消 native 拖拽/预览与 `draggable` 标记，退出恢复原 inert/滚动/DOM/交互）；mount 监听 `beforeprint`/`afterprint` 自动进入 document 并恢复之前模式（手动 document 保持 document），每次实际切换（含自动打印）触发 `callbacks.onPresentationChange(mode)`，demo 据此同步自身 chrome（页面滚动保存/恢复、html/body data attr、print-preview 按钮状态/文案/aria），自动打印不弹通知；`@media print` 共享同一投影 CSS，复杂内容/页眉页脚保真仍宿主责任。屏幕预览保留根条带 sticky，打印隐藏 strip 与交互装饰、强制浅色/day token、pane header 在内容前且避免跨页断裂，无第二套打印 DOM。Help 打开时为独立 manual top-layer popover，在 `fullPage` 之上仍可点击，关闭移除 popover 并恢复原焦点。
- **原生拖拽后端与跨窗 move（当前）**：`LayoutDoc.dragBackend` 为文档全局偏好（省略=`auto`；`auto`/`pointer`/`native`；命令 `set-drag-backend` 普通可撤销并随 doc/JSON/export）；`resolveEffectiveDragBackend` 优先 doc 显式值，auto 时 host `interaction.dragBackend` 其次，否则环境默认。环境默认：Chromium 系移动端（Android Chrome/WebView/Edge/Samsung/Brave、iPad Chrome/CriOS 保守处理）因 issue 363930156 → `pointer`，其他（桌面任意浏览器、Android Firefox/FxiOS、非浏览器运行时）→ `native`。设置 Global 提供 3 个 radio（自动/指针/原生 DnD，默认自动）；顶栏 `drag-backend` 循环 `auto → pointer → native → auto`，按钮显示偏好/解析结果（如 `Drag: Auto (Native DnD)`），`data-drag-backend` 为实际 resolved；popout/PiP/floating mini 通过 doc 快照/更新同步；已删除旧 `niri-layout-demo/dragBackend` localStorage key/storage 同步（无迁移）；Chromium 移动端 tooltip/aria 仍附 issue 与提交新 bug 表单链接。仅鼠标走 Native HTML5 DnD（触屏/触笔仍 pointer；两种后端共用 `drag-preview.ts` 的 `.nl-drag-ghost` 预览并遵守 `doc.ui.dragPreview`，Native 通过 `dataTransfer.setDragImage()` 捕获自定义快照并在下一 task/结束/取消/销毁清理，不支持动态更新已捕获图像的 detach 文案；iframe/canvas 上覆盖 `.nl-dnd-shield`）。同布局拖拽沿用插入线/落点反馈与单步 undo；跨布局/窗口 payload 经严格校验，origin MIME `application/x-niri-layout+origin`（`{format:"niri-layout/origin",version:1,layerId,nodeId,kind}`，`nativeDrag.originMimeType` 可改；`surface.ts` 自动为 PiP 与 `mountPopoutPage` 配置 origin，普通主窗口不写）严格解析并校验匹配 payload rootId/rootKind；外部 drop 先调 `nativeDrag.onExternalDrop`，返回 true 跳过低层复制，否则默认 `planBranchImport` 复制导入并重映射 id（`reservedNodeIds` 与 pop-out 切片快照避让主文档节点），非法/超大/未知 payload 拒绝并播报。demo 主窗口 `onExternalDrop` 仅对匹配当前 doc detached popout carrier 的来源执行 move（pane `move-pane` / pipe `move-pipe`，主布局 drop target，保留原 id，顶层分支回同轴父 pipe 恢复原 size + 数值 crossSize，聚焦目标 layer/pane；carrier 变空且解析 `autoCloseEmpty=true` 时同批 remove-layer 并关闭 popup（无 restore），false 保持空 popup；单步 undo/redo；失败回退 copy）；其它跨窗/跨主布局/浮窗仍 copy。Pointer 跨窗限制：独立 window/document 没有共享 Pointer drop target（capture 绑定源文档、`elementFromPoint` 仅当前文档），Pointer 无法检测跨窗 drop 落点，跨窗 drop 定位/复制依赖 Native DnD；但从独立弹窗（window/tab/PiP）用 pointer 拖出（触发 `onDragOut`）现在视为归位主布局：DOM `SurfaceOptions.onDockRequest`（window/tab 经 BroadcastChannel `{t:"dock",nodeId,isPipe}`，主窗口 doc 快照带 `dockBack`；PiP 同 realm 直接调用），demo 执行 move（保留 id、不复制）：顶层分支若源 layer 仍 live 且原父 pipe 存在则回原父原槽位（同轴恢复 `size`/数值 `crossSize`）；否则（源层不可见/删除/原父不存在，或拖出嵌套节点）插到当前活动 live layer 的激活 pane 前方（`activePaneId` 所在 parent pipe 当前 index；无有效 active pane 回退该层根 pipe index 0）；carrier 变空且 `autoCloseEmpty=true` 同批 remove-layer 并关闭弹窗，false 保留空弹窗；单步 undo/redo；`dragOutPopout="none"` 保持弹窗内原 fallback。Native 拖到页面内 root 外走共享 detach/popout 流程（drop 调 `onDragOut`，抛错回退布局内 wrap/detach），拖出浏览器窗口外通过 dragend 兜底触发弹窗（Escape 取消、跨窗 copy/move 不误触发）；pop-out carrier 无 pane/pipe 且解析 `autoCloseEmpty=true` 时自动关闭窗口并同批移除 carrier（单步 undo；false 保持空独立窗口）。已知边界：popout→main move 的 undo 恢复 detached carrier 分支但不自动重建已关闭的 popup 窗口/surface record（隐藏孤儿 carrier 直到 reload/redo）。

### Layer Phase 1：visible / 顺序 / 背景（当前）

- `Layer` 删除 `style`（不再用 CSS opacity/pointerEvents 伪装可见性）；加 `visible?: boolean`（省略 true，live = visible && !detached）。`set-layer-visible` 隐藏 active 回退最顶层 live，show 不抢焦点；`focus-layer`/相对层切换跳过 hidden/detached；`focus-pane` 不把 activeLayerId 指向隐藏层；隐藏/解除 detached/移除最后一个 live 层被拒绝；repair 恢复至少一个 live 层；pop-out 切片忽略主文档 visible（detached 表面始终显示自己）。
- 隐藏层**保留 DOM 与状态**（不 unmount）：`data-layer-hidden="true"` / `.is-layer-hidden`、`inert`、`aria-hidden=true`、CSS `visibility:hidden!important; opacity:0!important; pointer-events:none!important`；CodeMirror/iframe/滚动状态隐藏后显示仍保持同一节点。非 active 仍 inert + pointer none。
- `move-layer` 只改顺序：DOM `.nl-layer` 顺序与 zIndex（背景 z0，层从 z1 起）同步 `layers` 数组；仅当相对顺序不一致时移动节点，避免拖拽预览重排导致 pointer capture 丢失；active pane/焦点不变。
- 宿主 `hooks.renderBackground(slot, { root })` 在 `.nl-root > .nl-background[data-nl-part="background"]` 挂壁纸/背景，`pointer-events:none`、z0、不进 `LayoutDoc`/focus/undo；destroy 调 cleanup；demo 用 `.demo-wallpaper` 验证。
- shell `LayerInfo.visible` / `LayerSearchQuery.visible` / `layer.set(target,{visible,index})`、`ViewLayer.visible` 与 TUI 跳过 hidden 同步；e2e 覆盖背景槽、overlay 隐藏→显示→隐藏保留同一 pane 节点、hidden 不命中、show 不抢焦点、move-layer 的 DOM/z/active 保持、隐藏最后 live 被拒与导出 `visible:false`。
- 双击 flow edge 顺序修正为 `100% → fit-content → 100%`；e2e 覆盖鼠标与触摸双击循环、null 回退、50% maxLength 上限与 100% 不溢出。


### Phase 2 悬浮窗（当前）

- **定位**：可选包 `@niri-layout/floating`，经典堆叠悬浮窗（不是 OS 合成器/docking workbench）：`FloatingDoc` 独立于 `LayoutDoc`，`windows` 数组即 z；normal 存恢复矩形、maximized 渲染工作区、minimized 保留 DOM/几何但不可见；close/minimize focused 回退最顶层非最小化窗口。demo 悬浮窗文档默认空，不预置示例；`demo-float-*` 示例只在空覆盖层点击「加载示例窗口」时追加（不改布局、一步 floating undo），用户悬浮窗口为 `float-*`。覆盖层不自动弹出，空态卡片仅在显式打开时出现并可关闭；最后一个窗口消失自动收起，从 0 恢复窗口的 undo/redo 重新打开并聚焦。
- **交互**：标题栏拖动/双击最大化（4px 阈值、`setPointerCapture`、rAF 合帧、pointerup 单条 `set-window-bounds`/`set-window-state`、Esc/pointercancel/blur 取消）；8 方向缩放；左右边缘半屏吸附、顶边最大化虚线预览；最小化 dock 点击还原聚焦；键盘方向键移动 / `Ctrl+方向键` 缩放（Shift 1px）；关闭按钮可委派 `onRequestClose`，可选 popout/dockBack 按钮仅在宿主提供回调时出现。最小化保留 DOM/iframe/编辑器/滚动状态，刷新后窗口的尺寸/最小化状态/焦点恢复，工具栏 `Floating (n)` 直接显示数量（含最小化提示）以便发现。
- **焦点/输入优先级**：`onFocusChange` + `createFloatingFocusArbiter` 让浮动焦点调用 `layout.controls.setInputExclusive(true)` 暂停布局快捷键/手势，点击布局区域 `blurWindow` 释放；浮动 root 在冒泡阶段拦截 pointer/key/wheel/touch/focusin，避免布局视作 niri 手势。空覆盖层没有聚焦窗口时不进入独占输入。窗口 DOM 按 id 只创建一次并在最小化时 `hidden`/`inert`/`aria-hidden`；`renderWindow` cleanup 只在关闭/destroy 调用。
- **视觉/ARIA**：root `.nl-floating-root` 继承 `.nl-root` 主题/密度 token，独立场景可 `setTheme`/`setDensity`（OKLCH 种子）；窗口 `role=dialog aria-modal=false aria-labelledby`，激活态 accent 外圈；8 向缩放把手 `aria-hidden`（键盘调整在窗口/titlebar 上），dock 为 labelled region + 还原按钮，吸附预览 `aria-hidden`。操作按钮层级高于 resize 命中带避免误触。
- **pane/pipe ↔ 悬浮窗切换（当前）**：`Alt+V`（Keys 可重绑动作 `toggle-floating`，中文「悬浮 / 取消悬浮」）把当前活动 pane 悬浮为页面内新建悬浮窗；`toggleFloating(nodeId)` 也支持整个 pipe。悬浮/独立弹窗/停靠共用 `branchTransfer.ts` 纯计划（`planBranchDetach`/`planActiveRootBranchDetach`/`planBranchRestore`），源容器通过 `keepSourcePipe` 保持不 ungroup，carrier root 继承来源解析 `autoCloseEmpty`（仅 false 显式写入，默认 true 省略），停靠还原槽位/同轴尺寸与数值 `crossSize`/焦点并移除 detached carrier，布局+悬浮一步组合 undo/redo；跨轴或 CSS 长度 token 原值无法由当前命令写回，退回默认。关闭布局来源悬浮窗同时移除 carrier。独立弹窗 carrier 清空且解析 `autoCloseEmpty=true` 时自动关闭 popup 并同批移除 carrier（单步 undo），false 保持空 popup 可继续加内容。运行时 origin 不跨刷新/导入，刷新后停靠落到活动 live 层根。
- **悬浮窗焦点路由（当前）**：`actionTarget.ts` 按可见焦点路由 demo 动作。悬浮窗焦点下宿主全局动作（撤销/重做等）作用于组合历史，`Alt+Q` 关闭当前悬浮窗，`Alt+V` 只停靠当前布局来源悬浮窗；布局作用域动作被 claim 后跳过，不改背景布局；独立悬浮窗获得焦点时 `Alt+V` 不会穿透去悬浮背后平铺窗格。输入框/编辑器、帮助模态、显式独占与 host-first 仍让键（`input-exclusive`/`toggle-floating` 作为逃生口可用）。关闭 Help 恢复原焦点（含悬浮窗内 pane）且不改背景 active pane；全局 Esc 回落不穿透悬浮窗/host-first/显式独占，布局内打开的设置仍可用 Esc 退出。
- **顶栏（当前）**：GitHub 图标（新窗口打开仓库）与 `?` F1 帮助按钮位于可横向滚动的 `#actions` state 组、Flow 之前；两个图标随密度 token 缩放并保持 32/44px 点击目标。
- **取舍**：不依赖第三方窗口库；运行时不变量为纯 `FloatingDoc` + 原生 DOM 控制器，demo 用 `DemoHistory` 组合布局/浮动快照实现单步 undo 与 dock-back，独立 `floating` localStorage 与导出 JSON 字段。
