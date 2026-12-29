# TODO: 通用跨运行时终端鼠标与输入事件 npm 包

> 状态：**已落地并抽离**为独立上游仓库 [`polyterm-js`](../../polyterm-js/)（sibling repo `../polyterm-js`，无 scope 包名 `polyterm-js`）（`polyterm-js`：`.` / `./ansi` / `./image` / `./input` / `./gestures` / `./node` / `./xterm` / `./fresh`；零 `@niri-layout/*` 与第三方运行时依赖；3 运行时核心 Browser/xterm.js、Node/Bun、QuickJS + 隔离适配子路径）。`@niri-layout/tui` 与 `@niri-layout/demo` 已改为通过 `"polyterm-js": "link:polyterm-js"` 依赖并转发 `polyterm-js`（在 `../polyterm-js` 运行一次 `bun link`；本仓 `tsconfig.base.json` 的 `customConditions: ["source"]` 与 `fresh:build` 的 `--conditions=source` 命中其 `"source"` export condition，直接消费 `../polyterm-js/src/*.ts`，无需预构建 `dist/`），`@niri-layout/fresh` 已移除并并入 `polyterm-js/fresh`。  
> 目标运行时：QuickJS（含 Fresh 编辑器沙箱）、Node.js、Bun、Browser、Web Worker  
> 关联现状：[`polyterm-js/src/input/index.ts`](../../polyterm-js/src/input/index.ts)、[`polyterm-js/src/adapters/node.ts`](../../polyterm-js/src/adapters/node.ts)、[`polyterm-js/src/adapters/xterm.ts`](../../polyterm-js/src/adapters/xterm.ts)、[`../../polyterm-js/src/adapters/fresh/index.ts`](../../polyterm-js/src/adapters/fresh/index.ts)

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

## 2. 落地包结构与 Tree-Shaking 边界

最终包 [`polyterm-js`](../../polyterm-js/) 使用 `"type": "module"`、`"sideEffects": false`，通过 `exports` 严格隔离纯协议层与运行时适配层：

```json
{
  "sideEffects": false,
  "exports": {
    ".": "./dist/index.js",
    "./ansi": "./dist/ansi/index.js",
    "./image": "./dist/image/index.js",
    "./input": "./dist/input/index.js",
    "./gestures": "./dist/gestures/index.js",
    "./node": "./dist/adapters/node.js",
    "./xterm": "./dist/adapters/xterm.js",
    "./fresh": "./dist/adapters/fresh/index.js"
  }
}
```

### 子路径职责

1. **`.`（纯基元层，QuickJS / Browser / Worker / Node / Bun 通用）**：Unicode 宽度（ASCII 快路径 + 有界缓存 + 可选 `Intl.Segmenter`）、OKLCH/RGB 颜色、`CellGrid` / 脏行 `TuiFrame` / `blitGrid` 与泛型事件/能力类型。
2. **`./ansi` + `./input`（纯 ANSI/输入协议）**：`frameToAnsi` 最小 SGR diff/truecolor/OSC 8/同步输出；流式跨分片输入解析（SGR 1006 + X10 鼠标、CSI-u/Kitty/modifyOtherKeys、SS3/tilde、括号粘贴、focus、安全跳过 OSC/DCS/APC）；协议常量。
3. **`./gestures`**：注入 `now` 时钟的指针手势引擎（click/double-click/drag/capability gating）。
4. **`./image`**：纯 base64、Kitty Graphics、Sixel、Unicode half-block 渲染。
5. **`./node`（隔离 TTY 驱动）**：注入/环境流、raw mode、DECSET 鼠标/Kitty/paste/focus 开关、`tmux`/`zellij`/`screen` 自动降级 button-motion、`SIGWINCH`/resize。
6. **`./xterm` / `./fresh`（隔离宿主适配）**：`mountInXterm`；`mountTuiInFresh` 及 Fresh 帧/输入翻译纯函数（UTF-8 字节列→显示列、`freshKeySpec` 等）。

---

## 3. 已完成的剥离与落地

- [x] 独立零依赖、无 scope 类型与纯协议层（`width`/`color`/`frame`/`types` + `ansi`/`input`/`gestures`）
- [x] `./image`（纯 base64、Kitty Graphics、Sixel、Unicode half-block）
- [x] 隔离适配子路径：`./node`（TTY 驱动、tmux/zellij 鼠标降级、Kitty/paste/focus 开关）、`./xterm`（`mountInXterm`）、`./fresh`（`mountTuiInFresh`）
- [x] `@niri-layout/tui` 删除重复 ANSI/input/terminal/frame/width/theme 颜色实现，改为转发 `polyterm-js`；`@niri-layout/fresh` 移除
- [x] 自动化测试：Bun/Node 单元、QuickJS/裸 `new Function` 零全局沙箱与打包边界、`@microsoft/tui-test` 真 PTY E2E

## 4. 后续增强（开放）

- [x] 已将 `polyterm-js` 抽离为独立 git repo（`../polyterm-js`，`jj git init --colocate`）；待评估 npm 发布流程/版本策略
- [ ] Kitty 键盘协议响应探测（`CSI ?u` / DA 探针协商与回退）
- [ ] 向 Fresh 上游提议虚拟缓冲级 `mouse_down`/`mouse_move`/`mouse_drag`/`mouse_up` 钩子（突破 click-only）
