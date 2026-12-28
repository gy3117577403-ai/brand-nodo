import { useEffect, useRef, useState, type FormEvent } from "react";
import { Check, Folder, Plus, Trash2 } from "lucide-react";
import { TimedLoad } from "./quote-cost-progress";
import { Accordion } from "./arc/accordion/accordion";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { SearchField } from "./arc/search-field/search-field";
import { Input } from "./arc/input/input";
import { materialsChanged } from "./material-management";
import { amount, loadPrices, type PriceRecord, modelKinds, type ModelContext, type PricePart, type QuoteParts } from "./price-library-api";
import { explain, previewQuoteAssembly, type AssemblyItem, type AssemblyPreview, type AssemblyProcess, type AssemblyRow, type DoorLockChoice, type Specs } from "./selection-api";
import linkage from "./ae-linkage.json" with { type: "json" };
import { QuoteDoorLock } from "./quote-door-lock";
import { AccessoryOption, AccessoryPreview, type ModelPreview } from "./quote-accessory-preview";
import { confirmedLocks } from "./door-lock-policy";
import { cabinetCategory, cabinetLabel } from "./selection-mount-material";
import { optionName } from "./cabinet-areas";
import { attachmentCategories, attachmentCategory } from "./attachment-categories";
import type { StandaloneAccessory } from "./quote-materials";
import { showQuoteToast } from "./quote-toast";
import "./quote-assembly.css";

type Props = {
  context: ModelContext;
  fields: Specs;
  revision: number;
  selected: PricePart[];
  disabled: boolean;
  onChange?: (parts: QuoteParts) => void;
  onDoorLock?: (choice: DoorLockChoice) => void;
  onStandalone?: (item: StandaloneAccessory) => Promise<void>;
  onOtherStandalone?: () => void;
  openInitially?: boolean;
};

function missingConfiguration(fields: Specs) {
  const { series, model, frontDoor, width, height, depth, material, thickness, quantity } = fields;
  if (!fields.kind || (!series && !model)) return "请先选择产品系列。";
  if ((series && series !== "AE") || (model && !["AE_SINGLE", "AE_DOUBLE"].includes(model))) {
    return "该系列暂未提供已适配的随柜附件。";
  }
  const need = [];
  if (!(Number(width) > 0)) need.push("宽");
  if (!(Number(height) > 0)) need.push("高");
  if (!(Number(depth) > 0)) need.push("深");
  if (frontDoor === "SINGLE" || (!frontDoor && model === "AE_SINGLE")) need.push("单门开向");
  else if (!model || !frontDoor) need.push("门型");
  if (!cabinetLabel(cabinetCategory(fields)) && (!material || fields.cabinetMaterial !== undefined)) need.push("柜体材质");
  if (!(Number(thickness) > 0)) need.push("箱体料厚");
  if (!(Number(quantity) > 0)) need.push("选型数量");
  return need.length ? "请补充" + need.join("、") + "，系统将自动匹配附件。" : "";
}

type Picker = { initial?: PricePart; independentKey?: string };

