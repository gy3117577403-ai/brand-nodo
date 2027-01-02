import {useState} from "react";
import {Plus,Trash2} from "lucide-react";
import type {ConfigNode,ConfigItem,Condition,ConfigRule} from "./standard-api";
import {axes,symbol,specName,materialGroup,type Axis} from "./assembly-rule-text";

type Props={node:ConfigNode;items:ConfigItem[];readOnly:boolean;onChange:(node:ConfigNode)=>void;
  axis:Axis;registered:boolean;custom:()=>void};

export function Tiers({node,items,axis,readOnly,onChange,registered,custom}:Props){
  const [material,setMaterial]=useState("");
  const groups=[...new Set(node.rules.map(materialGroup))];
  const active=groups.includes(material)?material:groups[0];
  const forMaterial=(m:string)=>node.rules.filter(r=>materialGroup(r)===m);
  const entries=forMaterial(active);
  const steps=(m:string)=>JSON.stringify(forMaterial(m).map(r=>[r.groups[0].filter(t=>t.field===axis),r.qty]));
  const materialTabs=groups.length>1&&(!registered||groups.some(g=>steps(g)!==steps(active)));
  const available=items.filter(i=>!["inner","process","kit"].includes(i.kind));
  const models=new Set(node.rules.map(r=>items.find(i=>i.id===(r.itemId||node.itemId))?.name));
  const chooseItem=!registered&&(node.mode==="conditional"&&groups.length===1||models.size>1||new Set(entries.map(r=>r.itemId||node.itemId)).size>1);
  function update(r:ConfigRule,patch:Partial<ConfigRule>){
    onChange({...node,rules:node.rules.map(p=>r===p?{...p,...patch}:p)});
  }
  function split(r:ConfigRule){
    const terms=r.groups[0],lo=Number(terms.find(c=>c.op.startsWith(">"))?.value||0);
    const hi=Number(terms.find(c=>c.op.startsWith("<"))?.value||0);
    const cut=hi?(lo+hi)/2:lo+(axis==="thickness" ? .5 : 100);
    const make=(first:boolean)=>({...r,groups:[[
      ...terms.filter(c=>c.field!==axis||c.op.startsWith(first?">":"<")),
      {field:axis,op:first?"<":">=",value:cut}
    ]]});
    onChange({...node,rules:node.rules.flatMap(p=>p===r?[make(true),make(false)]:[p])});
  }
  return <div className="sr-tiers">
    <div className="sr-tier-head">
      {registered?<strong>按{axes[axis]}（mm）</strong>:<select disabled={readOnly} aria-label="分段条件" value={axis} onChange={e=>{
        const field=e.target.value;
        if(field==="custom"){custom();return;}
        onChange({...node,rules:node.rules.map(r=>({...r,groups:r.groups.map(g=>g.map(c=>c.field===axis?{...c,field}:c))}))});
      }}>
        {Object.entries(axes).map(([key,label])=><option key={key} value={key}>按{label}（mm）</option>)}
        <option value="custom">组合条件</option>
      </select>}
      {materialTabs&&<div className="sr-toggle">{groups.map(g=><button type="button" key={g}
        aria-pressed={g===active} onClick={()=>setMaterial(g)}>{g}</button>)}</div>}
      {groups.length===1&&active!=="所有材质"&&<span>{active}</span>}
    </div>
    {entries.map((r,row)=>{
      const terms=r.groups[0],id=r.itemId||node.itemId,item=items.find(p=>p.id===id);
      const bounds=terms.filter(c=>c.field===axis);
      const lower=bounds.find(c=>c.op.startsWith(">")),upper=bounds.find(c=>c.op.startsWith("<"));
      const canSplit=bounds.every(c=>c.op!=="="&&Number(c.value)>0)&&
        (bounds.length===1||!!lower&&!!upper&&Number(upper.value)>Number(lower.value));
      const change=(c:Condition,patch:Partial<Condition>)=>update(r,{groups:[terms.map(q=>c===q?{...c,...patch}:q)]});
      return <div key={row} className="sr-tier" data-model={chooseItem} data-fixed={registered}>
        <div className="sr-limits">{bounds.map((c,k)=>registered?
          <span key={k}>{symbol[c.op]||c.op} {c.value}</span>:
          <label key={k}>
            <select disabled={readOnly} aria-label={axes[axis]+"比较方式"} value={c.op} onChange={e=>change(c,{op:e.target.value})}>
              {["<","<=","=",">=",">"].map(op=><option key={op} value={op}>{symbol[op]||op}</option>)}
            </select>
            <input type="number" disabled={readOnly} aria-label={axes[axis]+"边界值"} min="0" step="any" value={c.value}
              onChange={e=>change(c,{value:e.target.value===""?"":Number(e.target.value)})}/>
          </label>)}</div>
        {chooseItem&&<select disabled={readOnly} aria-label={"第 "+(row+1)+" 段物料及规格"} value={id}
          onChange={e=>update(r,{itemId:e.target.value})}>
          {!available.some(p=>p.id===id)&&<option value={id}>{specName(item)}</option>}
          {available.map(v=><option key={v.id} value={v.id}>{specName(v)}</option>)}
        </select>}
        <label className="sr-qty">{registered?<strong>{r.qty.value}</strong>:
          <input type="number" aria-label={"第 "+(row+1)+" 段数量"} disabled={readOnly} min={item?.measure==="piece"?1:0.001} step={item?.measure==="piece"?1:"any"}
            value={r.qty.value||""} onChange={e=>update(r,{qty:{...r.qty,value:Number(e.target.value)}})}/>}
          <span>{item?.unit||"件"}</span></label>
        {!readOnly&&!registered&&<div className="sr-row-actions">
          <button type="button" aria-label="拆分区间" title="拆分区间" disabled={!canSplit||node.rules.length>=50} onClick={()=>split(r)}><Plus/></button>
          <button type="button" aria-label="删除区间" title="删除区间" disabled={entries.length<2}
            onClick={()=>onChange({...node,rules:node.rules.filter(p=>p!==r)})}><Trash2/></button>
        </div>}
      </div>;
    })}
  </div>;
}
