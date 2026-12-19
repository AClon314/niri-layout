# @niri-layout/demo

Vanilla TypeScript + Vite 验收示例（不发布）：两个场景（默认 code-graph workbench、
mock Blender）、iframe pane、中英文自动语言检测，以及所有布局交互/弹出/设置面板
的 e2e 现场。库的使用文档见根 [`README.md`](../../README.md)，开发指南见
[`AGENTS.md`](../../AGENTS.md)，详细架构见 [`docs/architecture.md`](../../docs/architecture.md)。

```bash
bun install                                   # 仓库根执行一次
bun run demo                                  # dev server http://localhost:5173
bun run demo:build                            # 构建各包 + demo dist
cd packages/demo && bun run preview            # preview dist :4173
cd packages/demo && bun run e2e                # Playwright 全部用例
bun run perf                                  # 100/500/2000 pane 基线
```

## 现场能力

- **场景**：`code-graph`（graph/symbols、source/diagnostics/imports、嵌套 editors/docs、timeline/notes、rail 等）与 `blender`（viewport/outliner/properties/timeline/toolbar mock），切换会重置历史、关闭弹出并持久化。
- **布局**：每个管道都有默认 `pipeName`；横向 root strip 始终可见；支持四边 `stripPosition`、拖拽 X 菱形/楔形、edge 长按/双击/拖动、角点双轴调整、Expand、Fill（Full niri/Web/Screen）与单栏分组树。
- **设置面板**：根设置是受保护的内嵌竖向多 pane pipe；root 分区顺序：标签页、偏好（原生 pipe 表单 + Demo 宿主偏好）、历史、快捷键、导入 JSON；非 root 只有标签页、偏好及尾部真实 `根设置` 按钮。根设置会记忆滚动位置，关闭/切换后重开恢复；设置 pipe 的 tabs 栏跟随目标 pipe 的 `stripPosition`（bottom/top/left/right），左右时变竖排侧栏。
- **历史**：操作历史视图在根设置 `历史` 中（不再是可插入 pane 类型），`Alt+H` 直达；支持撤销/重做/点击行跳转。**恢复出厂设置**是 `reset-layout` 命令，可撤销/重做。
- **偏好**：主题、密度、拖拽预览、Shell 编辑器、语言（默认 Auto browser 检测，显式存储覆盖）、flush 边缘、允许溢出；不写入 LayoutDoc，持久化在独立 localStorage key。
- **JSON**：`复制 JSON` / `导出并复制` 输出 LayoutDoc + 顶层 `preferences`；`加载` 同时恢复布局与合法偏好；快捷键覆盖仍独立保存，不随导出。
- **新窗格类型**：第一行内置 `shell/blank/iframe`，第二行宿主类型（graph/code/list/diag/log/…）；`newPaneType` trait 驱动全部默认新建入口。
- **新分组身份**：新建 pipe 未指定 pipeName/color 时由 id 生成 OKLCH 色相（L/C 由主题 CSS 变量控制）和对应颜色名（`dom.pipeHueColors`：红/橙/黄/绿/青/蓝/紫）；同父 pipe 重名时轮询其余颜色词，全部占用后加数字（红1…红9、红10…）。
- **NO PANES 提示**：提示里的“或按 …”实时读取 `add-pane`（新建标签页）的当前绑定，重绑或清除后立即更新。
- **密度与字号**：demo chrome、mock 内建 pane、JS shell 与 settings pipe/内嵌 pane 的所有字号、间距与控件统一跟随密度 token（compact/default/touch），无固定 px 字号；settings 内各分区全量展示（不设 max-height/内部滚动），由外层设置 pipe 滚动 + tabs 跳转。
- **设置面板对齐**：root strip 在左时根设置面板紧跟左条带；在右时贴右。设置 pipe tabs 栏跟随目标 pipe `stripPosition`（含 top/left/right）。
- **pane/pipe 浮动切换**：`Alt+V`（Keys 动作 **Float / unfloat**，可重绑）把活动 pane 在默认 niri-layout 滚动层与浮动窗口层之间切换；浮动窗口承载真实迷你 niri 布局（detached carrier layer + 隔离 `mountLayout`，命令同步主历史），再次 `Alt+V` 或点击 Dock back 还原原父槽位/尺寸/焦点并移除 carrier；布局+浮动是单步组合 undo/redo。`window.__niriDemo.toggleFloating(nodeId)` 可切换任意 pane 或 pipe；关闭布局来源的浮动窗口同时移除其 carrier。源容器通过 `keepSourcePipe` 保留，避免分组被自动 ungroup。浮出/pop-out/停靠共用 `src/branchTransfer.ts` 的纯计划原语；停靠恢复同轴 `size` 与数值 `crossSize`，跨轴或 CSS 长度 token 原值当前命令无法写回（退回默认）。刷新或导入后不保留 runtime origin，停靠落到活动 live 层根管道。
- **浮窗焦点路由**：焦点在浮动窗口时，宿主全局动作（撤销/重做、偏好、历史等）仍可用，`Alt+Q` 关闭当前浮窗，`Alt+V` 只停靠当前布局来源浮窗，独立浮窗不会穿透去浮动背后的平铺窗格；布局限定动作被消费且不改背景布局。输入框/编辑器、帮助模态、显式独占和 host-first 仍让键；帮助打开时只允许关闭帮助。
- **帮助**：按 `F1` 或点顶栏 `?` 查看操作；帮助打开时，工作区暂停接收快捷键。
- **浮动覆盖层**：工具栏 **Floating ({count}) / 悬浮窗 ({count})** 显示已保存浮窗数量（最小化数量进提示），刷新后即可发现；文档默认空，独立存 `niri-layout-demo/v0.1.0/floating`。覆盖层不自动弹出，空态卡片仅在显式打开时显示并带关闭按钮；最后一个窗口消失（含撤销）自动收起，从 0 恢复窗口的撤销/重做会重新打开并聚焦。空态有「加载示例窗口」按钮（`demo-float-*`，只追加缺失示例、不改布局、一步 undo；用户浮出窗口为 `float-*`）。拖动/8 向缩放/吸附/标题栏双击最大化/键盘移动缩放、最小化保留 DOM + 底部 dock 还原、焦点仲裁切 `.nl-root` runtime 独占输入；**Dock back** 按钮把浮窗作为布局 pane 插回并把布局+浮动作为单步组合 undo；`Copy/Export JSON` 顶层 `floating` 字段往返导入导出。
- **Layer Phase 1**：overlay 隐藏改为第一等 `visible:false`（保留 DOM/状态、inert、不命中），overlay 视觉样式由 demo CSS 管理；顶层示例显示在宿主 `renderBackground` 提供的 `.demo-wallpaper` 背景槽上；图层顺序/显示与导出 JSON 同步。
- **拖出提示（builtin）**：拖出布局且 `dragOutPopout !== "none"` 时，niri-layout 内置在布局内显示“松开可独立弹窗”高亮提示与当前弹出方式（PiP/图层/新窗口/新标签页）。
- **边缘调整**：根 pipe 的每个可见直接子节点始终提供底部（横向流）或右侧（纵向流）交叉轴 edge（嵌套节点收缩后显示）；流轴尾边与交叉轴尾边正交，四角可同时调整两轴；双击 flow edge 循环 100% → fit-content → 100%。active 内圈边框绘制在 title bar 之上。
- **Web JS Shell**：按需加载 CodeMirror 6（失败/plain 模式回退原 textarea），单全出血编辑面 + inline output，表达式优先求值，launcher API，console inspector；`niri.pane/pipe/layer/action/help`。
- **弹出**：图层/PiP/新窗口/新标签页；拖动出布局默认 PiP（可在偏好或 LayoutDoc `dragOutPopout` 改为其他/禁用）。
- **输入优先级**：根设置 Global 中可配置 shortcuts/gestures 的 `layout`/`host`/`pane` 排序；默认 layout 优先；`Ctrl+Shift+Enter` 切换运行时独占输入，Keys 中的“独占输入 / Exclusive input”行可重绑/清除/重置（也可 `handle.controls.setInputExclusive`）。独占时 active pane 边框改用 `--layout-exclusive-color` token 并有随相机动画开关的渐变。

