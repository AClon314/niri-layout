import type { FillMinLength, GapValue, LayoutCommand, LayoutDoc, NodeId, Pipe } from "@niri-layout/core";
import {
  DEFAULT_NEW_PANE_TYPE,
  defaultLengthForAxis,
  defaultPipeTraits,
  estimateFillVisibleCount,
  isRootPipe,
  resolveInheritedDefaultLength,
  resolveInheritedFillMinLength,
  resolveParentPipeTraits,
  resolvePipeTraits,
} from "@niri-layout/core";
import { el } from "./dom.ts";
import {
  selectDragBackendForEnvironment,
  selectPopoutForEnvironment,
} from "./dnd/environment.ts";
import { capturePointer } from "./gestures.ts";
import type { PaneTypeOption } from "./pane-types.ts";

export interface SettingsFieldsContext {
  doc(): LayoutDoc;
  t(key: string, params?: Record<string, string | number>): string;
  detectorState: Map<
    string,
    { samples: number[]; firstAt: number | null; pressedAt: number | null }
  >;
  paneTypes(): ReadonlyArray<PaneTypeOption>;
  gap: number;
  /** Optional resolved flow extent/gap for fill-placeholder ≈k hints. */
  fillEstimate?(pipeId: NodeId): { extent: number; gap: number } | null;
  onCommand(command: LayoutCommand): void;
  render(): void;
  /** Host preferences appended to the root flat form. */
  renderPreferences?: (slot: HTMLElement) => (() => void) | void;
}

