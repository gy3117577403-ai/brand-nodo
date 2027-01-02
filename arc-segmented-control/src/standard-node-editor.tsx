import { useMemo, useState } from "react";
import { Copy, Plus, Settings2, Trash2, X } from "lucide-react";
import Button from "./arc/button/button";
import { Checkbox } from "./arc/checkbox/checkbox";
import { Combobox } from "./arc/combobox/combobox";
import { Dialog, DialogContent, DialogTrigger } from "./arc/dialog/dialog";
import { Input } from "./arc/input/input";
import { Select } from "./arc/select/select";
import type { Condition, ConfigItem, ConfigNode, ConfigRule, Quantity } from "./standard-api";
import profile from "./ae-linkage.json" with {type:"json"};
import { aeKitPartName } from "./ae-kits";
import {Tiers} from "./assembly-rule-tiers";
import {names as modes,byId,describeRule,tierAxis} from "./assembly-rule-text";
import "./standard-node-editor.css";

type Props = {
  hit?:number;
  material:string;
  tryMaterial:(value:string)=>void;
  node: ConfigNode;
  nodes: ConfigNode[];
  items: ConfigItem[];
  onChange: (node: ConfigNode) => void;
  readOnly: boolean;
};
const quantities = { fixed: "固定数量", door: "按门数", follow: "随上级数量", length: "按实际长度", model: "技术模型用量" };
const fields: Record<string, string> = {
  width: "柜体宽度", height: "柜体高度", depth: "柜体深度", thickness: "板厚",
  doorWidth: "门板宽度", doorHeight: "门板高度", doors: "门板数量",
  material: "柜体材质", door: "门型", hinge: "铰链方向", has: "已选配置", parentCode: "上级物料",
};
const enums: Record<string, Record<string, string>> = {
  material: { steel: "普钢", stainless: "不锈钢", galvanized: "镀锌板" },
  door: { single: "单门", double: "双门" },
  hinge: { left: "左侧", right: "右侧", both: "两侧" },
};
const numbers: Record<string, string> = { "<": "＜", "<=": "≤", "=": "＝", ">=": "≥", ">": "＞" };
const categories = { "=": "等于", "!=": "不等于" };
const choices = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ value, label }));
const draftRule = (itemId: string, qty: Quantity): ConfigRule => ({
  groups: [[{ field: "height", op: ">=", value: "" }]], itemId, qty,
});
const replaceAt = <T,>(rows: T[], index: number, value: T) => rows.map((row, i) => i === index ? value : row);
const removeAt = <T,>(rows: T[], index: number) => rows.filter((_, i) => i !== index);

function MaterialFields({ target, update, items, node, readOnly }: Pick<Props, "items" | "node" | "readOnly"> & {
  target: Pick<ConfigRule, "itemId" | "qty">;
  update: (next: Partial<Pick<ConfigRule, "itemId" | "qty">>) => void;
}) {
  const { itemId, qty } = target;
  const item = items.find(part => part.id === itemId);
  const options = useMemo(() => items.map(part => ({
    value: part.id, label: [...new Set([part.section, part.name, part.specification, part.code].filter(Boolean))].join(" · "),
  })), [items]);
  return <>
    <div className="snde-item">
      <Combobox label="关联物料" placeholder="搜索结构分类、名称、规格或编码" emptyMessage="无匹配物料"
        disabled={readOnly} value={itemId} options={options} onValueChange={id => {
          const process=items.find(p=>p.id===id)?.kind==="process";
          update({itemId:id,...(process?{qty:{type:"length" as const,value:1}}:
            item?.kind==="process"?{qty:{type:"fixed" as const,value:1}}:{})});
        }} />
      {itemId && !item && <small role="alert">原物料不可用，请重新选择</small>}
      {item && !item.priced && <small>{item.kind==="accessory"?"请核对成本公式":"待补单价"}</small>}
      {item?.parts && <details>
        <summary>套件组成 · {item.parts.length} 件</summary>
        {item.parts.map(part => <div key={part.id}><small title={part.code}>{aeKitPartName(part.code,part.name)}</small></div>)}
      </details>}
    </div>
    {item?.kind==="process"?<div className="snde-qty"><span>每米单价 × 实际米数</span></div>:<div className="snde-qty">
      <Select label="数量来源" value={qty.type} disabled={readOnly} popupClassName="arc-workbench-theme"
        options={choices(quantities).map(o => ({ ...o, disabled:
          o.value === "follow" && !node.parent || o.value === "length" && item?.measure === "piece" }))}
        onValueChange={type => update({ qty: { type: type as Quantity["type"], value: 1 } })} />
      <Input type="number" label={qty.type === "fixed" ? "数量" : "倍数"} disabled={readOnly}
        step={item?.measure === "piece" ? 1 : "any"} min={item?.measure === "piece" ? 1 : .001}
        max="10000" value={qty.value || ""}
        error={qty.value < .001 || qty.value > 10000 ? "请核对用量" :
          item?.measure === "piece" && !Number.isInteger(qty.value) ? "请填整数" : undefined}
        onChange={e => update({ qty: { ...qty, value: Number(e.target.value) } })} />
    </div>}
  </>;
}

