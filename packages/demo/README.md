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
- **设置面板**：根设置是受保护的内嵌竖向多 pane pipe；root 分区顺序：标签页、偏好（原生 pipe 表单，Demo 宿主偏好直接并入 Global fieldset，无独立演示偏好标题/说明）、历史、快捷键、导入 JSON；非 root 只有标签页、偏好及尾部真实 `根设置` 按钮。根设置会记忆滚动位置，关闭/切换后重开恢复；设置 pipe 的 tabs 栏跟随目标 pipe 的 `stripPosition`（bottom/top/left/right），左右时变竖排侧栏。
- **历史**：操作历史视图在根设置 `历史` 中（不再是可插入 pane 类型），`Alt+H` 直达；支持撤销/重做/点击行跳转。**恢复出厂设置**是 `reset-layout` 命令，可撤销/重做。
- **偏好**：主题、密度、拖拽预览、Shell 编辑器、flush 边缘、全页模式写入 `LayoutDoc.ui`（`set-ui-preferences` 历史中立）；`flush` 在 `layout.update` 前切换 CSS 变量以即时生效；语言保持宿主 runtime 偏好（默认 Auto browser 检测，显式存 `niri-layout-demo/locale`）；不再写旧的独立 UI 偏好 key。全局 `dragBackend` 写入 `LayoutDoc.dragBackend`（设置 Global 3 个 radio：自动/指针/原生 DnD，默认自动，`set-drag-backend` 可撤销）；Inherited traits 的 `gap` 为 text + datalist（number 或 CSS length/ `var(--layout-gap)`；纯数字存 number、CSS string 存 string，root 留空=默认、非 root 留空=继承，非法 `gapInvalid`）、`autoCloseEmpty` 为默认勾选 checkbox（非 root 显式值有继承重置）；`newPaneType` 非 root 继承 radio 与 builtin 合并同行、host 第二行（root 仍 builtin/host 两行）。
- **JSON**：`复制 JSON` / `导出并复制` 输出纯 `LayoutDoc`（含 `doc.ui` 与 `dragBackend`）+ 顶层 `floating`；`加载` 解构 `floating` 后对其余文档校验/修复，旧顶层 `preferences` 忽略不迁移；快捷键/语言不随导出，`dragBackend` 随文档往返。
- **新窗格类型**：第一行内置 `shell`/`blank`/`iframe`，第二行宿主类型（graph/code/list/diag/log/…）；设置里非 root 的继承 radio 并入 builtin 行，root 仍 builtin/host 两行；`newPaneType` trait 驱动全部默认新建入口。
- **新分组身份**：新建 pipe 未指定 pipeName/color 时由 id 生成 OKLCH 色相（L/C 由主题 CSS 变量控制）和对应颜色名（`dom.pipeHueColors`：红/橙/黄/绿/青/蓝/紫）；同父 pipe 重名时轮询其余颜色词，全部占用后加数字（红1…红9、红10…）。
- **NO PANES 提示**：提示里的“或按 …”实时读取 `add-pane`（新建标签页）的当前绑定，重绑或清除后立即更新。
- **密度与字号**：demo chrome、mock 内建 pane、JS shell 与 settings pipe/内嵌 pane 的所有字号、间距与控件统一跟随密度 token（compact/default/touch），无固定 px 字号；settings 内各分区全量展示（不设 max-height/内部滚动），由外层设置 pipe 滚动 + tabs 跳转。
- **设置面板对齐**：root strip 在左时根设置面板紧跟左条带；在右时贴右。设置 pipe tabs 栏跟随目标 pipe `stripPosition`（含 top/left/right）。
- **pane/pipe 悬浮窗切换**：`Alt+V`（Keys 动作 **悬浮 / 取消悬浮 Float / unfloat**，可重绑）把活动 pane 在默认 niri-layout 滚动层与页面内悬浮窗口层之间切换；悬浮窗口承载真实迷你 niri 布局（detached carrier layer + 隔离 `mountLayout`，命令同步主历史），再次 `Alt+V` 或点击 Dock back 还原原父槽位/尺寸/焦点并移除 carrier；布局+悬浮是单步组合 undo/redo。`window.__niriDemo.toggleFloating(nodeId)` 可切换任意 pane 或 pipe；关闭布局来源的悬浮窗口同时移除其 carrier。源容器通过 `keepSourcePipe` 保留，避免分组被自动 ungroup。悬浮/独立弹窗/停靠共用 `src/branchTransfer.ts` 的纯计划原语；停靠恢复同轴 `size` 与数值 `crossSize`，跨轴或 CSS 长度 token 原值当前命令无法写回（退回默认）。刷新或导入后不保留 runtime origin，停靠落到活动 live 层根管道。
- **悬浮窗焦点路由**：焦点在页面内悬浮窗口时，宿主全局动作（撤销/重做、偏好、历史等）仍可用，`Alt+Q` 关闭当前悬浮窗，`Alt+V` 只停靠当前布局来源悬浮窗，独立悬浮窗不会穿透去悬浮背后的平铺窗格；布局限定动作被消费且不改背景布局。输入框/编辑器、帮助模态、显式独占和 host-first 仍让键；帮助打开时只允许关闭帮助。
- **帮助**：按 `F1` 或点顶栏 `?` 查看操作；打开时作为独立 manual top-layer popover（`#app` inert，在 `fullPage` 之上仍可点击），工作区暂停接收快捷键，关闭恢复原焦点。
- **悬浮窗覆盖层**：工具栏 **Floating ({count}) / 悬浮窗 ({count})** 显示已保存悬浮窗数量（最小化数量进提示），刷新后即可发现；文档默认空，独立存 `niri-layout-demo/v0.1.0/floating`。覆盖层不自动弹出，空态卡片仅在显式打开时显示并带关闭按钮；最后一个窗口消失（含撤销）自动收起，从 0 恢复窗口的撤销/重做会重新打开并聚焦。空态有「加载示例窗口」按钮（`demo-float-*`，只追加缺失示例、不改布局、一步 undo；用户悬浮窗口为 `float-*`）。拖动/8 向缩放/吸附/标题栏双击最大化/键盘移动缩放、最小化保留 DOM + 底部 dock 还原、焦点仲裁切 `.nl-root` runtime 独占输入；**Dock back** 按钮把悬浮窗作为布局 pane 插回并把布局+悬浮作为单步组合 undo；`Copy/Export JSON` 顶层 `floating` 字段往返导入导出。
- **Layer Phase 1**：overlay 隐藏改为第一等 `visible:false`（保留 DOM/状态、inert、不命中），overlay 视觉样式由 demo CSS 管理；顶层示例显示在宿主 `renderBackground` 提供的 `.demo-wallpaper` 背景槽上；图层顺序/显示与导出 JSON 同步。
- **拖出提示（builtin）**：Pointer/Native 拖出布局且 `dragOutPopout !== "none"` 时，niri-layout 内置在布局内显示“松开可独立弹窗”高亮提示与当前方式（画中画/独立窗口/新标签页）。
- **全页与打印预览**：偏好里的全页模式让布局根作为顶层 popover 铺满视口并逃逸祖先裁剪；顶栏 `print-preview` 显式切换只读文档投影用于预览/打印（隐藏页面 chrome、保留退出按钮，document 模式令布局根 `inert`、取消 native 拖拽/预览并暂停交互，退出恢复原 inert/滚动/DOM/交互，不改文档/持久化）；浏览器 `beforeprint`/`afterprint` 自动进入 document 投影并恢复之前模式（手动 document 保持 document），demo 通过 `onPresentationChange` 同步 presentation()、html/body data attr、页面滚动保存/恢复与 print-preview 按钮状态/文案/aria（自动打印不弹通知），fullPage popover 在打印投影时暂停；复杂内容/页眉页脚保真仍宿主责任。切片 `filterDocForLayer` 保留其它 `ui` 但强制 `fullPage:false`。
- **原生拖拽后端与 `dragBackend`**：顶栏 `drag-backend` 循环 `auto → pointer → native → auto`，通过普通可撤销的 `set-drag-backend` 写入 `LayoutDoc.dragBackend`（doc/JSON/export；`auto` 删除字段），按钮显示偏好/解析结果（如 `Drag: Auto (Native DnD)`），`data-drag-backend` 为实际 resolved。`auto` 按环境自适应——Chromium 移动端（Android Chrome/WebView/Edge/Samsung/Brave、iPad Chrome/CriOS 保守处理）默认 pointer，其余环境（桌面浏览器、Android Firefox/FxiOS、非浏览器运行时）默认 native；设置 Global 3 radio（自动/指针/原生 DnD）；popout/PiP/floating mini 通过 doc 快照/更新同步；已删除 `niri-layout-demo/dragBackend` key 与 storage 同步（无迁移）；Chromium 移动端 tooltip/aria 仍附 issue 363930156 与提交新 bug 链接。触屏/触笔仍 pointer；Native 与 Pointer 共用 `drag-preview.ts` 的 `.nl-drag-ghost` 预览并遵守 `doc.ui.dragPreview`（label chip ↔ element 整 DOM clone），通过 `dataTransfer.setDragImage()` 捕获自定义快照，快照 DOM 下一 task 移除、dragend/cancel/destroy 立即清理；已捕获图像不动态改 detach 文案，但 root class/popout hint 仍共享更新；Native 拖到页面内 root 外（toolbar/status/body）即时显示 detach/popout 反馈并在 drop 调用 `onDragOut` 打开弹窗（默认 PiP）；跨布局根仍 copy 不误触发；拖出浏览器窗口外只有 dragend，通过 dragend 兜底（dropEffect="none"、target detach、非 Escape 取消）触发弹窗，跨窗 copy/move 不误触发；`onDragOut` 抛错回退布局内 wrap/detach；document 模式禁用预览/拖拽。同窗拖拽保留落点反馈与单步 undo；跨窗/跨布局拖入统一先校验 payload 与 origin（`application/x-niri-layout+origin`；`surface.ts` 自动为 PiP/popout 页写 origin，主窗口不写），再调 `onExternalDrop`：仅当来源匹配当前 doc 的 detached popout carrier 时 demo 执行 move（保留 id、使用主布局 drop target、顶层分支回同轴父 pipe 恢复 size/数值 crossSize、聚焦目标、carrier 清空且 `autoCloseEmpty=true` 时同批移除 carrier 并关闭 popup，否则 false 保持空 popup；单步 undo/redo），其它跨窗/跨布局/浮窗仍走 `planBranchImport` 复制导入并重映射 id（`reservedNodeIds` 避让主文档/背景布局节点），非法数据拒绝并提示；**Pointer 跨窗限制与 popup 归位**：独立 window/document 无共享 drop target，无法检测跨窗 drop 落点（跨窗 drop 定位/复制依赖 Native DnD）；但从独立弹窗（window/tab/PiP）用 pointer 拖出触发 `onDragOut` 时走 `SurfaceOptions.onDockRequest`（window/tab 经 BroadcastChannel `{t:"dock",nodeId,isPipe}`，主窗口快照带 `dockBack`；PiP 同 realm 直接调用）归位主布局 move（保留 id、不复制）：顶层分支源 layer 仍 live 且原父 pipe 存在时回原槽位（同轴恢复 size/数值 crossSize），否则（源层不可见/删除/原父不存在，或嵌套节点）插到活动 live layer 的激活 pane 前方（无有效 active pane 回退根 pipe index 0）；carrier 变空且 `autoCloseEmpty=true` 同批移除 carrier 并关闭弹窗，false 保留空弹窗；单步 undo/redo；`dragOutPopout="none"` 保持弹窗内原 fallback。已知边界：popout→main move 的 undo 恢复 detached carrier 分支但不重建已关闭 popup 窗口。
- **边缘调整**：根 pipe 的每个可见直接子节点始终提供底部（横向流）或右侧（纵向流）交叉轴 edge（嵌套节点收缩后显示）；流轴尾边与交叉轴尾边正交，四角可同时调整两轴；双击 flow edge 循环 100% → fit-content → 100%。active 内圈边框绘制在 title bar 之上。
- **Web JS Shell**：按需加载 CodeMirror 6（失败/plain 模式回退原 textarea），单全出血编辑面 + inline output，表达式优先求值，launcher API，console inspector；`niri.pane/pipe/layer/action/help`。
- **独立弹窗（拖出浏览器）**：画中画/独立窗口/新标签页；拖动出布局默认画中画，可在偏好或 LayoutDoc `dragOutPopout` 改为其他方式（`none` 仅宿主内部禁用拖出弹窗，不在设置 radio 中提供，当前文档为 none 时只读展示）。独立弹窗 carrier 根没有任何 pane/pipe 且解析 `autoCloseEmpty=true` 时自动关闭窗口并同批移除 carrier layer（单步 undo；`autoCloseEmpty=false` 保持空 popup 可继续添加内容）；carrier root 从来源管道继承解析值（仅 false 显式写入）。独立弹窗内用 pointer 拖出时归位主布局（`SurfaceOptions.onDockRequest` / `{t:"dock",nodeId,isPipe}` 或 PiP 直接调用）：顶层分支源层仍 live 且原父 pipe 存在时回原槽位，否则插到活动 live layer 的激活 pane 前方；非跨窗 drop 定位，`dragOutPopout="none"` 保持弹窗内原 fallback。
- **独立弹窗动作**：工具条只保留单一 `popout` 动作，默认 `Alt+Shift+V`；按当前解析的 `dragOutPopout` 打开对应方式（none 禁用），工具栏标签/title 与提示随模式和语言动态同步。
- **输入优先级**：根设置 Global 中可配置 shortcuts/gestures 的 `layout`/`host`/`pane` 排序；默认 layout 优先；`Ctrl+Shift+Enter` 切换运行时独占输入，Keys 中的“独占输入 / Exclusive input”行可重绑/清除/重置（也可 `handle.controls.setInputExclusive`）。独占时 active pane 边框改用 `--layout-exclusive-color` token 并有随相机动画开关的渐变。

