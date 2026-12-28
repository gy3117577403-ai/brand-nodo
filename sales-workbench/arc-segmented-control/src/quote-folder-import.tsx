import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { createRoot } from "react-dom/client";
import { FilePlus2, Files, FolderOpen, ImagePlus } from "lucide-react";
import { TimedLoad } from "./quote-cost-progress";
import Button from "./arc/button/button";
import { ButtonGroup } from "./arc/button-group/button-group";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import Progress from "./arc/progress/progress";
import { explain, importQuoteDrawing } from "./selection-api";
import "./quote-folder-import.css";

type Counts = {
  added: number; replaced: number; skipped: number; firstKey?: string; detail?: string;
  changes?: { key: string; revision: number; removed: string }[];
};
export type FolderImportProps = {
  id: string;
  disabled: boolean;
  onBusy?: (busy: boolean) => void;
  onSupplement?: () => void;
  onImage?: () => void;
  onComplete: (counts: Counts) => Promise<void>;
};

type Source = File | FileSystemEntry;
type Drawing = { path: string; read: () => Promise<File> };
type Failure = { drawing: Drawing; reason: string };
type Conflict = { key: string; fileId: string; revision: number };
type Batch = Counts & {
  phase: "scanning" | "uploading" | "conflict" | "summary" | "opening" | "openError";
  queue: Drawing[];
  cursor: number;
  total: number;
  ignored: number;
  duplicates: number;
  kept: number;
  failures: Failure[];
  conflict?: Conflict;
  existingKey?: string;
  cancelled: boolean;
  error?: string;
};

// Capture dropped entries during the drop event. Directory readers can return multiple pages.
function droppedFiles(transfer: DataTransfer): Source[] {
  const items = Array.from(transfer.items ?? []).filter(item => item.kind === "file");
  const sources = items.map(item => item.webkitGetAsEntry?.() ?? item.getAsFile())
    .filter((source): source is Source => source !== null);
  return sources.length ? sources : Array.from(transfer.files);
}

// The Arc menu lives in a portal outside the drawing pane's theme scope.
function applyMenuTheme(icon: SVGSVGElement | null) {
  icon?.closest('[role="menu"]')?.classList.add("arc-workbench-theme");
}

async function collectDrawings(sources: Source[], batch: Batch, prefix = "", root = true) {
  for (const source of sources) {
    if (batch.cancelled) return;
    if (!(source instanceof File) && source.isDirectory) {
      const reader = (source as FileSystemDirectoryEntry).createReader();
      const folder = root ? "" : prefix + source.name + "/";
      while (!batch.cancelled) {
        const entries = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
        if (!entries.length) break;
        await collectDrawings(entries, batch, folder, false);
      }
    } else if (!/\.pdf$/i.test(source.name)) {
      batch.ignored++;
      batch.skipped++;
    } else if (source instanceof File) {
      const relative = source.webkitRelativePath?.split("/").slice(1).join("/");
      batch.queue.push({ path: relative || source.name, read: async () => source });
    } else {
      const entry = source as FileSystemFileEntry;
      batch.queue.push({ path: prefix + source.name, read: () => new Promise<File>((resolve, reject) => entry.file(resolve, reject)) });
    }
  }
}

function summary(batch: Batch) {
  return [
    "新增 " + batch.added + " 份",
    batch.replaced && "替换 " + batch.replaced + " 份",
    batch.duplicates && "重复跳过 " + batch.duplicates + " 份",
    batch.kept && "保留现有 " + batch.kept + " 份",
    batch.ignored && "跳过 " + batch.ignored + " 份非 PDF 文件",
    batch.failures.length && "失败 " + batch.failures.length + " 份",
  ].filter(Boolean).join("，");
}

