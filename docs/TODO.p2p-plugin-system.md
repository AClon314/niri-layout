# TODO: 跨运行时 P2P 插件与 Modding 架构（议题 B）

> 状态：多 Agent 红蓝对抗研讨完成，**超出 `@niri-layout/*` 范围**：通用跨运行时 P2P 插件/Modding 系统规划为独立上游包/仓库，不在 `niri-layout-js` 内实现（本仓仅在需要时提供消费侧集成；目标首批联动：`niri-layout` ↔ `gpen-js`）。  
> 目标运行时：Browser、Node.js / Bun、QuickJS（含 Fresh 编辑器）  
> 参考体系：`dsh-cordis`（*A Programming Paradigm for Spatiotemporal Composability*, arXiv:2608.25512）、Minecraft Fabric（Mixin vs Fabric API Events）、VS Code Extension Host、Figma（QuickJS-Wasm + iframe）、MetaMask Snaps（SES + iframe/Worker）、Endo / CapTP（OCap）
---

## 1. 六条核心架构判断

1. **业务 P2P 对称，但信任根不可能对称**：任意插件 A/B 可双向注册互为宿主，但要保证「未经同意不能控制、且无法绕过同意」，必须存在一个不属于任何插件的中立**信任根（Trust Root / 宿主代理）**，独占身份背书与可信同意 UI（只做机制，不做业务）。
2. **同 Realm 下的 `globalThis` + `alert()` 防绕过不成立**：只要不受信任代码进入同一 JS Realm，先加载者或拿到任意共享原型即可通过改写 `window.confirm`/`Function.prototype`/`Promise`、伪造事件或 Node `vm` 逃逸全面击穿防线。真正有效的反绕过只有两路：① 加载任何插件前用 SES `lockdown()` 加固 Realm（且**绝不暴露 DOM 元素**）；② 将插件放进独立执行域（不透明源 iframe / Worker / 子进程 / 独立 QuickJS `JSRuntime`）。
3. **一套协议覆盖三层安全等级（Tier 0 / 1 / 2）**：只要协议守住「参数纯 JSON、跨 peer 调用一律异步、token 为不透明句柄、撤销以双锚租约为单位」，上层插件代码无需修改，换传输层与信任根即可跨层升级。
4. **过程式（Mixin / Monkey-Patch）淘汰出核心**：依赖共享可变堆与可变控制流，与 SES 冻结、Worker/iframe、QuickJS 多上下文均不兼容，且**权限不可判定**。`niri-layout` 与 `gpen-js` 均为自有代码，核心坚持**函数式数据管线 + 能力插槽 + 异步效果平面**。
5. **生命周期采用 Cordis 时空可组合性 + 跨 Peer 双锚租约（Lease）**：树内遵循 Cordis `Scope` + LIFO 可逆副作用栈；树间通过挂在双方 `Scope` 上的双锚 `Lease` + 可撤销转发器 + `generation` 代际号彻底消灭热重载泄漏环与幽灵消息。
6. **破解 Tier 2 同步不可跨进程「不可能三角」**：远端插件不注册跨进程同步回调，改为提交 **JSON 声明式规则（`RuleTap`）**，或后期向拥有者侧本地沙箱（Compartment / QuickJS-wasm）投递受限燃料的代码。

---

## 2. 各运行时安全与隔离能力矩阵

| 能力 \ 运行时 | Browser 同 Realm | Browser + SES | Browser 不透明源 iframe / Worker | Browser quickjs-emscripten | Node/Bun 同进程 | Node `worker_threads` | Node 子进程 + `--permission`/OS 沙箱 | QuickJS 多 `JSContext` | QuickJS 多 `JSRuntime` |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| 内置对象隔离 | ✗ | ✓ 冻结共享 | ✓ | ✓ | ✗ | ✓ | ✓ | ✓ | ✓ |
| 环境权限隔离（fs/net/DOM） | ✗ | ✓（不授 DOM） | iframe ✓ / 同源 Worker ✗ | ✓ | ✗ | ✗ | ✓（Bun 用 OS 沙箱） | ✓ | ✓ |
| 可用性（死循环/OOM 终止） | ✗ | ✗ | ✓ `terminate` | ✓ 中断+内存上限 | ✗ | ✓ | ✓ | ✗（按 Runtime 计） | ✓ |
| 真实身份来源 | 自报 | 宿主命名 | `MessageEvent.origin` / 扩展 ID | 宿主分配 | 自报 | 创建者分配 | 创建者分配 | 宿主分配 | 宿主分配 |
| 可信同意 UI | ✗ | ✗（DOM 未冻结） | 宿主顶层 `<dialog>` ✓ | 宿主 ✓ | ✗ | 主线程 ✓ | 父进程 ✓ | 依赖宿主 | 依赖宿主 |

