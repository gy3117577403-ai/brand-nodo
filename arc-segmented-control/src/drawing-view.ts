import type { PDFDocumentProxy } from "pdfjs-dist";
import type { PDFViewer, EventBus } from "pdfjs-dist/web/pdf_viewer.mjs";
import { detectDrawingTurn } from "./drawing-orientation";
import { makePanRoom, resetDrawingPosition } from "./drawing-navigation";
import { readDrawing, writeDrawing, type XY } from "./drawing-notes";

type FitMode = "page-fit" | "page-width" | "page-height" | "page-actual";
export type ViewMode = FitMode | number;
export type PdfViewState = { page: number; rotation: number; mode: ViewMode; center?: XY };
export type PageViews = ReturnType<typeof managePageViews>;
export const normalTurn = (degrees: number) => (degrees % 360 + 360) % 360;

export function managePageViews(pdf: PDFDocumentProxy, viewer: PDFViewer, bus: EventBus, frame: HTMLElement,
  signal: AbortSignal, scope: string, fileId: string, views: Map<string, PdfViewState> | undefined,
  onView: (page: number, rotation: number, percent: number) => void, notice: (s: string) => void) {
  const key = (suffix: string) => scope && scope + "." + suffix;
  const remembered = (page: number) => views?.get(fileId + ":" + page)
    ?? readDrawing<PdfViewState | null>(key("page." + page), null);
  const manualDefault = () => readDrawing<PdfViewState | null>(key("default"), null);
  const startPage = Math.max(1, Math.min(pdf.numPages, views?.get(fileId)?.page
    ?? readDrawing(key("last"), manualDefault()?.page ?? 1)));
  let active = 0, fit = 1, initialized = false, moving = false;
  let generation = 0, saveTimer = 0, paintFrame = 0;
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
    return { page: active, rotation: normalTurn(viewer.pagesRotation), mode: mode(),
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
  function refresh() {
    if (!active || !frame.clientWidth || !frame.clientHeight) return;
    const viewport = viewer.getPageView(active - 1)?.viewport;
    if (viewport?.width && viewport.height) {
      fit = Math.max(.01, Math.min(frame.clientWidth / viewport.width, (frame.clientHeight - 8) / viewport.height)
        * viewer.currentScale);
    }
    onView(active, normalTurn(viewer.pagesRotation), mode() === "page-fit" ? 100 : Math.round(viewer.currentScale / fit * 100));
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
  function place(value: PdfViewState) {
    moving = true;
    cancelAnimationFrame(paintFrame);
    resetDrawingPosition(frame);
    viewer.pagesRotation = normalTurn(value.rotation);
    setScale(value.mode);
    frame.scrollTo(0, 0);
    if (value.center) position(value.center);
    else if (value.mode !== "page-fit") position([.5,.5]);
    moving = false;
    initialized = true;
    refresh();
    paintFrame = requestAnimationFrame(() => {
      if (signal.aborted) return;
      refresh();
      queueSave();
    });
  }
  async function load(page: number) {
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
    place({ page: active, rotation: next, mode: "page-fit" });
  }
  function fitMode(value: FitMode) {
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
  function zoom(scale: number, point = center()) {
    if (!Number.isFinite(scale) || scale <= 0) return;
    setScale(scale);
    position(point);
    refresh();
    queueSave();
  }
  function zoomArea(point: XY, w: number, h: number) {
    const el = sheet();
    if (!el) return;
    zoom(viewer.currentScale * .94 * Math.min(frame.clientWidth / (el.offsetWidth * w),
      frame.clientHeight / (el.offsetHeight * h)), point);
  }
  function doubleClick(event: MouseEvent) {
    if ((event.target as Element).closest("a,button,input,textarea") || !initialized) return;
    const rect = sheet()?.getBoundingClientRect();
    if (!rect) return;
    event.preventDefault();
    if (viewer.currentScale > fit * 1.05) fitMode("page-fit");
    else zoom(fit * 2, [(event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height]);
  }
  bus.on("pagechanging", ({pageNumber}: {pageNumber: number}) => {
    if (active && pageNumber !== active) void load(pageNumber);
  }, {signal});
  bus.on("scalechanging", () => {
    if (!moving && initialized) {
      cancelAnimationFrame(paintFrame);
      paintFrame = requestAnimationFrame(refresh);
      queueSave();
    }
  }, {signal});
  frame.addEventListener("scroll", queueSave, {signal, passive:true});
  window.addEventListener("pagehide", remember, {signal});
  document.addEventListener("visibilitychange", remember, {signal});
  const resize = new ResizeObserver(() => {
    if (!initialized || !frame.clientWidth || !frame.clientHeight || moving) return;
    const value = mode();
    if (typeof value !== "number") setScale(value);
    refresh();
  });
  resize.observe(frame);
  signal.addEventListener("abort", () => {
    resize.disconnect(); clearTimeout(saveTimer); cancelAnimationFrame(paintFrame);
  }, {once: true});
  return {
    start() {
      viewer.currentPageNumber = startPage;
      viewer.currentScaleValue = "page-fit";
      void load(startPage);
    },
    remember, go, rotate, fitMode, reset, setDefault, zoomArea, doubleClick,
    panTo(x:number, y:number) { position([x,y]); queueSave(); },
    preservePosition() {
      if (!initialized || !active) return;
      const last = snapshot();
      return () => { if (!signal.aborted && active === last.page) place(last); };
    },
    percent(value: number) { zoom(fit * value / 100); },
    step(multiplier: number) { zoom(viewer.currentScale * multiplier); },
    async rotationFor(n: number) {
      if (n === active) return normalTurn(viewer.pagesRotation);
      return remembered(n)?.rotation ?? automatic.get(n) ?? detectDrawingTurn(await pdf.getPage(n), signal);
    },
  };
}
