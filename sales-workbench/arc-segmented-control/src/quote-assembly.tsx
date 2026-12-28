import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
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
import { kitEntries, kitFor } from "./quote-kits";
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
  standaloneRequest?: number;
  standaloneTrigger?: HTMLElement;
  onStandaloneConsumed?: () => void;
  onStandaloneReady?: (ready: boolean) => void;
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

type Picker = { initial?: PricePart; independentKey?: string; parent?: { id: string; name: string } };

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

const { leaf } = linkage.innerDoor.codes;
const { code: ring, plate } = linkage.liftingRule;
// Lifting eyes use the supply catalogue's original ID, even when ordered as optional hardware.
export const isAssemblyOption = (item?: PriceRecord) => !item?.supplySource || item.code === ring;
const partTitle = (row: AssemblyRow) => [row.code, row.specification].filter(Boolean).join(" · ");
type AssemblyNode = AssemblyProcess & {
  title: string; selected?: PricePart; linked?: boolean; children: AssemblyNode[];
};

// Presentation only. Matching, saving and costing must retain both original catalogue IDs.
function assemblyList(rows: AssemblyRow[], selected: PricePart[], invalid: Map<string, string>,
  processes: AssemblyProcess[], configured: boolean, optionParents: Record<string, string> = {}) {
  const aliases = new Map<string, string>();
  const installed: AssemblyNode[] = kitEntries(rows).map(entry => {
    const row = { ...entry.first, title: partTitle(entry.first), children: [] };
    if (!entry.kit) return row;
    aliases.set(entry.members[1].id, row.id);
    return { ...row, name: entry.kit.name, unit: "套", linked: false, title: entry.members.map(partTitle).join("\n") };
  });
  const canonical = (id: string) => aliases.get(id) ?? id;
  const nodes: AssemblyNode[] = [
    ...installed,
    ...processes.map(row => ({ ...row, id: "process:" + row.id, children: [],
      title: [row.inner ? "内门" : "外门", row.code].filter(Boolean).join(" · ") })),
    ...selected.map(part => ({ ...part, total: null, selected: part, title: part.code, children: [],
      parentItemId: optionParents[part.id] })),
  ];
  const index = new Map(nodes.filter(node => !node.selected || !invalid.has(node.id)).map(node => [node.id, node]));
  const lockRow = installed.find(row => !row.linked && Object.values(confirmedLocks).some(part => part.code === row.code));
  const parents = new Map<AssemblyNode, AssemblyNode>();
  for (const node of nodes) {
    if (node.selected && invalid.has(node.id)) continue;
    let parent = node.parentItemId ? index.get(canonical(node.parentItemId)) : undefined;
    // Older snapshots only knew optional owners, or had no recorded ownership at all.
    if (!node.parentItemId && !node.selected) {
      const kit = kitFor(node.code);
      if (kit?.id === "rods" && lockRow?.code === confirmedLocks.MS821.code) parent = lockRow;
      if (!configured) {
        const code = kit?.id === "posts" || node.inner ? leaf : node.code === plate ? ring : undefined;
        if (code) parent = nodes.find(item => item.selected && !invalid.has(item.id) && item.code === code);
      }
    }
    if (!parent) continue;
    let ancestor: AssemblyNode | undefined = parent;
    while (ancestor && ancestor !== node) ancestor = parents.get(ancestor);
    if (ancestor) continue;
    parents.set(node, parent);
    parent.children.push(node);
  }
  const roots = nodes.filter(node => !parents.has(node));
  const standards = roots.filter(node => !node.selected);
  const optional = roots.filter(node => node.selected);
  return { standards, optional, lockRow, index, canonical };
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
  }).filter(({ item, name, category }) => [item.code, item.name, name, category, item.specification, kitFor(item.code)?.name]
    .join(" ").toLowerCase().includes(term));
  const current = visible.find(row => row.item.id === id)?.item;
  const fixed = !independent && current?.fixed;
  const showTotal = independent || multipleUnits(quantity);
  const priced = (item: AssemblyItem) => independent ? item.hasSalesPrice : item.hasBusinessPrice;
  function choose(item: AssemblyItem) {
    setError("");
    if (item.id === id) {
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
    if (!rows.length) return [];
    return [{
      id: category,
      title: <span className="assembly-area"><Folder size={16} aria-hidden />{category}
        <small aria-label={rows.length + " 项"}>{rows.length}</small></span>,
      content: <ul className="assembly-options">
        {rows.map(({ item, name }) => <AccessoryOption key={item.id} item={item} name={name}
          selected={item.id === id} disabled={disabled || existing(item)}
          choose={() => choose(item)} preview={setPreview}>
          {existing(item) ? <small>已添加</small> : <span className="assembly-price">
            {priced(item) === false ? "待补价" : !independent && item.price != null && item.basis === "业务价"
              ? amount(item.price) + " / " + item.unit : item.unit}
            {item.id === id && <Check size={15} aria-hidden />}
          </span>}
        </AccessoryOption>)}
      </ul>,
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
  const { fields, selected, disabled, onChange, onStandalone, standaloneRequest,
    standaloneTrigger, onStandaloneConsumed, onStandaloneReady } = props;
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
  const { standards, optional, lockRow, index, canonical } = assemblyList(installed, selected, invalid,
    snapshot?.processes ?? data?.processes ?? [], Boolean(configuration), snapshot?.optionParents ?? data?.optionParents);
  const showTotals = multipleUnits(fields.quantity);
  const amountLabels = showTotals && <div className="assembly-row-labels">每台　/　整单</div>;
  const lockTrigger = useRef<HTMLButtonElement>(null);
  const included = new Set(installed.map(row => row.id));
  // Never copy standard rows into the billable selection, even if a catalogue
  // changes while the user is editing an old draft.
  const separate = new Set(data?.independent);
  const options = data?.ready && directory ? data.options.filter(item =>
    (configuration || isAssemblyOption(directory.get(item.id))) && !included.has(item.id) && !separate.has(item.id)) : [];
  const independentOptions = options.filter(item => item.standalone !== false && !item.parentItemId && !selected.some(p => p.id === item.id));
  const childOf = (item: AssemblyItem, id: string) => item.parentItemId && canonical(item.parentItemId) === id;
  const pickerOptions = choice?.independentKey ? independentOptions : choice?.parent
    ? options.filter(item => childOf(item, choice.parent!.id)) : options;
  const emptyMessage = message || "当前配置暂无已适配的选配件";
  const emptyCatalog = directory && data?.ready && !options.length && !data.independent?.length;
  const [checking, setChecking] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), [props.context.quote, props.context.line, props.revision]);
  const entry = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<HTMLElement>(null);
  const automatic = useRef(props.openInitially);
  const canPick = Boolean(onChange && !disabled && data?.ready && options.length);
  const canSeparate = Boolean(onStandalone && canPick && independentOptions.length && !invalid.size && !checking && !choice);
  const consumed = useRef<number | undefined>(undefined);
  useEffect(() => { onStandaloneReady?.(canSeparate); }, [onStandaloneReady, canSeparate]);
  useEffect(() => {
    if (!standaloneRequest) {
      consumed.current = undefined;
      return;
    }
    if (consumed.current === standaloneRequest) return;
    if (onStandalone && onChange && !error && (loading || !directory)) return;
    consumed.current = standaloneRequest;
    automatic.current = false;
    onStandaloneConsumed?.();
    if (!canSeparate) {
      showQuoteToast({ tone: "info", message: invalid.size ? "请先处理失效的选配件。"
        : error || message || "当前没有可独立添加的附件。" });
      return;
    }
    returnTo.current = standaloneTrigger ?? null;
    setChoice({ independentKey: crypto.randomUUID() });
  }, [standaloneRequest, standaloneTrigger, onStandaloneConsumed, canSeparate, invalid.size, message, error,
    onStandalone, onChange, loading, directory]);
  useEffect(() => {
    if (!automatic.current || !canPick || standaloneRequest) return;
    automatic.current = false;
    setChoice({});
  }, [canPick, standaloneRequest]);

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
      const removed = new Set([previous.id]);
      const removeChildren = (node?: AssemblyNode): void => node?.children.forEach(child => {
        if (child.selected) removed.add(child.id);
        removeChildren(child);
      });
      if (previous.id !== next?.id) removeChildren(index.get(previous.id));
      for (const kind of modelKinds) {
        if (parts[kind]) parts[kind] = parts[kind].filter(item => !removed.has(item.id));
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

  function renderNode(node: AssemblyNode): ReactNode {
    const part = node.selected;
    const live = part && onChange && data?.ready ? data.options.find(item => item.id === part.id) : undefined;
    const current = live ?? part;
    const reason = part && (invalid.get(part.id) || (included.has(part.id) ? "当前柜体已含此标配，请核对并移除。" : ""));
    const parent = node.parentItemId && index.get(canonical(node.parentItemId));
    const canAdd = onChange && !reason && options.some(item => childOf(item, node.id) &&
      !selected.some(chosen => chosen.id === item.id));
    const total = part ? usage(part.perUnit, fields.quantity) : node.total;
    const quantities = <Amounts part={node} total={showTotals ? total : undefined} />;
    const name = <span title={node.title}>{node.name}
      {live?.hasBusinessPrice === false ? <small>待补价</small>
        : current?.price != null && current.basis === "业务价" && <small>{amount(current.price)} / {current.unit}</small>}
    </span>;
    return <li key={node === lockRow ? "door-lock" : node.id} data-invalid={reason ? true : undefined}
      data-actions={canAdd || (part && onChange) ? true : undefined}>
      {node === lockRow && lockControl ? <span className="assembly-door-lock">{name}{lockControl}</span> : name}
      {part && canPick && !reason && live ? <button className="assembly-adjust" type="button" aria-label={"调整" + part.name}
        onClick={event => {
          returnTo.current = event.currentTarget;
          setChoice({ initial: part, parent: parent || undefined });
        }}>{quantities}</button> : quantities}
      {(canAdd || (part && onChange)) && <span className="assembly-actions">
        {canAdd && <Button type="button" variant="ghost" size="sm" disabled={!canPick || checking}
          aria-haspopup="dialog" aria-label={"为" + node.name + "添加附件"} title={"添加" + node.name + "配件"}
          onClick={event => { returnTo.current = event.currentTarget; setChoice({ parent: node }); }}>
          <Plus size={14} aria-hidden />
        </Button>}
        {part && <button type="button" disabled={disabled || checking || loading} className="price-remove"
          aria-label={"移除" + part.name} onClick={() => change(part)}><Trash2 size={14} aria-hidden /></button>}
      </span>}
      {reason && <small role="alert">待处理 · {reason}</small>}
      {node.children.length > 0 && <ul className="assembly-children" aria-label={node.name + "配件"}>
        {node.children.map(renderNode)}
      </ul>}
    </li>;
  }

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
    {error && <div className="assembly-retry">
      <p role="alert">{error}</p><Button type="button" size="sm" variant="ghost" onClick={retry}>重试匹配</Button>
    </div>}
    {standards.length ? <div className="assembly-standard"><Accordion defaultOpen={0} items={[{
      title: <span title={origin}>标配 {standards.length} 项{snapshot && <small>确认时的标配</small>}</span>,
      content: <>
        {lockStatus}
        {amountLabels}
        <ul aria-label="标配清单">{standards.map(renderNode)}</ul>
      </>,
    }]} /></div> : lockStatus}
    {optional.length > 0 && <div className="assembly-selected">
      <div className="assembly-heading">
        <strong>选配 {optional.length} 项</strong>
      </div>
      {amountLabels}
      <ul aria-label="选配清单">{optional.map(renderNode)}</ul>
    </div>}
    {emptyCatalog && <div className="assembly-retry">
      <p role="status" className="assembly-hint">{emptyMessage}</p>
      <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={retry}>重新匹配</Button>
    </div>}
    <Dialog open={Boolean(choice)} onOpenChange={open => { if (!open) cancel(); }}>
      <DialogContent title={choice?.independentKey ? "添加独立附件" : choice?.initial ? "调整附件"
        : choice?.parent ? "为" + choice.parent.name + "添加附件" : "添加附件"}
        className="arc-workbench-theme assembly-picker-dialog"
        aria-describedby={undefined} closeLabel="关闭附件选择"
        onCloseAutoFocus={event => {
          event.preventDefault();
          const button = returnTo.current;
          (button?.isConnected ? button : entry.current)?.focus({ preventScroll: true });
        }}>
        {choice && <AccessoryPicker directory={catalog} options={refreshing ? [] : pickerOptions}
          notice={error || message} refreshing={refreshing}
          independent={Boolean(choice.independentKey)} selected={selected} initial={choice.initial}
          quantity={fields.quantity} disabled={!canPick || checking || Boolean(choice.independentKey && invalid.size)}
          cancel={cancel} refresh={retry}
          save={(item, count) => choice.independentKey ? addSeparate(choice.independentKey, item, count) : change(choice.initial, item, count)} />}
      </DialogContent>
    </Dialog>
  </section>;
}
