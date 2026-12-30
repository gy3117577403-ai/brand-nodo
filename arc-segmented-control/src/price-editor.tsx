import { readSeries } from "./series-data";
import { specificationLabel } from "./material-specification";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { ActionButton } from "./arc/action-button/action-button";
import Button from "./arc/button/button";
import { ConfirmMorph, type ConfirmMorphState } from "./arc/confirm-morph/confirm-morph";
import { DatePicker } from "./arc/date-picker/date-picker";
import { Input } from "./arc/input/input";
import { Select } from "./arc/select/select";
import { UnitPrice } from "./price-catalog";
import {
  archivePrice, isModelKind, PriceRequestError, savePrice, type FreightMode, type PriceChange, type PriceKind, type PriceRecord,
} from "./price-library-api";

import { pricing, rateModes, type Pricing } from "./standard-config";
import { sheetDensity, sheetDetails } from "./price-sheet";

type Draft = Omit<PriceChange, "details"> & Omit<Required<PriceChange["details"]>, "density"> & {
  density: string; salesPrice: string; pricing: Pricing; confirmUnit: boolean;
  freightMode: FreightMode; freightUnitKg: string;
};
type Outcome = { saved: PriceRecord } | { archived: string };
type EditIssue = { message: string; field?: "price" | "note" | "density" | "code" | "freightUnitKg" };
type ModelPriceView = { editing: boolean; onEdit: () => void; recent: ReactNode };

const categories = ["冷轧板", "不锈钢板", "镀锌板", "碳钢"];
const finishes = ["平光", "橘纹"];
const bases = ["参考价", "业务价", "试算参考价"];
const freightModes: Record<FreightMode, string> = {
  auto: "随技术工作台", include: "计入 · 指定单重", exempt: "免计", pending: "待确认",
};
const options = (values: string[]) => values.map((value) => ({ value, label: value }));
const dateText = (date: Date) => [
  String(date.getFullYear()).padStart(4, "0"),
  String(date.getMonth() + 1).padStart(2, "0"),
  String(date.getDate()).padStart(2, "0"),
].join("-");

function initialDraft(kind: PriceKind, item?: PriceRecord): Draft {
  const density = item && kind === "sheet" ? sheetDensity(item) : undefined;
  return {
    pricing: item ? pricing(item) : "fixed", confirmUnit: false,
    freightMode: item?.freightMode ?? "auto",
    freightUnitKg: String(item?.freightUnitKg ?? ""),
    name: item?.name ?? "",
    code: item?.code ?? "",
    category: item?.category ?? "",
    specification: item?.specification ?? "",
    supplyCondition: item?.supplyCondition ?? "",
    density: density?.fixed ? density.value : String(item?.density ?? density?.value ?? ""),
    unit: item?.unit ?? "",
    effectiveFrom: item?.effectiveFrom ?? dateText(new Date()),
    salesPrice: item?.salesPrice ?? "",
    price: item?.price ?? "",
    basis: item?.basis ?? (kind === "coating" || kind === "sheet" ? "参考价" : "业务价"),
    note: item?.note ?? "",
  };
}

