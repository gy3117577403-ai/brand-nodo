import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MaterialBook } from "./quote-material-book";
import type { PriceRecord } from "./price-library-api";
import { supplyPrice, useSupplyRates, validSupplyPrice, type SupplyTarget } from "./quote-supply-rates";
import { errorText } from "./standard-config";
import { ChevronDown } from "lucide-react";
import type { SupplyBreakdown, SupplyCostRow } from "./selection-api";
import { money } from "./quote-material-cost";
import { aeKitPartName, kitEntries, kitAmount } from "./quote-kits";
import "./quote-supply-cost.css";

const pending = (row: SupplyCostRow) => !row.included && (Boolean(row.issue) || row.amount == null);

export function supplyGroups(result?: SupplyBreakdown) {
  const groups = new Map<string, SupplyCostRow[]>();
  for (const row of result?.rows ?? []) {
    const rows = groups.get(row.group);
    if (rows) rows.push(row);
    else groups.set(row.group, [row]);
  }
  return Array.from(groups, ([name, rows]) => {
    // The server owns each line amount. An included part is visible for
    // inspection but contributes neither a second charge nor a missing price.
    const priced = rows.filter((row): row is SupplyCostRow & { amount: number } => !row.included && row.amount != null);
    const cents = priced.reduce((sum, row) => sum + Math.round(row.amount * 100), 0);
    const entries = kitEntries(rows);
    return { name, rows, entries, cost: priced.length ? cents / 100 : null,
      trial: priced.some(row => row.reference), pending: entries.filter(entry =>
        entry.kit ? entry.members.some(pending) : pending(entry.first)).length };
  });
}

export function SupplyItem({ row, usageLabel = "每台用量" }: { row: SupplyCostRow; usageLabel?: string }) {
  const byLength = row.measure === "metre";
  const count = row.quantity == null ? "待核对" : row.quantity + " " + (byLength && /^(米|m)$/.test(row.unit) ? "件" : row.unit);
  const usage = byLength ? row.metres == null ? "待取量" : row.metres + " 米" : count;
  const rate = row.unitPrice != null && !row.included ? row.unitPrice + " 元/" + (byLength ? "米" : row.unit) : "";
  const revision = row.priceRevision ? " · 第 " + row.priceRevision + " 版" : "";
  const priceSource = row.priceSource;
  return <details className="mat-item supply-item">
    <summary>
      <span><strong>{aeKitPartName(row.code,row.name)}</strong>
        {row.specification && <small>{row.specification}</small>}
        {pending(row) && row.issue && row.issue !== "待补公式" && row.issue !== "待补单价" && <small className="supply-issue">{row.issue}</small>}
      </span>
      <span>{usage}</span>
      <span>{rate}</span>
      {row.included ? <strong className="supply-included">已含</strong> : row.amount == null
        ? <strong className="supply-issue">{row.issue?.includes("待补公式") ? "待补公式"
          : /价|未绑定自制件成本公式/.test(row.issue ?? "") ? "待补单价" : "待补"}</strong>
        : <strong>{money(row.amount)}</strong>}
      <ChevronDown size={15} aria-hidden />
    </summary>
    <dl>
      {row.code && <><dt>物料编码</dt><dd>{row.code}</dd></>}
      {row.stockKind && <><dt>附件类型</dt><dd>{row.stockKind === "accessory" ? "自制件" : "采购件"}</dd></>}
      <dt>用量来源</dt><dd>{row.source}</dd>
      {row.companions && <><dt>随件配套</dt><dd>{row.companions}</dd></>}
      {byLength && <>
        {row.paths?.length ? row.paths.map(part=><Fragment key={part.name}>
          <dt>{part.name}轨迹</dt><dd>{part.mm} mm</dd></Fragment>) :
          <><dt>{usageLabel}</dt><dd>{count}</dd>
          {row.lengthMm != null && <><dt>单件长度</dt><dd>{row.lengthMm} mm</dd></>}</>}
        {row.metres != null && <><dt>计价长度</dt><dd>{row.metres} 米</dd></>}</>}
      {row.included && <><dt>计价方式</dt><dd>随组件联动，不单计</dd></>}
      {priceSource && !row.included && <><dt>单价来源</dt><dd>{priceSource}{revision}</dd></>}
      {row.costComponents?.map(part => <Fragment key={part.name}>
        <dt>{part.name}</dt><dd>{part.formula}</dd>
      </Fragment>)}
      {row.formula && (row.amount != null || byLength) && <><dt>计算公式</dt><dd>{row.formula}</dd></>}
      {row.baseAmount != null && (row.sprayAmount != null || row.sprayFormula || row.issue) &&
        <><dt>基础金额</dt><dd>{money(row.baseAmount)}</dd></>}
      {row.sprayFormula && <><dt>喷塑公式</dt><dd>{row.sprayFormula}</dd></>}
      {row.sprayAmount != null && <><dt>喷塑费用</dt><dd>{money(row.sprayAmount)} · 仅计入辅材成本</dd></>}
    </dl>
  </details>;
}

