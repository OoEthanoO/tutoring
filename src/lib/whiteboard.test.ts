import { describe, expect, it } from "vitest";
import {
  maxStrokeNumbers,
  readBoardOp,
  readBoardState,
  replayBoard,
  strokeAt,
  strokesOnPage,
  type BoardOp,
  type Stroke,
} from "@/lib/whiteboard";

const stroke = (id: string, page = 0, points = [0.1, 0.1, 0.5, 0.2, 0.1, 0.5]): Stroke => ({
  id,
  page,
  color: "#111827",
  width: 4,
  points,
});

describe("readBoardOp", () => {
  it("accepts a stroke and rounds its points", () => {
    const op = readBoardOp({ kind: "stroke", stroke: { ...stroke("stroke-1"), points: [0.123456, 0.5, 0.5] } });
    expect(op).toEqual({ kind: "stroke", stroke: { ...stroke("stroke-1"), points: [0.1235, 0.5, 0.5] } });
  });
  it("refuses strokes that are malformed, off the board or too long", () => {
    expect(readBoardOp({ kind: "stroke", stroke: { ...stroke("stroke-1"), points: [0.1, 0.2] } })).toBeNull();
    expect(readBoardOp({ kind: "stroke", stroke: { ...stroke("stroke-1"), points: [5, 0.2, 0.5] } })).toBeNull();
    expect(readBoardOp({ kind: "stroke", stroke: { ...stroke("stroke-1"), color: "red" } })).toBeNull();
    expect(readBoardOp({ kind: "stroke", stroke: { ...stroke("x") } })).toBeNull();
    expect(readBoardOp({ kind: "stroke", stroke: { ...stroke("stroke-1", 99) } })).toBeNull();
    expect(
      readBoardOp({ kind: "stroke", stroke: { ...stroke("stroke-1"), points: new Array(maxStrokeNumbers + 3).fill(0.5) } })
    ).toBeNull();
  });
  it("reads erase and clear", () => {
    expect(readBoardOp({ kind: "erase", strokeId: "stroke-1", page: 0 })).toEqual({ kind: "erase", strokeId: "stroke-1", page: 0 });
    expect(readBoardOp({ kind: "clear", page: 2 })).toEqual({ kind: "clear", page: 2 });
    expect(readBoardOp({ kind: "erase", strokeId: "<script>", page: 0 })).toBeNull();
    expect(readBoardOp({ kind: "nonsense", page: 0 })).toBeNull();
  });
});

describe("readBoardState", () => {
  it("needs the page to exist", () => {
    expect(readBoardState({ isOpen: true, page: 1, pageCount: 2 })).toEqual({ isOpen: true, page: 1, pageCount: 2 });
    expect(readBoardState({ isOpen: true, page: 2, pageCount: 2 })).toBeNull();
    expect(readBoardState({ isOpen: true, page: 0, pageCount: 0 })).toBeNull();
  });
});

describe("replayBoard", () => {
  const ops: BoardOp[] = [
    { kind: "stroke", stroke: stroke("stroke-a") },
    { kind: "stroke", stroke: stroke("stroke-b") },
    { kind: "stroke", stroke: stroke("stroke-c", 1) },
    { kind: "erase", strokeId: "stroke-a", page: 0 },
  ];
  it("replays strokes and erasures in order", () => {
    const board = replayBoard(ops);
    expect(strokesOnPage(board, 0).map((s) => s.id)).toEqual(["stroke-b"]);
    expect(strokesOnPage(board, 1).map((s) => s.id)).toEqual(["stroke-c"]);
  });
  it("clears one page only", () => {
    const board = replayBoard([...ops, { kind: "clear", page: 0 }]);
    expect(strokesOnPage(board, 0)).toEqual([]);
    expect(strokesOnPage(board, 1)).toHaveLength(1);
  });
  it("gives the same board when a stroke arrives twice", () => {
    const once = replayBoard(ops);
    const twice = replayBoard(ops, replayBoard(ops.slice(0, 3)));
    expect([...twice.keys()]).toEqual([...once.keys()]);
  });
});

describe("strokeAt", () => {
  const strokes = [stroke("stroke-a"), stroke("stroke-b", 0, [0.5, 0.5, 0.5, 0.6, 0.6, 0.5])];
  it("finds the stroke under the eraser, along a segment as well as at its points", () => {
    expect(strokeAt(strokes, 0.15, 0.1)?.id).toBe("stroke-a");
    expect(strokeAt(strokes, 0.55, 0.55)?.id).toBe("stroke-b");
  });
  it("finds nothing on empty board", () => {
    expect(strokeAt(strokes, 0.9, 0.9)).toBeNull();
  });
});
