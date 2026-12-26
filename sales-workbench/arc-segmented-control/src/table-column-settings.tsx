import { useId, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Check, GripVertical, Plus, Trash2 } from "lucide-react";
import { Button } from "./arc/button/button";
import { Combobox } from "./arc/combobox/combobox";
import "./home-todo-columns.css";

export type CustomColumn<Key extends string> = { id: string; label: string; source?: Key; options: string[] };
export type ColumnSettingsConfig<Key extends string, BuiltIn extends Key = Key> = {
  shown: string[];
  order?: string[];
  removedSystemColumns: BuiltIn[];
  custom: CustomColumn<Key>[];
  values: Record<string, string>;
  widths: Record<string, number>;
};
const normalized = (value: string) => value.normalize("NFKC").replace(/\s+/gu, "").toLowerCase();
const choices = (value: string) => [...new Set(value.split("\n").map(option => option.trim()).filter(Boolean))];
type ColumnField<Key extends string> = { key: Key; label: string; area: string; aliases: readonly string[] };
const fieldLabel = (field: ColumnField<string>) => field.area + " · " + field.label;

export function orderedTableColumnKeys(keys: readonly string[], order?: readonly string[]) {
  const available = new Set(keys);
  return [...new Set([...(Array.isArray(order) ? order : []), ...keys])].filter(key => available.has(key));
}

const columnDragType = "application/x-nodo-table-column";

function ColumnChoice({ children, checked, onChange }: {
  children: ReactNode; checked: boolean; onChange: (checked: boolean) => void;
}) {
  return <label className="home-todo-column-choice">
    <input type="checkbox" checked={checked} onChange={event => onChange(event.target.checked)} />
    <span className="home-todo-column-check" aria-hidden="true"><Check size={12} strokeWidth={2.5} /></span>
    <span>{children}</span>
  </label>;
}