export function SupplyEntries({ entries, usageLabel }: {
  entries: ReturnType<typeof kitEntries<SupplyCostRow>>; usageLabel?: string;
}) {
  return <>{entries.map(entry => {
    if (!entry.kit) return <SupplyItem key={entry.first.key} row={entry.first} usageLabel={usageLabel} />;
    const amount = kitAmount(entry.members);
    const included = entry.members.every(row => row.included);
    return <details key={entry.first.key} className="mat-item mat-kit supply-item">
      <summary>
        <span><strong>{entry.kit.name}</strong></span>
        <span>{entry.quantity} 套</span>
        <span>{amount != null && Number.isInteger(Math.round(amount * 100) / entry.quantity)
          ? Math.round(amount * 100) / entry.quantity / 100 + " 元/套" : ""}</span>
        {included ? <strong className="supply-included">已含</strong> : amount == null
          ? <strong className="supply-issue">{entry.members.some(row => row.issue?.includes("待补公式"))
            ? "待补公式" : "待补单价"}</strong> : <strong>{money(amount)}</strong>}
        <ChevronDown size={15} aria-hidden />
      </summary>
      {entry.members.map(row => <SupplyItem key={row.key} row={row} usageLabel={usageLabel} />)}
    </details>;
  })}</>;
}

type DetailProps = {
  result: SupplyBreakdown;
  groups: ReturnType<typeof supplyGroups>;
  group?: string;
  unit: string;
  purchase?: boolean;
};

export function SupplyDetails({ result, groups, group, unit, purchase }: DetailProps) {
  const visible = group ? groups.filter(item => item.name === group) : groups;
  if (!visible.length) return null;
  const selected = group ? visible[0] : undefined;
  const subtotal = selected ? selected.cost : result.subtotal;
  const total = subtotal == null ? null : Math.round(subtotal * 100) * result.quantity / 100;
  const trial = selected ? selected.trial : result.trial;
  const missing = visible.reduce((sum, item) => sum + item.pending, 0);
  const partial = selected ? missing > 0 : !result.complete;
  const usageLabel = "每" + unit + "用量";
  return <>
    <div className="mat-summary">
      <div aria-live="polite">
        {group}
        {subtotal != null && <>
          {(trial || partial) && <span className="mat-trial">{trial && "试算"}{partial && "小计"}</span>}
          <strong>{money(subtotal)}<small> / {unit}</small></strong>
          {result.quantity > 1 && total != null &&
            <span>{result.quantity} {unit}{partial ? "小计" : "合计"}　{money(total)}</span>}
        </>}
      </div>
      {missing > 0 && <span className="supply-issue">待补 {missing} 项</span>}
    </div>
    <div className="mat-columns" aria-hidden>
      <span>名称 / 规格</span><span>{usageLabel}</span><span>单价</span><span>金额</span>
    </div>
    {visible.map(item => <section key={item.name} className="mat-group">
      {!group && <h3><span>{item.name}</span>{(!purchase || visible.length > 1) && <strong>{money(item.cost)}</strong>}</h3>}
      <SupplyEntries entries={item.entries} usageLabel={usageLabel} />
    </section>)}
  </>;
}

export function unpricedSupplyGroups(result?: SupplyBreakdown) {
  if (!result || result.complete) return [];
  // Filter first so a priced kit member cannot surface in a missing-price group.
  const rows = result.rows.filter(row => pending(row) && row.unitPrice == null && row.amount == null &&
    (!row.issue || /待补单价|缺价|无单价|单价未|未.*单价|未维护.*价格/.test(row.issue)));
  return supplyGroups({ ...result, rows });
}

type MissingProduct = {
  key: string; name: string; model?: string; unit: string; groups: ReturnType<typeof supplyGroups>;
};
type SupplyEntry = MissingProduct["groups"][number]["entries"][number];
type Occurrence = { product: MissingProduct; entry: SupplyEntry; quantity?: number | null };
type MissingPrice = { id: string; uses: Occurrence[] };

