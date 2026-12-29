# TODO: Fresh TUI 宿主适配（已并入 `../polyterm-js` 的 `polyterm-js/fresh`）

> 状态：**已落地并抽离**。独立上游仓库 [`polyterm-js`](../../polyterm-js/)（sibling repo `../polyterm-js`）已创建（零 `@niri-layout/*` 与第三方运行时依赖；3 运行时核心 Browser/xterm.js、Node/Bun、QuickJS + 隔离适配子路径 `./node`、`./xterm`、`./fresh`）；原 `@niri-layout/fresh` 已移除并并入 `polyterm-js/fresh`（`../../polyterm-js/src/adapters/fresh/`），demo Fresh 插件从 `polyterm-js/fresh` 导入。  
> 潜在复用方：`niri-layout` Fresh 插件、`graph-ui-svelte`（`code-graph`）Fresh 插件，及任意基于 Fresh 虚拟缓冲构建复杂界面的插件

---

## 1. 已落地结构

- 基元核心 `.`：`CellGrid` + 脏行 `TuiFrame`、CJK/Emoji 宽度、OKLCH↔sRGB/混色、`blitGrid`；
- `./ansi` / `./input` / `./gestures` / `./image`：纯 ANSI 渲染、跨运行时流式输入/SGR 鼠标解析、手势状态机、Kitty/Sixel/half-block 图像；
- 隔离适配：`./node`（TTY 驱动）、`./xterm`（xterm.js）、`./fresh`（Fresh 虚拟缓冲宿主层）；
- `polyterm-js/fresh` 能力：`tuiFrameToFreshEntries`（RGB/加粗/反显/下划线/OSC 8/dim/换行）、`utf8ByteOffsetToDisplayCol`（CJK 字节列→显示列）、`freshKeySpec`（逻辑快捷键→Fresh 0.5.13 紧凑 `A-`/`C-`/`S-`/`M-` 语法 + 去重）、`mountTuiInFresh`（`createVirtualBuffer`、`setVirtualBufferContent`、`defineMode`、`mouse_click`/`mouse_scroll`/`resize`/`buffer_closed`、视口同步与销毁清理）、`translateFreshMouseClick/Scroll`。
- 零 `@niri-layout/core` / `@niri-layout/tui` 依赖；纯类型与纯函数自洽，QuickJS/IIFE 友好；测试覆盖在 `../polyterm-js/test/{adapters,sandbox}.test.ts`，demo 插件测试在 `packages/demo/test/freshDemo.test.ts`，真实 Fresh PTY 在 `packages/demo/e2e-tui/fresh.e2e.test.ts`。

---

## 2. Fresh 0.5.13 运行时边界

基于对 `/home/n/.config/fresh/types/fresh.d.ts` 与真机 `fresh 0.5.13` 实测：

### 已确认的真实边界
- **鼠标钩子仅 3 个**：`mouse_click`（含 `buffer_id`/`buffer_row`/`buffer_col[byte]`/`button`/`modifiers`）、`mouse_scroll`（`buffer_id`/`delta`/`col`/`row`）、全局 `mouse_move`（无 `buffer_id`/按键/修饰键）。
- **无原始拖拽钩子**：没有 `mouse_down` / `mouse_up` / `mouse_drag`（拖拽目前仅存在于 Fresh 宿主 Widget 运行时的 `Tree`/`Board` widget）。因此基于虚拟缓冲的 TUI 插件必须采用 `pointer: "click"` 分级策略（点击 + 两步 Pick→Drop + 滚轮 + 快捷键）。
- **底层 TTY 鼠标能力**：Fresh（Rust）在终端通过 `fresh-input-parser` + `crossterm` 开启 DECSET `1000/1002/1003/1006`，在裸 Linux TTY 额外集成 **GPM（`libgpm`）**；但这层拖拽事件当前未透传给虚拟缓冲插件。

### 后续增强与上游评估 TODO（开放）
- [x] **抽离 `polyterm-js` 为独立 git repo（`../polyterm-js`）**；待 npm 发布流程；
- [ ] **Kitty 键盘协议响应探测/主动协商**（`CSI ?u` / DA 探针与回退）；
- [ ] **向 Fresh 上游提议虚拟缓冲级 `mouse_down` / `mouse_move` / `mouse_drag` / `mouse_up` 钩子**（突破 Tier 0 / click-only 限制）；
- [ ] **上游能力提案**：插件间上下文隔离模型与跨插件消息通道；可信宿主原生权限/确认 prompt API；
- [ ] **验证 `mouse_move` 悬停高亮**、多缓冲/多会话 `handlerPrefix` 隔离、Fresh 主题自动跟随与 `fresh:build` 体积优化（当前未压缩 IIFE ~1.33 MB）。
