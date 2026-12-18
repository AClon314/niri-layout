# niri-layout TODO

> 目标：**图层（Layer）+ Pipe（单轴流动隧道 / 标签组）+ Pane** 的 TypeScript 空间布局库。
> 先服务 code-graph / graph-ui-svelte，可被 web / VSCode webview / TUI adapter 复用。
>
> 核心原则：**headless core + native DOM adapter + 可选框架 adapter**。
> 布局算法、文档模型与 DOM 生命周期、前端框架都不绑定。

## 实现状态

当前为净室开发：只支持当前 `LAYOUT_VERSION = "0.1.0"` schema（直接从 `@niri-layout/core/package.json` 的 `version` 读取，workspace 包版本统一 0.1.0，长期停留 greenfield 0.1.0；字段不兼容时按 SemVer bump major）；不做旧版本迁移/兼容别名。

| 里程碑 | 状态 | 证据 |
| --- | --- | --- |
| M0 脚手架 | 完成 | Bun workspaces + strict TS + Vite demo + CI |
| M1 纯 core | 完成 | 文档/命令/几何/历史/校验与修复；`bun test` 见报告 |
| M2 DOM 渲染器 | 完成 | 层/pipe/tabs/pane 投影、原生滚动、fit 测量回填 |
| M3 交互 | 完成 | 拖拽 pane/tab、splitter 调整、auto-scroll、pointercancel、键盘 |
| M4 序列化 | 完成 | validate / repair 当前 schema 容错重建、serialize/deserialize round-trip |
| M5 可访问性 | 完成（真机触屏未测） | roving tabindex、ARIA、键盘等价、reduced motion |
| M6 性能 | 完成 | `bun run perf` 100/500/2000 pane |
| M6.5 弹出 | 完成 | `openSurface`：layer / Document PiP / window / tab；demo 四种形态 + e2e |
| M6.6 strip 打磨 | 完成 | 默认 pipeName + 名称按钮、Chrome 式 chip 拖拽重排/加入/脱离、固定 `+`、strip 横向滚动、触屏长按/滑动/拖拽 + e2e |
| M6.7 默认尺寸 / Clear | 完成 | x 流向省略 size 默认 ~50%（niri 列宽）；y 流向默认 fit；DOM fit 只测高度（修宽度收缩循环）；demo Close all 后 Pane + 自动建竖向分组，可拖 pane 追加到别的 pipe |
| M6.8 单成员不显示 tabs | 完成 | `pipeHasStrip = !isRoot && children.length > 1`：单 pane 不组合成可见 tab 组；第二个成员加入才出现 strip/名称按钮/chips/`+`；推荐方案 C（保留稳定 pipe 容器，仅隐藏 UI chrome） |
| M6.9 edge 模式 | 完成 | 点击 edge 切换 `resizeMode`：`extend`（前一个增长，下一个不变）/ `resize`（前后 `+/-` 总和不变，`resize-pair` 单步 undo）；长按 edge 切换所属 pipe `flow: scroll/tabs`；默认隐藏 edge 视觉（碰撞箱保留，`showSplitters`/CSS 变量可显示）；hover/drag 高亮相邻 pane 边框（`is-resize-before` / `is-resize-after`，朝向边加粗，CSS 变量可定制）；单成员 pipe 也有尾边可调整 `flowAxis` 尺寸；支持触屏 tap/long-press |
| M6.10 tabs / settings / 手势 | 完成 | root 滚动迁到 root `.nl-pipe-body`（root strip 固定）；横向 root pipe 恒显 strip；`pipeName` 变成固定设置 tab（打开 `.nl-pipe-settings` 批量关闭/Open/Rename/+Pane，不可关闭）；pipeName 滚轮切 tab、拖拽移动整 pipe；默认鼠标中键关闭子 tab；双击标题网页全屏（100% 占满 `.nl-root` 区域，不是浏览器视口）/root 原生全屏；点击 pane 内容不移动父 pipe camera；长按 edge 改松手且不移动才切 flow；边框高亮改 `::after` 覆盖层（不被底栏遮住）；默认三指触屏滚动 root（原生实现，无第三方库） |
| M6.11 settings actions / 解体 / 圆角 | 完成 | root 默认 pipeName=`niri`；设置 tab 激活背景不透明；设置面板新增 **Full niri / Web fill / Screen / Expand / Ungroup** 动作（纯 runtime fill 状态未进 doc；Expand 由 `planPipeExpand` 纯几何计划 + `GeometryOverrides` 精确覆盖，路径+子树逐层 100% 且每层扣 strip、保持滚动；`dissolve-pipe` 解体命令可 undo；圆角 CSS 变量分部件可覆盖；full niri 只中和祖先不溢出 strip/root）；core + e2e 测试覆盖 |
| M6.12 flow: tabs | 完成 | `Pipe.flow` 简化为 `scroll|tabs`（默认 scroll，`size:"fill"` 保留平分语义）；`tabs` 模式只呈现当前 tab（包含 activePane 的子节点，否则第一个）填满 inner（扣 strip），其他 tab 保留 DOM 但隐藏、通过 strip 切换；几何 hidden 占位 box + `LayerGeometry.panes` 只含可见；隐藏 pane 不测量/不导航；splitter 只看可见子节点；core + e2e 覆盖 |
| M6.13 三主题 / 净室 | 完成 | 夜间 OLED 纯黑 / 日间水墨纯白 / 淡黄护眼三套 CSS 变量主题；默认 auto 随 prefers-color-scheme 日夜切换；mount `theme`/handle.setTheme/onThemeChange；demo 全壳主题切换 + T 键 + 持久化 + e2e；移除 v1/v2 迁移、旧字段别名与旧 fill 兼容，统一 `repair()` 当前 schema 修复 |
| M6.14 DPI / 间距 / 继承 / 相机 | 完成 | density 预设（compact/default/touch + auto coarse pointer）统一缩放文字/间距/控件，默认控件 32px、strip 34px、touch 44/46px，公开 CSS 变量可独立覆盖；gap 统一兄弟间距 + `Pipe.gap` 每 pipe 覆盖/继承（splitter/drop indicator 共用有效 gap）；`flow`/`resizeMode`/`gap` 三态继承 + `resolvePipeTraits` WeakMap 缓存（不引入 signal 依赖）；相机滚动/transform 动画默认开启，CSS easing 可配（含 `--layout-camera-duration/easing`、handle.setCameraAnimation、关闭与 reduced-motion），demo Density 按钮/D 键/持久化；core traits.test + e2e design.spec |
| M6.15 统一激活原语 | 完成 | `activation.ts` + `mount.activate(target, { by, camera, focusDom, emitCommand, closeSettings })`：统一 pointer/strip/wheel/keyboard/settings/focus/drag/API 激活流程；pipeName 滚轮切换后相机以 nearest 跟随（修复 mount wheel 取消监听误杀）；公开 `handle.activate` + `onActivate` 事件；e2e 覆盖滚轮相机跟随与 Pipe/Pane camera 策略 |
| M6.16 定制/拖拽/工作台 | 完成 | DOM 渐进定制 facade：`renderPaneTitle` / `renderPaneActions` / `renderStripChip` / `onAfterRender` + `getPaneParts/getPipeParts`；`dragPreview: "label" \| "element"`（whole pane/pipe DOM 克隆）；pane 头栏拖出自动 `wrap-pane`；demo 顶栏清理（去 brand、去 Pane/Pipe +/-、undo/redo ↶↷）；demo 全局快捷键系统（VSCode 式设置/录制/冲突/持久化）；历史操作 pane（core HistoryEntry.label + futureEntries）；browser JS eval shell pane + `window.__niriShellBridge` 契约；pane 头栏 × 按钮演示槽位；workbench.spec 7 tests |
| M6.17 模块/tree shaking 分析 | 完成（分析） | 实测 core 子集 11.3KB vs 48.2KB、dom mount 105KB vs all 119.5KB；结论：core 导出级有效，dom 需按能力拆入口/插件或分离 CSS，可选大功能（CodeMirror/launcher/runtime bridge）独立 package；code-graph 索引 46 文件/998 节点；待后续落地 subpath exports / minimal mount |
| M6.18 默认 shell / 组合 pane | 完成 | 默认新增 pane 改为 JS shell（`N` / `Shift+N` / strip `+` / settings `+ Pane`），shell 注入 `niri.addPane/addPipe/runAction/kinds` 可从代码启动其它 pane；core 新增 `group-panes` 命令；横向 root 中拖 pane2 到 pane1 上/下半区显示水平切割线并组合成竖向新 pipe（跨父 pipe 清理空源、一步 undo）；core 单测 + e2e 覆盖 |
| M6.20 edge 两段式激活 / resize bbox 高亮 / 关闭按钮右下角 | 完成 | 首次点击 edge 仅激活（armed/persistent highlight），再次点击同一 edge 才切 extend↔resize；移动 ≥2px 取消点击判定，未激活拖拽不切模式；高亮统一为被调整区域 bbox：extend 保留前节点 pane 边框，resize 两 pane / 两 pipe 都用父 track 单个圆角 `.nl-resize-bbox` 外框（拖拽预览每帧跟随）；`renderPaneActions` 槽 order 移到 tail 之后，close 按钮位于右下角；e2e 更新/新增 |
| M6.19 X 四向拖拽语义 | 完成 | 悬停 pane 显示 X 四向三角 + 中心菱形 + 操作 hint；中心=Join/Reorder（不建 pipe），楔形轴=父 pipe 轴则复用父 pipe 插入，垂直则在目标槽位新建方向轴子 pipe（空非 root 父 pipe 折叠替换）；Shift+垂直楔形 hoist 到最近同轴祖先分支；覆盖横向 root 下方、center、left 新建 horizontal、Shift hoist e2e |
| M6.21 X 三区 / 尺寸记忆 / stripPosition | 完成 | X 重设计：inner wedges 始终新建嵌套 pipe（允许同轴 x>x>x 多层 strip，Shift hoist 最近同轴祖先）、outer ring 当前父 pipe 重排/加入、center join/reorder；ring 大小 `clamp(18% min side, 8–56px)` 且命中/绘制共用；组合新 pipe 继承 anchor 目标 pane 槽位宽度、Ungroup 跨轴把 pipe 宽度传回子 pane、跨轴 move 清旧轴 size；`Pipe.stripPosition` bottom/top/left/right 三态继承 + `set-pipe-strip-position` 命令 + settings Strip 循环 + 纵向条带滚动/拖拽/插入线 + `NodeBox.inner/stripRect/stripWidth/stripPosition` 几何；拖拽目标背景只涂 `.nl-pipe-body` 修复蓝框超出滚动范围；激活 pane 角标/琥珀 resize bbox 区分；Expand 虚线框、Screen data 属性；UX.md 审计+Mermaid。core strip-and-size.test、e2e workbench/strip-positions |
| M6.22 UI/UX 冲突审计 | 完成（文档+首批落地） | 多个 agent 审计视觉状态/手势冲突并写 `UX.md`（主从对抗 12 条、4 张 Mermaid journey、Dockview/VS Code/Atlassian/GridStack/dnd-kit 参考）；落地：激活角标 vs 琥珀 bbox、drop target body 限定、X 语义色/hint data、Expand 可见、Screen 区分、条带四边；遗留可选：settings tab 多手势拆分、竖向 root 设置面板入口、ghost 主题化。 |
| M6.23 视觉收敛（niri 粗 border / 虚线配对与渐变 / X 二层） | 完成 | 关闭按钮放大（control-size-4px 方形、字形 +5px）；激活 pane 回归 accent 粗外 border（去掉 L 与琥珀），resize pair 用 peer 虚线 bbox + active 侧实线（pipe 实线 bbox），extend 对非 active 调整节点按 active 方向显示 0–50% 透明→33% 的虚线渐变（direction 自动翻转）；X 收敛为二层：外层 X 重排/join、中心菱形（75% 宽高≈28% 面积）新建嵌套 pipe（Shift hoist）；core + e2e 更新 |
| M6.24 原语统一 / 内菱形四段 / 外楔 union / 自动 ungroup | 完成 | demo 关闭按钮放大（control-size-4px 方形、字形 +5px）；core `promotePipeIntoParent`+`normalizeTouchedPipes` 统一 dissolve/remove/move/wrap/group/remove-pipe/move-pipe：非 root pipe 剩 1 子节点自动 Ungroup 到父槽位并传播 size（两 pane 组拖出 => 同级 pane1 pane2）；`pipeStripGeometry` 统一 strip-inner；`isRootPipe/layerOfRootPipe/describeCommand`；DOM 去重 `isAncestor/layerOfNode/firstPaneInSubtree/stripAxis/stripChips/activateAfterDrag/positionGhost` + 删 dead classes；X 内菱形分上右下左 4 段高亮，外 X 仅匹配父轴方向 reorder、不匹配与内菱形 union 绿色 group new pipe；demo 关闭按钮放大；core 294 + e2e 88 通过 |
| M6.25 Demo 入口收敛 / 空布局点击 / 滚动呼吸间隙 | 完成 | 去掉 demo 顶栏 Group/Clear/Keys/Import/Layers；Keys/Import JSON/Layers 通过 `renderPipeSettingsActions` 进入 root settings；Layers 面板嵌入 `.nl-root` 顶层（z-index 15）；Clear 由 root settings Close all / JS shell `niri.close_all()` 取代；NO PANES 点击空白直接新增 pane；新增 `LayoutOptions.scrollPadding` / `--layout-scroll-padding`（默认 4px）与 `NodeBox.inner`/track margin 对齐，修复激活粗 border 被滚动区裁切；pipeName 移除强制 uppercase，保留原始大小写；新增 `chrome.spec.ts`、core scrollPadding 测试 |
| M6.26 blank pane / JS shell 默认示例 | 完成 | 新增 `blank` pane 类型（`PaneKind`/`KINDS`/`KIND_SET`/`SLUGS`/`ALL_PANE_KINDS`，空 body 无 mock 内容）；JS shell 默认回填 `niri.addPane("blank", { title: "blank · from shell" })` 示例并注释 `niri.addPipe`、可用 kinds、`runAction`/`close_all`；e2e 覆盖默认运行创建 blank pane |
| M6.27 X 视觉极简 / reorder edge 指示 / 同向 pipe 保留原长度 | 完成 | 外圈 X 楔形与 X 分界线视觉隐藏，只保留可见的内圈菱形（4 段高亮）；菱形底色统一 `--layout-accent` 主体色，删除 `--layout-drop-new-color` / `--layout-drop-hoist-color` token；reorder/join/hoist 不显示额外 hint/overlay，复用已有管道 edge 插入线 `.nl-drop-indicator[data-axis]`（group 仍显示菱形+hint）；`group-panes` 新增可选 `paneSizes`、`wrap-pane` 新增可选 `paneSize`，拖拽时只对隐式默认 `size` 物化几何长度，同向新建 pipe 保留原 pane flowAxis 宽度/高度（如 root pane1/pane2 拖 pane2 到 pane1 右侧后 pane2 保持原宽）；core 295 + e2e 89 通过 |
| M6.28 CodeMirror 6 Web JS shell 独立包 | 完成 | 抽出可选 `@niri-layout/shell-web`（零外部运行时依赖：AsyncFunction/bridge runner、`ShellHost`、`ShellStateStore`、`.nl-shell-*` 样式、textarea fallback、`ShellEditorLoader` 注入、同步 cleanup/异步编辑器升级）与 `@niri-layout/shell-codemirror`（唯一 CM 包；`@codemirror/*` + `@lezer/highlight` 全列 peerDependencies，内部动态 import；JS 语法高亮、主题 CSS 变量、`niri.*`/`console.*`/`print`/pane kinds/actions/options keys 补全沿用 JS 语言 snippets、`Mod+Enter` 运行、`tooltips({parent:.nl-root})` 防裁切）；demo 仅动态 import 适配层，Vite 拆出 CM async chunks；core/dom/shell-web 依赖清单无 CM；新增 shell-web/shell-codemirror 单测，`bun test` 304 pass / e2e 90 pass |
| M6.29 视觉细节 / 发布 | 完成 | pane 标题不强制 uppercase（保留原文大小写；root 包名/仓库改名 niri-layout）；X 拖拽高亮按**同方向内菱形与外 X 的 action 是否相同**：相同（一般两者都 new pipe，方向轴 ≠ 父 pipe 轴）→ 高亮对应方向**整块 X 楔形**（如左侧整个左三角），`data-highlight="wedge"`；不同（一般内 new pipe / 外 reorder，方向轴 = 父 pipe 轴）→ 仅内菱形 kite 小段高亮、外 X 不显示 overlay 改用已有 edge 插入线，`data-highlight="kite"`；X 对角线始终隐藏；`.nl-drop-hint` 移到指针左下方（`translate3d(x-18,y+18) translateX(-100%)`）；新增 GitHub Pages workflow (`DEMO_BASE=/niri-layout/`)，公共仓库 `AClon314/niri-layout` + 在线 demo `https://aclon314.github.io/niri-layout/`；CI 补 e2e 构建；core 304 + e2e 90 通过 |
| M6.30 双场景 / iframe / i18n / Alt 快捷键 / TUI parity / 原语重构 | 完成 | demo 新增 code-graph + mock Blender 双场景（viewport/outliner/properties/timeline/toolbar，scenario 持久化）；新增 iframe pane（真实 URL/本地 srcdoc、sandbox、lazy、非激活 pointer-events:none）与 `+8 iframes` 渐进压测（8→16→undo e2e）；默认快捷键重设计为 Alt ≈ niri Mod（`keymap.ts` 共享，DOM/TUI 同语义，TUI ESC/CSI parser + keymap parity 测试）；TUI 使用 box.inner/stripRect/四边 stripPosition/flowMode，支持增删 pane/pipe、resize、flow/meta/strip、layers/help 面板、隐藏层与可分享 `createTermSession`；`@niri-layout/i18n` 纯 JSON en_US/zh_CN + 零依赖 createI18n，DOM/shell-web/shell-codemirror/demo 支持注入与实时切换（DOM revision 缓存失效，demo lang 选择器）；原语重构：core WeakMap TreeIndex + InNodes/subtree/parentPipeOf 共享原语、mutable helpers 统一 commands/validate/navigate、boundsFromOptions overrides、shell Size/editorOptions 工厂、ALL_PANE_KINDS 单一注册表；对抗评审结论：暂不拆 core/dom 大包，不先做 blanket 性能重写，以渐进 iframe 压测 + TreeIndex 消除线性扫描；字典纯数据校验/tests；bun test 342 pass，e2e 94 pass（新增 scenarios.spec 4 tests）；对抗评审：不先拆 core/dom 包/不做 blanket 重写，采用 TreeIndex + 渐进 iframe 压测；当前机器 perf：2000 pane geom 0.70ms / mount 55.7ms / update p50 14.20ms / scroll-drag p95 33.4ms（需后续针对 2000-pane 做 profile，不阻塞本次） |
| M6.31 | 交互细节补齐：背景区域滚轮按 flowAxis 滚动；每个 pipe 末尾子节点 trailing edge 仅 extend 不可切模式；singleton pipe 在父 strip/子 chip 显示唯一成员 title、保留 pipeName 待新成员加入恢复；e2e 覆盖 | ✅ | 2026-12-16 |
| M6.32 | 设置面板升级为内嵌竖向 tabs pipe（`.nl-pipe` / `nl-pipe-body[data-flow=y]` 原生滚动 / `nl-pipe-track` / strip），分区 `tabs` / `keys` / `import json`；runtime-only `data-protected`，不可 dissolve、tabs 不可拖出/加入其它 pipe；Strip 按钮改 `<select>`；strip `+` 仅溢出时显示阴影；空布局 `.nl-root overflow:clip` 不再可滚；Alt+ArrowLeft/Right 接管避免浏览器前进后退；e2e 覆盖 | ✅ | 2026-12-17 |
| M6.33 | 视觉/交互打磨：primary 按钮对比度、下伸部 line-height、设置 3 tabs 变 protected fit-content panes、长按 edge 直接切 extend↔resize（移除点击预激活）、双击 edge 切 fit↔maxLength、统一 `--layout-radius`、node-local CSS 圆角虚线/渐变 edge 高亮、`maxLength` 可继承 trait（默认100%，支持 %/px/vw/vh/vmin/vmax；无限制写法后期 M6.40 改为 null）、demo 顶栏类型+数量+`+` 批量插入 | ✅ | 2026-12-17 |
| M6.34 | 对抗审计：resize 高亮从 JS overlay div 迁到真实节点 CSS `::after`（滚动/过渡/预览自动跟随）；移除 `.nl-pane-drop-x` 死几何/三角计算；drop indicator/line/hint 跨帧复用；CSS 半径单一 token；其余 splitter hitbox/drop hit-test/camera 保留 JS 的证据与边界 | ✅ | 2026-12-17 |
| M6.35 | 精修：去掉顶栏 +100 panes；active pane 粗 border 始终显示；pipe 宽度 resize fade 按边缘方向（右/下/左/上）；tail 尺寸仅 `.is-resizing` 显示；settings pipe 改为 stacked fit-content panes（同竖向多 pane）支持内部 reorder/resize、拖出取消；JS shell 单行工具条/无可见 footer/空输出隐藏/140px 编辑器；iframe 底部地址栏 + datalist 预设（Three.js、niri Pages/GitHub、OSM 等）+ 刷新 + 关闭清理；验证 iframe 离屏策略 | ✅ | 2026-12-17 |
| M6.36 | 修复/渐进：ghost 主题化；fade opacity 50%；iframe 标题栏地址/刷新 + body 填满；shell 工具条移入标题栏；四种 pop-out 改为弹出当前 active root 分支（临时 carrier 层，关闭恢复槽位/size/焦点，导出剔除 carrier）；`renderPaneTitle` false fallback；`set-node-size:null` 清 token；空布局单成员 pipe 拖跨轴 root 空白保持 pipe+wrapper；Copy/Import JSON 仅 LayoutTree（maxLength round-trip，shortcuts 独立） | ✅ | 2026-12-17 |
| M6.37 | 版本统一：`LAYOUT_VERSION` 读 package.json `version`（`"0.1.0"`，storage key `niri-layout-demo/v0.1.0`）；相机 Center/Center follow（嵌套 pipe 逐层 scrollPlanForNode 居中，持续跟随不拦截手动滚动）；settings 外层舞台 + 默认 50% 居中内嵌竖向 pipe，左右边缘手柄调整宽度保持居中/双击恢复；settings tab/title reorder 与文档 title 同 ghost/阈值且拖出取消；pane 四边框改 inset box-shadow（去掉 demo top/bottom border 0 hack）并修隐藏 0×0 测量回写；shell `addPane(kind, {title})` 显式 kind 优先于 title 前缀（修 iframe 被误判 blank） | ✅ | 2026-12-17 |
| M6.38 | 根字段表单 / 连体 resize bbox / 角点拖拽 / 独占 hook：settings 内嵌竖管默认固定 720px 受 root maxLength cap（窄屏铺满）；root `fields` tab 原生 HTML form（label/color/flow/resizeMode/gap/stripPosition/maxLength datalist）；新的子 pipe 继承 traits；edge 命中带 `--layout-edge-hit-size: calc(control * .65)` 按 density；resize 相邻两节点 CSS `.is-edge-pair` 连体外框虚线（无 overlay）；四对角点拖拽（pane + 最近祖先 pipe 双轴，`resize-nodes` 单 undo）；`Pane.paneType` 明确类型不再 fallback title；`paneExclusive` hook + iframe sandbox allow-pointer-lock；shell 编辑器 CodeMirror/plain textarea 切换；NO PANES hint 在 root settings 下隐藏 | ✅ | 2026-12-17 |
| M6.39 | 精修：shell title 工具条响应式（`.nl-pane-title` container query，标题先省略→隐藏 runtime select，Run/Clear 始终可见；title slot 自定义渲染契约）；四角拖拽 diagonal cursor（`data-corner-cursor=nwse|nesw` 覆盖水平/垂直）；fields 原生表单按 `<fieldset>` 分 Root-only（label/color）与 Inherited traits（当时含 resizeMode，M6.40 改为全局） | ✅ | 2026-12-17 |
| M6.40 | 精确修正：专用 `.nl-pane-title-slot[data-drag-handle]` + `PaneParts.titleSlot/titleText`；shell 标题槽修正（≤220px 隐藏 select，≤150px Run/Clear 变 24px 图标 ▶/⌫，窄 header resize 隐藏尾标，Run/Clear 永不裁切消失）；`resizeMode` 改为 `LayoutDoc.resizeMode` 全局属性 + `set-resize-mode` 命令（不继承）；`maxLength` 无限制统一用 `null`（拒绝 `"none"`/空串，UI 留空=null，datalist 移除 none）；`[data-drag-handle]` 拖拽契约 + 独占 iframe 标题槽可拖拽（local mock 徽标可移动 pane） | ✅ | 2026-12-17 |
| M6.41 | 全局 fields 增 `titleDoubleClick`（`LayoutDoc.titleDoubleClick?: "niri"|"web"|"screen"` 默认 niri + `set-title-double-click`，双击 title bar/条带标题按全局动作 Full niri / Web fill / Screen；root niri/screen 回退原生全屏，标题槽交互控件不触发）；继承 fields 增 `newPaneType`（`Pipe.newPaneType?: string|null` 默认 `"shell"`，`set-pipe-new-pane-type`，`MountOptions.paneTypes` 提供选项）；统一所有新建 tab/pane 语义（demo `resolveNewPaneKind` + `insertNewPane`/`addPipeOfKind` 覆盖空布局点击/Alt+T/settings +/strip +/JS shell；popout/TUI 同 trait；shell-web runner 省略 kind 透传 undefined 不再硬编码 list）；顺手修复 groupPanes 跨层移动后遗留无效 activePaneId | ✅ | 2026-12-17 |
| M6.42 | 架构精修（对抗式审查后实施）：core 新增 headless `operations.ts`（`nodeDisplayTitle`/`planPaneInsertion`/`rootBranchInsertIndex`/`closePipeChildrenCommands`/active helpers）统一 main/popout/TUI 创建与显示名；DOM `renderPane`/`renderPaneTitle`/`renderPaneActions` 统一接收 `PaneRenderContext`（parts 无需查内部 DOM）；TUI 新增 `TermRenderHooks`（paneTitle/paneLines/chipLabel）与派生的 `isExclusivePane`/`LayoutHandle.isPaneExclusive`；pop-out 修复 `makePane(kind,()=>true)` 死循环、`filterDocForLayer` 保留全局字段、BroadcastChannel 批量 `commands` + `dispatchBatch` 原子 undo、`closeAll` 单批、pagehide 清理；core 修复 trait 显式 null reset 被有效值 no-op 吞掉、insert-layer activePaneId 允许 pipe、sanitize gap 负值。后续阶段见 TODO M7 前 backlog：schema 单一字段表、reducer 工作索引/focus 策略、core session/action planner + keymap 单一来源、DOM 巨型闭包拆分 | ✅ | 2026-12-17 |
| M6.43 | 后续架构批次：单一 schema 字段表（core/schema.ts 驱动 create/validate/repair/clone/serialize/commands sanitize，保留 validate 错误文案）; reducer working-copy WeakMap index + 去除临时 doc 重建 + detached focus 收口（activeLayerId 自动 live fallback，focus-layer detached no-op，移除 surface fallback 补丁）; core keymap 单一来源 + core `planLayoutAction` 动作 planner + `insertionCommands`（pointer/TUI/main/popout 共用）; `syncStrip` active 原地更新保留宿主 chip DOM; settings 结构化 memo key; core/DOM 几何默认常量对齐（minPipeSize 160） | ✅ | 2026-12-17 |
| M6.44 | 交互/几何：drag group `.nl-drop-hint` 复制 root 主题变量并改用主题 token（修复固定蓝黑）；`maxLength` 支持 `cqmin/cqmax`、设置预设改为 `100%/100cqmin/100cqmax`（旧 vw/vh/vmin/vmax 仍解析）；demo 移除 maxPipeSize 1200 上限并让 maxLength 优先于 maxPipeSize；`Pane`/`Pipe` 新增 `crossSize`（默认横向 `100cqmin` / 纵向 `fill`，非 flowAxis 不再拉伸满，clamp 父 cross），新 pane 不再自动套 wrapper pipe（`planPaneInsertion` 简化、TUI/popout/main 直接 `insert-pane`），closeAll 后为 direct root pane；角点拖拽支持 crossSize（`resize-nodes` 可选 size/crossSize 单 undo、preview 双轴、跨轴清/传播规则）；e2e 覆盖 direct pane 100cqmin/角点调高、maxLength 100% 满宽、hint 主题 | ✅ | 2026-12-17 |
| M6.45 | settings/fields/X 视觉：仅 root niri 渲染全部 tabs（keys/import 仅 root），非 root 只有 tabs+fields 且尾部追加前往 root 设置链接；新增可继承 traits `defaultLength`（root niri 默认 50%，竖向自动 fit；显式代码 `size` 优先）与 `minLength`（root 默认 null 不限制最小），显式/默认长度受 minLength/maxLength 硬夹取；非 root fields 留空=继承父级，placeholder/option `继承:<computed>`；所有 trait 命令支持 `inherit:true`；X wedge 模式隐藏同轴冗余内菱形段，保留垂直方向内菱形逻辑；i18n help/docs/tests（378 unit / 124 e2e） | ✅ | 2026-12-18 |
| M6.46 | 修复/体验：撤回 M6.45 的 X wedge 隐藏内菱形视觉；maxLength 100%（及百分比/defaultLength/cq 容器单位）改以 strip+scrollPadding 后的 inner 内容长度为参照，移除 root body `scrollbar-gutter: stable`，双击/拖拽到 100% 不再让 root 产生滚动条或可滚动；settings tabs 栏拖拽重排补齐普通 pipe strip 体验（chip 中点插入线 `.nl-drop-line`、条带 `.is-drop-target`、源透明度、边缘自动滚动、pane-body 拖拽镜像插入线、拖出取消不可 ungroup/detach） | ✅ | 2026-12-18 |
| M6.47 | fields/tabs 整理与全局唯一 tabs 栏：新增全局 `singleTabsBar`（schema/validate/repair/serialize/命令 `set-single-tabs-bar`/root Global fields；启用后 geometry/DOM 只保留 root strip，嵌套 group strip 隐藏，纵向 root 也获得 strip）；移除 tabs 动作行重复 Strip select（stripPosition 归 fields Inherited）；settings tabs list 改为 tabs tree（递归展示后代 group/pane、折叠/展开、勾选批量关闭后代、齿轮切到分组设置、任意节点 focus/close、列表限高滚动）；shell devtools 风格惰性 console inspector（描述符读取、不触发 getter/Proxy get trap、再展开实时刷新、分块读取 + Cancel `AbortSignal`、`formatShellValue` 安全化、`ShellState.entries`）；launcher 原语 API（`niri.pane/pipe/layer/action/help`：search/list/get/activate/close/ungroup/add/set，target=id/RegExp/query；ShellHost 可选 getDoc/dispatch，main/popout 接入；保留旧 addPane/addPipe/runAction/close_all）；completion/i18n/help/README/文档同步（384 unit / 128 e2e） | ✅ | 2026-12-18 |
| M6.48 | full/pop-out 目标消失回退 + 全局时长字段：fill/Expand target 被 close/ungroup 时按旧 doc 父链回退到最近幸存父 DOM 并保持 fill mode；demo pop-out restore 枚举 carrier root 所有 survivors（branch 消失/自动 ungroup 后）回 source root 原槽位并恢复 branch slot size，修复节点孤儿化/丢失；新增全局 `doubleClickInterval`（默认 200ms，`set-double-click-interval`）与 `longPressDuration`（默认 500ms，`set-long-press-duration`）schema/validate/repair/serialize/命令；root Global fields 两个 `<input number>` + 节拍检测器（重复双击采样平均间隔；按住松手采样长按时长、release 后才变形态）；pointer 自定义双击检测替代原生 dblclick（interval 动态）与 mouse/touch/pen 统一长按时长；i18n/README/docs/tests（385 unit / 131 e2e） | ✅ | 2026-12-18 |
| M6.49 | settings 对齐通用 pipe + 全局唯一 tabs 栏分组 + demo 顶栏重排：settings 内嵌 pipe 跟随目标 flow（scroll 全堆叠 + scroll-spy 同步底部 tab；tabs 只显示 active pane）；重建保留 scrollTop 防止相机跳回开头；fields 枚举改一键 radio；tabs 树箭头放大；import JSON 去掉 Cancel；顶栏单行横向滚动、按 state→layout→context→popout 分组去分隔线、状态优先、kind select 收窄；`singleTabsBar` root strip 渲染 Chrome/Firefox 式嵌套分组（彩色分组头/下划线/count/展开箭头、默认展开、点击只切换折叠、collapsed active proxy、叶子激活、runtime 不入 doc）；i18n/README/UX/TODO/docs/tests（385 unit / 132 e2e） | ✅ | 2026-12-18 |
| M6.50 | settings 根设置按钮润色 + 拖拽 dropzone 去除 body 染色 + JS shell single full-bleed surface：non-root settings“根设置”按钮精简并改成 JS shell Clear 同款描边按钮；移除 `.nl-pipe.is-drop-target > .nl-pipe-body` 整块半透明 tint（demo 重复样式同步删除），保留 `.is-drop-target` 语义类 + `data-drop-target-kind` 与 indicator/line `data-drop-*`，edge 插入线加粗/端点 caps/halo，pipe body/空目标显示指针旁 `Drop into {pipe}` hint，forced-colors 高亮 & reduced-motion 补齐；JS shell body 改为单一全出血 editor/input component（CodeMirror inline end-of-document block widget 挂载 `.nl-shell-output`；textarea fallback 共享 surface 停靠），无 output 卡片/边框/padding，expression-first browser eval（`1+1`/顶层 `await` 无需 return），smart Enter/Shift+Enter/Mod+Enter/Mod+K，错误 inline，取消条改为输出内 sticky；多 agent 调研 TempleOS/Typora/IPython/DevTools 与 dropzone HIG/NN/g/WCAG/Dockview/Atlassian/Anthropic/OpenAI 并写入 UX.md；docs/i18n/tests（386 unit / 133 e2e） | ✅ | 2026-12-18 |
| M6.51 | 根设置按钮样式修复 + OKLCH token + 全局唯一 tabs 栏树语义/交互 + 焦点可访问性：non-root “根设置” CSS 选择器修正（`.nl-pipe-settings-pipe > .nl-pipe-strip > .nl-settings-root-link`）并改为真实 `<button type=button>`，样式对齐 JS shell Clear 按钮（无蓝色链接下划线）；DOM/shell-web/shell-codemirror/demo/perf CSS 颜色字面量全部迁移为 `oklch()` + `color-mix(in oklab, ...)`（无 hex/rgb/hsl/in srgb 残留）；单栏默认组色以稳定 `pipe.id` FNV-1a 种子生成 OKLCH hue，按主题 L/C 生成 `oklch()`（`pipe.color` 覆盖）；单栏支持分组头 pipe 拖拽（header before/after 锚点、拖入其他组成员成为子 pipe）、嵌套叶子按真实父 pipe+锚点解析（折叠 proxy 用真实 `data-pipe-id`，微小拖动不再 ungroup 到 root、同槽位不 emit）、长按 pipe chip/分组头/pipeName 松手未移动打开对应 settings（保留触摸长按后拖拽）、展开/折叠动画仅作用于刚切换 group 并遵循 `data-camera-motion=off` / `prefers-reduced-motion`；设置重建保存/恢复 DOM 焦点+选区，打开聚焦 active embed tab、关闭/Esc 焦点回到分组头/pipe 标签，单栏重建恢复焦点，分组头唯一 mount id + `aria-controls`，drop visuals aria-hidden；多 agent 对抗检索（v0.2 架构/API、ARIA APG、OKLCH 论文与实践）并写入 `UX.md` 与 TODO v0.2 路线；docs/i18n/README/UX/TODO/demo README 同步（386 unit / 136 e2e） | ✅ | 2026-12-18 |
| M6.52 | P0 第一批：M8 打包产物（保持 0.1.0、不发布 npm）+ Token 三层收敛（DOM 三主题种子化/派生共享、ghost/hint token scope 去 computed style 拷贝、统一 `--nl-group-color`、删 `cssColor` 魔改）+ APG 语义（strips/single bar 按钮 aria-current、settings scroll navigation vs tabs tablist/tabpanel+roving、tabs tree list/listitem、pane/root aria-labelledby、splitter 键盘+valuenow、polite live region 拖拽播报）+ core `LayoutIndex` 导出与 shell-api 复用；docs/AGENTS/i18n/tests（387 unit / 137 e2e） | ✅ | 2026-12-18 |
| M6.53 | P1 起步 + DOM 渐进 API 收窄：core 新增 `view.ts` 扁平 `LayoutView`/`ViewNode[]`/`ViewState`（create/update/get、box 可选、layers/byId/nodesByLayer）并导出；shell-web API 改用 `createLayoutView` 驱动 pane/pipe 列表；DOM 删除 `paneClass`、自动 `data-pane-type`（demo CSS/e2e 选择器同步）、删除 `PaneHeaderContext`/收窄 `PaneRenderContext`、`renderStripChip` 改传内层 content slot + 稳定 `data-nl-part` 部件属性；新增 view 单测（389 unit / 137 e2e） | ✅ | 2026-12-18 |
| M6.54 | 几何扁平化 + TUI LayoutView 消费：`NodeBox.children` → `childIds`，`LayerGeometry.boxes` preorder flat + `LayoutGeometry.byId` 查询；pointer/mount/term/main/tests 全仓适配；TUI PaintContext 持有 `createLayoutView` 的 `LayoutView` 读取 flow/chip title；删除 `scrollPlanForPane` 别名统一 `scrollPlanForNode`（389 unit / 137 e2e） | ✅ | 2026-12-18 |
| M6.55 | P0/P1 中段清理：set-pipe-*→set-pipe-traits tagged patch、scroll 分离、insert-nodes 移除、planPipeExpandOverrides 单接口；keymap demo action 分离 + modifier 可配；dragOutPopout 全局字段 + onDragOut；shell API 去 legacy/统一 target/结构化错误；root Reset all、paneTypes builtin/host 双行、settings max-height 配置、hitbox 调大、settings selection 局部更新（379 unit / 138 e2e） | ✅ | 2026-12-18 |
| M6.56 | DOM API 命名空间拆分（MountOptions 分组 / LayoutHandle layout-dom-controls-overlays、根导出收窄）；mount/pointer 物理模块拆分 + 共享手势原语（gestures/drag-preview/single-bar-target/settings-fields/single-tabs）；正式 pane 类型工厂 registry 并接入 demo；demo root Preferences tab + flush/overflow 宿主偏好（不进 LayoutDoc）；demo 设置 tabs 5 分区、更新 e2e/文档（381 unit / 139 e2e） | ✅ | 2026-12-18 |
| M6.57 | demo 自动语言检测：Auto (browser) 为默认语言偏好，按 navigator.languages 映射 zh_CN/en_US，显式存储覆盖，languagechange 实时切换；工具栏/preferences/ popout 同步；新增 i18n 单测与中文浏览器 e2e（385 unit / 140 e2e） | ✅ | 2026-12-18 |
| M7 Svelte adapter | 未开始 | 等 code-graph 接入 |
| M8 发布 | 未开始 | 源码直出，未产出 dist / 未发 npm |