## 默认快捷键（demo 动作优先于 core 的同名快捷键）

| 动作 | 键 |
| --- | --- |
| 添加窗格 / 关闭窗格 / 关闭管道 | `Alt+T` / `Alt+Q` / `Alt+Shift+Q` |
| 撤销 / 重做 | `Alt+Z` / `Alt+Shift+Z` |
| 聚焦 / 移动窗格 | `Alt+方向键` / `Alt+Shift+方向键` |
| 悬浮活动窗格 / 停靠布局悬浮窗 | `Alt+V` |
| 历史（根设置） / 新建标签页（JS Shell 窗格） | `Alt+H` / `Alt+R` |
| 流模式 scroll ↔ tabs | `Alt+W` |
| 随机分组标签/颜色（OKLCH hue） | `Alt+Shift+R` |
| 条带循环下→上→左→右 | `Alt+Shift+T` |
| 图层 − / + | `Alt+PageDown` / `Alt+PageUp` |
| 叠层 / 图层 z 栈 | `Alt+L` / `Alt+Shift+L` |
| 按当前方式打开独立弹窗（`popout`） | `Alt+Shift+V` |
| 快捷键设置 / 帮助 | `Alt+/` / `F1` |
| CodeMirror 运行 / 删行 / 补全 | `Mod+Enter` / `Shift+Backspace` / `Alt+Space` |
| 独占输入（运行时独占） | `Ctrl+Shift+Enter`（Keys 可重绑） |
| 复制 JSON、导入、主题、密度 | 默认未分配（仅这 4 个未分配动作显示在 Keys；工具栏按钮仍可用） |
| 打印预览 / 拖拽后端 | 无默认键，工具栏按钮（`inKeys:false`）；拖拽后端写入 `LayoutDoc.dragBackend`/JSON，打印预览为 runtime 投影 |