function useAssembly({ context, fields, revision, onChange }: Props, picker?: Picker) {
  const { quote, line } = context;
  const hint = onChange ? missingConfiguration(fields) : "";
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<{ key: string; picker?: Picker; data?: AssemblyPreview; error?: string }>();
  // Full configuration goes to the preview service, but edits to unrelated remarks
  // or drawing annotations need not regenerate the same assembly.
  const keyFor = (parts?: QuoteParts, lock = fields.doorLock) => !hint && onChange && quote && line ? JSON.stringify([
    quote, line, revision, fields.kind, fields.series, fields.model, fields.frontDoor, fields.rearDoor,
    fields.doorHinge, fields.width, fields.height, fields.depth, fields.baseHeight, fields.thickness,
    fields.quantity, fields.unit, fields.material, fields.cabinetMaterial, fields.mountMaterial, lock ?? "stock", parts, attempt,
  ]) : "";
  const key = keyFor(fields.catalogParts);
  useEffect(() => {
    if (!key || !quote || !line) return;
    const request = new AbortController();
    // Each opening must recheck technical matches, even if the previous picker was just closed.
    const fresh = response?.key === key && (!picker || response.picker === picker);
    const timer = fresh ? undefined : window.setTimeout(() => {
      void previewQuoteAssembly(quote, line, revision, fields, request.signal).then(
        data => { if (!request.signal.aborted) setResponse({ key, data, picker }); },
        error => { if (!request.signal.aborted) setResponse({ key, error: explain(error), picker }); },
      );
    }, picker ? 0 : 240);
    const refresh = () => setAttempt(n => n + 1);
    window.addEventListener(materialsChanged, refresh);
    return () => {
      window.clearTimeout(timer);
      request.abort();
      window.removeEventListener(materialsChanged, refresh);
    };
  }, [key, picker]);
  const current = response?.key === key ? response : undefined;
  const loading = Boolean(key && !current);
  return { loading, refreshing: Boolean(key && picker && current?.picker !== picker),
    data: current?.data, retry: () => setAttempt(n => n + 1), error: current?.error,
    accept: (parts: QuoteParts | undefined, data: AssemblyPreview, lock?: DoorLockChoice) =>
      setResponse({ key: keyFor(parts, lock), data }),
    message: hint || current?.data?.message || "" };
}

const multipleUnits = (quantity: string) => Number(quantity) >= 2;

const usage = (perUnit: number, quantity: string) => {
  const count = Number(quantity);
  return Number.isInteger(count) && count > 0 ? Math.round(perUnit * count * 1000) / 1000 : "—";
};

function Amounts({ part, total }: { part: Pick<AssemblyProcess, "perUnit" | "unit">; total?: number | string | null }) {
  if (part.perUnit == null) return <span className="assembly-amounts">待取量</span>;
  return <span className="assembly-amounts">
    <span aria-label={total == null ? "用量" : "每台用量"}>{part.perUnit} {part.unit}</span>
    {total != null && <span aria-label="整单用量">{total} {part.unit}</span>}
  </span>;
}

const rods = linkage.followerFamilies.find(family => family.key === "MS821")?.slots.map(slot => slot.code) ?? [];
const { leaf, post03, post0301 } = linkage.innerDoor.codes;
const { code: ring, plate } = linkage.liftingRule;
// Lifting eyes use the supply catalogue's original ID, even when ordered as optional hardware.
export const isAssemblyOption = (item?: PriceRecord) => !item?.supplySource || item.code === ring;
const posts = [post03, post0301];
const partTitle = (row: AssemblyRow) => [row.code, row.specification].filter(Boolean).join(" · ");

// Presentation only. Matching, saving and costing must retain both original catalogue IDs.
function assemblyList(rows: AssemblyRow[], selected: PricePart[], invalid: Map<string, string>,
  processes: AssemblyProcess[], configured: boolean) {
  const entries = rows.map(row => ({ ...row, title: partTitle(row) }));
  function pair(codes: string[], name: string) {
    const parts = entries.filter(row => codes.includes(row.code));
    const [first, second] = parts;
    if (codes.length !== 2 || parts.length !== 2 || first.code === second.code || first.id === second.id ||
        !Number.isInteger(first.perUnit) || first.perUnit < 1 || first.perUnit !== second.perUnit ||
        first.total !== second.total || first.unit !== second.unit || first.parentItemId !== second.parentItemId) return;
    first.name = name;
    first.unit = "套";
    first.linked = false;
    first.title = parts.map(partTitle).join("\n");
    entries.splice(entries.indexOf(second), 1);
  }
  pair(rods, "配套锁杆");
  pair(posts, "内门立柱");

  // A measured seal belongs to the door where it was applied. It is never a pickable price line.
  const measured = processes.map(row => ({ ...row, linked: false, id: "process:" + row.id,
    title: [row.inner ? "内门" : "外门", row.code].filter(Boolean).join(" · ") }));
  const combined = [...entries, ...measured];
  const followers = new Map<string, typeof combined>();
  const standards = combined.filter(row => {
    const legacy = posts.includes(row.code) ? leaf : row.code === plate ? ring : undefined;
    const owner = selected.find(item => !invalid.has(item.id) &&
      (configured ? item.id === row.parentItemId : item.code === legacy));
    if (!owner) return true;
    followers.set(owner.id, [...(followers.get(owner.id) ?? []), row]);
    return false;
  });
  return { standards, followers };
}

