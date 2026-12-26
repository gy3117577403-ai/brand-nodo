import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { detectDrawingTurn } from "./drawing-orientation";
import { turn } from "./drawing-notes";
import { parseDimensions, readDimensions } from "./selection-dimension-reader";

export type DrawingSource = { pdf: PDFDocumentProxy } | { bitmap: ImageBitmap };
export type Size = { width: string; height: string; depth: string };
export type Candidate = Size & { confident: boolean };
export type Crop = { x: number; y: number; width: number; height: number };

// Read text only inside the selected region. Keep separate baselines apart so
// unrelated measurements on adjacent rows cannot form a dimension string.
async function embedded(page: PDFPageProxy, rotation: number, rect: Crop) {
  const viewport = page.getViewport({ scale: 1, rotation });
  const left = rect.x * viewport.width, right = left + rect.width * viewport.width;
  const top = rect.y * viewport.height, bottom = top + rect.height * viewport.height;
  const lines: { y: number; spans: { x: number; s: string }[] }[] = [];
  const content = await page.getTextContent();
  for (const item of content.items) {
    if (!("str" in item) || !item.str.trim()) continue;
    const [a, b, , , e, f] = item.transform;
    const length = Math.hypot(a,b);
    if (!length) continue;
    const [x, y] = viewport.convertToViewportPoint(e, f);
    const [endX, endY] = viewport.convertToViewportPoint(e + a * item.width / length, f + b * item.width / length);
    const mid = y - item.height * .38;
    if (mid < top || mid > bottom || endX <= x || endX < left || x > right || Math.abs(endY-y) > item.height / 2) continue;
    // A single span can also contain a size, base height and a second size.
    // If the selection cuts a span, read the actual pixels instead.
    if (x < left - 1 || endX > right + 1) return [];
    const row = lines.find(l => Math.abs(l.y - mid) < item.height * .45);
    const span = { x, s: item.str };
    if (row) row.spans.push(span);
    else lines.push({ y: mid, spans: [span] });
  }
  return lines.flatMap(row => parseDimensions(row.spans.sort((a,b) => a.x-b.x).map(t => t.s).join("")));
}

export async function readDrawingCrop(source: DrawingSource, pageNumber: number, angle: number, rect: Crop,
  signal: AbortSignal): Promise<{ matches: Candidate[]; preview: string }> {
  const page = "pdf" in source ? await source.pdf.getPage(pageNumber) : undefined;
  signal.throwIfAborted();
  const bitmap = "bitmap" in source ? source.bitmap : undefined;
  const native = page?.getViewport({scale:1}) ?? bitmap!;
  const vertical = (angle % 180 ? native.width : native.height) * rect.height >
    (angle % 180 ? native.height : native.width) * rect.width;
  // The operator can rotate after opening a drawing. Map the same rectangle
  // back to the title-block orientation without moving the visible page.
  if (vertical || angle >= 180) {
    const upright = page ? await detectDrawingTurn(page,signal) : 0;
    signal.throwIfAborted();
    const delta = (upright - angle + 360) % 360;
    if (delta && Boolean(delta % 180) === vertical) {
      const [left,top] = turn(rect.x, rect.y, delta / 90);
      const [right,bottom] = turn(rect.x+rect.width, rect.y+rect.height, delta / 90);
      rect = { x:Math.min(left,right), y:Math.min(top,bottom), width:Math.abs(right-left), height:Math.abs(bottom-top) };
      angle = upright;
    }
  }
  const rotation = ((page?.rotate ?? 0) + angle) % 360;
  const dimensions = page?.getViewport({ scale: 1, rotation }) ?? (rotation % 180
    ? { width: bitmap!.height, height: bitmap!.width } : bitmap!);
  const {width, height} = dimensions;
  const w = width * rect.width, h = height * rect.height;
  // Render just the region at drawing resolution, independent of screen zoom/DPR.
  const scale = Math.min(page ? 3600 / Math.min(width, height) : 2,
    3600 / Math.max(w,h), Math.sqrt(4_000_000/(w*h)));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(w * scale));
  canvas.height = Math.max(1, Math.ceil(h * scale));
  const ctx = canvas.getContext("2d", {willReadFrequently:true})!;
  const x = rect.x * width * scale, y = rect.y * height * scale;
  try {
    if (page) {
      const viewport = page.getViewport({scale, rotation, offsetX:-x, offsetY:-y});
      const render = page.render({ canvas, viewport, background:"white" });
      const cancel = () => render.cancel();
      signal.addEventListener("abort", cancel, {once:true});
      try { await render.promise; } finally { signal.removeEventListener("abort", cancel); }
    } else if (bitmap) {
      ctx.fillStyle = "#fff";
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.translate(width * scale / 2 - x, height * scale / 2 - y);
      ctx.rotate(rotation * Math.PI / 180);
      ctx.scale(scale,scale);
      ctx.drawImage(bitmap, -bitmap.width/2, -bitmap.height/2);
      ctx.resetTransform();
    }
    signal.throwIfAborted();
    const text = page ? await embedded(page, rotation, rect).catch(() => []) : [];
    signal.throwIfAborted();
    const matches = text.length ? text : await readDimensions(canvas, signal);
    signal.throwIfAborted();
    const valid = matches.filter(m => [m.width,m.height,m.depth].every(
      n => /^\d{1,8}(?:\.\d{1,8})?$/.test(n) && Number(n) > 0 && Number(n) <= 100000));
    return { matches: valid, preview: valid.length ? canvas.toDataURL("image/png") : "" };
  } finally {
    canvas.width = canvas.height = 0;
  }
}
