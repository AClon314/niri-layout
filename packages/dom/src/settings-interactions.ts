import type { NodeId } from "@niri-layout/core";
import { px, setTranslate, stripAxis } from "./dom.ts";
import { buildDragPreview, snapshotDragPreviewTokens } from "./drag-preview.ts";
import {
  capturePointer,
  createDoubleClickTracker,
  releasePointerCapture,
} from "./gestures.ts";
import type { PipeSettingsState } from "./settings-state.ts";
import {
  settingsFlowMode,
  syncSettingsActive,
  type SettingsPaneEntry,
} from "./settings-ui.ts";

export interface SettingsInteractionDeps {
  root: HTMLElement;
  win: Window;
  recordId: NodeId;
  panel: HTMLElement;
  embed: HTMLElement;
  innerWrap: HTMLElement;
  embedTrack: HTMLElement;
  orderedTabs: Array<{ id: string; label: string }>;
  embedTabs: HTMLElement;
  settingsPanes: Map<string, SettingsPaneEntry>;
  state: PipeSettingsState;
  widthLimits(): { panelWidth: number; maxWidth: number };
  syncWidth(): void;
  doubleClickInterval(): number;
}

/**
 * Bind pointer/keyboard/scroll interactions owned by one rendered settings
 * panel. Returns the cleanup stored on the pipe record and run on panel
 * rebuild or dispose.
 */
