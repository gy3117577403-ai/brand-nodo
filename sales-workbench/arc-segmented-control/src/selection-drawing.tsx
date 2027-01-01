import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { attachDrawingNavigation, makePanRoom, resetDrawingPosition } from "./drawing-navigation";
import {
  Download,
  FilePlus2,
  FileUp,
  FileText,
  Focus,
  ImageOff,
  Link2,
  MapPin,
  Minus,
  Plus,
  RotateCw,
  Maximize2,
  Minimize2,
  RotateCcw,
  ScanSearch,
} from "lucide-react";
import { Select } from "./arc/select/select";
import { ButtonGroup } from "./arc/button-group/button-group";
import { explain, selectionFileUrl, type Original, type Point, type SelectionLine } from "./selection-api";
import { FloatingDock, useFocusView } from "./drawing-tools";
import { PdfDrawingPreview, mountDraftDrawingPreview as mountPdf, turn, type PdfViewState } from "./draft-drawing-preview";
import { TimedLoad } from "./quote-cost-progress";
import { QuoteFolderImport, type FolderImportProps } from "./quote-folder-import";
import { DimensionBox, type DimensionAction } from "./selection-dimension-box";
import { showQuoteToast } from "./quote-toast";
import { DrawingThreads } from "./drawing-threads";
import { drawingKey } from "./drawing-notes";

const loadingPdf = <TimedLoad compact label="正在载入图纸" />;
export function mountDraftDrawingPreview(host: HTMLElement, file?: Original, emptyMessage?: string) {
  return mountPdf(host, file, emptyMessage, loadingPdf);
}

