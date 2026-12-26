import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Download,
  FileText,
  Focus,
  ImageOff,
  MapPin,
  Minus,
  Plus,
  RotateCw,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import type { PDFDocumentProxy, PDFDocumentLoadingTask, RenderTask } from "pdfjs-dist";
import { Select } from "./arc/select/select";
import { ButtonGroup } from "./arc/button-group/button-group";
import SegmentedControl, { type Segment } from "./arc/segmented-control/segmented-control";
import { explain, pdfAssets, selectionFileUrl, type Point, type SelectionLine } from "./selection-api";

type Loaded = { pdf: PDFDocumentProxy } | { image: ImageBitmap };
export type DrawingPage = Pick<Point, "file" | "page">;
type Props = {
  line: Pick<SelectionLine, "files" | "revisionLabel">;
  fileUrl?: (id: string) => string;
  preferredFile?: string;
  heading?: string;
  headingAction?: ReactNode;
  initialPage?: number;
  onViewChange?: (view: DrawingPage) => void;
  fileTabs?: Segment[];
  toolbarPosition?: "above" | "below";
  locate?: { point: Point; label: string; seq: number } | null;
  marking?: string;
  onMark?: (p: Point) => void;
  onCancel?: () => void;
};
function turn(x: number, y: number, quarter: number) {
  if (quarter === 1) return [1 - y, x];
  if (quarter === 2) return [1 - x, 1 - y];
  if (quarter === 3) return [y, 1 - x];
  return [x, y];
}
export function canPreviewDrawing(name: string) {
  return /\.(pdf|png|jpe?g|webp|bmp|gif|avif)$/i.test(name);
}