## v0.2.0 路线建议（greenfield 评审；code-graph 接入前）

> 结论：**先不要推翻 `LayoutDoc` 的 flat nodes + `children` id 列表**；0.2.0 的 breaking 重点放在派生层/原语/Token/ARIA/公开导出收窄与发布打包。code-graph 尚未接入，现在是做这些破坏性收口的最低成本窗口。

| 优先级 | 事项 | 理由/验收 |
| --- | --- | --- |
| P0 | **发布打包 M8**：dist + d.ts + sourcemap + exports/subpath + npm 元数据 + demo 构建验证 | ✅ 部分完成（M6.52）：五包 tsc 构建 + dist/sourcemap/d.ts + 条件 exports + 元数据 + demo:build 前置；未执行 npm publish（刻意） |
| P0 | **Token 三层收敛**：主题只留种子语义色（bg/fg/surface/border/accent/on-accent/danger/warn/ok + group-l/c），派生 `--_nl-*` 私有 token；统一 `--nl-group-color`（去掉 `--group-color` 别名）；shell 直接消费语义 token；删 `copyRootVars`/`copySettingsGhostVars` 全量 computed style 拷贝（ghost token scope 继承） | ✅ 主体完成（M6.52）：DOM 主题种子+共享派生、ghost/hint scope、统一组色、删拷贝；剩余：shell 直接消费语义 token、demo ~75 token 可继续以种子派生、中性色 hue `none` |
| P0 | **A11y APG 语义**：单栏改“递归 disclosure 分组 + 按钮 `aria-current`”或完整 APG tablist；settings 嵌管 scroll 用 navigation 按钮 / tabs 用 tablist+tabpanel；settings tabs 树改 list/listitem（非 treeitem 包多控件）；pane/root `aria-labelledby` 绑定可见 title 而非内部 id；splitter 键盘 + valuenow；拖拽 live region | ✅ 大部分完成（M6.52）：strips/single bar 按钮 aria-current、settings scroll/tabs 双模式+roving+键盘、tabs tree list/listitem、pane/root aria-labelledby、文档/设置 splitter 键盘+aria 值、live region；剩余：settings 树展开 `aria-controls`/深嵌套 treegrid 取舍、单栏叶子方向键 roving/type-ahead、主窗+PiP 多实例 aria 自动化快照 |
| P0 | **公开 API 收窄**：`LayoutIndex` 导出；geometry 扁平 `boxes` + 子节点 id；core 去重（`scrollPlanForPane` 别名、内部 reducer helpers、`planPipeExpand` 双接口、7 个 `set-pipe-*` 的 null/inherit 歧义合并 tagged trait patch、`insert-nodes` raw 内部化、runtime `scroll` 分界）；core keymap 把 demo action id 移出、modifier 可配；DOM `MountOptions`/`LayoutHandle` 拆命名空间、去掉 `PaneHeaderContext` 别名、`data-nl-part` 稳定选择器 + 窄 hook context、`paneClass` → `data-pane-type`；shell API 去 legacy 别名/统一 target 语法/结构化错误 | 🟡 进行中（M6.52–53）：`LayoutIndex`、`LayoutView/ViewState`、`data-nl-part`、窄 `PaneRenderContext`/`renderStripChip` content slot、`paneClass` 删除→`data-pane-type` 已完成；剩余：geometry 扁平 boxes、core 命令/导出清理、keymap modifier/demo actions 分离、MountOptions/LayoutHandle 命名空间、shell API 去 legacy/统一 target/结构化错误 |
| P1 | **核心 flat view/scene + ViewState**：`LayoutView`/`ViewNode[]`（preorder 扁平：id/kind/parentId/depth/box/visible/active/title/role/state/slots）与 runtime `ViewState` reducer；TUI、shell API、agent introspection 复用 core projections；geometry 不再递归嵌套 boxes | ✅ 主体完成（M6.53–54）：`LayoutView`/`ViewState` + shell API/TUI 消费 + `NodeBox.childIds` + 每层 flat `boxes`/`byId`；后续：语义 slots/roles 扩展与 scene 缓存 |
| P1 | **代码拆分与简化**：`mount.ts` 拆 settings/fields/strip/focus/overlay 模块，fields 改 data-driven 表 + 局部更新；`pointer.ts` 拆 drag/resize/keyboard/wheel/touch，settings 内重排复用共用 drag/drop/double-click/auto-scroll primitives；统一 focus controller/token defaults；只保留一个 i18n 类型 | 单文件 ~4900/2900 行、SettingsRenderKey 手写 comparator、重复双指手势是主要维护成本；分步重构 + 现有 e2e 守住 strip DOM identity/settings scroll |
| P1 | **渲染能力协议与展示分层**：显式 capabilities（pointer/richTitle/images/nativeFullscreen/measurement/cssColor）；DOM 丰富 slots 保留在 dom，TUI 语义 hooks 共用 slot 概念；DOM 专属 fill-web/settings/iframe/shell inspector 标为 capability-gated；核心 layout action planner 与 host/demo actions 分层 | 避免 TUI 假装支持 iframe/富标题，也避免 core 混入 DOM 概念；便于未来 Svelte/VSCode webview 适配 |
| P1 | **code-graph 接入套件**：薄 Svelte 使用示例/封装（onMount + mountLayout + history + command bridge + theme/density tokens）、VSCode webview/iframe/PiP 注意点、pane kind 注册与标题槽示例、大图（>500 pane）性能测量、JSON 持久化/导入导出与 localStorage key 约定 | 降低接入摩擦；不要等重型 Svelte adapter，先用原生 mount + 薄封装验证；性能只基于 code-graph 实测 profile，不做 blanket 重写 |
| P2 | **TUI/Node bridge、树摇入口、视觉回归**：跳过慢/不需要的层；只做内核真正需要的入口 | 目前不阻塞 0.2.0/code-graph；留作后续 |

