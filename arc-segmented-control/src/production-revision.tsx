import { useEffect, useRef, useState } from "react";
import { ClipboardList, RefreshCw, Save } from "lucide-react";
import { Button } from "./arc/button/button";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "./arc/dialog/dialog";
import { productionForms } from "./engineering-api";
import { columns, formKinds, formTitles, isInput, versionLabel, type FormKind, type ProductionForm, type ProductionRow } from "./production-data";
import { saveRows } from "./production-edit";

type Book = Record<FormKind, ProductionForm>;
export type ProductionSnapshot = {
  book: Book; automatic: Book; units: number; originalUnits: number; deleted: Record<FormKind, string[]>;
  held: Record<FormKind, ProductionRow[]>;
  source: string; issues: string[]; version: number; updatedAt: string; editor: string;
  editable: boolean; stale: boolean; differences: string[];
};

const message = (e: unknown) => e instanceof Error ? e.message : "生产清单暂时不可用。";
export const revisionName = (n: number) => "V" + String(n).padStart(2, "0");

export function useProductionRevision(task: string, revision: number, workspace: boolean, visible: boolean) {
  const context = [workspace, task, revision].join(":");
  const [state, setState] = useState<{ context: string; snapshot?: ProductionSnapshot; error?: string }>();
  const [attempt, retry] = useState(0);
  const [writing, setWriting] = useState(false);
  const generation = useRef(0);
  const active = state?.context === context ? state : undefined;
  useEffect(() => {
    const id = ++generation.current;
    setWriting(false);
    setState(undefined);
    if (!visible) return;
    const controller = new AbortController();
    void productionForms(task, revision, workspace, undefined, controller.signal).then(snapshot => {
      if (generation.current === id) setState({ context, snapshot });
    }, e => {
      if (generation.current === id) setState({ context, error: message(e) });
    });
    return () => { generation.current++; controller.abort(); };
  }, [visible, task, revision, workspace, context, attempt]);

  async function write(action: "preview" | "save" | "regenerate", form?: ProductionForm, preview?: ProductionSnapshot) {
    const snapshot = active?.snapshot;
    if (!snapshot?.editable || writing) throw new Error("当前清单不可修改。");
    const id = generation.current;
    setWriting(true);
    try {
      const body = { action, version: snapshot.version, source: (preview ?? snapshot).source,
        ...form && { kind: form.kind, rows: saveRows(form), units: form.units, order: form.order } };
      const result = await productionForms(task, revision, workspace, body);
      if (generation.current !== id) throw new Error("已切换工程，请回到原修订查看。");
      if (action !== "preview") setState({ context, snapshot: result });
      return result;
    } finally {
      if (generation.current === id) setWriting(false);
    }
  }

  return { context, snapshot: active?.snapshot, error: active?.error, writing, write, reload: () => retry(i => i + 1) };
}

export function ReviewButton({ snapshot, kind }: { snapshot: ProductionSnapshot; kind: FormKind }) {
  const form = snapshot.book[kind];
  const count = form.rows.filter(row => row.review?.length).length;
  const notes = snapshot.issues;
  const held = snapshot.held[kind];
  const time = snapshot.updatedAt && new Date(snapshot.updatedAt).toLocaleString("zh-CN", { hour12: false });
  return <Dialog>
    <DialogTrigger asChild>
      <Button type="button" variant="ghost" size="sm" className="eng-prod-checks"
        title="查看当前清单的取数依据、手改和本版待核项">
        <ClipboardList size={14} aria-hidden="true" />{held.length ? "待核 · 暂存 " + held.length + " 行"
          : count ? count + " 行待核" : notes.length ? "查看待核" : "核对明细"}
      </Button>
    </DialogTrigger>
    <DialogContent className="arc-workbench-theme eng-theme eng-prod-check-dialog"
      title={formTitles[kind] + " · 核对明细"} closeLabel="关闭明细"
      description={versionLabel(form) + (time ? " · 第 " + snapshot.version + " 次保存 · " +
        [snapshot.editor, time].filter(Boolean).join(" · ") : " · 同版三维与 BOM 自动生成，尚未保存")}>
      <div className="eng-prod-checks-list">
        {held.length > 0 && <section>
          <h4>来源已移除 · 手改暂存，不计入生产</h4>
          {held.map(row => <p key={row.key}>{columns[kind].flatMap(([, label, key]) =>
            isInput(key) && row[key] != null && row[key] !== "" ? [label + " " + row[key]] : []
          ).concat(["单位 " + row.unit, "利旧 " + row.reuse]).join(" · ")}</p>)}
        </section>}
        {form.rows.map((row, i) => <section key={row.key}>
          <h4>{i + 1}. {row.name} <small>{row.origin}</small></h4>
          {!!row.manual?.length && <p>已手改{row.reuse ? " · 利旧 " + row.reuse + " " + row.unit : ""}
            {row.manual.includes("qty") ? " · 实际量已手调" : ""}</p>}
          {!!row.review?.length && <ul>{row.review.map(note => <li key={note}>{note}</li>)}</ul>}
        </section>)}
        {notes.length > 0 && <section><h4>整柜待核</h4>
          <ul>{notes.map(note => <li key={note}>{note}</li>)}</ul></section>}
      </div>
    </DialogContent>
  </Dialog>;
}

