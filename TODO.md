# TODO / Roadmap

> 当前版本保持 **`0.1.0`**，尚未执行 npm publish。已完成项不堆积。

## 发布与集成（开放）

- [ ] **M8 发布窗口**：六包 `bun run build` 产物（ESM + d.ts + sourcemap）已可生成，包元数据/条件 exports 已就绪；待决定版本与发布时机后执行 `npm publish`。发布前复核 `files`/`exports`/`LICENSE`/README 安装命令。
- [ ] **打包产物验收**：在独立消费者工程（非 workspace TS 源码别名）验证 `dist` 导入、i18n locales 随包发布、Vite 生产构建与 `shell-codemirror` 动态 import chunk。
- [ ] **Svelte 消费仓后续**：真实 Svelte 5 集成已验证（见 [`docs/svelte-integration.md`](./docs/svelte-integration.md)），现有 API 足够，无需新增公开 API；如出现第二个消费仓再评估可选的官方适配包，并在真实内容 >500 pane 下补性能实测。

## v0.2 后续候选（未开始 / 按需）

- [ ] **Token / 主题**：`shell-web` 直接消费 core 语义 token（进一步删除 demo local fallback）；demo token 种子化与中性色 hue `none` 清理。
- [ ] **可访问性深化**：settings 树披露按钮 `aria-controls`；单栏 roving 方向键/type-ahead；主窗口与 PiP 多实例 ARIA 自动化快照；更多键盘 drop 替代路径。
- [ ] **浮窗后续**：多显示器命名 workArea UI；按需接入 `onRequestPopout`；任务栏/分组 tabs/窗口级吸附布局评估；多工作区与吸附布局。刷新/导入不保留停靠 origin，停靠落活动 live 层根；跨轴停靠时 CSS 长度 token 原值当前无法写回（仅数值 crossSize 可还原）。
- [ ] **JS shell 后续**：ShellState turns/history 视图、Up/Down 草稿历史、Alt+Enter 插入换行、窄容器查询、live 输出播报；评估何时不把 shell 控件挂进 titleSlot（宿主自定义标题布局）。
- [ ] **拖拽/手势增强**：拖出布局默认 PiP 失败时的可配置 fallback（当前落回布局内默认行为）；触屏/触控笔真机回归；更多鼠标按键/修饰键手势评估。
- [ ] **性能**：2000-pane 实况 profile（特别在 code-graph 真实内容下）；渲染入口懒加载建议；不预做虚拟化/重型重写。
- [ ] **文档**：补充偏好导出格式说明；维护 `UX.md` 与 `docs/architecture.md` 现状。

## 已知边界（暂不做）

- 不做跨源 pop-out、OS 合成器/多显示器系统级窗口管理、多鼠标 multiseat 网页多焦点、图布局算法；经典浮动窗口由可选 `@niri-layout/floating` 提供基础能力，不依赖第三方窗口管理器。浮窗停靠 origin 不跨刷新/导入持久化。
- 不在 core/dom 中引入 DOM 框架或第三方拖拽/动画/状态库；CodeMirror 仅保留在可选 `shell-codemirror` 包。
- 不提供旧 schema 迁移/兼容别名；`repair()` 仅按当前 schema 容错重建。
- 不做全量虚拟化：2000 pane 目标 60fps，优先 profile 后再决定。
