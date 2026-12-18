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
| edge 长按 / 双击 | 普通单击无动作；长按松手直接切全局 `LayoutDoc.resizeMode` `extend↔resize`；双击切 `fit` ↔ `maxLength`（null 无限制回退 100%）；角点 hover 显示 diagonal cursor（nwse/nesw），`[data-drag-handle]` 优先拖 pane；fade 方向含 active 时朝被拖边缘（右/下/左/上） | `.nl-root.is-edge-active[data-edge-mode]`、`.nl-splitter[data-resize-mode]`、`.nl-root[data-corner-cursor]` | 无需点击预激活；active border 不隐藏；拖拽/调整期间关闭 transform transition |
| pane 外层 X（outer） | 匹配父轴 direction 时用管道 edge 插入线重排/加入（无 pane overlay/hint）；不匹配方向与菱形 union 新建嵌套 pipe，且与 inner 同向 action 相同 → 高亮对应方向**整块 X 楔形** | `.nl-pane-drop-zone.is-*`（wedge 时显示）, `.nl-drop-indicator[data-axis]` | 只有与父 pipe 轴一致的方向才 reorder/join；同向 action 相同才亮整块楔形（`data-highlight="wedge"`） |
| pane 内层菱形（inner） | 菱形（75% 宽高、约 28% 面积）分上/右/下/左 4 个 kite 小段；同向 action 不同（父轴方向 inner=new pipe / outer=reorder）时**只高亮当前 kite 小段**；action 相同（垂直父轴方向，两者都 new pipe）时由整块 X 楔形高亮取代 | `.nl-pane-drop-diamond`, `.nl-pane-drop-diamond-part`, `[data-highlight="kite|wedge"]` | 永远创建嵌套子 pipe（同轴也允许），方向取主导轴，Shift hoist 也用 edge 插入线；不再有 green/purple drop token |
| 拖拽目标 pipe | **无整块 body 半透明染色**；目标由 edge 插入线（加粗 + 端点 cap）、pane X 菱形/楔形以及 gap/空 pipe 的指针旁文本 hint 表达；`.is-drop-target` 保留为语义 hook + `data-drop-target-kind`，indicator/line 带 `data-drop-*` 供自动化；forced-colors 使用 Highlight 边框/填充 | `.nl-drop-indicator[data-axis]` / `.nl-drop-hint` / `.nl-drop-indicator.is-pane-zone` | 移除后不再像选中/分组 tint，也不再在 root gaps 出现整片 glow；空/sparse 目标用 hint 文案补足目标名 |
| 拖拽 ghost | title / tab / pipeName 共用同一 `.nl-drag-ghost` 尺寸与字体（不再有更小的 chip ghost）；拖出布局虚线 `.is-detach` | `.nl-drag-ghost` / `.nl-drag-ghost.is-detach` | 统一拖拽原语：pane header 可落 tabs 栏，chip 可落上方滚动区 X zones |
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

## 拖拽 dropzone 审计与决定（无 body 染色）

- **旧行为**：`highlightDrag()` 给目标 `.nl-pipe` 加 `.is-drop-target`，CSS 给 `.nl-pipe-body` 涂 9–10% accent 底色（demo 还有 1px 55% inset 边框）；它会同时出现在 pipe 重排、pane move、pane group 三种完全不同的语义上，group 时涂的还是目标 pane 的**整个父 pipe**，paint 在 root gaps 上像全局面板 glow / 被选中，且半透明低对比本身不满足非文本对比要求。
- **多 agent 讨论 + 外部参考**：
  - Apple HIG Drag and Drop：显示**插入点**或只在目的地可接受时高亮容器；多个可选目的地时一次只给一个明确 cues（<https://developer.apple.com/design/human-interface-guidelines/drag-and-drop>）。
  - NN/g Drag-and-Drop：拖拽全程需要清晰反馈，但避免与 hover/selected 状态混淆（<https://www.nngroup.com/articles/drag-drop/>）。
  - WCAG 2.2 2.5.7 拖拽动作需有非拖拽替代路径（本库保留 Alt 键盘移动）；1.4.11 非文本对比要求 3:1，低透明度 tint 不能作为唯一指示（<https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html>）。
  - Dockview DnD compass/overlay、Atlassian pragmatic-drag-and-drop Hitbox：显式 drop cell/conditional targets；VS Code 边缘 zone 过窄的社区反馈：edge line 需更显眼（<https://dockview.dev/docs/core/dnd/dndCompass/>、<https://atlassian.design/components/pragmatic-drag-and-drop/optional-packages/hitbox/about>、<https://github.com/microsoft/vscode/issues/198603>）。
  - Anthropic/OpenAI computer-use 指南：截图型 agent 对高对比、语义明确、带文本标签的状态更可靠，DOM 自动化则依赖稳定 `data-*` 属性（<https://docs.anthropic.com/en/docs/build-with-claude/computer-use>、<https://openai.com/index/computer-using-agent/>）。
  - 两个子 agent 结论：一方建议保留但缩窄为目标 pipe 的非填充 corner frame + 文本标签；另一方主张完全移除 body wash，加强 edge line + 文本 hint + 数据属性。最终采纳**移除整块半透明染色**（直接解决用户痛点/不再像选中），同时加强 edge 插入线（4px、canvas 分隔 halo、两端 caps）、为 pipe 背景/空目标显示指针旁 `.nl-drop-hint`（`Drop into {pipe}` / `放入 {pipe}`），并暴露 `data-drop-kind` / `data-drop-pipe-id` / `data-drop-index` / `data-drop-target-pane-id` / `data-drop-mode`，保留 `.is-drop-target` 类和 `data-drop-target-kind`；forced-colors 下高亮 cues 用 `Highlight`，reduced-motion 关闭 X/线条动画。
