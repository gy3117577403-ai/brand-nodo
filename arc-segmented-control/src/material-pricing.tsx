import { specificationLabel } from "./material-specification";
import { WorkbenchTable } from "./workbench-table";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRight, Check, History, Pencil, Plus, X } from "lucide-react";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { amount, materialRequest, type PriceRecord } from "./price-library-api";
import { adjustedPrice, errorText, pricing, rateModes, splitColumn, titleOf, validPrice, type Pricing } from "./standard-config";
import "./material-pricing.css";

type Stamp = { salesPrice?: string | null; price: string | null; pricing: Pricing; note: string; basis: string; specification: string; unit: string };
type Change = { revision: number; actor: string; created: string; before: Stamp; after: Stamp };
type Line = { id: string; revision: number; price?: string; note?: string; basis?: PriceRecord["basis"]; restore?: number; pricing?: Pricing; confirmUnit?: boolean };

export function notifyLibrary() { window.dispatchEvent(new Event("nodo-materials-changed")); }
export async function persist(rows: Line[]) {
  const result = await materialRequest<{ count: number }>("rates", { rows });
  notifyLibrary();
  return result;
}

export function QuickPrice({ item, children, done }: {
  item: PriceRecord; children: ReactNode; done: (text: string) => void;
}) {
  const [edit, setEdit] = useState(false);
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const revision = useRef(item.revision);
  const priceField = useRef<HTMLInputElement>(null);
  const noteField = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (edit) { priceField.current?.focus({ preventScroll: true }); priceField.current?.select(); }
  }, [edit]);
  function finish() {
    setEdit(false);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  async function save() {
    if (busy) return;
    if (!validPrice(value)) { setError("单价须大于零，最多四位小数"); priceField.current?.focus(); return; }
    if (!note.trim()) { setError("请填写取价依据"); noteField.current?.focus(); return; }
    setBusy(true);
    try {
      await persist([{ id: item.id, revision: revision.current, price: value.trim(), note }]);
      done(item.name + " 单价已更新为 " + amount(value) + " / " + item.unit);
      finish();
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }
  if (!edit) return <button type="button" className="rate-link" ref={trigger}
    aria-label={"录入单价 " + titleOf(item) + " " + amount(item.price)} title="点击编辑单价"
    onClick={e => { e.stopPropagation(); revision.current = item.revision; setValue(item.price || ""); setNote(""); setError(""); setEdit(true); }}>
    {item.price == null ? <><Plus size={15}/>输入价格</> : <>{children}<Pencil size={13}/></>}
  </button>;
  return <div className="rate-quick" onClick={e => e.stopPropagation()} onKeyDown={e => {
    if (e.nativeEvent.isComposing || busy || !(e.target instanceof HTMLInputElement)) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(); }
    if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); void save(); }
  }}>
    <div><input ref={priceField} value={value} aria-label={"单价（元/" + item.unit + "）"} inputMode="decimal"
      maxLength={15} disabled={busy} placeholder={"元/" + item.unit} onChange={e => {setValue(e.target.value); setError("");}}/>
      <button type="button" aria-label="保存单价" disabled={busy} onClick={save}><Check size={16}/></button>
      <button type="button" aria-label="取消录价" disabled={busy} onClick={finish}><X size={16}/></button></div>
    <input ref={noteField} maxLength={240} aria-label="取价依据" placeholder="取价依据" disabled={busy}
      value={note} onChange={e => {setNote(e.target.value); setError("");}}/>
    {error && <span role="alert" className="mat-warning">{error}</span>}
  </div>;
}