**已明确不做**：持久化 `parentId/index` 或 CRDT/分数索引；全量虚拟化（2000 pane 仍 60fps，先 profile code-graph 实况）、多鼠标 multiseat、跨源 popout、通用手势引擎下沉 core、把 CodeMirror/重依赖放进 core/dom/shell-web。


## 0. 定位与边界

- [x] 当前范围：图层（z 栈）、Pipe（`flowAxis` + `flow: scroll|tabs`）、Pane、
      焦点/移动/尺寸/滚动/序列化。
- [x] 明确不是：dockview 式固定视口 + tab 工作区、浮动窗口、跨窗口拖出、通用窗口管理器。
- [x] 与 code-graph 的关系：code-graph 只消费本库；demo 按 code-graph 形态 mock。
- [x] 所有公开状态可序列化；滚动/拖拽/测量值不进 `LayoutDoc`。

## 1. 概念决策

- [x] **Layer**：`doc.layers` 从底到顶，每层一个 root Pipe、自己的 `activePaneId`、
      宿主 `style`（opacity/filter/transform…）。`activeLayerId` 决定输入去向。
- [x] 只有 active 层可交互（其它层 `inert` + `pointer-events:none`）。
- [x] **Pipe** 取代 column：`flowAxis` 畅通（可滚动）、交叉轴固定（子节点铺满）。
- [x] `Pipe.flow: "scroll" | "tabs"`：默认 `scroll` 按 size 堆叠滚动；`tabs` 只呈现一个当前 tab（activePane 所在子节点，否则第一个）并填满 inner（扣 strip），其他 tab 隐藏但保留 DOM，通过 strip 切换。`size:"fill"` 仍表示平分剩余空间（与 flow 无关）。
- [x] **继承 traits**：`flow` / `gap` / `stripPosition` / `maxLength` / `defaultLength` / `minLength` / `newPaneType` 省略=继承父 pipe，显式覆盖，`null` 对 flow/gap/stripPosition 重置默认、对 newPaneType 重置默认 `"shell"`、对 maxLength 表示无限制；`resolvePipeTraits` 用 WeakMap(不可变 doc) 缓存；新插入子 pipe 默认继承；`maxLength` 默认 `"100%"`，无限制统一用 `null`（不用 `"none"`/`""`；`%` 相对父可见 DOM 长度，支持 px/vw/vh/vmin/vmax 等）；`newPaneType` 默认 `"shell"`（JS shell），统一驱动空白处点击、顶栏/Alt+T、strip/settings +、shell 省略 kind、pop-out 与 TUI 新建。`resizeMode` / `titleDoubleClick` 是 `LayoutDoc` 全局文档属性（默认 `"extend"` / `"niri"`，`set-resize-mode` / `set-title-double-click`），不继承。
- [x] **Size**：沿 flowAxis `number | "fit" | "fill"`（省略时 x 轴 ~50% 可见长度、y 轴 `"fit"`）；新增交叉轴 `crossSize: number | "fit" | "fill" | CSS length`（x 父轴默认 `100cqmin`、y 父轴默认 `"fill"`），不再强制非 flowAxis 拉伸满。
- [x] `"fit"` 由 DOM 测量回填（`.nl-pane-content` 自然高度 + header），无测量环境用 min/default 兜底。
- [x] **Pipe = TabGroup**：一个 Pipe 独占一个标签组，`label`/`color` 是组身份；scroll 模式子节点沿
      `flowAxis` 排布，tabs 模式只呈现当前 tab；pipe 底部 strip 列出组员、点击聚焦；**多个组用嵌套 pipe**，没有独立 Tabs 节点。