type Actions = { snapshot: ProductionSnapshot; disabled: boolean; write: ReturnType<typeof useProductionRevision>["write"] };
export function RevisionActions({ snapshot, disabled, write }: Actions) {
  const [preview, setPreview] = useState<ProductionSnapshot>();
  const [error, setError] = useState("");
  const label = revisionName(snapshot.book.cut.revision!);
  if (!snapshot.editable) return <small>只读</small>;
  async function run(action: "preview" | "save" | "regenerate") {
    setError("");
    try {
      const next = await write(action, undefined, preview);
      setPreview(action === "preview" ? next : undefined);
    } catch (e) {
      setError(message(e));
    }
  }
  return <>
    {!preview && error && <span role="alert" className="eng-prod-error">{error}</span>}
    <Dialog open={!!preview} onOpenChange={open => { if (!open && !disabled) { setPreview(undefined); setError(""); } }}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="secondary" disabled={disabled} onClick={() => void run("preview")}>
          <RefreshCw size={14} aria-hidden="true" />重新生成
        </Button>
      </DialogTrigger>
      <DialogContent title={"重新生成 " + label + " 三张清单"} closeLabel="关闭预览"
        className="arc-workbench-theme eng-theme eng-prod-check-dialog"
        description="按本版归档重新计算，保留订单号、生产台数、利旧、手调量、增删行和其他手改。">
        {preview && <div className="eng-prod-checks-list">
          {formKinds.map(k => {
            const rows = preview.book[k].rows;
            const changed = rows.filter(row => row.manual?.length).length;
            const deleted = preview.deleted[k].length;
            return <section key={k}>
              <h4>{formTitles[k]} <small>{rows.length} 行</small></h4>
              <p>保留手改 {changed} 行 · 保持删除 {deleted} 行 · 待核 {rows.filter(row => row.review?.length).length} 行</p>
              {!!preview.held[k].length && <p>来源已移除，另存 {preview.held[k].length} 行手改，不计入生产。</p>}
            </section>;
          })}
          {preview.differences.length > 0
            ? <ul>{preview.differences.map((line, i) => <li key={i}>{line}</li>)}</ul>
            : <p>与上次生成相比，来源明细没有变化。</p>}
          {error && <span role="alert" className="eng-prod-error">{error}</span>}
          <div className="eng-prod-buttons">
            <DialogClose asChild><Button type="button" variant="secondary" disabled={disabled}>取消</Button></DialogClose>
            <Button type="button" className="eng-primary-action" disabled={disabled}
              onClick={() => void run("regenerate")}>确认生成并保存</Button>
          </div>
        </div>}
      </DialogContent>
    </Dialog>
    {!snapshot.version && <Button type="button" variant="secondary" size="sm" disabled={disabled}
      onClick={() => void run("save")}><Save size={14} aria-hidden="true"/>保存到 {label}</Button>}
  </>;
}
