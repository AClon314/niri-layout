# TODO: 终端 ANSI 机制选型与 TUI 生态评估

> 状态：**已按评估落地并抽离**为独立上游仓库 [`polyterm-js`](../../polyterm-js/)（sibling repo `../polyterm-js`）（零 `@niri-layout/*` 与第三方运行时依赖；3 运行时核心 Browser/xterm.js、Node/Bun、QuickJS + 隔离适配子路径 `./node`、`./xterm`、`./fresh`）；`@niri-layout/tui` 依赖 `polyterm-js`（`"polyterm-js": "link:polyterm-js"`，在 `../polyterm-js` 运行一次 `bun link`；本仓 `tsconfig.base.json` 的 `customConditions: ["source"]` 与 `fresh:build` 的 `--conditions=source` 命中其 `"source"` export condition，直接消费 `../polyterm-js/src/*.ts`，无需预构建 `dist/`）并转发其宽度/颜色/网格/ANSI/input/node，`@niri-layout/fresh` 已移除并并入 `polyterm-js/fresh`。  
> 调研对象：本机 `@earendil-works/pi-tui@1.11.0 / 1.12.0`、`@opentui/core`、`terminal-kit`、`blessed`、`ink`、`@microsoft/tui-test@0.1.1`  
> 关联目录：[`polyterm-js/src/`](../../polyterm-js/src/)、[`packages/tui/src/`](../packages/tui/src/)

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
   - 这些 ANSI/帧基元现已抽取为无 scope 上游包 [`polyterm-js`](../../polyterm-js/)（零外部依赖、3 运行时核心 + 隔离适配子路径），并保留独立 PTY 与 Fresh 0.5.13 实机 E2E 验证：
     - [`polyterm-js/src/ansi/index.ts`](../../polyterm-js/src/ansi/index.ts)（同步输出 `?2026h/l`、脏行最小 SGR diff、truecolor/256 色、OSC 8 超链接）
     - [`polyterm-js/src/input/index.ts`](../../polyterm-js/src/input/index.ts)（流式跨分片解析、SGR 1006 + X10 鼠标、CSI-u / Kitty / modifyOtherKeys / SS3 / 括号粘贴 / focus）
     - [`polyterm-js/src/adapters/node.ts`](../../polyterm-js/src/adapters/node.ts) 与 [`xterm.ts`](../../polyterm-js/src/adapters/xterm.ts)（隔离 TTY / xterm.js 适配）
     - [`polyterm-js/src/frame.ts`](../../polyterm-js/src/frame.ts) / [`width.ts`](../../polyterm-js/src/width.ts) / [`color.ts`](../../polyterm-js/src/color.ts)（`@niri-layout/tui` 直接转发）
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

## 3. 已吸收与后续增强

已吸收到 `polyterm-js`（`@niri-layout/tui` 转发）：
- [x] Kitty 键盘协议解析（shifted/base-layout、press/repeat/release）与 `modifyOtherKeys`
- [x] 终端复用器鼠标降噪（`tmux`/`zellij`/`screen` 默认 button-motion）
- [x] 字素宽度 ASCII 快路径 + 有界 LRU 缓存 + 可选 `Intl.Segmenter`
- [x] 隔离适配子路径：`./node`、`./xterm`、`./fresh`；`./image`（Kitty Graphics/Sixel/half-block）

仍开放（按需）：
- [ ] Kitty 协议响应探测/主动协商（`CSI ?u` / DA 探针与回退）
- [ ] Node-only 可选原生增强（剪贴板、Windows VT 等），继续以独立 subpath + optional deps 隔离，严禁污染主入口
- [x] 已将 `polyterm-js` 抽离为独立 git repo（`../polyterm-js`）；待 npm 发布