- **各语义 cue**：
  - pane reorder/join/hoist：edge insertion line（无 body fill、无额外 hint，保持简洁）；
  - pane group：inner X diamond / outer wedge + 现有 pointer hint；
  - pipe body / gap / empty pipe：edge insertion line + 指针旁 `Drop into <pipe>` hint；
  - strip：strip inset 高亮 + `.nl-drop-line`；
  - detach：ghost 虚线 + 文案；settings/无效：清空所有 cue。

## JS shell single full-bleed surface（设计依据）

- **TempleOS / HolyC shell**：直接、无仪式、prompt 立即可用；保留 monospace/高对比/键盘优先，不复制复古观感（<https://templeos.org/>、<https://en.wikipedia.org/wiki/TempleOS>）。
- **Typora**：去掉 preview/mode switch 与多余 chrome，单一 live editing surface；因此 shell 去掉 editor/output 双卡片、外框 padding 和多余装饰，代码与输出在同一全出血 surface 中，输出行内跟随输入，无独立 output 卡片（<https://typora.io/>）。
- **IPython interactive tutorial**：In/Out 语义、自适应 Enter（完整即运行，否则换行）、Shift+Enter 换行、Tab completion、Mod+Enter 显式运行、历史/可复制结果；本库实现为表达式优先 eval（无需 `return` 显示 `1+1`/`await` 值，程序体 fallback）、smart Enter、`Shift+Enter` 换行、`Mod+Enter` 运行、`Mod+K` 清空 transcript（保留草稿），错误 inline 显示（<https://ipython.readthedocs.io/en/stable/interactive/tutorial.html>）。
- **Chrome DevTools console / Jupyter / Observable**：结果附着在产生它的代码后，表达式 cell 显示值，语句需显式输出/`return`；本库由 CodeMirror end-of-document block widget 把宿主 `.nl-shell-output` 放进 `.cm-content` 内，输出随代码同一 scroll，EditorState 文档保持纯代码（undo/全选不被输出污染）；惰性检查器保留描述符安全（不触发 getter/Proxy get trap）、rAF 分块与 Cancel；fallback textarea 把同一输出停靠在共享 `.nl-shell-editor` surface 内（<https://developer.chrome.com/docs/devtools/console/reference>、<https://jupyter-notebook.readthedocs.io/en/stable/notebook.html>、<https://github.com/observablehq/notebook-kit>）。
- **布局**：pane body 只包含 `.nl-shell-editor`（CodeMirror 或 textarea）+ sr-only 安全说明；runtime/Run/Clear 仍在 pane title slot；`.nl-shell` 全高 100%、无 padding/card border；CodeMirror `.cm-editor` 100% 高、无边（无边框/无圆角）；输出 `.nl-shell-output` 透明无边框，`.nl-shell-inline-output` 仅一条柔分隔线；busy Cancel bar 改为行内 sticky，不再绝对定位悬浮在编辑器上。

## 全局唯一 tabs 栏（`singleTabsBar`）与浏览器标签组参考

当 `LayoutDoc.singleTabsBar=true`，嵌套 group pipe 的独立 strip 全部隐藏，只保留 root strip；此时 root strip 不是扁平 chip 列表，而是一棵**运行时可展开的嵌套分组树**（状态只在 mount runtime 的 `singleTabsCollapsed`，不改 doc、不进 undo）：

