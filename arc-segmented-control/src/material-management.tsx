import { useEffect, useId, useRef, useState } from "react";
import { Check, Ellipsis, History, ListChecks, Settings2 } from "lucide-react";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { amount, materialRequest, priceLabels, type CabinetTarget, type MaterialCatalog,
  type ModelKind, type PriceKind, type PriceList, type PriceRecord } from "./price-library-api";
import "./material-management.css";

type Data = Pick<PriceList, "items" | "canManage" | "canInspect" | "materialCatalog" | "picking">;
type Action = "scope" | "category" | "move" | "history" | "configure";
type Job = { action: Action; rows: PriceRecord[] };
type Assignment = { kind: ModelKind; targets: string[]; category: string | null };
type Change = Pick<PriceRecord, "id" | "name" | "code" | "specification"> & {
  before: Assignment; after: Assignment; originalCategory: string; targetCategory: string;
  refs: { quotes: number; receipts: number; drafts: number; projects: number }; price?: string | null; unit?: string;
};
type Preview = { changes: Change[]; check: string; skipped: number; action: string };
type Batch = { id: number; changes: Change[]; action: string; actor: string; created: string; restoredFrom?: number };
const other = (kind: PriceKind) => kind === "accessory" ? "auxiliary" : "accessory";
const titles = { scope: "适用柜型", move: "迁移物料", category: "修改分类", history: "变更记录", configure: "柜型管理" };
const message = (error: unknown) => error instanceof Error ? error.message : "未能完成操作，请稍后重试。";
const modelName = (m: CabinetTarget) => m.name === m.code ? m.code : m.code + " " + m.name;

function labels(targets: string[], info?: MaterialCatalog) {
  if (!targets.length) return ["待分类"];
  return targets.map(code => code === "*" ? "通用" : info?.families.find(f => f.code === code)?.name ?? code);
}

export function MaterialTags({ item, info, full }: { item: PriceRecord; info?: MaterialCatalog; full?: boolean }) {
  if (!item.targets) return null;
  const list = labels(item.targets, info);
  return <span className="mat-tags" title={list.join("、")}>
    {!full && item.selectable === false && <span>仅供查看</span>}
    {item.applicable === false && <strong className="mat-warning">不适用</strong>}
    {list.slice(0, full ? undefined : 3).map((text, index) =>
      <span key={index} data-mark={!item.targets?.length ? "pending" : item.targets[0] === "*" ? "all" : "named"}>{text}</span>)}
    {!full && list.length > 3 && <span aria-label={list.slice(3).join("、")}>+{list.length - 3}</span>}
  </span>;
}

function matches(item: PriceRecord, data: Data, filter: string) {
  const tags = item.targets ?? [];
  if (data.picking) {
    if (filter === "invalid") return item.applicable === false;
    if (item.applicable === false) return false;
    if (filter === "named") return tags.length > 0 && tags[0] !== "*";
  }
  if (!filter) return true;
  if (filter === "readonly") return item.selectable === false;
  if (filter === "pending") return !tags.length;
  if (tags.includes("*") || tags.includes(filter)) return true;
  return !!data.materialCatalog?.families.some(f =>
    f.models.some(m => (m.code === filter && tags.includes(f.code)) || (f.code === filter && tags.includes(m.code))));
}

