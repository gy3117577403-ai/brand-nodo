import { useEffect, useRef, useState } from "react";
import { ChevronRight, RotateCcw, X } from "lucide-react";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { amount, materialRequest, priceLabels, type MaterialCatalog, type ModelKind } from "./price-library-api";
import { cabinetName, inZone } from "./material-zone";
import { describeRule, errorText, modes, options, titleOf, type StandardRule } from "./standard-config";
import { Choices, useParts } from "./standard-rules";
import aePolicy from "./ae-standard.json";
import { BomStudio } from "./bom-studio";
import { isAE } from "./fitting-layout";
import { permitsLockSelection } from "./door-lock-policy";
import { aeKitPartName, aeKits } from "./ae-kits";
import { kitRows } from "./assembly-kits";

type PreviewLine = { id: string; code: string; kind: ModelKind; name: string; unit: string; perUnit: number;
  price?: string|null; subtotal?: string|null; version: number; rule: StandardRule|null; specification: string; manual: boolean };
type Preview = { items: PreviewLine[]; warnings: string[]; missing?: number; known?: string|null; total?: string|null };
const inputs = { width:"宽 W", height:"高 H", depth:"深 D", thickness:"板厚", baseHeight:"底座高度" };
const aeDoors: Record<string,string> = aePolicy.doors;