- [x] **Surface / 弹出**：`openSurface(handle, { kind: "layer"|"pip"|"window"|"tab" })`；
      window/tab 共用 `mountPopoutPage` + BroadcastChannel 桥；PiP 同 realm 直接 mount 第二份；
      主窗口唯一 source of truth，`layer.detached` 是唯一进 doc 的标记。
- [x] 占满动作分层：Full niri（占满 `.nl-root` 区域）/ Web fill（浏览器视口）/ Screen（原生 Fullscreen API + Full niri）/ Expand（纯布局临时拉大，保持滚动）/ Ungroup（解体）；双击默认 Full niri，root 双击原生全屏；均放在 pipe settings actions 行。
- [x] 嵌套：Pipe 可嵌套 Pipe，默认文档为「root x 管道 + 若干 y 管道」两层。
- [x] splitter 位于同一 Pipe 相邻子节点之间，调整**前一个**节点尺寸（最后一个没有 splitter）。

### 依赖政策

| 库 | 结论 |
| --- | --- |
| `fast-check` / `@playwright/test` / `vite` / `typescript` | 开发依赖，已使用 |
| `@codemirror/*` 6 + `@lezer/highlight` | **可选叶子包专用**：仅 `@niri-layout/shell-codemirror` 的 `peerDependencies`（devDependencies 供本仓测试）；宿主持有唯一实例，core/dom/shell-web 不依赖；适配层内部动态 import |
| 其它拖拽/布局/动画/状态库 | 不加（与滚动列/标签模型冲突或收益不足；相机动画用原生 rAF + 自写 CSS easing 解析；继承用不可变 doc 的 WeakMap computed，不引入 signal 运行时） |

