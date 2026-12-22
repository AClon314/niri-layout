import { describe, expect, test } from "bun:test";
import {
  createPrintPresentationTracker,
  enterPrintPresentation,
  restorePrintPresentation,
} from "../src/mount.ts";
import type { PresentationMode } from "../src/layout-handle.ts";

describe("print presentation transitions", () => {
  test("beforeprint switches layout to document and afterprint restores it once", () => {
    const tracker = createPrintPresentationTracker();
    let mode: PresentationMode = "layout";
    const transitions: PresentationMode[] = [];
    const setPresentation = (next: PresentationMode | null): void => {
      if (!next) return;
      mode = next;
      transitions.push(next);
    };
    setPresentation(enterPrintPresentation(mode, tracker));
    expect(String(mode)).toBe("document");
    expect(tracker.before).toBe("layout");
    // Repeated beforeprint while already switched must not transition again.
    setPresentation(enterPrintPresentation(mode, tracker));
    expect(transitions).toEqual(["document"]);
    // afterprint restores layout and clears the saved state.
    setPresentation(restorePrintPresentation(mode, tracker));
    expect(String(mode)).toBe("layout");
    expect(tracker.before).toBeNull();
    expect(transitions).toEqual(["document", "layout"]);
    // A second afterprint is a no-op.
    setPresentation(restorePrintPresentation(mode, tracker));
    expect(transitions).toEqual(["document", "layout"]);
  });

  test("manual document mode stays document across print events", () => {
    const tracker = createPrintPresentationTracker();
    expect(enterPrintPresentation("document", tracker)).toBeNull();
    expect(tracker.before).toBeNull();
    expect(restorePrintPresentation("document", tracker)).toBeNull();
    expect(tracker.before).toBeNull();
  });

  test("clearing before state on destroy prevents stale restore", () => {
    const tracker = createPrintPresentationTracker();
    expect(enterPrintPresentation("layout", tracker)).toBe("document");
    tracker.before = null;
    expect(restorePrintPresentation("document", tracker)).toBeNull();
  });
});