// Preview URLs belong to the current quote line only. Save the same part fields in both flows.
function quotePart(item: AssemblyItem, perUnit: number): PricePart {
  const { id, name, unit, specification, measure, code, version, revision, price, basis } = item;
  return { id, name, unit, specification, measure, code, version, revision, price, basis, perUnit, note: "" };
}

type PartDirectory = { parts: Map<string, PriceRecord>; categories: string[] };

function AccessoryPicker({ options, directory, selected, initial, quantity, disabled, independent, save, cancel, refresh, notice, refreshing }: {
  options: AssemblyItem[];
  directory?: PartDirectory;
  selected: PricePart[];
  initial?: PricePart;
  quantity: string;
  independent: boolean;
  disabled: boolean;
  save: (item: AssemblyItem, perUnit: number) => Promise<void>;
  cancel: () => void;
  refresh: () => void;
  notice: string;
  refreshing: boolean;
}) {
  const [filter, setFilter] = useState("");
  const [id, setId] = useState(initial?.id);
  const [preview, setPreview] = useState<ModelPreview>();
  const [count, setCount] = useState(initial ? String(initial.perUnit) : "");
  const [error, setError] = useState("");
  const picked = new Set(selected.map(item => item.id));
  const existing = (item: AssemblyItem) => item.id !== initial?.id && picked.has(item.id);
  const term = filter.trim().toLowerCase();
  const visible = options.map(item => {
    const part = directory?.parts.get(item.id);
    return { item, name: optionName(item), category: (part && attachmentCategory(part)) || "待分类" };
  }).filter(({ item, name, category }) => [item.code, item.name, name, category, item.specification]
    .join(" ").toLowerCase().includes(term));
  const current = visible.find(row => row.item.id === id)?.item;
  const fixed = !independent && current?.fixed;
  const showTotal = independent || multipleUnits(quantity);
  const priced = (item: AssemblyItem) => independent ? item.hasSalesPrice : item.hasBusinessPrice;
  function choose(item: AssemblyItem) {
    setError("");
    if (independent && item.id === id) {
      setId(undefined);
      setCount("");
      return;
    }
    setId(item.id);
    setCount(String(independent ? 1 : item.id === initial?.id ? initial.perUnit : item.perUnit));
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!current || existing(current) || disabled) return;
    const byMetre = !independent && current.measure === "metre";
    const pattern = byMetre ? /^\d+(?:\.\d{1,3})?$/ : /^\d+$/;
    const perUnit = fixed ? current.perUnit : Number(count);
    if (!pattern.test(count) || !(perUnit > 0 && perUnit <= 10000)) {
      setError(byMetre ? "请输入大于 0、不超过 10000 的用量，最多三位小数。" : "请输入 1–10000 的整数。");
      return;
    }
    setError("");
    try { await save(current, perUnit); }
    catch (cause) { setError(explain(cause)); }
  }
  const categories = new Set([...(directory?.categories ?? []), ...visible.map(row => row.category)]);
  const sections = [...categories].flatMap(category => {
    const rows = visible.filter(row => row.category === category);
    if (!rows.length && term) return [];
    return [{
      id: category,
      title: <span className="assembly-area"><Folder size={16} aria-hidden />{category}
        <small aria-label={rows.length + " 项"}>{rows.length}</small></span>,
      content: rows.length ? <ul className="assembly-options">
        {rows.map(({ item, name }) => <AccessoryOption key={item.id} item={item} name={name}
          selected={item.id === id} disabled={disabled || existing(item)}
          choose={() => choose(item)} preview={setPreview}>
          {existing(item) ? <small>已添加</small> : <span className="assembly-price">
            {priced(item) === false ? "待补价" : !independent && item.price != null && item.basis === "业务价"
              ? amount(item.price) + " / " + item.unit : item.unit}
            {item.id === id && <Check size={15} aria-hidden />}
          </span>}
        </AccessoryOption>)}
      </ul> : <small>当前柜体在此分类暂无可选附件。</small>,
    }];
  });
  const openCategory = sections.findIndex(section => visible.some(row =>
    row.category === section.id && (!initial || initial.id === row.item.id)));
  return <>
    <form onSubmit={submit} className="assembly-picker" noValidate>
      <SearchField label="查找附件" value={filter} onValueChange={value => { setFilter(value); setError(""); }}
        placeholder="分类、名称、编码或规格" clearLabel="清空搜索"
        onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} />
      <div className="assembly-areas" data-searching={Boolean(term)} role="group" aria-label="已适配的附件">
        {!options.length ? <div className="assembly-retry">
          <p role={refreshing ? undefined : error ? "alert" : "status"}>{refreshing
            ? <TimedLoad compact label="正在匹配当前柜体" /> : error || notice || "暂无可选附件"}</p>
          {!refreshing && <Button type="button" variant="ghost" size="sm"
            onClick={() => { setError(""); refresh(); }}>重新匹配</Button>}
        </div> : term ? sections.map(section => <section key={section.id}>
          <h3>{section.title}</h3>{section.content}
        </section>) : <Accordion items={sections} defaultOpen={openCategory} />}
        {options.length > 0 && !sections.length && <p role="status">没有匹配的附件。</p>}
      </div>
      {current && <div className="assembly-pick-quantity">
        <Input label={(independent ? "独立数量" : showTotal ? "每台用量" : "用量") + "（" + current.unit + "）"}
          inputMode={!independent && current.measure === "metre" ? "decimal" : "numeric"}
          value={fixed ? String(current.perUnit) : count} disabled={disabled || fixed}
          description={fixed ? "按装配规则确定用量" : undefined}
          onChange={event => { setCount(event.target.value); setError(""); }} />
        <span>{optionName(current)}
          {showTotal && <> · 整单 {Number(count) > 0 ? usage(Number(count), independent ? "1" : quantity) : "—"} {current.unit}</>}
          {priced(current) === false && <small>可保存选型，报价前请先补{independent ? "销售面价" : "业务价"}。</small>}</span>
      </div>}
      {options.length > 0 && error && <p role="alert">{error}</p>}
      <div className="assembly-pick-actions">
        <Button type="button" variant="secondary" size="sm" onClick={cancel}>取消</Button>
        <Button type="submit" size="sm" disabled={disabled || !current || existing(current)}>{independent ? "添加独立附件" : initial ? "保存调整" : "加入选配"}</Button>
      </div>
    </form>
    <AccessoryPreview preview={preview} close={() => setPreview(undefined)} refresh={refresh} />
  </>;
}

