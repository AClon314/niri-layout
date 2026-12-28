# TODO: 竖向 Pipe「均分 ↔ 追加」自适应布局（议题 A）

> 状态：**已实现（Plan 2 Revised）**：`fillMinLength`（第 17 个可继承 Pipe trait，默认 `"33%"`，`null` = 始终均分）、`defaultLength`/`fillMinLength` 同轴继承、纵向默认 `defaultLength: "fill"`、整份冻结几何求解、`equalizePipe` 命令、DOM/TUI 表单与 Equalize UI、Core/DOM/E2E 测试均已完成。仅可选 Phase 2（`fr` 权重）保持开放。  
> 关联代码：[`packages/core/src/doc.ts`](../packages/core/src/doc.ts)、[`packages/core/src/geometry.ts`](../packages/core/src/geometry.ts)、[`packages/core/src/commands.ts`](../packages/core/src/commands.ts)
---

## 1. 问题定义

- 原行为（已改为 `defaultLength: "fill"` + `fillMinLength: "33%"`）：`niri-layout` 的竖向 Pipe（`flowAxis: "y"`）曾默认 `defaultLength: "fit"`，Join 新 Pane 时按内容高度追加并滚动，不缩放已有子项；
- Rust `niri` 的竖向列不可滚动，Join 时将列内窗口直接均分高度；
- 期望兼容两者优点：小屏/常规屏在 2–3 个子项时优先**均分**占满列高（尊重子项自身 `minHeight`），当子项继续增多（如 ≥4 个）导致单个窗格过矮时，平滑转为**追加并滚动**——且不写死 2/3/4。

---

## 2. 核心架构判定

### 2.1 必须在「布局时（`computeGeometry`）」求解，绝不在 Join 命令时改写尺寸

| 对比维度 | Join 时改写已有子项 `size` | 布局时解析（`fill` + 软下限） |
| --- | --- | --- |
| 纯函数边界 | `applyCommand` 拿不到视口高度 `innerHeight`，**架构上根本无法正确计算** | `computeGeometry` 是唯一几何来源，完全自洽 |
| 移除回退（4→3） | 必须反向还原，原值已丢失 | 自动恢复 3 等分 |
| 视口 / 窗口缩放 | 已写入 px 立即失真 | 实时自适应重新计算 |
| Undo 历史 | 每次 Join 都附带污染所有兄弟节点尺寸 | 仅 1 条插入命令 |
| DOM / TUI / Fresh 一致性 | 需在多端重复逻辑 | 四端天然完全一致 |

### 2.2 方案 1（子项数量 `x`）vs 方案 2（最小平分长度，默认 `33%`）对抗结论

**胜出：方案 2（修正版）**——它在数学上**严格覆盖方案 1**，同时补齐了方案 1 缺失的屏幕尺寸响应能力：

- **方案 1（数量 `x`）的硬伤**：无法感知 13 寸笔记本 vs 竖屏 4K 的物理差异；引入孤立的整数 trait 打破了现有 `LengthValue` 体系；`x = 0` 与 `defaultLength: "fit"` 语义重复；且未定义超限后每个子项应取多大。
- **方案 2（长度阈值）的三大优势**：
  1. 传百分比（`33%`）时即等价于「每屏固定 3 个」（完全覆盖方案 1）；
  2. 传像素（`180px` / `240px`）时随屏幕高度自动计算能放几个（真正解决「看得清」的物理约束）；
  3. 完全复用现有 `LengthValue` 校验、解析、序列化与 datalist 表单控件。
- **不需要新建 `joinMode: "append" | "split"` 枚举**：`resizeMode` 是拖拽交互策略，而「均分还是追加」本来就由 `defaultLength`（`"fill"` vs `"fit"` / `"50%"`）表达，只需新增**一个**软下限 trait，避免双字段冲突。

---

## 3. 修正后的精确算法规格

### 3.1 修正草稿中的 3 个关键陷阱
1. **避免 `gap` 打穿 `33%`**：直接比较 `(H - 2g) / 3 < 0.33 * H` 会导致 `H=900, g=8` 时 3 个子项（294.7px < 297px）就误判为超限！必须按**整槽位**解释百分比：`L = p · (H + g) - g`。
2. **超限后禁止切回 `fit`，改用「整份对齐冻结」**：
   - 切回 `fit` 会导致 4 个短 pane 总高反而骤缩出大块留白，且高度随数量非单调跳变；
   - 直接按 `L` 硬排（如 `180px` 排 5 个 = `932px` vs 视口 `900px`）会产生难看的 32px 微滚动条；
   - **正解**：计算当前可用空间 `A` 恰好能完整放下的整份数 `k`，每个 `fill` 子项锁定为恰好满屏 `k` 等分，第 `k+1` 个起追加并滚动——**从 `k` 变到 `k+1` 时，前 `k` 个子项高度 0px 抖动！**
