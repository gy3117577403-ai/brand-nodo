import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, FileDown, FileSpreadsheet, FolderOpen, Printer } from "lucide-react";
import { Button } from "./arc/button/button";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { saveDrawingFile } from "./engineering-drawing-file";
import {
  blankForm, formKinds, formPages, formTitles, formTotals, type FormKind, type ProductionForm,
} from "./production-data";
import { sheetForEdit, type LocalBook, type Workbook } from "./production-edit";
import { ProductionEditor } from "./production-editor";
import { decimal, pageSvg, productionPage } from "./production-paper";
import logo from "./production-logo.png?inline";
import "./engineering-production.css";

type Sources = { context: string; imported?: LocalBook; manual?: LocalBook };
const scopeOptions = [{ value: "one", label: "当前清单" }, { value: "all", label: "三张合并" }];
const mimeExcel = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const pages = (form: ProductionForm) => Array.from({ length: formPages(form) }, (_, i) => productionPage(form, i));

async function outputModule(): Promise<typeof import("./production-output")> {
  // Pin lazy code to this tab, including a tab left open during an update.
  const build = document.querySelector<HTMLScriptElement>("script[data-build][data-workspace]")?.dataset.build;
  const url = "/arc-segmented-control/dist/production-forms.js" + (build ? "?nodo=" + encodeURIComponent(build) : "");
  try {
    return await import(/* @vite-ignore */ url);
  } catch {
    throw new Error("清单工具加载失败，请检查连接或在更新中心应用新版本。");
  }
}

async function readForms(files: File[]) {
  if (files.length > 3 || files.some(file => !/\.xlsx$/i.test(file.name) || file.size > 5 * 1024 * 1024)) {
    throw new Error("请选择 1 至 3 份清单，每份须为 5 MB 以内的 .xlsx 文件。");
  }
  const { readProductionExcel } = await outputModule();
  const forms: Workbook = {};
  let key: string | undefined;
  for (const file of files) {
    const sheets = await readProductionExcel(await file.arrayBuffer());
    for (const sheet of sheets) {
      if (forms[sheet.kind]) throw new Error("重复选择了" + formTitles[sheet.kind] + "，请每种只选一张。");
      const id = JSON.stringify([sheet.order, sheet.cabinet, sheet.size]);
      if (key && key !== id) throw new Error("订单号、柜型或规格尺寸不一致，请选择同一订单的清单。");
      key = id;
      pages(sheet); // Reject any unprintable value before replacing a previously loaded order.
      forms[sheet.kind] = sheet;
    }
  }
  return forms;
}

async function printForms(forms: ProductionForm[], title: string) {
  // Print only the page geometry, independent of theme, pan/zoom and sidebar visibility.
  const frame = document.createElement("iframe");
  frame.title = title;
  frame.className = "eng-production-printer";
  frame.setAttribute("aria-hidden", "true");
  document.body.append(frame);
  const win = frame.contentWindow!;
  const doc = win.document;
  try {
    doc.title = title;
    const css = doc.createElement("style");
    css.textContent = "@page{size:A4 landscape;margin:0}html,body{margin:0;padding:0}svg{display:block;width:297mm;height:210mm;break-after:page}svg:last-child{break-after:auto}";
    doc.head.append(css);
    const parser = new DOMParser();
    for (const page of forms.flatMap(pages)) {
      const paper = parser.parseFromString(pageSvg(page, logo), "image/svg+xml").documentElement;
      if (paper.localName !== "svg") throw new Error("清单包含无法打印的字符，请核对 Excel 内容。");
      doc.body.append(doc.importNode(paper, true));
    }
    await doc.fonts.ready;
    await new Promise<void>(resolve => win.requestAnimationFrame(() => resolve()));
    win.addEventListener("afterprint", () => window.setTimeout(() => frame.remove(), 0), { once: true });
    win.print();
    window.setTimeout(() => frame.remove(), 180_000);
  } catch (e) {
    frame.remove();
    throw e;
  }
}

