import {family} from "./assembly-readout";
import {Plus,Trash2} from "lucide-react";
import type {ConfigNode,ConfigItem,Condition} from "./standard-api";
import {axes,tierAxis,symbol,specName,materialGroup} from "./assembly-rule-text";

type Props={node:ConfigNode;items:ConfigItem[];readOnly:boolean;onChange:(node:ConfigNode)=>void;hit?:number;material:string;tryMaterial:(value:string)=>void};
export function Tiers({node,items,readOnly,onChange,hit,material,tryMaterial}:Props) {
  const selectedAxis=tierAxis(node);
  if(!selectedAxis)return null;
  const axis=selectedAxis;
  const groups=[...new Set(node.rules.map(materialGroup))];
  function accepts(key:string,value:string) {
    const c=node.rules.find(r=>materialGroup(r)===key)?.groups[0].find(t=>t.field==="material");
    return !c||(c.op==="="?c.value===value:c.value!==value);
  }
  const group=groups.find(k=>accepts(k,material))||groups[0];
  function set(key:string) {
    const next=Object.keys(family).find(v=>accepts(key,v));
    if(next)tryMaterial(next);
  }
  const entries=node.rules.map((r,i)=>({r,i})).filter(({r})=>materialGroup(r)===group);
  function patch(index:number,change:Partial<ConfigNode["rules"][number]>){
    onChange({...node,rules:node.rules.map((r,i)=>i===index?{...r,...change}:r)});
  }
  function split(i:number) {
    const r=node.rules[i],terms=r.groups[0];
    const lo=Number(terms.find(c=>c.op.startsWith(">"))?.value||0);
    const hi=Number(terms.find(c=>c.op.startsWith("<"))?.value||0);
    const cut=hi?(lo+hi)/2:lo+(axis==="thickness" ? 0.5 : 100);
    const make=(first:boolean)=>({...r,groups:[[
      ...terms.filter(c=>c.field!==axis||c.op.startsWith(first?">":"<")),
      {field:axis,op:first?"<":">=",value:cut},
    ]]});
    onChange({...node,rules:[...node.rules.slice(0,i),make(true),make(false),...node.rules.slice(i+1)]});
  }
  const available=items.filter(i=>i.kind!=="inner"&&i.kind!=="process"&&i.kind!=="kit");
  return <fieldset className="ar-tiers">
    <legend>按{axes[axis]}分段 · mm</legend>
    {groups.length>1&&<div className="ar-segments">{groups.map(key=><button key={key} type="button"
      aria-pressed={key===group} onClick={()=>set(key)}>{key}</button>)}</div>}
    {groups.length===1&&group!=="所有材质"&&<small>{group}</small>}
    {entries.map(({r,i},row)=>{
      const terms=r.groups[0],item=items.find(v=>v.id===(r.itemId||node.itemId));
      const change=(c:Condition,part:Partial<Condition>)=>patch(i,{groups:[terms.map(t=>c===t?{...t,...part}:t)]});
      const bounds=terms.filter(c=>c.field===axis);
      const lower=bounds.find(c=>c.op.startsWith(">")),upper=bounds.find(c=>c.op.startsWith("<"));
      const canSplit=(bounds.length===1||!!lower&&!!upper)&&bounds.every(c=>c.op!=="="&&Number(c.value)>0)&&(!lower||!upper||Number(upper.value)>Number(lower.value));
      return <fieldset key={i} disabled={readOnly} className="ar-tier" data-hit={hit===i}>
        <div className="ar-flex"><b>第 {row+1} 段{hit===i?" · 本次命中":""}</b>
          {!readOnly&&<div className="ar-flex"><button disabled={!canSplit||node.rules.length>=50} onClick={()=>split(i)}><Plus/>分段</button>
          <button aria-label="删除该段" title="删除该段" disabled={entries.length<2}
            onClick={()=>onChange({...node,rules:node.rules.filter(p=>p!==r)})}><Trash2/></button></div>}</div>
        <div className="ar-range">{bounds.map((c,k)=>
          <label key={k}><span>{axes[axis]}</span>
            <select aria-label={axes[axis]+"比较方式"} value={c.op} onChange={e=>change(c,{op:e.target.value})}>
              {["<","<=","=",">=",">"].map(op=><option key={op} value={op}>{symbol[op]||op}</option>)}</select>
            <input type="number" aria-label={axes[axis]+"边界值"} min="0" step="any" value={c.value}
              onChange={e=>change(c,{value:e.target.value===""?"":Number(e.target.value)})}/></label>)}</div>
        <div className="ar-bind"><select aria-label={"第 "+(row+1)+" 段物料及规格"} value={r.itemId||node.itemId}
          onChange={e=>patch(i,{itemId:e.target.value})}>
          {(!item||!available.includes(item))&&<option value={r.itemId||node.itemId}>{specName(item)}</option>}
          {available.map(v=><option key={v.id} value={v.id}>{specName(v)} · {v.code}</option>)}
        </select><input type="number" aria-label="每台用量" min=".001" step={item?.measure==="piece"?1:"any"} value={r.qty.value||""}
          onChange={e=>patch(i,{qty:{...r.qty,value:Number(e.target.value)}})}/><span>{item?.unit||"件"}</span></div>
      </fieldset>;
    })}
  </fieldset>;
}
