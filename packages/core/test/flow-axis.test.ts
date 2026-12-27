import { describe, expect, test } from "bun:test";
import {
  applyCommand,
  createHistory,
  createLayout,
  describeCommand,
  isHistoryNeutralCommand,
  isRuntimeCommand,
  validate,
  validateCommand,
  type Pane,
  type Pipe,
} from "../src/index.ts";

function sample() {
  return createLayout({
    layers: [
      {
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [
            { id: "a", size: 200, crossSize: 120 },
            {
              kind: "pipe",
              id: "nested",
              flowAxis: "x",
              size: 300,
              crossSize: 180,
              children: [{ id: "inner", size: 90, crossSize: 80 }],
            },
          ],
        },
      },
    ],
  });
}

describe("set-pipe-flow-axis", () => {
  test("switches axis, clears direct child size/crossSize, validates and is undoable", () => {
    const doc = sample();
    expect(validateCommand(doc, { type: "set-pipe-flow-axis", pipeId: "missing", flowAxis: "y" })).toBe(
      "set-pipe-flow-axis: unknown pipe missing",
    );
    expect(
      validateCommand(doc, { type: "set-pipe-flow-axis", pipeId: "a", flowAxis: "y" }),
    ).toBe("set-pipe-flow-axis: unknown pipe a");
    expect(
      validateCommand(doc, {
        type: "set-pipe-flow-axis",
        pipeId: "root",
        flowAxis: "z" as never,
      }),
    ).toBe('set-pipe-flow-axis: flowAxis must be "x" | "y"');

    const same = applyCommand(doc, { type: "set-pipe-flow-axis", pipeId: "root", flowAxis: "x" });
    expect(same).toBe(doc);

    const next = applyCommand(doc, { type: "set-pipe-flow-axis", pipeId: "root", flowAxis: "y" });
    expect(next).not.toBe(doc);
    expect((next.nodes.root as Pipe).flowAxis).toBe("y");
    expect("size" in (next.nodes.a as Pane)).toBe(false);
    expect("crossSize" in (next.nodes.a as Pane)).toBe(false);
    expect("size" in (next.nodes.nested as Pipe)).toBe(false);
    expect("crossSize" in (next.nodes.nested as Pipe)).toBe(false);
    // Grandchildren are not direct children of the changed pipe.
    expect((next.nodes.inner as Pane).size).toBe(90);
    expect((next.nodes.inner as Pane).crossSize).toBe(80);
    expect(validate(next).ok).toBe(true);
    expect(describeCommand({ type: "set-pipe-flow-axis", pipeId: "root", flowAxis: "y" })).toBe(
      "set-pipe-flow-axis root y",
    );
    expect(isRuntimeCommand({ type: "set-pipe-flow-axis", pipeId: "root", flowAxis: "y" })).toBe(false);
    expect(
      isHistoryNeutralCommand({ type: "set-pipe-flow-axis", pipeId: "root", flowAxis: "y" }),
    ).toBe(false);

    const history = createHistory(doc);
    expect(history.apply({ type: "set-pipe-flow-axis", pipeId: "root", flowAxis: "y" })).toBe(true);
    expect((history.doc.nodes.root as Pipe).flowAxis).toBe("y");
    expect(history.undo()).toBe(true);
    expect((history.doc.nodes.root as Pipe).flowAxis).toBe("x");
    expect((history.doc.nodes.a as Pane).size).toBe(200);
    expect((history.doc.nodes.a as Pane).crossSize).toBe(120);
    expect(history.redo()).toBe(true);
    expect((history.doc.nodes.root as Pipe).flowAxis).toBe("y");
  });

  test("toggling back x→y→x keeps the doc valid and no-op safe", () => {
    const once = applyCommand(sample(), { type: "set-pipe-flow-axis", pipeId: "root", flowAxis: "y" });
    const twice = applyCommand(once, { type: "set-pipe-flow-axis", pipeId: "root", flowAxis: "x" });
    expect((twice.nodes.root as Pipe).flowAxis).toBe("x");
    expect(validate(twice).ok).toBe(true);
    expect(
      applyCommand(twice, { type: "set-pipe-flow-axis", pipeId: "root", flowAxis: "x" }),
    ).toBe(twice);
  });
});
