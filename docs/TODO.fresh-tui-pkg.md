# TODO: Fresh TUI 宿主适配独立 npm 包规划

> 状态：架构可行性验证完成（未拆包）  
> 现状基础：[`packages/fresh/src/`](../packages/fresh/src/)（5 文件共 ~1,372 行，已通过真实 `fresh 0.5.13` PTY E2E 验证）  
> 潜在复用方：`niri-layout` Fresh 插件、`graph-ui-svelte`（`code-graph`）Fresh 插件，及任意基于 Fresh 虚拟缓冲构建复杂界面的插件

---

## 1. 现状耦合审计（为什么几乎零成本即可独立）

实查 [`packages/fresh/src/`](../packages/fresh/src/)：

| 文件 | 行数 | 职责 | 外部耦合 |
| --- | ---: | --- | --- |
| `types.ts` | 239 | Fresh 运行时结构类型、虚拟缓冲与会话句柄类型 | 仅 `type`-only 引用 `@niri-layout/tui` 5 个结构类型 |
| `frame.ts` | 115 | `tuiFrameToFreshEntries`、`utf8ByteOffsetToDisplayCol`（CJK 精确对齐） | 仅值引用 `@niri-layout/tui` 的 `charDisplayWidth` 与 `mixRgb` |
| `input.ts` | 565 | `freshKeySpec`（逻辑键→Fresh 0.5.13 紧凑和弦如 `A-s`/`C-S-Enter`）、鼠标点击/滚轮翻译、默认模式绑定 | 仅 `type`-only 引用 |
| `mount.ts` | 409 | `mountTuiInFresh`（虚拟缓冲创建、内容推送、`defineMode`、`on` 监听、resize/close 清理） | 仅 `type`-only 引用 |
| `index.ts` | 44 | 公共出口 | 无 |

关键事实：
- **零 `@niri-layout/core` 运行时依赖**（`package.json` 中的 `peerDependencies` 仅为历史声明）；
- **零 Node / DOM / 计时器 / 第三方运行时依赖**，天然适配 QuickJS 与单文件 IIFE 构建；
- 唯一依赖的两个纯函数（`charDisplayWidth`、`mixRgb`）与 5 个事件/帧结构类型完全通用，与布局业务零关系。

---

## 2. 推荐的双层独立包蓝图

若将来决定对外发布或供 `code-graph` 等多个 Fresh 插件共用，建议拆成两层通用包（均 `sideEffects: false`、QuickJS/Node/Browser 通用）：

### 层 1：通用终端网格与输入基元（例如 `term-cell` / `tui-primitives`）
- `CellGrid` + 脏行 `TuiFrame`（`TuiStyledRun` / `TuiRgb` / `TuiStyle`）；
- CJK / Emoji 显示宽度（`charDisplayWidth`、`stringDisplayWidth`、`truncateDisplay`）；
- OKLCH ↔ sRGB 与混色（`oklchToRgb`、`mixRgb`、`rgbToAnsi256`）；
- 纯 ANSI 渲染（`frameToAnsi`）与跨运行时流式输入/SGR 鼠标解析（见 [`TODO.terminal-mouse-pkg.md`](./TODO.terminal-mouse-pkg.md)）。

### 层 2：Fresh 编辑器虚拟缓冲宿主层（例如 `fresh-tui`）
- **仅依赖层 1 的类型与 2 个纯函数**（或直接内联成完全零依赖单包）；
- 核心能力：
  - `tuiFrameToFreshEntries(frame)`：将结构化 `TuiFrame` 转为 Fresh `TextPropertyEntry[]`（RGB 色彩、加粗/反显/下划线、OSC 8 链接、dim 回退）；
  - `utf8ByteOffsetToDisplayCol(line, byteCol)`：精确解决 Fresh `mouse_click.buffer_col` 为 UTF-8 字节偏移导致的 CJK / 盒线点击错位问题；
  - `freshKeySpec(spec)`：自动将逻辑快捷键转为 Fresh 0.5.13 `defineMode` 接受的紧凑语法（`A-s`、`C-S-Enter`、`C-Space` 等），并对归一化后的绑定去重；
  - `mountTuiInFresh(editor, app, options)`：统一托管 `createVirtualBuffer`、`setVirtualBufferContent`、`defineMode`、`mouse_click`/`mouse_scroll`/`buffer_closed` 事件绑定、视口同步与销毁清理；
  - 可选附带 `@microsoft/tui-test` 的 Fresh 隔离 XDG PTY 测试脚手架（参考 [`packages/demo/e2e-tui/freshHarness.ts`](../packages/demo/e2e-tui/freshHarness.ts)）。

---

## 3. Fresh 0.5.13 运行时边界与上游诉求清单

基于对 `/home/n/.config/fresh/types/fresh.d.ts` 与真机 `fresh 0.5.13` 实测：

### 已确认的真实边界
- **鼠标钩子仅 3 个**：`mouse_click`（含 `buffer_id`/`buffer_row`/`buffer_col[byte]`/`button`/`modifiers`）、`mouse_scroll`（`buffer_id`/`delta`/`col`/`row`）、全局 `mouse_move`（无 `buffer_id`/按键/修饰键）。
- **无原始拖拽钩子**：没有 `mouse_down` / `mouse_up` / `mouse_drag`（拖拽目前仅存在于 Fresh 宿主 Widget 运行时的 `Tree`/`Board` widget）。因此基于虚拟缓冲的 TUI 插件必须采用 `pointer: "click"` 分级策略（点击 + 两步 Pick→Drop + 滚轮 + 快捷键）。
- **底层 TTY 鼠标能力**：Fresh（Rust）在终端通过 `fresh-input-parser` + `crossterm` 开启 DECSET `1000/1002/1003/1006`，在裸 Linux TTY 额外集成 **GPM（`libgpm`）**；但这层拖拽事件当前未透传给虚拟缓冲插件。

### 后续演进与上游评估 TODO
- [ ] **解耦 `packages/fresh` 对 `@niri-layout/core` 的 `peerDependencies` 声明**，并消除对 `@niri-layout/tui` 的值依赖（或提取共享基元层）；
- [ ] **验证 `mouse_move` 悬停高亮**：结合 `getViewport()` / split 偏移，将全局 `mouse_move` 映射为虚拟缓冲内可选 hover 反馈；
- [ ] **多缓冲 / 多会话隔离**：验证同一 Fresh 实例下并行打开多个插件虚拟缓冲时的 `handlerPrefix` 隔离与 `buffer_closed` 回收；
- [ ] **Fresh 主题跟随与产物体积优化**：读取 Fresh 活动主题自动切换 day/night/warm；为 `fresh:build` 评估 `--minify` 与体积分析（当前未压缩 IIFE ~1.26 MB）；
- [ ] **向 Fresh 上游评估/提议的能力**（用于未来突破 Tier 0 / click-only 限制）：
  1. 虚拟缓冲级 `mouse_down` / `mouse_drag` / `mouse_up` 钩子；
  2. 插件间上下文隔离模型说明与跨插件消息通道；
  3. 可信宿主原生权限/确认 prompt API（供 [`TODO.p2p-plugin-system.md`](./TODO.p2p-plugin-system.md) 使用）。