export function useMaterials(data: Data, kind: PriceKind, filterKey: string, filtered: PriceRecord[]) {
  const [filter, setFilter] = useState("");
  const [job, setJob] = useState<Job>();
  const [batch, setBatch] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const info = data.materialCatalog;
  const picking = data.picking;
  const manage = !!data.canManage;
  const pending = filtered.filter(row => !row.targets?.length && row.applicable !== false).length;
  useEffect(() => { setSelected([]); }, [filterKey, filter]);
  useEffect(() => { setBatch(false); setFilter(""); setJob(undefined); setNotice(""); },
    [kind, picking?.series, picking?.model]);
  function toggle(key: string) {
    setSelected(old => old.includes(key) ? old.filter(k => k !== key) : [...old, key]);
  }
  function tools(rows: PriceRecord[]) {
    if (!info) return null;
    const chosen = rows.filter(row => selected.includes(row.id));
    const all = !!rows.length && chosen.length === rows.length;
    const preview = (action: Action) => setJob({ action, rows: chosen });
    const series = picking && info.families.find(f => f.code === picking.series);
    return <>
      <div className="mat-tools">
        <label>{picking ? picking.model || series?.name || "选料" : "适用柜型"}
          <select value={filter} aria-label={picking ? "选料范围" : "适用柜型"}
            onChange={e => setFilter(e.target.value)}>
            <option value="">{picking ? "可选物料" : "全部柜型"}</option>
            <option value="*">通用</option>
            {(!picking || !picking.strict) && <option value="pending">待分类（{pending}）</option>}
            {!picking && data.items.some(item => item.selectable === false) && <option value="readonly">仅供查看</option>}
            {picking ? <>
              <option value="named">指定柜型</option>
              {data.canInspect && <option value="invalid">查看不适用</option>}
            </> : info.families.map(f => <optgroup key={f.code} label={f.name}>
              <option value={f.code}>{f.name} · 全系列</option>
              {f.models.map(m => <option key={m.code} value={m.code}>{modelName(m)}</option>)}
            </optgroup>)}
          </select>
        </label>
        <span className="mat-count" role="status">{rows.length} 项{!picking && !filter && pending > 0 && " · 待分类 " + pending + " 项"}
          {picking && !filter && (picking.strict ? " · 严格筛选" : pending ? " · 含待分类" : "")}
          {picking && filter === "invalid" && " · 仅可预览"}
        </span>
        {manage && <>
          <Button type="button" size="sm" variant="ghost" onClick={() => setJob({ action: "history", rows: [] })}>
            <History size={15} aria-hidden="true" />变更记录</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setJob({ action: "configure", rows: [] })}>
            <Settings2 size={15} aria-hidden="true" />柜型管理</Button>
          <Button type="button" size="sm" variant="secondary" onClick={() => { setBatch(!batch); setSelected([]); setNotice(""); }}>
            <ListChecks size={16} aria-hidden="true" />{batch ? "退出批量" : "批量管理"}</Button>
        </>}
      </div>
      {batch && manage && <div className="mat-batch" role="group" aria-label="批量管理">
        <label><input type="checkbox" checked={all} disabled={!rows.length}
          onChange={() => setSelected(all ? [] : rows.map(row => row.id))} />全选筛选结果</label>
        <span role="status">已选 {chosen.length} 项</span>
        <Button type="button" size="sm" variant="ghost" disabled={!chosen.length} onClick={() => setSelected([])}>清空</Button>
        {(["scope", "category", "move"] as const).map(action =>
          <Button type="button" size="sm" key={action} variant={action === "scope" ? "primary" : "secondary"}
            disabled={!chosen.length} onClick={() => preview(action)}>
            {action === "move" ? "移至" + priceLabels[other(kind)] : action === "scope" ? "设置适用柜型" : titles[action]}
          </Button>)}
      </div>}
      {notice && <div className="mat-notice" role="status">{notice}
        <Button type="button" size="sm" variant="ghost" onClick={() => setNotice("")}>知道了</Button></div>}
      {job && manage && <ManageDialog info={info} job={job} items={data.items}
        close={() => setJob(undefined)} done={text => {
          setJob(undefined); setNotice(text); setBatch(false); setSelected([]);
        }} />}
    </>;
  }
  function action(item: PriceRecord) {
    if (!manage) return null;
    if (batch) return <span aria-hidden="true" className="mat-tick" data-selected={selected.includes(item.id)}>
      {selected.includes(item.id) && <Check size={16} />}</span>;
    return <button type="button" className="mat-more" aria-label={"管理 " + [item.name, item.code, item.specification].filter(Boolean).join(" ")}
      title="管理物料" onClick={e => { e.stopPropagation(); setJob({ action: "scope", rows: [item] }); }}>
      <Ellipsis size={19} aria-hidden="true" /></button>;
  }
  return { tools, action, batch: batch && manage, selected, toggle, matches: (item: PriceRecord) => matches(item, data, filter) };
}

export function MaterialDetail({ data, item, done }: { data: Data; item: PriceRecord; done: (text: string) => void }) {
  const [opened, setOpened] = useState(false);
  return <div className="mat-detail">
    {item.category && <span className="mat-category">用途分类　{item.category}</span>}
    {item.selectable === false && <span className="mat-category">仅供查看，不能加入选料清单</span>}
    <span>适用柜型</span><MaterialTags item={item} info={data.materialCatalog} full />
    {data.canManage && data.materialCatalog && <>
      <Button type="button" variant="secondary" size="sm" onClick={() => setOpened(true)}>管理物料</Button>
      {opened && <ManageDialog job={{ rows: [item], action: "scope" }} items={data.items} info={data.materialCatalog}
        close={() => setOpened(false)} done={done} />}
    </>}
  </div>;
}

