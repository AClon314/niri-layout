# TODO / Roadmap

> 已完成里程碑已清理（保留在 git 历史与 `docs/architecture.md` 的行为说明中）。当前版本保持 **`0.1.0`**，尚未执行 npm publish。

## 发布与集成（开放）

- [ ] **M7 Svelte / code-graph 接入**：在消费仓（graph-ui-svelte）中验证 Svelte 5 封装、`mountLayout` 生命周期、registry/pane hooks、JSON 导入导出（含 preferences）、主题/密度与 `inputPriority` 配置；按需补最小使用示例与性能实测（>500 pane）。
- [ ] **M8 发布窗口**：五包 `bun run build` 产物（ESM + d.ts + sourcemap）已可生成，包元数据/条件 exports 已就绪；待决定版本与发布时机后执行 `npm publish`（当前明确不发布）。发布前复核 `files`/`exports`/`LICENSE`/README 安装命令。
- [ ] **打包产物验收**：在独立消费者工程（非 workspace TS 源码别名）验证 `dist` 导入、i18n locales 随包发布、Vite 生产构建与 `shell-codemirror` 动态 import chunk。

## v0.2 后续候选（未开始 / 按需）

- [ ] **Token / 主题**：`shell-web` 直接消费 core 语义 token（进一步删除 demo local fallback）；demo token 种子化与中性色 hue `none` 清理。
- [ ] **可访问性深化**：settings 树披露按钮 `aria-controls`；单栏 roving 方向键/type-ahead；主窗口与 PiP 多实例 ARIA 自动化快照；更多键盘 drop 替代路径。
- [ ] **Phase 2 浮动窗口**：建议新增可选包 `@niri-layout/floating`（纯入口 `FloatingDoc`/几何/命令，独立 `/dom` 入口原生指针控制器），状态不进入 `LayoutDoc`。候选库审计（2026-12 快照）：`@surdeddd/wmkit`（裸 `wmkit` 不存在；MIT/0.15.0，headless 状态机+DOM 控制器，但 single-maintainer/0.x、独立 undo/focus/keymap，仅作为参考或后续可选 adapter）、`deskpane`（DOM 自持/注入样式/无 headless/小社区，拒绝）、`@donneko/window-system`（alpha、iframe-only、极小社区，拒绝）、`dockview`/`dockview-core`（成熟但 docking workbench，非自由浮窗 WM，~90–110KB gzip 且接管 DOM/主题，仅产品转向停靠 IDE 时考虑）；`interact.js` 仅在触控/吸附成为瓶颈时评估。最小自研模型约 700–1200 LOC（栈/移动/8向缩放/焦点/z/minimize/maximize），单步 undo 由宿主组合撤销，popout 复用现有 `Layer.detached`/BroadcastChannel 协议；具体门禁见本次调研结论。
- [ ] **JS shell 后续**：ShellState turns/history 视图、Up/Down 草稿历史、Alt+Enter 插入换行、窄容器查询、live 输出播报；评估何时不把 shell 控件挂进 titleSlot（宿主自定义标题布局）。
- [ ] **拖拽/手势增强**：拖出布局默认 PiP 失败时的可配置 fallback（当前落回布局内默认行为）；触屏/触控笔真机回归；更多鼠标按键/修饰键手势评估。
- [ ] **性能**：2000-pane 实况 profile（特别在 code-graph 真实内容下）；渲染入口懒加载建议；不预做虚拟化/重型重写。
- [ ] **文档/示例**：补充 Svelte 集成示例与偏好导出格式说明；维护 `UX.md` 调研记录。

## 已知边界（暂不做）

- 不做跨源 pop-out、通用窗口管理器/浮动窗口位置管理、多鼠标 multiseat 网页多焦点、图布局算法。
- 不在 core/dom 中引入 DOM 框架或第三方拖拽/动画/状态库；CodeMirror 仅保留在可选 `shell-codemirror` 包。
- 不提供旧 schema 迁移/兼容别名；`repair()` 仅按当前 schema 容错重建。
- 不做全量虚拟化：2000 pane 目标 60fps，优先 profile 后再决定。
