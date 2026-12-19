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

- **分组视觉**：每个 pipe 一个彩色 `.nl-single-tab-group` 容器（`pipe.color` 优先；否则以稳定 `pipe.id` 做 FNV-1a 种子生成 0–360 **OKLCH hue**，按主题亮度/彩度 `--_nl-group-l`/`--_nl-group-c` 生成 `oklch(L C H)`，不再映射固定 8 色调色板；hue 在重命名/激活/折叠重建后保持不变），带圆角色点 + 着色下划线/容器底色 + 胶囊分组头（标签、成员 pane 数 badge、展开箭头 `▾`）；展开后成员叶子沿用组色下划线，active 叶子加强底色/字重/`aria-current`/`is-active`，不只靠颜色表达。
- **交互**：点击分组头切换展开/折叠（不激活布局），折叠且包含 active pane 时显示 Firefox 式 `.nl-single-tab-proxy` active leaf；点击叶子沿用通用 strip 激活路径（focus + camera nearest + 关设置）；双击标题仍按 `titleDoubleClick`；分组头不触发中键关闭整组。**拖拽**：分组头可作为 pipe 拖拽（按分组头左右侧锚定重排兄弟，拖到其他组成员上成为其子 pipe）；嵌套叶子按最近真实父 pipe + 叶子锚点解析（折叠 proxy 用其真实 `data-pipe-id`，不与外层 wrapper 混淆），微小拖动保持同父同序不会 ungroup 到 root；同槽位落点直接 no-op 不发命令。**长按**：在 pipe chip / 分组头 / pipeName 上按住不移动并松手（≥`longPressDuration`）打开对应 `.nl-pipe-settings`，不修改文档也不切换折叠；触摸长按后继续移动仍进入拖拽。**展开/折叠动画**：只给刚切换的 group 加 `data-single-tab-animate="expand|collapse"`，成员/proxy 使用 140–150ms opacity + 轻缩放/位移，chevron 旋转；遵循 `data-camera-motion="off"`（`setCameraAnimation(false)`）与 `prefers-reduced-motion`，不动 width/height、不影响滚动条。嵌套层级可独立展开/收起；全部展开时仍是一条可横向滚动的单行条带（strip 高度/几何不变）。
- **可访问性（已落地部分）**：分组头是原生 `<button aria-expanded aria-controls=... aria-label="<label>, group, N panes[, contains active pane]">`，分组 wrapper 每次 mount 生成唯一 id（支持多实例/PiP 不冲突）；设置重建保存结构路径 + 文本选区恢复焦点，打开设置聚焦当前 embed tab，Esc/关闭把焦点还给对应分组头或 pipe 标签；同步 strip 重建时按 group/leaf/settings 描述符恢复焦点；drop line/indicator/hint 设 `aria-hidden`。已知遗留：单栏叶子仍 `role=tab` 嵌套在 `navigation` 而非合法 tablist/tree 复合模式，settings 嵌管 `scroll` 流仍用 tablist 语义，tabs 树/分隔条缺完整键盘与 roving 语义，拖拽无 live-region 播报——见下方 v0.2 可访问性审计。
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

## v0.2 可访问性审计（WAI-ARIA APG 对抗检索）

