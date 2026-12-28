import { useRef, useState } from "react";
import { Check, Plus, RotateCcw } from "lucide-react";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Input } from "./arc/input/input";
import { SearchField } from "./arc/search-field/search-field";
import Segments from "./arc/segmented-control/segmented-control";
import { Select } from "./arc/select/select";
import { ModelViewer } from "./price-model-viewer";
import { catalogCover } from "./catalog-preview";
import { assetUrl, type CostBinding, type CostLibrary, type CostRule, type FacePrice, type PriceRecord } from "./price-library-api";
import {
  boundCost, complete, modelPriceRows, evaluateCost, needsMaterial, readDimension, sameDims, selectedRule, specificationLabel, specificationRows, validDimension,
  validSale, type CostResult, type Dimensions,
} from "./material-cost";
import "./material-cost-trial.css";

type Mode = "cost" | "faces";
type Manage = (price?: FacePrice, seed?: { material: string; dims: Dimensions }) => void;
type Props = {
  library?: CostLibrary;
  initial?: CostBinding;
  item?: PriceRecord;
  modelPrices?: ReturnType<typeof modelPriceRows>;
  mode?: Mode;
  close: () => void;
  origin?: HTMLElement | null;
  onManage?: Manage;
};
const popup = "arc-workbench-theme pctrial-popup";
const currency = new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY", maximumFractionDigits: 4 });
const money = (price: string | number) => currency.format(Number(price));
const asText = (dims: Dimensions) => Object.fromEntries(Object.entries(dims).map(([k, v]) => [k, String(v)]));
const normalize = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[×*x\s]/g, "");
const nameOf = (r: CostRule) => [r.group, r.name, r.series].filter(Boolean).join(" · ");

function Preview({ item }: { item: PriceRecord }) {
  const image = item.image2x || item.imageUrl;
  const poster = catalogCover(item) ?? (image ? assetUrl(image) : undefined);
  const [view, setView] = useState(poster ? "image" : "mesh");
  return <aside className="pctrial-preview" aria-label="档案预览">
    {poster && item.meshUrl && <Segments label="预览方式" options={[
      { value: "image", label: "缩略图" }, { value: "mesh", label: "三维模型" },
    ]} value={view} onValueChange={setView} fullWidth />}
    {poster && (view === "image" || !item.meshUrl) ?
      <img className="pctrial-thumbnail" src={poster} alt={item.name + "缩略图"}
        onError={() => { if (item.meshUrl) setView("mesh"); }} /> :
      <ModelViewer key={item.meshUrl ?? item.id} item={item} poster={poster} />}
    <dl>
      <div><dt>物料编码</dt><dd>{item.code || "—"}</dd></div>
      <div><dt>成品规格</dt><dd>{specificationLabel(item) || "—"}</dd></div>
      {item.material && <div><dt>档案材质</dt><dd>{item.material}</dd></div>}
      <div><dt>计价单位</dt><dd>{item.unit || "待核"}</dd></div>
    </dl>
  </aside>;
}

function Summary({ cost, unit, trial }: { cost: CostResult; unit: string; trial: boolean }) {
  return <div className="pctrial-result" role="status" aria-atomic="true">
    <div><span>试算成本{unit && " / " + unit}</span>
      <strong>{cost.total === null ? "—" : money(cost.total)}</strong></div>
    {!trial && <div><span>{cost.face ? "规格面价" : cost.sale ? "档案面价" : "当前面价"}</span>
      <strong>{cost.sale ? money(cost.sale) : cost.faceIssue ? "待核" : "—"}</strong></div>}
    <div><span>参考面价{cost.reference && " / " + cost.reference.unit}</span>
      <strong>{cost.reference ? money(cost.reference.sale) : "—"}</strong></div>
  </div>;
}