3. **不打破同名继承约定**：不要让「留空」去继承兄弟字段 `minLength`。全仓统一规则：**省略 = 继承父 Pipe 的 `fillMinLength`，`null` = 无软下限（始终均分 `∞`）**；而 `minLength` 作为硬下限通过 `max(L, minLength, pane.minHeight)` 自然参与兜底。

### 3.2 类型与解析公式

```ts
// 第 17 个可继承 Pipe trait（与 minLength / maxLength 对称）
export type FillMinLength = MinLength; // CSS length: % | px | cq* | v*
export const DEFAULT_FILL_MIN_LENGTH: FillMinLength | null = "33%";

interface Pipe {
  // 省略 = 继承；null = 始终均分（无软下限）；字符串 = 显式软下限（仅作用于 fill 子项）
  fillMinLength?: FillMinLength | null;
}
```

- **轴默认值联动**：`flowAxis: "x"` 保持 `defaultLength = "50%"`（追加列）；`flowAxis: "y"` 的轴默认 `defaultLength` 从 `"fit"` 升级为 `"fill"`（列内自动均分，超限无缝转追加）。
- **几何求解（`geometry.ts` 的 `fill` 分支）**：
  - 记 `A` 为所有 `fill` 子项可用的总长度（含它们之间的 `(F - 1)g`），`F` 为 `fill` 子项数，`g` 为 `gap`，`H` 为 `pipe.inner` 沿流轴长度：
  1. 解析软下限 `L`：若为百分比 `p`，`L = p · (H + g) - g`；其它单位复用 `resolveMaxLengthPx`。
  2. 生效下限 `Lₑ = max(L, resolvedMinLengthPx, nodeMinPx)`。
  3. 均分份额 `share = (A - (F - 1)g) / F`。若 `share >= Lₑ - 0.5`，所有 `fill` 子项取 `share`（无溢出）。
  4. 否则计算整份数 `k = clamp(floor((A + g) / (Lₑ + g) + 1e-6), 1, F)`：
     - 百分比模式下 `k = floor(1 / p)`，严格与 `H`、`g` 无关（`33%` → 3 个，`25%` → 4 个，`50%` → 2 个）；
     - 若 `A < Lₑ`（固定子项已占满），每个 `fill` 子项取 `Lₑ`；否则每个 `fill` 子项取 `(A - (k - 1)g) / k`，超出部分滚动。
  5. `fillMinLength === null` 时退化为现有无软下限逻辑（仅受 `minLength` / `minPaneHeight` 约束，等价于 `∞`）。

---

## 4. UI 与交互草案

- **位置**：扁平 Pipe 偏好表单中紧跟在「默认尺寸（`defaultLength`）」下方；
- **控件**：文本框 + datalist，预设 `50%`、`33%`、`25%`、`20%`、`240px`、`180px` + 显式「无（始终均分）」复位项（复用 `maxLength` 的 `null` 交互）；
- **动态 Placeholder**：实时换算 `k`，如 `继承：33%（≈每屏 3 个）` / `Inherit: 33% (≈3 visible)`；
- **可用态提示**：当解析后的 `defaultLength !== "fill"` 时置灰提示「仅对均分（`fill`）子项生效」；
- **文案**：
  - 中文：`均分下限` — 「均分子项先等分可用长度；每份将小于此值时保持现有份额，新子项追加并滚动。百分比按“每屏 N 个”计算（33% ≈ 3 个），px 随屏幕自适应。留空为继承，“无”为始终均分。」
  - 英文：`Fill min length` — "Fill children share space equally; once a share would drop below this, existing shares freeze and new children append and scroll. % means 'N per screen' (33% ≈ 3), px adapts to screen size. Empty = inherit, None = always split."

---

## 5. 实施状态

已完成：
- [x] Core：`PIPE_TRAIT_KEYS`（16→17）、`resolvePipeTraits`、同轴继承（`resolveInheritedDefaultLength`/`resolveInheritedFillMinLength`）、`validate`/`repair`/`branch.ts`、`geometry.ts` fill 整份冻结求解与 `estimateFillVisibleCount`、竖向默认 `defaultLength: "fill"`、`equalizePipe` 命令，以及跨轴 wrap/group 不把水平 size 误写为垂直高度；
- [x] DOM / TUI / i18n：`fillMinLength` 文本 + datalist、动态 `≈k` placeholder、None/继承/复位与仅 fill 生效提示、Equalize 重置均分按钮与冲突/非法校验；
- [x] 测试：`packages/core/test/vertical-fill-split.test.ts`（含 fast-check property：`N≤k` 不溢出、`k→k+1` 前 `k` 项尺寸严格不变、百分比 `k=floor(1/p)`）、DOM/TUI 单元与 Playwright `unified-ux.spec.ts` E2E。

## 6. 后续可选（开放）

- [ ] **Phase 2：`fr` 权重尺寸**（如 `"2fr"` / `"1fr"`），让 splitter 缩放改写比例权重而非固定 px，实现视口自适应按比例分摊；当前一期仍保留手动 px 并支持 `equalizePipe` 一键重置均分。
