import type { GapValue, LayoutCommand, LayoutDoc, NodeId, Pipe } from "@niri-layout/core";
import {
  DEFAULT_DEFAULT_LENGTH,
  DEFAULT_NEW_PANE_TYPE,
  isRootPipe,
  resolveDoubleClickInterval,
  resolveDragBackend,
  resolveLongPressDuration,
  resolveDragOutPopout,
  resolveParentPipeTraits,
  resolvePipeTraits,
  resolveInputPriority,
  resolveResizeMode,
  resolveSingleTabsBar,
  resolveTitleDoubleClick,
  defaultPipeTraits,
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
  onCommand(command: LayoutCommand): void;
  render(): void;
  /** Host preferences injected into the root Global fieldset. */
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
  const parentTraits = resolveParentPipeTraits(ctx.doc(), recordId) ?? defaultPipeTraits();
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
      const command: LayoutCommand =
        kind === "doubleClickInterval"
          ? { type: "set-double-click-interval", interval: average }
          : { type: "set-long-press-duration", duration: average };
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

  const section = (key: string, legendText: string): HTMLFieldSetElement => {
    const fieldset = el("fieldset", {
      className: "nl-pipe-settings-fieldset",
      attrs: { "data-settings-section": key },
    }) as HTMLFieldSetElement;
    fieldset.appendChild(
      el("legend", { className: "nl-pipe-settings-legend", text: legendText }),
    );
    return fieldset;
  };
  const identitySection = section(
    "identity",
    ctx.t("dom.settings.fields.sections.identity"),
  );
  identitySection.appendChild(
    fieldRow("label", ctx.t("dom.settings.fields.label"), textInput(pipe.label ?? "", ctx.t("dom.settings.fields.labelPlaceholder"))),
  );
  identitySection.appendChild(
    fieldRow("color", ctx.t("dom.settings.fields.color"), textInput(pipe.color ?? "", ctx.t("dom.settings.fields.colorPlaceholder"))),
  );
  identitySection.appendChild(
    el("p", {
      className: "nl-pipe-settings-note muted",
      text: ctx.t("dom.settings.fields.sections.identityNote"),
    }),
  );
  form.appendChild(identitySection);
  if (rootPipe) {
    const globalSection = section(
      "global",
      ctx.t("dom.settings.fields.sections.global"),
    );
    globalSection.appendChild(
      radioRow(
        "resizeMode",
        ctx.t("dom.settings.fields.resizeMode"),
        [
          ["push", ctx.t("dom.settings.fields.resizeModeOptions.push")],
          ["split", ctx.t("dom.settings.fields.resizeModeOptions.split")],
        ],
        resolveResizeMode(ctx.doc()),
      ),
    );
    globalSection.appendChild(
      radioRow(
        "titleDoubleClick",
        ctx.t("dom.settings.fields.titleDoubleClick"),
        [
          ["niri", ctx.t("dom.settings.fields.titleDoubleClickOptions.niri")],
          ["web", ctx.t("dom.settings.fields.titleDoubleClickOptions.web")],
          ["screen", ctx.t("dom.settings.fields.titleDoubleClickOptions.screen")],
        ],
        resolveTitleDoubleClick(ctx.doc()),
      ),
    );
    const priorityOrders: Array<readonly ["layout" | "host" | "pane", "layout" | "host" | "pane", "layout" | "host" | "pane"]> = [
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
    const prioritySelect = (
      field: "inputPriorityShortcuts" | "inputPriorityGestures",
      labelKey: string,
      current: readonly ("layout" | "host" | "pane")[],
    ): HTMLElement => {
      const select = el("select", {
        className: "nl-pipe-settings-field-control",
      }) as HTMLSelectElement;
      for (const order of priorityOrders) {
        const option = document.createElement("option");
        option.value = order.join(">");
        option.textContent = priorityOrderText(order);
        select.appendChild(option);
      }
      select.value = current.join(">");
      return fieldRow(field, ctx.t(labelKey), select);
    };
    const inputPriority = resolveInputPriority(ctx.doc());
    globalSection.appendChild(
      prioritySelect(
        "inputPriorityShortcuts",
        "dom.settings.fields.inputPriorityShortcuts",
        inputPriority.shortcuts,
      ),
    );
    globalSection.appendChild(
      prioritySelect(
        "inputPriorityGestures",
        "dom.settings.fields.inputPriorityGestures",
        inputPriority.gestures,
      ),
    );
    globalSection.appendChild(
      el("p", {
        className: "nl-pipe-settings-note muted",
        text: ctx.t("dom.settings.fields.inputPriorityNote"),
      }),
    );
    const dragOutPopout = resolveDragOutPopout(ctx.doc());
    const resolvedPopout = selectPopoutForEnvironment();
    // `"none"` is host-only (not offered as a choice), but reflect it when
    // an existing/imported doc resolves to it so the radio group stays honest.
    const dragOutOptions: Array<[string, string]> = [
      ...(dragOutPopout === "none"
        ? ([["none", ctx.t("dom.settings.fields.dragOutPopoutOptions.none")]] as Array<
            [string, string]
          >)
        : []),
      [
        "auto",
        ctx.t("dom.settings.fields.autoWith", {
          value: ctx.t(`dom.settings.fields.dragOutPopoutOptions.${resolvedPopout}`),
        }),
      ],
      ["pip", ctx.t("dom.settings.fields.dragOutPopoutOptions.pip")],
      ["window", ctx.t("dom.settings.fields.dragOutPopoutOptions.window")],
      ["tab", ctx.t("dom.settings.fields.dragOutPopoutOptions.tab")],
    ];
    globalSection.appendChild(
      radioRow(
        "dragOutPopout",
        ctx.t("dom.settings.fields.dragOutPopout"),
        dragOutOptions,
        dragOutPopout,
      ),
    );
    const resolvedBackend = selectDragBackendForEnvironment();
    globalSection.appendChild(
      radioRow(
        "dragBackend",
        ctx.t("dom.settings.fields.dragBackend"),
        [
          [
            "auto",
            ctx.t("dom.settings.fields.autoWith", {
              value: ctx.t(`dom.settings.fields.dragBackendOptions.${resolvedBackend}`),
            }),
          ],
          ["pointer", ctx.t("dom.settings.fields.dragBackendOptions.pointer")],
          ["native", ctx.t("dom.settings.fields.dragBackendOptions.native")],
        ],
        resolveDragBackend(ctx.doc()),
      ),
    );
    globalSection.appendChild(
      radioRow(
        "singleTabsBar",
        ctx.t("dom.settings.fields.singleTabsBar"),
        [
          ["false", ctx.t("dom.settings.fields.singleTabsBarOptions.perPipe")],
          ["true", ctx.t("dom.settings.fields.singleTabsBarOptions.single")],
        ],
        resolveSingleTabsBar(ctx.doc()) ? "true" : "false",
      ),
    );
    const doubleClickInput = el("input", {
      className: "nl-pipe-settings-field-control",
      attrs: {
        type: "number",
        min: "10",
        max: "10000",
        step: "10",
        inputmode: "numeric",
      },
    }) as HTMLInputElement;
    doubleClickInput.value = String(resolveDoubleClickInterval(ctx.doc()));
    globalSection.appendChild(
      fieldRow(
        "doubleClickInterval",
        ctx.t("dom.settings.fields.doubleClickInterval"),
        doubleClickInput,
        createDurationDetector("doubleClickInterval", doubleClickInput),
      ),
    );
    const longPressInput = el("input", {
      className: "nl-pipe-settings-field-control",
      attrs: {
        type: "number",
        min: "10",
        max: "10000",
        step: "10",
        inputmode: "numeric",
      },
    }) as HTMLInputElement;
    longPressInput.value = String(resolveLongPressDuration(ctx.doc()));
    globalSection.appendChild(
      fieldRow(
        "longPressDuration",
        ctx.t("dom.settings.fields.longPressDuration"),
        longPressInput,
        createDurationDetector("longPressDuration", longPressInput),
      ),
    );
    if (ctx.renderPreferences) {
      const preferences = el("div", {
        className: "nl-pipe-settings-preferences",
        attrs: { "data-settings-preferences": "host" },
      });
      globalSection.appendChild(preferences);
      preferencesCleanup = ctx.renderPreferences(preferences);
    }
    globalSection.appendChild(
      el("p", {
        className: "nl-pipe-settings-note muted",
        text: ctx.t("dom.settings.fields.sections.globalNote"),
      }),
    );
    form.appendChild(globalSection);
  }
  const inheritedSection = section(
    "inherited",
    ctx.t(
      rootPipe
        ? "dom.settings.fields.sections.inherited"
        : "dom.settings.fields.sections.inheritedNonRoot",
    ),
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
  inheritedSection.appendChild(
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
  inheritedSection.appendChild(gapWrap);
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
  inheritedSection.appendChild(autoCloseWrap);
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
  inheritedSection.appendChild(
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
  inheritedSection.appendChild(maxLengthWrap);
  const defaultLengthListId = `${idBase}-defaultlength-list`;
  const defaultLengthValue = rootPipe
    ? pipe.defaultLength === undefined || pipe.defaultLength === null
      ? traits.defaultLength
      : pipe.defaultLength
    : pipe.defaultLength === undefined
      ? ""
      : pipe.defaultLength === null
        ? ctx.doc().nodes[recordId]?.kind === "pipe" &&
          (ctx.doc().nodes[recordId] as Pipe).flowAxis === "x"
          ? DEFAULT_DEFAULT_LENGTH
          : "fit"
        : pipe.defaultLength;
  const defaultLengthInput = textInput(
    defaultLengthValue,
    rootPipe
      ? ctx.t("dom.settings.fields.defaultLengthPlaceholder")
      : inheritLabel(parentTraits.defaultLength),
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
  inheritedSection.appendChild(defaultLengthWrap);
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
  inheritedSection.appendChild(minLengthWrap);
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
  inheritedSection.appendChild(
    radioRowsField(
      "newPaneType",
      ctx.t("dom.settings.fields.newPaneType"),
      paneRows,
      paneTypeValue,
    ),
  );
  inheritedSection.appendChild(
    el("p", {
      className: "nl-pipe-settings-note muted",
      text: ctx.t(
        rootPipe
          ? "dom.settings.fields.note"
          : "dom.settings.fields.noteNonRoot",
      ),
    }),
  );
  form.appendChild(inheritedSection);
  slot.replaceChildren(form);
  return preferencesCleanup;
}