> **关键坑**：
> - **SES 的 DOM 漏口**：交出任意 `HTMLElement` 即经 `ownerDocument.defaultView` 交出整个 `window`（MetaMask Snaps 因此叠加 SES + iframe/Worker）。
> - **Figma 经验**：从 Realms shim 转向 **quickjs-emscripten 跑逻辑 + 不透明源 iframe 跑 UI**——QuickJS 既是 Fresh 宿主，也能兼作浏览器端同步可中断 Tier 2 沙箱。
> - **同意 UI 防连点劫持**：必须落在请求方脚本不可达的域（宿主顶层 `<dialog>.showModal()` / 扩展 popup / 宿主终端按键），弹出后 ~500ms 屏蔽点击、默认焦点落在「拒绝」。
> - **Fresh 运行时（需实测）**：若多插件共享同一 `JSContext` 且无原生 prompt，则 Fresh 内插件间最高仅达 Tier 0。

---

## 3. 三层威胁模型与统一协议映射

| 维度 | Tier 0：协作同 Realm | Tier 1：SES 加固 Realm | Tier 2：真执行域隔离 |
| --- | --- | --- | --- |
| 定位 | 自家插件协作（防意外耦合/泄漏，不防恶意） | 第三方纯逻辑插件（无 DOM） | 第三方全功能插件（不透明 iframe / 子进程 / 多 Runtime） |
| 发现与传输 | `globalThis[Symbol.for("niri.peer-bus/v1")]` 不可写/不可配置（**开发期强制 JSON 克隆**） | 宿主在 `lockdown()` 前注入 broker endowment | `MessageChannel` / IPC / 宿主桥（不走全局） |
| Token | 冻结对象 + WeakMap | 不可伪造对象能力引用 | **每连接独立 c-list 整数句柄**（CapTP，跨连接泄露无效） |
| 身份与同意 | `self-declared`（UI 标「未验证」） | `host-assigned` | `origin-verified` / 宿主分配 + 真实 `TrustedPrompt`（双 UI 场景用 6 位 SAS 核对码） |

---

## 4. 三平面混合 Modding 架构（面向 `niri-layout` ↔ `gpen-js`）

```text
             ┌──────── Data Plane（同步 · 纯函数 · 确定性）────────┐
propose(cmds, origin) → [guard] → [rewrite] → [default] → [audit 只读]
                      → commandTouches 命令防火墙(授权范围)
                      → validate → applyCommands → commit
             └─────────────────────────────────────────────────────┘
                    │ committed{version, cmds, origin}（异步扇出）
   ┌─ Surface Plane（能力插槽）─┐         ┌── Effect Plane（异步）──┐
   paneType / iframe pane /               I/O、持久化、网络；
   settings tab / TUI 子矩形              产出新 propose（带 origin & 深度上限）
   按运行时选择 surface 适配器             无锁、可由 DisposeSignal 取消
```

- **保持 `applyCommand` 纯净**：管线装在 dispatch 包装层，不污染 core reducer；
- **命令防火墙 `commandTouches(doc, cmd)`**：放进 `@niri-layout/core`，数学级判定每条命令触及的 `{ nodes, layers, global }`，未知命令默认拒绝；
- **相位 + 拓扑排序**（借鉴 Fabric API Events）：`guard`（可 `veto` 短路）、`rewrite`（改写数据）、`default`、`audit`（只观察不可改）；注册期对 `before`/`after` 拓扑排序，有环直接报错；
- **确定性镜像复制**：远端 `gpen` peer 引入零依赖 `@niri-layout/core`，订阅命令流本地重放镜像 doc，配合版本校验和避免 2000-pane 全量快照传输；
- **安全注意序列（SAS）**：`inputExclusive` 逃生键（`Ctrl+Shift+Enter`）与 `--layout-exclusive-color` 永久归信任根独占，任何插件不得覆盖。

