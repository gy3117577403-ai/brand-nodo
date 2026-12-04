import { useEffect, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { ActionButton } from "./arc/action-button/action-button";
import Button from "./arc/button/button";
import { ConfirmMorph, type ConfirmMorphState } from "./arc/confirm-morph/confirm-morph";
import { DatePicker } from "./arc/date-picker/date-picker";
import { Input } from "./arc/input/input";
import { Select } from "./arc/select/select";
import {
  archivePrice, isModelKind, PriceRequestError, savePrice, type PriceChange, type PriceKind, type PriceRecord,
} from "./price-library-api";

type Draft = Omit<PriceChange, "details"> & Required<PriceChange["details"]>;
type Outcome = { saved: PriceRecord } | { archived: string };

const categories = ["冷轧板", "不锈钢板", "镀锌板"];
const finishes = ["平光", "橘纹"];
const bases = ["参考价", "业务价", "试算参考价"];
const options = (values: string[]) => values.map((value) => ({ value, label: value }));
const dateText = (date: Date) => [
  String(date.getFullYear()).padStart(4, "0"),
  String(date.getMonth() + 1).padStart(2, "0"),
  String(date.getDate()).padStart(2, "0"),
].join("-");

function initialDraft(kind: PriceKind, item?: PriceRecord): Draft {
  return {
    name: item?.name ?? "",
    code: item?.code ?? "",
    category: item?.category ?? "",
    specification: item?.specification ?? "",
    supplyCondition: item?.supplyCondition ?? "",
    thicknessMm: item?.thicknessMm ?? "",
    unit: item?.unit ?? "",
    effectiveFrom: item?.effectiveFrom ?? dateText(new Date()),
    price: item?.price ?? "",
    basis: item?.basis ?? (kind === "coating" ? "参考价" : "业务价"),
    note: item?.note ?? "",
  };
}

export function PriceEditor({ kind, item, onDirty, onBusy, onConflict, onSaved, onArchived, onCancel }: {
  kind: PriceKind;
  item?: PriceRecord;
  onDirty: (dirty: boolean) => void;
  onBusy: (busy: boolean) => void;
  onConflict: () => void;
  onSaved: (row: PriceRecord) => void;
  onArchived?: (id: string) => void;
  onCancel: () => void;
}) {
  const [initial] = useState(() => initialDraft(kind, item));
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<"save" | "archive">();
  const [confirmation, setConfirmation] = useState<ConfirmMorphState>("idle");
  const basisDetails = useRef<HTMLDetailsElement>(null);
  const sent = useRef(false);
  const feedback = useRef<number>(undefined);
  const model = isModelKind(kind);
  const changed = draft !== initial;

  useEffect(() => () => window.clearTimeout(feedback.current), []);

  function change<K extends keyof Draft>(key: K, value: Draft[K]) {
    const next = { ...draft, [key]: value };
    const dirty = (Object.keys(initial) as (keyof Draft)[]).some((field) => initial[field] !== next[field]);
    setDraft(dirty ? next : initial);
    onDirty(dirty);
    setError("");
  }

  async function run(action: "save" | "archive", commit: () => Promise<Outcome>) {
    if (sent.current) return;
    setError("");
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
      setError(failure instanceof Error ? failure.message : "价格档案暂未更新，请重试。");
      sent.current = false;
      setPending(undefined);
      onBusy(false);
      throw failure;
    }
  }

  function save() {
    return run("save", async () => {
      const { price, basis, note, ...details } = draft;
      if ((price.trim() || !model) && !note.trim()) {
        if (basisDetails.current) basisDetails.current.open = true;
        throw new Error("请填写取价依据。");
      }
      return { saved: await savePrice(kind, { price: price.trim(), basis, note, details }, item) };
    });
  }

  const field = (key: keyof Omit<Draft, "basis">, label: string, limit: number, decimal = false) =>
    <Input label={label} value={draft[key]} maxLength={limit} autoComplete="off"
      disabled={Boolean(pending)} inputMode={decimal ? "decimal" : undefined}
      onChange={(event) => change(key, event.currentTarget.value)} />;
  const choice = (key: "category" | "specification" | "basis", label: string, choices: string[]) =>
    <Select label={label} value={draft[key]} options={options(choices)} placeholder={"请选择" + label}
      disabled={Boolean(pending)} onValueChange={(value) => change(key, value as Draft[typeof key])} />;
  const rateUnit = kind === "sheet" ? "kg" : kind === "coating" ? "㎡" : draft.unit.trim();
  const unit = model ? item?.unit : rateUnit;
  const priceLabel = (kind === "coating" ? "原料单价" : "单价") + (unit ? "（元/" + unit + "）" : "（元）");
  const date = draft.effectiveFrom ? new Date(draft.effectiveFrom + "T00:00:00") : undefined;

  return <form className="price-editor" noValidate onSubmit={(event) => event.preventDefault()}>
    <div className="price-editor-fields" data-model={model || undefined}>
      {model && field("specification", "规格", 240)}
      {kind === "sheet" && <>
        {choice("category", "板材类别", categories)}
        {field("code", "牌号", 120)}
        {field("supplyCondition", "来料状态或镀层", 120)}
        {field("thicknessMm", "板厚（mm）", 12, true)}
      </>}
      {kind === "coating" && <>
        {field("code", "色号", 40)}
        {field("name", "颜色名称", 60)}
        {choice("specification", "纹理", finishes)}
      </>}
      {kind === "packaging" && <>
        {field("name", "包装名称", 80)}
        {field("specification", "规格或材质", 160)}
        {field("unit", "计价单位", 16)}
      </>}
      {field("price", priceLabel, 15, true)}
      {(kind === "coating" || kind === "packaging") && <DatePicker className="price-field-date"
        aria-label="生效日期" label="生效日期" locale="zh-CN" placeholder="选择日期"
        value={date && !Number.isNaN(date.getTime()) ? date : undefined} disabled={Boolean(pending)}
        onChange={(value) => change("effectiveFrom", value ? dateText(value) : "")} />}
    </div>
    <details ref={basisDetails} className="price-editor-basis">
      <summary>价格依据</summary>
      <div className="price-editor-basis-fields">
        {choice("basis", "价格性质", kind === "coating" ? bases.slice(0, 2) : bases)}
        {field("note", "取价依据", 240)}
      </div>
    </details>
    {error && <p className="price-error" role="alert">{error}</p>}
    <div className="price-editor-footer">
      {item && onArchived && <ConfirmMorph className="price-delete" label="删除"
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
  </form>;
}