## 默认快捷键（demo 动作优先于 core 的同名快捷键）

| 动作 | 键 |
| --- | --- |
| 添加窗格 / 关闭窗格 / 关闭管道 | `Alt+T` / `Alt+Q` / `Alt+Shift+Q` |
| 撤销 / 重做 | `Alt+Z` / `Alt+Shift+Z` |
| 聚焦 / 移动窗格 | `Alt+方向键` / `Alt+Shift+方向键` |
| 浮出活动窗格 / 停靠布局浮窗 | `Alt+V` |
| 历史（根设置） / 新建标签页（JS Shell 窗格） | `Alt+H` / `Alt+R` |
| 流模式 scroll ↔ tabs | `Alt+W` |
| 随机分组标签/颜色（OKLCH hue） | `Alt+Shift+R` |
| 条带循环下→上→左→右 | `Alt+Shift+T` |
| 图层 − / + | `Alt+PageDown` / `Alt+PageUp` |
| 叠层 / 图层 z 栈 / 浮出图层 | `Alt+L` / `Alt+Shift+L` / `Alt+P` |
| 快捷键设置 / 帮助 | `Alt+/` / `F1` |
| CodeMirror 运行 / 删行 / 补全 | `Mod+Enter` / `Shift+Backspace` / `Alt+Space` |
| 独占输入（运行时独占） | `Ctrl+Shift+Enter`（Keys 可重绑） |
| 复制 JSON、导入、主题、密度 | 默认未分配（仅这 4 个未分配动作显示在 Keys；工具栏按钮仍可用） |

