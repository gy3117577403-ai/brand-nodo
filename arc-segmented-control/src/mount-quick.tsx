import {ArrowDown,ArrowUp,Check,RotateCcw,TriangleAlert} from "lucide-react";
import Segments from "./arc/segmented-control/segmented-control";
import {WallDirectionSwitch} from "./wall-direction";
import type {Detail} from "./mount-match-data";
import {labels} from "./mount-review";
import {BaseDepthFields} from "./base-depth";
import {depthChoice} from "./outfit-layout";

export type Choice={
  kind:"wall"|"face"|"stay"|"lift"|"box"|"strip"|"tube"|"cover"|"inner"|"plate"|"lamp"|"sensor"|"plinth";
  label:string; base:string|number; value:string|number; token:string;
  options?:{value:string;label:string;disabled?:boolean;title?:string}[];
  step?:number;perLeaf?:boolean;
};
export type Selection=Choice["value"];

type Props={rule:Choice;scope:string;cabinetDepth:number;value:Selection;change:(v:Selection)=>void;
  save:()=>void;saving:boolean;disabled:boolean;detail?:Detail;saved:boolean;risk?:string};

export function QuickSwitch({rule,scope,cabinetDepth,value,change,save,saving,disabled,detail,saved,risk}:Props){
  const dirty=rule.value!==value;
  const target=labels[scope]??scope;
  const actions=<div className="ae-quick-actions">
    {dirty&&<span className="ae-quick-scope">{target}</span>}
    {dirty&&<button type="button" title="恢复当前柜型默认值" aria-label="恢复默认预览"
      onClick={()=>change(rule.value)} disabled={saving}><RotateCcw size={14}/></button>}
    <button type="button" className="ae-quick-save" disabled={disabled||!dirty} onClick={save}
      title={risk||"仅设置本物料 · "+target+"，不改变匹配状态"} aria-description={risk} aria-label={"设为默认 · "+target}>
      {risk&&<TriangleAlert size={14} color="var(--mr-danger, #b42318)"/>}{saved&&!dirty&&<Check size={14}/>}{saving?"保存中…":saved&&!dirty?"已设为默认":"设为默认"}
    </button>
  </div>;
  const v=Number(value),step=rule.step??1;
  const strips=detail?.sheet.structurePlan?.panels?.strips;
  const options=rule.options??[];
  const ends=String(value).split(":");
  const paired=[ends[0],ends[1]??ends[0]];
  const plate=detail?.plan.spec;
  const dims=typeof value==="string"&&value!=="standard"?value.split("x"):[];
  return <section className="ae-quick" aria-label="快捷预览">
    {rule.kind==="wall"?<WallDirectionSwitch value={value==="horizontal"?"horizontal":"vertical"}
      change={change} actions={actions}/>:<>
      <div className="ae-quick-label">{rule.label}{actions}</div>
      {rule.kind==="plinth"?<BaseDepthFields cabinet={cabinetDepth} custom={depthChoice(value)}
        change={v=>change(v?v.anchor+":"+v.depth:"standard")}/>:rule.perLeaf?["左门","右门"].map((side,i)=>{
        // The controls plan stores the active (right) leaf first.
        const j=1-i;
        return <div key={side} className="ae-quick-leaf"><span>{side}</span>
          <Segments fullWidth label={side+rule.label} value={paired[j]}
            options={options.map(o=>o.value==="none"&&paired[i]==="none"?{...o,disabled:true}:o)}
            onValueChange={v=>change(v===paired[i]?v:paired.map((end,k)=>k===j?v:end).join(":"))}/>
        </div>;
      }):rule.kind==="strip"?<div className="ae-quick-step">
        <button type="button" onClick={()=>change(v-1)} disabled={!!strips&&v<=strips.low}><ArrowDown/>下移</button>
        <output>{v===0?"居中":(v>0?"上移 ":"下移 ")+Math.abs(v)*step+" mm"}</output>
        <button type="button" onClick={()=>change(v+1)} disabled={!!strips&&v>=strips.high}><ArrowUp/>上移</button>
      </div>:rule.kind==="inner"?<div className="ae-quick-step">
        <button type="button" aria-label="减小立柱距离" disabled={v<=step} onClick={()=>change(v-step)}>−</button>
        <label><input aria-label={rule.label} type="number" min={1} step={step} value={value}
          onChange={e=>change(e.target.value===""?"":Number(e.target.value))}/> mm</label>
        <button type="button" aria-label="增大立柱距离" onClick={()=>change(v+step)}>+</button>
      </div>:rule.kind==="plate"?<>
        <Segments fullWidth label={rule.label} value={dims.length?"custom":"standard"}
          onValueChange={v=>{if(v==="standard")change(v);else if(plate&&!dims.length){
            const c=detail?.sheet.structurePlan;
            if(c)change(c.width+"x"+c.height);
          }}}
          options={[{value:"standard",label:"标准"},{value:"custom",label:"自定义",disabled:!plate}]}/>
        {!!dims.length&&<div className="ae-quick-dims">{["宽","高"].map((key,i)=>
          <label key={key}>{key}<input aria-label={"安装板"+key} type="number" min={1} value={dims[i]}
            onChange={e=>change(dims.map((v,j)=>i===j?e.target.value:v).join("x"))}/>mm</label>)}</div>}
      </>:options.length>4?<select aria-label={rule.label} value={value} onChange={e=>change(e.target.value)}>
        {options.map(o=><option key={o.value} disabled={o.disabled} value={o.value}>{o.label}</option>)}
      </select>:<Segments fullWidth label={rule.label} options={options} value={String(value)} onValueChange={change}/>}
    </>}
  </section>;
}
