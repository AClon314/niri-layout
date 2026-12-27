# TODO: 终端 ANSI 机制选型与 TUI 生态评估

> 状态：实查与架构评估定稿  
> 调研对象：本机 `@earendil-works/pi-tui@1.11.0 / 1.12.0`、`@opentui/core`、`terminal-kit`、`blessed`、`ink`、`@microsoft/tui-test@0.1.1`  
> 关联目录：[`packages/tui/src/`](../packages/tui/src/)

---

## 1. 核心结论

**`@niri-layout/tui` 的底层 ANSI 机制继续坚持「零依赖自研」，不引入 `pi-tui` 或其他重型 TUI 框架作为主包 `dependency` / `peerDependency`。**

### 核心理由

1. **运行时硬边界不可妥协**：
   - `@niri-layout/tui` 主入口必须同时运行在 **Browser、Node.js、Bun、Web Worker 与 Fresh 编辑器 QuickJS 沙箱**（零 `node:*`、`process`、`Buffer`、`window`/`document`、全局计时器）。
   - 实查本机 `@earendil-works/pi-tui@1.11.0` 与 `1.12.0`：
     - `engines.node: ">=22.19.0"`，**没有 `exports` subpath map**（消费者只能引整个 `dist/index.js`）；
     - 内部直接依赖 `node:fs`、`node:path`、`node:os`、`node:child_process`、`node:crypto`、`node:perf_hooks`、`"events"`、`process.stdin/stdout`，运行时依赖 `get-east-asian-width`、`marked`、`marked-cjk-friendly`，并附带 `native/` C/ObjC 剪贴板预编译二进制；
     - 任何形式的直接依赖都会瞬间破坏 QuickJS / Fresh / 浏览器兼容。
2. **渲染抽象不匹配**：
   - `pi-tui` 面向行式组件树（`TuiMainScreen` 行级 diff + `TuiAltScreen` 全屏视口），小鼠标能力仅绑定在 `TuiAltScreen` 内部；
   - `niri-layout` 的核心是二维 `CellGrid` + 脏行 `TuiFrame`（styled runs），**同一套渲染输出必须同时无痛驱动 ANSI 终端与 Fresh 虚拟缓冲（`TextPropertyEntry[]`）**，且布局几何唯一来源是 `@niri-layout/core` 的 `computeGeometry`。
3. **自研成本已被严格控制在极小体量**：
   - 实测本仓现有 ANSI/帧基元总计不到 1,800 行纯 TS，零外部依赖，且已通过独立 PTY 与 Fresh 0.5.13 实机 E2E 验证：
     - [`packages/tui/src/ansi/render.ts`](../packages/tui/src/ansi/render.ts)：188 行（同步输出 `?2026h/l`、脏行最小 SGR diff、truecolor/256 色、OSC 8 超链接）
     - [`packages/tui/src/ansi/input.ts`](../packages/tui/src/ansi/input.ts)：622 行（纯流式跨分片解析、SGR 1006 + X10 鼠标、CSI-u / SS3 / 括号粘贴）
     - [`packages/tui/src/ansi/terminal.ts`](../packages/tui/src/ansi/terminal.ts)：273 行（可选 TTY 流驱动）
     - [`packages/tui/src/frame.ts`](../packages/tui/src/frame.ts)（447 行）+ [`width.ts`](../packages/tui/src/width.ts)（523 行）+ [`theme.ts`](../packages/tui/src/theme.ts)（421 行）
   - 真正「费劲」的部分并非 ANSI 转义解析，而是强耦合于 `niri-layout` 几何模型的交互状态机（分栏 push/split、十字架缩放、窗口拖动、画布平移、嵌入式 Settings `LayoutDoc`），任何外部 TUI 库都无法代劳。

---

## 2. 主流 npm 终端库横向对比

| 库 | 核心定位 | 优缺点与适配评估 |
| --- | --- | --- |
| **`@earendil-works/pi-tui`** | Node >=22 AI 终端应用框架 | 键盘协议（Kitty + `modifyOtherKeys`）、同步输出、字素宽度缓存很成熟；但无 subpath、重 Node/native 依赖，**只适合借鉴算法，不适合直接依赖** |
| **`@opentui/core`** | Zig 原生核心 + Yoga 布局 + TS/React/Solid | 性能强、自带 DOM-like 指针模型；但 Zig FFI + Yoga 布局与 `core/computeGeometry` 及 QuickJS 沙箱双冲突 |
| **`terminal-kit`** | Node 过程式终端工具箱 | 成熟、支持 SGR 鼠标流；但 Node 专属、体积大、手势/拖拽仍需自写 |
| **`blessed` / `neo-blessed`** | 经典伪 DOM 终端控件库 | 维护停滞、TS 类型弱、Node 专属 |
| **`ink`** | React 终端渲染器 | 生态好但无原生鼠标追踪与拖拽支持 |
| **`@microsoft/tui-test@0.1.1`** | **原生 PTY 终端 E2E 测试框架（devDependency）** | **已采纳！** 提供 Playwright 风格 locator、真鼠标点击/拖拽/滚轮与 PNG/SVG 真终端截图，已用于 `e2e:tui` 与 `e2e:fresh` |

---

## 3. 值得从 `pi-tui` 借鉴的后续增强项（TODO）

以下能力按需用零依赖纯 TS 吸收到 [`packages/tui/src/`](../packages/tui/src/)，不引入外部重依赖：

- [ ] **Kitty 键盘协议完整协商与解析**（参考 `pi-tui/dist/terminal.js` & `keys.js`）：
  - 在 `ansi/terminal.ts` 增加可选 `\x1b[>7u` + `\x1b[?u` + DA 探针协商及 `modifyOtherKeys`（`\x1b[>4;2m` / `\x1b[>4;0m`）回退，解决 `Alt+Shift+*`、`Ctrl+Shift+Enter` 在不同终端下歧义问题；
  - 在 `ansi/input.ts` 补齐 Kitty shifted/base-layout 键与 `press/repeat/release` 事件位。
- [ ] **终端复用器鼠标降噪**（参考 `pi-tui/dist/tui-alt-screen.js`）：
  - 在 `tmux` / `zellij` / `screen` 环境下默认启用 button-motion（`?1002h`）替代 any-motion（`?1003h`），降低无按键移动带来的重绘与带宽开销。
- [ ] **字素宽度快路径 + 缓存**（参考 `pi-tui/dist/utils.js`）：
  - 对 [`packages/tui/src/width.ts`](../packages/tui/src/width.ts) 为纯 ASCII 与高频字素引入定长 LRU/Map 缓存；在宿主提供 `Intl.Segmenter` 时按能力检测可选启用，无 `Intl.Segmenter` 的精简 QuickJS 仍自动回退纯表查找。
- [ ] **Node-only 可选后端原则**：若未来需要原生剪贴板、终端图像协议（Kitty Graphics / Sixel）或 Windows VT 原生增强，只以独立 subpath + `optional peerDependencies` 挂载，严禁污染 `@niri-layout/tui` 主入口。