function TargetList({ info, targets, change }: { info: MaterialCatalog; targets: string[]; change: (v: string[]) => void }) {
  function check(item: CabinetTarget, parent?: string, children: CabinetTarget[] = []) {
    const inherited = !!parent && targets.includes(parent);
    const active = targets.includes(item.code);
    return <label key={item.code}>
      <input type="checkbox" checked={active || inherited} disabled={inherited}
        onChange={() => change(active ? targets.filter(k => k !== item.code)
          : [...targets.filter(k => !children.some(m => m.code === k)), item.code])} />
      {parent ? modelName(item) : item.name + (children.length ? " · 全系列" : "")}
    </label>;
  }
  return <div className="mat-targets" role="group" aria-label="选择适用柜型">
    {info.families.map(f => <div data-parent={!!f.models.length} key={f.code}>
      {check(f, undefined, f.models)}{f.models.map(m => check(m, f.code))}
    </div>)}
  </div>;
}

function ChangeList({ changes, info }: { changes: Change[]; info: MaterialCatalog }) {
  function caption(state: Assignment, category: string) {
    const use = state.category || category;
    return [priceLabels[state.kind], use, labels(state.targets, info).join("、")].filter(Boolean).join(" · ");
  }
  return <ul className="mat-changes">{changes.map(c => <li key={c.id}>
    <strong>{[c.name, c.code, c.specification].filter(Boolean).join(" · ")}</strong>
    <span>{caption(c.before, c.originalCategory)} → <b>{caption(c.after, c.targetCategory)}</b></span>
    <small>{c.price !== undefined && (amount(c.price) + (c.price ? "/" + c.unit : "") + " · ")}
      报价明细 {c.refs.quotes} · 核算快照 {c.refs.receipts} · 工程草稿 {c.refs.drafts} · 工程预览 {c.refs.projects}</small>
  </li>)}</ul>;
}

function BatchHistory({ info, id, restore, busy }: {
  info: MaterialCatalog; id?: string; restore: (batch: number) => void; busy: boolean;
}) {
  const [batches, setBatches] = useState<Batch[]>([]);
  const [before, setBefore] = useState(0);
  const [more, setMore] = useState(false);
  const [status, setStatus] = useState("正在读取变更记录…");
  useEffect(() => {
    const request = new AbortController();
    setStatus("正在读取变更记录…");
    const query = new URLSearchParams({ id: id ?? "", before: String(before) });
    materialRequest<{ items: Batch[]; more: boolean }>("history?" + query, undefined, request.signal).then(data => {
      if (request.signal.aborted) return;
      setBatches(old => before ? [...old, ...data.items] : data.items);
      setMore(data.more);
      setStatus(!before && !data.items.length ? "暂无变更记录。" : "");
    }, error => { if (!request.signal.aborted) setStatus(message(error)); });
    return () => request.abort();
  }, [id, before]);
  return <>
    {batches.map(batch => <details key={batch.id} className="mat-history">
      <summary>#{batch.id}　{batch.action} {batch.changes.length} 项{batch.restoredFrom ? "（恢复自 #" + batch.restoredFrom + "）" : ""}
        <small>{batch.actor} · {new Date(batch.created).toLocaleString("zh-CN", { hour12: false })}</small>
      </summary>
      <ChangeList changes={batch.changes} info={info} />
      <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => restore(batch.id)}>
        预览恢复整批（{batch.changes.length} 项）</Button>
    </details>)}
    {status ? <p role="status">{status}</p> : more && <Button type="button" size="sm" variant="ghost"
      onClick={() => setBefore(batches[batches.length - 1].id)}>加载更早记录</Button>}
  </>;
}

