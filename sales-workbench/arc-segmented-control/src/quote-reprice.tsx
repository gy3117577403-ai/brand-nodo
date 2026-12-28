import { cabinetSpecification, discountLabel } from "./quote-presentation";
import { useState } from "react";
import { revisePrices, type QuoteVersion } from "./quote-flow-api";
import { QuoteDetailTabs, type QuoteAccessory, type QuoteDetailLine } from "./quote-detail-tabs";

export function usePriceRevision(approved?: QuoteVersion) {
  const [updated, setUpdated] = useState<QuoteVersion["priceRevision"]>();
  const state = updated ?? approved?.priceRevision;
  const [show, preview] = useState(false);
  const [rates, setRates] = useState<Record<string, string>>({});
  const [shipping, setShipping] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const sheet = state?.sheet;
  const initial = sheet?.productDiscountFactors ?? approved?.productDiscountFactors;
  const original = (key: string) => approved?.productDiscountFactors?.[key] ??
    approved?.discountFactor ?? approved?.priceAudit?.[key]?.factor ?? 1;
  const factors: Record<string, number> = {};
  const texts: Record<string, string> = {};
  const fixed = new Set<string>();
  const freight = shipping ?? ((sheet?.freightCents ?? approved?.freightCents ?? 0) / 100).toFixed(2);
  const freightCents = /^(?:\d{1,10}(?:\.\d{0,2})?|\.\d{1,2})$/.test(freight) ? Math.round(Number(freight) * 100) : NaN;
  let valid = freightCents <= 100000000000;
  let changed = freightCents !== (approved?.freightCents ?? 0);
  let dirty = freightCents !== (sheet?.freightCents ?? approved?.freightCents ?? 0);
  for (const { lineId: key, productKind } of approved?.lines ?? []) {
    const audit = approved?.priceAudit?.[key];
    const fields = approved?.selection?.find(item => item.key === key)?.fields;
    if (audit?.standalone ? !audit.discountable : (fields?.kind ?? productKind) === "accessory" &&
        !(fields && "accessoryDiscountable" in fields && fields.accessoryDiscountable)) fixed.add(key);
    const saved = initial?.[key] ?? original(key);
    const text = texts[key] = rates[key] ?? String(saved);
    const n = factors[key] = text ? Number(text) : NaN;
    valid &&= Number.isFinite(n) && n >= 0 && n <= 1;
    changed ||= n !== original(key);
    dirty ||= n !== saved;
  }
  const needsGeneration = dirty || !!(state?.reason && sheet && sheet.round !== state.round);
  async function act(action: "generate" | "submit") {
    if (!approved || !state || busy || state.pending || (action === "submit" && (!sheet || needsGeneration))) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await revisePrices(approved.id, { action, round: state.round, token: state.token,
        ...(action === "generate" ? { freightCents, factors } : {}) });
      setUpdated(result);
      setShipping(undefined);
      setRates({});
      preview(action === "generate");
    } catch (error) {
      setMessage((error as Error).message);
    } finally { setBusy(false); }
  }
  return { state, sheet, rates, setRates, setShipping, freight, texts, valid, changed, dirty, needsGeneration,
    busy, message, fixed, act, show, preview, reset: () => { setRates({}); setShipping(undefined); setMessage(""); } };
}