type Props = {
  line: Pick<SelectionLine, "key" | "files" | "revisionLabel">;
  inspectOnly?: boolean;
  stagedDrawings: Original[];
  initialStagedDrawing?: string;
  replacedStagedDrawing?: string;
  onStagedDrawing: (id: string) => void;
  onAssociate: (file: Original, trigger: HTMLButtonElement) => void;
  locate: { point: Point; label: string; seq: number } | null;
  dimensions?: DimensionAction;
  replaceDisabled: boolean;
  onReplace: (file: Original, trigger: HTMLButtonElement) => void;
  onUpload: () => void;
  folderImport?: FolderImportProps;
  activeFiles: Map<string, string>;
  drawingViews: Map<string, PdfViewState>;
};
function ReadOnlyThreads(props: Parameters<typeof DrawingThreads>[0]) {
  return <DrawingThreads {...props} readOnly/>;
}
export function DrawingViewer({ line, inspectOnly, stagedDrawings, initialStagedDrawing, replacedStagedDrawing, onStagedDrawing, onAssociate,
  locate, dimensions, onReplace, replaceDisabled, onUpload, folderImport, activeFiles, drawingViews }: Props) {
  const [toolSlot, setToolSlot] = useState<HTMLDivElement | null>(null);
  const pdfFocus = useRef<(() => void) | null>(null);
  const drawings = [...line.files, ...stagedDrawings];
  const defaultFile = line.files.at(-1) ?? stagedDrawings.find(file => file.id === initialStagedDrawing) ?? stagedDrawings.at(-1);
  const [fid, setFid] = useState(() => activeFiles.get(line.key) ?? defaultFile?.id ?? "");
  const file = drawings.find(drawing => drawing.id === fid) ?? defaultFile;
  const unassigned = stagedDrawings.some(drawing => drawing.id === file?.id);
  const revision = unassigned ? "" : file?.revisionLabel ?? line.revisionLabel;
  const ext = file?.name.split(".").pop()?.toLowerCase();
  const isPdf = ext === "pdf";
  const preview = ["png", "jpg", "jpeg", "webp", "bmp", "gif", "avif"].includes(ext || "");
  const [source, setSource] = useState<ImageBitmap | null>(null);
  const photo = file && preview ? drawingViews.get(file.id) : undefined;
  const [page, setPage] = useState(1),
    [zoom, setZoom] = useState(() => typeof photo?.mode === "number" ? photo.mode : 1),
    [rotation, setRotation] = useState(() => photo?.rotation ?? 0);
  const [magnify, setMagnify] = useState(false);
  const box = useRef<{ x: number; y: number; pointer: number } | null>(null);
  const outline = useRef<HTMLSpanElement>(null);
  const [error, setError] = useState(""),
    [ready, setReady] = useState(false);
  useEffect(() => {
    if (preview && file && ready) drawingViews.set(file.id, { page: 1, mode: zoom, rotation });
  }, [drawingViews, file?.id, preview, ready, zoom, rotation]);
  const sheet = useRef<HTMLDivElement>(null);

  const [size, setSize] = useState({ w: 0, h: 0 });
  const w = (rotation % 2 ? source?.height : source?.width) ?? 1;
  const h = (rotation % 2 ? source?.width : source?.height) ?? 1;
  const scale = Math.max(0.02, Math.min((size.w - 16) / w, (size.h - 16) / h)) * zoom;
  const cssW = Math.max(1, Math.round(w * scale)), cssH = Math.max(1, Math.round(h * scale));
  const frame = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    spot = useRef<HTMLSpanElement>(null);
  const newest = line.files.at(-1)?.id;
  const previousNewest = useRef(newest);
  const imageFocus = useFocusView(frame);
  const container = useRef<HTMLElement>(null);
  useEffect(()=>{
    const update=()=>window.dispatchEvent(new Event("nodo:reading-drawing"));
    update();
    return ()=>{queueMicrotask(update);};
  },[!!file]);
  const picking = dimensions?.active && !unassigned && (isPdf || preview) ? dimensions : undefined;
  useEffect(() => {
    if (!dimensions) return;
    if (dimensions.active && !picking) {
      showQuoteToast({message: unassigned ? "请先把图纸关联到当前产品" : "请选择 PDF 或图片后框选",tone:"info"});
      dimensions.cancel();
      return;
    }
    const shortcut = (event: KeyboardEvent) => {
      if (event.repeat || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
          event.defaultPrevented || event.key.toLowerCase() !== "d") return;
      const target = event.target;
      if (!(target instanceof Element) || target.closest("input,textarea,select,[contenteditable=true],[role=textbox],[role=combobox]") ||
          document.querySelector('dialog[open], [role="dialog"][data-state="open"], [role="menu"]')) return;
      if (!container.current?.contains(target) && !container.current?.matches(":hover")) return;
      event.preventDefault();
      if (picking) dimensions.cancel(); else dimensions.start();
    };
    document.addEventListener("keydown",shortcut);
    return () => document.removeEventListener("keydown",shortcut);
  }, [dimensions, picking, unassigned]);
  useEffect(() => {
    if (file) activeFiles.set(line.key, file.id);
  }, [activeFiles, line.key, file?.id]);
  useEffect(() => {
    if (newest && previousNewest.current !== newest) {
      setFid(newest);
      setPage(1);
      setRotation(0);
      setZoom(1);
    }
    previousNewest.current = newest;
  }, [newest]);
  useEffect(() => {
    if (!frame.current) return;
    const node = frame.current;
    const resize = new ResizeObserver(() => setSize({ w: node.clientWidth, h: node.clientHeight }));
    resize.observe(node);
    return () => resize.disconnect();
  }, [isPdf]);
  useEffect(() => {
    let disposed = false,
      bitmap: ImageBitmap | undefined;
    const abort = new AbortController();
    setSource(null);
    setReady(false);
    setError("");
    if (file && preview)
      void (async () => {
        const res = await fetch(selectionFileUrl(file.id), { signal: abort.signal });
        if (!res.ok) throw new Error("原图读取失败");
        const bytes = await res.arrayBuffer();
        if (disposed) return;
        bitmap = await createImageBitmap(
          new Blob([bytes], { type: "image/" + (ext === "jpg" ? "jpeg" : ext) }),
        );
        if (disposed) bitmap.close();
        else setSource(bitmap);
      })().catch((e) => {
        if (!disposed) setError(explain(e));
      });
    return () => {
      disposed = true;
      abort.abort();
      bitmap?.close();
    };
  }, [file?.id, preview, ext]);
  useEffect(() => {
    if (!locate) return;
    setFid(locate.point.file);
    setPage(locate.point.page);
  }, [locate?.seq]);
  useEffect(() => {
    if (!replacedStagedDrawing) return;
    setFid(replacedStagedDrawing);
    setPage(1);
    setRotation(0);
    setZoom(1);
  }, [replacedStagedDrawing]);
  useEffect(() => {
    if (!source || !size.w || !size.h) return;
    try {
      const dpr = Math.min(window.devicePixelRatio || 1, 2, 6500 / cssW, 6500 / cssH);
      const out = document.createElement("canvas");
      out.width = Math.max(1, Math.round(cssW * dpr));
      out.height = Math.max(1, Math.round(cssH * dpr));
      const ctx = out.getContext("2d")!;
      ctx.translate(out.width / 2, out.height / 2);
      ctx.rotate((rotation * Math.PI) / 2);
      const imageWidth = source.width * scale * dpr, imageHeight = source.height * scale * dpr;
      ctx.drawImage(source, -imageWidth / 2, -imageHeight / 2, imageWidth, imageHeight);
      if (!canvas.current) return;
      const visible = canvas.current;
      visible.width = out.width;
      visible.height = out.height;
      visible.getContext("2d")!.drawImage(out, 0, 0);
      setError("");
      setReady(true);
    } catch (e) {
      setError(explain(e));
    }
  }, [source, page, rotation, zoom, size.w, size.h]);
  const shown =
    locate && locate.point.file === file?.id && locate.point.page === page
      ? turn(locate.point.x, locate.point.y, rotation)
      : null;
  useEffect(() => {
    if (ready && shown && spot.current) spot.current.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [locate?.seq, ready]);
  const changeFile = (id: string) => {
    picking?.cancel();
    if (stagedDrawings.some(drawing => drawing.id === id)) onStagedDrawing(id);
    if (file?.id === id) return;
    setReady(false);
    setFid(id);
    setPage(1);
    const view = drawingViews.get(id);
    setRotation(view?.rotation ?? 0);
    setZoom(typeof view?.mode === "number" ? view.mode : 1);
  };
  useEffect(() => {
    setMagnify(false);
    box.current = null;
    if (frame.current) resetDrawingPosition(frame.current);
  }, [file?.id]);
  useEffect(() => {
    if (!frame.current || !ready || !source || error || picking || magnify) return;
    return attachDrawingNavigation(frame.current, {
      sheet: () => sheet.current,
      zoomBy: factor => flushSync(() => setZoom(value => Math.max(0.5, Math.min(4, value * factor)))),
      allowPan: true,
    });
  }, [ready, source, error, picking, magnify]);
  return (
    <section ref={container} className="sel-viewer" aria-label="原图核对" data-pdf={isPdf} data-has-drawing={Boolean(file) || undefined}>
      <div className="sel-filebar">
        <div className="sel-filename">
          <FileText size={16} aria-hidden />
          {drawings.length > 1 ? (
            <Select
              label="切换原图"
              value={file?.id}
              onValueChange={changeFile}
              options={drawings.map((f) => ({
                value: f.id,
                label: f.name + (stagedDrawings.some(drawing => drawing.id === f.id)
                  ? " · 待关联" : f.revisionLabel ? " · " + f.revisionLabel : ""),
              }))}
            />
          ) : (
            file ? <a aria-label="下载原图" title={file.name + " · 下载原图"} href={selectionFileUrl(file.id)} download={file.name}>
              <strong>{file.name}</strong>
            </a> : <strong>尚未附图</strong>
          )}
          {unassigned ? <small>待关联</small> : revision && <small>{revision}</small>}
        </div>
        {isPdf && file && !unassigned && <div className="sel-tool-slot" ref={setToolSlot}/>}
        <div className="sel-file-actions">
          {!inspectOnly && (folderImport ? <QuoteFolderImport {...folderImport} onSupplement={onUpload} /> :
          <button type="button" aria-label="上传图纸" title="上传图纸" disabled={replaceDisabled} onClick={onUpload}>
            <FilePlus2 size={17} aria-hidden="true" />
          </button>)}
          {file && drawings.length > 1 &&
            <a aria-label="下载原图" title="下载原图" href={selectionFileUrl(file.id)} download={file.name}>
              <Download size={16} aria-hidden />
            </a>}
          {!inspectOnly && !isPdf && file && <button type="button" aria-label="替换图纸" title="替换图纸"
            disabled={replaceDisabled} onClick={event => onReplace(file, event.currentTarget)}>
            <FileUp size={16} aria-hidden />
          </button>}
          {file && (isPdf || preview) && <button type="button" aria-label="全屏阅图" title="全屏阅图"
            onClick={() => isPdf ? pdfFocus.current?.() : imageFocus.toggle()}><Maximize2 size={16} /></button>}
          {!inspectOnly && file && unassigned && <button type="button" aria-label="关联图纸" title="关联图纸" disabled={replaceDisabled}
            onClick={event => onAssociate(file, event.currentTarget)}>
            <Link2 size={17} aria-hidden="true" />
          </button>}
        </div>
      </div>
      {isPdf && file ? <PdfDrawingPreview key={file.id} file={file} views={drawingViews} focusTrigger={pdfFocus} toolSlot={toolSlot}
        loadingIndicator={loadingPdf} sharedNotes={unassigned ? undefined : inspectOnly ? ReadOnlyThreads : DrawingThreads}
        onReplace={inspectOnly || replaceDisabled ? undefined : trigger => onReplace(file, trigger)}
        evidence={{ locate,
          region: picking ? (pdf,n,angle,host) => <DimensionBox key={file.id+":"+n+":"+angle} picker={picking}
            file={file.id} page={n} angle={angle} source={{pdf}} host={host}/> : undefined }} /> :
        <div className="sel-canvas-frame" ref={frame} tabIndex={-1}
          onKeyDown={e=>{ if(e.key==="Escape" && imageFocus.focused && !picking) imageFocus.toggle(); }}>
          {!unassigned && file && drawingKey(file) && ready && preview && sheet.current && frame.current &&
            <div className="dw-image-layer"><DrawingThreads readOnly={inspectOnly} scope="quote" file={file.id} sheet={sheet.current}
              viewport={frame.current} page={page} angle={rotation*90} go={setPage} disabled={!!picking}/></div>}
          {imageFocus.focused && <button type="button" className="drawing-exit drawing-glass" aria-label="退出全屏" onClick={imageFocus.toggle}><Minimize2 size={16}/></button>}
          {file && ready && preview && !picking && <FloatingDock host={frame} pinned={false}>
            <ButtonGroup label="原图工具" size="sm" items={[
              ...(inspectOnly ? [{id:"box",label:magnify?"取消框选":"框选放大",icon:<ScanSearch/>,iconOnly:true,
                onSelect:()=>setMagnify(value=>!value)}] : []),
              {id:"left",label:"向左旋转",icon:<RotateCcw/>,iconOnly:true,onSelect:()=>setRotation(v=>(v+3)%4)},
              {id:"rotate",label:"旋转原图",icon:<RotateCw/>,iconOnly:true,onSelect:()=>setRotation(v=>(v+1)%4)},
              {id:"out",label:"缩小",icon:<Minus/>,iconOnly:true,disabled:zoom<=.5,onSelect:()=>setZoom(v=>Math.max(.5,v-.25))},
              {id:"fit",label:"适合窗口",icon:<Focus/>,content:Math.round(zoom*100)+"%",onSelect:()=>{if(frame.current)resetDrawingPosition(frame.current);setZoom(1);}},
              {id:"in",label:"放大",icon:<Plus/>,iconOnly:true,disabled:zoom>=4,onSelect:()=>setZoom(v=>Math.min(4,v+.25))},
            ]}/>
          </FloatingDock>}
        <div className="sel-canvas-center">
          <div
            className="sel-paper"
            ref={sheet}
            hidden={!file || !preview || !ready || Boolean(error)}
            style={{ width: cssW, height: cssH }}
            aria-label="原图页面"
          >
            <canvas ref={canvas} aria-label={file?.name + " 第 " + page + " 页"} />
            {inspectOnly && magnify && <div className="desk-photo-zoom"
              onPointerDown={event => {
                if (event.button || !event.isPrimary) return;
                const rect = event.currentTarget.getBoundingClientRect();
                event.currentTarget.setPointerCapture(event.pointerId);
                box.current = { x: event.clientX - rect.left, y: event.clientY - rect.top, pointer: event.pointerId };
              }}
              onPointerMove={event => {
                const start = box.current;
                if (start?.pointer !== event.pointerId || !outline.current) return;
                const rect = event.currentTarget.getBoundingClientRect();
                const x = event.clientX - rect.left, y = event.clientY - rect.top;
                Object.assign(outline.current.style, { display: "block", left: Math.min(start.x, x) + "px",
                  top: Math.min(start.y, y) + "px", width: Math.abs(x - start.x) + "px", height: Math.abs(y - start.y) + "px" });
              }}
              onLostPointerCapture={() => { box.current = null; if (outline.current) outline.current.style.display = "none"; }}
              onPointerUp={event => {
                const start = box.current, host = frame.current, paper = sheet.current;
                if (start?.pointer !== event.pointerId || !paper || !host) return;
                const rect = paper.getBoundingClientRect();
                const x = Math.min(rect.width, Math.max(0, event.clientX - rect.left));
                const y = Math.min(rect.height, Math.max(0, event.clientY - rect.top));
                const w = Math.abs(start.x - x), h = Math.abs(start.y - y);
                if (w < 6 || h < 6) return;
                box.current = null;
                makePanRoom(host, paper);
                flushSync(() => {
                  setMagnify(false);
                  setZoom(Math.min(4, zoom * .94 * Math.min(host.clientWidth / w, host.clientHeight / h)));
                });
                const view = host.getBoundingClientRect(), scaled = paper.getBoundingClientRect();
                host.scrollBy(scaled.left + scaled.width * (x + start.x) / (2 * rect.width) - view.left - view.width / 2,
                  scaled.top + scaled.height * (y + start.y) / (2 * rect.height) - view.top - view.height / 2);
              }}><span ref={outline}/></div>}
              {picking && file && source && ready && frame.current && <DimensionBox key={file.id}
                picker={picking} file={file.id} page={page} angle={rotation*90} source={{bitmap:source}} host={frame.current} />}
            {shown && (
              <span
                ref={spot}
                className="sel-pin"
                style={{ left: shown[0] * 100 + "%", top: shown[1] * 100 + "%" }}
              >
                <MapPin size={19} />
                <b>{locate?.label}</b>
              </span>
            )}
          </div>
          {(!file || !preview || error || !ready) && (
            <div className="sel-draw-empty" role={!file || !preview || error ? "status" : undefined}>
              {(!file || !preview || error) && <ImageOff size={26} />}
              <strong>
                {!file
                  ? "此明细尚未附图"
                  : !preview
                    ? "请下载原件核对"
                    : error
                      ? "此文件暂时无法预览"
                      : <TimedLoad key={file.id} label="正在载入原图" />}
              </strong>
              {file && (!preview || error) && (
                <a href={selectionFileUrl(file.id)} download={file.name}>
                  下载 {file.name}
                </a>
              )}
            </div>
          )}
        </div>
      </div>
      }
    </section>
  );
}