function Configure({ info, save, busy }: {
  info: MaterialCatalog; save: (input: object, text: string) => void; busy: boolean;
}) {
  const [series, setSeries] = useState(info.families[0].code);
  const [task, setTask] = useState("strict");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const family = info.families.find(f => f.code === series)!;
  const strict = info.strict.includes(series);
  return <>
    <div className="mat-actions">
      {[["strict", "选料规则"], ["model", "新增柜型"], ["family", "新增系列"]].map(([key, label]) =>
        <Button type="button" key={key} size="sm" variant={task === key ? "primary" : "ghost"} aria-pressed={task === key}
          onClick={() => { setTask(key); setCode(""); setName(""); }}>{label}</Button>)}
    </div>
    {task !== "family" && <>
      <label className="mat-field">柜体系列
        <select value={series} onChange={e => setSeries(e.target.value)}>
          {info.families.map(f => <option key={f.code} value={f.code}>{f.name}</option>)}
        </select>
      </label>
      {!!family.models.length && <small>{family.models.map(modelName).join("　")}</small>}
    </>}
    {task === "strict" ? <>
      <p><strong>{family.name} · {strict ? "严格筛选" : "整理中"}</strong></p>
      <p>严格筛选仅允许选用适用当前柜型、所属系列或通用的物料。整理中还可以使用待分类物料。</p>
      <p>此设置同时影响两库的报价和工程选料。已保存的明细会保留，重新提交时会校验。</p>
      <Button type="button" size="sm" disabled={busy} onClick={() => save({ action: "strict", enable: !strict, series },
        family.name + (strict ? " 已恢复为整理中。" : " 已开启严格筛选。"))}>
        {strict ? "恢复整理模式" : "为 " + family.name + " 开启严格筛选"}
      </Button>
    </> : <>
      <label className="mat-field">编码<input value={code} maxLength={48} placeholder={task === "model" ? "与产品型号编码一致" : "与产品系列编码一致"}
        onChange={e => setCode(e.target.value)} /></label>
      <label className="mat-field">名称<input value={name} maxLength={64} onChange={e => setName(e.target.value)} /></label>
      <p>编码用于匹配选料。新增目录条目只扩充适用范围，不会创建报价产品或三维模型。</p>
      <Button type="button" size="sm" disabled={busy || !name.trim() || !code.trim()} onClick={() =>
        save({ action: "add", code, name, parent: task === "model" ? series : "" }, "已添加 " + name + "。")}>确认新增</Button>
    </>}
  </>;
}

export const materialsChanged = "nodo-materials-changed";