// A local worksheet is never assigned to the selected engineering revision or uploaded to the server.
export function useProductionForms(context: string, visible: boolean) {
  const [kind, setKind] = useState<FormKind>("spray");
  const [source, setSource] = useState<Sources>();
  const [blank, setBlank] = useState(false);
  const [scope, setScope] = useState("one");
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  useEffect(() => {
    setSource(undefined);
    setIndex(0);
    setBlank(false);
    setScope("one");
    setBusy("");
    setError("");
    setStatus("");
    return () => { generation.current++; };
  }, [context]);

  const local = source?.context === context ? source : undefined;
  const imported = !blank && !!local?.imported;
  const active = imported ? local.imported : local?.manual;
  const fromBook = active?.book;
  const form = useMemo(() => fromBook?.[kind] ?? blankForm(kind), [fromBook, kind]);
  const count = formPages(form);
  const page = Math.min(index, count - 1);
  const preview = useMemo(() => visible ? "data:image/svg+xml;charset=utf-8," +
    encodeURIComponent(pageSvg(productionPage(form, page), logo)) : "", [visible, form, page]);
  const complete = !fromBook || formKinds.every(k => fromBook[k]);
  const all = scope === "all" && complete;
  const totals = formTotals(form);

  function choose(next: FormKind) {
    setKind(next);
    setIndex(0);
    setError("");
    setStatus("");
  }
  async function perform(label: string, action: (current: () => boolean) => Promise<string>) {
    if (busy) return;
    const id = ++generation.current;
    const current = () => generation.current === id;
    setError("");
    setStatus("");
    setBusy(label);
    try {
      const result = await action(current);
      if (current()) setStatus(result);
    } catch (e) {
      if (current()) setError(e instanceof Error ? e.message : "操作失败，请重试。");
    } finally {
      if (current()) setBusy("");
    }
  }
  function read(files: File[]) {
    if (!files.length) return;
    void perform("正在读取 Excel…", async current => {
      const book = await readForms(files);
      if (!current()) return "";
      if (local?.imported?.edited.length && !window.confirm("重新读取会替换本页已编辑的导入清单。继续读取吗？")) return "";
      setSource({ ...local, context, imported: { book, edited: [], fromExcel: formKinds.filter(k => book[k]) } });
      setBlank(false);
      setScope("one");
      choose(book[kind] ? kind : formKinds.find(k => book[k])!);
      return "已读取 " + Object.keys(book).length + " 张清单";
    });
  }
  function apply(next: LocalBook) {
    setSource({ ...local, context, [imported ? "imported" : "manual"]: next });
    setIndex(Math.min(page, formPages(next.book[kind]!) - 1));
    setError("");
    setStatus("已应用，导出 Excel 可留存");
  }
  function output(type: "PDF" | "Excel" | "打印") {
    const forms = all ? formKinds.map(k => fromBook?.[k] ?? blankForm(k)) : [form];
    const title = (all ? "生产清单" : formTitles[kind]) + "-" +
      (form.order || (fromBook && fromBook[kind] ? "本地清单" : "空白模板"));
    const name = title.replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_").slice(0, 120);
    void perform(type === "打印" ? "正在准备打印…" : "正在生成 " + type + "…", async current => {
      if (type === "打印") {
        await printForms(forms, title);
        return "";
      }
      const api = await outputModule();
      if (!current()) return "";
      const data = type === "PDF" ? await api.writeProductionPdf(forms.flatMap(pages), logo, title)
        : await api.writeProductionExcel(forms, logo);
      if (!current()) return "";
      const file = new Blob([new Uint8Array(data)], { type: type === "PDF" ? "application/pdf" : mimeExcel });
      saveDrawingFile(file, name + (type === "PDF" ? ".pdf" : ".xlsx"));
      return "已发起下载 · " + title;
    });
  }

  const origin = active?.fromExcel?.includes(kind) ? "Excel 导入" : fromBook?.[kind] ? "手填清单" : "空白模板";
  const summary = ["A4 横向", origin];
  if (active?.edited.includes(kind)) summary.push("本页已编辑");
  if (totals.qty != null) summary.push(totals.qty + " 件");
  if (totals.area != null) summary.push(decimal(totals.area) + " ㎡");
  if (kind === "spray" && form.rows.length && form.rows.some(row => !row.unitKg)) summary.push("重量待核");

  return {
    kind, choose, preview, title: formTitles[kind],
    directory: (active: boolean, select: (next: FormKind) => void) =>
      <div role="group" aria-label="生产清单">
        <h3>生产清单<small>3</small></h3>
        {formKinds.map(k => <button type="button" key={k} aria-pressed={active && k === kind}
          onClick={() => select(k)}>
          <FileSpreadsheet size={14} aria-hidden="true" />
          <span>{formTitles[k]}{fromBook && !fromBook[k] && <small>空白模板</small>}</span>
        </button>)}
      </div>,
    toolbar: <div className="eng-production-actions" role="group" aria-label="清单导出及打印">
      {complete && <SegmentedControl options={scopeOptions} value={scope} onValueChange={setScope} label="清单范围" />}
      <Button type="button" size="sm" variant="secondary" disabled={!!busy} onClick={() => output("Excel")}>
        <FileSpreadsheet size={14} aria-hidden="true" />导出 Excel
      </Button>
      <Button type="button" size="sm" variant="secondary" disabled={!!busy} onClick={() => output("PDF")}>
        <FileDown size={14} aria-hidden="true" />导出 PDF
      </Button>
      <Button type="button" size="sm" className="eng-primary-action" disabled={!!busy} onClick={() => output("打印")}>
        <Printer size={14} aria-hidden="true" />{all ? "合并打印" : "打印"}
      </Button>
    </div>,
    caption: <>
      <div><h3>{formTitles[kind]}</h3><p>{summary.join(" · ")}</p></div>
      <small role="status" className="eng-production-status">{busy || status}</small>
      <div className="eng-production-actions">
        {count > 1 && <>
          <Button type="button" size="sm" variant="ghost" aria-label="上一页清单" disabled={!page} onClick={() => setIndex(page - 1)}><ChevronLeft size={14}/></Button>
          <small>{page + 1} / {count}</small>
          <Button type="button" size="sm" variant="ghost" aria-label="下一页清单" disabled={page + 1 >= count} onClick={() => setIndex(page + 1)}><ChevronRight size={14}/></Button>
        </>}
        {local?.imported && <Button type="button" size="sm" variant="ghost" disabled={!!busy}
          onClick={() => { setBlank(!blank); choose(kind); setScope("one"); }}>
          {blank ? (local.imported.edited.length ? "返回导入清单" : "返回原表") : (local.manual ? "手填清单" : "查看空表")}
        </Button>}
        <input hidden ref={input} type="file" multiple accept=".xlsx" aria-label="选择生产清单 Excel"
          onChange={event => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            read(files);
          }} />
        <Button type="button" size="sm" variant="secondary" disabled={!!busy}
          title="可同时选择同一订单的三份原表，仅在当前页面读取" onClick={() => input.current?.click()}>
          <FolderOpen size={14} aria-hidden="true" />读取 Excel
        </Button>
        <ProductionEditor key={context} form={sheetForEdit(fromBook, kind)} page={page}
          source={active} origin={origin} disabled={!!busy} onApply={apply} />
      </div>
      {error && <p role="alert" className="eng-production-error">{error}</p>}
    </>,
  };
}