function Breakdown({ rule, cost }: { rule: CostRule; cost: CostResult }) {
  const { rate, reference } = cost;
  const sprayed = rule.steps.some(s => s.label === "喷塑面积" && s.expression !== "0");
  return <>
    {rate && <div className="pctrial-rates">
      <span>密度 {rate.density} g/cm³</span><span>材料 {money(rate.price)}/kg</span>
      {sprayed && <span>喷塑 {money(rate.spray)}/㎡</span>}
    </div>}
    <table className="pctrial-formula" data-workbench-table-off="" aria-label="成本明细">
      <thead><tr><th scope="col">项目</th><th scope="col">计算公式</th><th scope="col">结果</th></tr></thead>
      <tbody>{rule.steps.map((step, i) => {
        const value = cost.rows[i]?.result;
        return <tr key={i}><th scope="row">{step.label}</th><td>{step.expression}</td>
          <td>{value === undefined ? "—" : step.unit === "元" ? money(value) : Number(value.toFixed(8)) + " " + step.unit}</td>
        </tr>;
      })}</tbody>
    </table>
    <div className="pctrial-notes">
      <span>公式法报价第 {rule.id} 行 · 各项金额取到分后合计</span>
      {reference && <span>{reference.model} · 快速报价第 {reference.row} 行</span>}
    </div>
  </>;
}

type SpecProps = {
  rows: ReturnType<typeof specificationRows>;
  rule: CostRule;
  dims: Dimensions;
  material: string;
  query: string;
  search: (q: string) => void;
  choose: (dims: Dimensions) => void;
  manage?: Manage;
  trial: boolean;
};
function SpecList({ rows, rule, dims, material, query, search, choose, manage, trial }: SpecProps) {
  const visible = rows.filter(r => normalize([r.model, ...Object.values(r.dims), material].join(" ")).includes(normalize(query)));
  const fields = rule.dimensions.join(" × ");
  return <>
    <div className="pctrial-tools">
      <SearchField label="筛选规格" placeholder="型号、尺寸或材质" value={query} onValueChange={search} clearLabel="清空规格搜索" />
      {manage && <Button size="sm" type="button" onClick={() => manage(undefined,
        complete(rule, dims) ? { material, dims } : undefined)}><Plus size={15} aria-hidden="true" />维护面价</Button>}
    </div>
    <div className="pctrial-specs">
      <div className="pctrial-heading">
        <span>{fields ? fields + "（mm）" : "规格"}</span>
        {!trial && <span>面价</span>}<span>参考面价</span>{manage && <span>维护</span>}
      </div>
      {!visible.length && <p className="pctrial-empty" role="status">{query ? "没有匹配的规格" : "暂无已维护或参考面价"}</p>}
      {visible.map(({ dims: size, cost, model }) => {
        const label = fields ? rule.dimensions.map(k => size[k]).join(" × ") : "成品";
        const active = sameDims(rule, size, dims);
        return <div className="pctrial-spec" key={label}>
          <button type="button" aria-pressed={active} onClick={() => choose(size)}>
            <span className="pctrial-dim">{active && <Check size={15} aria-hidden="true" />}
              <span>{label}<small>{[model, material].filter(Boolean).join(" · ")}</small></span></span>
            {!trial && <span>{cost.sale ? money(cost.sale) : cost.faceIssue ? "待核" : "—"}
              {cost.sale && <small>{cost.face ? "已维护" : "档案"}</small>}</span>}
            <span>{cost.reference ? money(cost.reference.sale) : cost.referenceIssue ? "待核" : "—"}</span>
          </button>
          {manage && <Button type="button" variant="ghost" size="sm" disabled={!!cost.faceIssue || !!cost.reason}
            aria-label={label + (cost.face ? " 编辑面价" : " 新增面价")}
            onClick={() => manage(cost.face, { material, dims: size })}>{cost.face ? "编辑" : "新增"}</Button>}
        </div>;
      })}
    </div>
  </>;
}