export function PriceTrail({ item, done }: { item: PriceRecord; done: (text: string) => void }) {
  const [history, setHistory] = useState<Change[]>();
  const [error, setError] = useState("");
  const [active, setActive] = useState(false);
  const [restore, setRestore] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!active) return;
    const abort = new AbortController();
    setError(""); setRestore(0); setHistory(undefined);
    materialRequest<Change[]>("rates?id=" + encodeURIComponent(item.id), undefined, abort.signal)
      .then(setHistory).catch(e => { if (!abort.signal.aborted) setError(errorText(e)); });
    return () => abort.abort();
  }, [item.id, item.revision, active]);
  if (!item.editable || item.priceHidden || item.selectable === false) return null;
  async function revert() {
    if (busy) return;
    setBusy(true);
    try {
      await persist([{ id: item.id, revision: item.revision, restore }]);
      done("已恢复调价前的价格和规格，并保留原记录。");
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }
  return <details className="rate-trail" onToggle={e => setActive(e.currentTarget.open)}>
    <summary><History size={14}/> 调价记录 · {rateModes[pricing(item)]}</summary>
    {error ? <p className="mat-warning" role="alert">{error}</p> : !history ? "正在读取…" : !history.length ? "暂无调价记录" :
      history.map(r => <section key={r.revision}>
        {r.before.salesPrice !== r.after.salesPrice && <div>档案面价 {amount(r.before.salesPrice ?? null)} → {amount(r.after.salesPrice ?? null)}</div>}
        <strong>{amount(r.before.price)} / {r.before.unit} → {amount(r.after.price)} / {r.after.unit}</strong>
        <div>{new Date(r.created).toLocaleString("zh-CN")} · {r.actor}</div>
        <div>{r.after.basis}　{r.after.note}</div>
        {(r.before.pricing !== r.after.pricing || r.before.specification !== r.after.specification) &&
          <div>{rateModes[r.before.pricing]} · {r.before.specification || "—"} → {rateModes[r.after.pricing]} · {r.after.specification || "—"}</div>}
        {restore === r.revision ? <>
          <p>将恢复至 {r.before.specification} · {rateModes[r.before.pricing]} · {amount(r.before.price)} / {r.before.unit}</p>
          <Button type="button" size="sm" disabled={busy} onClick={revert}>确认恢复</Button>
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setRestore(0)}>取消</Button>
        </> : <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setRestore(r.revision)}>恢复至此次调价前</Button>}
      </section>)}
  </details>;
}