export function renderPipeFieldsPane(
  ctx: SettingsFieldsContext,
  slot: HTMLElement,
  pipe: Pipe,
  recordId: NodeId,
): (() => void) | void {
  let preferencesCleanup: (() => void) | void = undefined;
  const traits = resolvePipeTraits(ctx.doc(), recordId);
  const rootPipe = isRootPipe(ctx.doc(), recordId);
  const parentTraits =
    resolveParentPipeTraits(ctx.doc(), recordId) ?? defaultPipeTraits(pipe.flowAxis);
  const inheritedDefaultLength = resolveInheritedDefaultLength(ctx.doc(), recordId);
  const inheritedFillMinLength = resolveInheritedFillMinLength(ctx.doc(), recordId);
  const unlimited = ctx.t("dom.settings.fields.unlimited");
  const inheritLabel = (value: string): string =>
    ctx.t("dom.settings.fields.inheritPlaceholder", { value });
  const traitToken = (value: string | null | undefined): string =>
    value === null || value === undefined ? unlimited : String(value);
  const formatGapValue = (value: GapValue | null | undefined): string => {
    if (value === null || value === undefined) return `${Math.round(ctx.gap)}px`;
    if (typeof value === "string") return value;
    return `${value}px`;
  };
  const form = el("form", {
    className: "nl-pipe-settings-form",
    attrs: { novalidate: "true", "data-settings-form": "pipe" },
  }) as HTMLFormElement;
  const idBase = `nl-pipe-field-${recordId}`;
  let seq = 0;
  const fieldRow = (
    key: string,
    labelText: string,
    control: HTMLInputElement | HTMLSelectElement,
    extra?: HTMLElement,
  ): HTMLElement => {
    seq += 1;
    const id = `${idBase}-${key}-${seq}`;
    control.id = id;
    control.classList.add("nl-pipe-settings-field-control");
    control.dataset.settingsField = key;
    if (!extra) {
      const label = el("label", {
        className: "nl-pipe-settings-field",
        attrs: { for: id },
      });
      label.append(
        el("span", { className: "nl-pipe-settings-field-label", text: labelText }),
        control,
      );
      return label;
    }
    const wrap = el("div", { className: "nl-pipe-settings-field" });
    wrap.appendChild(
      el("label", {
        className: "nl-pipe-settings-field-label",
        text: labelText,
        attrs: { for: id },
      }),
    );
    const row = el("div", { className: "nl-pipe-settings-field-row" });
    row.append(control, extra);
    wrap.appendChild(row);
    return wrap;
  };
  const textInput = (value: string, placeholder: string): HTMLInputElement => {
    const input = el("input", {
      className: "nl-pipe-settings-field-control",
      attrs: { type: "text", placeholder, spellcheck: "false", autocomplete: "off" },
    }) as HTMLInputElement;
    input.value = value;
    return input;
  };
  const appendRadioOptions = (
    group: HTMLElement,
    key: string,
    groupName: string,
    options: Array<[string, string]>,
    value: string,
    idOffset: number,
  ): void => {
    for (const [index, [optionValue, optionLabel]] of options.entries()) {
      const optionId = `${groupName}-${idOffset + index}`;
      const label = el("label", { className: "nl-pipe-settings-radio" });
      const input = el("input", {
        className: "nl-pipe-settings-radio-input",
        attrs: { type: "radio", name: groupName, value: optionValue, id: optionId },
      }) as HTMLInputElement;
      input.dataset.settingsField = key;
      input.checked = value === optionValue;
      label.append(input, el("span", { className: "nl-pipe-settings-radio-text", text: optionLabel }));
      group.appendChild(label);
    }
  };
  const radioRow = (
    key: string,
    labelText: string,
    options: Array<[string, string]>,
    value: string,
  ): HTMLElement => {
    seq += 1;
    const groupName = `${idBase}-${key}-${seq}`;
    const wrap = el("div", { className: "nl-pipe-settings-field" });
    wrap.appendChild(
      el("span", { className: "nl-pipe-settings-field-label", text: labelText }),
    );
    const group = el("div", {
      className: "nl-pipe-settings-radio-group",
      attrs: { role: "radiogroup", "aria-label": labelText },
    });
    appendRadioOptions(group, key, groupName, options, value, 0);
    wrap.appendChild(group);
    return wrap;
  };
  const radioRowsField = (
    key: string,
    labelText: string,
    rows: Array<{ row: string; options: Array<[string, string]> }>,
    value: string,
  ): HTMLElement => {
    seq += 1;
    const groupName = `${idBase}-${key}-${seq}`;
    const wrap = el("div", { className: "nl-pipe-settings-field" });
    wrap.appendChild(
      el("span", { className: "nl-pipe-settings-field-label", text: labelText }),
    );
    const group = el("div", {
      className: "nl-pipe-settings-radio-group nl-pipe-settings-pane-types",
      attrs: { role: "radiogroup", "aria-label": labelText },
    });
    let offset = 0;
    for (const { row, options } of rows) {
      if (options.length === 0) continue;
      const rowEl = el("div", {
        className: "nl-pipe-settings-radio-row",
        attrs: { "data-pane-type-row": row },
      });
      appendRadioOptions(rowEl, key, groupName, options, value, offset);
      offset += options.length;
      group.appendChild(rowEl);
    }
    wrap.appendChild(group);
    return wrap;
  };
  const createDurationDetector = (
    kind: "doubleClickInterval" | "longPressDuration",
    input: HTMLInputElement,
  ): HTMLButtonElement => {
    const stateKey = `${recordId}:${kind}`;
    const getState = (): { samples: number[]; firstAt: number | null; pressedAt: number | null } => {
      let state = ctx.detectorState.get(stateKey);
      if (!state) {
        state = { samples: [], firstAt: null, pressedAt: null };
        ctx.detectorState.set(stateKey, state);
      }
      return state;
    };
    const button = el("button", {
      className: "nl-settings-detector",
      attrs: {
        type: "button",
        "data-settings-detector": kind,
        "aria-label": ctx.t(`dom.settings.fields.detectors.${kind}.ariaLabel`),
        title: ctx.t(`dom.settings.fields.detectors.${kind}.title`),
      },
    }) as HTMLButtonElement;
    const label = el("span", {
      className: "nl-settings-detector-label",
      text: ctx.t(`dom.settings.fields.detectors.${kind}.label`),
    });
    const meta = el("span", { className: "nl-settings-detector-meta" });
    button.append(label, meta);
    const refreshDetector = (): void => {
      const state = getState();
      const average =
        state.samples.length > 0
          ? Math.round(state.samples.reduce((sum, value) => sum + value, 0) / state.samples.length)
          : null;
      meta.textContent =
        average !== null
          ? ctx.t(`dom.settings.fields.detectors.${kind}.sample`, {
              avg: average,
              count: state.samples.length,
            })
          : ctx.t(`dom.settings.fields.detectors.${kind}.hint`);
      button.classList.toggle("is-recorded", state.samples.length > 0);
    };
    const commitSample = (sample: number): void => {
      const state = getState();
      state.samples.push(sample);
      const average = Math.round(
        state.samples.reduce((sum, value) => sum + value, 0) / state.samples.length,
      );
      input.value = String(average);
      input.setCustomValidity("");
      refreshDetector();
      const command: LayoutCommand = {
        type: "setPipeTraits",
        pipeId: recordId,
        patches: [{ trait: kind, value: average }],
      };
      ctx.onCommand(command);
      ctx.render();
    };
    refreshDetector();
    if (kind === "doubleClickInterval") {
      button.addEventListener("pointerdown", (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        const state = getState();
        const now = performance.now();
        if (state.firstAt === null || now - state.firstAt > 5000) {
          state.firstAt = now;
          return;
        }
        const gap = now - state.firstAt;
        if (gap >= 10 && gap <= 5000) {
          state.firstAt = null;
          commitSample(gap);
        } else {
          state.firstAt = now;
        }
      });
    } else {
      button.addEventListener("pointerdown", (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        const state = getState();
        state.pressedAt = performance.now();
        capturePointer(button, event.pointerId);
      });
      const release = (event: PointerEvent): void => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        const state = getState();
        if (state.pressedAt === null) return;
        const duration = performance.now() - state.pressedAt;
        state.pressedAt = null;
        if (duration >= 10) commitSample(Math.round(duration));
      };
      button.addEventListener("pointerup", release);
      button.addEventListener("pointercancel", () => {
        getState().pressedAt = null;
      });
      button.addEventListener("contextmenu", (event) => event.preventDefault());
    }
    return button;
  };
  const inheritedOptions = (
    options: Array<[string, string]>,
    explicit: string | null | undefined,
    inheritedValue: string,
    computedValue: string,
  ): { options: Array<[string, string]>; value: string } => {
    if (rootPipe) {
      return {
        options,
        value:
          options.find(([value]) => value === computedValue)?.[0] ??
          options[0]?.[0] ??
          "",
      };
    }
    return {
      options: [["", inheritLabel(inheritedValue)], ...options],
      value: explicit === undefined ? "" : explicit === null ? (options[0]?.[0] ?? "") : explicit,
    };
  };

  form.appendChild(
    fieldRow("label", ctx.t("dom.settings.fields.label"), textInput(pipe.label ?? "", ctx.t("dom.settings.fields.labelPlaceholder"))),
  );
  form.appendChild(
    fieldRow("color", ctx.t("dom.settings.fields.color"), textInput(pipe.color ?? "", ctx.t("dom.settings.fields.colorPlaceholder"))),
  );
  form.appendChild(
    radioRow(
      "flowAxis",
      ctx.t("dom.settings.fields.flowAxis"),
      [
        ["x", ctx.t("dom.settings.fields.flowAxisX")],
        ["y", ctx.t("dom.settings.fields.flowAxisY")],
      ],
      pipe.flowAxis === "y" ? "y" : "x",
    ),
  );
  form.appendChild(
    el("p", {
      className: "nl-pipe-settings-note muted",
      text: ctx.t("dom.settings.fields.sections.identityNote"),
    }),
  );
  const flowLabel = (value: "scroll" | "tabs"): string =>
    ctx.t(`dom.settings.fields.flowOptions.${value}`);
  const flow = inheritedOptions(
    [
      ["scroll", flowLabel("scroll")],
      ["tabs", flowLabel("tabs")],
    ],
    pipe.flow,
    flowLabel(parentTraits.flow),
    traits.flow,
  );
  form.appendChild(
    radioRow("flow", ctx.t("dom.settings.fields.flow"), flow.options, flow.value),
  );
  const gapListId = `${idBase}-gap-list`;
  const gapInput = el("input", {
    className: "nl-pipe-settings-field-control",
    attrs: {
      type: "text",
      inputmode: "text",
      spellcheck: "false",
      autocomplete: "off",
      placeholder: rootPipe
        ? ctx.t("dom.settings.fields.gapPlaceholder", {
            gap: `${Math.round(ctx.gap)}px`,
          })
        : inheritLabel(formatGapValue(parentTraits.gap ?? ctx.gap)),
    },
  }) as HTMLInputElement;
  gapInput.setAttribute("list", gapListId);
  gapInput.value =
    pipe.gap === undefined || pipe.gap === null ? "" : String(pipe.gap);
  const gapWrap = fieldRow("gap", ctx.t("dom.settings.fields.gap"), gapInput);
  const gapList = document.createElement("datalist");
  gapList.id = gapListId;
  for (const value of ["var(--layout-gap)", "8px", "2cqmin", "12px"]) {
    const option = document.createElement("option");
    option.value = value;
    gapList.appendChild(option);
  }
  gapWrap.appendChild(gapList);
  form.appendChild(gapWrap);
  const autoCloseInput = el("input", {
    className: "nl-pipe-settings-check",
    attrs: { type: "checkbox" },
  }) as HTMLInputElement;
  autoCloseInput.dataset.settingsField = "autoCloseEmpty";
  autoCloseInput.checked = traits.autoCloseEmpty;
  const autoCloseWrap = el("div", {
    className: "nl-pipe-settings-field nl-pipe-settings-check-field",
  });
  const autoCloseLabel = el("label", {
    className: "nl-pipe-settings-check-row",
  });
  const autoCloseText = el("span", {
    className: "nl-pipe-settings-field-label",
    text: ctx.t("dom.settings.fields.autoCloseEmpty"),
  });
  autoCloseLabel.append(autoCloseInput, autoCloseText);
  autoCloseWrap.appendChild(autoCloseLabel);
  if (!rootPipe && pipe.autoCloseEmpty !== undefined) {
    const resetAutoClose = el("button", {
      className: "nl-pipe-settings-reset-trait",
      text: ctx.t("dom.settings.fields.autoCloseEmptyInherit"),
      attrs: {
        type: "button",
        "data-settings-reset-trait": "autoCloseEmpty",
        title: ctx.t("dom.settings.fields.autoCloseEmptyInheritTitle"),
      },
    }) as HTMLButtonElement;
    autoCloseWrap.appendChild(resetAutoClose);
  }
  form.appendChild(autoCloseWrap);
  const stripLabel = (position: "bottom" | "top" | "left" | "right"): string =>
    ctx.t(`dom.settings.stripPositions.${position}`);
  const stripOptions: Array<[string, string]> = (
    ["bottom", "top", "left", "right"] as const
  ).map((position) => [position, stripLabel(position)]);
  const strip = inheritedOptions(
    stripOptions,
    pipe.stripPosition,
    stripLabel(parentTraits.stripPosition),
    traits.stripPosition,
  );
  form.appendChild(
    radioRow(
      "stripPosition",
      ctx.t("dom.settings.fields.stripPosition"),
      strip.options,
      strip.value,
    ),
  );
  const maxLengthListId = `${idBase}-maxlength-list`;
  const maxLengthInput = textInput(
    (() => {
      if (rootPipe) {
        return pipe.maxLength === undefined
          ? (traits.maxLength ?? "")
          : pipe.maxLength === null
            ? ""
            : pipe.maxLength;
      }
      if (pipe.maxLength === undefined) return "";
      return pipe.maxLength === null ? "∞" : pipe.maxLength;
    })(),
    rootPipe
      ? ctx.t("dom.settings.fields.maxLengthPlaceholder")
      : inheritLabel(traitToken(parentTraits.maxLength)),
  );
  maxLengthInput.setAttribute("list", maxLengthListId);
  maxLengthInput.setAttribute("aria-label", ctx.t("dom.settings.fields.maxLength"));
  const maxLengthWrap = fieldRow("maxLength", ctx.t("dom.settings.fields.maxLength"), maxLengthInput);
  const datalist = document.createElement("datalist");
  datalist.id = maxLengthListId;
  for (const value of ["100%", "100cqmin", "100cqmax"]) {
    const option = document.createElement("option");
    option.value = value;
    datalist.appendChild(option);
  }
  maxLengthWrap.appendChild(datalist);
  form.appendChild(maxLengthWrap);
  const defaultLengthListId = `${idBase}-defaultlength-list`;
  const defaultLengthValue = rootPipe
    ? pipe.defaultLength === undefined || pipe.defaultLength === null
      ? traits.defaultLength
      : pipe.defaultLength
    : pipe.defaultLength === undefined
      ? ""
      : pipe.defaultLength === null
        ? defaultLengthForAxis(pipe.flowAxis)
        : pipe.defaultLength;
  const defaultLengthInput = textInput(
    defaultLengthValue,
    rootPipe
      ? ctx.t("dom.settings.fields.defaultLengthPlaceholder")
      : inheritLabel(inheritedDefaultLength),
  );
  defaultLengthInput.setAttribute("list", defaultLengthListId);
  defaultLengthInput.setAttribute("aria-label", ctx.t("dom.settings.fields.defaultLength"));
  const defaultLengthWrap = fieldRow(
    "defaultLength",
    ctx.t("dom.settings.fields.defaultLength"),
    defaultLengthInput,
  );
  const defaultLengthList = document.createElement("datalist");
  defaultLengthList.id = defaultLengthListId;
  for (const value of ["50%", "100%", "fit", "fill"]) {
    const option = document.createElement("option");
    option.value = value;
    defaultLengthList.appendChild(option);
  }
  defaultLengthWrap.appendChild(defaultLengthList);
  form.appendChild(defaultLengthWrap);
  const fillMinLengthListId = `${idBase}-fillminlength-list`;
  const fillMinLengthValue =
    pipe.fillMinLength === undefined
      ? rootPipe
        ? (traits.fillMinLength ?? "")
        : ""
      : pipe.fillMinLength === null
        ? "∞"
        : pipe.fillMinLength;
  const fillEstimateInfo = ctx.fillEstimate?.(recordId) ?? { extent: 0, gap: ctx.gap };
  const fillPlaceholderFor = (value: FillMinLength | null | undefined): string => {
    if (value === null) {
      return ctx.t(
        rootPipe
          ? "dom.settings.fields.fillMinLengthDefaultNone"
          : "dom.settings.fields.fillMinLengthInheritNone",
      );
    }
    const effective = value === undefined ? (traits.fillMinLength ?? "33%") : value;
    const count = estimateFillVisibleCount(
      effective,
      fillEstimateInfo.extent,
      fillEstimateInfo.gap,
    );
    if (count === null) {
      return rootPipe
        ? ctx.t("dom.settings.fields.fillMinLengthPlaceholder")
        : inheritLabel(String(effective));
    }
    return ctx.t(
      rootPipe
        ? "dom.settings.fields.fillMinLengthDefault"
        : "dom.settings.fields.fillMinLengthInherit",
      { value: String(effective), count },
    );
  };
  const fillMinLengthInput = textInput(
    fillMinLengthValue,
    rootPipe
      ? fillPlaceholderFor(traits.fillMinLength)
      : fillPlaceholderFor(inheritedFillMinLength),
  );
  fillMinLengthInput.setAttribute("list", fillMinLengthListId);
  fillMinLengthInput.setAttribute("aria-label", ctx.t("dom.settings.fields.fillMinLength"));
  fillMinLengthInput.setAttribute("title", ctx.t("dom.settings.fields.fillMinLengthDescription"));
  const fillNoneButton = el("button", {
    className: "nl-pipe-settings-reset-trait nl-pipe-settings-fill-none",
    text: ctx.t("dom.settings.fields.fillMinLengthNone"),
    attrs: {
      type: "button",
      "data-settings-action": "fillMinLengthNone",
      "data-settings-fill-none": "true",
      "data-no-drag": "true",
      "aria-pressed": traits.fillMinLength === null ? "true" : "false",
      title: ctx.t("dom.settings.fields.fillMinLengthDescription"),
    },
  }) as HTMLButtonElement;
  const fillMinLengthWrap = fieldRow(
    "fillMinLength",
    ctx.t("dom.settings.fields.fillMinLength"),
    fillMinLengthInput,
    fillNoneButton,
  );
  const fillMinLengthLabel = fillMinLengthWrap.querySelector<HTMLElement>(
    ".nl-pipe-settings-field-label",
  );
  fillMinLengthLabel?.setAttribute(
    "title",
    ctx.t("dom.settings.fields.fillMinLengthDescription"),
  );
  fillMinLengthWrap.dataset.fillInactive = traits.defaultLength === "fill" ? "false" : "true";
  const fillMinLengthList = document.createElement("datalist");
  fillMinLengthList.id = fillMinLengthListId;
  for (const value of ["50%", "33%", "25%", "20%", "240px", "180px"]) {
    const option = document.createElement("option");
    option.value = value;
    fillMinLengthList.appendChild(option);
  }
  fillMinLengthWrap.appendChild(fillMinLengthList);
  if (traits.defaultLength !== "fill") {
    fillMinLengthWrap.appendChild(
      el("p", {
        className: "nl-pipe-settings-note nl-pipe-settings-fill-inactive-note",
        text: ctx.t("dom.settings.fields.fillMinLengthInactiveNote"),
        attrs: { "data-settings-fill-inactive-note": "true" },
      }),
    );
  }
  form.appendChild(fillMinLengthWrap);
  const hasExplicitChildSize = pipe.children.some(
    (childId) => ctx.doc().nodes[childId]?.size !== undefined,
  );
  const equalizeButton = el("button", {
    className: "nl-pipe-settings-btn nl-settings-equalize",
    text: ctx.t("dom.settings.fields.equalize"),
    attrs: {
      type: "button",
      "data-settings-action": "equalizePipe",
      "data-settings-equalize": "true",
      "data-no-drag": "true",
      title: ctx.t("dom.settings.fields.equalizeTitle"),
    },
  }) as HTMLButtonElement;
  equalizeButton.disabled = !hasExplicitChildSize;
  form.appendChild(
    el("div", {
      className: "nl-pipe-settings-field nl-pipe-settings-equalize-row",
    }),
  ).appendChild(equalizeButton);
  const minLengthListId = `${idBase}-minlength-list`;
  const minLengthValue = rootPipe
    ? pipe.minLength === undefined || pipe.minLength === null
      ? ""
      : pipe.minLength
    : pipe.minLength === undefined
      ? ""
      : pipe.minLength === null
        ? "∞"
        : pipe.minLength;
  const minLengthInput = textInput(
    minLengthValue,
    rootPipe
      ? ctx.t("dom.settings.fields.minLengthPlaceholder")
      : inheritLabel(traitToken(parentTraits.minLength)),
  );
  minLengthInput.setAttribute("list", minLengthListId);
  minLengthInput.setAttribute("aria-label", ctx.t("dom.settings.fields.minLength"));
  const minLengthWrap = fieldRow(
    "minLength",
    ctx.t("dom.settings.fields.minLength"),
    minLengthInput,
  );
  const minLengthList = document.createElement("datalist");
  minLengthList.id = minLengthListId;
  for (const value of ["120px", "160px", "20%", "50%"]) {
    const option = document.createElement("option");
    option.value = value;
    minLengthList.appendChild(option);
  }
  minLengthWrap.appendChild(minLengthList);
  form.appendChild(minLengthWrap);
  const rawPaneTypes = ctx.paneTypes();
  const builtinPaneChoices: Array<[string, string]> = [];
  const hostPaneChoices: Array<[string, string]> = [];
  const seenPaneTypes = new Set<string>();
  const addPaneChoice = (choice: PaneTypeOption): void => {
    if (!choice || typeof choice.id !== "string" || choice.id.length === 0) return;
    if (seenPaneTypes.has(choice.id)) return;
    seenPaneTypes.add(choice.id);
    const pair: [string, string] = [choice.id, choice.label ?? choice.id];
    const builtin =
      choice.builtin === true ||
      (!("builtin" in choice) && choice.id === DEFAULT_NEW_PANE_TYPE);
    (builtin ? builtinPaneChoices : hostPaneChoices).push(pair);
  };
  for (const choice of rawPaneTypes) addPaneChoice(choice);
  if (!seenPaneTypes.has(DEFAULT_NEW_PANE_TYPE)) {
    addPaneChoice({ id: DEFAULT_NEW_PANE_TYPE, label: DEFAULT_NEW_PANE_TYPE, builtin: true });
  }
  if (!seenPaneTypes.has(traits.newPaneType)) {
    addPaneChoice({ id: traits.newPaneType, label: traits.newPaneType });
  }
  const paneRows: Array<{ row: string; options: Array<[string, string]> }> = [];
  paneRows.push({
    row: "builtin",
    options: [
      ...(!rootPipe
        ? ([["", inheritLabel(parentTraits.newPaneType)]] as Array<[string, string]>)
        : []),
      ...builtinPaneChoices,
    ],
  });
  paneRows.push({ row: "host", options: hostPaneChoices });
  const paneTypeValue = rootPipe
    ? builtinPaneChoices.some(([value]) => value === traits.newPaneType) ||
      hostPaneChoices.some(([value]) => value === traits.newPaneType)
      ? traits.newPaneType
      : (builtinPaneChoices[0]?.[0] ?? hostPaneChoices[0]?.[0] ?? "")
    : pipe.newPaneType === undefined
      ? ""
      : pipe.newPaneType === null
        ? (builtinPaneChoices[0]?.[0] ?? hostPaneChoices[0]?.[0] ?? "")
        : pipe.newPaneType;
  form.appendChild(
    radioRowsField(
      "newPaneType",
      ctx.t("dom.settings.fields.newPaneType"),
      paneRows,
      paneTypeValue,
    ),
  );
  const priorityOrders: Array<
    readonly ["layout" | "host" | "pane", "layout" | "host" | "pane", "layout" | "host" | "pane"]
  > = [
    ["layout", "pane", "host"],
    ["layout", "host", "pane"],
    ["pane", "layout", "host"],
    ["pane", "host", "layout"],
    ["host", "layout", "pane"],
    ["host", "pane", "layout"],
  ];
  const priorityOrderText = (order: readonly ("layout" | "host" | "pane")[]): string =>
    order
      .map((scope) => ctx.t(`dom.settings.fields.inputPriorityScopes.${scope}`))
      .join(" → ");
  const resizeOptions: Array<[string, string]> = [
    ["push", ctx.t("dom.settings.fields.resizeModeOptions.push")],
    ["split", ctx.t("dom.settings.fields.resizeModeOptions.split")],
  ];
  const resize = inheritedOptions(
    resizeOptions,
    pipe.resizeMode,
    traits.resizeMode,
    traits.resizeMode,
  );
  form.appendChild(
    radioRow("resizeMode", ctx.t("dom.settings.fields.resizeMode"), resize.options, resize.value),
  );
  const titleOptions: Array<[string, string]> = [
    ["niri", ctx.t("dom.settings.fields.titleDoubleClickOptions.niri")],
    ["web", ctx.t("dom.settings.fields.titleDoubleClickOptions.web")],
    ["screen", ctx.t("dom.settings.fields.titleDoubleClickOptions.screen")],
  ];
  const title = inheritedOptions(
    titleOptions,
    pipe.titleDoubleClick,
    traits.titleDoubleClick,
    traits.titleDoubleClick,
  );
  form.appendChild(
    radioRow(
      "titleDoubleClick",
      ctx.t("dom.settings.fields.titleDoubleClick"),
      title.options,
      title.value,
    ),
  );
  const singleOptions: Array<[string, string]> = [
    ["false", ctx.t("dom.settings.fields.singleTabsBarOptions.perPipe")],
    ["true", ctx.t("dom.settings.fields.singleTabsBarOptions.single")],
  ];
  const singleExplicit =
    pipe.singleTabsBar === undefined
      ? undefined
      : pipe.singleTabsBar === null
        ? null
        : String(pipe.singleTabsBar);
  const single = inheritedOptions(
    singleOptions,
    singleExplicit,
    String(parentTraits.singleTabsBar),
    String(traits.singleTabsBar),
  );
  if (rootPipe) single.value = String(traits.singleTabsBar);
  form.appendChild(
    radioRow(
      "singleTabsBar",
      ctx.t("dom.settings.fields.singleTabsBar"),
      single.options,
      single.value,
    ),
  );
  const popoutLabel = (mode: string): string => {
    if (mode === "auto") {
      return ctx.t("dom.settings.fields.autoWith", {
        value: ctx.t(`dom.settings.fields.dragOutPopoutOptions.${selectPopoutForEnvironment()}`),
      });
    }
    return ctx.t(`dom.settings.fields.dragOutPopoutOptions.${mode}`);
  };
  const dragOutOptions: Array<[string, string]> = [
    ...(traits.dragOutPopout === "none"
      ? ([["none", popoutLabel("none")]] as Array<[string, string]>)
      : []),
    ["auto", popoutLabel("auto")],
    ["pip", popoutLabel("pip")],
    ["window", popoutLabel("window")],
    ["tab", popoutLabel("tab")],
  ];
  const dragOut = inheritedOptions(
    dragOutOptions,
    pipe.dragOutPopout,
    popoutLabel(parentTraits.dragOutPopout),
    traits.dragOutPopout,
  );
  form.appendChild(
    radioRow(
      "dragOutPopout",
      ctx.t("dom.settings.fields.dragOutPopout"),
      dragOut.options,
      dragOut.value,
    ),
  );
  const backendLabel = (mode: string): string =>
    mode === "auto"
      ? ctx.t("dom.settings.fields.autoWith", {
          value: ctx.t(`dom.settings.fields.dragBackendOptions.${selectDragBackendForEnvironment()}`),
        })
      : ctx.t(`dom.settings.fields.dragBackendOptions.${mode}`);
  const backendOptions: Array<[string, string]> = [
    ["auto", backendLabel("auto")],
    ["pointer", backendLabel("pointer")],
    ["native", backendLabel("native")],
  ];
  const backend = inheritedOptions(
    backendOptions,
    pipe.dragBackend,
    backendLabel(parentTraits.dragBackend),
    traits.dragBackend,
  );
  form.appendChild(
    radioRow(
      "dragBackend",
      ctx.t("dom.settings.fields.dragBackend"),
      backend.options,
      backend.value,
    ),
  );
  const durationInput = (
    kind: "doubleClickInterval" | "longPressDuration",
    labelKey: string,
  ): HTMLElement => {
    const raw = pipe[kind];
    const computed = traits[kind];
    const parentValue = parentTraits[kind];
    const resolvedValue =
      raw === undefined || raw === null
        ? computed
        : raw;
    const shownValue = rootPipe
      ? String(resolvedValue)
      : raw === undefined
        ? ""
        : String(resolvedValue);
    const input = el("input", {
      className: "nl-pipe-settings-field-control",
      attrs: {
        type: "number",
        min: "10",
        max: "10000",
        step: "10",
        inputmode: "numeric",
        ...(rootPipe ? {} : { placeholder: inheritLabel(String(parentValue)) }),
      },
    }) as HTMLInputElement;
    input.value = shownValue;
    return fieldRow(
      kind,
      ctx.t(labelKey),
      input,
      createDurationDetector(kind, input),
    );
  };
  form.appendChild(
    durationInput("doubleClickInterval", "dom.settings.fields.doubleClickInterval"),
  );
  form.appendChild(
    durationInput("longPressDuration", "dom.settings.fields.longPressDuration"),
  );
  const inputPriority = traits.inputPriority;
  const explicitPriority = pipe.inputPriority;
  const priorityValue = (channel: "shortcuts" | "gestures"): string => {
    if (!rootPipe) {
      if (explicitPriority === undefined) return "";
      if (explicitPriority === null) return inputPriority[channel].join(">");
      return explicitPriority[channel].join(">");
    }
    return inputPriority[channel].join(">");
  };
  const prioritySelect = (
    field: "inputPriorityShortcuts" | "inputPriorityGestures",
    labelKey: string,
    channel: "shortcuts" | "gestures",
  ): HTMLElement => {
    const select = el("select", {
      className: "nl-pipe-settings-field-control",
      attrs: { "aria-label": ctx.t(labelKey) },
    }) as HTMLSelectElement;
    if (!rootPipe) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = inheritLabel(priorityOrderText(parentTraits.inputPriority[channel]));
      select.appendChild(option);
    }
    for (const order of priorityOrders) {
      const option = document.createElement("option");
      option.value = order.join(">");
      option.textContent = priorityOrderText(order);
      select.appendChild(option);
    }
    select.value = priorityValue(channel);
    return fieldRow(field, ctx.t(labelKey), select);
  };
  form.appendChild(
    prioritySelect(
      "inputPriorityShortcuts",
      "dom.settings.fields.inputPriorityShortcuts",
      "shortcuts",
    ),
  );
  form.appendChild(
    prioritySelect(
      "inputPriorityGestures",
      "dom.settings.fields.inputPriorityGestures",
      "gestures",
    ),
  );
  form.appendChild(
    el("p", {
      className: "nl-pipe-settings-note muted",
      text: ctx.t("dom.settings.fields.inputPriorityNote"),
    }),
  );
  form.appendChild(
    el("p", {
      className: "nl-pipe-settings-note muted",
      text: ctx.t(
        rootPipe
          ? "dom.settings.fields.note"
          : "dom.settings.fields.noteNonRoot",
      ),
    }),
  );
  if (rootPipe && ctx.renderPreferences) {
    const preferences = el("div", {
      className: "nl-pipe-settings-preferences",
      attrs: { "data-settings-preferences": "host" },
    });
    preferencesCleanup = ctx.renderPreferences(preferences);
    form.appendChild(preferences);
  }
  slot.replaceChildren(form);
  return preferencesCleanup;
}