function ModelPriceList({ rows }: {rows: ReturnType<typeof modelPriceRows>}) {
  const [query,search]=useState("");
  const visible=rows.filter(({p,spec,material})=>normalize([p.code,p.name,spec,material].join(" ")).includes(normalize(query)));
  return <>
    <div className="pctrial-tools">
      <SearchField label="筛选规格" placeholder="型号、编码或材质" value={query} onValueChange={search} clearLabel="清空规格搜索" />
    </div>
    <div className="pctrial-specs">
      <table className="pctrial-formula" aria-label="各型号面价">
        <thead><tr><th>材质</th><th>规格型号</th><th>物料编码</th><th>面价 / 单位</th></tr></thead>
        <tbody>{visible.map(({p,spec,material,sale,issue})=><tr key={p.id+":"+spec}>
          <td>{material||"—"}</td><td>{spec}</td><td>{p.code}</td>
          <td title={issue}>{validSale(sale)?(issue?"原价 ":"")+money(sale)+" / "+p.unit:issue?"待核对":"待补面价"}</td>
        </tr>)}</tbody>
      </table>
      {!visible.length && <p className="pctrial-empty" role="status">没有匹配的规格</p>}
    </div>
  </>;
}

function Trial({ library, initial, item, rule, mode = "cost", onManage, modelPrices }: Props & { library: CostLibrary; rule: CostRule }) {
  const binding = item ? item.costRule : initial?.rule === rule.id ? initial : undefined;
  const metal = needsMaterial(rule);
  const startMaterial = metal ? binding?.material ?? (item ? "" : library.materials[0]?.code ?? "") : "";
  const startDims = binding?.cabinet ?? (item ? {} : rule.defaults);
  const [material, setMaterial] = useState(startMaterial);
  const [inputs, setInputs] = useState(() => asText(startDims));
  const [tab, setTab] = useState<string>(mode);
  const [query, search] = useState("");
  const dims = Object.fromEntries(rule.dimensions.map(k => [k, readDimension(inputs[k])]));
  const invalid = rule.dimensions.some(k => inputs[k] && !validDimension(dims[k]));
  const pending = item?.facePriceIssue || (item && (!rule.unit || item.unit !== rule.unit) ? "计价单位待核" :
    item && metal && !binding?.material ? "档案材质待核" : "");
  const trial = !item || !!pending;
  const cost = trial ? evaluateCost(library, rule, dims, material) : boundCost(item, library, dims, material);
  const manage = item?.costRuleVersion && !pending && item.costRule?.rule === rule.id && material === startMaterial ?
    onManage : undefined;
  const rows = specificationRows(library, rule, material, item);
  const count = modelPrices?.length || rows.length;
  const guide = invalid ? "尺寸须大于 0 且不超过 100000 mm，最多三位小数" :
    cost.reason || cost.faceIssue || cost.referenceIssue;
  const restore = () => { setInputs(asText(startDims)); setMaterial(startMaterial); search(""); };
  return <>
    <div className="pctrial-row">
      {item && <strong>{nameOf(rule)}</strong>}
      <Button size="sm" type="button" variant="ghost" onClick={restore}>
        <RotateCcw size={14} aria-hidden="true" />{item ? "恢复档案参数" : "恢复示例"}</Button>
    </div>
    {(!modelPrices?.length || tab!=="faces") && <>
    {pending && <p className="pctrial-warn">价格待核 · {pending.replace(/[。，]$/, "")}，仅供试算。</p>}
    {!item && <p className="pctrial-note">{!rule.unit ? "原表单位待核。" : ""}独立试算，未关联档案。仅供参考，不修改库价。</p>}
    <div className="pctrial-fields">
      {metal && <Select label="材质" placeholder="请选择材质" popupClassName={popup} value={material}
        onValueChange={setMaterial} options={library.materials.map(r => ({ value: r.code, label: r.code }))} />}
      {rule.dimensions.map((k, i) => <Input key={k} label={(binding?.cabinet ? "柜体" : "") + k + "（mm）"}
        inputMode="decimal" placeholder="请输入" value={inputs[k] ?? ""} autoComplete="off"
        onChange={e => setInputs({ ...inputs, [k]: e.currentTarget.value })}
        aria-invalid={!!inputs[k] && !validDimension(dims[k])}
        onKeyDown={e => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
          e.preventDefault();
          e.currentTarget.closest(".pctrial-fields")?.querySelectorAll("input")[i + 1]?.focus();
        }} />)}
    </div>
    <Summary cost={cost} unit={rule.unit} trial={trial} />
    {guide && <p className="pctrial-warn" role="status">{guide}</p>}
    </>}
    <Segments label="查看核价依据" value={tab} onValueChange={setTab} options={[
      { value: "cost", label: "成本明细" },
      { value: "faces", label: count ? "多规格面价（" + count + "）" : "多规格面价" },
      ...(modelPrices?.length && (manage || rows.length) ? [{value:"spec",label:"当前档案面价"}] : []),
    ]} />
    <div className="pctrial-panel" data-trial={trial || undefined} data-manage={!!manage || undefined}>
      {tab === "cost" ? <Breakdown rule={rule} cost={cost} /> :
        tab==="faces" && modelPrices?.length ? <ModelPriceList rows={modelPrices}/> :
        <SpecList rows={rows} rule={rule} material={material} dims={dims} choose={size => setInputs(asText(size))}
          query={query} search={search} manage={manage} trial={trial} />}
    </div>
  </>;
}