function Conditions({ groups, update, labels, readOnly }: {
  groups: Condition[][];
  update: (next: Condition[][]) => void;
  labels: Record<string, Record<string, string>>;
  readOnly: boolean;
}) {
  return <>
    {groups.map((group, i) => {
      const setGroup = (next: Condition[]) => update(next.length ? replaceAt(groups, i, next) : removeAt(groups, i));
      return <div key={i} className="snde-group">
        {group.map((test, j) => {
          const set = (next: Condition) => setGroup(replaceAt(group, j, next));
          const options = labels[test.field];
          return <div className="snde-test" key={j}>
            <span>{j ? "且" : i ? "或" : "当"}</span>
            <Select label="条件字段" hideLabel value={test.field} disabled={readOnly} popupClassName="arc-workbench-theme"
              options={choices(fields).map(o => ({ ...o, disabled: !!labels[o.value] && !Object.keys(labels[o.value]).length }))}
              onValueChange={field => {
                const values = labels[field];
                set({ field, op: values ? "=" : ">=", value: values ? Object.keys(values)[0] : "" });
              }} />
            <Select label="比较方式" hideLabel value={test.op} disabled={readOnly} popupClassName="arc-workbench-theme"
              options={choices(options ? categories : numbers)} onValueChange={op => set({ ...test, op })} />
            {options ? <Select label="条件值" hideLabel value={String(test.value)} options={choices(options)}
              popupClassName="arc-workbench-theme"
              placeholder="选择条件值" disabled={readOnly} onValueChange={value => set({ ...test, value })} />
              : <label className="snde-value">
                <input type="number" aria-label="条件数值" step="any" min="0" value={test.value} disabled={readOnly}
                  onChange={e => set({ ...test, value: e.target.value === "" ? "" : Number(e.target.value) })} />
                {test.field === "doors" ? "扇" : "mm"}
              </label>}
            <Button size="sm" variant="ghost" aria-label="移除条件" disabled={readOnly || groups.length === 1 && group.length === 1}
              onClick={() => setGroup(removeAt(group, j))}><X size={15} /></Button>
          </div>;
        })}
        {!readOnly && <Button size="sm" variant="ghost" disabled={group.length >= 12} onClick={() =>
          setGroup([...group, { field: "height", op: "<=", value: "" }])}><Plus size={14} />添加条件</Button>}
      </div>;
    })}
    {!readOnly && <Button size="sm" variant="ghost" disabled={groups.length >= 10} onClick={() =>
      update([...groups, [{ field: "height", op: ">=", value: "" }]])}><Plus size={14} />添加条件组（或）</Button>}
  </>;
}

