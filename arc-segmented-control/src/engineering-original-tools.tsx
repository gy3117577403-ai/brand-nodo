import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { ChevronLeft, ChevronRight, Columns2, Download, FileText, Focus, Maximize2, Minimize2,
  Minus, Plus, RotateCcw, RotateCw, ScanLine, ScanSearch, Undo2, X } from "lucide-react";
import { ButtonGroup } from "./arc/button-group/button-group";
import { FloatingDock, useFocusView } from "./drawing-tools";
import { workspaceLogin } from "./preview-account-switch";
import { canPreviewDrawing } from "./selection-drawing";
import { DrawingThreads } from "./drawing-threads";
import { capturePng, pageSize, readOriginal, renderRegion, wholePage, type DrawingRegion,
  type OriginalPage, type OriginalSource, type Rotation } from "./engineering-original-source";
import "./engineering-original-tools.css";

export type DrawingCapture = {
  fileId: string;
  name: string;
  page: number;
  rotation: Rotation;
  region: DrawingRegion;
  png: File;
  pageSource?: OriginalPage;
};
type Props = {
  fileId: string; name: string; url: string; revision: string; active: boolean; split: boolean;
  onSplit: () => void; onClose: () => void; onCapture?: (selection: DrawingCapture) => void; disabledReason?: string;
};

type Point = { x: number; y: number };
type Mode = "pan" | "zoom" | "capture";
type View = Point & { page: number; zoom: number; rotation: Rotation };
type Gesture = { id: number; start: Point; from: View; mode: Mode };
const center = { x: .5, y: .5, zoom: 1 };
const home: View = { ...center, page: 1, rotation: 0 };
const clamp = (value: number, min = 0, max = 1) => Math.max(min, Math.min(max, value));
const magnification = (value: number) => clamp(value, .25, 24);

function restore(key: string): View {
  try {
    const stored: View = JSON.parse(sessionStorage.getItem(key) || "null");
    if (stored && Number.isInteger(stored.page) && stored.page > 0 &&
        [0, 90, 180, 270].includes(stored.rotation) && [stored.zoom, stored.x, stored.y].every(Number.isFinite)) {
      return { rotation: stored.rotation, page: stored.page, zoom: magnification(stored.zoom), x: clamp(stored.x), y: clamp(stored.y) };
    }
  } catch { /* Transient view if session storage is disabled. */ }
  return home;
}

function LoadingTime({ label }: { label: string }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const start = performance.now();
    const timer = window.setInterval(() => setElapsed((performance.now() - start) / 1000), 250);
    return () => clearInterval(timer);
  }, []);
  return <span className="eng-original-status drawing-glass" role="status">{label} · {elapsed.toFixed(1)} 秒</span>;
}

export function OriginalTools(props: Props) {
  const job = new URLSearchParams(location.search).get("cabinetProject");
  const viewKey = "nodo.original." + JSON.stringify([workspaceLogin()?.id, job, props.fileId, props.revision]);
  return <OriginalReview key={viewKey} {...props} viewKey={viewKey}/>;
}