export function BulkRates({ items, close, done }: {
  items: PriceRecord[]; close: () => void; done: (text: string) => void;
}) {
  const [rows] = useState(() => items.filter(i => i.editable && i.selectable !== false && !i.priceHidden));
  const [values, setValues] = useState(() => rows.map(() => ""));
  const [modes, setModes] = useState(() => rows.map(pricing));
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [adjust, setAdjust] = useState("");
  const [missing, setMissing] = useState(false);
  const [review, setReview] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const fields = useRef<(HTMLInputElement | null)[]>([]);
  const focus = useRef(document.activeElement as HTMLElement);
  const noteField = useRef<HTMLInputElement>(null);
  const table = useRef<HTMLDivElement>(null);
  const dirty = rows.map((item,i) => modes[i] !== pricing(item) || !!values[i].trim() &&
    (item.price === null || !validPrice(values[i]) || Number(values[i]) !== Number(item.price)));
  const indexes = rows.map((_,i)=>i);
  const changes = indexes.filter(i=>dirty[i]);
  const visible = review ? changes : indexes.filter(i => (!missing || rows[i].price === null)
    && (titleOf(rows[i])+" "+rows[i].code).toLowerCase().includes(search.trim().toLowerCase()));
  const unit = (i: number) => modes[i] === "metre" ? "米" : rows[i].pieceUnit || (rows[i].measure === "metre" ? "件" : rows[i].unit);
  const adjustable = visible.filter(i=>rows[i].price!==null && unit(i)===rows[i].unit);
  const switching = changes.some(i=>(modes[i]==="metre") !== (rows[i].measure==="metre"));
  function resetAlert() { setError(""); setDiscard(false); setConfirm(false); }
  function cancel() {
    if (busy) return;
    if (review) { setReview(false); resetAlert(); return; }
    if (!changes.length && !note) close(); else setDiscard(true);
  }
  function adjustVisible() {
    const ratio = Number(adjust);
    if (!/^[+-]?\d{1,8}(?:\.\d{1,4})?$/.test(adjust.trim()) || ratio <= -100 || ratio === 0) {
      setError("请输入调价百分比，如 5 或 -3，最多四位小数。"); return;
    }
    const next = [...values];
    for (const i of adjustable) next[i] = adjustedPrice(rows[i].price!, adjust);
    resetAlert(); setValues(next);
  }
  function inspect() {
    resetAlert();
    if (changes.length > 500) { setError("每批最多录入 500 条，请缩小筛选范围。"); return; }
    const bad = changes.find(i=>!validPrice(values[i]) || (modes[i] === "spec" && !rows[i].specification));
    if (bad !== undefined) {
      setError(rows[bad].name + (validPrice(values[bad]) ? " 需先在详情填写规格。" : " 请填写大于零的单价，最多四位小数。"));
      setSearch(""); setMissing(false);
      requestAnimationFrame(()=>fields.current[bad]?.focus());
      return;
    }
    if (!note.trim()) { setError("请填写本批取价依据。"); noteField.current?.focus(); return; }
    setReview(true); table.current?.scrollTo(0,0);
  }
  async function save() {
    if (busy) return;
    setBusy(true);
    try {
      const result = await persist(changes.map(i=>({id:rows[i].id, revision:rows[i].revision,
        price:values[i].trim(), note, pricing:modes[i], confirmUnit:confirm})));
      done("已保存 " + result.count + " 条物料单价。");
    } catch(e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }
  return <Dialog open onOpenChange={open=>{if(!open)cancel();}}>
    <DialogContent className="arc-workbench-theme mat-dialog rate-bulk" title={review?"核对调价":"批量录价"}
      closeLabel="关闭" description={review ? "取价依据 · "+note : "可粘贴 Excel 单价列，回车换行，空白保留原价。"}
      onCloseAutoFocus={e=>{if(focus.current?.isConnected){e.preventDefault();focus.current.focus({preventScroll:true});}}}>
      {!review && <div className="rate-tool">
        <input type="search" placeholder="搜索名称、规格或图号" aria-label="筛选录价物料" value={search} onChange={e=>setSearch(e.target.value)}/>
        <label><input type="checkbox" checked={missing} onChange={e=>setMissing(e.target.checked)}/>仅待定价</label>
        {adjustable.length > 0 && <div><input aria-label="涨跌百分比" placeholder="± %" inputMode="decimal" value={adjust} onChange={e=>setAdjust(e.target.value)}/>
          <Button variant="secondary" size="sm" type="button" onClick={adjustVisible}>按原价调整 {adjustable.length} 项</Button></div>}
      </div>}
      <div className="rate-scroll" ref={table}>
        <WorkbenchTable><thead><tr><th>物料 / 规格</th><th>计价方式</th><th>原单价</th><th>新单价</th></tr></thead>
        <tbody>{visible.map((i,j)=>{
          const r=rows[i];
          return <tr key={r.id} data-dirty={dirty[i]||undefined}>
            <td><strong>{r.name}</strong><small>{[r.code,specificationLabel(r)].filter(Boolean).join(" · ")}</small></td>
            <td>{review?rateModes[modes[i]]:<select value={modes[i]} aria-label={"计价方式 "+titleOf(r)}
              onChange={e=>{resetAlert();setModes(modes.map((m,k)=>k===i?e.target.value as Pricing:m));setValues(values.map((v,k)=>k===i?"":v));}}>
              {Object.entries(rateModes).map(([k,v])=><option key={k} value={k}>{v}</option>)}
            </select>}</td>
            <td>{amount(r.price)} / {r.unit}</td>
            <td>{review?<strong>{amount(values[i])} / {unit(i)}</strong>:<label>
              <input ref={el=>{fields.current[i]=el;}} aria-label={"新单价 "+titleOf(r)} inputMode="decimal" maxLength={15}
                value={values[i]} placeholder="—" aria-invalid={!!values[i]&&!validPrice(values[i])}
                onChange={e=>{resetAlert();setValues(values.map((v,k)=>k===i?e.target.value:v));}}
                onPaste={e=>{
                  const text=e.clipboardData.getData("text");
                  if (!/[\n\t\r]/.test(text)) return;
                  e.preventDefault();
                  try {
                    const column=splitColumn(text);
                    if(column.length>visible.length-j) throw new Error("粘贴行数超过当前剩余行，请缩小复制范围。");
                    const next=[...values];column.forEach((v,n)=>{if(v)next[visible[j+n]]=v;});
                    resetAlert();setValues(next);
                  } catch(ex){ setError(errorText(ex)); }
                }}
                onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing){
                  e.preventDefault(); const k=visible[j+(e.shiftKey?-1:1)];
                  if(k==null) noteField.current?.focus(); else {fields.current[k]?.focus();fields.current[k]?.select();}
                }}}/> / {unit(i)}</label>}</td>
          </tr>;
        })}</tbody></WorkbenchTable>
        {!visible.length && <p className="rate-empty">没有符合条件的物料</p>}
      </div>
      {!review && <label className="rate-note">取价依据<input ref={noteField} value={note} placeholder="本批共用，如供应商报价编号或调价说明"
        maxLength={240} onChange={e=>{resetAlert();setNote(e.target.value);}}/></label>}
      {review && switching && <label className="rate-note"><input type="checkbox" checked={confirm}
        onChange={e=>setConfirm(e.target.checked)}/>已核对计件与按米的单位变化、新单价及用量</label>}
      {error && <p role="alert" className="mat-warning">{error}</p>}
      <div className="mat-footer">
        {discard?<><span role="alert">放弃本批输入？</span>
          <Button variant="ghost" size="sm" onClick={close}>放弃修改</Button><Button size="sm" onClick={()=>setDiscard(false)}>继续录价</Button></>:
        <><span className="mat-count" role="status">已改 {changes.length} 项</span>
          <Button size="sm" variant="secondary" disabled={busy} onClick={cancel}>{review?"返回修改":"取消"}</Button>
          <Button size="sm" disabled={!changes.length||busy||(review&&switching&&!confirm)} onClick={review?save:inspect}>
            {review?busy?"保存中…":"确认保存":"预览调价"}{!review&&<ArrowRight size={15}/>}</Button></>}
      </div>
    </DialogContent>
  </Dialog>;
}