function RuleDialog({ node, nodes, items, onChange, readOnly }: Props) {
  const [open, setOpen] = useState(false);
  const [rules, setRules] = useState(node.rules);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState("");
  const [discard, setDiscard] = useState(false);
  const labels = useMemo<Record<string, Record<string, string>>>(() => {
    const names = new Map(nodes.map(n => [n.id, n.name]));
    const related = nodes.filter(n => n.id !== node.id && n.mode !== "group");
    const has = Object.fromEntries(related.map(n => [n.id, [names.get(n.parent), n.name].filter(Boolean).join(" / ")]));
    const parent = nodes.find(n => n.id === node.parent);
    const ids = new Set(parent?.rules.length ? parent.rules.map(r => r.itemId) : [parent?.itemId]);
    const parentCode = Object.fromEntries(items.filter(i => ids.has(i.id) && i.code).map(i => [i.code, i.name]));
    return { ...enums, has, parentCode };
  }, [nodes, node.id, node.parent, items]);
  const rule = rules[index];
  function edit(next: ConfigRule[], at = index) {
    setRules(next);
    setIndex(Math.min(at, next.length - 1));
    setDiscard(false);
    setError("");
  }
  function close() {
    if (JSON.stringify(rules) === JSON.stringify(node.rules)) setOpen(false);
    else setDiscard(true);
  }
  function apply() {
    for (const [i, r] of rules.entries()) {
      const item = items.find(part => part.id === r.itemId);
      const missing = !item ? "请选择关联物料" : !(r.qty.value >= .001 && r.qty.value <= 10000) ? "请检查数量" :
        item.measure === "piece" && !Number.isInteger(r.qty.value) ? "计件用量应为整数" :
        item.measure === "piece" && r.qty.type === "length" ? "按长度需选择按米计价的物料" :
        r.groups.some(g => g.some(c => c.value === "" || typeof c.value === "number" && c.value < 0)) ? "请补全条件" : "";
      if (missing) { setIndex(i); setError(missing); return; }
    }
    onChange({ ...node, rules });
    setOpen(false);
  }
  return <Dialog open={open} onOpenChange={next => {
    if (next) { edit(node.rules.length ? node.rules : [draftRule(node.itemId, node.qty)], 0); setOpen(true); }
    else close();
  }}>
    <DialogTrigger asChild>
      <Button variant="secondary"><Settings2 size={15} />{readOnly ? "查看全部条件" : "高级条件"}（{node.rules.length}）</Button>
    </DialogTrigger>
    <DialogContent className="arc-workbench-theme snde-dialog" title="高级条件" description={node.name} closeLabel="关闭"
      onEscapeKeyDown={e => {
        if (e.target instanceof HTMLInputElement && e.target.getAttribute("aria-expanded") === "true") e.preventDefault();
      }}>
      <div className="snde-work">
        <aside className="snde-rules" aria-label="搭配规则">
          {rules.map((r, i) => {
            const item = items.find(part => part.id === r.itemId);
            const summary = r.groups.map(group => group.map(c => {
              const value = labels[c.field] ? labels[c.field][c.value] || "待选择" : c.value === "" ? "待填写" : c.value;
              return fields[c.field] + (c.op === "!=" ? "≠" : numbers[c.op]) + value;
            }).join(" 且 ")).join(" 或 ");
            return <button key={i} title={summary} type="button" aria-pressed={index === i}
              onClick={() => edit(rules, i)}><strong>{i + 1}. {item?.name || "待选物料"}</strong>
              <small>{summary}</small></button>;
          })}
          {!readOnly && <Button variant="secondary" size="sm" disabled={rules.length >= 50}
            onClick={() => edit([...rules, draftRule(rule.itemId, rule.qty)], rules.length)}><Plus size={14} />添加规则</Button>}
        </aside>
        {rule && <section className="snde-branch" key={index}>
          <div className="snde-row">
            <strong>规则 {index + 1}</strong>
            {!readOnly && <>
              <Button size="sm" variant="ghost" disabled={rules.length >= 50}
                onClick={() => edit([...rules, rule], rules.length)}><Copy size={14} />复制</Button>
              <Button size="sm" variant="ghost" disabled={rules.length === 1}
                onClick={() => edit(removeAt(rules, index))}><Trash2 size={14} />移除</Button>
            </>}
          </div>
          <MaterialFields {...{ node, readOnly, items }} target={rule}
            update={delta => edit(replaceAt(rules, index, { ...rule, ...delta }))} />
          <Conditions groups={rule.groups} labels={labels} readOnly={readOnly}
            update={groups => edit(replaceAt(rules, index, { ...rule, groups }))} />
        </section>}
      </div>
      <div className="snde-actions">
        {discard ? <>
          <span role="alert">放弃未应用的规则修改？</span>
          <Button variant="secondary" size="sm" onClick={() => setDiscard(false)}>继续编辑</Button>
          <Button variant="danger" size="sm" onClick={() => setOpen(false)}>放弃修改</Button>
        </> : <>
          {error && <span role="alert">{error}</span>}
          <Button variant="secondary" size="sm" onClick={close}>{readOnly ? "关闭" : "取消"}</Button>
          {!readOnly && <Button size="sm" onClick={apply}>应用规则</Button>}
        </>}
      </div>
    </DialogContent>
  </Dialog>;
}