export function QuoteFolderImport(props: FolderImportProps) {
  const { id, disabled, onSupplement, onImage } = props;
  const latest = useRef(props);
  latest.current = props;
  const host = useRef<HTMLDivElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);
  // The running queue owns the File handles. Render only snapshots of its changing counters.
  const running = useRef<Batch | null>(null);
  const [view, setView] = useState<Batch | null>(null);
  const publish = (batch: Batch) => {
    if (running.current === batch) setView({ ...batch, failures: batch.failures.slice() });
  };
  function dismiss(batch: Batch) {
    if (running.current !== batch) return;
    running.current = null;
    setView(null);
    latest.current.onBusy?.(false);
  }
  async function complete(batch: Batch) {
    if (running.current !== batch || batch.phase === "opening") return;
    const firstKey = batch.firstKey ?? batch.existingKey;
    if (!firstKey) return dismiss(batch);
    batch.error = undefined;
    batch.phase = "opening";
    publish(batch);
    try {
      const { added, replaced, skipped } = batch;
      await latest.current.onComplete({ added, replaced, skipped, firstKey, detail: summary(batch), changes: batch.changes });
      dismiss(batch);
    } catch (err) {
      batch.phase = "openError";
      batch.error = explain(err);
      publish(batch);
    }
  }

  async function upload(batch: Batch, replace?: Conflict) {
    batch.phase = "uploading";
    batch.conflict = undefined;
    while (batch.cursor < batch.queue.length && !batch.cancelled) {
      const drawing = batch.queue[batch.cursor];
      publish(batch);
      try {
        const file = await drawing.read();
        if (batch.cancelled) break;
        const result = await importQuoteDrawing(id, file, drawing.path, replace && {
          fileId: replace.fileId, revision: replace.revision,
        });
        if (running.current !== batch) return;
        if (result.status === "conflict") {
          if (batch.cancelled) break;
          batch.phase = "conflict";
          batch.conflict = result;
          publish(batch);
          return;
        }
        if (result.status === "duplicate") {
          batch.duplicates++;
          batch.skipped++;
          batch.existingKey ??= result.key;
        } else {
          if (result.status === "replaced") {
            batch.replaced++;
            if (replace) (batch.changes ??= []).push({ key: result.key, revision: result.revision, removed: replace.fileId });
          } else batch.added++;
          batch.firstKey ??= result.key;
        }
      } catch (err) {
        batch.failures.push({ drawing, reason: explain(err) });
      }
      replace = undefined;
      batch.cursor++;
    }
    if (running.current !== batch) return;
    if (batch.cancelled && !batch.firstKey && !batch.failures.length) return dismiss(batch);
    if (!batch.cancelled && !batch.failures.length && (batch.firstKey || batch.existingKey)) {
      await complete(batch);
      return;
    }
    batch.phase = "summary";
    publish(batch);
  }

  async function start(sources: Source[]) {
    if (!sources.length || latest.current.disabled || running.current || host.current?.closest("fieldset:disabled")) return;
    const batch: Batch = {
      phase: "scanning", queue: [], cursor: 0, total: 0, ignored: 0, duplicates: 0, kept: 0,
      added: 0, replaced: 0, skipped: 0, failures: [], cancelled: false,
    };
    running.current = batch;
    latest.current.onBusy?.(true);
    publish(batch);
    try {
      await collectDrawings(sources, batch);
    } catch {
      batch.error = "无法读取文件夹，请检查访问权限后重新选择。";
      batch.phase = "summary";
      publish(batch);
      return;
    }
    if (running.current !== batch) return;
    const names = new Intl.Collator("zh-CN", { numeric: true });
    batch.queue.sort((a, b) => names.compare(a.path, b.path));
    batch.total = batch.queue.length;
    await upload(batch);
  }

  // Keep the native picker in the original mouse or keyboard activation.
  function chooseFolder() {
    const input = folder.current;
    if (!input || latest.current.disabled || running.current || input.matches(":disabled")) return;
    input.value = "";
    if (typeof input.showPicker === "function") {
      try {
        input.showPicker();
        return;
      } catch {
        // Some embedded browsers expose showPicker but reject it for directories.
      }
    }
    input.click();
  }
  function choose(event: ChangeEvent<HTMLInputElement>) {
    const chosen = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    void start(chosen);
  }
  function decide(replace: boolean) {
    const batch = running.current;
    if (!batch?.conflict || batch.phase !== "conflict") return;
    const existing = batch.conflict;
    if (!replace) {
      batch.existingKey ??= existing.key;
      batch.kept++;
      batch.skipped++;
      batch.cursor++;
    }
    void upload(batch, replace ? existing : undefined);
  }
  function retry() {
    const batch = running.current;
    if (batch?.phase !== "summary" || !batch.failures.length) return;
    batch.queue = batch.failures.map(item => item.drawing);
    batch.failures = [];
    batch.cursor = 0;
    batch.cancelled = false;
    void upload(batch);
  }
  function proceed() {
    const batch = running.current;
    if (batch && (batch.phase === "summary" || batch.phase === "openError")) void complete(batch);
  }
  function close() {
    const batch = running.current;
    if (!batch || batch.phase === "opening") return;
    if (batch.phase === "uploading") {
      // The server may already have committed this PDF. Stop before the next request.
      batch.cancelled = true;
      publish(batch);
    } else if (batch.phase === "scanning") {
      batch.cancelled = true;
      dismiss(batch);
    } else if (batch.phase === "conflict" && batch.firstKey) {
      batch.cancelled = true;
      batch.phase = "summary";
      publish(batch);
    } else if (batch.phase === "summary" && batch.firstKey) {
      void complete(batch);
    } else dismiss(batch);
  }

  useEffect(() => {
    const area = host.current?.closest<HTMLElement>(".sales-workspace-drawing, .sel-viewer") ?? host.current;
    if (!area) return;
    function over(event: DragEvent) {
      const transfer = event.dataTransfer;
      if (!transfer?.types.includes("Files")) return;
      event.preventDefault();
      event.stopPropagation();
      const blocked = latest.current.disabled || running.current || host.current?.closest("fieldset:disabled");
      transfer.dropEffect = blocked ? "none" : "copy";
      area!.toggleAttribute("data-folder-drag", !blocked);
    }
    function leave(event: DragEvent) {
      if (!(event.relatedTarget instanceof Node) || !area!.contains(event.relatedTarget)) area!.removeAttribute("data-folder-drag");
    }
    function drop(event: DragEvent) {
      area!.removeAttribute("data-folder-drag");
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      event.stopPropagation();
      void start(droppedFiles(event.dataTransfer));
    }
    area.addEventListener("dragover", over, true);
    area.addEventListener("dragleave", leave);
    area.addEventListener("drop", drop, true);
    return () => {
      area.removeAttribute("data-folder-drag");
      area.removeEventListener("dragover", over, true);
      area.removeEventListener("dragleave", leave);
      area.removeEventListener("drop", drop, true);
      if (running.current) {
        running.current.cancelled = true;
        running.current = null;
        latest.current.onBusy?.(false);
      }
    };
  }, [id]);

  const active = view?.phase === "scanning" || view?.phase === "uploading";
  const current = view?.queue[view.cursor]?.path;
  const done = view ? view.total - view.queue.length + view.cursor : 0;
  const progress = view?.phase === "scanning" ? "正在读取文件夹" :
    view?.phase === "opening" ? "正在打开产品" :
    view?.phase === "uploading" ? view.cancelled ? "当前图纸处理完成后停止。" :
      "正在导入 " + (done + 1) + " / " + view.total + " · " + current : "";
  return <div ref={host} className="arc-workbench-theme quote-folder-import" title="点击上传图纸选择文件夹，展开箭头可多选 PDF">
    <input type="file" hidden multiple ref={folder} aria-label="选择图纸文件夹" webkitdirectory="" onChange={choose} />
    <input type="file" hidden multiple ref={files} aria-label="选择 PDF 图纸"
      accept=".pdf,application/pdf" onChange={choose} />
    <ButtonGroup label="图纸导入" size="sm" disabled={disabled || Boolean(view)}
      items={[{ id: "folder-upload", label: "上传图纸", icon: <FolderOpen />, onSelect: chooseFolder }]}
      menu={{ label: "更多上传方式", items: [
        { id: "folder", label: "选择文件夹", icon: <FolderOpen ref={applyMenuTheme} />, onSelect: chooseFolder },
        { id: "files", label: "选择 PDF 文件", icon: <Files />, onSelect: () => files.current?.click() },
        ...(onImage ? [{ id: "image", label: "上传单张图片", icon: <ImagePlus />, onSelect: onImage }] : []),
        ...(onSupplement ? [{ id: "supplement", label: "给当前产品补图", icon: <FilePlus2 />, onSelect: onSupplement }] : []),
      ] }} />
    <Dialog open={Boolean(view)} onOpenChange={open => { if (!open) close(); }}>
      <DialogContent title="导入图纸" description="每份 PDF 对应一个产品，其他格式会自动跳过。"
        className="arc-workbench-theme quote-folder-dialog"
        closeLabel={active ? "停止上传" : "关闭导入窗口"} onPointerDownOutside={event => event.preventDefault()}
        onCloseAutoFocus={event => {
          const button = host.current?.querySelector<HTMLButtonElement>('[data-key="folder-upload"]');
          if (button && !button.disabled) { event.preventDefault(); button.focus({ preventScroll: true }); }
        }}>
        {view && <div className="quote-folder-body">
          {view.total > 0 && <Progress label="已处理图纸" value={done} max={view.total} showValue />}
          <div className="quote-folder-status" role={progress ? undefined : "status"}>
            {progress ? <TimedLoad compact label={progress} /> :
              view.phase === "conflict" ? "同名图纸的内容不同" :
              view.phase === "openError" ? "处理完成，暂时无法打开产品。" :
              view.cancelled ? "已停止导入，已保存的图纸会保留。" :
              !view.total && !view.error ? "没有可导入的 PDF 图纸。" : "导入结果"}
          </div>
          {view.phase !== "scanning" && <p className="quote-folder-counts">{summary(view)}</p>}
          {view.error && <p role="alert">{view.error}</p>}
          {view.phase === "conflict" && <div className="quote-folder-conflict">
            <strong>{current}</strong>
            <p>替换后保留原图历史版本。保留现有图纸会跳过本次上传的同名文件。</p>
          </div>}
          {!!view.failures.length && <ul className="quote-folder-failures" aria-label="导入失败">
            {view.failures.map(({ drawing, reason }, i) => <li key={i}><strong>{drawing.path}</strong><span>{reason}</span></li>)}
          </ul>}
          <div className="quote-folder-actions">
            {(active || view.phase === "conflict") && <Button type="button" variant="ghost" size="sm"
              disabled={view.cancelled} onClick={close}>取消导入</Button>}
            {view.phase === "conflict" && <>
              <Button type="button" variant="secondary" size="sm" onClick={() => decide(false)}>保留现有</Button>
              <Button type="button" size="sm" onClick={() => decide(true)}>替换原图</Button>
            </>}
            {view.phase === "summary" && <>
              <Button type="button" variant="secondary" size="sm" onClick={proceed}>
                {view.firstKey || view.existingKey ? "继续" : "关闭"}
              </Button>
              {!!view.failures.length && <Button type="button" size="sm" onClick={retry}>重试失败</Button>}
            </>}
            {view.phase === "openError" && <Button type="button" size="sm" onClick={proceed}>重新读取</Button>}
          </div>
        </div>}
      </DialogContent>
    </Dialog>
  </div>;
}

export function mountQuoteFolderImport(host: HTMLElement, props: FolderImportProps): () => void {
  const root = createRoot(host);
  root.render(<QuoteFolderImport {...props} />);
  return () => root.unmount();
}
