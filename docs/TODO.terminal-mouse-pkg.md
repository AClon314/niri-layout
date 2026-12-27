# TODO: 通用跨运行时终端鼠标与输入事件 npm 包

> 状态：调研与设计定稿（未开包）  
> 目标运行时：QuickJS（含 Fresh 编辑器沙箱）、Node.js、Bun、Browser、Web Worker  
> 关联现状：[`packages/tui/src/ansi/input.ts`](../packages/tui/src/ansi/input.ts)（~622 行，零 Node 依赖）、[`packages/tui/src/ansi/terminal.ts`](../packages/tui/src/ansi/terminal.ts)（~273 行）

---

## 1. 背景与判断结论

**结论：值得独立成一个极简、零依赖、可 Tree-Shaking 的通用终端输入 / SGR 鼠标协议 npm 包。**

### 生态空白（本机与 npm 实查）

| 现有方案 | 鼠标追踪能力 | 为什么无法覆盖本场景 |
| --- | --- | --- |
| `@earendil-works/pi-tui`（1.11 / 1.12） | `TuiAltScreen` + `stdin-buffer.js` 支持 SGR 1006 / X10 | 强绑定 `engines.node >= 22.19`；`stdin-buffer.js` 直接 `import "events"`；**无 `exports` subpath map**，入口 barrel 直接拉入 `node:fs`、`node:child_process`、`marked` 与原生 C/ObjC prebuilds，**完全无法在 QuickJS / Browser 运行** |
| `@opentui/core` | Zig 原生核心 + Yoga 布局 + 完整指针事件 | 整套重型原生渲染+布局框架（Zig FFI），无法进 QuickJS 沙箱 |
| `terminal-kit` / `blessed` / `neo-blessed` | SGR 鼠标事件流 | Node 专属、包体庞大、不支持 tree-shaking；`blessed` 维护停滞 |
| `ink` | 无原生鼠标追踪 / 拖拽 | 仍需手写 `process.stdin` ANSI 解析 |

因此，市场上缺少一个 **纯 ES Module、零依赖、不绑定渲染框架、同时支持 QuickJS 与 Node.js、并可通过 subpath exports 精准 tree-shaking** 的终端鼠标与输入协议包。

---

## 2. 推荐包结构与 Tree-Shaking 边界

建议设置 `"type": "module"`、`"sideEffects": false`，通过 `exports` 子路径严格隔离纯协议层与运行时驱动层：

```json
{
  "sideEffects": false,
  "exports": {
    ".": "./dist/parser.js",
    "./parser": "./dist/parser.js",
    "./gestures": "./dist/gestures.js",
    "./node": "./dist/node.js",
    "./fresh": "./dist/fresh.js"
  }
}
```

### 子路径职责

1. **`.` / `./parser`（纯协议层，~350–500 行，100% QuickJS / Browser / Worker / Node / Bun 通用）**
   - 零 `node:*`、零 `process`、零 `Buffer`、零 `window`/`document`、零全局计时器（`setTimeout`/`setInterval`）；
   - 流式跨分片输入解析器 `createAnsiInputParser()`（`feed(chunk)` / `flush()` / `reset()` / `pending`），彻底避免 TCP/PTY 分片截断转义序列；
   - **鼠标协议**：SGR 1006 扩展鼠标（`CSI < Cb;Cx;Cy M|m`，含 Shift/Alt/Ctrl 修饰键、左/中/右/滚轮上下左右、motion/drag 位）、X10 传统鼠标回退（`CSI M cb cx cy`）；
   - **键盘与控制序列**：CSI-u（Kitty 键盘协议基础形式）、xterm `modifyOtherKeys`、SS3 / 方向键 / 功能键、括号粘贴（`?2004h/l`）、Focus In/Out（`?1004h/l`）、安全跳过 OSC/DCS/APC；
   - **控制码常量**：`ENABLE_MOUSE_SGR`（`?1000h?1002h?1003h?1006h`）、`ENABLE_MOUSE_BUTTON_MOTION`（面向 `tmux`/`zellij` 降噪）、`DISABLE_MOUSE_SGR`、`ENTER_ALT_SCREEN`、`LEAVE_ALT_SCREEN`、`BEGIN_SYNC_OUTPUT`（`?2026h`）、`END_SYNC_OUTPUT`（`?2026l`）。

2. **`./gestures`（可选纯手势状态机，QuickJS 友好）**
   - 通过依赖注入 `now: () => number`（不调 `Date.now()` / `setTimeout`），将原始 `down / move / up / wheel` 归一化为：
     - `click` / `doubleClick`（可配置间隔）；
     - `dragStart` / `dragMove` / `dragEnd` / `dragCancel`（支持起拖阈值与 Esc 取消）；
     - 能力分级适配器（`pointer: "none" | "click" | "full"`），便于无拖拽宿主（如 Fresh 0.5.13）自动退化为两步 Pick → Drop。

3. **`./node`（Node.js / Bun 专属 TTY 驱动，QuickJS 打包时完全 Tree-Shake）**
   - 薄封装 `stdin.setRawMode`、UTF-8 编码、DECSET 鼠标开关启停、`SIGWINCH` 尺寸监听、进程异常退出/信号时自动还原终端模式；
   - 支持检测 `TMUX` / `ZELLIJ` 环境变量自动降级为 button-motion 模式，避免高频 hover 噪声；
   - 支持注入自定义 `AnsiInputLike` / `AnsiOutputLike` 流，方便 `@microsoft/tui-test` 或单元测试。

4. **`./fresh`（可选 Fresh 编辑器输入桥）**
   - 纯函数把 Fresh `mouse_click`（含 UTF-8 字节列 → 显示列转换）、`mouse_scroll`、`mouse_move` 与模式快捷键归一化为同一套 `PointerEvent` / `KeyEvent`。

---

## 3. 从本仓剥离的改造清单

目前 [`packages/tui/src/ansi/input.ts`](../packages/tui/src/ansi/input.ts) 与 [`terminal.ts`](../packages/tui/src/ansi/terminal.ts) 几乎已具备独立形态，仅存在**类型层面**的间接耦合：

- [ ] 将 `TuiKeyEvent` / `TuiPointerEvent` / `TuiTextEvent` / `TuiMouseButton` / `TuiModifiers` 独立为不引用 `@niri-layout/core` 或 `@niri-layout/i18n` 的本地结构类型；
- [ ] 从 `packages/tui/src/ansi/input.ts` 抽离出纯 `./parser` 与 `./gestures`；
- [ ] 从 `packages/tui/src/ansi/terminal.ts` 抽离出 `./node`，并增加 `tmux`/`zellij` 鼠标降级选项与可选 Kitty 键盘协议协商（`\x1b[>7u`）；
- [ ] 建立双运行时自动化测试：
  - Bun / Node 单元测试（流式任意字节切分 fuzz 测试、SGR 1006 / X10 / CSI-u）；
  - QuickJS / 裸 `new Function` 零全局沙箱测试 + 打包体积与 tree-shaking 断言（仅引 `./parser` 不含任何 `node:*` 引用）；
  - `@microsoft/tui-test` 真 PTY 鼠标点击/拖拽/滚轮集成测试。

---

## 4. 开放决策

1. **包命名与归属**：归入 `@niri-layout/*` scope（如 `@niri-layout/term-input`），还是作为完全独立开源包（如 `term-pointer` / `ansi-mouse`）由本仓依赖？
2. **与 `TODO.fresh-tui-pkg.md` 的合并粒度**：是否与 `CellGrid` / `TuiFrame` 放在同一基础包的不同 subpath 下，还是拆成「输入协议包」与「帧渲染基元包」两个独立包？