export function MaterialCostTrial(props: Props) {
  const { item, library, initial, close, origin, mode } = props;
  const [open, setOpen] = useState(true);
  const trigger = useRef(origin ?? (typeof document !== "undefined" && document.activeElement instanceof HTMLElement ?
    document.activeElement : null));
  const [id, setId] = useState(initial?.rule ?? library?.rules[0]?.id);
  const rule = selectedRule(library, item ? item.costRule?.rule : id);
  const [anchor] = useState(() => {
    const rect = trigger.current?.getBoundingClientRect();
    if (!rect?.width) return "center";
    const x = rect.left + rect.width / 2 - window.innerWidth / 2;
    const y = rect.top + rect.height / 2 - window.innerHeight / 2;
    return "calc(50% + " + x + "px) calc(50% + " + y + "px)";
  });
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogContent title={(item ? item.name + " · " : "") + (mode === "faces" ? "多规格面价" : "成本试算")}
      closeLabel="关闭" aria-describedby={undefined} style={{ transformOrigin: anchor }}
      className="arc-workbench-theme price-modal pctrial-dialog"
      onCloseAutoFocus={e => {
        e.preventDefault();
        const target = trigger.current?.isConnected ? trigger.current : document.querySelector<HTMLElement>("#price-library .price-toolbar input");
        target?.focus({ preventScroll: true });
        close();
      }}>
      {item?.priceHidden ? <p>单价不可见</p> : <div className="pctrial-layout" data-preview={!!item || undefined}>
        {item && <Preview item={item} />}
        <section className="pctrial-data" aria-label="成本与面价">
          {!item && !!library?.rules.length && <Select label="物料与适用系列" popupClassName={popup}
            value={String(id)} onValueChange={v => setId(Number(v))}
            options={library.rules.map(r => ({ value: String(r.id), label: nameOf(r) }))} />}
          {rule && library ? <Trial key={JSON.stringify([item?.id, rule.id, item?.costRuleVersion])}
            {...props} library={library} rule={rule} /> :
            props.modelPrices?.length && mode==="faces" ? <ModelPriceList rows={props.modelPrices}/> :
            <div className="pctrial-empty">
              <p>{item?.facePriceIssue || (item ? "公式待匹配" : "暂无可用的试算公式")}</p>
              {item && <Summary cost={boundCost(item, library)} unit={item.unit} trial={false} />}
            </div>}
        </section>
      </div>}
    </DialogContent>
  </Dialog>;
}
