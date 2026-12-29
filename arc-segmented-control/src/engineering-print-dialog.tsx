import { useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { ChevronLeft, ChevronRight, FileDown, Printer } from "lucide-react";
import { Button } from "./arc/button/button";
import { Dialog, DialogContent, DialogTrigger } from "./arc/dialog/dialog";
import { drawingAssetPath, type CabinetDrawingStatus } from "./engineering-api";
import { readDrawingFile, saveDrawingFile } from "./engineering-drawing-file";
import { printBook, type PrintBook } from "./engineering-print-book";
import { outputModule, printPages } from "./engineering-production";
import { assetUrl } from "./price-library-api";
import { pageSvg } from "./production-paper";
import { revisionName, useProductionRevision } from "./production-revision";
import logo from "./production-logo.png?inline";
import "./engineering-print-dialog.css";

type Surface = ComponentType<{ sheet: { name: string; preview: string }; local?: boolean }>;
type Props = { task: string; workspace: boolean; view: CabinetDrawingStatus; Surface: Surface };

async function saveBook(book: PrintBook, signal: AbortSignal) {
  const [api, files] = await Promise.all([outputModule(), Promise.all(book.files.map(async url => {
    const { file } = await readDrawingFile(assetUrl(url), "PDF", signal);
    return file.arrayBuffer();
  }))]);
  signal.throwIfAborted();
  if (!api.writePrintBookPdf) throw new Error("请在更新中心应用新版本后再导出整套 PDF。");
  const bytes = await api.writePrintBookPdf(book.forms.map(form => form.page), logo, book.title, files, book.engineeringCount);
  signal.throwIfAborted();
  const name = book.title.replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_");
  saveDrawingFile(new Blob([new Uint8Array(bytes)], { type: "application/pdf" }), name + ".pdf");
}

function BookPages({ book, Surface }: { book: PrintBook; Surface: Surface }) {
  const [index, turn] = useState(0);
  const directory = useRef<HTMLElement>(null);
  const total = book.forms.length + book.drawings.length;
  const form = book.forms[index];
  const current = form ? { name: form.name,
    preview: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(pageSvg(form.page, logo)) }
    : book.drawings[index - book.forms.length];
  useEffect(() => {
    directory.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
  }, [index]);
  return <div className="eng-draw-layout eng-print-pages" onKeyDown={event => {
    if (event.target instanceof HTMLSelectElement) return;
    if (event.key === "PageDown") turn(Math.min(index + 1, total - 1));
    else if (event.key === "PageUp") turn(Math.max(index - 1, 0));
    else return;
    event.preventDefault();
  }}>
    <nav className="eng-draw-directory" ref={directory} aria-label="整套目录">
      {book.groups.map((group, i) => {
        const offset = book.groups.slice(0, i).reduce((sum, prior) => sum + prior.items.length, 0);
        return <div key={group.name} role="group" aria-label={group.name}>
          <h3>{group.name}<small>{group.items.length}</small></h3>
          {group.items.map(({ name }, j) => <button type="button" key={j} aria-pressed={index === offset + j}
            aria-current={index === offset + j ? "page" : undefined} onClick={() => turn(offset + j)}>
            <span aria-hidden="true">{offset + j + 1}</span>{name}
          </button>)}
        </div>;
      })}
    </nav>
    <div className="eng-draw-workspace">
      <header className="eng-draw-caption">
        <div className="eng-print-page-title" aria-live="polite">
          <h3>{current.name}</h3>
          <p>{form ? "A4 横向" : "A3 横向"}</p>
        </div>
        <select aria-label="选择打印页" value={index} onChange={e => turn(Number(e.target.value))}>
          {[...book.forms, ...book.drawings].map((item, i) =>
            <option key={i} value={i}>{i + 1}. {item.name}</option>)}
        </select>
        <div className="eng-print-turn">
          <Button type="button" size="sm" variant="secondary" aria-label="上一页" disabled={!index}
            onClick={() => turn(index - 1)}><ChevronLeft size={16} /></Button>
          <span aria-live="polite">{index + 1} / {total}</span>
          <Button type="button" size="sm" variant="secondary" aria-label="下一页" disabled={index >= total - 1}
            onClick={() => turn(index + 1)}><ChevronRight size={16} /></Button>
        </div>
      </header>
      {/* Reset the pan and zoom for each new page, leaving the navigation controls focused. */}
      <Surface key={index} sheet={{ name: current.name, preview: current.preview }} local={!!form} />
    </div>
  </div>;
}

export function PrintBookDialog({ task, workspace, view, Surface }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState("");
  const [done, setDone] = useState(false);
  const [failure, setFailure] = useState("");
  const pending = useRef<AbortController | null>(null);
  const { snapshot, error, reload } = useProductionRevision(task, view.revision, workspace, open);
  const { book, problem } = useMemo(() => {
    if (!snapshot) return {};
    try {
      return { book: printBook(view, snapshot, drawingAssetPath(task, view.revision, workspace)) };
    } catch (e) {
      return { problem: e instanceof Error ? e.message : "清单或图纸有误，请重新核对。" };
    }
  }, [view, snapshot, task, workspace]);
  useEffect(() => () => pending.current?.abort(), []);

  async function output(download: boolean) {
    if (!book || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 90_000);
    setBusy(download ? "正在合并 PDF…" : "正在准备打印…");
    setFailure("");
    setDone(false);
    try {
      if (download) await saveBook(book, controller.signal);
      else await printPages(book.forms.map(form => form.page), book.title,
        book.drawings.map(sheet => assetUrl(sheet.preview)), controller.signal);
      if (pending.current === controller) setDone(download);
    } catch (e) {
      if (pending.current === controller) setFailure(controller.signal.aborted ? "准备超时，请重试。"
        : e instanceof TypeError ? "网络异常，请检查连接后重试。" : e instanceof Error ? e.message : "整套输出失败，请重试。");
    } finally {
      window.clearTimeout(timeout);
      controller.abort();
      if (pending.current === controller) {
        pending.current = null;
        setBusy("");
      }
    }
  }

  return <Dialog open={open} onOpenChange={next => {
    if (!next) {
      pending.current?.abort();
      pending.current = null;
    }
    setBusy("");
    setFailure("");
    setDone(false);
    setOpen(next);
  }}>
    <DialogTrigger asChild>
      <Button size="sm" variant="secondary" type="button">
        <Printer size={14} aria-hidden="true" />整套打印
      </Button>
    </DialogTrigger>
    <DialogContent title={"整套打印 · " + revisionName(view.revision)} closeLabel="关闭整套打印"
      description="生产清单用 A4，工程图和装配图用 A3，均为横向。"
      className="arc-workbench-theme eng-theme eng-print-book">
      {book ? <>
        <BookPages book={book} Surface={Surface} />
        <footer>
          {failure ? <span role="alert">{failure}</span>
            : <span role="status">{busy || (done ? "已发起整套 PDF 下载" :
                (snapshot?.version ? "清单已保存 · 第 " + snapshot.version + " 次" : "清单按本版自动生成")
                  + " · 工程核对版")}</span>}
          <div>
            <Button type="button" variant="secondary" disabled={!!busy} onClick={() => void output(true)}>
              <FileDown size={15} aria-hidden="true" />下载整套 PDF
            </Button>
            <Button type="button" className="eng-primary-action" disabled={!!busy} onClick={() => void output(false)}>
              <Printer size={15} aria-hidden="true" />打印整套
            </Button>
          </div>
        </footer>
      </> : <div className="eng-draw-empty">
        {error || problem ? <>
          <p role="alert">{error || problem}</p>
          <Button type="button" size="sm" variant="secondary" onClick={reload}>重新读取清单</Button>
        </> : <span role="status">正在读取本版清单和图纸…</span>}
      </div>}
    </DialogContent>
  </Dialog>;
}