function ManageDialog({ info, job, items, close, done }: {
  info: MaterialCatalog; job: Job; items: PriceRecord[]; close: () => void; done: (text: string) => void;
}) {
  const { rows } = job;
  const one = rows.length === 1 ? rows[0] : undefined;
  const [action, setAction] = useState(job.action);
  const [mode, setMode] = useState(one ? one.targets?.includes("*") ? "all" : "replace" : "append");
  const [targets, setTargets] = useState(one?.targets?.filter(k => k !== "*") ?? []);
  const [category, setCategory] = useState(one && !["自制件", "采购件"].includes(one.category) ? one.category : "");
  const [preview, setPreview] = useState<{ plan: Preview; input: object }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const categories = useId();
  const destination = other(rows[0]?.kind);
  const focus = useRef<HTMLElement | null>(document.activeElement as HTMLElement);
  const panel = useRef<HTMLDivElement>(null);
  const settings = action === "configure";
  const log = action === "history";
  const canPreview = action === "scope" ? mode === "all" || mode === "pending" || !!targets.length
    : action !== "category" || !!category.trim();
  const input = { action, ids: rows.map(item => item.id), ...(action === "move" ? { kind: destination }
    : action === "category" ? { category } : { mode: mode === "pending" ? "replace" : mode, targets: mode === "pending" ? [] : targets }) };
  async function run(request: () => Promise<void>) {
    if (busy) return;
    setError(""); setBusy(true);
    try { await request(); }
    catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }
  function confirm(text: string) {
    window.dispatchEvent(new Event(materialsChanged));
    done(text);
  }
  function check(payload: object) {
    void run(async () => {
      const plan = await materialRequest<Preview>("preview", payload);
      setPreview({ plan, input: payload });
      panel.current?.scrollTo(0, 0);
    });
  }
  function apply() {
    if (!preview) return;
    void run(async () => {
      const result = await materialRequest<{ count: number; id: number }>("apply", { ...preview.input, check: preview.plan.check });
      confirm(preview.plan.action + "完成，共 " + result.count + " 项。可在变更记录 #" + result.id + " 中查看或恢复。");
    });
  }
  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}>
    <DialogContent className="arc-workbench-theme mat-dialog" title={preview ? "确认" + preview.plan.action
      : rows.length ? "管理物料" : titles[action]} closeLabel="关闭"
      description={preview ? "将变更 " + preview.plan.changes.length + " 项，跳过 " + preview.plan.skipped + " 项。"
        : one ? [one.name, one.code, one.specification].filter(Boolean).join(" · ")
        : rows.length ? priceLabels[rows[0].kind] + " · 已选 " + rows.length + " 项" : undefined}
      onCloseAutoFocus={event => { if (focus.current?.isConnected) { event.preventDefault(); focus.current.focus({ preventScroll: true }); } }}>
      <div ref={panel} className="mat-body">
        {preview ? <>
          <p>保留原编号、价格、模型和历史单据。适用范围变更后，已有选料会在下次提交时重新检查。</p>
          <ChangeList changes={preview.plan.changes} info={info} />
        </> : <>
          {!!rows.length && <div className="mat-actions" role="group" aria-label="物料操作">
            {(["scope", "category", "move", ...(one ? ["history" as const] : [])] as const).map(key =>
              <Button type="button" key={key} size="sm" variant={key === action ? "primary" : "ghost"} aria-pressed={key === action}
                disabled={busy} onClick={() => { setError(""); setAction(key); }}>
                {key === "move" ? "移至" + priceLabels[destination] : titles[key]}</Button>)}
          </div>}
          {action === "scope" && <>
            <label className="mat-field">设置方式<select value={mode} disabled={busy} onChange={e => {
              setMode(e.target.value); setTargets(e.target.value === "replace" ? one?.targets?.filter(k => k !== "*") ?? [] : []);
              setError("");
            }}>
              <option value="append">追加适用柜型</option><option value="remove">移除适用柜型</option>
              <option value="replace">覆盖适用柜型</option><option value="all">设为通用</option><option value="pending">设为待分类</option>
            </select></label>
            {mode === "pending" ? <p>清空适用范围。已开启严格筛选的系列将隐藏该物料。</p>
              : mode === "all" ? <p>适用于全部系列及以后新增的柜型。</p>
              : <>
                <p>{mode === "remove" ? "移除系列将同时移除其下的柜型。移除最后一项后回到待分类。"
                  : "可多选。选择全系列后，自动包含该系列今后新增的柜型。"}</p>
                <TargetList info={info} targets={targets} change={setTargets} />
              </>}
          </>}
          {action === "category" && <>
            <label className="mat-field">用途分类<input list={categories} value={category} maxLength={60} placeholder="选择已有分类或输入新分类"
              onChange={e => setCategory(e.target.value)} /></label>
            <datalist id={categories}>{Array.from(new Set(items.map(item => item.category))).filter(c => c && !["自制件", "采购件"].includes(c)).map(c =>
              <option value={c} key={c} />)}</datalist>
            <p>仅修改目录中的用途分类，保留原计价依据和适用柜型。</p>
          </>}
          {action === "move" && <p>将 {rows.length} 项从{priceLabels[rows[0].kind]}移至{priceLabels[destination]}。保留原价、用途分类和适用柜型，原库不再重复展示。</p>}
          {log && <BatchHistory info={info} id={one?.id} busy={busy} restore={batch => check({ action: "restore", batch })} />}
          {settings && <Configure info={info} busy={busy} save={(payload, text) => void run(async () => {
            await materialRequest("configure", payload); confirm(text);
          })} />}
        </>}
      </div>
      {error && <p role="alert" className="mat-warning">{error}</p>}
      <div className="mat-footer">
        <Button type="button" size="sm" variant="secondary" disabled={busy}
          onClick={() => { if (!preview) close(); else { setError(""); setPreview(undefined); } }}>{preview ? "返回修改" : "取消"}</Button>
        {preview ? <Button type="button" size="sm" disabled={busy} onClick={apply}>{busy ? "保存中…" : "确认变更"}</Button>
          : !settings && !log && <Button type="button" size="sm" disabled={busy || !canPreview} onClick={() => check(input)}>
            {busy ? "核对中…" : "预览变更"}</Button>}
      </div>
    </DialogContent>
  </Dialog>;
}
