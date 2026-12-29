# TODO / Roadmap

> 当前版本保持 **`0.1.0`**，尚未执行 npm publish。已完成项不堆积。

## 已完成（本轮落地）

- [x] **`polyterm-js` 上游终端基元包（已抽离）**：无 scope 包 `polyterm-js` 已从本仓抽离为独立 sibling 仓库 [`../polyterm-js`](../polyterm-js)（零 `@niri-layout/*` 与第三方运行时依赖；3 运行时核心 Browser/xterm.js、Node/Bun、QuickJS + 隔离适配子路径 `./node`、`./xterm`、`./fresh`）。`@niri-layout/tui` 与 demo/Fresh 插件已改为通过 `"polyterm-js": "link:polyterm-js"` 依赖（在 `../polyterm-js` 运行一次 `bun link`；本仓 `tsconfig.base.json` 的 `customConditions: ["source"]` 与 `fresh:build` 的 `--conditions=source` 命中 `polyterm-js` 的 `"source"` export condition，直接消费 `../polyterm-js/src/*.ts`，无需预构建 `dist/`；原 `packages/term-surface` 已移除，`@niri-layout/fresh` 已并入 `polyterm-js/fresh`）；详见 [`docs/TODO.terminal-mouse-pkg.md`](./docs/TODO.terminal-mouse-pkg.md)、[`docs/TODO.ansi-and-tui-ecosystem.md`](./docs/TODO.ansi-and-tui-ecosystem.md)、[`docs/TODO.fresh-tui-pkg.md`](./docs/TODO.fresh-tui-pkg.md)。
- [x] **竖向 Pipe「均分 ↔ 追加」自适应布局（议题 A）**：`fillMinLength` 第 17 个可继承 trait（默认 `"33%"`，`null`=始终均分）、`defaultLength`/`fillMinLength` 同轴继承、纵向默认 `"fill"`、整份冻结 geometry、`equalizePipe` 命令、DOM/TUI 表单与 Equalize UI、Core/DOM/E2E 验证；详见 [`docs/TODO.vertical-fill-split.md`](./docs/TODO.vertical-fill-split.md)（仅可选 Phase 2 `fr` 权重保持开放）。

## 专题/后续（开放）

- [ ] **跨运行时 P2P 插件与 Modding 架构（议题 B）——超出 `@niri-layout/*` 范围**：通用 P2P 插件系统已抽离为独立 sibling 仓库 [`../tenon-js`](../tenon-js)（包名 `tenon-js`），不在 `niri-layout-js` 内实现；本文档保留为设计参考：[`docs/TODO.p2p-plugin-system.md`](./docs/TODO.p2p-plugin-system.md)。
- [ ] **`polyterm-js` 后续增强**（独立仓库 [`../polyterm-js`](../polyterm-js)）：npm 发布、Kitty 协议响应探测（`CSI ?u`/DA）、Fresh 上游虚拟缓冲拖拽/悬停钩子；见 [`docs/TODO.terminal-mouse-pkg.md`](./docs/TODO.terminal-mouse-pkg.md)、[`docs/TODO.ansi-and-tui-ecosystem.md`](./docs/TODO.ansi-and-tui-ecosystem.md)、[`docs/TODO.fresh-tui-pkg.md`](./docs/TODO.fresh-tui-pkg.md)。

## 发布与集成（开放）

- [ ] **M8 发布窗口**：五个发布包（core/dom/i18n/shell/tui；DOM shell/CodeMirror 与 TUI ansi/shell 作为子路径；`polyterm-js` 在独立仓库 [`../polyterm-js`](../polyterm-js) 单独发布）`bun run build` 产物（ESM + d.ts + sourcemap）已可生成，包元数据/条件 exports 已就绪；待决定版本与发布时机后执行 `npm publish`。发布前复核 `files`/`exports`/`LICENSE`/README 安装命令与 `packages/demo/dist-fresh` 不随发布。
- [ ] **打包产物验收**：在独立消费者工程（非 workspace TS 源码别名）验证 `dist` 导入、i18n locales 随包发布、Vite 生产构建与 `@niri-layout/dom/codemirror` 动态 import chunk。
- [ ] **Svelte 消费仓后续**：真实 Svelte 5 集成已验证（见 [`docs/svelte-integration.md`](./docs/svelte-integration.md)），现有 API 足够，无需新增公开 API；如出现第二个消费仓再评估可选的官方适配包，并在真实内容 >500 pane 下补性能实测。
- [ ] **Fresh 插件后续（`polyterm-js/fresh`，独立仓库 [`../polyterm-js`](../polyterm-js)）**：评估多窗口/多缓冲并行会话与独立 handlerPrefix、Fresh 主题 token 自动跟随、插件打包体积优化（当前 IIFE 约 1.33 MB，未启用 minify）与 npm/独立插件分发流程；当前冒烟覆盖真实 `fresh 0.5.13` 命令/渲染/点击输入边界。

