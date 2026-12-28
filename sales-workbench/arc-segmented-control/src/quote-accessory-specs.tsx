import { useEffect, useState } from "react";
import { TimedLoad } from "./quote-cost-progress";
import { Button } from "./arc/button/button";
import { Input } from "./arc/input/input";
import { Select } from "./arc/select/select";
import { Textarea } from "./arc/textarea/textarea";
import { loadPrices, type ModelKind, type PriceRecord } from "./price-library-api";
import type { Specs } from "./selection-api";

type AccessoryPriceRecord = PriceRecord & { kind: ModelKind };
const sourceKinds = ["accessory", "auxiliary"] as const;
const manualOption = { value: "manual", label: "录入已核定的面价" };

export function QuoteAccessorySpecs({ fields, onChange, quoteId, lineId, problem }: {
  problem?: { field: string; message: string } | null;
  fields: Specs; onChange: (fields: Specs) => void; quoteId: string; lineId: string;
}) {
  const [openCatalog, setOpenCatalog] = useState(false);
  const [catalog, setCatalog] = useState<AccessoryPriceRecord[] | null>(null);
  const [error, setError] = useState("");
  const selected = sourceKinds.flatMap(kind => fields.catalogParts?.[kind] ?? [])[0];
  const options = (catalog ?? []).map(item => ({
    value: item.id, label: [item.name, item.specification || item.code].filter(Boolean).join(" · "),
  }));
  if (selected && !options.some(item => item.value === selected.id)) {
    options.unshift({ value: selected.id, label: [selected.name, selected.specification || selected.code].filter(Boolean).join(" · ") });
  }
  useEffect(() => {
    if (fields.accessorySource || !openCatalog || catalog) return;
    const request = new AbortController();
    setError("");
    void Promise.all(sourceKinds.map(kind => loadPrices(kind, { quote: quoteId, line: lineId }, request.signal)))
      .then(groups => setCatalog(groups.flatMap((group, index) => group.items
        .filter(item => item.selectable !== false && item.hasSalesPrice)
        .map(item => ({ ...item, kind: sourceKinds[index] })))))
      .catch(() => { if (!request.signal.aborted) setError("暂时无法读取附件价格库。"); });
    return () => request.abort();
  }, [openCatalog, catalog, quoteId, lineId, fields.accessorySource]);

  function choose(value: string) {
    if (value === "manual") {
      onChange({ ...fields, catalogParts: { accessory: [], auxiliary: [] }, accessoryFacePrice: "" });
      return;
    }
    const record = catalog?.find(item => item.id === value);
    if (!record) return;
    const { id, code, name, unit, measure, specification, version, price, basis, note, revision, kind } = record;
    onChange({ ...fields, model: specification || code || name, unit, accessoryFacePrice: "",
      accessoryCatalogPriced: record.hasSalesPrice,
      catalogParts: { accessory: [], auxiliary: [], [kind]: [{ id, code, name, unit, measure, specification, version, price, basis, note, revision, perUnit: 1 }] },
    });
  }

  return <div className="quote-accessory-fields">
    <div data-spec="model">
      <Input label="规格型号" required value={fields.model} maxLength={200} readOnly={Boolean(selected)}
        aria-invalid={problem?.field === "model"}
        onChange={event => onChange({ ...fields, model: event.target.value })} />
      {problem?.field === "model" && <small className="sel-field-problem" role="alert">{problem.message}</small>}
    </div>
    <div className="quote-accessory-quantity" data-spec="quantity">
      <Input label="数量" required value={fields.quantity} inputMode="numeric"
        onChange={event => onChange({ ...fields, quantity: event.target.value })} />
      <Input label="单位" required value={fields.unit} maxLength={24} readOnly={Boolean(selected)}
        onChange={event => onChange({ ...fields, unit: event.target.value })} />
    </div>
    {problem?.field === "quantity" && <small className="sel-field-problem" role="alert">{problem.message}</small>}
    <Input label="材质" value={fields.material} maxLength={100}
      onChange={event => onChange({ ...fields, material: event.target.value })} />
    <Input label="板厚（mm）" value={fields.thickness} inputMode="decimal"
      onChange={event => onChange({ ...fields, thickness: event.target.value })} />
    <Input label="表面处理" value={fields.finish} maxLength={100}
      onChange={event => onChange({ ...fields, finish: event.target.value })} />
    <Textarea label="加工要求" value={fields.requirements} maxLength={500}
      onChange={event => onChange({ ...fields, requirements: event.target.value })} />
    {fields.accessorySource ? <p role="status">{fields.accessoryCatalogPriced === false
      ? "此适配件待补销售价，可先保存选型。" : "已按原柜体匹配，按独立数量计价。"}</p> : <>
    {openCatalog || selected ? <Select label="面价来源" options={[manualOption, ...options]}
      value={selected?.id ?? "manual"} onValueChange={choose} /> :
      <Button type="button" size="sm" variant="secondary" onClick={() => setOpenCatalog(true)}>从附件价格库选用</Button>}
    {openCatalog && (error ? <p role="alert">{error}</p> : !catalog ? <p><TimedLoad compact label="正在读取附件目录" /></p>
      : !options.length ? <p role="status">目录暂无可选附件，可填写已核定的面价。</p> : null)}
    {selected && <p role="status">{fields.accessoryCatalogPriced === false
      ? "此规格缺少销售价，请更换规格或联系管理员补价。" : "计算报价时自动使用库中销售价。"}</p>}
    {!selected &&
      <Input label="销售单价（元）"
        inputMode="decimal" value={fields.accessoryFacePrice ?? ""}
        onChange={event => onChange({ ...fields, accessoryFacePrice: event.target.value })} />}
    {selected && !openCatalog && <Button type="button" size="sm" variant="secondary" onClick={() => setOpenCatalog(true)}>切换目录规格</Button>}
    </>}
  </div>;
}