> 说明：原始列表同时写了 `Alt+T`（添加窗格）与 `Alt+t`（流模式），规范化组合键不区分大小写；
> 这里保留 `Alt+T` 给添加窗格，流模式使用 `Alt+W`。快捷键可在根设置 `快捷键` 中重绑并持久化。
> 悬浮窗焦点下撤销/重做等全局动作仍作用于组合历史，`Alt+Q` 关闭当前悬浮窗，布局作用域动作被吞掉不误伤背景；显式独占/host-first/输入控件/帮助让键。

## 运行与持久化

- `localStorage["niri-layout-demo/v0.1.0"]` 存纯 `LayoutDoc`（含 `doc.ui` 与 `dragBackend`，不含 runtime carrier）；悬浮窗文档默认空，独立存 `niri-layout-demo/v0.1.0/floating`；UI 偏好与拖拽后端不再使用独立 key（旧 `niri-layout-demo/dragBackend` 已删除、不迁移）；语言 `niri-layout-demo/locale`、快捷键 `niri-layout-demo/shortcuts`、`niri-layout-demo/scenario` 各自独立保存。
- 断连/刷新后 `deserialize()` 修复错误并提示；刷新/导入走 `restoreWorkspace`：仍归悬浮窗所有的 detached 层保留，无主 detached 层收回主布局，失效悬浮窗移除；已保存悬浮窗的尺寸/最小化状态/焦点恢复，工具栏 `Floating (n)` 直接可见，覆盖层保持关闭。刷新/导入后无跨刷新停靠 origin，布局来源悬浮窗停靠到活动 live 层根；撤销/重做按窗口数同步覆盖层开关（0 自动收起，从 0 恢复时打开）。
- 当前验证基线：**523 unit / 212 e2e**。默认 Playwright UA 设为 Android Chrome 以保持既有 pointer 回归稳定。e2e 通过 `window.__niriDemo = { handle, history, doc(), floating(), floatingOpen(), layoutJson(), serialize(), runAction(), toggleFloating(), surface(), scenario(), dragBackend(), dragBackendPreference(), dragBackendDefault(), setDragBackend(), presentation(), setPresentation() }` 驱动/断言状态；`interactions.spec.ts` 覆盖独立弹窗内 pointer 拖出归位（window popout 顶层 pipe 回原槽位、嵌套 pane 插激活 pane 前方、源层隐藏 fallback、autoCloseEmpty false 保留空弹窗、PiP 同 realm 合成 pointer 拖出）；`native-dnd.spec.ts`/`drag-backend-default.spec.ts`/`viewport-print.spec.ts`/`chrome.spec.ts` 覆盖 doc 级拖拽后端偏好（环境默认、auto→pointer→native→auto、undo/redo、JSON/存储往返、无 localStorage/旧 key 未使用、Chromium 移动端链接）、同款 `setDragImage` 自定义 label/element ghost 与瞬态清理/document 禁用、Native 拖到页面内 root 外 toolbar/status 即时提示并打开 PiP/window（Esc 取消、弹窗失败回退 wrap）、真实窗口外 dragend 弹窗、跨窗 copy 与 import id 避让、pop-out→main move 与 autoCloseEmpty false/true、非法 payload/origin 拒绝、iframe shield、print beforeprint/afterprint 自动切换与 fullPage 暂停/手动 document 保持、fullPage/Help top-layer/文档 inert 与 native 拖拽禁用恢复/分页打印、dragBackend radio/autoCloseEmpty checkbox/gap string/newPaneType 行布局与 flush 即时生效；`packages/demo/test/term.test.ts` 覆盖纯 core TUI 适配器与键位 parity。