export function StandardNodeEditor(props: Props) {
  const { node, nodes, items, onChange, readOnly } = props;
  const [pending, setPending] = useState<ConfigNode>();
  const update = (delta: Partial<ConfigNode>) => {
    setPending(undefined);
    onChange({ ...node, ...delta });
  };
  function setMode(mode: ConfigNode["mode"], withRules: boolean) {
    const first = node.rules[0];
    const itemId = first?.itemId || node.itemId;
    const qty = first?.qty || node.qty;
    const next = { ...node, mode, itemId: mode === "group" || withRules ? "" : itemId, qty,
      replaceable: mode !== "group" && node.replaceable,
      rules: withRules ? first ? node.rules : [draftRule(itemId, qty)] : [] };
    if (first && !withRules) setPending(next);
    else update(next);
  }
  const position = items.find(item => item.id === node.itemId && item.kind === "inner");
  if (position) {
    const auto = position.id === "inner:hinges" && profile.innerDoor.postRule.panel.defaultHinges;
    return <section className="snde-editor" aria-label="内门选配位置">
      <div className="snde-row"><h3>{position.name}</h3>
        <Checkbox label="启用" disabled={readOnly} checked={node.enabled} onCheckedChange={enabled => update({enabled: !!enabled})} />
      </div>
      <span>{auto ? "随内门板默认选中，可取消" :
        position.id === "inner:strip" ? "选配时自动带入弯角件" : "随内门板选配"}</span>
    </section>;
  }
  const singleKit=items.find(i=>i.kind==="kit"&&(node.itemId===i.id||node.rules.length===1&&node.rules[0].itemId===i.id));
  const parent = nodes.find(n => n.id === node.parent);
  const onInner = items.some(item => item.id === parent?.itemId && item.code === profile.innerDoor.codes.leaf);
  const positions = new Set(items.filter(i => i.kind === "inner").map(i => i.id));
  const available = items.filter(i => !positions.has(i.id) || onInner && !nodes.some(n => n.itemId === i.id));
  const ruled = node.mode === "conditional" || node.mode === "optional" && node.rules.length > 0;
  return <section className="snde-editor" aria-label="装配设置">
    <div className="snde-row"><h3>装配设置</h3>
      <Checkbox label="启用" disabled={readOnly} checked={node.enabled} onCheckedChange={enabled => update({ enabled: !!enabled })} />
    </div>
    <Input label="规则名称" value={node.name} disabled={readOnly} maxLength={120} onChange={e => update({ name: e.target.value })} />
    <Select label="装配方式" value={node.mode} disabled={readOnly} popupClassName="arc-workbench-theme"
      options={choices(modes).map(o => ({ ...o, disabled: o.value === "linked" && !node.parent }))}
      onValueChange={value => setMode(value as ConfigNode["mode"], value === "conditional" || value === "optional" && ruled)} />
    {node.mode === "optional" && <Checkbox label="根据条件选择物料和用量" checked={ruled} disabled={readOnly}
      onCheckedChange={checked => setMode("optional", !!checked)} />}
    {pending && <div className="snde-confirm" role="alert">
      <span>切换后将清除现有规则，继续吗？</span>
      <Button variant="secondary" size="sm" onClick={() => setPending(undefined)}>取消</Button>
      <Button variant="danger" size="sm" disabled={readOnly} onClick={() => update(pending)}>确认切换</Button>
    </div>}
    {singleKit&&<small>{singleKit.name} · 每套 {singleKit.parts?.length||0} 件 · {singleKit.parts?.map(p=>p.name).join("、")}</small>}
    {node.mode !== "group" && <>
      {ruled ? <>
        {tierAxis(node)?<Tiers {...props}/>:<div className="ar-terms">
          {node.rules.map((r,i)=><div key={i} data-hit={i===props.hit}>{describeRule(r,node,nodes,byId(items))}</div>)}
        </div>}
        <RuleDialog {...props} items={items.filter(i => !positions.has(i.id))}
          nodes={nodes.filter(n => !positions.has(n.itemId))} /></> :
        <MaterialFields node={node} readOnly={readOnly} items={available} target={node} update={delta => {
          const item = items.find(p => p.id === delta.itemId);
          if (item?.kind === "inner") {
            update({itemId:item.id, name:item.name, mode:"optional", replaceable:false, rules:[], qty:{type:"fixed", value:1}});
            return;
          }
          const name = item?.name;
          const autoName = !node.name || node.name === "新配置" || node.name === items.find(p => p.id === node.itemId)?.name;
          update(name && autoName ? { ...delta, name } : delta);
        }} />}
      <Checkbox label="允许替换" checked={node.replaceable} disabled={readOnly}
        onCheckedChange={enabled => update({ replaceable: !!enabled })} />
    </>}
  </section>;
}