---

## 5. 最小核心接口与包规划

- 上述包规划属于**独立上游仓库**（非本仓 `niri-layout-js` 内包）：计划提供零依赖、QuickJS 友好的 peer 核心（`scope`、`pipeline`、`broker`、`wire`、`transport-loopback`、`transport-port`、`rules`）；
- 宿主适配在独立上游仓库通过隔离 subpath 提供（DOM/TUI/Fresh）；本仓仅保留可选消费侧接线，不内建通用 P2P 插件框架；
- 核心原语：
  - `Scope`（`fork` / `own` / `defer` / LIFO 级联 / `live → disposing → disposed`）+ 零依赖 `DisposeSignal`；
  - `Lease<Api>`（双锚租约 + 全异步 `Remote<Api>` + `generation` 代际防重放）；
  - `Peer`（`provide(decl, factory, gate)`、`request(owner, want)`、`watch(match, fn)` Cordis 式响应式激活）；
  - `HookPipeline<T, Ctx>`（`tap` 本地同步 + `tapRule` Tier 2 声明式 JSON 规则）；
  - `WireMessage`（严格解析器，复用 [`branch.ts`](../packages/core/src/branch.ts) 的防原型污染与字节/深度上限策略）。

### 首批 `niri-layout` ↔ `gpen-js` 能力目录
- `niri` 提供：`niri.layout.read@1`、`niri.geometry.read@1`（按帧节流增量）、`niri.layout.dispatch@1`（受 `commandTouches` 防火墙约束）、`niri.paneType@1`、`niri.command.hook@1`、`niri.keymap.action@1`、`niri.input.exclusive@1`；
- `gpen` 提供：`gpen.overlay@1`（按 pane anchor 挂标注层）、`gpen.document@1`（按 anchor 读写 `gpen-protocol` 笔画）、`gpen.tool@1`（笔工具状态）。

---

## 6. 分阶段演进路线（TODO）

- [ ] **P0 安全基线清理（约 1 天）**
  - 移除 [`packages/shell/src/runner.ts`](../packages/shell/src/runner.ts) 的可写全局 `globalThis.__niriShellBridge`，改为 options 注入；
  - 为 Native DnD `origin` MIME 增加单次 session nonce；
  - 在 [`docs/architecture.md`](./architecture.md) 明确 `BroadcastChannel` 仅做结构校验的边界与三层威胁模型。
- [ ] **P1 Tier 0 最小可用 + `gpen-js` 双向打通（1–2 周）**
  - 实现 `@niri-layout/peer`（`Scope`、`Lease`、`Broker`、回环传输并**开发期强制 JSON 克隆**、`HookPipeline`）；
  - 在 `@niri-layout/core` 新增 `commandTouches(doc, cmd)` + fast-check 属性测试（断言 touches 之外节点不变）；
  - 实现 `@niri-layout/dom/peer` 与 `gpen-js` embed 双向注册/自动注销，热重载 100 次零泄漏（`FinalizationRegistry` 测试断言），同套测试跑通 Bun 与 Fresh IIFE 沙箱。
- [ ] **P2 Tier 2 浏览器真隔离（2–3 周）**
  - `MessagePort` 传输 + 每连接独立 c-list 句柄表；
  - `gpen-js` 作为不透明源 `iframe` pane 运行；宿主顶层 `<dialog>` 实现 `TrustedPrompt`（500ms 防连点 + 扩展场景 SAS 配对）；
  - 落地声明式 `RuleTap` 与根设置宿主 tab「Permissions」授权撤销页；
  - Playwright 红队回归（验证自动点击、篡改 `confirm`、越权 dispatch、iframe 移除自动撤销全部被拦截）。
- [ ] **P3 按需演进**
  - 评估 SES 与 CodeMirror/Svelte 兼容性（仅用于无 DOM 纯逻辑插件）；
  - 评估 QuickJS-wasm 本地沙箱代码投递 tap、跨 peer 复合 undo 事务；
  - 决策 `gpen` 笔画数据归属：**旁挂文档（paneId 外键，P1 推荐）** vs 给 `LayoutDoc` 增加 `Pane.ext`；
  - 许可边界注意：让 wire 协议落在 Apache-2.0 许可部分（兼容 `gpen-protocol` 与 `gpen` 双许可）。
