import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { attachDrawingNavigation, resetDrawingPosition } from "./drawing-navigation";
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
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { Select } from "./arc/select/select";
import { ButtonGroup } from "./arc/button-group/button-group";
import { explain, selectionFileUrl, type Original, type Point, type SelectionLine } from "./selection-api";
import { PdfDrawingPreview, PdfToolbarActions, turn, type PdfViewState } from "./draft-drawing-preview";
import { QuoteFolderImport, type FolderImportProps } from "./quote-folder-import";

type Props = {
  line: SelectionLine;
  stagedDrawings: Original[];
  initialStagedDrawing?: string;
  replacedStagedDrawing?: string;
  onStagedDrawing: (id: string) => void;
  onAssociate: (file: Original, trigger: HTMLButtonElement) => void;
  locate: { point: Point; label: string; seq: number } | null;
  marking: string;
  onMark: (p: Point) => void;
  onCancel: () => void;
  replaceDisabled: boolean;
  onReplace: (file: Original, trigger: HTMLButtonElement) => void;
  onUpload: () => void;
  folderImport?: FolderImportProps;
  activeFiles: Map<string, string>;
  drawingViews: Map<string, PdfViewState>;
};
export function DrawingViewer({ line, stagedDrawings, initialStagedDrawing, replacedStagedDrawing, onStagedDrawing, onAssociate,
  locate, marking: evidenceField, onMark, onCancel, onReplace, replaceDisabled, onUpload, folderImport, activeFiles, drawingViews }: Props) {
  const drawings = [...line.files, ...stagedDrawings];
  const defaultFile = line.files.at(-1) ?? stagedDrawings.find(file => file.id === initialStagedDrawing) ?? stagedDrawings.at(-1);
  const [fid, setFid] = useState(() => activeFiles.get(line.key) ?? defaultFile?.id ?? "");
  const file = drawings.find(drawing => drawing.id === fid) ?? defaultFile;
  const unassigned = stagedDrawings.some(drawing => drawing.id === file?.id);
  const marking = unassigned ? "" : evidenceField;
  const revision = unassigned ? "" : file?.revisionLabel ?? line.revisionLabel;
  const ext = file?.name.split(".").pop()?.toLowerCase();
  const isPdf = ext === "pdf";
  const preview = ["png", "jpg", "jpeg", "webp", "bmp", "gif", "avif"].includes(ext || "");
  const [source, setSource] = useState<ImageBitmap | null>(null);
  const [page, setPage] = useState(1),
    [zoom, setZoom] = useState(1),
    [rotation, setRotation] = useState(0);
  const [error, setError] = useState(""),
    [ready, setReady] = useState(false);
  const [cursor, setCursor] = useState({ x: 0.5, y: 0.5 });
  const sheet = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const w = (rotation % 2 ? source?.height : source?.width) ?? 1;
  const h = (rotation % 2 ? source?.width : source?.height) ?? 1;
  const scale = Math.max(0.02, Math.min((size.w - 48) / w, (size.h - 52) / h)) * zoom;
  const cssW = Math.max(1, Math.round(w * scale)), cssH = Math.max(1, Math.round(h * scale));
  const frame = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    spot = useRef<HTMLSpanElement>(null);
  const newest = line.files.at(-1)?.id;
  const previousNewest = useRef(newest);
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
    if (stagedDrawings.some(drawing => drawing.id === id)) onStagedDrawing(id);
    setFid(id);
    setPage(1);
    setRotation(0);
    setZoom(1);
  };
  const mark = (x: number, y: number) => {
    if (!file || !marking || !ready) return;
    const [nx, ny] = turn(x, y, (4 - rotation) % 4);
    onMark({ file: file.id, page, x: nx, y: ny });
  };
  useEffect(() => {
    if (!evidenceField) return;
    setCursor({ x: 0.5, y: 0.5 });
    if (unassigned || !preview && !isPdf) {
      const f = line.files.find((f) => /\.(pdf|png|jpe?g|webp|bmp|gif|avif)$/i.test(f.name));
      if (f) changeFile(f.id);
    }
  }, [evidenceField]);
  useEffect(() => {
    if (marking && ready) sheet.current?.focus({ preventScroll: true });
  }, [marking, ready]);
  useEffect(() => {
    if (frame.current) resetDrawingPosition(frame.current);
  }, [file?.id]);
  useEffect(() => {
    if (!frame.current || !ready || !source || error) return;
    return attachDrawingNavigation(frame.current, {
      sheet: () => sheet.current,
      zoomBy: factor => flushSync(() => setZoom(value => Math.max(0.5, Math.min(4, value * factor)))),
      allowPan: !marking,
    });
  }, [ready, source, error, marking]);
  return (
    <section className="sel-viewer" aria-label="原图核对" data-pdf={isPdf} data-has-drawing={Boolean(file) || undefined}>
      <div className="sel-pane-heading">
        <span className="sel-icon">
          <FileText size={17} />
        </span>
        <h2>原图核对</h2>
        <span className="sel-muted">{drawings.length} 份</span>
      </div>
      <div className="sel-filebar">
        <div className="sel-filename">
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
            <strong>{file?.name || "尚未附图"}</strong>
          )}
          {unassigned ? <small>待关联</small> : revision && <small>{revision}</small>}
        </div>
        <div className="sel-file-actions">
          {folderImport ? <QuoteFolderImport {...folderImport} onSupplement={onUpload} /> :
          <button type="button" aria-label="上传图纸" title="上传图纸" disabled={replaceDisabled} onClick={onUpload}>
            <FilePlus2 size={17} aria-hidden="true" />
          </button>}
          {file ? (
            <a aria-label="下载原图" title="下载原图" href={selectionFileUrl(file.id)} download={file.name}>
              <Download size={17} aria-hidden="true" />
            </a>
          ) : (
            <button type="button" aria-label="下载原图" title="上传图纸后可下载" disabled>
              <Download size={17} aria-hidden="true" />
            </button>
          )}
          <button type="button" aria-label="替换图纸" title={file ? "替换图纸" : "上传图纸后可替换"}
            disabled={!file || replaceDisabled} onClick={file ? event => onReplace(file, event.currentTarget) : undefined}>
            <FileUp size={17} aria-hidden="true" />
          </button>
          {file && unassigned && <button type="button" aria-label="关联图纸" title="关联图纸" disabled={replaceDisabled}
            onClick={event => onAssociate(file, event.currentTarget)}>
            <Link2 size={17} aria-hidden="true" />
          </button>}
        </div>
      </div>
      {isPdf && file ? <PdfDrawingPreview key={file.id} file={file} views={drawingViews} evidence={{ locate, marking, onMark, onCancel }} /> : <>
      <div className="sel-viewtools">
        <PdfToolbarActions />
        <div className="sel-pagination">
          <button aria-label="上一页" disabled={!ready || page <= 1} onClick={() => setPage(page - 1)}>
            <ChevronLeft size={15} />
          </button>
          <span>{file && preview ? "1 / 1" : "—"}</span>
          <button aria-label="下一页" disabled>
            <ChevronRight size={15} />
          </button>
        </div>
        <ButtonGroup
          label="原图工具"
          size="sm"
          disabled={!ready}
          items={[
            {
              id: "out",
              label: "缩小",
              icon: <Minus />,
              iconOnly: true,
              disabled: zoom <= 0.5,
              onSelect: () => setZoom((v) => Math.max(0.5, v - 0.25)),
            },
            {
              id: "fit",
              label: "适合窗口",
              icon: <Focus />,
              content: Math.round(zoom * 100) + "%",
              onSelect: () => { if (frame.current) resetDrawingPosition(frame.current); setZoom(1); },
            },
            {
              id: "in",
              label: "放大",
              icon: <Plus />,
              iconOnly: true,
              disabled: zoom >= 4,
              onSelect: () => setZoom((v) => Math.min(4, v + 0.25)),
            },
            {
              id: "rotate",
              label: "旋转原图",
              icon: <RotateCw />,
              iconOnly: true,
              onSelect: () => setRotation((v) => (v + 1) % 4),
            },
          ]}
        />
      </div>
      <div
        className="sel-canvas-frame"
        ref={frame}
        data-marking={Boolean(marking)}
      >
        {marking && (
          <div className="sel-mark-hint" role="status">
            <MapPin size={14} />
            点图标记「{marking}」<button onClick={onCancel}>取消</button>
          </div>
        )}
        <div className="sel-canvas-center">
          <div
            className="sel-paper"
            ref={sheet}
            hidden={!file || !preview || !ready || Boolean(error)}
            style={{ width: cssW, height: cssH }}
            role={marking ? "button" : undefined}
            tabIndex={marking ? 0 : undefined}
            aria-label={marking ? "在原图标记" + marking : "原图页面"}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              mark((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
            }}
            onKeyDown={(e) => {
              if (!marking) return;
              const step = e.shiftKey ? 0.1 : 0.01;
              if (e.key === "Enter") {
                e.preventDefault();
                mark(cursor.x, cursor.y);
              } else if (e.key === "Escape") {
                e.preventDefault();
                onCancel();
              } else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
                e.preventDefault();
                setCursor((p) => ({
                  x: Math.min(
                    1,
                    Math.max(0, p.x + (e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0)),
                  ),
                  y: Math.min(
                    1,
                    Math.max(0, p.y + (e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0)),
                  ),
                }));
              }
            }}
          >
            <span
              className="sel-keypoint"
              hidden={!marking}
              aria-hidden="true"
              style={{ left: cursor.x * 100 + "%", top: cursor.y * 100 + "%" }}
            >
              ＋
            </span>
            <canvas ref={canvas} aria-label={file?.name + " 第 " + page + " 页"} />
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
            <div className="sel-draw-empty" role="status">
              <ImageOff size={26} />
              <strong>
                {!file
                  ? "此明细尚未附图"
                  : !preview
                    ? "请下载原件核对"
                    : error
                      ? "此文件暂时无法预览"
                      : "正在载入原图…"}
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
      </>}
    </section>
  );
}