> 说明：原始列表同时写了 `Alt+T`（添加窗格）与 `Alt+t`（流模式），规范化组合键不区分大小写；
> 这里保留 `Alt+T` 给添加窗格，流模式使用 `Alt+W`。快捷键可在根设置 `快捷键` 中重绑并持久化。
> 浮窗焦点下撤销/重做等全局动作仍作用于组合历史，`Alt+Q` 关闭当前浮窗，布局作用域动作被吞掉不误伤背景；显式独占/host-first/输入控件/帮助让键。

## 运行与持久化

- `localStorage["niri-layout-demo/v0.1.0"]` 存纯 `LayoutDoc`（不含 runtime carrier/preferences）；浮窗文档默认空，独立存 `niri-layout-demo/v0.1.0/floating`；主题/密度/拖拽预览/Shell 编辑器/语言/flush/overflow、`shortcuts`、`scenario`、`locale` 各自独立保存。
- 断连/刷新后 `deserialize()` 修复错误并提示；刷新/导入走 `restoreWorkspace`：仍归浮窗所有的 detached 层保留，无主 detached 层收回主布局，失效浮窗移除；已保存浮窗的尺寸/最小化状态/焦点恢复，工具栏 `Floating (n)` 直接可见，覆盖层保持关闭。刷新/导入后无跨刷新停靠 origin，布局来源浮窗停靠到活动 live 层根；撤销/重做按窗口数同步覆盖层开关（0 自动收起，从 0 恢复时打开）。
- e2e 通过 `window.__niriDemo = { handle, history, doc(), floating(), floatingOpen(), layoutJson(), serialize(), runAction(), toggleFloating(), surface(), scenario() }` 驱动/断言状态；`packages/demo/test/term.test.ts` 覆盖纯 core TUI 适配器与键位 parity。