## v0.2 后续候选（未开始 / 按需）

- [ ] **Token / 主题**：`@niri-layout/dom/shell` 直接消费 core 语义 token（进一步删除 demo local fallback）；demo token 种子化与中性色 hue `none` 清理。
- [ ] **无限画布/窗口图层后续**：camera zoom 与屏幕/世界坐标换算（当前 pan-only 无 zoom）；窗口图层边界约束/吸附与多窗口平铺布局；图层多选、混合模式与画布内直接拖动 canvas layer 定位（当前 canvas layer 只由新层自动排布/命令定位，窗口层只支持标题条 pointer 拖动与 `e/s/se` 缩放）。
- [ ] **可访问性深化**：settings 树披露按钮 `aria-controls`；单栏 roving 方向键/type-ahead；主窗口与 PiP 多实例 ARIA 自动化快照；更多键盘 drop 替代路径。
- [ ] **窗口图层/弹窗后续**：窗口层键盘移动/缩放与更丰富窗口菜单/布局；多显示器命名 workArea UI（宿主能力）；按需接入宿主 `onRequestPopout`；任务栏/分组 tabs/窗口级吸附评估。刷新/导入不保留停靠 origin，窗口/停靠落活动 live 层根；跨轴停靠时 CSS 长度 token 原值当前无法写回（仅数值 crossSize 可还原）。
- [ ] **JS shell 后续**：ShellState turns/history 视图、Up/Down 草稿历史、Alt+Enter 插入换行、窄容器查询、live 输出播报；评估何时不把 shell 控件挂进 titleSlot（宿主自定义标题布局）。
- [ ] **拖拽/手势增强**：Native HTML5 拖拽后端支持 pop-out carrier → 主布局的 origin move；Pointer 在独立 window/document 之间仍无法检测跨窗 drop 落点（pointer capture 绑定源文档、`elementFromPoint` 只能查当前文档），跨窗 drop 定位/复制依赖 Native DnD；但独立弹窗（window/tab/PiP）内 pointer 拖出触发 `onDragOut` 时按归位主布局处理（原槽位或 active pane 前方，非跨窗定位）；其它跨窗/跨布局 drop 仍为分支 copy 导入；常规（非 Mod+）从窗格内容区起拖；拖出 PiP 失败时的可配置 fallback；跟踪 Chromium issue 363930156 修复后评估移动 Chromium 默认是否切回 native；触屏/触控笔真机回归；Mod+ trackpad/滚轮阈值细化与已打开 PiP 修饰键热同步（当前 PiP 新打开读取、已打开实例需重开）。
- [ ] **跨窗传输**：未来可用 penpal 等替换 `BroadcastChannel`/同 realm 传输层，保持命令批次 + 单层快照 + dock 请求协议不变；其它跨窗口 move/移动语义与多窗口同步审计。
- [ ] **打印/视口**：页眉页脚/分页策略与复杂内容（canvas/iframe/CodeMirror）打印保真；视口缩放/transform 下拖拽与命中坐标适配；全页 popover 与宿主滚动容器的更多组合验证。
- [ ] **性能**：2000-pane 实况 profile（特别在 code-graph 真实内容下）；渲染入口懒加载建议；不预做虚拟化/重型重写。
- [ ] **文档**：维护 `UX.md` 与 `docs/architecture.md` 与当前行为同步。

## 已知边界（暂不做）

- 不做跨源 pop-out、OS 合成器/多显示器系统级窗口管理、多鼠标 multiseat 网页多焦点、图布局算法；内置窗口图层只用 `LayoutDoc.layers` + `Layer.window`，不再提供独立窗口文档/包，也不依赖第三方窗口管理器。窗口/停靠 runtime origin 不跨刷新/导入持久化（停靠落活动 live 层根）。
- Native popout→主布局 move 的 undo 会恢复 detached carrier 分支，但不自动重建已关闭的 popup 窗口/surface record（隐藏孤儿 carrier 直到 reload/redo）；Pointer 跨窗无共享 drop target，无法检测跨窗 drop 落点（跨窗 drop 定位/复制依赖 Native DnD），但独立弹窗内 pointer 拖出可经 `onDockRequest` 归位主布局（原槽位或 active pane 前方）。
- 不在 core/dom 中引入 DOM 框架或第三方拖拽/动画/状态库；CodeMirror 仅保留在可选 `@niri-layout/dom/codemirror` 子路径。
- 不提供旧 schema 迁移/兼容别名；`repair()` 仅按当前 schema 容错重建。
- 不做全量虚拟化：2000 pane 目标 60fps，优先 profile 后再决定。
