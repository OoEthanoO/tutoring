/**
 * The class whiteboard as data: a log of operations (a stroke drawn, a stroke
 * erased, a page cleared) that anyone can replay into what is on each page.
 * The same replay runs in a tutor's tablet, in every student's page and in
 * the recording, so they cannot drift apart. Pure, so it can be tested.
 *
 * A stroke's points are x, y, pressure triples, with x and y as fractions of
 * the board (0 to 1) so every screen size draws the same picture.
 */

export const boardAspect = 16 / 10;
export const maxBoardPages = 30;
export const maxStrokeNumbers = 9000; // 3,000 points
export const maxOpsPerRequest = 60;

export const boardColours = ["#111827", "#dc2626", "#2563eb", "#16a34a", "#d97706", "#7c3aed"] as const;
export const boardWidths = [2, 4, 8] as const;

export type Stroke = {
  id: string;
  page: number;
  color: string;
  width: number;
  points: number[];
};

export type BoardOp =
  | { kind: "stroke"; stroke: Stroke }
  | { kind: "erase"; strokeId: string; page: number }
  | { kind: "clear"; page: number };

export type BoardState = { isOpen: boolean; page: number; pageCount: number };

export const defaultBoardState: BoardState = { isOpen: false, page: 0, pageCount: 1 };

const strokeIdPattern = /^[A-Za-z0-9_-]{6,40}$/;
const colourPattern = /^#[0-9a-fA-F]{6}$/;

const readPage = (value: unknown): number | null => {
  const page = Number(value);
  return Number.isInteger(page) && page >= 0 && page < maxBoardPages ? page : null;
};

/** One operation from a request body, or null when it is not a valid one. */
export const readBoardOp = (value: unknown): BoardOp | null => {
  if (!value || typeof value !== "object") return null;
  const op = value as Record<string, unknown>;
  const page = readPage(op.page ?? (op.stroke as Record<string, unknown> | undefined)?.page);
  if (page === null) return null;
  if (op.kind === "clear") return { kind: "clear", page };
  if (op.kind === "erase") {
    return typeof op.strokeId === "string" && strokeIdPattern.test(op.strokeId)
      ? { kind: "erase", strokeId: op.strokeId, page }
      : null;
  }
  if (op.kind !== "stroke" || !op.stroke || typeof op.stroke !== "object") return null;
  const stroke = op.stroke as Record<string, unknown>;
  const points = stroke.points;
  const width = Number(stroke.width);
  if (
    typeof stroke.id !== "string" ||
    !strokeIdPattern.test(stroke.id) ||
    typeof stroke.color !== "string" ||
    !colourPattern.test(stroke.color) ||
    !Number.isFinite(width) ||
    width < 1 ||
    width > 40 ||
    !Array.isArray(points) ||
    points.length < 3 ||
    points.length % 3 !== 0 ||
    points.length > maxStrokeNumbers ||
    !points.every((n) => typeof n === "number" && Number.isFinite(n) && n >= -0.05 && n <= 1.05)
  ) {
    return null;
  }
  return {
    kind: "stroke",
    stroke: {
      id: stroke.id,
      page,
      color: stroke.color.toLowerCase(),
      width,
      // Four decimals is a tenth of a pixel on a 1600-wide board.
      points: (points as number[]).map((n) => Math.round(n * 10000) / 10000),
    },
  };
};

export const readBoardState = (value: unknown): BoardState | null => {
  if (!value || typeof value !== "object") return null;
  const state = value as Record<string, unknown>;
  const pageCount = Number(state.pageCount);
  const page = readPage(state.page);
  if (page === null || !Number.isInteger(pageCount) || pageCount < 1 || pageCount > maxBoardPages || page >= pageCount) {
    return null;
  }
  return { isOpen: state.isOpen === true, page, pageCount };
};

/** What is on every page after the operations, in drawing order. */
export const replayBoard = (ops: BoardOp[], onto: Map<string, Stroke> = new Map()): Map<string, Stroke> => {
  for (const op of ops) {
    if (op.kind === "stroke") {
      onto.set(op.stroke.id, op.stroke);
    } else if (op.kind === "erase") {
      onto.delete(op.strokeId);
    } else {
      for (const [id, stroke] of onto) {
        if (stroke.page === op.page) onto.delete(id);
      }
    }
  }
  return onto;
};

export const strokesOnPage = (strokes: Map<string, Stroke>, page: number): Stroke[] =>
  [...strokes.values()].filter((stroke) => stroke.page === page);

/** The stroke under a point (fractions of the board), topmost first: what the eraser removes. */
export const strokeAt = (
  strokes: Stroke[],
  x: number,
  y: number,
  /** Reach, as a fraction of the board's width. */
  reach = 0.012
): Stroke | null => {
  for (let index = strokes.length - 1; index >= 0; index -= 1) {
    const { points } = strokes[index];
    for (let i = 0; i < points.length; i += 3) {
      const ax = points[i];
      const ay = points[i + 1] / boardAspect;
      const bx = i + 3 < points.length ? points[i + 3] : ax;
      const by = i + 3 < points.length ? points[i + 4] / boardAspect : ay;
      // Distance from the point to the segment a-b, in width units.
      const px = x;
      const py = y / boardAspect;
      const dx = bx - ax;
      const dy = by - ay;
      const lengthSq = dx * dx + dy * dy;
      const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSq));
      const distance = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
      if (distance <= reach) return strokes[index];
    }
  }
  return null;
};
