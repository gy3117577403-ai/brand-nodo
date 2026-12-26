import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { ChevronLeft, ChevronRight, Eraser, Focus, Highlighter, List, MapPin, Minus,
  PenLine, Plus, Printer, RotateCw, Save, Search, Type, X } from "lucide-react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";
import type { EventBus, PDFLinkService, PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";
import { ButtonGroup, type ButtonGroupItem } from "./arc/button-group/button-group";
import Button from "./arc/button/button";
import { pdfAssets, selectionFileUrl, type Original, type Point } from "./selection-api";
import { attachDrawingNavigation, resetDrawingPosition } from "./drawing-navigation";
import "pdfjs-dist/web/pdf_viewer.css";
import "./draft-drawing-preview.css";

type Outline = NonNullable<Awaited<ReturnType<PDFDocumentProxy["getOutline"]>>>;
type Loaded = {
  pdf: PDFDocumentProxy;
  viewer: PDFViewer;
  links: PDFLinkService;
  events: EventBus;
  engine: typeof import("pdfjs-dist");
};

function OutlineLinks({ items, navigate }: {
  items: Outline; navigate: (destination: NonNullable<Outline[number]["dest"]>) => void;
}) {
  return <ul>{items.map((item, i) => <li key={i}>
    {item.dest ? <button type="button" onClick={() => navigate(item.dest!)}>{item.title}</button>
      : <span>{item.title}</span>}
    {!!item.items?.length && <OutlineLinks items={item.items} navigate={navigate} />}
  </li>)}</ul>;
}
const panelNames = { outline: "页码和目录", search: "搜索 PDF" };
type Panel = keyof typeof panelNames;

const toolbarGroups = [
  { label: "PDF 导航", items: [
    { id: "outline", label: panelNames.outline, icon: <List /> },
    { id: "search", label: panelNames.search, icon: <Search /> },
  ] },
  { label: "PDF 批注", items: [
    { id: "ink", label: "绘图", icon: <PenLine /> },
    { id: "highlight", label: "高亮", icon: <Highlighter /> },
    { id: "text", label: "添加文字", icon: <Type /> },
    { id: "erase", label: "擦除所选批注", icon: <Eraser /> },
  ] },
  { label: "PDF 输出", items: [
    { id: "print", label: "打印", icon: <Printer /> },
    { id: "save", label: "保存 PDF 副本", icon: <Save /> },
  ] },
] as const;
type PdfActionId = (typeof toolbarGroups)[number]["items"][number]["id"];
type PdfActions = Record<PdfActionId, Partial<Pick<ButtonGroupItem, "label" | "disabled" | "controls" | "expanded">>
  & Required<Pick<ButtonGroupItem, "onSelect">>>;

export function PdfToolbarActions({ actions }: { actions?: PdfActions }) {
  return <>{toolbarGroups.map(({ label, items }) => (
    <ButtonGroup key={label} label={label} size="sm" disabled={!actions}
      items={items.map(item => ({ ...item, iconOnly: true, ...actions?.[item.id] }))} />
  ))}</>;
}

function savePdf(bytes: Uint8Array<ArrayBuffer>, filename: string) {
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function printPdf({ pdf, viewer, engine }: Loaded, output: Window) {
  const doc = output.document;
  const styles = doc.createElement("style");
  styles.textContent = "@page{margin:0}@page landscape{size:landscape}@page portrait{size:portrait}" +
    "body{margin:0}.landscape{page:landscape}.portrait{page:portrait}img{display:block;width:100%;max-height:100vh;object-fit:contain;break-after:page}img:last-child{break-after:auto}";
  doc.head.append(styles);
  const storage = pdf.annotationStorage.print;
  for (let number = 1; number <= pdf.numPages; number++) {
    if (output.closed) return;
    const page = await pdf.getPage(number);
    const viewport = page.getViewport({ scale: 1.5, rotation: page.rotate + viewer.pagesRotation });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, viewport, intent: "print", annotationMode: engine.AnnotationMode.ENABLE_STORAGE,
      printAnnotationStorage: storage }).promise;
    const pageImage = doc.createElement("img");
    pageImage.className = viewport.width > viewport.height ? "landscape" : "portrait";
    pageImage.src = canvas.toDataURL();
    await pageImage.decode();
    doc.body.append(pageImage);
  }
  output.focus();
  output.print();
}

