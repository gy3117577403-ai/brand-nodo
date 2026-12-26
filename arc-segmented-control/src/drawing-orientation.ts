import type { PDFPageProxy } from "pdfjs-dist";

type Turn = 0 | 90 | 180 | 270;

// At thumbnail scale, ignore the outer paper edge and look for a long rule
// within the margin. A binding margin alone is not sufficient to rotate.
function margin(ink: Uint8Array, start: number, inward: number, along: number, depth: number, length: number) {
  for (let i = 3; i < depth * 0.16; i++) {
    let hits = 0;
    for (let j = 0, p = start + i * inward; j < length; j++, p += along) hits += ink[p];
    if (hits >= length * 0.6) return i;
  }
  return -1;
}

// Count separate rules attached to the frame, bridging small rendering gaps.
function rules(ink: Uint8Array, corner: number, across: number, along: number,
  depth: number, length: number, minimum: number) {
  let count = 0, last = 0, longest = 0;
  for (let i = 4; i < depth; i++) {
    const start = corner + i * across;
    let end = 0;
    for (let j = 3; j < length && j - end <= 4; j++) {
      if (ink[start + j * along]) end = j;
    }
    if (end < minimum) continue;
    if (i - last > 2) count++;
    last = i;
    longest = Math.max(longest, end);
  }
  return { count, longest };
}

// Read each corner as a possible lower right. Title blocks are wide, ruled in
// both directions, and filled with short strokes even when CAD text is outlined.
function titleBlock(ink: Uint8Array, corner: number, left: number, up: number,
  width: number, shortSide: number, hasBinding: boolean) {
  const depth = shortSide * 0.35;
  const span = width * 0.65;
  const rows = rules(ink, corner, up, left, depth, span, width * 0.16);
  const columns = rules(ink, corner, left, up, span, depth, shortSide * 0.045);
  const required = hasBinding ? 2 : 3;
  if (rows.count < required || columns.count < required ||
      rows.longest < width * 0.24 || rows.longest < columns.longest * 1.4) return false;

  // Count starts of short strokes in the cells, excluding vertical grid lines.
  let strokes = 0;
  const w = Math.min(rows.longest, 0.4 * width);
  const h = Math.min(columns.longest, 0.18 * shortSide);
  for (let y = 4; y < h; y++) {
    for (let x = 4, p = corner + y * up + x * left; x < w; x++, p += left) {
      if (ink[p] && !ink[p - left] && !(ink[p + 3 * up] && ink[p - 3 * up])) strokes++;
    }
  }
  return strokes > w * h * 0.005;
}

function infer(ink: Uint8Array, w: number, h: number): Turn {
  const left = margin(ink, 0, 1, w, w, h);
  const right = margin(ink, w - 1, -1, w, w, h);
  const top = margin(ink, 0, w, 1, h, w);
  const bottom = margin(ink, (h - 1) * w, -w, 1, h, w);
  const gaps = [left, bottom, right, top];
  if (gaps.includes(-1)) return 0;
  const x = w - 1 - right, y = h - 1 - bottom;
  const shortSide = Math.min(x - left, y - top);
  const [largest, second] = [...gaps].sort((a, b) => b - a);
  const hasBinding = largest - second > shortSide * 0.04;

  // Clockwise corrections of 0, 90, 180, 270 degrees expressed as index
  // strides. Sampling the original raster avoids three extra rotated copies.
  const corners = [
    [y * w + x, -1, -w, x - left],
    [top * w + x, w, -1, y - top],
    [top * w + left, 1, w, x - left],
    [y * w + left, -w, 1, y - top],
  ] as const;
  let turn: Turn | undefined;
  for (const [index, [origin, across, up, width]] of corners.entries()) {
    if (!titleBlock(ink, origin, across, up, width, shortSide, hasBinding)) continue;
    if (turn !== undefined || (hasBinding && gaps[index] !== largest)) return 0;
    turn = ([0, 90, 180, 270] as const)[index];
  }
  return turn ?? 0;
}

/** Additional clockwise turn after PDF.js applies the page's embedded rotation. */
export async function detectDrawingTurn(page: PDFPageProxy, signal: AbortSignal): Promise<Turn> {
  if (signal.aborted) return 0;
  let canvas: HTMLCanvasElement | undefined;
  try {
    const { width, height } = page.getViewport({ scale: 1 });
    const scale = 640 / Math.max(width, height);
    if (!Number.isFinite(scale) || Math.min(width, height) * scale < 160) return 0;
    const viewport = page.getViewport({ scale });
    canvas = document.createElement("canvas");
    const w = canvas.width = Math.ceil(viewport.width);
    const h = canvas.height = Math.ceil(viewport.height);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return 0;
    const task = page.render({ canvas, viewport, background: "white" });
    const cancel = () => task.cancel();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      await task.promise;
    } finally {
      signal.removeEventListener("abort", cancel);
    }
    if (signal.aborted) return 0;
    const { data } = context.getImageData(0, 0, w, h);
    const ink = new Uint8Array(w * h);
    for (let i = 0; i < ink.length; i++) {
      const p = i * 4;
      if (Math.min(data[p], data[p + 1], data[p + 2]) < 232) ink[i] = 1;
    }
    return infer(ink, w, h);
  } catch {
    return 0;
  } finally {
    if (canvas) canvas.width = canvas.height = 0;
  }
}
