import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { Original } from "./selection-api";

export type Tool = "pen" | "arrow" | "box" | "circle" | "highlight" | "text" | "erase" | "zoom" | "";
export type XY = [number, number];
type Stroke = { tool: Tool; points: XY[]; color: string; width: number; text?: string; angle?: number };
type Edits = { current: Stroke[]; past: Stroke[][]; future: Stroke[][] };

export function drawingKey(file?: Original) {
  if (!file || typeof document === "undefined") return "";
  const account = JSON.parse(document.getElementById("nodo-account")?.textContent || "null");
  if (!account?.id) return "";
  return "nodo.viewer.1." + JSON.stringify([account.previewDraftSpace || account.draftSpace || account.role,
    account.id, file.id, file.sha256]);
}

export function readDrawing<T>(key: string, fallback: T): T {
  try { return key ? JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback : fallback; }
  catch { return fallback; }
}
export function writeDrawing(key: string, value: unknown) {
  if (!key) return false;
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch { return false; }
}

export function turn(x: number, y: number, quarter: number): XY {
  switch ((quarter % 4 + 4) % 4) {
    case 1: return [1 - y, x];
    case 2: return [1 - x, 1 - y];
    case 3: return [y, 1 - x];
    default: return [x, y];
  }
}

// Page-relative coordinates are stored before any user or automatic turn.
function paintStroke(ctx: CanvasRenderingContext2D, item: Stroke, w: number, h: number) {
  const [start, end] = [item.points[0], item.points.at(-1)!];
  const x = start[0] * w, y = start[1] * h, u = end[0] * w, v = end[1] * h;
  const unit = Math.min(w, h) / 640;
  ctx.save();
  ctx.lineWidth = item.width * unit;
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.fillStyle = ctx.strokeStyle = item.color;
  ctx.beginPath();
  switch (item.tool) {
    case "circle":
      ctx.ellipse((x + u) / 2, (y + v) / 2, Math.abs(x - u) / 2, Math.abs(y - v) / 2, 0, 0, Math.PI * 2);
      break;
    case "text":
      ctx.translate(x, y);
      ctx.rotate(-(item.angle ?? 0) * Math.PI / 180);
      ctx.font = "600 " + (14 + item.width * 1.5) * unit + "px system-ui, sans-serif";
      ctx.textBaseline = "top";
      ctx.fillText(item.text ?? "", 0, 0);
      break;
    case "zoom":
      ctx.setLineDash([6 * unit, 4 * unit]);
      ctx.globalAlpha = .15;
      ctx.fillRect(x, y, u - x, v - y);
      ctx.globalAlpha = 1;
      ctx.rect(x, y, u - x, v - y);
      break;
    case "box":
      ctx.rect(x, y, u - x, v - y);
      break;
    case "arrow": {
      const a = Math.atan2(v - y, u - x), len = (8 + item.width * 2) * unit;
      ctx.moveTo(x, y); ctx.lineTo(u, v);
      for (const angle of [a - .46, a + .46]) {
        ctx.moveTo(u, v); ctx.lineTo(u - len * Math.cos(angle), v - len * Math.sin(angle));
      }
      break;
    }
    default:
      if (item.tool === "highlight") { ctx.globalAlpha = .33; ctx.lineWidth *= 7; }
      ctx.moveTo(x, y);
      for (const [nx, ny] of item.points) ctx.lineTo(nx * w, ny * h);
  }
  ctx.stroke();
  ctx.restore();
}

export function paintNotes(canvas: HTMLCanvasElement, items: Stroke[], angle: number) {
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!items.length) return;
  ctx.save();
  const [ox, oy] = turn(0, 0, angle / 90);
  ctx.translate(canvas.width * ox, canvas.height * oy);
  ctx.rotate(angle * Math.PI / 180);
  const sideways = angle % 180 !== 0;
  for (const item of items) paintStroke(ctx, item, sideways ? canvas.height : canvas.width, sideways ? canvas.width : canvas.height);
  ctx.restore();
}

export function useDrawingNotes(scope: string, page: number) {
  const history = useRef(new Map<number, Edits>());
  const [tool, setTool] = useState<Tool>("");
  const [color, setColor] = useState("#db3e3e");
  const [width, setWidth] = useState(2);
  const [visible, setVisible] = useState(true);
  const [failure, setFailure] = useState("");
  const [, refresh] = useState(0);
  const key = (n: number) => scope && scope + ".marks." + n;
  const read = (n: number) => history.current.get(n)?.current ?? readDrawing<Stroke[]>(key(n), []);
  if (!history.current.has(page)) history.current.set(page, { current: read(page), past: [], future: [] });
  const state = history.current.get(page)!;
  function save(items: Stroke[]) {
    state.current = items;
    setFailure(writeDrawing(key(page), items.length ? items : null) ? "" : "批注尚未保存到本机，请先导出副本。");
    refresh(n => n + 1);
  }
  function change(items: Stroke[]) {
    state.past = [...state.past.slice(-39), state.current];
    state.future = [];
    save(items);
  }
  function undo() {
    if (!state.past.length) return;
    state.future.push(state.current);
    save(state.past.pop()!);
  }
  function redo() {
    if (!state.future.length) return;
    state.past.push(state.current);
    save(state.future.pop()!);
  }
  function select(t: Tool) {
    if (t) setVisible(true);
    if (t === "highlight" && color === "#db3e3e") setColor("#ffbd17");
    setTool(t);
  }
  return { tool, select, visible, setVisible, color, setColor, width, setWidth, failure, state, change, undo, redo, read };
}