export function PriceEditor({ kind, item, modelView, onDirty, onBusy, onConflict, onSaved, onArchived, onCancel }: {
  kind: PriceKind;
  item?: PriceRecord;
  modelView?: ModelPriceView;
  onDirty: (dirty: boolean) => void;
  onBusy: (busy: boolean) => void;
  onConflict: () => void;
  onSaved: (row: PriceRecord) => void;
  onArchived?: (id: string) => void;
  onCancel: () => void;
}) {
  const [extras, setExtras]=useState<string[]>([]);
  useEffect(()=>{
    if(kind!=="coating")return;
    let active=true;
    void readSeries().then(book=>{
      if(active)setExtras((book.foundations?.color??[]).filter(c=>c.surcharge).map(c=>"色号附加·"+c.code));
    }).catch(()=>{ /* Standard finishes remain editable while offline. */ });
    return ()=>{active=false;};
  },[kind]);
  const [initial, setInitial] = useState(() => initialDraft(kind, item));
  const [draft, setDraft] = useState(initial);
  const [issue, setIssue] = useState<EditIssue>();
  const [pending, setPending] = useState<"save" | "archive">();
  const [confirmation, setConfirmation] = useState<ConfirmMorphState>("idle");
  const priceInput = useRef<HTMLInputElement>(null);
  const sourceInput = useRef<HTMLInputElement>(null);
  const densityInput = useRef<HTMLInputElement>(null);
  const gradeInput = useRef<HTMLInputElement>(null);
  const massInput = useRef<HTMLInputElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const lastEditing = useRef(false);
  const openedRevision=useRef(item?.revision);
  const sent = useRef(false);
  const feedback = useRef<number>(undefined);
  const model = isModelKind(kind);
  const editing = modelView?.editing ?? true;
  const reduced = useReducedMotion() ?? false;
  const position = reduced ? false : "position";
  const enter = {
    initial: { opacity: 0, y: reduced ? 0 : 4 },
    animate: { opacity: 1, y: 0 },
    transition: { duration: reduced ? .08 : .18, ease: "easeOut" as const },
  };
  const changed = draft !== initial;

  useEffect(() => () => window.clearTimeout(feedback.current), []);

  useLayoutEffect(() => {
    if (!model || lastEditing.current === editing) return;
    lastEditing.current = editing;
    (editing ? priceInput.current : editButton.current)?.focus({ preventScroll: true });
  }, [model, editing]);

  useEffect(() => {
    if (pending || !issue?.field) return;
    ({ note: sourceInput, price: priceInput, density: densityInput, code: gradeInput,
      freightUnitKg: massInput })[issue.field].current?.focus();
  }, [issue, pending]);

  function beginEdit() {
    const beginning = initialDraft(kind, item);
    openedRevision.current=item?.revision;
    setInitial(beginning);
    setDraft(beginning);
    setIssue(undefined);
    modelView?.onEdit();
  }

  function change<K extends keyof Draft>(key: K, value: Draft[K]) {
    const next = { ...draft, [key]: value };
    if (kind === "sheet" && (key === "code" || key === "category")) {
      const density = sheetDensity(next);
      if (density.fixed || !draft.density || draft.density === sheetDensity(draft).value)
        next.density = density.value;
    }
    if (key === "pricing" && (value === "metre") !== (draft.pricing === "metre")) {
      next.price = ""; next.confirmUnit = false;
    }
    if ((key === "specification" && value !== draft.specification) ||
        (key === "pricing" && (value === "metre") !== (draft.pricing === "metre"))) {
      next.salesPrice = "";
      next.freightMode = "auto";
      next.freightUnitKg = "";
    }
    if (key === "freightMode" && value !== "include") next.freightUnitKg = "";
    const dirty = (Object.keys(initial) as (keyof Draft)[]).some((field) => initial[field] !== next[field]);
    setDraft(dirty ? next : initial);
    onDirty(dirty);
    if (!issue?.field || issue.field === key || (issue.field === "freightUnitKg" && next.freightMode !== "include")
        || (kind === "sheet" && (key === "code" || key === "category")))
      setIssue(undefined);
  }

  async function run(action: "save" | "archive", commit: () => Promise<Outcome>) {
    if (sent.current) return;
    setIssue(undefined);
    sent.current = true;
    setPending(action);
    onBusy(true);
    try {
      const outcome = await commit();
      feedback.current = window.setTimeout(() => {
        if ("saved" in outcome) onSaved(outcome.saved);
        else onArchived?.(outcome.archived);
        sent.current = false;
        setPending(undefined);
        onBusy(false);
      }, 620);
    } catch (failure) {
      if (failure instanceof PriceRequestError && failure.status === 409) onConflict();
      const message = failure instanceof Error ? failure.message : "价格档案暂未更新，请重试。";
      const field = message === "请填写取价依据。" ? "note"
        : message.includes("单件重量") ? "freightUnitKg"
        : kind === "sheet" && message.includes("密度") ? "density"
        : kind === "sheet" && message === "请填写不锈钢牌号。" ? "code"
        : message.startsWith("请填写大于零的单价") ? "price" : undefined;
      setIssue({ message, field });
      sent.current = false;
      setPending(undefined);
      onBusy(false);
      throw failure;
    }
  }

  const freightOnly = model && changed && (Object.keys(initial) as (keyof Draft)[])
    .every(key => key === "freightMode" || key === "freightUnitKg" || initial[key] === draft[key]);
  function save() {
    return run("save", async () => {
      const { price, basis, note, salesPrice, density, freightMode, freightUnitKg, ...rest } = draft;
      if(model&&item?.revision!==openedRevision.current)throw new Error("档案已更新，请重新打开后修改。");
      const freight = { freightMode, freightUnitKg: freightMode === "include" ? freightUnitKg.trim() : undefined };
      if (freightOnly) return { saved: await savePrice(kind, { freight }, item) };
      const details = kind === "sheet" ? sheetDetails(draft) : model
        ? { ...rest, ...(salesPrice!==initial.salesPrice&&!item?.costRule?{salesPrice:salesPrice.trim()}:{}), ...freight } : rest;
      if (kind === "coating" || kind === "freight") {
        return { saved: await savePrice(kind, { price: price.trim(), details: { specification: draft.specification } }, item) };
      }
      if (model && switching && (!draft.confirmUnit || !price.trim())) throw new Error("切换单位请重新录价并确认。");
      if (model) {
        const changed=!item?.costRule&&(switching||price!==initial.price);
        return { saved: await savePrice(kind, { ...(changed?{price:price.trim()}:{}), details }, item) };
      }
      if (!note.trim()) throw new Error("请填写取价依据。");
      return { saved: await savePrice(kind, { price: price.trim(), basis, note, details }, item) };
    });
  }

  const field = (key: keyof Omit<Draft, "basis" | "confirmUnit" | "pricing">, label: string, limit: number, decimal = false) =>
    <Input label={label} value={draft[key]} maxLength={limit} autoComplete="off"
      disabled={Boolean(pending)} inputMode={decimal ? "decimal" : undefined}
      ref={key === "price" ? priceInput : key === "note" ? sourceInput :
        key === "density" ? densityInput : key === "code" ? gradeInput : key === "freightUnitKg" ? massInput : undefined}
      readOnly={key === "density" && sheetDensity(draft).fixed}
      error={issue?.field === key ? issue?.message : undefined}
      placeholder={key === "note" ? "供应商报价编号或调价说明" : undefined}
      required={key === "density" || key === "freightUnitKg" || (key === "code" && draft.category === "不锈钢板") ||
        (key === "note" && !freightOnly && Boolean(draft.price.trim() || !model))}
      onChange={(event) => change(key, event.currentTarget.value)} />;
  const choice = (key: "category" | "specification" | "basis", label: string, choices: string[]) =>
    <Select label={label} value={draft[key]} options={options(choices)} placeholder={"请选择" + label}
      disabled={Boolean(pending)} onValueChange={(value) => change(key, value as Draft[typeof key])} />;
  const rateUnit = kind === "sheet" ? "kg" : kind === "coating" ? "㎡" : draft.unit.trim();
  const switching = model && (draft.pricing === "metre") !== (item?.measure === "metre");
  const unit = model ? (draft.pricing === "metre" ? "米" : item?.pieceUnit || (item?.measure === "metre" ? "件" : item?.unit)) : rateUnit;
  const unitLabel = "单价";
  const priceLabel = (kind === "coating" ? "喷涂参考单价" : unitLabel) + (unit ? "（元/" + unit + "）" : "（元）");
  const priceField = field("price", priceLabel, 15, true);
  const date = draft.effectiveFrom ? new Date(draft.effectiveFrom + "T00:00:00") : undefined;
  const terms = <>
    {model && !item?.costRule && <div className="rate-method">
      <label>计价方式<select value={draft.pricing} disabled={!!pending}
        onChange={e=>change("pricing", e.target.value as Pricing)}>
        {Object.entries(rateModes).map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select></label>
      {switching && <label><input type="checkbox" checked={draft.confirmUnit} disabled={!!pending}
        onChange={e=>change("confirmUnit",e.target.checked)}/>已核对新单位与用量</label>}
    </div>}
    {model && <>
      <Select label="运费计重" value={draft.freightMode} disabled={!!pending}
        options={Object.entries(freightModes).map(([value, label]) => ({ value, label }))}
        onValueChange={mode => change("freightMode", mode as FreightMode)} />
      {draft.freightMode === "include" && field("freightUnitKg", "单件重量（kg）", 13, true)}
    </>}
    {!model && kind !== "coating" && kind !== "freight" && <div className="price-editor-basis-fields">
      {choice("basis", "价格性质", bases)}
      {field("note", "取价依据", 240)}
    </div>}
    {issue && !issue.field && <p className="price-error" role="alert">{issue.message}</p>}
    <div className="price-editor-footer">
      {item && kind !== "freight" && onArchived && <ConfirmMorph className="price-delete" label="删除"
        icon={<Trash2 size={14} aria-hidden="true" />} prompt="移出可用价格？"
        confirmLabel="确认删除" cancelLabel="返回" pendingLabel="正在删除" doneLabel="已删除"
        errorLabel="删除失败" retryLabel="重试" disabled={pending === "save"}
        onStateChange={setConfirmation}
        onConfirm={() => run("archive", async () => ({ archived: (await archivePrice(item)).id }))} />}
      <div className="price-form-actions">
        <Button type="button" size="sm" variant="ghost" disabled={Boolean(pending)} onClick={onCancel}>取消</Button>
        <ActionButton className="price-save" type="submit" label="保存" pendingLabel="保存中" successLabel="已保存"
          disabled={pending === "archive" || confirmation === "confirming" || Boolean(item && !changed)}
          onAction={save} />
      </div>
    </div>
  </>;

  return <form className={"price-editor" + (modelView ? " price-editor-model" : "")}
    data-editing={editing || undefined} noValidate onSubmit={(event) => event.preventDefault()}>
    {modelView && item ? <>
      <div className="price-model-price">
        <motion.div key={editing ? "edit-amount" : "amount-" + item.revision} className="price-amount-slot"
          {...enter}>
          {item.costRule ? null : editing ? priceField : !item.priceHidden&&<><span className="price-facts-label">{unitLabel}</span>
            {item.price==null?"—":<UnitPrice item={item}/>}</>}
        </motion.div>
        {!editing && item.editable && <Button ref={editButton} type="button" size="sm" variant="secondary" onClick={beginEdit}>
          <Pencil size={14} aria-hidden="true" />编辑
        </Button>}
      </div>
      {!item.priceHidden && item.facePriceIssue && <p role="status" className="price-review-note">价格待核 · {item.facePriceIssue}</p>}
      {!item.priceHidden && !item.costRule && <div className="price-amount-slot">
        {editing ? field("salesPrice", "面价（元/" + unit + "）", 15, true) : <>
          <span className="price-facts-label">面价</span>
          {item.salesPrice?<UnitPrice item={{ price: item.salesPrice, unit: item.unit }} />:"无"}
        </>}
      </div>}
      <motion.div className="price-model-spec" layout={position}>
        <motion.div key={editing ? "edit-spec" : "spec"} {...enter}>
          {editing ? field("specification", "规格", 240) : <>
            <span className="price-spec-label">{item.previewKind==="post03"||item.previewKind==="post0301"?"档案规格":"规格"}</span><div className="price-spec-value">{specificationLabel(item) || "—"}</div>
          </>}
        </motion.div>
        <div><span className="price-spec-label">模型版次</span>
          <div className="price-spec-value">{item.version ? "V" + String(item.version).padStart(2, "0") : "—"}</div>
        </div>
      </motion.div>
      {!editing && item.selectable && <div className="price-model-spec">
        <span className="price-spec-label">运费计重</span>
        <span>{item.freightMode === "include" && item.freightUnitKg
          ? item.freightUnitKg + " kg/件" : freightModes[item.freightMode ?? "auto"]}</span>
      </div>}
      {editing && <motion.div className="price-inline-terms" {...enter}>{terms}</motion.div>}
      <motion.div className="price-history-slot" layout={position}>{modelView.recent}</motion.div>
    </> : <>
      <div className="price-editor-fields" data-sheet={kind === "sheet" || undefined}>
        {kind === "sheet" && <>
          {choice("category", "板材类别", categories)}
          {field("code", "牌号", 120)}
          {field("density", "密度（g/cm³）", 12, true)}
          {priceField}
        </>}
        {kind === "coating" && choice("specification", "纹理或色号附加费", Array.from(new Set([...finishes,...extras,...(item?.specification?[item.specification]:[])])))}
        {kind === "packaging" && <>
          {field("name", "包装名称", 80)}
          {field("specification", "规格或材质", 160)}
          {field("unit", "计价单位", 16)}
        </>}
        {kind !== "sheet" && priceField}
        {(kind === "packaging" || kind === "sheet") && <DatePicker className="price-field-date"
          aria-label="生效日期" label="生效日期" locale="zh-CN" placeholder="选择日期"
          value={date && !Number.isNaN(date.getTime()) ? date : undefined} disabled={Boolean(pending)}
          onChange={(value) => change("effectiveFrom", value ? dateText(value) : "")} />}
        {kind === "sheet" && field("supplyCondition", "来料状态或镀层", 120)}
      </div>
      {terms}
    </>}
  </form>;
}