export function TableColumnSettings<Key extends string, BuiltIn extends Key>({
  config, systemColumns, catalog, requireVisibleColumn = false, reorderable = false, onApply, onCancel,
}: {
  config: ColumnSettingsConfig<Key, BuiltIn>;
  systemColumns: readonly (readonly [BuiltIn, string, ...string[]])[];
  catalog: readonly ColumnField<Key>[];
  requireVisibleColumn?: boolean;
  reorderable?: boolean;
  onApply: (config: ColumnSettingsConfig<Key, BuiltIn>) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(config);
  const [name, setName] = useState("");
  const [sourceMode, setSourceMode] = useState<"system" | "manual">("system");
  const [sourceChoice, setSourceChoice] = useState<Key | "" | null>(null);
  const [options, setOptions] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [addError, setAddError] = useState("");
  const [applyError, setApplyError] = useState("");
  const [dropTarget, setDropTarget] = useState<string>();
  const orderTitle = useId();
  const visibleTitle = useId();
  const customTitle = useId();
  const sourceModeName = useId();
  const addTrigger = useRef<HTMLButtonElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const fieldsByKey = new Map(catalog.map(field => [field.key, field]));
  const term = normalized(name);
  const matches = term ? catalog.filter(field => [field.label, ...field.aliases].some(label => normalized(label) === term)) : [];
  const source = sourceMode === "system" ? sourceChoice ?? (matches.length === 1 ? matches[0]!.key : "") : "";
  const matchHint = sourceMode !== "system" || source || !term ? undefined
    : matches.length > 1 ? "匹配到多个系统字段，请按来源选择。" : "可搜索系统字段并手动绑定。";

  const columnLabels = new Map<string, string>([
    ...systemColumns.map(([key, label]) => [key, label] as const),
    ...draft.custom.map(({ id, label }) => [id, label] as const),
  ]);
  const orderableKeys = orderedTableColumnKeys([...columnLabels.keys()], draft.order)
    .filter(key => draft.shown.includes(key));

  function moveColumn(key: string, target: string | undefined) {
    if (!target || key === target || !orderableKeys.includes(key) || !orderableKeys.includes(target)) return;
    setDraft(previous => {
      const order = orderedTableColumnKeys([...columnLabels.keys()], previous.order)
        .filter(key => !previous.removedSystemColumns.some(removed => removed === key));
      const destination = order.indexOf(target);
      order.splice(order.indexOf(key), 1);
      order.splice(destination, 0, key);
      return { ...previous, order };
    });
  }

  function toggle(key: string, shown: boolean) {
    setDraft(previous => ({
      ...previous, shown: shown ? [...new Set([...previous.shown, key])] : previous.shown.filter(item => item !== key),
    }));
  }

  function removeSystemColumn(key: BuiltIn, button: HTMLButtonElement) {
    const card = button.parentElement;
    const neighbor = card?.nextElementSibling ?? card?.previousElementSibling;
    const focusTarget = neighbor?.querySelector<HTMLButtonElement>(".home-todo-column-remove") ?? addTrigger.current ?? nameInput.current;
    focusTarget?.focus({ preventScroll: true });
    setDraft(previous => ({
      ...previous,
      shown: previous.shown.filter(item => item !== key),
      removedSystemColumns: [...previous.removedSystemColumns, key],
    }));
  }

  function closeAdd() {
    setName("");
    setSourceMode("system");
    setSourceChoice(null);
    setOptions("");
    setAddError("");
    setApplyError("");
    setAddOpen(false);
    requestAnimationFrame(() => addTrigger.current?.focus());
  }

  function addColumn() {
    const field = source ? fieldsByKey.get(source) : undefined;
    if (sourceMode === "system" && !field) { setAddError("请选择要绑定的系统字段。"); return; }
    const label = name.trim() || field?.label;
    if (!label) { setAddError("请填写列名称。"); nameInput.current?.focus(); return; }
    const builtIn = systemColumns.find(([, title]) => normalized(title) === normalized(label));
    if (builtIn && builtIn[0] === field?.key) {
      const [key] = builtIn;
      setDraft(previous => ({
        ...previous,
        shown: [...new Set([...previous.shown, key])],
        removedSystemColumns: previous.removedSystemColumns.filter(item => item !== key),
      }));
    } else {
      if (builtIn || draft.custom.some(column => normalized(column.label) === normalized(label))) {
        setAddError("该列名称已存在。");
        return;
      }
      const items = sourceMode === "manual" ? choices(options) : [];
      if (sourceMode === "manual" && !items.length) { setAddError("请至少填写一个可选项。"); return; }
      const id = "custom-" + crypto.getRandomValues(new Uint32Array(2)).join("-");
      const column = { id, label, source: field?.key, options: items };
      setDraft(previous => ({ ...previous, custom: [...previous.custom, column], shown: [...previous.shown, column.id] }));
    }
    closeAdd();
  }

  function apply() {
    if (requireVisibleColumn && !draft.shown.length) { setApplyError("请至少保留一列。"); return; }
    if (addOpen && (name.trim() || source || (sourceMode === "manual" && options.trim()))) {
      setApplyError("请先添加正在编辑的列。");
      return;
    }
    if (draft.custom.some(column => !column.source && !column.options.length)) {
      setApplyError("请补充自定义列的可选项，或删除该列。");
      return;
    }
    const ids = new Set(draft.custom.filter(column => !column.source).map(column => column.id));
    onApply({ ...draft, values: Object.fromEntries(Object.entries(draft.values).filter(([key]) => ids.has(key.split(":")[0]!))) });
  }

  return <div className="home-todo-column-settings">
    <div className="home-todo-column-scroll">
      {reorderable && orderableKeys.length > 1 && <section aria-labelledby={orderTitle}>
        <div className="home-todo-column-section-head">
          <h3 id={orderTitle}>列顺序</h3>
          <span className="home-todo-order-hint">拖动调整顺序</span>
        </div>
        <ol className="home-todo-column-order">
          {orderableKeys.map((key, index) => {
            const label = columnLabels.get(key);
            return <li key={key} data-drop-target={dropTarget === key || undefined}
              onDragOver={event => {
                if (!event.dataTransfer.types.includes(columnDragType)) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                setDropTarget(key);
              }}
              onDrop={event => {
                if (!event.dataTransfer.types.includes(columnDragType)) return;
                event.preventDefault();
                moveColumn(event.dataTransfer.getData(columnDragType), key);
                setDropTarget(undefined);
              }}>
              <span className="home-todo-column-grip" draggable onDragStart={event => {
                event.dataTransfer.setData(columnDragType, key);
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setDragImage(event.currentTarget.parentElement!, 14, 14);
              }} onDragEnd={() => setDropTarget(undefined)}>
                <GripVertical size={15} aria-hidden="true" />
                {label}
              </span>
              <Button size="sm" variant="ghost" aria-label={"前移" + label} title={"前移" + label}
                aria-disabled={index === 0} onClick={() => moveColumn(key, orderableKeys[index - 1])}>
                <ArrowUp size={14} aria-hidden="true" />
              </Button>
              <Button size="sm" variant="ghost" aria-label={"后移" + label} title={"后移" + label}
                aria-disabled={index === orderableKeys.length - 1} onClick={() => moveColumn(key, orderableKeys[index + 1])}>
                <ArrowDown size={14} aria-hidden="true" />
              </Button>
            </li>;
          })}
        </ol>
      </section>}
      <section aria-labelledby={visibleTitle}>
        <div className="home-todo-column-section-head">
          <h3 id={visibleTitle}>显示列</h3>
          <output aria-live="polite">已显示 {draft.shown.length} 列</output>
        </div>
        <div className="home-todo-column-list">
          {systemColumns.filter(([key]) => !draft.removedSystemColumns.includes(key)).map(([key, label]) =>
            <div className="home-todo-system-column" key={key}>
              <ColumnChoice checked={draft.shown.includes(key)} onChange={checked => toggle(key, checked)}>{label}</ColumnChoice>
              <Button size="sm" variant="ghost" className="home-todo-column-remove" aria-label={"删除" + label}
                title={"删除" + label} onClick={event => removeSystemColumn(key, event.currentTarget)}>
                <Trash2 size={14} aria-hidden="true" />
              </Button>
            </div>)}
        </div>
      </section>
      {draft.custom.length > 0 && <section aria-labelledby={customTitle}>
        <div className="home-todo-column-section-head"><h3 id={customTitle}>已添加的列</h3></div>
        <div className="home-todo-custom-columns">
          {draft.custom.map(column => <div key={column.id} className="home-todo-custom-column">
            <ColumnChoice checked={draft.shown.includes(column.id)} onChange={checked => toggle(column.id, checked)}>
              {column.label}
            </ColumnChoice>
            <Button size="sm" variant="ghost" className="home-todo-column-remove" aria-label={"删除" + column.label}
              title={"删除" + column.label} onClick={() => {
                setApplyError("");
                setDraft(previous => ({
                  ...previous, shown: previous.shown.filter(key => key !== column.id),
                  custom: previous.custom.filter(item => item.id !== column.id),
                }));
              }}><Trash2 size={15} aria-hidden="true" /></Button>
            {column.source ? <span className="home-todo-column-source">{
              fieldsByKey.has(column.source) ? fieldLabel(fieldsByKey.get(column.source)!) : "原关联字段"
            }</span>
              : <details>
                <summary>编辑选项</summary>
                <textarea aria-label={column.label + "可选项"} rows={2} maxLength={1600}
                  defaultValue={column.options.join("\n")} onChange={event => {
                    const items = choices(event.target.value);
                    setApplyError("");
                    setDraft(previous => ({ ...previous, custom: previous.custom.map(item =>
                      item.id === column.id ? { ...item, options: items } : item) }));
                  }} />
              </details>}
          </div>)}
        </div>
      </section>}
      {addOpen ? <fieldset className="home-todo-add-column">
        <legend>添加列</legend>
        <div className="home-todo-add-column-fields">
          <label>列名称<input ref={nameInput} autoFocus value={name} maxLength={32} placeholder="输入列名称"
            onChange={event => {
              setName(event.target.value);
              if (sourceChoice === "") setSourceChoice(null);
              setAddError("");
              setApplyError("");
            }} /></label>
          <div className="home-todo-source-mode">
            <span>取值方式</span>
            <div role="radiogroup" aria-label="取值方式">
              <label><input type="radio" name={sourceModeName} checked={sourceMode === "system"}
                onChange={() => { setSourceMode("system"); setAddError(""); setApplyError(""); }} />系统字段</label>
              <label><input type="radio" name={sourceModeName} checked={sourceMode === "manual"}
                onChange={() => { setSourceMode("manual"); setAddError(""); setApplyError(""); }} />自定义选项</label>
            </div>
          </div>
          {sourceMode === "system" ? <div className="home-todo-field-picker">
            <Combobox label="关联字段" options={[...matches, ...catalog.filter(field => !matches.includes(field))].map(field => ({
              value: field.key, label: fieldLabel(field), keywords: [...field.aliases, field.label, field.area + field.label],
            }))} value={source}
              placeholder="搜索字段名称或来源" emptyMessage="没有匹配的系统字段" description={matchHint}
              onValueChange={value => {
                setSourceChoice(value ? fieldsByKey.get(value as Key)?.key ?? "" : "");
                setAddError("");
                setApplyError("");
              }} />
          </div> : <label className="home-todo-add-column-options">可选项
            <textarea value={options} rows={2} maxLength={1600} placeholder="每行一个选项"
              onChange={event => { setOptions(event.target.value); setAddError(""); setApplyError(""); }} />
          </label>}
        </div>
        {addError && <p role="alert">{addError}</p>}
        <div className="home-todo-add-column-actions">
          <Button size="sm" variant="ghost" onClick={closeAdd}>取消添加</Button>
          <Button size="sm" variant="secondary" onClick={addColumn}>添加列</Button>
        </div>
      </fieldset> : <Button ref={addTrigger} size="sm" variant="secondary" className="home-todo-add-trigger"
        onClick={() => setAddOpen(true)}><Plus size={16} aria-hidden="true" />添加列</Button>}
    </div>
    <div className="home-todo-column-actions">
      {applyError && <p role="alert">{applyError}</p>}
      <Button size="sm" variant="secondary" onClick={onCancel}>取消</Button>
      <Button size="sm" variant="primary" onClick={apply}>应用列设置</Button>
    </div>
  </div>;
}
