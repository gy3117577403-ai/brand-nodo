import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { ArchiveRestore, Copy, Ellipsis, RotateCcw, Trash2, X } from "lucide-react";
import { Button } from "./arc/button/button";
import { Checkbox } from "./arc/checkbox/checkbox";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { SearchField } from "./arc/search-field/search-field";
import { TimedLoad } from "./quote-cost-progress";
import { workspaceApiOrigin } from "./selection-api";
import { workspaceLogin } from "./preview-account-switch";
import "./home-quote-batch.css";

type Entry = { id: string; code: string; customer: string; reason?: string; token?: string };
type RecordRow = Entry & { state: string; changedAt: string; restoreToken?: string };
type Result = Entry & { status: "ready" | "skipped" | "applied"; restoreToken?: string };
type Notice = { text: string; undo?: Entry[] };
type Panel = "trash" | "bin" | "report" | "copy";
type Props = { owner: string; selected: Entry[]; clear: () => void; compact: boolean;
  density: () => void; reset: () => void; warnings: () => void; };
const limit = 200;
const limitMessage = "每次最多处理 200 单，请减少选择后重试。";
const endpoint = workspaceApiOrigin + "/api/workspace/quote-ledger";

async function ledger<T>(owner: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(endpoint + (body ? "/changes" : ""), {
    cache: "no-store", signal, method: body ? "POST" : "GET",
    headers: { "X-NODO-Draft-Actor": owner, "X-NODO-Request": "sales-workspace", "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error || "未收到报价结果，请刷新后核对。");
  return data;
}

async function change(owner: string, action: "trash" | "restore", entries: Entry[], apply: boolean, signal?: AbortSignal) {
  const items = entries.map(({ id, token }) => ({ id, token }));
  const data = await ledger<{ items: Result[] }>(owner, { action, items, apply }, signal);
  return new Map(data.items.map(item => [item.id, item]));
}

export async function copyCodes(text: string) {
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); return true; }
    catch { /* Try the selection API on intranet browsers. */ }
  }
  const field = document.createElement("textarea");
  const target = document.activeElement;
  field.value = text;
  field.readOnly = true;
  field.style.cssText = "position:fixed;inset:0 auto auto 0;opacity:0;pointer-events:none";
  document.body.appendChild(field);
  try {
    field.select();
    return document.execCommand("copy");
  } catch { return false; }
  finally {
    field.remove();
    if (target instanceof HTMLElement) target.focus({ preventScroll: true });
  }
}

function QuoteRows({ entries }: { entries: Entry[] }) {
  return <ul className="quote-batch-rows">{entries.map(row => <li key={row.id}>
    <b>{row.code}</b><span>{row.customer}</span>{row.reason && <small>{row.reason}</small>}
  </li>)}</ul>;
}

function RecycleList({ records, disabled, restore }: {
  records: RecordRow[]; disabled: boolean; restore: (rows: Entry[]) => void
}) {
  const [search, setSearch] = useState("");
  const [checked, setChecked] = useState(new Set<string>());
  const filter = search.trim().toLowerCase();
  const rows = records.filter(row => (row.code + " " + row.customer).toLowerCase().includes(filter));
  const picked = rows.filter(row => checked.has(row.id));
  return <>
    <SearchField label="搜索单号或客户" placeholder="单号或客户" clearLabel="清空搜索" disabled={disabled}
      value={search} onValueChange={value => { setSearch(value); setChecked(new Set()); }} />
    {rows.length ? <>
      <div className="quote-bin-title">
        <Checkbox label="全选" disabled={disabled} checked={!picked.length ? false : picked.length === rows.length || "indeterminate"}
          onCheckedChange={all => setChecked(new Set(all ? rows.map(row => row.id) : []))} />
        <span>移入时间</span>
      </div>
      <div className="quote-batch-scroll">
        {rows.map(row => <div key={row.id} className="quote-bin-item">
          <Checkbox label={row.code} aria-label={"选择 " + row.code} disabled={disabled} checked={checked.has(row.id)}
            onCheckedChange={on => setChecked(previous => {
              const next = new Set(previous);
              if (on) next.add(row.id); else next.delete(row.id);
              return next;
            })} />
          <span>{row.customer}</span>
          <time dateTime={row.changedAt}>{new Date(row.changedAt).toLocaleString("zh-CN", { hour12: false, dateStyle: "short", timeStyle: "short" })}</time>
        </div>)}
      </div>
    </> : <p className="quote-batch-empty">{filter ? "没有匹配的报价" : "回收站为空"}</p>}
    <div className="quote-batch-actions">
      {picked.length > limit && <span role="alert">{limitMessage}</span>}
      <Button size="sm" disabled={disabled || !picked.length || picked.length > limit}
        onClick={() => restore(picked.map(row => ({ ...row, token: row.restoreToken })))}>
        恢复所选{picked.length ? "（" + picked.length + " 单）" : ""}
      </Button>
    </div>
  </>;
}

