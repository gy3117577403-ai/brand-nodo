import type { PDFDocumentProxy } from "pdfjs-dist";
import type { PDFViewer, EventBus } from "pdfjs-dist/web/pdf_viewer.mjs";
import { detectDrawingTurn } from "./drawing-orientation";
import { makePanRoom, resetDrawingPosition } from "./drawing-navigation";
import { readDrawing, writeDrawing, type XY } from "./drawing-notes";

type FitMode = "page-fit" | "page-width" | "page-height" | "page-actual";
export type ViewMode = FitMode | number;
export type PdfViewState = { page: number; rotation: number; mode: ViewMode; magnification?: number; center?: XY };
export type PageViews = ReturnType<typeof managePageViews>;
export const normalTurn = (degrees: number) => (degrees % 360 + 360) % 360;

export function managePageViews(pdf: PDFDocumentProxy, viewer: PDFViewer, bus: EventBus, frame: HTMLElement,
  signal: AbortSignal, scope: string, fileId: string, views: Map<string, PdfViewState> | undefined,
  onView: (page: number, rotation: number, percent: number) => void, notice: (s: string) => void, adaptive = false) {
  const key = (suffix: string) => scope && scope + "." + suffix;
  const remembered = (page: number) => views?.get(fileId + ":" + page)
    ?? readDrawing<PdfViewState | null>(key("page." + page), null);
  const manualDefault = () => readDrawing<PdfViewState | null>(key("default"), null);
  const startPage = Math.max(1, Math.min(pdf.numPages, views?.get(fileId)?.page
    ?? readDrawing(key("last"), manualDefault()?.page ?? 1)));
  let active = 0, fit = 1, initialized = false, moving = false;
  let generation = 0, saveTimer = 0, paintFrame = 0;
  const increment = adaptive ? 1.35 : 1.25;
  let animation = 0, goal = 0;
  let lastCenter: XY | undefined;
  let fitWidth = false, measuredWidth = 0, measuredHeight = 0;
  function widthScale() {
    const width = viewer.getPageView(active - 1)?.viewport.width;
    return width ? Math.max(fit, (frame.clientWidth - 12) * viewer.currentScale / width) : fit;
  }
  function stop() {
    cancelAnimationFrame(animation);
    animation = goal = 0;
  }
  function fitScale() {
    const viewport = viewer.getPageView(active - 1)?.viewport;
    if (!viewport?.width || !viewport.height || !frame.clientWidth || !frame.clientHeight) return fit;
    const pad = adaptive ? 12 : 0;
    return Math.max(.01, Math.min((frame.clientWidth-pad)/viewport.width,
      (frame.clientHeight-(pad || 8))/viewport.height) * viewer.currentScale);
  }
  const automatic = new Map<number, number>();
  const sheet = () => viewer.getPageView(viewer.currentPageNumber - 1)?.div;
  function mode(): ViewMode {
    const value = viewer.currentScaleValue;
    return value?.startsWith("page-") ? value as FitMode : viewer.currentScale;
  }
  function center(): XY | undefined {
    const el = sheet();
    if (!el?.offsetWidth || !frame.clientWidth || !frame.clientHeight) return;
    const bounds = frame.getBoundingClientRect(), box = el.getBoundingClientRect();
    return [(bounds.left + frame.clientWidth / 2 - box.left) / box.width,
      (bounds.top + frame.clientHeight / 2 - box.top) / box.height];
  }
  function position(point?: XY) {
    const el = sheet();
    if (!point || !el?.offsetWidth) return;
    makePanRoom(frame, el);
    const bounds = frame.getBoundingClientRect(), box = el.getBoundingClientRect();
    frame.scrollBy(box.left + box.width * point[0] - bounds.left - frame.clientWidth / 2,
      box.top + box.height * point[1] - bounds.top - frame.clientHeight / 2);
  }
  function snapshot(): PdfViewState {
    const ratio = viewer.currentScale / fit;
    if (adaptive && fitWidth) return {page:active, rotation:normalTurn(viewer.pagesRotation), mode:"page-width", center:center()};
    if (adaptive && ratio < 1.005) return {page:active,rotation:normalTurn(viewer.pagesRotation),mode:"page-fit"};
    return { page: active, rotation: normalTurn(viewer.pagesRotation), mode: mode(),
      magnification: adaptive ? ratio : undefined,
      center: frame.hasAttribute("data-pan-room") || frame.scrollTop || frame.scrollLeft ? center() : undefined };
  }
  function remember() {
    clearTimeout(saveTimer);
    if (!active || moving || !initialized || !frame.clientWidth || active !== viewer.currentPageNumber) return;
    const value = snapshot();
    views?.set(fileId, value);
    views?.set(fileId + ":" + active, value);
    if (scope && (!writeDrawing(key("page." + active), value) || !writeDrawing(key("last"), active)))
      notice("浏览器未能记住当前视图。");
  }
  function refresh(keepCenter = false) {
    if (!active || !frame.clientWidth || !frame.clientHeight) return;
    fit = fitScale();
    if (adaptive) {
      measuredWidth = frame.clientWidth;
      measuredHeight = frame.clientHeight;
      if (!keepCenter) lastCenter = center();
    }
    const percent = mode() === "page-fit" ? 100 : Math.round(viewer.currentScale / fit * 100);
    onView(active, normalTurn(viewer.pagesRotation), adaptive ? Math.min(1200, Math.max(100, percent)) : percent);
  }
  function queueSave() {
    if (!initialized || moving || signal.aborted) return;
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(remember, 140);
  }
  function setScale(next: ViewMode) {
    if (typeof next === "number") viewer.currentScale = Math.min(10, Math.max(.1, next));
    else viewer.currentScaleValue = next;
  }
  function place(value: PdfViewState, resizing = false) {
    stop();
    moving = true;
    cancelAnimationFrame(paintFrame);
    resetDrawingPosition(frame);
    viewer.pagesRotation = normalTurn(value.rotation);
    if (adaptive) {
      fit = fitScale();
      // Restore relative zoom across monitors. Old absolute scales may be smaller than the new whole sheet.
      fitWidth = value.mode === "page-width";
      if (typeof value.mode === "string" && value.mode !== "page-fit" && !fitWidth) setScale(value.mode);
      const ratio = fitWidth ? widthScale()/fit : value.magnification ?? (value.mode === "page-fit" ? 1 :
        (typeof value.mode === "number" ? value.mode : viewer.currentScale) / fit);
      const full = ratio < 1.005;
      viewer.currentScale = full ? fit : Math.min(12, ratio) * fit;
      frame.scrollTo(0, 0);
      if (!full) position(fitWidth ? [.5, value.center?.[1] ?? .5] : value.center ?? [.5,.5]);
    } else {
      setScale(value.mode);
      frame.scrollTo(0, 0);
      if (value.center) position(value.center);
      else if (value.mode !== "page-fit") position([.5,.5]);
    }
    moving = false;
    initialized = true;
    refresh(resizing);
    paintFrame = requestAnimationFrame(() => {
      if (signal.aborted || (adaptive && (measuredWidth !== frame.clientWidth || measuredHeight !== frame.clientHeight))) return;
      refresh(resizing);
      queueSave();
    });
  }
  async function load(page: number) {
    stop();
    const token = ++generation;
    initialized = false;
    active = page;
    const previous = remembered(page);
    const entry = manualDefault();
    if (previous || entry?.page === page) {
      place(previous ?? entry!);
      return;
    }
    try {
      const proxy = await pdf.getPage(page);
      const rotation = automatic.get(page) ?? await detectDrawingTurn(proxy, signal);
      if (signal.aborted || generation !== token || active !== page) return;
      automatic.set(page, rotation);
      place({page, rotation, mode: "page-fit"});
    } catch {
      if (!signal.aborted && generation === token) place({page, rotation: 0, mode: "page-fit"});
    }
  }
  function go(page: number) {
    if (page === active || !Number.isInteger(page) || page < 1 || page > pdf.numPages) return;
    remember();
    viewer.currentPageNumber = page;
  }
  function rotate(degrees: number | "original") {
    const next = degrees === "original" ? 0 : normalTurn(viewer.pagesRotation + degrees);
    const changed = next !== viewer.pagesRotation;
    const point = center();
    if (adaptive && point && (fitWidth || viewer.currentScale > fit * 1.005)) {
      const turns = normalTurn(next-viewer.pagesRotation)/90;
      let [x,y] = point;
      for(let i=0;i<turns;i++) [x,y]=[1-y,x];
      place({ page:active, rotation:next, mode:fitWidth ? "page-width" : viewer.currentScale,
        magnification:viewer.currentScale / fit, center:[x,y] });
    } else place({ page: active, rotation: next, mode: "page-fit" });
    if (adaptive && changed && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      // Reveal the new orientation without moving the page's hit targets.
      sheet()?.animate([{ opacity: .5, clipPath: "inset(2% 2% round 6px)" },
        { opacity: 1, clipPath: "inset(0 round 0)" }], { duration: 225, easing: "ease-out" });
    }
  }
  function fitMode(value: FitMode) {
    if (adaptive && value === "page-fit") return zoom(fit);
    if (adaptive && value === "page-width") return zoom(widthScale(), [.5,center()?.[1] ?? .5], 235, true);
    place({page: active, rotation: viewer.pagesRotation, mode: value});
  }
  function reset() {
    const entry = manualDefault();
    if (!entry) return fitMode("page-fit");
    if (active !== entry.page) go(entry.page);
    place(entry);
  }
  function setDefault() {
    if (initialized) notice(writeDrawing(key("default"), snapshot())
      ? "已设为本图默认视图" : "无法在当前浏览器保存默认视图。");
  }
  function zoom(scale: number, point = center(), duration = 225, width = false) {
    if (!Number.isFinite(scale) || scale <= 0 || !initialized) return;
    if (!adaptive) {
      setScale(scale);
      position(point);
      refresh();
      queueSave();
      return;
    }
    stop();
    fitWidth = width;
    const start = performance.now(), from = viewer.currentScale;
    const to = scale < fit*1.005 ? fit : Math.min(fit*12,scale);
    const origin = center() ?? [.5,.5];
    const dest = to === fit ? [.5,.5] : point ?? origin;
    goal = to;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) duration=0;
    // Interpolate the page origin and scale together so the selected point stays under the cursor.
    const tick = (now:number) => {
      const u = duration ? Math.min(1,Math.max(0,(now-start)/duration)) : 1;
      const t = 1-Math.pow(1-u,3);
      const value = from*(1-t)+to*t;
      moving = true;
      if (u < 1 && value >= .1 && value < 25) {
        const factor=value/viewer.currentScale;
        if (Math.abs(factor-1)>.0001) viewer.updateScale({scaleFactor:factor,drawingDelay:95});
      } else viewer.currentScale = value;
      if (u === 1 && to === fit) resetDrawingPosition(frame);
      else {
        const mid = (i:0|1) => .5+((origin[i]-.5)*from*(1-t)+(dest[i]-.5)*to*t)/value;
        position([mid(0),mid(1)]);
      }
      moving = false;
      refresh();
      if (u < 1) animation=requestAnimationFrame(tick);
      else { animation=goal=0; queueSave(); }
    };
    if (duration) animation=requestAnimationFrame(tick);
    else tick(start);
  }
  function wheel(event:WheelEvent, delta:number) {
    const rect=sheet()?.getBoundingClientRect(), mid=center();
    if (!initialized || !rect?.width || !mid) return;
    const next=Math.max(fit,Math.min(fit*12,(goal||viewer.currentScale)*Math.exp(-delta*.002)));
    if (next===goal || (!goal && Math.abs(viewer.currentScale-next)<.00001)) return;
    const factor=viewer.currentScale/next;
    const x=(event.clientX-rect.left)/rect.width, y=(event.clientY-rect.top)/rect.height;
    zoom(next,[x+(mid[0]-x)*factor,y+(mid[1]-y)*factor],Math.abs(delta)<52 ? 0 : 92);
  }
  function zoomArea(point: XY, w: number, h: number) {
    const el = sheet();
    if (!el) return;
    zoom(viewer.currentScale * (adaptive ? .88 : .94) * Math.min(frame.clientWidth / (el.offsetWidth * w),
      frame.clientHeight / (el.offsetHeight * h)), point);
  }
  function doubleClick(event: MouseEvent) {
    if ((event.target as Element).closest("a,button,input,textarea") || !initialized) return;
    const rect = sheet()?.getBoundingClientRect();
    if (!rect) return;
    event.preventDefault();
    if (viewer.currentScale > fit * 1.05) fitMode("page-fit");
    else zoom(fit * (adaptive ? Math.max(2.6, Math.min(5, 1900/frame.clientWidth)) : 2), [(event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height]);
  }
  bus.on("pagechanging", ({pageNumber}: {pageNumber: number}) => {
    if (active && pageNumber !== active) void load(pageNumber);
  }, {signal});
  bus.on("scalechanging", () => {
    if (!moving && initialized) {
      cancelAnimationFrame(paintFrame);
      paintFrame = requestAnimationFrame(() => refresh());
      queueSave();
    }
  }, {signal});
  frame.addEventListener("scroll", () => {
    if (adaptive && !moving && initialized && !animation && frame.clientWidth === measuredWidth && frame.clientHeight === measuredHeight) {
      const point = center();
      // Ignore scroll rounding caused by re-laying out the same view during a panel transition.
      const el = sheet();
      if (point && el && (!lastCenter || Math.abs(point[0]-lastCenter[0])*el.offsetWidth > 1 ||
        Math.abs(point[1]-lastCenter[1])*el.offsetHeight > 1)) lastCenter = point;
    }
    queueSave();
  }, {signal, passive:true});
  window.addEventListener("pagehide", remember, {signal});
  document.addEventListener("visibilitychange", remember, {signal});
  const resize = new ResizeObserver(() => {
    if (!initialized || !frame.clientWidth || !frame.clientHeight || moving) return;
    if (adaptive) {
      if (frame.clientWidth === measuredWidth && frame.clientHeight === measuredHeight) return;
      const ratio = (goal || viewer.currentScale)/fit;
      place({page:active,rotation:viewer.pagesRotation,mode:fitWidth ? "page-width" : viewer.currentScale,
        magnification:ratio,center:lastCenter}, true);
      return;
    }
    const value = mode();
    if (typeof value !== "number") setScale(value);
    refresh();
  });
  resize.observe(frame);
  signal.addEventListener("abort", () => {
    stop(); resize.disconnect(); clearTimeout(saveTimer); cancelAnimationFrame(paintFrame);
  }, {once: true});
  return {
    start() {
      viewer.currentPageNumber = startPage;
      viewer.currentScaleValue = "page-fit";
      void load(startPage);
    },
    remember, go, rotate, fitMode, reset, setDefault, zoomArea, doubleClick, wheel, increment,
    locate(point: XY, w: number, h: number) {
      const el=sheet();
      if (!el) return;
      const space=frame.clientWidth>600 ? 320 : 38;
      const scale=viewer.currentScale*Math.min((frame.clientWidth-space)/(2.8*el.offsetWidth*w),
        (frame.clientHeight-48)/(2.8*el.offsetHeight*h));
      const target=Math.max(fit*1.5, Math.min(fit*6,scale));
      const offset=space===320 ? 145*viewer.currentScale/(target*el.offsetWidth) : 0;
      zoom(target,[point[0]+offset,point[1]]);
    },
    startPan() { stop(); return viewer.currentScale > fit*1.005; },
    panTo(x:number, y:number) { stop(); position([x,y]); queueSave(); },
    preservePosition() {
      if (!initialized || !active) return;
      const last = snapshot();
      return () => { if (!signal.aborted && active === last.page) place(last); };
    },
    percent(value: number) { zoom(fit * value / 100); },
    step(multiplier: number) { zoom((goal || viewer.currentScale) * multiplier); },
    async rotationFor(n: number) {
      if (n === active) return normalTurn(viewer.pagesRotation);
      return remembered(n)?.rotation ?? automatic.get(n) ?? detectDrawingTurn(await pdf.getPage(n), signal);
    },
  };
}