## 2. 包结构

```text
packages/core/src/{doc,commands,geometry,navigate,validate,history,index}.ts
packages/dom/src/{mount,pointer,scroll,resize,styles,dom,index}.ts
packages/shell-web/src/{shell,editor,runner,state,styles,types,index}.ts
packages/shell-codemirror/src/{index,completions}.ts
packages/demo/{index.html,src/{main,layoutDoc,term,perf}.ts,perf.html,e2e/*.spec.ts}
```

- [x] `core` 零运行时依赖、零 DOM、可在 Node/Bun/Worker 跑。
- [x] `dom` 只依赖 core，只用原生能力。
- [x] demo 不发布；`term.ts` 只 import core（无头证明）。

## 3. 数据模型与命令

```ts
LayoutDoc { version: 3, layers: Layer[], nodes: Record<NodeId, Pipe|Pane>, activeLayerId }
Layer   { id, rootId, activePaneId, style?, detached? }
LayoutDoc { version, resizeMode?, titleDoubleClick?, singleTabsBar?, doubleClickInterval?, longPressDuration?, layers, nodes, activeLayerId }
Pipe    { kind:"pipe", id, flowAxis, children, size?, flow?, minSize?, label, color?, gap?, stripPosition?, maxLength?, newPaneType? }
Pane    { kind:"pane", id, title?, minWidth?, minHeight?, size? }
```