// The catalogue classifies billable additions. It does not define the installed BOM.
function useAssemblyDirectory(active: boolean, picker?: Picker) {
  const [directory, setDirectory] = useState<PartDirectory>();
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    Promise.allSettled(modelKinds.map(kind => loadPrices(kind, undefined, controller.signal))).then(results => {
      if (controller.signal.aborted) return;
      const books = results.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
      const records = books.flatMap(book => book.items);
      const folders = books.flatMap(book => book.materialCatalog?.categories ?? []);
      const categories = attachmentCategories(folders, modelKinds,
        records.filter(isAssemblyOption).map(attachmentCategory));
      setDirectory({ parts: new Map(records.map(item => [item.id, item])), categories });
    });
    return () => controller.abort();
  }, [active, picker]);
  return directory;
}

export function usePartDirectory(active: boolean) {
  return useAssemblyDirectory(active)?.parts;
}

export function QuoteAssembly(props: Props) {
  const { fields, selected, disabled, onChange, onStandalone, onOtherStandalone } = props;
  const [choice, setChoice] = useState<Picker>();
  const { data, loading, refreshing, message, retry, error, accept } = useAssembly(props, choice);
  const snapshot = !onChange ? fields.salesAssembly : undefined;
  const lock = data?.doorLock;
  const catalog = useAssemblyDirectory(Boolean(onChange), choice);
  const directory = catalog?.parts;
  const installed = snapshot?.standard ?? (data?.ready ? data.standard : []);
  const invalid = new Map(data?.invalid.map(item => [item.id, item.reason]));
  const configuration = snapshot?.configuration ?? data?.configuration;
  const origin = configuration && `标准配置库 · ${configuration.target} · ${configuration.revision ? "V" + configuration.revision : "默认"}`;
  const { standards, followers } = assemblyList(installed, selected, invalid,
    snapshot?.processes ?? data?.processes ?? [], Boolean(configuration));
  const showTotals = multipleUnits(fields.quantity);
  const amountLabels = showTotals && <div className="assembly-row-labels">每台　/　整单</div>;
  const lockRow = standards.find(row => !row.linked && Object.values(confirmedLocks).some(part => part.code === row.code));
  const lockTrigger = useRef<HTMLButtonElement>(null);
  const included = new Set(installed.map(row => row.id));
  // Never copy standard rows into the billable selection, even if a catalogue
  // changes while the user is editing an old draft.
  const separate = new Set(data?.independent);
  const options = data?.ready && directory ? data.options.filter(item =>
    (configuration || isAssemblyOption(directory.get(item.id))) && !included.has(item.id) && !separate.has(item.id)) : [];
  const independentOptions = options.filter(item => item.standalone !== false && !selected.some(p => p.id === item.id));
  const emptyMessage = message || "当前配置暂无已适配的选配件";
  const emptyCatalog = directory && data?.ready && !options.length && !data.independent?.length;
  const [checking, setChecking] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), [props.context.quote, props.context.line, props.revision]);
  const entry = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<HTMLButtonElement>(null);
  const automatic = useRef(props.openInitially);
  const canPick = Boolean(onChange && !disabled && data?.ready && options.length);
  useEffect(() => {
    if (!automatic.current || !canPick) return;
    automatic.current = false;
    setChoice({});
  }, [canPick]);

  const submitting = useRef(false);
  async function addSeparate(key: string, item: AssemblyItem, count: number) {
    if (submitting.current || disabled || !onStandalone || !independentOptions.includes(item)) return;
    submitting.current = true;
    setChecking(true);
    try {
      const { kind, specification, code, name, unit } = item;
      await onStandalone({ key, name: optionName(item), specification: specification || code || name, unit,
        quantity: String(count), catalogParts: { [kind]: [quotePart(item, 1)] } });
      setChoice(undefined);
      showQuoteToast({ tone: "success", message: "已添加独立附件「" + optionName(item) + "」" });
    } catch (cause) {
      // The technical match may have changed since this dialog opened. Re-read the choices
      // without resubmitting the order or discarding a still-valid quantity.
      retry();
      throw cause;
    } finally {
      submitting.current = false;
      setChecking(false);
    }
  }
  function cancel() {
    if (submitting.current) return;
    pending.current?.abort();
    pending.current = null;
    setChecking(false);
    setChoice(undefined);
  }
  async function change(previous?: PricePart, next?: AssemblyItem, perUnit?: number) {
    if (!onChange || disabled || pending.current) return;
    if (next && (!canPick || !perUnit || included.has(next.id) ||
      selected.some(item => item.id !== previous?.id && item.id === next.id))) return;
    const parts: QuoteParts = { ...fields.catalogParts };
    if (previous) {
      for (const kind of modelKinds) {
        if (parts[kind]) parts[kind] = parts[kind].filter(item => item.id !== previous.id);
      }
    }
    if (next && perUnit) {
      const { quote, line } = props.context;
      if (!quote || !line) return;
      parts[next.kind] = [...(parts[next.kind] ?? []), quotePart(next, perUnit)];
      const controller = new AbortController();
      pending.current = controller;
      setChecking(true);
      try {
        // A part can fit by itself but collide with other picks or exceed its fitted quantity.
        const result = await previewQuoteAssembly(quote, line, props.revision, { ...fields, catalogParts: parts }, controller.signal);
        if (controller.signal.aborted) return;
        const issue = result.invalid.find(row => row.id === next.id || !invalid.has(row.id));
        if (!result.ready || !result.options.some(item => item.id === next.id && item.revision === next.revision)) {
          retry();
          throw new Error(issue?.reason || result.message || "附件适配信息已更新，请重新匹配。");
        }
        if (issue) throw new Error(issue.reason);
        accept(parts, result);
      } finally {
        if (pending.current === controller) {
          pending.current = null;
          setChecking(false);
        }
      }
    }
    onChange(parts);
    setChoice(undefined);
    showQuoteToast({ tone: "success", message: next ? (previous ? "已调整选配" : "已添加选配") + "「" + next.name + "」" :
      "已移除「" + previous?.name + "」" });
  }

  const lockControl = lock && props.onDoorLock && (data.ready || lock.value !== "stock")
    && (!configuration || lock.options.length > 1 || lock.value !== "stock") && <QuoteDoorLock
    context={props.context} revision={props.revision} fields={fields} lock={lock} invalid={invalid}
    trigger={lockTrigger} disabled={disabled || checking || Boolean(choice)}
    onApply={(value, result) => {
      accept(fields.catalogParts, result, value);
      props.onDoorLock?.(value);
    }} />;
  // An omitted lock has no part or quantity. Keep its recovery action out of the bill of materials.
  const lockStatus = !lockRow && (lock && lockControl
    ? <span className="assembly-door-lock">{lock.current}{lockControl}</span>
    : snapshot?.doorLock && !standards.length && <small>门锁 · {snapshot.doorLock.current}</small>);

  if (!onChange && snapshot && !standards.length && !selected.length && !lockStatus) return null;
  return <section aria-label="附件" className="quote-assembly" aria-busy={loading || undefined}>
    <div className="price-material-heading">
      <h3 title={origin}>附件</h3>
      {onChange && <Button ref={entry} size="sm" variant="ghost" type="button" disabled={!canPick}
        title={data?.ready && !options.length ? emptyMessage : undefined}
        onClick={() => { returnTo.current = entry.current; setChoice({}); }}><Plus size={14} aria-hidden />添加附件</Button>}
    </div>
    {!onChange && !snapshot && <p className="assembly-hint">历史选型未记录标配明细。</p>}
    {(loading || message) && !data?.ready && <p className="assembly-hint" role={loading ? undefined : "status"}>
      {loading ? <TimedLoad compact label="正在匹配当前柜体" /> : message}
    </p>}
    {selected.length > 0 && onChange && !loading && !data?.ready &&
      <p className="assembly-hint">原选配已保留，适配情况待核对。</p>}
    {error && <div className="assembly-retry">
      <p role="alert">{error}</p><Button type="button" size="sm" variant="ghost" onClick={retry}>重试匹配</Button>
    </div>}
    {standards.length ? <div className="assembly-standard"><Accordion defaultOpen={lockControl || standards.length <= 4 ? 0 : -1} items={[{
      title: <span title={origin}>标配 {standards.length} 项{snapshot && <small>确认时的标配</small>}</span>,
      content: <>
        {lockStatus}
        {amountLabels}
          <ul aria-label="标配清单">{standards.map(item => {
            const isLock = item === lockRow;
            const name = <span title={item.title}>
              {item.name}{item.linked && <small>联动</small>}
            </span>;
            return <li key={isLock ? "door-lock" : item.id}>
              {isLock && lockControl ? <span className="assembly-door-lock">{name}{lockControl}</span> : name}
              <Amounts part={item} total={showTotals ? item.total : undefined} />
            </li>;
          })}</ul>
      </>,
    }]} /></div> : lockStatus}
    {selected.length > 0 && <div className="assembly-selected">
      <div className="assembly-heading">
        <strong>选配 {selected.length} 项</strong>
      </div>
      {amountLabels}
      <ul aria-label="选配清单">{selected.map(part => {
        const live = onChange && data?.ready ? data.options.find(item => item.id === part.id) : undefined;
        const current = live ?? part;
        const reason = invalid.get(part.id) || (included.has(part.id) ? "当前柜体已含此标配，请核对并移除。" : "");
        const quantities = <Amounts part={part} total={showTotals ? usage(part.perUnit, fields.quantity) : undefined} />;
        return <li key={part.id} data-invalid={reason ? true : undefined}>
          <span title={part.code}>{part.name}
            {live?.hasBusinessPrice === false
              ? <small>待补价</small>
              : current.price != null && current.basis === "业务价" && <small>{amount(current.price)} / {current.unit}</small>}
          </span>
          {canPick && !reason && options.some(item => item.id === part.id) ? <button className="assembly-adjust" type="button" aria-label={"调整" + part.name}
            onClick={event => { returnTo.current = event.currentTarget; setChoice({ initial: part }); }}>{quantities}</button> : quantities}
          {onChange && <button type="button" disabled={disabled} className="price-remove" aria-label={"移除" + part.name}
            onClick={() => change(part)}><Trash2 size={14} aria-hidden /></button>}
          {followers.get(part.id)?.map(item => <div className="assembly-follower" key={item.id}>
            <span title={item.title}>{item.name}</span>
            <Amounts part={item} total={showTotals ? item.total : undefined} />
          </div>)}
          {reason && <small role="alert">待处理 · {reason}</small>}
        </li>;
      })}</ul>
    </div>}
    {(onStandalone || onOtherStandalone) && <div className="assembly-independent">
      <Button type="button" size="sm" variant="ghost"
        disabled={disabled || Boolean(onStandalone && (!canPick || !independentOptions.length || invalid.size))}
        onClick={event => {
          if (onOtherStandalone) return onOtherStandalone();
          returnTo.current = event.currentTarget;
          setChoice({ independentKey: crypto.randomUUID() });
        }}>
        <Plus size={14} aria-hidden />添加独立附件
      </Button>
      {onStandalone && data?.ready && !emptyCatalog && !independentOptions.length && <small>暂无可单独添加的适配件</small>}
    </div>}
    {emptyCatalog && <div className="assembly-retry">
      <p role="status" className="assembly-hint">{emptyMessage}</p>
      <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={retry}>重新匹配</Button>
    </div>}
    <Dialog open={Boolean(choice)} onOpenChange={open => { if (!open) cancel(); }}>
      <DialogContent title={choice?.independentKey ? "添加独立附件" : choice?.initial ? "调整附件" : "添加附件"}
        className="arc-workbench-theme assembly-picker-dialog"
        description={choice?.independentKey ? "按整单数量单独报价。再次点击已选项可取消选择。" :
          "已按当前柜体匹配，按每台用量添加。"} closeLabel="关闭附件选择"
        onCloseAutoFocus={event => {
          event.preventDefault();
          const button = returnTo.current;
          (button?.isConnected ? button : entry.current)?.focus({ preventScroll: true });
        }}>
        {choice && <AccessoryPicker directory={catalog} options={refreshing ? [] : choice.independentKey ? independentOptions : options}
          notice={error || message} refreshing={refreshing}
          independent={Boolean(choice.independentKey)} selected={selected} initial={choice.initial}
          quantity={fields.quantity} disabled={!canPick || checking} cancel={cancel} refresh={retry}
          save={(item, count) => choice.independentKey ? addSeparate(choice.independentKey, item, count) : change(choice.initial, item, count)} />}
      </DialogContent>
    </Dialog>
  </section>;
}