export type DrawingEvidence = {
  locate: { point: Point; label: string; seq: number } | null;
  marking: string;
  onMark: (point: Point) => void;
  onCancel: () => void;
};

export function turn(x: number, y: number, quarter: number) {
  if (quarter === 1) return [1 - y, x];
  if (quarter === 2) return [1 - x, 1 - y];
  if (quarter === 3) return [y, 1 - x];
  return [x, y];
}

export type PdfViewState = {
  page: number; rotation: number; scale: number | "page-fit";
  left: number; top: number; pan: boolean;
};

type PdfPreviewProps = {
  file?: Original; emptyMessage?: string; evidence?: DrawingEvidence;
  views?: Map<string, PdfViewState>;
};

export function PdfDrawingPreview(props: PdfPreviewProps) {
  const [attempt, setAttempt] = useState(0);
  return <PdfSession {...props} key={props.file?.id + ":" + attempt} retry={() => setAttempt(n => n + 1)} />;
}

function PdfSession({ file, emptyMessage, evidence, views, retry }: PdfPreviewProps & { retry: () => void }) {
  const frame = useRef<HTMLDivElement>(null);
  const pagesElement = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState<Loaded>();
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [scale, setScale] = useState(1);
  const [fit, setFit] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [outline, setOutline] = useState<Outline>([]);
  const [openPanel, setOpenPanel] = useState<Panel | null>(null);
  const panelId = useId();
  const toolbar = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const [query, setQuery] = useState("");
  const [searched, setSearched] = useState(false);
  const [matches, setMatches] = useState({ current: 0, total: 0 });
  const [editMode, setEditMode] = useState(0);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [cursor, setCursor] = useState({ x: 0.5, y: 0.5 });
  const [pageView, setPageView] = useState<HTMLDivElement>();
  const marker = useRef<HTMLSpanElement>(null);
  const markLayer = useRef<HTMLDivElement>(null);
  const activeView = evidence && (evidence.marking || evidence.locate?.point.page === page) ? pageView : undefined;
  // Snapshot before React detaches the viewer and its scroll offsets are lost.
  useLayoutEffect(() => {
    if (!ready || !file || !views || !frame.current) return;
    const container = frame.current;
    const { viewer } = ready;
    return () => {
      views.set(file.id, { page: viewer.currentPageNumber, rotation: viewer.pagesRotation,
        scale: viewer.currentScaleValue === "page-fit" ? "page-fit" : viewer.currentScale,
        left: container.scrollLeft, top: container.scrollTop, pan: container.hasAttribute("data-pan-room") });
    };
  }, [file?.id, ready, views]);
  useEffect(() => {
    if (!file) return;
    const container = frame.current!;
    const viewerNode = pagesElement.current!;
    const abort = new AbortController();
    const { signal } = abort;
    let viewer: PDFViewer | undefined;
    let loading: PDFDocumentLoadingTask | undefined;
    let resize: ResizeObserver | undefined;
    void (async () => {
      const moduleUrl = pdfAssets + "build/pdf.min.mjs";
      const engine: typeof import("pdfjs-dist") = await import(/* @vite-ignore */ moduleUrl);
      const web = await import("pdfjs-dist/web/pdf_viewer.mjs");
      if (signal.aborted) return;
      engine.GlobalWorkerOptions.workerSrc = pdfAssets + "build/pdf.worker.min.mjs";
      loading = engine.getDocument({ url: selectionFileUrl(file.id), useSystemFonts: true, enableXfa: false,
        cMapUrl: pdfAssets + "cmaps/", cMapPacked: true, standardFontDataUrl: pdfAssets + "standard_fonts/",
        wasmUrl: pdfAssets + "wasm/", iccUrl: pdfAssets + "iccs/" });
      const pdf = await loading.promise;
      if (signal.aborted) return;
      const events = new web.EventBus();
      const links = new web.PDFLinkService({ eventBus: events, externalLinkTarget: web.LinkTarget.BLANK,
        externalLinkRel: "noopener noreferrer" });
      const find = new web.PDFFindController({ eventBus: events, linkService: links });
      const controller = new web.PDFViewer({ container, viewer: viewerNode, eventBus: events,
        linkService: links, findController: find, downloadManager: new web.DownloadManager(),
        annotationEditorMode: engine.AnnotationEditorType.NONE, removePageBorders: true });
      viewer = controller;
      links.setViewer(controller);
      const previous = views?.get(file.id);
      let restored = false;
      events.on("pagesinit", () => {
        controller.scrollMode = web.ScrollMode.PAGE;
        if (previous) {
          controller.pagesRotation = previous.rotation;
          controller.currentPageNumber = Math.min(previous.page, pdf.numPages);
        }
        controller.currentScaleValue = "page-fit";
        setFit(controller.currentScale);
        if (previous && previous.scale !== "page-fit") controller.currentScale = previous.scale;
      }, { signal });
      events.on("pagerendered", ({ error: renderError, pageNumber }: { error?: Error; pageNumber: number }) => {
        if (renderError) { setError("此页未能显示，请重试或下载原图。"); return; }
        if (pageNumber !== controller.currentPageNumber) return;
        if (!restored && previous) {
          restored = true;
          if (previous.pan) {
            container.style.setProperty("--pan-x", Math.ceil(container.clientWidth / 2) + "px");
            container.style.setProperty("--pan-y", Math.ceil(container.clientHeight / 2) + "px");
            container.setAttribute("data-pan-room", "");
          }
          container.scrollTo(previous.left, previous.top);
        }
        setReady(current => current ?? { pdf, viewer: controller, links, events, engine });
        setPageView(controller.getPageView(controller.currentPageNumber - 1)?.div);
      }, { signal });
      events.on("pagechanging", ({ pageNumber }: { pageNumber: number }) => {
        setPage(pageNumber);
        setPageInput(String(pageNumber));
        setPageView(controller.getPageView(pageNumber - 1)?.div);
      }, { signal });
      events.on("scalechanging", ({ scale: next }: { scale: number }) => setScale(next), { signal });
      events.on("rotationchanging", ({ pagesRotation }: { pagesRotation: number }) => {
        setRotation(pagesRotation);
        if (controller.currentScaleValue === "page-fit") setFit(controller.currentScale);
      }, { signal });
      events.on("updatefindmatchescount", ({ matchesCount }: { matchesCount: typeof matches }) => setMatches(matchesCount), { signal });
      events.on("updatefindcontrolstate", ({ matchesCount, state }: { matchesCount: typeof matches; state: number }) => {
        setMatches(matchesCount);
        setSearched(state !== web.FindState.PENDING);
      }, { signal });
      events.on("annotationeditormodechanged", ({ mode }: { mode: number }) => setEditMode(mode), { signal });
      controller.setDocument(pdf);
      links.setDocument(pdf);
      resize = new ResizeObserver(() => {
        if (controller.currentScaleValue === "page-fit") {
          controller.currentScaleValue = "page-fit";
          setFit(controller.currentScale);
        }
      });
      resize.observe(container);
      void pdf.getOutline().then(items => { if (!signal.aborted) setOutline(items ?? []); }).catch(() => {});
    })().catch(cause => {
      if (signal.aborted) return;
      setError(cause?.status === 401 ? "登录已过期，请重新登录。" :
        [403, 404].includes(cause?.status) ? "无法读取原图，请确认文件或查看权限。" :
        "图纸加载失败，请重试或下载原图。");
    });
    return () => {
      abort.abort();
      resize?.disconnect();
      viewer?.setDocument(null);
      if (loading) void loading.destroy().catch(() => {});
    };
  }, [file?.id, views]);
  useEffect(() => {
    if (!ready || !frame.current) return;
    return attachDrawingNavigation(frame.current, {
      sheet: () => ready.viewer.getPageView(ready.viewer.currentPageNumber - 1)?.div ?? null,
      zoomBy: factor => ready.viewer.updateScale({ scaleFactor: factor, drawingDelay: 100 }),
      allowPan: !editMode && !evidence?.marking,
    });
  }, [ready, editMode, evidence?.marking]);
  function dismissPanel(focus = true) {
    setOpenPanel(null);
    if (focus) trigger.current?.focus({ preventScroll: true });
  }
  function togglePanel(next: Panel) {
    trigger.current = toolbar.current?.querySelector<HTMLElement>(
      '[data-key="' + next + '"]',
    ) ?? null;
    setOpenPanel(current => current === next ? null : next);
  }
  useEffect(() => {
    if (!openPanel) return;
    panel.current?.querySelector<HTMLElement>("[data-start-focus]")?.focus({ preventScroll: true });
    const abort = new AbortController();
    document.addEventListener("pointerdown", event => {
      if (event.target instanceof Node && !panel.current?.contains(event.target) && !toolbar.current?.contains(event.target)) {
        dismissPanel(false);
      }
    }, { signal: abort.signal });
    document.addEventListener("keydown", event => {
      if (event.key === "Escape") { event.preventDefault(); dismissPanel(); }
    }, { signal: abort.signal, capture: true });
    return () => abort.abort();
  }, [openPanel]);
  useEffect(() => {
    const location = evidence?.locate;
    if (!ready || !location || location.point.file !== file?.id) return;
    if (location.point.page > 0 && location.point.page <= ready.pdf.numPages) {
      ready.viewer.currentPageNumber = location.point.page;
    }
  }, [ready, evidence?.locate?.seq, file?.id]);
  useEffect(() => {
    if (!evidence?.marking) return;
    if (editMode && ready) ready.viewer.annotationEditorMode = { mode: 0 };
    setCursor({ x: 0.5, y: 0.5 });
    frame.current?.focus({ preventScroll: true });
  }, [evidence?.marking, ready, editMode]);
  useLayoutEffect(() => {
    const layer = markLayer.current, container = frame.current;
    if (!activeView || !layer || !container) return;
    const align = () => {
      layer.style.left = activeView.offsetLeft + "px";
      layer.style.top = activeView.offsetTop + "px";
      layer.style.width = activeView.offsetWidth + "px";
      layer.style.height = activeView.offsetHeight + "px";
    };
    align();
    const size = new ResizeObserver(align);
    size.observe(activeView);
    size.observe(container);
    const room = new MutationObserver(align);
    room.observe(container, { attributes: true, attributeFilter: ["data-pan-room"] });
    return () => { size.disconnect(); room.disconnect(); };
  }, [activeView, evidence?.marking, evidence?.locate?.seq]);
  useEffect(() => {
    marker.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeView, evidence?.locate?.seq]);
  function mark(x: number, y: number) {
    if (!file || !ready || !evidence?.marking) return;
    const [nx, ny] = turn(x, y, (4 - rotation / 90) % 4);
    evidence.onMark({ file: file.id, page, x: nx, y: ny });
  }

  const goto = (next: number) => {
    if (ready && Number.isInteger(next) && next >= 1 && next <= ready.pdf.numPages) ready.viewer.currentPageNumber = next;
    else setPageInput(String(page));
  };
  const findText = (type: "" | "again" = "", previous = false) => {
    setSearched(false);
    ready?.events.dispatch("find", { type, query: query.trim(), highlightAll: true, findPrevious: previous,
      caseSensitive: false, entireWord: false, matchDiacritics: false });
  };
  const fitPage = () => {
    if (!ready) return;
    if (frame.current) resetDrawingPosition(frame.current);
    ready.viewer.currentScaleValue = "page-fit";
    setFit(ready.viewer.currentScale);
  };
  const changeMode = (mode: number) => {
    if (ready) ready.viewer.annotationEditorMode = { mode: editMode === mode ? 0 : mode };
  };
  async function downloadCopy() {
    if (!ready || !file || saving) return;
    setSaving(true);
    setNotice("");
    try {
      (document.activeElement as HTMLElement | null)?.blur();
      const changed = Boolean(ready.pdf.annotationStorage.size);
      savePdf(await ready.pdf.saveDocument(), changed ? file.name.replace(/\.pdf$/i, "-批注.pdf") : file.name);
    } catch {
      setNotice("暂时无法保存 PDF。");
    } finally { setSaving(false); }
  }
  async function print() {
    if (!ready || !file) return;
    const output = window.open("", "_blank");
    if (!output) { setNotice("请允许弹出打印窗口后重试。"); return; }
    output.opener = null;
    output.document.title = file.name;
    output.document.body.textContent = "正在准备打印…";
    try {
      output.document.body.replaceChildren();
      await printPdf(ready, output);
    } catch {
      if (!output.closed) output.document.body.textContent = "暂时无法生成打印预览。";
    }
  }
  function annotationAction(mode: number, label: string, activeLabel: string) {
    return {
      label: editMode === mode ? activeLabel : label,
      disabled: Boolean(evidence?.marking),
      onSelect: () => {
        if (openPanel) dismissPanel(false);
        changeMode(mode);
      },
    };
  }
  const actions: PdfActions | undefined = ready ? {
    outline: { controls: panelId, expanded: openPanel === "outline", onSelect: () => togglePanel("outline") },
    search: { controls: panelId, expanded: openPanel === "search", onSelect: () => togglePanel("search") },
    ink: annotationAction(ready.engine.AnnotationEditorType.INK, "绘图", "结束绘图"),
    highlight: annotationAction(ready.engine.AnnotationEditorType.HIGHLIGHT, "高亮", "结束高亮"),
    text: annotationAction(ready.engine.AnnotationEditorType.FREETEXT, "添加文字", "结束文字批注"),
    erase: { disabled: !editMode, onSelect: () => ready.events.dispatch("editingaction", { name: "delete" }) },
    print: { onSelect: () => void print() },
    save: { disabled: saving, onSelect: () => void downloadCopy() },
  } : undefined;
  const location = evidence?.locate;
  const locationMatches = location && location.point.file === file?.id && location.point.page === page && !evidence?.marking;
  const [mx, my] = locationMatches ? turn(location.point.x, location.point.y, rotation / 90)
    : [cursor.x, cursor.y];
  const drawingNotices = <>
    {!!editMode && <p className="draft-pdf-notice" role="status">批注可随 PDF 副本下载。选择批注后可按 Delete 擦除。</p>}
    {evidence?.marking && <div className="draft-pdf-mark" role="status">
      点图标记「{evidence.marking}」 <button type="button" className="button" onClick={evidence.onCancel}>取消</button>
    </div>}
    {notice && <p className="draft-pdf-notice" role="status">{notice}</p>}
  </>;
  return <div className="draft-drawing-preview arc-workbench-theme" data-embedded={Boolean(evidence)}>
    <div className="sel-viewtools draft-pdf-tools" ref={toolbar}>
      <PdfToolbarActions actions={actions} />
      <div className="sel-pagination">
        <button type="button" aria-label="上一页" disabled={!ready || page <= 1} onClick={() => goto(page - 1)}><ChevronLeft size={15} /></button>
        <input aria-label="PDF 页码" inputMode="numeric" value={ready ? pageInput : ""} disabled={!ready}
          onChange={event => setPageInput(event.target.value)}
          onBlur={() => goto(Number(pageInput))} onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} />
        <span>/ {ready?.pdf.numPages ?? "—"}</span>
        <button type="button" aria-label="下一页" disabled={!ready || page >= ready.pdf.numPages} onClick={() => goto(page + 1)}><ChevronRight size={15} /></button>
      </div>
      <ButtonGroup label="原图工具" size="sm" disabled={!ready} items={[
        { id: "out", label: "缩小", icon: <Minus />, iconOnly: true, onSelect: () => ready?.viewer.decreaseScale() },
        { id: "fit", label: "适合窗口", icon: <Focus />,
          content: (ready?.viewer.currentScaleValue === "page-fit" ? 100 : Math.round(scale / fit * 100)) + "%", onSelect: fitPage },
        { id: "in", label: "放大", icon: <Plus />, iconOnly: true, onSelect: () => ready?.viewer.increaseScale() },
        { id: "rotate", label: "旋转原图", icon: <RotateCw />, iconOnly: true,
          onSelect: () => { if (ready) ready.viewer.pagesRotation = (ready.viewer.pagesRotation + 90) % 360; } },
      ]} />
    </div>
    {!evidence && drawingNotices}
    <div className="sales-workspace-drawing-view draft-pdf-frame">
      {evidence && (editMode || evidence.marking || notice) && (
        <div className="draft-pdf-notices-overlay">{drawingNotices}</div>
      )}
      {openPanel && ready && <section className="draft-pdf-panel" id={panelId} ref={panel} aria-label={panelNames[openPanel]}>
        <header>
          <strong>{panelNames[openPanel]}</strong>
          <button type="button" className="draft-pdf-panel-close" aria-label="关闭图纸面板"
            onClick={() => dismissPanel()}><X size={16} /></button>
        </header>
        {openPanel === "search" && <form className="draft-pdf-search" onSubmit={event => { event.preventDefault(); findText(); }}>
          <input aria-label="查找图纸文字" value={query} onChange={event => setQuery(event.target.value)} data-start-focus />
          <button className="button" type="submit" disabled={!query.trim()}>查找</button>
          <button className="button" type="button" disabled={!matches.total} onClick={() => findText("again", true)}>上一个</button>
          <button className="button" type="button" disabled={!matches.total} onClick={() => findText("again")}>下一个</button>
          <span role="status">{matches.total ? matches.current + " / " + matches.total : searched ? "没有找到匹配文字" : ""}</span>
        </form>}
        {openPanel === "outline" && <div className="draft-pdf-outline">
          <label>跳到页面 <select value={page} data-start-focus onChange={event => { goto(Number(event.target.value)); dismissPanel(); }}>
            {Array.from({ length: ready.pdf.numPages }, (_, i) => <option key={i} value={i + 1}>第 {i + 1} 页</option>)}
          </select></label>
          {!!outline.length && <OutlineLinks items={outline} navigate={destination => {
            void ready.links.goToDestination(destination);
            dismissPanel();
          }} />}
        </div>}
      </section>}
      {error ? <div className="sales-workspace-drawing-empty" role="alert">
        <p>{error}</p>
        <Button type="button" size="sm" variant="secondary" onClick={retry}>重试预览</Button>
      </div> : !ready && <p role="status">{!file ? emptyMessage : "正在载入图纸…"}</p>}
      <div className="draft-pdf-container" ref={frame} hidden={!file || Boolean(error)} tabIndex={evidence?.marking ? 0 : undefined}
        onKeyDown={event => {
          if (!evidence?.marking) return;
          if (event.key === "Escape") { event.preventDefault(); evidence.onCancel(); }
          if (event.key === "Enter" && event.target === frame.current) { event.preventDefault(); mark(cursor.x, cursor.y); }
          if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
          event.preventDefault();
          const step = event.shiftKey ? 0.1 : 0.01;
          const clamp = (value: number) => Math.max(0, Math.min(1, value));
          setCursor(current => ({
            x: clamp(current.x + (event.key === "ArrowRight" ? step : event.key === "ArrowLeft" ? -step : 0)),
            y: clamp(current.y + (event.key === "ArrowDown" ? step : event.key === "ArrowUp" ? -step : 0)),
          }));
        }}>
        <div className="pdfViewer" ref={pagesElement} />
        {activeView && (evidence?.marking || locationMatches) && <div className="draft-pdf-mark-layer" ref={markLayer}
          data-marking={Boolean(evidence?.marking)} aria-hidden="true"
          onClick={event => {
            const bounds = event.currentTarget.getBoundingClientRect();
            mark((event.clientX - bounds.x) / bounds.width, (event.clientY - bounds.y) / bounds.height);
          }}>
          <span className={evidence?.marking ? "sel-keypoint" : "sel-pin"} ref={marker}
            style={{ left: mx * 100 + "%", top: my * 100 + "%" }}>
            {locationMatches ? <><MapPin size={19} /><b>{location.label}</b></> : "＋"}
          </span>
        </div>}
      </div>
    </div>
  </div>;
}

export function mountDraftDrawingPreview(host: HTMLElement, file?: Original, emptyMessage?: string) {
  const root = createRoot(host);
  root.render(<PdfDrawingPreview file={file} emptyMessage={emptyMessage} />);
  return () => root.unmount();
}