- **分组视觉**：每个 pipe 一个彩色 `.nl-single-tab-group` 容器（`pipe.color` 优先，否则按 pipe id 稳定映射到调色板），带圆角色点 + 着色下划线/容器底色 + 胶囊分组头（标签、成员 pane 数 badge、展开箭头 `▾`）；展开后成员叶子沿用组色下划线，active 叶子加强底色/字重/`aria-current`/`is-active`，不只靠颜色表达。
- **交互**：点击分组头**只切换展开/折叠**（不激活、不关闭设置、不改布局），折叠且包含 active pane 时显示 Firefox 式 `.nl-single-tab-proxy` active leaf；点击叶子沿用通用 strip 激活路径（focus + camera nearest + 关设置）；双击标题仍按 `titleDoubleClick`；分组头不触发中键关闭整组、不参与拖拽，避免误删空间 pipe。嵌套层级可独立展开/收起；全部展开时仍是一条可横向滚动的单行条带（strip 高度/几何不变）。
- **可访问性**：分组头是原生 `<button aria-expanded aria-label="<label>, group, N panes[, contains active pane]">`，叶子 `role=tab` + `aria-selected`，唯一栏容器 `role=navigation` + aria-label；`forced-colors` 下保留下划线与 focus 轮廓；`prefers-reduced-motion` 关闭 chevron transition。完整 roving-focus/树语义留作后续增强。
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
| 高 | 拖拽目标 pipe 背景涂在外层盒，含 strip 且超出滚动区 | 已修：`is-drop-target` 只作用 `.nl-pipe-body`（滚动视口）；demo 重复规则同样收窄 |
| 高 | X 三层语义过于复杂，同轴/异轴只能靠猜 | 已收敛为两层：outer X 匹配父轴时用 edge 插入线重排/join（无额外 hint/overlay），不匹配时与 inner 菱形 union 新建嵌套 group pipe；高亮按同向 action 是否相同——相同（都 new pipe）亮整块 X 楔形，不同（内 new pipe/外 reorder）只亮内菱形 kite 小段（统一 accent 色，删除 green/purple drop tokens） |
| 中 | 组合/解体重算宽度不记忆，横竖轴 token 互相误读 | 已统一：anchor 槽位 size 传播 + cross-axis clear + Ungroup 传播 pipe size |
| 中 | 条带只能在底部，不能纵向靠左/右或横向靠顶 | 已加 `stripPosition`（继承/null 重置）+ inner rect 几何 + 管理器 `Strip:` 循环切换；splitter/indicator/drop 均用 `inner` |
| 中 | Expand 无视觉状态 | 已加 `.nl-pipe.is-expanded` 虚线框（仍为 runtime/可 Esc） |
| 中 | Screen 与 Full niri 在 DOM 上相同 | 已加 `.nl-root[data-fill-screen="true"]` 供宿主/样式区分 |
| 中 | settings tab 一个按钮叠了 click 管理/dblclick 全屏/wheel 切 tab/drag 移 pipe | **保留能力但降低误触建议**：未来可把 drag grip 拆出或把全屏从设置 tab 移走；当前设置面板动作/快捷键和文档已明确 |
| 低 | 竖向 root 无 strip，settings 入口不可达 | 已知限制：兜底用 root settings chip 可后续加；目前文档建议横向 root 作为主布局 |

## Demo 入口迁移（主从收敛）

- demo 顶栏去掉 Group/Clear/Keys/Import JSON/Layers；快捷键、Import JSON、Layers 通过 `renderPipeSettingsActions`
  进入 root niri 的 settings panel（内嵌竖向 tabs pipe：`tabs` / `keys` / `import json`；`data-host-settings-action="layers"`），
  Clear 由 root settings **Close all** 或 JS shell `niri.close_all()` 取代。
- Layers 面板本身是 `.nl-root` 的顶层 DOM 子节点（`#layout > #layers`，z-index 15），独立于 `.nl-layer` 栈；
  Keys / Import JSON 现在是 settings panel 的内嵌 tabs；settings panel 是 protected runtime 面板，不可解散/拖出。内嵌竖向 pipe 默认固定 720px 阅读宽并由 root maxLength 上限夹取（窄屏自动铺满），可拖左右边缘手柄调整宽度且保持居中（双击恢复 720px）；root 另有 `fields` 原生表单 tab，分 Root-only（label/color）、Global（resizeMode + titleDoubleClick，文档级不继承）与 Inherited traits（flow/gap/stripPosition/maxLength/newPaneType；maxLength 留空=null 无限制；newPaneType 默认 JS shell，统一驱动所有默认新建 tab/pane）三组；内嵌 tab 与 pane 标题栏 reorder 共用文档拖拽的 4px 阈值/主题化 ghost，拖出设置管道即取消。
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
  ED --> DBL["dblclick: set-node-size fit ↔ maxLength (null 无限制→100% 父可见长度)"]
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
  Normal --> FitMax: double-click edge fit↔maxLength
```

### 4. 尺寸记忆 / 历史（一条命令一步 undo）

```mermaid
flowchart LR
  A["root(x): pane1 width=W1, pane2 width=W2"] -->|inner diamond bottom + anchor pane1| B["group-panes: new pipe(y) size=W1; pane sizes cleared（跨轴）"]
  B -->|Ungroup| C["dissolve-pipe: root(x) children pane1,pane2 size=W1 each"]
  B -->|Undo| A
  C -->|Undo| B
```