- [x] `applyCommand` 纯函数；非法/无变更返回同一引用。
- [x] 命令：insert/remove/move-pane、focus-pane、resize-node、set-node-size、set-pipe-flow、
      dissolve-pipe、insert/remove/move-pipe、insert-nodes（整棵新子树）、
      insert/remove/move/focus-layer、set-layer-style、set-layer-detached、scroll（运行时）。
- [x] 尺寸边界统一：`boundsFromOptions()` 让几何/reducer/history 共用一套 min/max；
      `resizeCommandFor(..., geometry)` 对 `fit/fill` 节点用实测 extent 作基数（否则拒绝而不是塌缩）。
- [x] `insert-pipe` 可带 `panes` 原子建树；`insert-layer` 接收 `nodes` 一次性注册。
- [x] 稳定 id、无环校验、pane 唯一放置、active 修复。
- [x] 当前 schema 容错修复 `repair()` / `serialize()` / `deserialize()`（无旧版本迁移）。

## 4. DOM 与交互

- [x] 原生滚动：每个 pipe（含 root）都在自己的 `.nl-pipe-body` 滚，strip 固定在外；不接管 wheel/trackpad。
- [x] transform 定位；几何唯一来源；只允许回填 pane 内容测量。
- [x] 一个 `ResizeObserver` 观察容器 + 所有 pane content；rAF 合帧。
- [x] CSS 变量：gap/padding/radius/transition/header-size/accent/bg/min-max 等；圆角统一单一 `--layout-radius` token（不再按部件拆分），设置 tab 激活不透明背景可覆盖。
- [x] 密度与视觉：density compact/default/touch（auto coarse pointer），文字/间距/控件尺寸公开变量可独立覆盖；默认控件 32px；统一 gap + 每 pipe 继承 gap；三套主题 + 数据属性 theme/density。
- [x] 相机动画：默认开启、CSS easing/duration 可配、可关闭、输入抢占取消、reduced-motion 禁用。
- [x] 统一激活原语 `activate(target, { by, camera, focusDom, emitCommand, closeSettings })`：Pipe/Pane 解析、相机策略显式化、来源 `by` 透传 `onActivate`；pipeName 滚轮切 tab 后相机 nearest 跟随。
- [x] 渐进定制 facade：标题/头栏按钮/strip chip 槽位 + 稳定 parts + 渲染后置钩子；不暴露内部 record。
- [x] 拖拽预览两套：`label`（默认）/`element`（整棵 pane 或 pipe DOM 克隆，外层 `.nl-root` + 变量复制 + 身份剥离）。
- [x] Pane 脱离默认 `wrap-pane`（包括 pane 头栏拖出），两个单成员 pipe 可由头栏拖拽重组；Pane/Pipe 不合并。
- [x] 默认新增 pane = JS shell + `niri.addPane(kind, opts)` / `niri.addPipe` / `niri.runAction`；X 二层：外层匹配父轴方向重排/join、不匹配方向与内菱形 union 绿色 group-panes；内菱形（75% 宽高 ≈28% 面积，4 段）新建嵌套 pipe（可同轴，Shift hoist）。
- [x] 统一 ungroup 原语：非 root pipe 去除子节点后剩 1 子自动提升到父槽位并传播 size，空 pipe 清理；core 结构命令共用 promote/normalize。
- [x] 组合/解体尺寸记忆：group/wrap 继承槽位宽度（anchor pane / 源列），跨轴 move 清旧 token，dissolve 跨轴传播 pipe 宽度。
- [x] 条带位置 `stripPosition: bottom|top|left|right`（继承/null 重置）+ 命令 + settings 循环 + 纵向滚动/拖拽；NodeBox `inner/stripRect` 统一几何。
- [x] 视觉状态区分：正常 active pane = accent 粗外 border；edge 悬停/拖动时用真实节点本地 CSS `::after` 圆角虚线（peer）/方向渐变（active 或调整侧），active border 始终显示（M6.35 起不再隐藏）；无 `.nl-resize-bbox`/`.nl-resize-fade` overlay；drop target 只涂 body；Expand/Screen 状态属性；UX 审计与 Mermaid 在 `UX.md`。
- [x] X 视觉精简：外圈 X/分界线隐藏、仅 accent 内圈菱形 4 段可见；reorder/hoist 改用已有 edge 插入线（无 hint/overlay）；同向新建 pipe 保留 pane 原 flowAxis 长度（group `paneSizes` / wrap `paneSize`）。
- [x] Demo 顶栏去掉品牌与 Pane/Pipe +/-，undo/redo 用 ↶/↷；全局快捷键设置（VSCode 式，`Mod+/`）；历史 pane；browser JS shell + bridge 契约；pane 头栏 × 按钮。
- [x] Demo 顶栏继续收敛：去掉 Group/Clear/Keys/Import/Layers，入口迁入 root settings（`renderPipeSettingsActions`）；Layers 面板嵌入 `.nl-root` 顶层；NO PANES 点击空白新增 pane；`scrollPadding`/`--layout-scroll-padding` 滚动间隙；pipeName 保留大小写；shell `close_all()`。
- [x] 后续：快捷键/启动器/编辑器独立 package（web shell CodeMirror 6 已落 `@niri-layout/shell-web` + `@niri-layout/shell-codemirror`；TUI 轻量编辑器或改造 renderer 待做；runtime bridge 实现 nodejs/bun/chrome/firefox 待做）；history pane 点击 future 行 redo；pane/pipe 视图协议抽 renderer-agnostic；core/dom subpath exports 与 minimal mount。
- [x] 浏览器多指针 / Wayland multiseat 调研：Chrome 目前同一 pointerType 单鼠标 pointer（W3C issue #343）；多笔用 `deviceProperties.uniqueId`（Chrome 128）；Firefox per-pointerId 合成改进（bug 1967878）与 Wayland 多 seat GTK 选指针修复（bug 2075886）；网页暂无多鼠标/多焦点 API。
- [x] pane 标题**底对齐**（header 在 pane 底部；tabs 的标题即底部标签条）。
- [x] 指针：Pointer Events + capture、4px 阈值、边缘 auto-scroll、splitter 调整、
      `pointercancel` / 失焦 / Esc 回滚。
