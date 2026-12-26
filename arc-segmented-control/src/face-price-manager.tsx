import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Check, RefreshCw } from "lucide-react";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Input } from "./arc/input/input";
import Segments from "./arc/segmented-control/segmented-control";
import {
  amount, loadFaceHistory, loadPrices, PriceRequestError, saveFacePrices,
  type CostLibrary, type CostRule, type FacePrice, type PriceRecord,
} from "./price-library-api";
import { complete, selectedRule, validSale, type Dimensions } from "./material-cost";
import { materialsChanged } from "./material-events";
import { maxFaceRows, pasteFaces, previewFaces, singleFace, type FaceCheck } from "./face-price-entry";
import "./face-price-manager.css";

type Props = {
  item: PriceRecord; library: CostLibrary; initial?: FacePrice;
  seed?: { material: string; dims: Dimensions };
  close: () => void; saved: () => void;
};
type Mode = "single" | "paste" | "history";
const errorText = (error: unknown) => error instanceof PriceRequestError ? error.message : "连接中断，请核对最新记录。";
const date = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "medium", hour12: false });

function FaceHistory({ item }: { item: PriceRecord }) {
  const [rows, setRows] = useState<FacePrice[]>();
  const [error, setError] = useState("");
  const [load, refresh] = useState(0);
  const [busy, setBusy] = useState(true);
  const [limit, setLimit] = useState(40);
  useEffect(() => {
    const request = new AbortController();
    setBusy(true); setError("");
    loadFaceHistory(item.id, request.signal).then(result => {
      if (!request.signal.aborted) setRows(result.rows);
    }).catch(error => {
      if (request.signal.aborted) return;
      if (error instanceof PriceRequestError && [401, 403].includes(error.status)) setRows(undefined);
      setError(errorText(error));
    }).finally(() => { if (!request.signal.aborted) setBusy(false); });
    return () => request.abort();
  }, [item.id, load]);
  return <>
    <div className="fp-summary">
      <span role="status">{busy ? "读取中…" : rows?.length ? rows.length+" 条记录，最近修改在前" : error ? "" : "暂无规格面价变更"}</span>
      <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => refresh(n => n+1)}>
        <RefreshCw size={14} aria-hidden="true" />刷新</Button>
    </div>
    {error && <p className="fp-warn" role="alert">{error}</p>}
    {!!rows?.length && <div className="fp-scroll" tabIndex={0} role="region" aria-label="面价变更记录">
      <table aria-label="面价变更记录" data-workbench-table-off="">
        <thead><tr><th>时间 / 维护人</th><th>规格 / 材质</th><th>面价</th><th>版本</th></tr></thead>
        <tbody>{rows.slice(0, limit).map((row, i) => {
          const at = new Date(row.created);
          return <tr key={i}>
            <td>{Number.isFinite(at.valueOf()) ? date.format(at) : row.created}<small>{row.actor}</small></td>
            <td>{Object.entries(row.dims).map(([k,v]) => k+" "+v).join(" × ") || "当前成品"}
              <small>{[Object.keys(row.dims).length && "mm", row.material].filter(Boolean).join(" · ")}</small></td>
            <td>{amount(row.sale)}<small>元 / {row.unit}</small></td>
            <td>V{row.revision}{row.ruleVersion !== item.costRuleVersion && <small>历史公式</small>}</td>
          </tr>;
        })}</tbody>
      </table>
      {limit < rows.length && <Button size="sm" variant="ghost" type="button" onClick={() => setLimit(n => n+40)}>显示更多记录</Button>}
    </div>}
  </>;
}

