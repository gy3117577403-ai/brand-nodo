import { useMemo, useState } from "react";
import { Plus, Trash2, X } from "lucide-react";
import Button from "./arc/button/button";
import { Select } from "./arc/select/select";
import type { Condition, ConfigBook, ConfigItem, ConfigNode, ConfigRule, Quantity } from "./standard-api";
import {nodeKeys} from "./assembly-readout";
import {Tiers} from "./assembly-rule-tiers";
import {byId,primary,role,ruleLabel,specName,tierAxis} from "./assembly-rule-text";
import {doorPosition,innerCode,isAE,lift,lockCode,parentsFor,positionName} from "./assembly-rule-new";
import "./standard-node-editor.css";

type Props={book:ConfigBook;node:ConfigNode;nodes:ConfigNode[];onChange:(n:ConfigNode)=>void;readOnly:boolean};
const quantities={fixed:"每台",door:"每扇门",follow:"每个主件",length:"按米",model:"按模型取量"};
const fields: Record<string, string> = {
  width: "柜体宽度", height: "柜体高度", depth: "柜体深度", thickness: "板厚",
  doorWidth: "门板宽度", doorHeight: "门板高度", doors: "门板数量",
  material: "柜体材质", door: "门型", hinge: "铰链方向", has: "已选配置", parentCode: "主件型号",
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
          setGroup([...group, { field: "height", op: "<=", value: "" }])}><Plus size={14} />且</Button>}
      </div>;
    })}
    {!readOnly && <Button size="sm" variant="ghost" disabled={groups.length >= 10} onClick={() =>
      update([...groups, [{ field: "height", op: ">=", value: "" }]])}><Plus size={14} />或</Button>}
  </>;
}