export function HomeQuoteBatch({ owner, selected, clear, compact, density, reset, warnings }: Props) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<Entry[]>([]);
  const [records, setRecords] = useState<RecordRow[]>([]);
  const [manualCopy, setManualCopy] = useState("");
  const [notice, setNotice] = useState<Notice>();
  const [copied, setCopied] = useState("");
  const [report, setReport] = useState("");
  const reading = useRef<AbortController | null>(null);
  const writing = useRef(false);
  useEffect(() => () => reading.current?.abort(), []);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(""), 2500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  useEffect(() => {
    if (!notice || busy || panel) return;
    const timer = window.setTimeout(() => setNotice(undefined), notice.undo ? 15000 : 3500);
    return () => window.clearTimeout(timer);
  }, [notice, busy, panel]);

  const codes = [...new Set(selected.map(row => row.code))];
  const login = workspaceLogin();
  const canManage = login?.id === owner && (login.role === "sales" || login.role === "admin");
  const ready = preview.filter(row => row.token && !row.reason);
  const skipped = preview.filter(row => row.reason);

  function close() {
    if (writing.current) return;
    reading.current?.abort();
    setPanel(null);
    setBusy("");
  }

  async function read(mode: "trash" | "bin") {
    if (writing.current) return;
    reading.current?.abort();
    const request = new AbortController();
    const timer = window.setTimeout(() => {
      if (reading.current !== request) return;
      request.abort();
      setError("读取超时，请关闭后重试。");
      setBusy("");
    }, 12000);
    reading.current = request;
    setPanel(mode);
    setBusy(mode === "bin" ? "正在读取回收站" : "正在核对报价");
    setError("");
    setRecords([]);
    setPreview([]);
    try {
      if (mode === "bin") {
        const data = await ledger<{ records: RecordRow[] }>(owner, undefined, request.signal);
        if (!request.signal.aborted) setRecords(data.records.filter(row => row.state === "trash" && row.restoreToken));
        return;
      }
      const rows = [...new Map(selected.map(row => [row.id, row])).values()];
      const candidates = rows.filter(row => !row.reason);
      if (candidates.length > limit) throw new Error(limitMessage);
      const results = candidates.length ? await change(owner, "trash", candidates, false, request.signal) : new Map<string, Result>();
      if (!request.signal.aborted) setPreview(rows.map(row => {
        const result = results.get(row.id);
        if (row.reason) return row;
        if (result?.status === "ready" && result.code === row.code && result.token) return { ...row, token: result.token };
        return { ...row, reason: result?.reason || "单号已变化，请刷新后核对" };
      }));
    } catch (cause) {
      if (!request.signal.aborted) setError(cause instanceof Error ? cause.message : "读取失败，请重试。");
    } finally {
      window.clearTimeout(timer);
      if (!request.signal.aborted) setBusy("");
    }
  }

  async function apply(action: "trash" | "restore", rows: Entry[]) {
    if (writing.current || !rows.length) return;
    writing.current = true;
    setBusy(action === "trash" ? "正在移入回收站" : "正在恢复报价");
    setError("");
    setNotice(undefined);
    try {
      const results = await change(owner, action, rows, true);
      const applied = rows.filter(row => results.get(row.id)?.status === "applied");
      const failed = rows.filter(row => results.get(row.id)?.status !== "applied")
        .map(row => ({ ...row, reason: results.get(row.id)?.reason || "请刷新后核对" }));
      const text = (action === "trash" ? "已移入回收站 " : "已恢复 ") + applied.length + " 单";
      if (applied.length) {
        const undo = action === "trash" ? applied.map(row => ({ ...row, token: results.get(row.id)?.restoreToken })) : undefined;
        setNotice({ text, undo });
        clear();
        window.dispatchEvent(new Event("nodo:quote-ledger-changed"));
      }
      if (failed.length) {
        setPreview(failed);
        setReport(text + "，另有 " + failed.length + " 单未处理");
        setPanel("report");
      } else setPanel(null);
    } catch (cause) {
      setReport("未确认操作结果，请刷新后核对回收站");
      setPreview([]);
      setError(cause instanceof Error ? cause.message : "网络连接中断");
      setPanel("report");
      window.dispatchEvent(new Event("nodo:quote-ledger-changed"));
    } finally {
      writing.current = false;
      setBusy("");
    }
  }

  async function copy() {
    const value = codes.join("\n");
    if (await copyCodes(value)) setCopied(value);
    else {
      setManualCopy(value);
      setError("");
      setPanel("copy");
    }
  }

  const title = panel === "bin" ? "报价回收站" : panel === "copy" ? "复制单号" : panel === "report" ? "处理结果" : "批量删除报价";
  return <>
    <Menu.Root modal={false}>
      <Menu.Trigger className="desk-tool" data-icon-only="" title="更多操作" aria-label="更多操作"><Ellipsis size={17} /></Menu.Trigger>
      <Menu.Portal><Menu.Content className="desk-more" align="end" sideOffset={7} collisionPadding={10}>
        <Menu.CheckboxItem checked={compact} onCheckedChange={density}>紧凑行高<Menu.ItemIndicator>✓</Menu.ItemIndicator></Menu.CheckboxItem>
        <Menu.Item onSelect={warnings}>预警规则</Menu.Item>
        <Menu.Item onSelect={reset}><RotateCcw size={14} />恢复默认布局</Menu.Item>
        {canManage && <><Menu.Separator /><Menu.Item disabled={!!busy} onSelect={() => read("bin")}>
          <ArchiveRestore size={15} />报价回收站</Menu.Item></>}
      </Menu.Content></Menu.Portal>
    </Menu.Root>
    {codes.length > 0 && <div className="home-quote-tools" role="group" aria-label="报价操作">
        <strong>已选 {codes.length} 单</strong>
        <Button size="sm" variant="secondary" aria-label="复制单号" disabled={!!busy} onClick={copy}>
          <Copy size={15} /><span aria-live="polite">{copied === codes.join("\n") ? "已复制" : "复制单号"}</span>
        </Button>
        {canManage && selected.some(row => !row.reason) && <Button size="sm" variant="secondary" className="quote-batch-delete" disabled={!!busy}
          onClick={() => read("trash")}><Trash2 size={15} />批量删除</Button>}
        <Button size="sm" variant="ghost" aria-label="取消选择" title="取消选择" disabled={!!busy} onClick={clear}><X size={16} /></Button>
    </div>}
    <Dialog open={!!panel} onOpenChange={open => { if (!open) close(); }}>
      <DialogContent className="arc-workbench-theme quote-batch-dialog" title={title} closeLabel="关闭"
        description={panel === "bin" ? "仅显示自己的报价草稿" : panel === "copy" ? "请手动复制以下单号" :
          panel === "report" ? report : "整单移入回收站，包含全部产品和图纸，可恢复。"}>
        {busy && <TimedLoad label={busy} />}
        {error && <p role="alert">{error}</p>}
        {panel === "copy" && <textarea readOnly aria-label="所选单号" value={manualCopy} onFocus={e => e.target.select()} />}
        {panel === "bin" && !error && (!busy || writing.current) && <RecycleList records={records} disabled={!!busy}
          restore={rows => apply("restore", rows)} />}
        {(panel === "trash" || panel === "report") && <>
          <div className="quote-batch-scroll">
            {!!skipped.length && <><h3>已跳过 {skipped.length} 单</h3><QuoteRows entries={skipped} /></>}
            {!!ready.length && <><h3>可回收 {ready.length} 单</h3><QuoteRows entries={ready} /></>}
          </div>
          <div className="quote-batch-actions">
            <Button variant="secondary" size="sm" disabled={writing.current} onClick={close}>{ready.length || busy ? "取消" : "关闭窗口"}</Button>
            {!!ready.length && <Button variant="danger" size="sm" disabled={!!busy} onClick={() => apply("trash", ready)}>
              移入回收站（{ready.length} 单）
            </Button>}
          </div>
        </>}
      </DialogContent>
    </Dialog>
    {!panel && (notice || busy) && createPortal(<div className="arc-workbench-theme quote-batch-notice" role="status">
      {busy ? <TimedLoad compact label={busy} /> : <>
        {notice?.text}
        {notice?.undo && <Button variant="ghost" size="sm" onClick={() => apply("restore", notice.undo!)}>
          <RotateCcw size={15} />撤销
        </Button>}
        <Button variant="ghost" size="sm" aria-label="关闭提示" onClick={() => setNotice(undefined)}><X size={16} /></Button>
      </>}
    </div>, document.body)}
  </>;
}