// One price may cover several products. Never merge by caption alone. For a
// standard part without a catalogue row, retain the server's exact rule slot.
// This grouping only presents the gaps, never the quantities used in pricing.
export function missingPriceList(products: MissingProduct[]) {
  const index = new Map<string, MissingPrice>();
  const groups = new Map<string, MissingPrice[]>();
  for (const product of products) for (const group of product.groups) for (const entry of group.entries) {
    const row = entry.first;
    const id = JSON.stringify((entry.kit ? entry.members : [row]).map(r => [r.id || r.key, r.code, r.name, r.specification,
      r.measure, r.unit, r.priceRevision, r.stockKind]));
    let gap = index.get(id);
    if (!gap) {
      gap = { id, uses: [] };
      index.set(id, gap);
      if (!groups.has(group.name)) groups.set(group.name, []);
      groups.get(group.name)!.push(gap);
    }
    gap.uses.push({ product, entry, quantity: entry.kit ? entry.quantity : row.measure === "metre" ? row.metres : row.quantity });
  }
  const unit = products[0]?.unit;
  return { products, index, groups: Array.from(groups), count: index.size,
    usage: unit && products.every(p => p.unit === unit) ? "每" + unit + "用量" : "单位用量" };
}
type Editor = { id: string; target: SupplyTarget; keys: string[] };
const supplyUsage = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 10 });
export function MissingSupplyPrices({ open, list, directory, book, close }: {
  open: boolean; list: ReturnType<typeof missingPriceList>; directory?: Map<string, PriceRecord>; book: MaterialBook;
  close: () => void;
}) {
  const { products, index, groups, count, usage } = list;
  const [shown, show] = useState<string>();
  const { targetFor, error, retry } = useSupplyRates(open, directory);
  const [editor, edit] = useState<Editor>();
  const [draft, change] = useState("");
  const [saving, save] = useState(false);
  const writing = useRef(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const [notice, report] = useState("");
  const [issue, fail] = useState("");
  const [checking, check] = useState<string[]>([]);
  const title = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) { edit(undefined); show(undefined); report(""); fail(""); check([]); }
  }, [open]);
  const waiting = checking.filter(key => !book.job(key).material?.data?.supplies);
  const failed = waiting.some(key => {
    const job = book.job(key).material;
    return job?.timing?.state === "failed" || job?.data && !job.timing;
  });
  const single = products.length === 1 && products[0];
  function cancel() {
    if (writing.current) return;
    edit(undefined);
    fail("");
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  const valid = !!editor && validSupplyPrice(editor.target, draft);
  function sharedTarget(gap?: MissingPrice) {
    if (!gap || !targetFor) return;
    const target = targetFor(gap.uses[0]!.entry);
    return target && gap.uses.every(use => targetFor(use.entry) === target) ? target : undefined;
  }
  const currentTarget = editor && sharedTarget(index.get(editor.id));
  const form = useRef<HTMLDivElement>(null);
  const priceInvalid = !!draft && !valid;
  useLayoutEffect(() => {
    if (editor) form.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [editor, priceInvalid, issue, shown]);
  useEffect(() => {
    if (open && editor && !saving && !index.has(editor.id)) {
      edit(undefined);
      report("单价档案已更新，请核对剩余项目。");
    }
  }, [open, editor, saving, index]);
  const changed = editor && (!currentTarget || currentTarget.key !== editor.target.key ||
    JSON.stringify(currentTarget.request("")) !== JSON.stringify(editor.target.request("")));
  async function submit() {
    if (!editor || writing.current || !valid || changed) return;
    writing.current = true;
    save(true); fail("");
    try {
      await supplyPrice(editor.target, draft);
      report(editor.target.name + "单价已保存");
      check(editor.keys);
      editor.keys.forEach(key => book.retry(key, "material"));
      edit(undefined);
      retry();
      requestAnimationFrame(() => title.current?.focus({ preventScroll: true }));
    } catch (e) {
      fail(e instanceof DOMException || e instanceof TypeError ? "单价保存结果未确认，请重新核对。" : errorText(e));
      retry();
    } finally { writing.current = false; save(false); }
  }
  return <Dialog open={open} onOpenChange={next => { if (!next && !writing.current) close(); }}>
    <DialogContent className="arc-workbench-theme sel-dialog qa-missing" closeLabel="关闭"
      title={waiting.length ? "待补辅材单价" : "待补辅材单价 · " + count + " 项"}
      description={single ? [single.name, single.model].filter(Boolean).join(" · ") :
        products.length ? "涉及 " + products.length + " 项产品" : "本批报价"}
      onPointerDownOutside={event => { if (saving || editor && draft) event.preventDefault(); }}
      onEscapeKeyDown={event => { if (editor) { event.preventDefault(); cancel(); } }}>
      <div className="qa-missing-body" tabIndex={-1} ref={title}>
        {error && <div role="alert">{error}<button type="button" onClick={retry}>重新读取</button></div>}
        {notice && <div className="qa-save-result" role="status">{notice}
          {failed ? <>，成本核对失败 <button type="button" onClick={() =>
            waiting.forEach(key => book.retry(key, "material"))}>重新核对</button></> : waiting.length ? "，正在更新成本…" : null}</div>}
        {count > 0 && <div role="table" aria-label="本批待补辅材">
            <div role="row" className="qa-missing-row qa-missing-head">
              {["物料名称", "规格", usage, "状态"].map(label =>
                <span role="columnheader" key={label}>{label}</span>)}
            </div>
            {groups.map(([label, gaps]) => <div key={label} role="rowgroup" aria-label={label}>
              <div role="row" className="qa-missing-group">
                <span role="rowheader" aria-colspan={4}>{label} <small>{gaps.length} 项</small></span>
              </div>
              {gaps.map(gap => {
                const { id, uses } = gap;
                const { entry, quantity } = uses[0]!;
                const row = entry.first;
                const unit = entry.kit ? "套" : row.measure === "metre" ? "米" : row.unit;
                const name = entry.kit?.name ?? aeKitPartName(row.code, row.name);
                const spec = entry.kit?.labels.join("、") || row.specification || row.code || "—";
                const target = sharedTarget(gap);
                const editing = editor?.id === id;
                const same = uses.every(use => use.quantity === quantity && use.product.unit === uses[0]!.product.unit);
                const differentProducts = new Set(uses.map(use => use.product.key));
                return <div role="row" key={id} className="qa-missing-row" data-editing={editing || undefined}>
                  <span role="cell" className="qa-missing-name">{name}
                    {(!single || uses.length > 1) && <button type="button" className="qa-uses"
                      aria-expanded={shown === id} onClick={() => show(shown === id ? undefined : id)}>
                      {differentProducts.size} 项产品<ChevronDown size={13} aria-hidden/></button>}
                  </span>
                  <span role="cell" className="qa-missing-spec">{spec}</span>
                  <span role="cell" className="qa-missing-use">{!same ? "按产品" : quantity == null ? "待核对" :
                    <><b>{supplyUsage.format(quantity)}</b> {unit}</>}</span>
                  <span role="cell" className="qa-missing-state">{target ?
                    <button type="button" aria-expanded={editing} disabled={!!editor && !editing || saving || !!waiting.length}
                      aria-label={"补单价 " + name + " " + spec} onClick={event => {
                        if (editing) { cancel(); return; }
                        const keys = products.filter(p => p.groups.some(g => g.entries.some(e =>
                          targetFor?.(e)?.key === target.key))).map(p => p.key);
                        trigger.current = event.currentTarget;
                        change(""); fail(""); report(""); edit({ id, target, keys });
                      }}>待补单价<ChevronDown size={13} aria-hidden/></button> : <span>待补单价</span>}</span>
                  {shown === id && <div role="cell" aria-colspan={4} className="qa-usage-lines">
                    {uses.map(({ product, entry: item, quantity: qty }) =>
                      <div key={product.key + ":" + item.first.key}>
                        <span>{product.name} <small>{product.model}</small></span>
                        <b>{qty == null ? "待核对" : supplyUsage.format(qty) + " " + unit + "/" + product.unit}</b>
                      </div>)}
                  </div>}
                  {editing && <div ref={form} role="cell" aria-colspan={4} className="qa-missing-edit">
                    <form onSubmit={event => { event.preventDefault(); void submit(); }}>
                      <label>{editor.target.name} <span>{editor.target.spec}</span>
                        <input autoFocus inputMode="decimal" autoComplete="off" placeholder="输入单价"
                          aria-label={name + "单价（元/" + editor.target.unit + "）"} value={draft} maxLength={15}
                          disabled={saving || !!changed} aria-invalid={!!draft && !valid}
                          onChange={e => { change(e.target.value.replace(/[。．]/g, ".")); fail(""); }}/>
                        元/{editor.target.unit}
                      </label>
                      <button type="button" onClick={cancel} disabled={saving}>取消</button>
                      <button type="submit" disabled={!valid || saving || !!changed}>{saving ? "保存中…" : "保存到价格库"}</button>
                    </form>
                    {issue || changed && !saving || draft && !valid ? <div role="alert">{issue || (changed ?
                      "单价档案已变化，请取消后重新核对。" : "单价须大于零，最多" + (editor.target.kit ? "两" : "四") + "位小数。")}</div> : null}
                  </div>}
                </div>;
              })}
            </div>)}
        </div>}
        {!count && !waiting.length && <p role="status">本批辅材单价已补齐</p>}
      </div>
    </DialogContent>
  </Dialog>;
}