function Amount({value,item,parent,change,allowModel=true}:{value:Quantity;item?:ConfigItem;parent:boolean;
  change:(q:Quantity)=>void;allowModel?:boolean}){
  return <div className="sr-amount">
    <select aria-label="数量规则" value={value.type}
      onChange={e=>change({type:e.target.value as Quantity["type"],value:1})}>
      {choices(quantities).filter(o=>o.value===value.type||
        (o.value!=="follow"||parent)&&(o.value!=="length"||item?.measure==="metre")&&(o.value!=="model"||allowModel))
        .map(o=><option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
    {(value.type!=="model"||value.value!==1)&&<label className="sr-qty">
      <input aria-label="用量" type="number" min={item?.measure==="piece"?1:0.001} max={10000}
        step={item?.measure==="piece"?1:"any"} value={value.value||""}
        onChange={e=>change({...value,value:Number(e.target.value)})}/>
      {value.type==="length"||value.type==="model"?"倍":item?.unit||"件"}</label>}
  </div>;
}

// Multi-field rules keep their AND/OR structure and item identities in this single dialog.
function Clauses({node,nodes,items,readOnly,onChange}:Omit<Props,"book">&{items:ConfigItem[]}){
  const [selected,select]=useState(0);
  const rules=node.rules,index=Math.min(selected,rules.length-1);
  const labels = useMemo<Record<string, Record<string, string>>>(() => {
    const names = new Map(nodes.map(n => [n.id, n.name]));
    const related = nodes.filter(n => n.id !== node.id && n.mode !== "group" && !n.itemId.startsWith("inner:"));
    const has = Object.fromEntries(related.map(n => [n.id, [names.get(n.parent), n.name].filter(Boolean).join(" / ")]));
    const parent = nodes.find(n => n.id === node.parent);
    const ids = new Set(parent?.rules.length ? parent.rules.map(r => r.itemId) : [parent?.itemId]);
    const parentCode = Object.fromEntries(items.filter(i => ids.has(i.id) && i.code).map(i => [i.code, i.name]));
    return { ...enums, has, parentCode };
  }, [nodes, node.id, node.parent, items]);
  const rule = rules[index];

  const id=rule.itemId||node.itemId;
  const option=items.find(i=>i.id===id);
  const update=(patch:Partial<ConfigRule>)=>onChange({...node,rules:replaceAt(rules,index,{...rule,...patch})});
  return <div className="sr-clauses">
    <div className="sr-choose">
      {rules.length>1&&<select aria-label="选择条件" value={index} onChange={e=>select(Number(e.target.value))}>
        {rules.map((_,i)=><option key={i} value={i}>条件 {i+1}</option>)}</select>}
      {!readOnly&&<div className="sr-row-actions">
        <button type="button" aria-label="新增条件" title="新增条件" disabled={rules.length>=50} onClick={()=>{
          select(rules.length);onChange({...node,rules:[...rules,draftRule(id,rule.qty)]});
        }}><Plus/></button>
        {rules.length>1&&<button type="button" title="删除条件" aria-label="删除条件"
          onClick={()=>{select(0);onChange({...node,rules:removeAt(rules,index)});}}><Trash2/></button>}
      </div>}
    </div>
    <Conditions groups={rule.groups} update={groups=>update({groups})} labels={labels} readOnly={readOnly}/>
    <div className="sr-field"><span>对应物料</span>
      <select aria-label="对应物料" value={id} disabled={readOnly} onChange={e=>update({itemId:e.target.value})}>
        {!option&&<option value={id}>选择物料</option>}
        {items.map(i=><option key={i.id} value={i.id}>{specName(i)}</option>)}
      </select></div>
    <fieldset className="sr-field" disabled={readOnly}><span>数量</span>
      <Amount value={rule.qty} item={option} parent={!!primary(node,nodes)} change={qty=>update({qty})}/></fieldset>
  </div>;
}

export function StandardNodeEditor({node,nodes,book,onChange,readOnly}:Props){
  const [custom,customize]=useState(false);
  const [pending,request]=useState<ConfigNode>();
  const items=book.items,catalog=byId(items),ids=nodeKeys(node);
  const item=catalog.get(ids[0]);
  const choices=items.filter(i=>!book.references?.[i.id]?.plate&&!["kit","process","inner"].includes(i.kind));
  const parent=primary(node,nodes);
  const update=(patch:Partial<ConfigNode>)=>{request(undefined);onChange({...node,...patch});};
  const ae=isAE(book);
  const ring=ae&&item?.code===lift.code,plate=ae&&item?.code===lift.plate;
  const foam=item?.kind==="process",kit=item?.kind==="kit",inner=item?.kind==="inner";
  const rod=item?.id==="kit:ae:rods";
  const axis=tierAxis(node),linked=role(node)==="linked";
  const specific=plate?lift.code:rod?lockCode:kit||inner||foam?innerCode:undefined;
  const parents=parentsFor(node,nodes,items,specific);
  const ownerName=parent?ruleLabel(parent,catalog):"";
  const location=positionName(node,nodes,item);
  const fixed=ring||plate||foam||kit||inner;
  const type=node.mode==="optional"&&node.rules.length?"tiered":linked?"linked":node.mode;
  const hasTiers=node.rules.length>0;
  const retainParent=!!parent&&node.mode!=="linked";
  function choose(mode:string){
    request(undefined);
    if(mode==="off"){update({enabled:false});return;}
    if(mode===type){update({enabled:true});return;}
    if(!item)return;
    const ruled=mode==="tiered"||mode==="conditional";
    const follow=mode==="linked";
    const qty:Quantity=follow?{type:"follow",value:1}:node.qty.type==="follow"?{type:"fixed",value:1}:node.qty;
    const next:ConfigNode={...node,enabled:true,
      mode:mode==="tiered"?"optional":mode as ConfigNode["mode"],
      parent:follow?(parent?.id||""):parent&&!retainParent?"":node.parent,
      itemId:ruled?node.itemId:item.id,qty,
      rules:ruled?(hasTiers?node.rules:[draftRule(item.id,qty)]):[]};
    if(hasTiers&&!ruled)request(next);
    else onChange(next);
  }
  const modeLabels={standard:"固定标配",conditional:"条件标配",optional:"选配",tiered:"按条件选配",linked:"随主件"};
  const branchLabel=ring?"选配":modeLabels[type as keyof typeof modeLabels];
  const movable=foam&&parents.length>0;
  const unbound=linked&&!fixed;
  const allowLink=!ae||!ids.some(id=>book.references?.[id]?.present);
  return <div className="sr-settings">
    <fieldset disabled={readOnly} className="sr-fields">
      <div className="sr-field">
        <span>{linked&&!foam?"跟随主件":"装配位置"}</span>
        {movable?<select aria-label="装配位置" value={parent?.id||""} onChange={e=>update(doorPosition(node,nodes,e.target.value))}>
          <option value="">外门板</option>
          {parents.map(p=><option key={p.id} value={p.id}>内门板</option>)}
        </select>:unbound?<select aria-label="跟随主件" value={parent?.id||""} onChange={e=>update({parent:e.target.value})}>
          <option value="">选择主件</option>
          {parents.map(p=><option key={p.id} value={p.id}>{ruleLabel(p,catalog)}</option>)}
        </select>:<strong>{rod?items.find(i=>i.code===lockCode)?.name||"MS821 大锁":linked&&!foam?ownerName||"未绑定":location}</strong>}
      </div>
      <div className="sr-field"><span>装配方式</span>
        <select aria-label="装配方式" value={node.enabled?type:"off"} onChange={e=>choose(e.target.value)}>
          {fixed?<option value={type}>{branchLabel}</option>:Object.entries(modeLabels).map(([k,v])=>
            k!=="linked"||linked||allowLink&&parents.length?<option key={k} value={k}>{v}</option>:null)}
          <option value="off">停用</option>
        </select>
      </div>
      {pending&&<div className="sr-replace" role="alert">切换将移除分段条件。
        <button type="button" onClick={()=>request(undefined)}>取消</button>
        <button type="button" onClick={()=>update(pending)}>切换</button>
      </div>}
      {node.enabled&&(foam||kit||inner||plate?
        <div className="sr-field"><span>数量</span><strong>{foam?"按实际密封路径长度":inner?"按模型取量":
          rod?"1 套":"每个主件 "+node.qty.value+" "+(item?.unit||"件")}</strong></div>:
        !hasTiers?<div className="sr-field"><span>数量</span>
          <Amount value={node.qty} item={item} parent={!!parent} allowModel={!!item&&!!book.references?.[item.id]?.present}
            change={qty=>update({qty})}/></div>:null)}
    </fieldset>
    {node.enabled&&hasTiers&&!kit&&<fieldset className="sr-conditions">
      {axis&&!custom?<Tiers node={node} items={choices} onChange={onChange} readOnly={readOnly} axis={axis}
        registered={ring} custom={()=>customize(true)}/>:
        <Clauses node={node} nodes={nodes} items={choices} readOnly={readOnly} onChange={onChange}/>}
    </fieldset>}
  </div>;
}