function OriginalReview({ fileId, name, revision, url, active, split, onSplit, onClose, onCapture, disabledReason, viewKey }: Props & { viewKey: string }) {
  const host = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null), paper = useRef<HTMLCanvasElement>(null);
  const board = useRef<HTMLDivElement>(null);
  const { focused, toggle } = useFocusView(host);
  const [view, setView] = useState(() => restore(viewKey));
  const [mode, setMode] = useState<Mode>("pan");
  const [box, setBox] = useState<DrawingRegion>();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [source, setSource] = useState<OriginalSource>();
  const [sheet, setSheet] = useState<{ page: OriginalPage; number: number }>();
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [attempt, retry] = useState(0);
  const [rendered, setRendered] = useState("");
  const [rendering, setRendering] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const gesture = useRef<Gesture | null>(null);
  const capture = useRef<AbortController | null>(null);
  const { page, rotation, zoom } = view;
  const pages = source && "numPages" in source ? source.numPages : 1;
  const current = sheet?.number === page ? sheet.page : undefined;
  const canvasKey = [page, rotation, attempt].join("/");
  const ready = !!current && rendered === canvasKey && !error;
  const preview = canPreviewDrawing(name);
  const canCapture = !!onCapture && !disabledReason;
  const natural = current ? pageSize(current, rotation) : { width: 1, height: 1 };
  const fit = Math.max(.0001, Math.min((size.width - 18) / natural.width, (size.height - 18) / natural.height));
  const fitW = natural.width * fit, fitH = natural.height * fit;
  const width = fitW * zoom, height = fitH * zoom;
  const offsetX = size.width / 2 - view.x * width, offsetY = size.height / 2 - view.y * height;
  const resolution = Math.min(5200, Math.ceil(Math.max(width, height) * Math.min(2, devicePixelRatio || 1)));

  useEffect(() => {
    if (!preview) return;
    const controller = new AbortController();
    setError(""); setSource(undefined); setSheet(undefined); setRendered("");
    void readOriginal(url, name, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      const count = "numPages" in data ? data.numPages : 1;
      setView(old => old.page <= count ? old : home);
      setSource(data);
    }).catch(() => {
      if (!controller.signal.aborted) setError("原图读取失败，请重试或下载原件。");
    });
    return () => controller.abort();
  }, [url, name, attempt, preview]);

  useEffect(() => {
    if (!source) return;
    let disposed = false;
    if ("getPage" in source) {
      void source.getPage(page).then(data => {
        if (!disposed) setSheet({ page: data, number: page });
      }).catch(() => { if (!disposed) setError("此页读取失败，请重试。"); });
    } else setSheet({ page: source, number: 1 });
    return () => { disposed = true; };
  }, [source, page]);

  useLayoutEffect(() => {
    if (!active) return;
    const node = stage.current!;
    const observer = new ResizeObserver(() => {
      if (node.clientWidth && node.clientHeight) setSize({ width: node.clientWidth, height: node.clientHeight });
    });
    observer.observe(node);
    node.focus({ preventScroll: true });
    return () => observer.disconnect();
  }, [active]);

  // Scale the previous frame immediately on wheel gestures, then paint a sharp version.
  useEffect(() => {
    if (!current || !active || !size.width || !size.height) return;
    const controller = new AbortController();
    setRendering(true);
    const timer = window.setTimeout(async () => {
      try {
        const image = await renderRegion(current, rotation, wholePage, resolution, controller.signal);
        const node = paper.current;
        if (!node || controller.signal.aborted) return;
        node.width = image.width; node.height = image.height;
        node.getContext("2d")!.drawImage(image, 0, 0);
        setRendered(canvasKey);
      } catch {
        if (!controller.signal.aborted) setError("绘制失败，请重试。");
      } finally {
        if (!controller.signal.aborted) setRendering(false);
      }
    }, ready ? 110 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [active, current, rotation, resolution, canvasKey, size.width, size.height]);

  useEffect(() => {
    const save = () => {
      try { sessionStorage.setItem(viewKey, JSON.stringify(view)); } catch { /* Private browsing. */ }
    };
    const timer = window.setTimeout(save, 150);
    window.addEventListener("pagehide", save);
    return () => { clearTimeout(timer); window.removeEventListener("pagehide", save); };
  }, [view, viewKey]);
  const lastView = useRef(view);
  useLayoutEffect(() => { lastView.current = view; }, [view]);
  useLayoutEffect(() => () => {
    capture.current?.abort();
    try { sessionStorage.setItem(viewKey, JSON.stringify(lastView.current)); } catch { /* Private browsing. */ }
  }, [viewKey]);

  function clearGesture() {
    gesture.current = null;
    setBox(undefined);
  }
  function leaveTool() {
    capture.current?.abort();
    capture.current = null;
    setCapturing(false); setMode("pan"); setFeedback(""); clearGesture();
  }
  useLayoutEffect(() => {
    if (!active) {
      leaveTool();
      if (focused) toggle();
    } else if (mode === "capture" && !canCapture) leaveTool();
  }, [active, focused, canCapture, mode, toggle]);

  useEffect(() => {
    const node = stage.current!;
    if (!active || !ready) return;
    function scroll(event: WheelEvent) {
      event.preventDefault();
      if (gesture.current || capturing || !event.deltaY) return;
      const rect = node.getBoundingClientRect();
      const dx = event.clientX - rect.left - rect.width / 2, dy = event.clientY - rect.top - rect.height / 2;
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1);
      setView(old => {
        const next = magnification(old.zoom * Math.exp(-clamp(delta, -220, 220) / 500));
        const factor = 1 / old.zoom - 1 / next;
        return { ...old, zoom: next, x: clamp(old.x + dx * factor / fitW), y: clamp(old.y + dy * factor / fitH) };
      });
    }
    node.addEventListener("wheel", scroll, { passive: false });
    return () => node.removeEventListener("wheel", scroll);
  }, [active, ready, fitW, fitH, capturing]);

  function turn(clockwise: boolean) {
    clearGesture();
    setView(v => ({ ...v, rotation: (v.rotation + (clockwise ? 90 : 270)) % 360 as Rotation,
      x: clockwise ? 1 - v.y : v.y, y: clockwise ? v.x : 1 - v.x }));
  }
  function changeZoom(factor: number) {
    setView(v => ({ ...v, zoom: magnification(v.zoom * factor) }));
  }
  function fitPage(reset = false) {
    leaveTool();
    setView(v => ({ ...v, ...center, rotation: reset ? 0 : v.rotation }));
  }
  function switchMode(next: Mode) {
    clearGesture(); setFeedback(""); setMode(mode === next ? "pan" : next);
    stage.current?.focus({ preventScroll: true });
  }
  function switchPage(number: number) {
    leaveTool();
    setView(v => ({ ...v, ...center, page: number }));
  }
  function pointer(event: PointerEvent) {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }
  function region(start: Point, end: Point): DrawingRegion {
    const x1 = clamp((start.x - offsetX) / width), y1 = clamp((start.y - offsetY) / height);
    const x2 = clamp((end.x - offsetX) / width), y2 = clamp((end.y - offsetY) / height);
    return { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x1 - x2), height: Math.abs(y1 - y2) };
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const d = gesture.current;
    if (d?.id !== event.pointerId) return;
    const end = pointer(event);
    if (d.mode === "pan") {
      setView({ ...d.from, x: clamp(d.from.x - (end.x - d.start.x) / width), y: clamp(d.from.y - (end.y - d.start.y) / height) });
    } else setBox(region(d.start, end));
  }
  async function finish(event: PointerEvent<HTMLDivElement>) {
    const d = gesture.current;
    if (d?.id !== event.pointerId) return;
    clearGesture();
    if (d.mode === "pan" || !ready || !current) return;
    const area = region(d.start, pointer(event));
    if (area.width * width < 5 || area.height * height < 5) {
      setFeedback("请拖动框选图纸中的区域。");
      return;
    }
    if (d.mode === "zoom") {
      setView({ ...view, zoom: magnification(Math.min((size.width - 28) / (fitW * area.width),
        (size.height - 28) / (fitH * area.height))), x: area.x + area.width / 2, y: area.y + area.height / 2 });
      leaveTool();
      return;
    }
    if (!canCapture || capture.current) return;
    const controller = new AbortController();
    capture.current = controller;
    setCapturing(true); setBox(area);
    try {
      const png = await capturePng(current, rotation, area, name, page, controller.signal);
      if (controller.signal.aborted) return;
      if (focused) toggle();
      onCapture({ fileId, name, page, rotation, region: area, png, pageSource: current });
      setMode("pan");
    } catch (err) {
      if (!controller.signal.aborted) setFeedback(err instanceof Error ? err.message : "未能提取选区，请重新框选。");
    } finally {
      if (controller === capture.current) { capture.current = null; setCapturing(false); setBox(undefined); }
    }
  }

  const loading = capturing ? "提取孔组" : !source ? "读取原图" : !ready || rendering && !box ? "绘制原图" : "";
  const unavailable = disabledReason || (!onCapture ? "当前状态仅可核对原图" : "");
  return <div ref={host} className="eng-original-review" tabIndex={-1} aria-label="客户原图"
    onKeyDown={event => {
      if (!active || event.defaultPrevented || event.nativeEvent.isComposing ||
          !event.currentTarget.contains(event.target as Node) || document.querySelector('[role="dialog"],[role="alertdialog"]')) return;
      if (event.key === "Escape") {
        event.preventDefault(); event.stopPropagation();
        if (mode !== "pan" || box || capturing) leaveTool();
        else if (focused) toggle();
        else onClose();
      }
      if (event.ctrlKey || event.metaKey) event.stopPropagation();
    }}>
    <div className="eng-original-top">
      <FileText size={16} aria-hidden="true"/>
      <strong title={name}>{name}</strong>
      {revision && <span>{revision}</span>}
      {pages > 1 && <div className="eng-original-pages">
        <button type="button" aria-label="上一页" disabled={page <= 1 || capturing} onClick={() => switchPage(page - 1)}><ChevronLeft/></button>
        <span>{page} / {pages}</span>
        <button type="button" aria-label="下一页" disabled={page >= pages || capturing} onClick={() => switchPage(page + 1)}><ChevronRight/></button>
      </div>}
      <a href={url} download={name} title="下载原图" aria-label="下载原图"><Download/></a>
      <button type="button" title={split ? "退出分屏" : "分屏对照"} aria-label={split ? "退出分屏" : "分屏对照"}
        aria-pressed={split} disabled={capturing} onClick={() => { if (focused) toggle(); onSplit(); }}><Columns2/></button>
      <button type="button" title={focused ? "退出全屏" : "全屏阅图"} aria-label={focused ? "退出全屏" : "全屏阅图"}
        aria-pressed={focused} onClick={toggle}>{focused ? <Minimize2/> : <Maximize2/>}</button>
      <button type="button" title="返回工程" aria-label="关闭原图" onClick={onClose}><X/></button>
    </div>
    <div className="eng-original-board" ref={board} data-tool={mode}>
      <div ref={stage} className="eng-original-stage" role="region" aria-label="原图画布" tabIndex={0} data-mode={mode}
        onPointerDown={event => {
          if (!ready || capturing || gesture.current || ![0,1].includes(event.button)) return;
          event.preventDefault(); event.currentTarget.focus({ preventScroll: true });
          event.currentTarget.setPointerCapture(event.pointerId);
          setFeedback("");
          gesture.current = { id: event.pointerId, mode: event.button === 1 ? "pan" : mode, start: pointer(event), from: view };
        }}
        onPointerMove={move} onPointerUp={finish} onPointerCancel={clearGesture}
        onLostPointerCapture={event => { if (event.pointerId === gesture.current?.id) clearGesture(); }}
        onDoubleClick={() => { if (ready && mode === "pan" && !capturing) fitPage(); }}
        onKeyDown={event => {
          if (!ready || event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing || capturing) return;
          if (event.key === "+" || event.key === "=") changeZoom(1.25);
          else if (event.key === "-") changeZoom(.8);
          else if (event.key === "0") fitPage();
          else if (event.key.toLowerCase() === "r") turn(!event.shiftKey);
          else if (event.key === "PageDown" && page < pages) switchPage(page + 1);
          else if (event.key === "PageUp" && page > 1) switchPage(page - 1);
          else return;
          event.preventDefault(); event.stopPropagation();
        }}>
        <canvas className="eng-original-canvas" ref={paper} hidden={!ready} aria-label={name + " 第 " + page + " 页"}
          style={{ left: offsetX, top: offsetY, width, height }}/>
        {box && <div className="eng-original-box" style={{ left: offsetX + box.x * width, top: offsetY + box.y * height,
          width: box.width * width, height: box.height * height }}/>}
      </div>
      {active && sheet && paper.current && stage.current && !error &&
        <DrawingThreads scope="order" file={fileId} sheet={paper.current} viewport={stage.current}
          page={page} angle={rotation} go={switchPage} disabled={!ready || capturing || mode!=="pan"}/>}
      {error || !preview ? <div className="eng-original-error" role="alert">
        <span>{error || "此格式请下载原件核对。"}</span>
        {preview && <button type="button" onClick={() => retry(attempt + 1)}>重新读取</button>}
      </div> : <>
        {loading && <LoadingTime label={loading} key={loading}/>}
        {!capturing && !box && mode !== "pan" && <div className="eng-original-hint drawing-glass">
          <span>{feedback || (mode === "capture" ? "框选孔组和已知尺寸" : "拖动框选放大区域")}</span>
          <button type="button" aria-label="取消框选" onClick={leaveTool}><X size={14}/></button>
        </div>}
        {source && <FloatingDock host={board} pinned>
          <ButtonGroup label="原图工具" size="sm" disabled={!ready || capturing} items={[
            { id:"left", label:"向左旋转", icon:<RotateCcw/>, iconOnly:true, onSelect:()=>turn(false) },
            { id:"right", label:"向右旋转", icon:<RotateCw/>, iconOnly:true, onSelect:()=>turn(true) },
            { id:"out", label:"缩小", icon:<Minus/>, iconOnly:true, disabled:zoom<=.25, onSelect:()=>changeZoom(.8) },
            { id:"percent", label:"适合窗口", icon:<Focus/>, content:Math.round(zoom * 100)+"%", onSelect:()=>fitPage() },
            { id:"in", label:"放大", icon:<Plus/>, iconOnly:true, disabled:zoom>=24, onSelect:()=>changeZoom(1.25) },
            { id:"zoom", label:"框选放大", icon:<ScanSearch/>, iconOnly:true, onSelect:()=>switchMode("zoom") },
            { id:"reset", label:"恢复默认", icon:<Undo2/>, iconOnly:true, onSelect:()=>fitPage(true) },
          ]}/>
          <span className="eng-original-take" title={unavailable || "框选开孔"}>
            <button type="button" aria-label="框选开孔" disabled={!canCapture || !ready || capturing}
              aria-pressed={mode === "capture"} onClick={()=>switchMode("capture")}>
              <ScanLine size={16}/><span>框选开孔</span>
            </button>
          </span>
        </FloatingDock>}
      </>}
    </div>
  </div>;
}