export function bindSettingsInteractions(deps: SettingsInteractionDeps): () => void {
  const {
    root,
    win,
    recordId,
    panel,
    embed,
    innerWrap,
    embedTrack,
    orderedTabs,
    embedTabs,
    settingsPanes,
    state,
  } = deps;
  const doc = root.ownerDocument;
  let detachActive: (() => void) | null = null;
  let settingsScrollFrame = 0;
  let settingsScrollBody: HTMLElement | null = null;
  const onSettingsScroll = (): void => {
    if (settingsScrollFrame) return;
    settingsScrollFrame = win.requestAnimationFrame(() => {
      settingsScrollFrame = 0;
      if (!panel.isConnected || !settingsScrollBody) return;
      if (settingsFlowMode(panel) !== "scroll") return;
      const panes = Array.from(
        panel.querySelectorAll<HTMLElement>(".nl-settings-pane[data-settings-panel]"),
      );
      if (panes.length === 0) return;
      const bodyRect = settingsScrollBody.getBoundingClientRect();
      if (bodyRect.height <= 0) return;
      const threshold = bodyRect.top + Math.min(48, bodyRect.height * 0.2);
      let next = panes[0]!.dataset.settingsPanel ?? "";
      for (const pane of panes) {
        if (pane.getBoundingClientRect().top <= threshold) {
          next = pane.dataset.settingsPanel ?? next;
        } else {
          break;
        }
      }
      if (
        settingsScrollBody.scrollTop + settingsScrollBody.clientHeight >=
        settingsScrollBody.scrollHeight - 2
      ) {
        next = panes.at(-1)!.dataset.settingsPanel ?? next;
      }
      if (!next) return;
      const previous = state.activeTab.get(recordId);
      state.activeTab.set(recordId, next);
      if (previous !== next) {
        syncSettingsActive(panel, next);
        const tabsTrack = panel.querySelector<HTMLElement>(
          ".nl-pipe-settings-pipe > .nl-pipe-strip > .nl-pipe-strip-tabs",
        );
        const activeChip = panel.querySelector<HTMLElement>(
          `[data-settings-embed-tab="${next}"]`,
        );
        if (tabsTrack && activeChip) {
          const settingsPipe = panel.querySelector<HTMLElement>(".nl-pipe-settings-pipe");
          const vertical = stripAxis(settingsPipe?.dataset.stripPosition) === "y";
          if (vertical && tabsTrack.scrollHeight > tabsTrack.clientHeight) {
            const target =
              activeChip.offsetTop -
              Math.max(0, (tabsTrack.clientHeight - activeChip.offsetHeight) / 2);
            tabsTrack.scrollTop = Math.max(
              0,
              Math.min(tabsTrack.scrollHeight - tabsTrack.clientHeight, target),
            );
          } else if (!vertical && tabsTrack.scrollWidth > tabsTrack.clientWidth) {
            const target =
              activeChip.offsetLeft -
              Math.max(0, (tabsTrack.clientWidth - activeChip.offsetWidth) / 2);
            tabsTrack.scrollLeft = Math.max(
              0,
              Math.min(tabsTrack.scrollWidth - tabsTrack.clientWidth, target),
            );
          }
        }
      } else if (!panel.querySelector('[data-settings-embed-tab].is-active')) {
        syncSettingsActive(panel, next);
      }
    });
  };
  const settingsPaneMaxHeight = (pane: HTMLElement): number => {
    const raw = win.getComputedStyle(pane).maxHeight.trim();
    if (raw.endsWith("px")) {
      const pxValue = Number.parseFloat(raw);
      return Number.isFinite(pxValue) ? Math.max(48, Math.round(pxValue)) : 2000;
    }
    // `max-content`/`fit-content` (default CSS config --layout-settings-pane-max-height)
    // is enforced natively by the browser; JS only caps the explicit px style.
    return 2000;
  };
  const clampSettingsPaneHeight = (pane: HTMLElement, value: number): number =>
    Math.max(48, Math.min(settingsPaneMaxHeight(pane), Math.round(value)));
  const updateSettingsSplitterAria = (splitter: HTMLElement, pane: HTMLElement): void => {
    const h = Math.round(pane.getBoundingClientRect().height || 48);
    splitter.setAttribute("aria-valuemin", "48");
    splitter.setAttribute("aria-valuemax", String(Math.max(48, settingsPaneMaxHeight(pane))));
    splitter.setAttribute("aria-valuenow", String(h));
    splitter.setAttribute("aria-valuetext", `${h}px`);
  };
  for (const entry of settingsPanes.values()) {
    updateSettingsSplitterAria(entry.splitter, entry.pane);
  }
  const onPanelKeyDown = (event: KeyboardEvent): void => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const tabChip = target.closest<HTMLElement>("[data-settings-embed-tab]");
    if (tabChip && settingsFlowMode(panel) === "tabs") {
      if (
        !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(
          event.key,
        )
      ) {
        return;
      }
      const chips = Array.from(
        embedTabs.querySelectorAll<HTMLElement>("[data-settings-embed-tab]"),
      );
      if (chips.length === 0) return;
      event.preventDefault();
      const settingsPipe = panel.querySelector<HTMLElement>(".nl-pipe-settings-pipe");
      const vertical = stripAxis(settingsPipe?.dataset.stripPosition) === "y";
      const current = chips.indexOf(tabChip);
      let next = current;
      if (event.key === "Home") next = 0;
      else if (event.key === "End") next = chips.length - 1;
      else if (event.key === (vertical ? "ArrowDown" : "ArrowRight")) {
        next = (current + 1) % chips.length;
      } else next = (current - 1 + chips.length) % chips.length;
      const chip = chips[next]!;
      chip.focus({ preventScroll: true });
      chip.click();
      return;
    }
    const splitter = target.closest<HTMLElement>(".nl-settings-splitter");
    if (splitter?.dataset.settingsSplitter) {
      if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
      const tabId = splitter.dataset.settingsSplitter;
      const entry = settingsPanes.get(tabId);
      if (!entry) return;
      event.preventDefault();
      const key = `${recordId}:${tabId}`;
      if (event.key === "Home") {
        entry.pane.style.removeProperty("height");
        delete entry.pane.dataset.settingsResized;
        state.paneSizes.delete(key);
      } else if (event.key === "End") {
        const max = clampSettingsPaneHeight(entry.pane, 2000);
        entry.pane.style.height = px(max);
        entry.pane.dataset.settingsResized = "true";
        state.paneSizes.set(key, max);
      } else {
        const delta = event.key === "ArrowDown" ? 16 : -16;
        const current = Math.max(
          48,
          Math.round(entry.pane.getBoundingClientRect().height || 48),
        );
        const next = clampSettingsPaneHeight(entry.pane, current + delta);
        entry.pane.style.height = px(next);
        entry.pane.dataset.settingsResized = "true";
        state.paneSizes.set(key, next);
      }
      updateSettingsSplitterAria(splitter, entry.pane);
      return;
    }
    const widthHandle = target.closest<HTMLElement>("[data-settings-width-handle]");
    if (widthHandle) {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const limits = deps.widthLimits();
      const minWidth = Math.min(240, limits.maxWidth);
      if (event.key === "Home") {
        state.paneWidths.delete(recordId);
      } else if (event.key === "End") {
        state.paneWidths.set(recordId, limits.maxWidth);
      } else {
        const currentWidth =
          panel.querySelector<HTMLElement>(".nl-pipe-settings-pipe")?.getBoundingClientRect()
            .width ?? minWidth;
        const delta = event.key === "ArrowRight" ? 16 : -16;
        state.paneWidths.set(
          recordId,
          Math.max(minWidth, Math.min(limits.maxWidth, currentWidth + delta)),
        );
      }
      deps.syncWidth();
      return;
    }
  };
  panel.addEventListener("keydown", onPanelKeyDown);
  const cleanup = (): void => {
    detachActive?.();
    detachActive = null;
    if (settingsScrollFrame) win.cancelAnimationFrame(settingsScrollFrame);
    settingsScrollFrame = 0;
    settingsScrollBody?.removeEventListener("scroll", onSettingsScroll);
    settingsScrollBody = null;
    panel.removeEventListener("pointerdown", onPointerDown);
    panel.removeEventListener("keydown", onPanelKeyDown);
  };
  settingsScrollBody = panel.querySelector<HTMLElement>(
    ".nl-pipe-settings-pipe > .nl-pipe-body",
  );
  if (settingsScrollBody && settingsFlowMode(panel) === "scroll") {
    settingsScrollBody.addEventListener("scroll", onSettingsScroll, { passive: true });
  }

  const paneElements = (): HTMLElement[] =>
    orderedTabs
      .map((tab) => settingsPanes.get(tab.id)?.pane)
      .filter((pane): pane is HTMLElement => Boolean(pane));

  const settingsDoubleClick = createDoubleClickTracker({
    interval: () => deps.doubleClickInterval(),
  });
  const performSettingsDoubleClick = (key: string): void => {
    if (key === "width") {
      state.paneWidths.delete(recordId);
      deps.syncWidth();
      return;
    }
    if (!key.startsWith("splitter:")) return;
    const tabId = key.slice("splitter:".length);
    const entry = settingsPanes.get(tabId);
    if (!entry) return;
    entry.pane.style.removeProperty("height");
    delete entry.pane.dataset.settingsResized;
    state.paneSizes.delete(`${recordId}:${tabId}`);
  };
  const noteSettingsPointerClick = (
    key: string,
    event: { clientX: number; clientY: number },
  ): void => {
    if (settingsDoubleClick.note(key, event)) performSettingsDoubleClick(key);
  };
  const suppressClickAfterDrag = (): void => {
    state.suppressNextClick();
    win.setTimeout(() => {
      state.clearClickSuppression();
    }, 0);
  };
  const createGhost = (label: string, x: number, y: number): HTMLElement => {
    const built = buildDragPreview({
      doc,
      sourceEl: null,
      label,
      mode: "label",
      isPipe: false,
      nodeId: recordId,
      ...snapshotDragPreviewTokens(root),
      pointerX: x,
      pointerY: y,
    });
    setTranslate(
      built.element,
      x - built.geometry.offsetX,
      y - built.geometry.offsetY,
    );
    doc.body.appendChild(built.element);
    return built.element;
  };

  const onPointerDown = (event: PointerEvent): void => {
    const target = event.target as Element | null;
    if (!(target instanceof Element)) return;
    if (detachActive) return;

    // Width: drag either edge of the centered inner settings pipe. Keeping
    // the pipe centered means the opposite edge mirrors the movement.
    const widthHandle = target.closest<HTMLElement>("[data-settings-width-handle]");
    if (widthHandle) {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const pointerId = event.pointerId;
      const side = widthHandle.dataset.settingsWidthHandle === "left" ? "left" : "right";
      const panelRect = panel.getBoundingClientRect();
      const center = panelRect.left + panelRect.width / 2;
      const startX = event.clientX;
      const limits = deps.widthLimits();
      const maxWidth = Math.max(0, Math.min(panelRect.width, limits.maxWidth));
      const minWidth = Math.min(240, maxWidth);
      let moved = false;
      const applyWidth = (clientX: number): void => {
        const half = side === "right" ? clientX - center : center - clientX;
        const width = Math.max(minWidth, Math.min(maxWidth, Math.max(1, half * 2)));
        state.paneWidths.set(recordId, width);
        panel.style.setProperty("--nl-settings-width", px(width));
      };
      widthHandle.classList.add("is-resizing");
      embed.classList.add("is-settings-width-resizing");
      const move = (ev: PointerEvent): void => {
        if (ev.pointerId !== pointerId) return;
        if (!moved) {
          if (Math.abs(ev.clientX - startX) < 2) return;
          moved = true;
        }
        ev.preventDefault();
        applyWidth(ev.clientX);
      };
      const detach = (): void => {
        win.removeEventListener("pointermove", move);
        win.removeEventListener("pointerup", up);
        win.removeEventListener("pointercancel", cancel);
        win.removeEventListener("keydown", onKeyDown);
        win.removeEventListener("blur", onBlur);
        widthHandle.classList.remove("is-resizing");
        embed.classList.remove("is-settings-width-resizing");
        detachActive = null;
      };
      const up = (ev: PointerEvent): void => {
        if (ev.pointerId !== pointerId) return;
        const wasMoved = moved;
        detach();
        if (!wasMoved) noteSettingsPointerClick("width", ev);
      };
      const cancel = (ev: PointerEvent): void => {
        if (ev.pointerId === pointerId) detach();
      };
      const onKeyDown = (ev: KeyboardEvent): void => {
        if (ev.key === "Escape") detach();
      };
      const onBlur = (): void => detach();
      win.addEventListener("pointermove", move);
      win.addEventListener("pointerup", up);
      win.addEventListener("pointercancel", cancel);
      win.addEventListener("keydown", onKeyDown);
      win.addEventListener("blur", onBlur);
      detachActive = detach;
      return;
    }

    // Resize: drag a splitter after any settings pane (trailing splitter
    // resizes the last pane). CSS flex flow moves following panes natively.
    const splitter = target.closest<HTMLElement>(".nl-settings-splitter");
    if (splitter?.dataset.settingsSplitter) {
      if (event.button !== 0) return;
      const tabId = splitter.dataset.settingsSplitter;
      const entry = settingsPanes.get(tabId);
      if (!entry) return;
      event.preventDefault();
      event.stopPropagation();
      const pointerId = event.pointerId;
      const startY = event.clientY;
      const startHeight = Math.max(48, entry.pane.getBoundingClientRect().height);
      const key = `${recordId}:${tabId}`;
      let moved = false;
      entry.splitter.classList.add("is-resizing");
      capturePointer(entry.splitter, pointerId);
      const move = (ev: PointerEvent): void => {
        if (ev.pointerId !== pointerId) return;
        ev.preventDefault();
        if (!moved) {
          if (Math.abs(ev.clientY - startY) < 2) return;
          moved = true;
        }
        const next = clampSettingsPaneHeight(entry.pane, startHeight + ev.clientY - startY);
        entry.pane.style.height = px(next);
        entry.pane.dataset.settingsResized = "true";
        state.paneSizes.set(key, next);
        updateSettingsSplitterAria(entry.splitter, entry.pane);
      };
      const detach = (): void => {
        win.removeEventListener("pointermove", move);
        win.removeEventListener("pointerup", up);
        win.removeEventListener("pointercancel", cancel);
        entry.splitter.classList.remove("is-resizing");
        releasePointerCapture(entry.splitter, pointerId);
        detachActive = null;
      };
      const up = (ev: PointerEvent): void => {
        if (ev.pointerId !== pointerId) return;
        const wasMoved = moved;
        detach();
        if (!wasMoved) noteSettingsPointerClick(`splitter:${tabId}`, ev);
      };
      const cancel = (ev: PointerEvent): void => {
        if (ev.pointerId === pointerId) detach();
      };
      win.addEventListener("pointermove", move);
      win.addEventListener("pointerup", up);
      win.addEventListener("pointercancel", cancel);
      detachActive = detach;
      return;
    }

    // Reorder: drag a settings pane header or a settings strip chip inside
    // the embedded settings pipe only, using the same label ghost/threshold
    // interaction as document title/chip drags. Leaving the inner pipe
    // cancels the drop; no detach / wrap / nested pipe is ever created here.
    if (target.closest("input, select, textarea, button:not([data-settings-embed-tab])")) return;
    const chip = target.closest<HTMLElement>("[data-settings-embed-tab]");
    const header = target.closest<HTMLElement>(".nl-settings-pane > .nl-pane-header");
    let tabId: string | undefined;
    let sourcePane: HTMLElement | undefined;
    let sourceEl: HTMLElement | undefined;
    if (chip?.dataset.settingsEmbedTab) {
      tabId = chip.dataset.settingsEmbedTab;
      sourcePane = settingsPanes.get(tabId)?.pane;
      sourceEl = chip;
    } else if (header) {
      const pane = header.closest<HTMLElement>(".nl-settings-pane");
      tabId = pane?.dataset.settingsPanel;
      sourcePane = pane ?? undefined;
      sourceEl = header;
    }
    if (!tabId || !sourcePane || !sourceEl) return;
    if (event.button !== 0) return;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    const label =
      sourceEl.textContent?.trim() ||
      orderedTabs.find((tab) => tab.id === tabId)?.label ||
      tabId;
    let moved = false;
    let dropIndex: number | null = null;
    let ghost: HTMLElement | null = null;
    let dropLine: HTMLElement | null = null;
    const embedStrip = embedTabs.parentElement;
    const settingsPipeEl = panel.querySelector<HTMLElement>(".nl-pipe-settings-pipe");
    const verticalStrip = stripAxis(settingsPipeEl?.dataset.stripPosition) === "y";
    const dropChips = (): HTMLElement[] =>
      Array.from(embedTabs.querySelectorAll<HTMLElement>("[data-settings-embed-tab]")).filter(
        (item) => item.dataset.settingsEmbedTab !== tabId,
      );
    const removeDropLine = (): void => {
      dropLine?.remove();
      dropLine = null;
    };
    const placeDropLine = (index: number): void => {
      if (!dropLine) {
        dropLine = doc.createElement("div");
        dropLine.className = "nl-drop-line nl-settings-drop-line";
        embedTabs.appendChild(dropLine);
      }
      const chips = dropChips();
      let offset = 2;
      if (chips.length > 0) {
        if (index >= chips.length) {
          const last = chips.at(-1)!;
          offset = verticalStrip
            ? last.offsetTop + last.offsetHeight + 1
            : last.offsetLeft + last.offsetWidth + 1;
        } else {
          const next = chips[Math.max(0, index)]!;
          offset = verticalStrip ? next.offsetTop - 1 : next.offsetLeft - 1;
        }
      }
      dropLine.style.transform = verticalStrip
        ? `translateY(${offset}px)`
        : `translateX(${offset}px)`;
    };

    const move = (ev: PointerEvent): void => {
      if (ev.pointerId !== pointerId) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved) {
        if (Math.hypot(dx, dy) < 4) return;
        moved = true;
        ev.preventDefault();
        embed.classList.add("is-settings-reordering");
        sourceEl!.classList.add("is-settings-drag-source");
        root.classList.add("is-dragging");
        ghost = createGhost(label, ev.clientX, ev.clientY);
      }
      ev.preventDefault();
      setTranslate(ghost!, ev.clientX - 24, ev.clientY - 16);
      const rect = innerWrap.getBoundingClientRect();
      const inside =
        ev.clientX >= rect.left &&
        ev.clientX <= rect.right &&
        ev.clientY >= rect.top &&
        ev.clientY <= rect.bottom;
      if (!inside) {
        dropIndex = null;
        removeDropLine();
        embedStrip?.classList.remove("is-drop-target");
        clearDropMarks();
        return;
      }
      // Tabs-bar reorder uses the same horizontal chip-midpoint insertion
      // line as a normal pipe strip; dropping over the pane body still uses
      // pane midpoints (and mirrors the target index in the tab bar).
      const stripRect = embedStrip?.getBoundingClientRect();
      const overStrip =
        stripRect !== undefined &&
        ev.clientX >= stripRect.left &&
        ev.clientX <= stripRect.right &&
        ev.clientY >= stripRect.top &&
        ev.clientY <= stripRect.bottom;
      embedStrip?.classList.toggle("is-drop-target", overStrip);
      const others = paneElements().filter((pane) => pane !== sourcePane);
      let index = 0;
      if (overStrip) {
        clearDropMarks();
        const chips = dropChips();
        for (const item of chips) {
          const chipRect = item.getBoundingClientRect();
          const pointer = verticalStrip ? ev.clientY : ev.clientX;
          const midpoint = verticalStrip
            ? chipRect.top + chipRect.height / 2
            : chipRect.left + chipRect.width / 2;
          if (pointer < midpoint) break;
          index += 1;
        }
        // Scroll the tab track when dragging near its edges (like strip
        // chips in a regular pipe), so off-screen settings tabs stay reachable.
        const tabsRect = embedTabs.getBoundingClientRect();
        if (verticalStrip) {
          if (ev.clientY < tabsRect.top + 28) embedTabs.scrollTop -= 16;
          else if (ev.clientY > tabsRect.bottom - 28) embedTabs.scrollTop += 16;
        } else if (ev.clientX < tabsRect.left + 28) embedTabs.scrollLeft -= 16;
        else if (ev.clientX > tabsRect.right - 28) embedTabs.scrollLeft += 16;
      } else {
        for (const pane of others) {
          const paneRect = pane.getBoundingClientRect();
          if (ev.clientY > paneRect.top + paneRect.height / 2) index += 1;
          else break;
        }
        clearDropMarks();
        if (others.length > 0) {
          if (index < others.length) others[index]!.dataset.settingsDrop = "before";
          else others.at(-1)!.dataset.settingsDrop = "after";
        }
      }
      dropIndex = index;
      placeDropLine(index);
    };
    const clearDropMarks = (): void => {
      for (const pane of paneElements()) delete pane.dataset.settingsDrop;
    };
    const apply = (): void => {
      if (dropIndex === null) return;
      const ids = orderedTabs.map((tab) => tab.id);
      const from = ids.indexOf(tabId!);
      if (from < 0) return;
      ids.splice(from, 1);
      const insert = Math.max(0, Math.min(ids.length, dropIndex));
      ids.splice(insert, 0, tabId!);
      if (from === insert) return;
      state.paneOrder.set(recordId, ids);
      const nextTabs: Array<{ id: string; label: string }> = [];
      for (const id of ids) {
        const tab = orderedTabs.find((item) => item.id === id);
        if (tab) nextTabs.push(tab);
      }
      orderedTabs.splice(0, orderedTabs.length, ...nextTabs);
      for (const id of ids) {
        const entry = settingsPanes.get(id);
        if (!entry) continue;
        embedTrack.append(entry.pane, entry.splitter);
        const button = Array.from(embedTabs.children).find(
          (child) => (child as HTMLElement).dataset.settingsEmbedTab === id,
        );
        if (button) embedTabs.append(button);
      }
    };
    const detach = (): void => {
      win.removeEventListener("pointermove", move);
      win.removeEventListener("pointerup", up);
      win.removeEventListener("pointercancel", cancel);
      win.removeEventListener("keydown", onKeyDown);
      win.removeEventListener("blur", onBlur);
      embed.classList.remove("is-settings-reordering");
      sourceEl!.classList.remove("is-settings-drag-source");
      root.classList.remove("is-dragging");
      embedStrip?.classList.remove("is-drop-target");
      ghost?.remove();
      ghost = null;
      removeDropLine();
      clearDropMarks();
      detachActive = null;
    };
    const up = (ev: PointerEvent): void => {
      if (ev.pointerId !== pointerId) return;
      if (moved && dropIndex !== null) apply();
      const wasMoved = moved;
      detach();
      if (wasMoved) suppressClickAfterDrag();
    };
    const cancel = (ev: PointerEvent): void => {
      if (ev.pointerId !== pointerId) return;
      const wasMoved = moved;
      detach();
      if (wasMoved) suppressClickAfterDrag();
    };
    const onKeyDown = (ev: KeyboardEvent): void => {
      if (ev.key !== "Escape") return;
      const wasMoved = moved;
      detach();
      if (wasMoved) suppressClickAfterDrag();
    };
    const onBlur = (): void => {
      const wasMoved = moved;
      detach();
      if (wasMoved) suppressClickAfterDrag();
    };
    win.addEventListener("pointermove", move);
    win.addEventListener("pointerup", up);
    win.addEventListener("pointercancel", cancel);
    win.addEventListener("keydown", onKeyDown);
    win.addEventListener("blur", onBlur);
    detachActive = detach;
  };

  panel.addEventListener("pointerdown", onPointerDown);
  return cleanup;
}