export function DrawingViewer({ line, fileUrl = selectionFileUrl, preferredFile, heading = "原图核对", headingAction,
  initialPage = 1, onViewChange, fileTabs, toolbarPosition = "below", locate, marking, onMark, onCancel }: Props) {
  const newest = preferredFile ?? line.files.at(-1)?.id;
  const [fid, setFid] = useState(newest || "");
  const file = line.files.find((f) => f.id === fid) ?? line.files[0];
  const ext = file?.name.split(".").pop()?.toLowerCase();
  const preview = Boolean(file && canPreviewDrawing(file.name));
  const [source, setSource] = useState<Loaded | null>(null);
  const [page, setPage] = useState(initialPage),
    [zoom, setZoom] = useState(1),
    [rotation, setRotation] = useState(0);
  const [error, setError] = useState(""),
    [ready, setReady] = useState(false);
  const [cursor, setCursor] = useState({ x: 0.5, y: 0.5 });
  const sheet = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 }),
    [paper, setPaper] = useState({ w: 0, h: 0 });
  const frame = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    spot = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (newest) {
      setFid(newest);
      setPage(initialPage);
      setRotation(0);
      setZoom(1);
    }
  }, [newest, initialPage]);
  const pages = source && "pdf" in source ? source.pdf.numPages : 1;
  useEffect(() => {
    if (!frame.current) return;
    const node = frame.current;
    const resize = new ResizeObserver(() => setSize({ w: node.clientWidth, h: node.clientHeight }));
    resize.observe(node);
    return () => resize.disconnect();
  }, []);
  useEffect(() => {
    let disposed = false,
      loading: PDFDocumentLoadingTask | undefined,
      bitmap: ImageBitmap | undefined;
    const abort = new AbortController();
    setSource(null);
    setReady(false);
    setError("");
    if (file && preview)
      void (async () => {
        const res = await fetch(fileUrl(file.id), { signal: abort.signal });
        if (!res.ok) throw new Error("原图读取失败");
        const bytes = await res.arrayBuffer();
        if (disposed) return;
        if (ext === "pdf") {
          const moduleUrl = pdfAssets + "build/pdf.min.mjs";
          const { getDocument, GlobalWorkerOptions }: typeof import("pdfjs-dist") = await import(
            /* @vite-ignore */ moduleUrl
          );
          if (disposed) return;
          GlobalWorkerOptions.workerSrc = pdfAssets + "build/pdf.worker.min.mjs";
          loading = getDocument({
            data: new Uint8Array(bytes),
            useSystemFonts: true,
            cMapUrl: pdfAssets + "cmaps/",
            cMapPacked: true,
            standardFontDataUrl: pdfAssets + "standard_fonts/",
            iccUrl: pdfAssets + "iccs/",
            wasmUrl: pdfAssets + "wasm/",
          });
          const pdf = await loading.promise;
          if (!disposed) setSource({ pdf });
        } else {
          bitmap = await createImageBitmap(
            new Blob([bytes], { type: "image/" + (ext === "jpg" ? "jpeg" : ext) }),
          );
          if (disposed) bitmap.close();
          else setSource({ image: bitmap });
        }
      })().catch((e) => {
        if (!disposed) setError(explain(e));
      });
    return () => {
      disposed = true;
      abort.abort();
      if (loading) void loading.destroy().catch(() => {});
      bitmap?.close();
    };
  }, [file?.id, preview, ext, fileUrl]);
  useEffect(() => {
    if (!locate) return;
    setFid(locate.point.file);
    setPage(locate.point.page);
  }, [locate?.seq]);
  useEffect(() => {
    let stopped = false,
      task: RenderTask | undefined;
    if (!source || !size.w || !size.h) return;
    void (async () => {
      const pdfPage = "pdf" in source ? await source.pdf.getPage(page) : null;
      if (stopped) return;
      const bmp = "image" in source ? source.image : null;
      const angle = (pdfPage?.rotate || 0) + rotation * 90;
      const natural = pdfPage?.getViewport({ scale: 1, rotation: angle });
      const w = natural?.width ?? (rotation % 2 ? bmp!.height : bmp!.width);
      const h = natural?.height ?? (rotation % 2 ? bmp!.width : bmp!.height);
      const scale = Math.max(0.02, Math.min((size.w - 48) / w, (size.h - 52) / h)) * zoom;
      const cssW = Math.max(1, Math.round(w * scale)),
        cssH = Math.max(1, Math.round(h * scale));
      const dpr = Math.min(window.devicePixelRatio || 1, 2, 6500 / cssW, 6500 / cssH);
      const out = document.createElement("canvas");
      out.width = Math.max(1, Math.round(cssW * dpr));
      out.height = Math.max(1, Math.round(cssH * dpr));
      const ctx = out.getContext("2d")!;
      if (pdfPage) {
        task = pdfPage.render({
          canvas: out,
          viewport: pdfPage.getViewport({ scale: scale * dpr, rotation: angle }),
        });
        await task.promise;
      } else if (bmp) {
        ctx.translate(out.width / 2, out.height / 2);
        ctx.rotate((rotation * Math.PI) / 2);
        ctx.drawImage(
          bmp,
          (-bmp.width * scale * dpr) / 2,
          (-bmp.height * scale * dpr) / 2,
          bmp.width * scale * dpr,
          bmp.height * scale * dpr,
        );
      }
      if (stopped || !canvas.current) return;
      const visible = canvas.current;
      visible.width = out.width;
      visible.height = out.height;
      visible.getContext("2d")!.drawImage(out, 0, 0);
      setPaper({ w: cssW, h: cssH });
      setError("");
      setReady(true);
    })().catch((e) => {
      if (!stopped) setError(explain(e));
    });
    return () => {
      stopped = true;
      task?.cancel();
    };
  }, [source, page, rotation, zoom, size.w, size.h]);
  useEffect(() => {
    setReady(false);
  }, [page, rotation]);
  const shown =
    locate && locate.point.file === file?.id && locate.point.page === page
      ? turn(locate.point.x, locate.point.y, rotation)
      : null;
  useEffect(() => {
    if (ready && shown && spot.current) spot.current.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [locate?.seq, ready]);
  const changeFile = (id: string) => {
    if (id !== file?.id) setReady(false);
    setFid(id);
    setPage(1);
    setRotation(0);
    setZoom(1);
    onViewChange?.({ file: id, page: 1 });
  };
  const viewPage = (next: number) => {
    setPage(next);
    if (file) onViewChange?.({ file: file.id, page: next });
  };
  const mark = (x: number, y: number) => {
    if (!file || !marking || !ready) return;
    const [nx, ny] = turn(x, y, (4 - rotation) % 4);
    onMark?.({ file: file.id, page, x: nx, y: ny });
  };
  useEffect(() => {
    if (!marking) return;
    setCursor({ x: 0.5, y: 0.5 });
    if (!preview) {
      const f = line.files.find((f) => canPreviewDrawing(f.name));
      if (f) changeFile(f.id);
    }
  }, [marking]);
  useEffect(() => {
    if (marking && ready) sheet.current?.focus({ preventScroll: true });
  }, [marking, ready]);
  const drag = useRef<{ x: number; y: number; l: number; t: number } | null>(null);
  const showFileTabs = fileTabs && fileTabs.length > 1 && fileTabs.length <= 3;
  const toolbar = (
    <div className="sel-viewtools">
      <div className="sel-pagination">
        <button aria-label="上一页" disabled={!ready || page <= 1} onClick={() => viewPage(page - 1)}>
          <ChevronLeft size={15} />
        </button>
        <span>{file && preview ? page + " / " + pages : "—"}</span>
        <button aria-label="下一页" disabled={!ready || page >= pages} onClick={() => viewPage(page + 1)}>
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
            onSelect: () => setZoom(1),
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
  );
  return (
    <section className="sel-viewer" aria-label={heading}>
      <div className="sel-pane-heading">
        <span className="sel-icon">
          <FileText size={17} />
        </span>
        <h2>{heading}</h2>
        <span className="sel-muted">{line.files.length} 份</span>
        {headingAction}
      </div>
      <div className="sel-filebar" data-file-tabs={showFileTabs || undefined}>
        {showFileTabs && <SegmentedControl className="sel-drawing-switch" label="切换图纸"
          options={fileTabs} value={file?.id ?? ""} onValueChange={changeFile} />}
        <div className="sel-filename">
          {line.files.length > 1 && !showFileTabs ? (
            <Select
              label={fileTabs ? "切换图纸" : "切换原图"}
              value={file?.id}
              onValueChange={changeFile}
              options={line.files.map((f) => ({
                value: f.id,
                label: f.name + (f.revisionLabel ? " · " + f.revisionLabel : ""),
              }))}
            />
          ) : (
            <strong title={file?.name}>{file?.name || "尚未附图"}</strong>
          )}
          {(file?.revisionLabel ?? line.revisionLabel) && (
            <small>{file?.revisionLabel ?? line.revisionLabel}</small>
          )}
        </div>
        {file && (
          <a aria-label="下载原图" title="下载原图" href={fileUrl(file.id)} download={file.name}>
            <Download size={17} />
          </a>
        )}
      </div>
      {toolbarPosition === "above" && toolbar}
      <div
        className="sel-canvas-frame"
        ref={frame}
        data-marking={Boolean(marking)}
        onPointerDown={(e) => {
          if (marking || e.button !== 0 || zoom <= 1) return;
          drag.current = {
            x: e.clientX,
            y: e.clientY,
            l: e.currentTarget.scrollLeft,
            t: e.currentTarget.scrollTop,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (drag.current) {
            e.currentTarget.scrollLeft = drag.current.l + drag.current.x - e.clientX;
            e.currentTarget.scrollTop = drag.current.t + drag.current.y - e.clientY;
          }
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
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
            style={{ width: paper.w, height: paper.h }}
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
                onCancel?.();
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
                <a href={fileUrl(file.id)} download={file.name}>
                  下载 {file.name}
                </a>
              )}
            </div>
          )}
        </div>
      </div>
      {toolbarPosition === "below" && toolbar}
    </section>
  );
}