**关键约束（APG/ARIA 1.2）**：
- `role=tab` 的 children 是 presentational（子元素被扁平为文本），tab 内不能再放按钮/嵌套 tablist；`role=tablist` 的 required owned elements 只能是 tab，`+` 按钮/设置按钮混在 tablist 内不合法。
- 嵌套 tablist 合法但强烈不建议；需要任意深度层级时应用 `tree`/`group`/`treeitem`（treeitem 不能包多个可交互按钮）或嵌套 disclosure（`button[aria-expanded][aria-controls]` + region）。settings `tabs tree` 行内同时有 checkbox/gear/focus/close 多个控件，更接近 `list`/`listitem` 或 treegrid，不能简单标成 treeitem。
- 复合控件（tablist/tree/grid）需自己管理 roving tabindex 与方向键，每层独立命名（`aria-label`/`aria-labelledby`），非激活面板用 `hidden` 而非仅 opacity/visibility；不要用 `role=application`/焦点陷阱，也不要把可见的非激活 pane 对读屏隐藏。
- 来源：WAI-ARIA APG Tabs (<https://www.w3.org/WAI/ARIA/apg/patterns/tabs/>)、Tree View (<https://www.w3.org/WAI/ARIA/apg/patterns/treeview/>)、Disclosure (<https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/>)、Chrome Modern Web Guidance Tabs (<https://developer.chrome.com/docs/modern-web-guidance/guides/ui-components/tabs>)；ARIA 1.2 children presentational/required owned 规则。

**本次已修**：
- 设置面板重建（字段 radio/input、树折叠、复选、滚动/节拍器）保存 DOM 结构路径 + 文本选区，重建后恢复焦点；打开设置聚焦 active embed tab；Esc/关闭在焦点原本位于 settings 内时还给对应分组头/pipe 标签/active pane；`applyDoc` 不再在焦点已恢复于 settings 内时抢回 pane。
- 单栏 strip 重建按分组头/叶子/proxy/settings label 描述符恢复焦点；分组头加唯一 mount-local id + `aria-controls`；同一 Lang 清除待动画标记；drop visuals `aria-hidden`。
- 根设置链接改为真正 `<button type=button>`（非 `<a href="#">`），避免 UA link 蓝/下划线语义。

**v0.2.0 建议优先补**：
1. **单栏语义二选一**：推荐「递归 disclosure 分组 + 叶子按钮 `aria-current="true"`（或 `aria-pressed`），容器 nav/group 命名」；若坚持 tab 模型，需实现 APG tabs（每层独立 tablist/label、roving tabindex、Arrow/Home/End、`aria-controls` 双向 `id`、非激活 `hidden`/`tabpanel`），并且分组头不能放在 tablist 内。当前 `role=tab` 叶子 + `role=navigation` 是无效结构。
2. **设置嵌管 flow 双模式**：`flow=scroll` 用 navigation 列表/按钮 + `aria-current`（这些是滚动锚点不是互斥 tab），`flow=tabs` 才用 APG tablist/tab/tabpanel + roving focus + hidden；为每个 tab/panel 生成唯一 id 并关联 `aria-controls`/`aria-labelledby`。settings `tabs tree` 改用 `list/listitem`（或 treegrid 若保留多控件）并给展开按钮 `aria-controls`、每组补完整标签。
3. **分隔条键盘**：settings/document splitters 目前 `role=separator` 但不可键盘操作；按 APG Window Splitter 加 `tabindex=0`、`aria-orientation`、`aria-valuenow/min/max`（或 valuetext）、Arrow 调整/Home/End、恢复焦点，或提供等价键盘按钮并降级 role。
4. **面板/根命名**：pane 用 `aria-labelledby` 绑定可见 `.nl-pane-title`/title slot id（多实例唯一前缀），root pipe 不要用内部 layer id 作 aria-label；strip 按 flow 选择 tablist 或普通导航按钮；pane 激活状态用 `data-pane-active` + `aria-current` 仅用于导航语义。
5. **拖拽可访问性**：拖拽时更新一个 polite `role=status` live region 播报解析后的动作/目标/插入位置；为键盘提供 group/join/detach/hoist 明确动作与说明（已有 Alt+Shift 移动与 Alt resize）；drop hint 保持 `aria-hidden`。
6. **测试**：增加 Playwright ariaSnapshot/DOM 语义测试，覆盖 id/aria-controls 解析、键盘 roving、焦点保持/恢复、多实例（主窗 + PiP）id 唯一、forced-colors/reduced-motion；不引入重依赖（可选 dev-only axe，但非必须）。

## v0.2 架构对抗评审摘要（flat model / renderer / API）

- 多 agent 审查结论：**持久化模型保持现状（flat `nodes` map + `Pipe.children: NodeId[]` 有序边）即可，不要持久化 `parentId`/`index`**（会造成每次移动重写兄弟 index 的 diff 膨胀与双写不变量）；真正需要平铺的是**派生层**：
  - 导出 core 缓存的 `LayoutIndex`（现私有 `TreeIndex` 能力公开：parent/index/layerOf/preorder/subtree/panes/pipes），让 TUI、shell API、navigate/operations 共用，不再各自递归。
  - Geometry 的 `NodeBox` 改子节点存 id + 每层一个 flat `boxes: Record<NodeId, NodeBox>`（当前 `root/children` 递归 + `LayerGeometry.boxes/panes` 双份），渲染器用 preorder 列表迭代而不是递归。
  - 新增 renderer-neutral 的 `LayoutView`/`ViewNode[]` 扁平语义快照（`id, kind, parentId, depth, box, visible, active, title, role, state, slots`）与 `ViewState` reducer（scroll offsets/settings/fill/expand/collapsed 等 runtime）；DOM 适配器映射到元素并继续保留现有丰富 DOM slots/hooks，TUI 用同一 `ViewNode[]` 渲染字符/面板。共享 **语义/identity/命令/keymap/action plan/几何意图**，不强行共享像素布局、主题选择、hit-test、编辑器/IME；TUI 用字符单元 + 简化视觉，DOM 保留完整 ARIA/富控件能力。
  - 公共 API 收窄：core 去重导出（`scrollPlanForPane` 别名、导出内部 reducer helpers、`planPipeExpand` 双版本、`set-pipe-*` 7 组歧义 null/inherit 语义可合并为 tagged trait patch、`insert-nodes` raw escape hatch 内部化、runtime `scroll` 与 undoable command 分界）；DOM 把 `MountOptions` 拆渲染 chrome/runtime/interaction，去掉 `PaneHeaderContext` 别名、把内部 scheduler/scroller/interactions 从包根移除，提供稳定 `data-nl-part` 选择器与更窄 hook context（`renderStripChip` 给内部 content slot 而非整个 button），`paneClass` 改为自动 `data-pane-type`；shell API 删除 legacy 别名/统一 target grammar/结构化错误并由 core projections 提供数据。
  - 代码简化优先：`mount.ts` ~4900 行拆 settings/fields/strip/focus/overlay 模块并 data-driven field table + 局部重建；`pointer.ts` ~2900 行拆 drag/resize/keyboard/wheel/touch 并把 settings 内重复 drag/drop/double-click/autoscroll 与文档手势共享；~75 token × 3 主题字典改种子+派生私有 token，移除 `copyRootVars`/`copySettingsGhostVars` 全量 computed style 拷贝（通过统一 token scope 继承，统一 `--nl-group-color` 去掉 `--group-color` 别名与 `cssColor` 魔改）。
  - 平台能力抽象：capabilities（pointer/richTitle/images/nativeFullscreen/measurement）单点解析；DOM 专属 fill-web/settings/iframe/shell inspector 走 capability gate，不强迫 TUI 假装实现；新功能先在 TUI 语义层/无头 snapshot 测试跑通再让 DOM 丰富呈现。

### 设置全量展示、密度联动与交叉轴 edge（当前）

- Settings pipe 内各分区与控制列表不再使用 `max-height`/内部滚动（`.nl-settings-pane`、`.nl-pipe-settings-list`、`.shortcuts-list`、`.history-list` 全量展开），由外层设置管道的原生纵向滚动承载，底部 tabs 仅做快速跳转；滚动记忆/scroll-spy 保持。
- Settings pane 的 header/body 字号、padding、gap、控件高度、行高统一走 layout tokens；demo mock 内容、builtin shell（含输出/工具栏）与 settings 内 keys/history/import/preferences 字体全部改为 density token，随 compact/default/touch 同步变化。
- Demo host preferences 移入 root fields 的 Global fieldset（`data-settings-preferences="host"`）；只有两个选项的偏好（拖拽预览、Shell 编辑器）使用 radio，3+ 选项（主题/密度/语言）保留 select。
- **交叉轴 edge 统一为「根直接子节点始终有，嵌套子节点收缩后才有」**：根 pipe 的每个可见直接子节点（含单子节点/多子节点/满高）始终显示底边（x 流）/右边（y 流）交叉轴 edge（`data-resize-field="crossSize"`），可向内拖拽收缩或拖回恢复，组/解散后提升回根的 pane 与新建根 pane 一致；嵌套子节点仅 `crossSize` 小于父可见交叉轴时显示，满跨用角点或外层 pipe edge。根 pane 的流轴尾边（右边/下边，改沿流轴 `size`）与交叉轴尾边（下边/右边，改 `crossSize`）正交并存；不再是「只有根唯一子节点才有底边」的特例。底边命中带半宽居中，覆盖 title bar 底边但不吞按钮；tooltip 标明流轴/交叉轴和底/右边。Active pane 的 1px 内圈 accent border 用 `::before` 画在 header 之上，外圈 3px 保留。
- 根条带在左时 settings panel 紧跟左侧 strip（`justify-content:flex-start`），右侧保持贴右。

### 独占输入 shortcut/主题色、Keys 精简与拖出弹窗提示

- **独占输入**：`input-exclusive` 作为 Keys 中可重绑动作（默认 `Control+Shift+Enter`），支持录制/清除/Reset all 并写入快捷键 overrides；主窗口禁用适配器内置默认避免重绑后旧键仍触发，capture 监听允许该动作随时切回非独占。启用时 `.nl-root[data-input-exclusive="true"]` 的 active pane 外圈与 `::before` 内圈使用 `--layout-exclusive-color`（day/night/warm 各自 OKLCH 值，可覆盖），过渡用 `--layout-transition`/easing；`data-camera-motion="off"`、`prefers-reduced-motion` 与拖拽/调整时禁用过渡。
- **Keys 精简**：只有 4 个无默认键动作保留为 Unassigned 行（Copy JSON、Import、Theme、Density）；add-pipe/reset/popout-pip/window/tab/drag-preview/shell-editor 通过 `inKeys:false` 从快捷键列表与 shortcut 注册表移除，仍保留工具栏/shell 动作与 i18n 文案；空默认键表项从 keymap/TUI keymap 清除。
- **设置 flow 切换保持位置**：scroll↔tabs 切换按旧流当前锚点 pane + 相对滚动偏移重定位（视觉不跳到别的 pane）；同流字段更新保留 scrollTop；tabs 模式点 chip 切换 pane 才回到顶部。
- **拖出布局提示（builtin）**：拖出 `.nl-root` 且 `dragOutPopout !== "none"` 时，DOM pointer 在 root 内显示居中高对比 `.nl-popout-hint`（“松开可独立弹窗 / Release to pop out” + 方式胶囊，`data-drop-kind="popout"`/`data-popout`）；ghost/announce 同步 popout 文案；`none`/回到布局内/取消/完成即清理，属于适配器内置交互而非 demo 逻辑。

### Layer Phase 1：visible / 顺序 / 背景（当前）

- `Layer` 删除 `style`（不再用 CSS opacity/pointerEvents 伪装可见性）；加 `visible?: boolean`（省略 true，live = visible && !detached）。`set-layer-visible` 隐藏 active 回退最顶层 live，show 不抢焦点；`focus-layer`/相对层切换跳过 hidden/detached；`focus-pane` 不把 activeLayerId 指向隐藏层；隐藏/解除 detached/移除最后一个 live 层被拒绝；repair 恢复至少一个 live 层；pop-out 切片忽略主文档 visible（detached 表面始终显示自己）。
- 隐藏层**保留 DOM 与状态**（不 unmount）：`data-layer-hidden="true"` / `.is-layer-hidden`、`inert`、`aria-hidden=true`、CSS `visibility:hidden!important; opacity:0!important; pointer-events:none!important`；CodeMirror/iframe/滚动状态隐藏后显示仍保持同一节点。非 active 仍 inert + pointer none。
- `move-layer` 只改顺序：DOM `.nl-layer` 顺序与 zIndex（背景 z0，层从 z1 起）同步 `layers` 数组；仅当相对顺序不一致时移动节点，避免拖拽预览重排导致 pointer capture 丢失；active pane/焦点不变。
- 宿主 `hooks.renderBackground(slot, { root })` 在 `.nl-root > .nl-background[data-nl-part="background"]` 挂壁纸/背景，`pointer-events:none`、z0、不进 `LayoutDoc`/focus/undo；destroy 调 cleanup；demo 用 `.demo-wallpaper` 验证。
- shell `LayerInfo.visible` / `LayerSearchQuery.visible` / `layer.set(target,{visible,index})`、`ViewLayer.visible` 与 TUI 跳过 hidden 同步；e2e 覆盖背景槽、overlay 隐藏→显示→隐藏保留同一 pane 节点、hidden 不命中、show 不抢焦点、move-layer 的 DOM/z/active 保持、隐藏最后 live 被拒与导出 `visible:false`。
- 双击 flow edge 顺序修正为 `100% → fit-content → 100%`；e2e 覆盖鼠标与触摸双击循环、null 回退、50% maxLength 上限与 100% 不溢出。


### Phase 2 浮动窗口（当前）

- **定位**：可选包 `@niri-layout/floating`，经典堆叠浮窗（不是 OS 合成器/docking workbench）：`FloatingDoc` 独立于 `LayoutDoc`，`windows` 数组即 z；normal 存恢复矩形、maximized 渲染工作区、minimized 保留 DOM/几何但不可见；close/minimize focused 回退最顶层非最小化窗口。
- **交互**：标题栏拖动/双击最大化（4px 阈值、`setPointerCapture`、rAF 合帧、pointerup 单条 `set-window-bounds`/`set-window-state`、Esc/pointercancel/blur 取消）；8 方向缩放；左右边缘半屏吸附、顶边最大化虚线预览；最小化 dock 点击还原聚焦；键盘方向键移动 / `Ctrl+方向键` 缩放（Shift 1px）；关闭按钮可委派 `onRequestClose`，可选 popout/dockBack 按钮仅在宿主提供回调时出现。
- **焦点/输入优先级**：`onFocusChange` + `createFloatingFocusArbiter` 让浮动焦点调用 `layout.controls.setInputExclusive(true)` 暂停布局快捷键/手势，点击布局区域 `blurWindow` 释放；浮动 root 在冒泡阶段拦截 pointer/key/wheel/touch/focusin，避免布局视作 niri 手势。窗口 DOM 按 id 只创建一次并在最小化时 `hidden`/`inert`/`aria-hidden`，保留 iframe/编辑器/滚动状态；`renderWindow` cleanup 只在关闭/destroy 调用。
- **视觉/ARIA**：root `.nl-floating-root` 继承 `.nl-root` 主题/密度 token，独立场景可 `setTheme`/`setDensity`（OKLCH 种子，无 hex/rgb）；窗口 `role=dialog aria-modal=false aria-labelledby`，激活态 accent 外圈；8 向缩放把手 `aria-hidden`（键盘调整在窗口/titlebar 上），dock 为 labelled region + 还原按钮，吸附预览 `aria-hidden`。操作按钮层级高于 resize 命中带避免误触。
- **pane/pipe ↔ 浮动层切换（当前）**：`Alt+V`（Keys 可重绑动作 `toggle-floating`）浮出当前活动 pane；`toggleFloating(nodeId)` 也支持整个 pipe。来自布局的浮动窗口实际承载一个隔离 `mountLayout` 的真实迷你 niri 布局，内容/键盘/焦点命令同步回主文档；源容器通过 `keepSourcePipe` 保持不 ungroup，停靠按 origin/fallback anchor 还原槽位、尺寸与焦点并移除 detached carrier layer，整个过程是布局+浮动一步组合 undo/redo。关闭布局来源的浮动窗口同时移除 carrier；浮动焦点时 `toggle-floating` 豁免 `inputExclusive` 仍可切回，输入控件/CodeMirror 内继续让键。
- **顶栏重排（当前）**：GitHub 图标（新窗口打开仓库）与 `?` F1 帮助按钮并入可横向滚动的 `#actions` state 组、位于 Flow 之前；移除固定右上角 `?`，两个图标都随密度 token 缩放并保持 32/44px 点击目标。
- **调研/取舍**：`@surdeddd/wmkit`（裸 `wmkit` npm 404；headless 状态机但 0.x/单人/独立 undo/focus/keymap）只作参考；`deskpane`（DOM 自持/样式注入/无 headless/小社区）、`@donneko/window-system`（0.2.0-alpha、iframe-only、极小社区）拒绝；`dockview`（成熟 docking workbench，非自由堆叠浮窗，~90–110KB gzip 且接管 DOM/主题）仅在产品转向停靠 IDE 时考虑；`@interactjs/interact` 仅在触控/吸附成为瓶颈时评估。采用自研纯模型+原生 DOM 控制器，demo 用 `DemoHistory` 组合布局/浮动快照实现单步 undo 与 dock-back，独立 `floating` localStorage 与导出 JSON 字段。
