import { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Eraser, Highlighter, List, MapPin, PenLine, Printer, Save, Search, Type, X } from "lucide-react";
import { drawingKey, DrawingLayer, turn, useDrawingNotes } from "./drawing-notes";
import { managePageViews, type PageViews, type PdfViewState } from "./drawing-view";
import { annotatedPdf, printDrawing, savePdf } from "./drawing-output";
import { DrawingTools, Thumb, useFocusView } from "./drawing-tools";
export type { PdfViewState } from "./drawing-view";
export { turn } from "./drawing-notes";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";
import type { EventBus, PDFLinkService, PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";
import { ButtonGroup, type ButtonGroupItem } from "./arc/button-group/button-group";
import Button from "./arc/button/button";
import { pdfAssets, selectionFileUrl, type Original, type Point } from "./selection-api";
import { attachDrawingNavigation } from "./drawing-navigation";
import "pdfjs-dist/web/pdf_viewer.css";
import "./draft-drawing-preview.css";

type Outline = NonNullable<Awaited<ReturnType<PDFDocumentProxy["getOutline"]>>>;
type Loaded = {
  pdf: PDFDocumentProxy;
  viewer: PDFViewer;
  links: PDFLinkService;
  events: EventBus;
  views: PageViews;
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

export type DrawingEvidence = {
  locate: { point: Point; label: string; seq: number } | null;
  region?: (pdf: PDFDocumentProxy, page: number, rotation: number, host: HTMLDivElement) => React.ReactNode;
} & (
  | { marking: string; onMark: (point: Point) => void; onCancel: () => void }
  | { marking?: never; onMark?: never; onCancel?: never }
);

type PdfPreviewProps = {
  toolSlot?: HTMLElement | null;
  sharedNotes?: typeof import("./drawing-threads").DrawingThreads;
  file?: Original; emptyMessage?: string; evidence?: DrawingEvidence;
  loadingIndicator?: React.ReactNode;
  views?: Map<string, PdfViewState>;
  onReplace?: (trigger: HTMLButtonElement) => void;
  focusTrigger?: React.Ref<() => void>;
};

export function PdfDrawingPreview(props: PdfPreviewProps) {
  const [attempt, setAttempt] = useState(0);
  return <PdfSession {...props} key={props.file?.id + ":" + attempt} retry={() => setAttempt(n => n + 1)} />;
}

function PdfSession({ toolSlot, file, emptyMessage, evidence, views, onReplace, focusTrigger, retry, loadingIndicator, sharedNotes: DrawingThreads }: PdfPreviewProps & { retry: () => void }) {
  const frame = useRef<HTMLDivElement>(null);
  const pagesElement = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState<Loaded>();
  const [page, setPage] = useState(1);
  const host = useRef<HTMLDivElement>(null);
  const focus = useFocusView(host, ready?.views);
  useImperativeHandle(focusTrigger, () => focus.toggle, [focus.toggle]);
  const scope = drawingKey(file);
  const notes = useDrawingNotes(scope, page);
  const [percent, setPercent] = useState(100);
  const [placed, setPlaced] = useState(0);
  const [rotation, setRotation] = useState(0);
  const [outline, setOutline] = useState<Outline>([]);
  const [openPanel, setOpenPanel] = useState<Panel | null>(null);
  const panelId = useId();
  const panel = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const [query, setQuery] = useState("");
  const [searched, setSearched] = useState(false);
  const [matches, setMatches] = useState({ current: 0, total: 0 });
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [cursor, setCursor] = useState({ x: 0.5, y: 0.5 });
  const [pageView, setPageView] = useState<HTMLDivElement>();
  const marker = useRef<HTMLSpanElement>(null);
  const markLayer = useRef<HTMLDivElement>(null);
  const activeView = pageView;
  const takingRegion = !!evidence?.region;
  useLayoutEffect(() => () => ready?.views.remember(), [ready]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 2600);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (!file) return;
    const container = frame.current!;
    const viewerNode = pagesElement.current!;
    const abort = new AbortController();
    const { signal } = abort;
    let viewer: PDFViewer | undefined;
    let loading: PDFDocumentLoadingTask | undefined;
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
        enableDetailCanvas: true, annotationEditorMode: engine.AnnotationEditorType.DISABLE, removePageBorders: true });
      viewer = controller;
      links.setViewer(controller);
      const navigation = managePageViews(pdf, controller, events, container, signal, scope, file.id, views,
        (n, angle, value) => {
          if (signal.aborted) return;
          setPage(n); setPlaced(n); setRotation(angle); setPercent(value);
          setPageView(controller.getPageView(n - 1)?.div);
        }, setNotice, !!DrawingThreads);
      events.on("pagesinit", () => {
        controller.scrollMode = web.ScrollMode.PAGE;
        navigation.start();
      }, { signal });
      events.on("pagerendered", ({ error: renderError, pageNumber }: { error?: Error; pageNumber: number }) => {
        if (pageNumber !== controller.currentPageNumber || signal.aborted) return;
        if (renderError) { setError("此页未能显示，请重试或下载原图。"); return; }
        setReady(current => current ?? { pdf, viewer: controller, links, events, views: navigation });
        setPageView(controller.getPageView(pageNumber - 1)?.div);
      }, { signal });
      events.on("pagechanging", ({ pageNumber }: { pageNumber: number }) => {
        setPage(pageNumber);
        setPageView(controller.getPageView(pageNumber - 1)?.div);
      }, { signal });
      events.on("updatefindmatchescount", ({ matchesCount }: { matchesCount: typeof matches }) => setMatches(matchesCount), { signal });
      events.on("updatefindcontrolstate", ({ matchesCount, state }: { matchesCount: typeof matches; state: number }) => {
        setMatches(matchesCount);
        setSearched(state !== web.FindState.PENDING);
      }, { signal });
      controller.setDocument(pdf);
      links.setDocument(pdf);
      void pdf.getOutline().then(items => { if (!signal.aborted) setOutline(items ?? []); }).catch(() => {});
    })().catch(cause => {
      if (signal.aborted) return;
      setError(cause?.status === 401 ? "登录已过期，请重新登录。" :
        [403, 404].includes(cause?.status) ? "无法读取原图，请确认文件或查看权限。" :
        "图纸加载失败，请重试或下载原图。");
    });
    return () => {
      abort.abort();
      viewer?.setDocument(null);
      if (loading) void loading.destroy().catch(() => {});
    };
  }, [file?.id, views, scope, DrawingThreads]);
  useEffect(() => {
    if (!ready || !frame.current || takingRegion) return;
    const node = frame.current;
    const allowPan = !notes.tool && !evidence?.marking;
    const detach = attachDrawingNavigation(node, {
      sheet: () => ready.viewer.getPageView(ready.viewer.currentPageNumber - 1)?.div ?? null,
      zoomBy: factor => ready.viewer.updateScale({ scaleFactor: factor, drawingDelay: 100 }),
      allowPan,
      controls: DrawingThreads ? ready.views : undefined,
    });
    if (allowPan) node.addEventListener("dblclick", ready.views.doubleClick);
    return () => { detach(); node.removeEventListener("dblclick", ready.views.doubleClick); };
  }, [ready, notes.tool, evidence?.marking, takingRegion]);
  function dismissPanel(focus = true) {
    setOpenPanel(null);
    if (focus) trigger.current?.focus({ preventScroll: true });
  }
  function togglePanel(next: Panel | null) {
    if (next) trigger.current = host.current?.querySelector<HTMLElement>('[data-key="more"]') ?? null;
    setOpenPanel(next);
  }
  useEffect(() => {
    if (!openPanel) return;
    panel.current?.querySelector<HTMLElement>("[data-start-focus]")?.focus({ preventScroll: true });
    const abort = new AbortController();
    document.addEventListener("pointerdown", event => {
      if (event.target instanceof Node && !panel.current?.contains(event.target) && !(event.target as HTMLElement).closest?.(".drawing-dock, .drawing-pages")) {
        dismissPanel(false);
      }
    }, { signal: abort.signal });
    return () => abort.abort();
  }, [openPanel]);
  useEffect(() => {
    const location = evidence?.locate;
    if (!ready || !location || location.point.file !== file?.id) return;
    if (location.point.page > 0 && location.point.page <= ready.pdf.numPages) {
      ready.views.go(location.point.page);
    }
  }, [ready, evidence?.locate?.seq, file?.id]);
  useEffect(() => {
    if (!evidence?.marking && !takingRegion) return;
    notes.select("");
    setOpenPanel(null);
    setCursor({ x: 0.5, y: 0.5 });
    frame.current?.focus({ preventScroll: true });
  }, [evidence?.marking, ready, takingRegion]);
  useLayoutEffect(() => {
    const layer = markLayer.current, container = frame.current;
    if (!activeView || !layer || !container) return;
    const align = () => {
      const paper = activeView.getBoundingClientRect(), origin = container.getBoundingClientRect();
      layer.style.left = paper.left - origin.left - container.clientLeft + container.scrollLeft + "px";
      layer.style.top = paper.top - origin.top - container.clientTop + container.scrollTop + "px";
      layer.style.width = paper.width + "px";
      layer.style.height = paper.height + "px";
    };
    align();
    const size = new ResizeObserver(align);
    size.observe(activeView);
    size.observe(container);
    const room = new MutationObserver(align);
    room.observe(container, { attributes: true, attributeFilter: ["data-pan-room"] });
    return () => { size.disconnect(); room.disconnect(); };
  }, [activeView, ready, evidence?.marking, evidence?.locate?.seq, rotation, page]);
  useEffect(() => {
    marker.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeView, evidence?.locate?.seq]);
  function mark(x: number, y: number) {
    if (!file || !ready || !evidence?.marking) return;
    const [nx, ny] = turn(x, y, (4 - rotation / 90) % 4);
    evidence.onMark({ file: file.id, page, x: nx, y: ny });
  }

  const goto = (next: number) => ready?.views.go(next);
  const findText = (type: "" | "again" = "", previous = false) => {
    setSearched(false);
    ready?.events.dispatch("find", { type, query: query.trim(), highlightAll: true, findPrevious: previous,
      caseSensitive: false, entireWord: false, matchDiacritics: false });
  };
  async function downloadCopy() {
    if (!ready || !file || saving) return;
    setSaving(true);
    setNotice("");
    try {
      (document.activeElement as HTMLElement | null)?.blur();
      savePdf(await annotatedPdf(ready.pdf, ready.views, notes), file.name.replace(/\.pdf$/i, "-批注.pdf"));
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
      await printDrawing(ready.pdf, ready.views, notes, output);
    } catch {
      if (!output.closed) output.document.body.textContent = "暂时无法生成打印预览。";
    }
  }
  const location = evidence?.locate;
  const locationMatches = location && location.point.file === file?.id && location.point.page === page && !evidence?.marking;
  const [mx, my] = locationMatches ? turn(location.point.x, location.point.y, rotation / 90)
    : [cursor.x, cursor.y];
  const drawingNotices = <>
    {notes.failure && <p className="draft-pdf-notice" role="alert">{notes.failure}</p>}
    {evidence?.marking && <div className="draft-pdf-mark" role="status">
      点图标记「{evidence.marking}」 <button type="button" className="button" onClick={evidence.onCancel}>取消</button>
    </div>}
    {notice && <p className="draft-pdf-notice" role="status">{notice}</p>}
  </>;
  return <div className="draft-drawing-preview arc-workbench-theme" data-embedded={Boolean(evidence)}>
    <div ref={host} tabIndex={-1} className="sales-workspace-drawing-view draft-pdf-frame"
      data-placed={!!ready && placed===page} role={focus.focused ? "dialog" : undefined}
      aria-modal={focus.focused || undefined} aria-label={focus.focused ? "全屏阅图" : undefined}>
      {DrawingThreads && scope && ready && file && activeView && frame.current && !error &&
        <DrawingThreads scope="quote" file={file.id} sheet={activeView} viewport={frame.current}
          page={page} angle={rotation} go={ready.views.go} disabled={takingRegion || !!evidence?.marking || !!notes.tool || !!openPanel}
          navigation={{views:ready.views,percent,focus:focus.toggle,expanded:focus.focused,slot:focus.focused ? null : toolSlot}}/>}
      {ready && file && !error && !takingRegion && <DrawingTools host={host} file={file} page={page} count={ready.pdf.numPages}
        percent={percent} views={ready.views} notes={notes} focus={focus} busy={saving} marking={!!evidence?.marking}
        panelOpen={!!openPanel} panel={togglePanel} onSave={downloadCopy} onPrint={print} onReplace={onReplace} />}
      {(evidence?.marking || notice || notes.failure) && <div className="draft-pdf-notices-overlay">{drawingNotices}</div>}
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
          {ready.pdf.numPages > 1 && <div className="drawing-thumbs">
            {Array.from({length:ready.pdf.numPages}, (_,i) => <button type="button" key={i}
              aria-current={page === i+1 ? "page" : undefined} onClick={()=>{goto(i+1);dismissPanel();}}>
              <Thumb pdf={ready.pdf} n={i+1} views={ready.views}/>第 {i+1} 页
            </button>)}
          </div>}
          {!!outline.length && <OutlineLinks items={outline} navigate={destination => {
            void ready.links.goToDestination(destination);
            dismissPanel();
          }} />}
        </div>}
      </section>}
      {focus.focused && (error || !ready) && <button type="button" className="drawing-exit drawing-glass" onClick={focus.toggle} aria-label="退出全屏"><X size={16}/></button>}
      {error ? <div className="sales-workspace-drawing-empty" role="alert">
        <p>{error}</p>
        <Button type="button" size="sm" variant="secondary" onClick={retry}>重试预览</Button>
      </div> : (!ready || placed!==page) && <p role={file && loadingIndicator ? undefined : "status"}>
        {!file ? emptyMessage : loadingIndicator ?? "正在载入图纸…"}
      </p>}
      <div className="draft-pdf-container" ref={frame} hidden={!file || Boolean(error)} tabIndex={0}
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
        {activeView && ready && <div className="draft-pdf-mark-layer" ref={markLayer}
          data-marking={Boolean(evidence?.marking)}
          onClick={event => {
            if (!evidence?.marking) return;
            const bounds = event.currentTarget.getBoundingClientRect();
            mark((event.clientX - bounds.x) / bounds.width, (event.clientY - bounds.y) / bounds.height);
          }}>
          <DrawingLayer key={page} angle={rotation} notes={notes} onZoom={ready.views.zoomArea} blocking={!!evidence?.marking || takingRegion} />
          {host.current && placed === page && evidence?.region?.(ready.pdf, page, rotation, host.current)}
          {(evidence?.marking || locationMatches) && <span aria-hidden className={evidence?.marking ? "sel-keypoint" : "sel-pin"} ref={marker}
            style={{ left: mx * 100 + "%", top: my * 100 + "%" }}>
            {locationMatches ? <><MapPin size={19} /><b>{location.label}</b></> : "＋"}
          </span>}
        </div>}
      </div>
    </div>
  </div>;
}

export function mountDraftDrawingPreview(host: HTMLElement, file?: Original, emptyMessage?: string, loadingIndicator?: React.ReactNode) {
  const root = createRoot(host);
  root.render(<PdfDrawingPreview file={file} emptyMessage={emptyMessage} loadingIndicator={loadingIndicator} />);
  return () => root.unmount();
}