- [x] 键盘：方向/hjkl 焦点、Ctrl 移动 pane、Ctrl+Shift 移动 pipe、Alt 调尺寸。
- [x] tab 条：点击激活、拖拽 tab 到别的 pipe/组、“+” 回调宿主建 pane。
- [x] roving tabindex、ARIA（layer/pipe/pane/tablist/tab）、reduced motion。

## 5. API

- [x] `createLayout({ layers:[{ root }], activeLayerId })` 支持嵌套字面量。
- [x] `mountLayout(el, { doc, onCommand, onFocus, renderPane, onAddPane, interactive, measure,
      injectStyles, styleNonce })` → `update / scrollToPane / focusPane / scrollOffsets /
      restoreScroll / get*Element / invalidate / destroy`。
- [x] `computeGeometry(doc, options, measurement)`、`dropIndexInPipe`、`scrollPlanForNode` / `scrollPlanForPane`。
- [x] `createHistory(doc, { limit, bounds, recordFocus })`。

## 6. 里程碑（状态见表头）

- [x] M0 脚手架 / CI
- [x] M1 纯 core + fast-check 不变量
- [x] M2 DOM 渲染器
- [x] M3 交互
- [x] M4 序列化（validate / repair 当前 schema）
- [x] M5 可访问性与多输入（真机触屏待测）
- [x] M6 性能基线（100/500/2000 pane，结论：不做虚拟化）
- [ ] M7 Svelte adapter（等 code-graph 真正接入）
- [ ] M8 发布（dist + types + sourcemap + npm 元数据）