export function PriceRevisionCheck({ version, edit, lines, accessories, formatAmount }: {
  version: QuoteVersion; edit: ReturnType<typeof usePriceRevision>; lines: QuoteDetailLine[]; accessories: QuoteAccessory[];
  formatAmount: (n: number) => string;
}) {
  const { state, sheet, busy, needsGeneration, dirty, show } = edit;
  if (!state) return null;
  const money = (n: number) => formatAmount(n / 100);
  const frozen = busy || state.pending;
  const rows = new Map(sheet?.lines.map(row => [row.key, row]));
  const message = edit.message && <p role="alert">{edit.message}</p>;
  return <section className="sel-page arc-workbench-theme quote-reprice" aria-label="新版报价核对" data-stage-focus tabIndex={-1}>
    {state.reason && <p role="status">退回意见　{state.reason}</p>}
    {message}
    {show && sheet && !needsGeneration ? <article className="quote-receipt">
      <header><h2>报价单 · {state.version}</h2><strong>{version.code}　{version.customer}</strong></header>
      <div className="quote-detail-scroll"><table className="quote-detail-table" data-workbench-table-off="">
        <thead><tr>{["产品名称","规格型号（宽×高×深）","数量","单价（不含运费）","分摊运费","含运费总价"].map(c => <th key={c}>{c}</th>)}</tr></thead>
        <tbody>{sheet.lines.map(row => {
          const share = sheet.productFreightCents[row.key] ?? 0;
          return <tr key={row.key}><td>{row.name}</td><td>{cabinetSpecification(row.specification, version.lines.find(item => item.lineId === row.key)?.productKind) || "—"}</td><td>{row.quantity} {row.unit}</td>
            <td>{money(row.unitPriceCents)}</td><td>{money(share)}</td><td>{money(row.amountCents + share)}</td></tr>;
        })}</tbody>
      </table></div>
      <p>项目总运费 {money(sheet.freightCents)}　<strong>合计（含运费） {money(sheet.amountCents)}</strong></p>
      <div className="quote-pricing-actions">
        <button className="button" disabled={busy} onClick={() => edit.preview(false)}>返回调价</button>
        {!state.pending && <button className="button primary" disabled={busy}
          onClick={() => void edit.act("submit")}>确认并提交审核</button>}
      </div>
    </article> : <>
      <div className="quote-receipt">
        <header><label>项目总运费（元）　<input className="quote-line-rate" inputMode="decimal" disabled={frozen}
          value={edit.freight} onChange={e => edit.setShipping(e.target.value.trim().replace("。", "."))} /></label>
          <div className="quote-pricing-actions">
            {dirty && <button type="button" className="button" disabled={frozen} onClick={edit.reset}>撤销修改</button>}
            {sheet && !needsGeneration ? <button type="button" className="button primary" onClick={() => edit.preview(true)}>查看新报价单</button> :
              <button type="button" className="button primary" disabled={frozen || !edit.valid || !edit.changed}
                onClick={() => void edit.act("generate")}>重新生成报价单</button>}
          </div>
        </header>
        <p role="status">{state.pending ? state.version + " 已送审，审核期间不可修改。" : !edit.valid ?
          "请填写非负运费和 0 到 1 之间的折扣系数。" : dirty ?
          "下表金额尚未更新，请重新生成报价单。原版及审批记录保留。" :
          "可修改项目运费和各产品折扣。运费按数量分摊，0.9 表示九折。"}</p>
        {!state.pending && version.lines.some(l => !version.priceAudit?.[l.lineId]) &&
          <small>缺少面价分项的明细按原版单价和原折扣换算。</small>}
      </div>
      <QuoteDetailTabs className="quote-selection-detail-section" formatAmount={formatAmount}
        lines={lines.map(line => {
          const item = rows.get(line.id);
          return { ...line, unitPrice: dirty ? undefined : item ? item.unitPriceCents / 100 : line.unitPrice,
            amount: dirty ? undefined : item ? item.amountCents / 100 : line.amount };
        })}
        productFreightCents={sheet?.productFreightCents ?? version.productFreightCents}
        total={dirty ? undefined : (sheet?.amountCents ?? version.amountCents) / 100}
        accessories={accessories} salesDetail={{ showParts: true, audit: version.priceAudit, costStatus: "未记录", stale: dirty, renderFactor: line =>
          edit.fixed.has(line.id) || state.pending ? discountLabel(edit.texts[line.id]) :
            <div className="quote-factor-value"><input className="quote-line-rate" aria-label={line.name + "折扣系数"} inputMode="decimal"
              disabled={busy} value={edit.texts[line.id]} onChange={e => edit.setRates({ ...edit.rates,
                [line.id]: e.target.value.trim().replace("。", ".") })} /></div> }} />
    </>}
  </section>;
}
