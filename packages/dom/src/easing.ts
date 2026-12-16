/**
 * CSS easing parser for the camera scroll tween.
 *
 * Supports the timing functions CSS accepts for transitions/animations:
 * `linear`, `ease`, `ease-in`, `ease-out`, `ease-in-out`,
 * `cubic-bezier(x1, y1, x2, y2)`, `steps(n, position)`, `step-start`,
 * `step-end`, plus `linear()` piecewise stops (the modern CSS linear easing).
 * Unknown strings fall back to the default camera curve.
 */
export type EasingFunction = (t: number) => number;

export const DEFAULT_CAMERA_EASING = "cubic-bezier(.2, .8, .2, 1)";

const KEYWORDS: Record<string, [number, number, number, number]> = {
  ease: [0.25, 0.1, 0.25, 1],
  "ease-in": [0.42, 0, 1, 1],
  "ease-out": [0, 0, 0.58, 1],
  "ease-in-out": [0.42, 0, 0.58, 1],
};

export function parseCssEasing(input: string | undefined): EasingFunction {
  const raw = (input ?? "").trim().toLowerCase();
  if (raw === "" || raw === "linear") return (t) => t;
  if (raw === "step-start") return steps(1, "jump-start");
  if (raw === "step-end") return steps(1, "jump-end");
  if (raw in KEYWORDS) {
    const points = KEYWORDS[raw]!;
    return cubicBezier(points[0], points[1], points[2], points[3]);
  }
  const bezier = /^cubic-bezier\(\s*([^)]*)\)$/.exec(raw);
  if (bezier) {
    const values = bezier[1]!.split(",").map((part) => Number.parseFloat(part.trim()));
    if (values.length === 4 && values.every(Number.isFinite)) {
      const [x1, y1, x2, y2] = values as [number, number, number, number];
      if (x1 >= 0 && x1 <= 1 && x2 >= 0 && x2 <= 1) return cubicBezier(x1, y1, x2, y2);
    }
  }
  const step = /^steps\(\s*([^)]*)\)$/.exec(raw);
  if (step) {
    const parts = step[1]!.split(",").map((part) => part.trim());
    const count = Number.parseInt(parts[0] ?? "", 10);
    if (Number.isFinite(count) && count > 0) {
      const position = (parts[1] || "jump-end").replace(/^["']|["']$/g, "");
      if (
        position === "jump-start" ||
        position === "start" ||
        position === "jump-end" ||
        position === "end" ||
        position === "jump-none" ||
        position === "jump-both"
      ) {
        return steps(count, position === "start" ? "jump-start" : position === "end" ? "jump-end" : position);
      }
    }
  }
  const linearFn = /^linear\(\s*([^)]*)\)$/.exec(raw);
  if (linearFn) {
    const points: { x: number; y: number }[] = [];
    let cursor = 0;
    let ok = true;
    for (const token of linearFn[1]!.split(",")) {
      const pieces = token.trim().split(/\s+/).filter(Boolean);
      if (pieces.length === 0) continue;
      const first = pieces[0]!;
      if (first.endsWith("%")) {
        const x = Number.parseFloat(first) / 100;
        const y = pieces[1] !== undefined ? Number.parseFloat(pieces[1]) : Number.NaN;
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          ok = false;
          break;
        }
        cursor = Math.min(1, Math.max(0, x));
        points.push({ x: cursor, y });
      } else {
        const y = Number.parseFloat(first);
        if (!Number.isFinite(y)) {
          ok = false;
          break;
        }
        let x = cursor;
        if (pieces[1] !== undefined) {
          if (!pieces[1].endsWith("%")) {
            ok = false;
            break;
          }
          x = Number.parseFloat(pieces[1]) / 100;
          if (!Number.isFinite(x)) {
            ok = false;
            break;
          }
        }
        cursor = x;
        points.push({ x: Math.min(1, Math.max(0, x)), y });
      }
    }
    if (ok && points.length >= 2) {
      points.sort((a, b) => a.x - b.x);
      if (points[0]!.x > 0) points.unshift({ x: 0, y: points[0]!.y });
      if (points.at(-1)!.x < 1) points.push({ x: 1, y: points.at(-1)!.y });
      return (t) => {
        const clamped = Math.min(1, Math.max(0, t));
        let index = 0;
        while (index < points.length - 1 && points[index + 1]!.x <= clamped) index += 1;
        const a = points[index]!;
        const b = points[Math.min(points.length - 1, index + 1)]!;
        if (b.x <= a.x) return b.y;
        const local = (clamped - a.x) / (b.x - a.x);
        return a.y + (b.y - a.y) * local;
      };
    }
  }
  const fallback = KEYWORDS["ease"]!;
  return cubicBezier(fallback[0], fallback[1], fallback[2], fallback[3]);
}

function cubicBezier(x1: number, y1: number, x2: number, y2: number): EasingFunction {
  // Standard CSS cubic-bezier: solve x(u) = t, return y(u). Bisection with a
  // few Newton steps is fast and stable for the whole valid x-range.
  const sampleX = (u: number): number => {
    const inv = 1 - u;
    return 3 * inv * inv * u * x1 + 3 * inv * u * u * x2 + u * u * u;
  };
  const sampleY = (u: number): number => {
    const inv = 1 - u;
    return 3 * inv * inv * u * y1 + 3 * inv * u * u * y2 + u * u * u;
  };
  const slopeX = (u: number): number => {
    const inv = 1 - u;
    return 3 * inv * inv * x1 + 6 * inv * u * (x2 - x1) + 3 * u * u * (1 - x2);
  };
  return (t) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    let low = 0;
    let high = 1;
    let u = t;
    for (let i = 0; i < 6; i += 1) {
      const x = sampleX(u);
      if (Math.abs(x - t) < 1e-6) return sampleY(u);
      const slope = slopeX(u);
      if (Math.abs(slope) > 1e-6) {
        const next = u - (x - t) / slope;
        if (next > low && next < high) {
          u = next;
          continue;
        }
      }
      break;
    }
    for (let i = 0; i < 18; i += 1) {
      const x = sampleX(u);
      if (Math.abs(x - t) < 1e-6) break;
      if (x < t) low = u;
      else high = u;
      u = (low + high) / 2;
    }
    return sampleY(u);
  };
}

function steps(
  count: number,
  position: "jump-start" | "jump-end" | "jump-none" | "jump-both",
): EasingFunction {
  return (t) => {
    const clamped = Math.min(1, Math.max(0, t));
    let step: number;
    if (position === "jump-start") step = Math.ceil(clamped * count);
    else if (position === "jump-none") step = Math.floor(clamped * count);
    else if (position === "jump-both") step = Math.floor(clamped * count + 0.5);
    else step = Math.floor(clamped * count);
    if (position === "jump-none") step = Math.min(count - 1, step);
    else if (position === "jump-both") step = Math.min(count, Math.max(0, step));
    else step = Math.min(count, step);
    const divisor = position === "jump-none" ? Math.max(1, count - 1) : position === "jump-both" ? count + 1 : count;
    let value = step / divisor;
    if (position === "jump-both") value = (step + 0) / divisor;
    if (position === "jump-start" && clamped === 0) value = 0;
    if (position === "jump-end" && clamped === 1) value = 1;
    return Math.min(1, Math.max(0, value));
  };
}