function CheckTable({ result, rule }: { result: FaceCheck; rule: CostRule }) {
  const changes = result.rows.filter(r => r.state === "修改").length;
  const additions = result.rows.filter(r => r.state === "新增").length;
  const kept = result.rows.filter(r => r.state === "未变化").length;
  return <>
    <div className="fp-summary" role="status">
      <span>新增 {additions} 项 · 修改 {changes} 项{kept ? " · 跳过未变化 "+kept+" 项" : ""}</span>
      <span>元 / {rule.unit}</span>
    </div>
    <div className="fp-scroll" tabIndex={0} role="region" aria-label="录入明细">
      <table aria-label="面价录入预览" data-workbench-table-off="">
        <thead><tr><th>行</th><th>{rule.dimensions.length ? rule.dimensions.join(" × ")+"（mm）" : "规格"}</th>
          <th>原面价</th><th>新面价</th><th>变更</th></tr></thead>
        <tbody>{result.rows.map(r => <tr key={r.line} data-error={!!r.issue||undefined}>
          <td>{r.line}</td><td>{r.spec}</td><td>{r.old ? amount(r.old) : "—"}{r.archive && <small>档案价</small>}</td>
          <td>{validSale(r.sale) ? amount(r.sale) : r.sale || "—"}</td><td>{r.issue || r.state}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </>;
}

export function FacePriceManager(props: Props) {
  const rule = selectedRule(props.library, props.item.costRule?.rule);
  if (!rule || !props.item.costRuleVersion || props.item.facePriceIssue || props.item.priceHidden) return null;
  return <Editor {...props} rule={rule}/>;
}

function Editor({item, initial, seed, rule, close, saved}: Props & {rule:CostRule}) {
  // Freeze both revisions while the user is reviewing a change. Only an explicit
  // reload after a conflict may replace the comparison prices and their revisions.
  const [record, setRecord] = useState(item);
  const material = record.costRule?.material ?? "";
  const [start] = useState(() => {
    const dims = initial?.dims ?? (seed?.material === material ? seed.dims : undefined) ?? record.costRule?.cabinet ?? {};
    return Object.fromEntries(rule.dimensions.map(k => [k, String(dims[k] ?? "")]));
  });
  const [fields, setFields] = useState(start);
  const [sale, setSale] = useState("");
  const [sheet, setSheet] = useState("");
  const [mode, setMode] = useState<Mode>("single");
  const [review, setReview] = useState(false);
  const [open, setOpen] = useState(true);
  const [discard, setDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState("");
  const [origin] = useState(() => typeof document !== "undefined" && document.activeElement instanceof HTMLElement
    ? document.activeElement : null);
  const [anchor] = useState(() => {
    const rect = origin?.getBoundingClientRect();
    return rect?.width ? "calc(50% + "+(rect.left+rect.width/2-innerWidth/2)+"px) calc(50% + "+
      (rect.top+rect.height/2-innerHeight/2)+"px)" : "center";
  });
  const submitted = useRef(false);
  const stale = useRef(false);
  const posting = useRef(false);
  const saleInput = useRef<HTMLInputElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const pasted = mode === "paste";
  const singleChanged = !!sale.trim() || rule.dimensions.some(k => start[k] !== fields[k]);
  const dirty = singleChanged || !!sheet.trim();
  const result = useMemo(() => previewFaces(record, rule, pasted ?
    pasteFaces(rule, sheet) : singleFace(rule, fields, sale)), [record,rule,pasted,fields,sale,sheet]);
  const prior = result.rows[0];
  const locked = !!initial && complete(rule, initial.dims);
  const canReview = !busy && !conflict && !result.issue && result.entries.length > 0;
  const inputWarning = pasted ? !!sheet : !!sale || singleChanged;
  useEffect(() => {
    if (discard) keep.current?.focus();
    else if (review) back.current?.focus();
  }, [discard,review]);
  function dismiss() {
    if (busy) return;
    if (discard) setDiscard(false);
    else if (review) setReview(false);
    else if (dirty) setDiscard(true);
    else setOpen(false);
  }
  async function reread() {
    setBusy(true); setMessage("");
    try {
      const latest = await loadPrices("accessory");
      const row = latest.items.find(p => p.id === record.id);
      if (!latest.canMaintainFaces || !row || row.priceHidden || row.facePriceIssue ||
          row.costRuleVersion !== record.costRuleVersion || row.unit !== record.unit) {
        setMessage("物料、公式或维护权限已变化。请关闭此窗口，重新打开物料核对。");
        return;
      }
      setRecord(row); setReview(false); setConflict(false);
      setNotice("已读取最新面价，保留了你的输入。请重新核对。");
    } catch (e) { setMessage(errorText(e)); }
    finally { setBusy(false); }
  }
  async function submit() {
    if (!review || !canReview || posting.current) return;
    posting.current = true;
    setBusy(true); setMessage(""); setNotice("");
    try {
      const response = await saveFacePrices(result.entries);
      if (response.count !== result.entries.length) throw new Error("unexpected update count");
      submitted.current = true;
      setOpen(false);
    } catch (e) {
      setMessage(errorText(e));
      // A lost response may have committed. Check server revisions before resubmitting.
      const needsRefresh = !(e instanceof PriceRequestError) || [401,403,409].includes(e.status) || e.status>=500;
      if (needsRefresh) stale.current = true;
      setConflict(needsRefresh);
      posting.current = false; setBusy(false);
    }
  }
  function changed() { if (!conflict) setMessage(""); setNotice(""); }
  const order = [...rule.dimensions, "面价"];
  const name = [record.name,record.code,material||record.material,"元 / "+record.unit].filter(Boolean).join(" · ");
  return <Dialog open={open} onOpenChange={v => { if (!v) dismiss(); }}>
    <DialogContent title={review ? "核对面价" : "维护面价"} description={name} closeLabel="关闭面价维护"
      className="arc-workbench-theme price-modal fp-manager" style={{transformOrigin:anchor}}
      onOpenAutoFocus={e => { e.preventDefault(); saleInput.current?.focus({preventScroll:true}); }}
      onCloseAutoFocus={e => {
        e.preventDefault();
        if (origin?.isConnected) origin.focus({preventScroll:true});
        if (submitted.current) saved();
        else {
          close();
          if (stale.current) window.dispatchEvent(new Event(materialsChanged));
        }
      }}
      onEscapeKeyDown={e => { e.preventDefault(); e.stopPropagation(); dismiss(); }}>
      <div className="fp-body" aria-busy={busy}>
        {!review && <Segments label="面价维护方式" value={mode} onValueChange={value => {
          setMode(value as Mode); changed();
        }} options={[
          {value:"single",label:"单项录入"},
          ...(rule.dimensions.length ? [{value:"paste",label:"批量粘贴"}] : []),
          {value:"history",label:"变更记录"},
        ].map(o=>({...o,disabled:busy||discard}))}/>}
        {mode==="history" ? <FaceHistory item={record}/> : <>
          {!review && (pasted ? <>
            <label className="fp-sheet">从 Excel 粘贴，最多 {maxFaceRows} 行
              <textarea value={sheet} disabled={discard||busy} spellCheck={false} rows={4}
                placeholder={order.join("\t")} onChange={e => { setSheet(e.target.value); changed(); }}/>
            </label>
            <p>按 {order.join("、")} 排列，列间用制表符。可带表头，尺寸单位为 mm。</p>
          </> : <>
            <div className="fp-fields" onKeyDown={e=>{
              if (e.key!=="Enter"||e.nativeEvent.isComposing) return;
              e.preventDefault();
              const inputs = Array.from(e.currentTarget.querySelectorAll("input:not([readonly])"));
              const index = inputs.indexOf(e.target as HTMLInputElement);
              if (index>=0 && inputs[index+1]) (inputs[index+1] as HTMLInputElement).focus();
              else if (canReview) setReview(true);
            }}>
              {rule.dimensions.map(key=><Input key={key} label={key+"（mm）"} value={fields[key]} inputMode="decimal"
                readOnly={locked} disabled={busy||discard} onChange={e=>{setFields({...fields,[key]:e.currentTarget.value});changed();}}/>)}
              <Input label={"新面价（元/"+record.unit+"）"} ref={saleInput} value={sale} placeholder="填写面价"
                inputMode="decimal" autoComplete="off" disabled={busy||discard}
                onChange={e=>{setSale(e.currentTarget.value);changed();}}/>
            </div>
            <p>{prior?.old ? (prior.archive?"档案面价 ":"当前规格面价 ")+amount(prior.old) : "当前规格暂无面价"} · 新面价最多四位小数</p>
          </>)}
          {(review || (pasted&&!!result.rows.length)) && <CheckTable result={result} rule={rule}/>}
          {review && <p>只更新价格库的规格面价。自动报价仍按原规则取价，档案价和历史报价保持原值。</p>}
          {review && (pasted ? singleChanged : !!sheet.trim()) && <p className="fp-warn">另一录入方式下的输入不会保存。</p>}
          {!review && inputWarning && result.issue && <p className="fp-warn" role="alert">{result.issue}</p>}
          {notice && <p role="status">{notice}</p>}
          {message && <div className="fp-alert" role="alert"><span>{message}</span>
            {conflict && <Button type="button" size="sm" variant="secondary" disabled={busy||discard} onClick={reread}>
              <RefreshCw size={14} aria-hidden="true"/>{busy?"读取中…":"读取最新"}</Button>}</div>}
        </>}
        {discard ? <footer className="fp-footer">
          <strong role="alert">放弃本次未保存的录入？</strong>
          <Button type="button" size="sm" variant="secondary" ref={keep} onClick={()=>setDiscard(false)}>继续编辑</Button>
          <Button type="button" size="sm" onClick={()=>setOpen(false)}>放弃修改</Button>
        </footer> : <footer className="fp-footer">
          {review ? <>
            <Button type="button" size="sm" variant="secondary" ref={back} disabled={busy} onClick={()=>setReview(false)}>
              <ArrowLeft size={14} aria-hidden="true"/>返回修改</Button>
            <Button type="button" size="sm" disabled={!canReview} onClick={submit}>
              <Check size={14} aria-hidden="true"/>{busy&&!conflict?"保存中…":"确认保存 "+result.entries.length+" 项"}</Button>
          </> : <>
            <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={dismiss}>{mode==="history"?"关闭":"取消"}</Button>
            {mode!=="history" && <Button type="button" size="sm" disabled={!canReview} onClick={()=>setReview(true)}>核对面价</Button>}
          </>}
        </footer>}
      </div>
    </DialogContent>
  </Dialog>;
}