## 7. 测试策略

- [x] core 单测 + fast-check 不变量（树无环、pane 唯一、几何不重叠、round-trip）。
- [x] DOM e2e：焦点、拖拽、splitter、标签、图层、fit 测量、auto-scroll、pointercancel、
      reduced motion、原生滚动、100 pane。
- [ ] 视觉回归基线（目前人工截图 + 几何断言）。
- [ ] touch / pen 真机实测。

## 8. 待确认 / 后续

- [x] **fit 的宽度**：DOM 有意只测量内容高度；x 轴 `size:"fit"` 退化为 `minWidth/defaultPaneExtent`（避免把铺满的 block 宽度回填成收缩循环）。若将来要真正的横向内容宽度，需要宿主给内容自然宽度或 scrollWidth 策略。
      需要时加“离屏 max-content 测量”或要求 x 轴 pane 显式给尺寸。
- [ ] **splitter 的最后一个兄弟**：现在没有尾部 splitter，最后一个节点只能通过 `set-node-size`
      或键盘调整。是否加尾部分隔条待定（会和 pipe 自身的 splitter 重合）。
- [x] 长栈不渲染逐间隙 splitter（`maxSplitterChildren` 默认 12）：2000 pane/45 pipe 压力下保持 60fps；
      短栈（真实使用）照常有拖拽手柄。
- [x] **strip chip 拖拽**：鼠标拖拽重排/跨 pipe 加入/拖出脱离（`wrap-pane`）；触屏长按后拖。
- [ ] **strip 键盘重排**：目前 chip 重排只有指针/触屏；组内 pane 可用 Ctrl+方向。
- [ ] **pop-out 跨源**：现在 window/tab 桥依赖同源 BroadcastChannel；跨源需切 postMessage + targetOrigin。
- [ ] **pop-out 嵌套/多窗口**：一个 layer 同时只住一个 surface；跨窗口拖拽不做。
- [ ] **pop-out 恢复**：刷新后 `detached` 层目前由宿主收回；要不要自动重开窗口待定。
- [ ] 嵌套深度上限 / 层数上限：目前无限制，几何是递归的；加护栏（例如深度 > 8 拒绝）视实际需要。
- [ ] 是否支持 layer 内的独立滚动状态持久化（当前 runtime-only，由 `scrollOffsets/restoreScroll` 交给宿主）。
- [ ] 虚拟化：实测 2000 pane 仍 60fps，不做；若 pane 内容变重，先让 `renderPane` 懒加载。