export function StandardPreview({ info, scope, close }: {info:MaterialCatalog;scope:string;close:()=>void}) {
  const choices = info.families.flatMap(f=>f.models.length ? f.models : [f]);
  const preferred = choices.find(c=>c.code===scope)||choices.find(c=>c.parent===scope)||
    choices.find(c=>c.code==="AE-101")||choices[0];
  const initial = {model:preferred?.code||"", material:"steel", width:"600", height:"800", depth:"250",
    thickness:"1.5", baseHeight:"0", hinge:"left", door:"single", selected:[] as string[]};
  const [values,setValues] = useState(initial);
  const ae=isAE(values.model);
  const {items,error:loadError}=useParts(true,ae);
  const [error,setError] = useState("");
  const [result,setResult] = useState<Preview>();
  const [compose,setCompose]=useState(false);
  const [more,setMore]=useState(false);
  const focus = useRef(document.activeElement as HTMLElement);
  const door=aeDoors[values.model]||values.door;
  const invalid = (Object.keys(inputs) as (keyof typeof inputs)[]).some(k=>!values[k]||
    Number(values[k]) < (k==="baseHeight"?0:.01) || Number(values[k])>100000);
  const candidates = items.filter(item=>(!ae||permitsLockSelection(item)&&!aeKits.some(k=>k.codes.includes(item.code)))&&
    !values.selected.includes(item.id) && inZone(item,info,values.model));
  function update(patch:Partial<typeof initial>) {
    setValues(prev=>({...prev,...patch})); setError(""); setResult(undefined);
  }
  useEffect(()=>{
    if(invalid||!values.model)return;
    const source=new AbortController();
    const timer=window.setTimeout(()=>{
      const nums=Object.fromEntries(Object.keys(inputs).map(k=>[k,Number(values[k as keyof typeof inputs])]));
      materialRequest<Preview>("simulate",{...values,...nums},source.signal).then(data=>{
        if(!source.signal.aborted)setResult(data);
      }).catch(e=>{if(!source.signal.aborted)setError(errorText(e));});
    },130);
    return ()=>{source.abort();window.clearTimeout(timer);};
  },[values,invalid]);
  const priced = result?.total !== undefined;
  const catalog = new Map(items.map(p=>[p.id,p]));
  const reference = priced && result?.items.some(line=>line.price!=null && catalog.get(line.id)?.basis.includes("参考"));
  const totals = new Map<string,number>();
  const lines=kitRows(result?.items??[],line=>line,()=>ae?values.model:undefined,
    (a,b)=>!a.manual&&!b.manual&&a.kind===b.kind&&a.unit===b.unit&&a.perUnit===b.perUnit&&
      Number.isInteger(a.perUnit)&&a.perUnit>0&&a.rule?.mode===b.rule?.mode);
  for(const {row,pair} of lines){
    const unit=pair?"套":row.unit;
    totals.set(unit,(totals.get(unit)||0)+row.perUnit);
  }
  const missing=lines.filter(({row,pair})=>(pair?.parts??[row]).some(p=>p.price===null)).length;
  const quantity=Array.from(totals).map(([unit,number])=>Number(number.toFixed(3))+" "+unit).join(" · ");
  const fail=loadError||error||(invalid?"请检查尺寸和板厚，底座高度可为 0。":!values.model?"请先启用柜型。":"");
  function dimension(k:keyof typeof inputs) {
    return <label>{inputs[k]}<input type="number" inputMode="decimal" step="any" min={k==="baseHeight"?0:.01}
      value={values[k]} onChange={e=>update({[k]: e.target.value})}/></label>;
  }
  if(compose)return <BomStudio info={info} scope={scope} initial={{...values,selected:result?.items.filter(r=>r.manual).map(r=>r.id)||[]}} close={()=>setCompose(false)}/>;
  return <Dialog open onOpenChange={open=>{if(!open)close();}}>
    <DialogContent className="arc-workbench-theme mat-dialog std-preview std-ui" title="标配预览"
      description="按单台试算 · 不写入报价或工程" closeLabel="关闭"
      onCloseAutoFocus={e=>{if(focus.current?.isConnected){e.preventDefault();focus.current.focus({preventScroll:true});}}}>
      <div className="std-preview-layout">
        <div className="std-params">
          <label>柜型<select value={values.model} onChange={e=>update({model:e.target.value,selected:[]})}>
            {choices.map(m=><option key={m.code} value={m.code}>{cabinetName(m)}</option>)}
          </select></label>
          <div className="std-head">柜体尺寸 <small>mm</small></div>
          <div className="std-dims">{dimension("width")}{dimension("height")}{dimension("depth")}</div>
          <label>柜体材质<select value={values.material} onChange={e=>update({material:e.target.value})}>
            <Choices values={options.material}/></select></label>
          <details open={more} onToggle={e=>setMore(e.currentTarget.open)}>
            <summary>门向、板厚与底座</summary>
            <div className="std-pair">
              <label>门型<select value={door} disabled={!!aeDoors[values.model]} onChange={e=>update({door:e.target.value})}>
                <Choices values={options.door}/></select></label>
              <label>铰链位置<select value={door==="double"?"both":values.hinge} disabled={door==="double"}
                onChange={e=>update({hinge:e.target.value})}>
                <option value="left">左侧</option><option value="right">右侧</option>
                {door==="double"&&<option value="both">两侧</option>}</select></label>
              {dimension("thickness")}{dimension("baseHeight")}
            </div>
          </details>
          <label>试选关联物料<select value="" onChange={e=>{if(e.target.value)update({selected:[...values.selected,e.target.value]});}}>
            <option value="">＋ 选择物料</option>
            {candidates.map(p=><option key={p.id} value={p.id}>{titleOf(p)} · {p.code}</option>)}
          </select></label>
          {values.selected.map(id=><button type="button" className="std-picked" key={id}
            onClick={()=>update({selected:values.selected.filter(k=>k!==id)})}>
            {catalog.get(id)?.name}<X size={14}/></button>)}
          <Button type="button" variant="secondary" size="sm" onClick={()=>{update(initial);setMore(false);}}>
            <RotateCcw size={14}/>恢复默认</Button>
          <Button type="button" size="sm" disabled={!result||!!fail||!!result.warnings.length}
            onClick={()=>setCompose(true)}>调整并生成 BOM</Button>
        </div>
        <div className="std-results" aria-busy={!result&&!fail}>
          <div className="std-result-head" role="status">
            <div><small>每台物料 {result?"· "+lines.length+" 项":""}</small><strong>{quantity||"—"}</strong></div>
            {priced && result&&<div><small>{values.selected.length?"物料成本（含试选）":"标配成本"}{reference?" · 含参考价":""}</small>
              <strong>{result.warnings.length?"待核对":result.total!==null?amount(result.total!):"待补价"}</strong>
              {!!result.missing&&<small>缺价 {missing || result.missing} 项{result.known!=null?" · 已知金额 "+amount(result.known):""}</small>}</div>}
          </div>
          {fail?<p className="mat-warning" role="alert">{fail}</p>:!result?<p role="status">正在核对配置…</p>:<>
            <div className="std-lines">
              {result.warnings.length>0&&<div className="std-warnings" role="alert">
                {result.warnings.map((w,i)=><p key={i}>{w}</p>)}</div>}
              {!result.items.length&&<p className="rate-empty">当前条件下没有自动带入的物料</p>}
              {lines.map(({row:line,pair})=>{
                if(pair){
                  const subtotal=pair.parts.some(p=>p.subtotal==null)?null:
                    pair.parts.reduce((sum,p)=>sum+Math.round(Number(p.subtotal)*10000),0)/10000;
                  return <details key={pair.key} className="std-result">
                    <summary><ChevronRight size={15}/><span><strong>{pair.kit.name}</strong></span>
                      <span>× {line.perUnit} 套</span>
                      {priced&&<b data-missing={subtotal===null}>{subtotal===null?"待补价":amount(subtotal)}</b>}
                    </summary>
                    <div>{pair.parts.map(p=><p key={p.id} title={p.code}>{aeKitPartName(p.code,p.name)} · {p.perUnit} {p.unit}
                      {priced&&(" · "+(p.subtotal==null?"待补价":amount(p.subtotal)))}</p>)}</div>
                  </details>;
                }
                return <details key={line.id} className="std-result">
                <summary>
                  <ChevronRight size={15}/>
                  <span><strong>{aeKitPartName(line.code,line.name)}</strong><small>{line.specification || line.code} · {line.manual?"手动试选":modes[line.rule!.mode]}
                    {catalog.get(line.id)?.modelStatus==="unmatched"?" · 模型待核对":""}</small></span>
                  <span>× {line.perUnit} {line.unit}</span>
                  {priced&&<b data-missing={line.price===null}>{amount(line.subtotal??null)}</b>}
                </summary>
                <div>
                  <p>{priceLabels[line.kind]} · {line.code}{priced?" · "+(line.price?catalog.get(line.id)?.basis||"":"")+" "+amount(line.price??null)+" / "+line.unit:""}</p>
                  <p>{line.rule ? (line.version?"规则 V"+line.version:"沿用原标配")+" · "+describeRule(line.rule,items) : "试选物料 · 每台 1 "+line.unit}</p>
                </div>
              </details>;})}
            </div>
          </>}
        </div>
      </div>
    </DialogContent>
  </Dialog>;
}