export type Notes = ReturnType<typeof useDrawingNotes>;

export function DrawingLayer({ notes, angle, onZoom, blocking }: {
  notes: Notes; angle: number; onZoom: (center: XY, width: number, height: number) => void; blocking: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const current = useRef<Stroke | null>(null);
  const [textPoint, setTextPoint] = useState<XY | null>(null);
  const textInput = useRef<HTMLInputElement>(null);
  const { tool, color, width, state, visible } = notes;
  function paint() {
    if (!canvas.current) return;
    const strokes = visible ? state.current : [];
    paintNotes(canvas.current, current.current ? [...strokes, current.current] : strokes, angle);
  }
  useLayoutEffect(() => {
    const el = canvas.current!;
    const resize = () => {
      const w = el.clientWidth, h = el.clientHeight;
      if (!w || !h) return;
      const scale = Math.min(devicePixelRatio || 1, 4096 / Math.max(w, h), Math.sqrt(8500000 / (w * h)));
      el.width = Math.round(w * scale);
      el.height = Math.round(h * scale);
      paint();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();
    return () => observer.disconnect();
  }, [angle, state, visible]);
  useLayoutEffect(paint, [state.current, angle, visible]);
  useEffect(() => {
    current.current = null;
    setTextPoint(null);
    paint();
  }, [tool, blocking, angle]);
  function point(event: ReactPointerEvent): XY {
    const bounds = canvas.current!.getBoundingClientRect();
    const value = (p: number) => Math.round(Math.min(1, Math.max(0, p)) * 100000) / 100000;
    return turn(value((event.clientX - bounds.left) / bounds.width), value((event.clientY - bounds.top) / bounds.height), -angle / 90);
  }
  function down(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (!event.isPrimary || event.button !== 0 || !tool || blocking) return;
    event.preventDefault();
    if (textPoint) { textInput.current?.blur(); return; }
    const start = point(event);
    if (tool === "text") { setTextPoint(start); return; }
    if (tool === "erase") {
      const el = event.currentTarget, stamp = document.createElement("canvas");
      stamp.width = el.width; stamp.height = el.height;
      const [x,y] = turn(...start, angle / 90);
      const ctx = stamp.getContext("2d", { willReadFrequently: true })!;
      const radius = Math.max(4, Math.round(stamp.width / el.clientWidth * 6));
      for (let i = state.current.length - 1; i >= 0; i--) {
        paintNotes(stamp, [state.current[i]], angle);
        const pixels = ctx.getImageData(stamp.width * x - radius, stamp.height * y - radius, radius * 2, radius * 2).data;
        if (pixels.some((n, j) => j % 4 === 3 && n > 0)) {
          notes.change(state.current.filter((_, j) => i !== j));
          break;
        }
      }
      return;
    }
    current.current = { tool, color: tool === "zoom" ? "#13858d" : color, width, points: [start] };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function move(event: ReactPointerEvent<HTMLCanvasElement>) {
    const item = current.current;
    if (!item || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    if (item.tool === "pen" || item.tool === "highlight") item.points.push(point(event));
    else item.points[1] = point(event);
    paint();
  }
  function end(event: ReactPointerEvent<HTMLCanvasElement>) {
    const item = current.current;
    if (!item || !event.isPrimary) return;
    current.current = null;
    const first = item.points[0], last = point(event);
    if (item.tool === "zoom") {
      const [x, y] = turn(...first, angle / 90);
      const [u, v] = turn(...last, angle / 90);
      if (Math.abs(u - x) > .005 && Math.abs(v - y) > .005) {
        onZoom([(u + x) / 2, (v + y) / 2], Math.abs(u - x), Math.abs(v - y));
        notes.select("");
      }
    } else if (item.points.length > 1 || Math.hypot(first[0]-last[0], first[1]-last[1]) > .001) {
      item.points.push(last);
      notes.change([...state.current, item]);
    }
    paint();
  }
  const anchor = textPoint && turn(...textPoint, angle / 90);
  return <>
    <canvas ref={canvas} className="drawing-notes-layer" data-tool={blocking ? "" : tool}
      onPointerDown={down} onPointerMove={move} onPointerUp={end}
      onLostPointerCapture={() => { current.current = null; paint(); }}
      onPointerCancel={() => { current.current = null; paint(); }} />
    {anchor && textPoint && <input ref={textInput} autoFocus placeholder="输入文字，回车保存" aria-label="批注文字"
      className="drawing-note-input" maxLength={200}
      style={{ left: "min(" + anchor[0] * 100 + "%, 100% - 172px)", top: "min(" + anchor[1] * 100 + "%, 100% - 34px)", color }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter" || event.key === "Escape") {
          event.stopPropagation(); event.preventDefault();
          if (event.key === "Escape") event.currentTarget.value = "";
          event.currentTarget.blur();
        }
      }}
      onBlur={event => {
        const text = event.target.value.trim();
        if (text) notes.change([...state.current, { tool: "text", color, width, text, points: [textPoint], angle }]);
        setTextPoint(null);
      }} />}
  </>;
}
