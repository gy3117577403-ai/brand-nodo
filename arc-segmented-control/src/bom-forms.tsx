import {selection,exchange} from "./ae-choice";
import {isLock} from "./assembly-choices";
import {sizing} from "./structure-layout";
import {initialCount} from "./fixing-layout";
import { useState } from "react";
import { Check, ChevronLeft, Minus, Plus, X } from "lucide-react";
import Button from "./arc/button/button";
import { amount, type MaterialCatalog, type PriceRecord } from "./price-library-api";
import { cabinetName } from "./material-zone";
import { options, rulesIn } from "./standard-config";
import { Choices } from "./standard-rules";
import { actions, candidate, models, partText, type Cabinet, type Component, type Draft,
  type Mode, type Panel, type Sheet, type Step } from "./bom-data";
import aePolicy from "./ae-standard.json";

const doors: Record<string,string> = aePolicy.doors;

export function Counter({label,value,update,unit="",metre=false,max=10000}:{
  label:string; value:number; update:(n:number)=>void; unit?:string; metre?:boolean; max?:number;
}) {
  const minimum=metre ? .001 : 1;
  return <div className="bom-step">
    <button type="button" disabled={value<=minimum} onClick={()=>update(Number.isFinite(value)?Math.max(minimum,value-1):minimum)}
      aria-label={"减少"+label}><Minus size={15}/></button>
    <input type="number" aria-label={label} required min={minimum} max={max} step={minimum}
      value={Number.isFinite(value)?value:""} onChange={e=>update(e.target.valueAsNumber)}/>
    {unit&&<small>{unit}</small>}
    <button type="button" disabled={value>=max} onClick={()=>update(Number.isFinite(value)?Math.min(max,value+1):1)}
      aria-label={"增加"+label}><Plus size={15}/></button>
  </div>;
}

export function Params({draft,info,snapshot,disabled,patch,freezeModel}:{
  freezeModel?:boolean; draft:Draft; info:MaterialCatalog; snapshot?:string; disabled:boolean; patch:(partial:Partial<Draft>)=>void;
}) {
  const spec=draft.spec;
  const set=(v:Partial<Cabinet>)=>patch({spec:{...spec,...v}});
  const door=doors[spec.model]||spec.door;
  const dims=/^AE-(101|202)$/.test(spec.model)&&[spec.width,spec.height,spec.depth].every(v=>v>0)?sizing(spec):null;
  const recommended=dims?.suggested;
  function input(k:"width"|"height"|"depth"|"thickness"|"baseHeight",label:string) {
    return <label>{label}<input type="number" step="any" min={k==="baseHeight"?0:.01} max={100000}
      value={Number.isFinite(spec[k])?spec[k]:""} onChange={e=>set({[k]:e.target.valueAsNumber})}/></label>;
  }
  return <fieldset disabled={disabled} className="bom-params">
    <label>清单名称<input type="text" placeholder={spec.model+" 物料清单"} maxLength={80}
      value={draft.title} onChange={e=>patch({title:e.target.value})}/></label>
    <label>柜型<select disabled={freezeModel} value={spec.model} onChange={e=>set({model:e.target.value})}>
      {snapshot?<option value={spec.model}>{snapshot}</option>:models(info).map(m=><option key={m.code} value={m.code}>{cabinetName(m)}</option>)}</select></label>
    <div><span>柜体尺寸 <small>mm</small></span>
      <div className="bom-dims">{input("width","宽 W")}{input("height","高 H")}{input("depth","深 D")}</div>
    </div>
    {dims&&<div className="ae-size"><div>
      <strong>{recommended?recommended==="AE-101"?"推荐单门":"推荐双门":"单双门自选"}</strong>
      {recommended&&recommended!==spec.model&&!freezeModel&&models(info).some(m=>m.code===recommended)&&!snapshot?
        <button type="button" onClick={()=>set({model:recommended})}>切换 {recommended}</button>:<span>围板建议 {dims.range} mm</span>}
    </div>{(spec.thickness<dims.minimum||spec.thickness>1.5)&&!snapshot&&<button type="button" onClick={()=>set({thickness:1.5})}>围板、顶底板改用 1.5 mm</button>}</div>}
    <label>柜体材质<select value={spec.material} onChange={e=>set({material:e.target.value})}>
      <Choices values={options.material}/></select></label>
    <div><span>柜体台数</span><Counter label="柜体台数" unit="台" value={draft.units} update={units=>patch({units})}/></div>
    <details><summary>门向、板厚与底座</summary>
      <div className="bom-pair">
        <label>门型<select value={door} disabled={!!doors[spec.model]} onChange={e=>set({door:e.target.value})}>
          <Choices values={options.door}/></select></label>
        <label>铰链位置<select value={door==="double"?"both":spec.hinge==="both"?"left":spec.hinge}
          disabled={door==="double"} onChange={e=>set({hinge:e.target.value})}>
          <option value="left">左侧</option><option value="right">右侧</option>
          {door==="double"&&<option value="both">两侧</option>}</select></label>
        {input("thickness","板厚 mm")}{input("baseHeight","底座高 mm")}
      </div>
    </details>
  </fieldset>;
}

type Props = {panel: Panel; sheet:Sheet; info:MaterialCatalog; items:PriceRecord[]; busy:boolean;
  cancel:()=>void; submit:(step:Step)=>void; error:string};

export function Adjust({panel,sheet,info,items,busy,cancel,submit,error}:Props) {
  const {row,type,slot}=panel;
  const original=slot?sheet.edits[slot]:undefined;
  const composition=row&&sheet.edits["sub:"+row.id];
  const [parts,setParts]=useState<Component[]>(composition?.parts||[]);
  const [mode,setMode]=useState<Mode>(composition?.mode||"self");
  const [fee,setFee]=useState(composition?.fee||"");
  const [cancelGroup,setCancelGroup]=useState(false);
  const [target,setTarget]=useState("");
  const [qty,setQty]=useState(row?.perUnit||1);
  const [reason,setReason]=useState("");
  const [search,setSearch]=useState("");
  const priced=sheet.total!==undefined;
  const picker=type==="replace" || type==="add";
  const assembly=type==="assembly";
  const chosen=items.find(i=>i.id===target);
  const [custom,setCustom]=useState(false);
  const configuration=picker?sheet.configuration:undefined;
  const automatic=chosen && type==="add" && (configuration?!!configuration.options[chosen.id]:
    rulesIn(chosen,info,sheet.spec.model).some(r=>r.mode==="optional" && (!r.variant||r.variant===sheet.spec.material)));
  const part=chosen||row;
  const family=(p: PriceRecord)=>row?.group&&rulesIn(p,info,sheet.spec.model).some(r=>r.group===row.group)?1:0;
  const roots=new Set(sheet.rows.filter(r=>!r.depth).map(r=>r.id));
  const peers=sheet.rows.filter(r=>!r.depth&&r.id!==row?.id&&r.mountEdition?.profile);
  const companions=(p:PriceRecord)=>peers.flatMap(r=>r.mountEdition?.profile?.links
    .filter(link=>link.id===p.id&&link.version===p.version).map(link=>({mode:link.mode,name:r.name}))??[]);
  const excluded=(p:PriceRecord)=>companions(p).find(v=>v.mode==="exclude");
  const paired=(p:PriceRecord)=>companions(p).find(v=>v.mode==="optional");
  const conflict=picker&&chosen&&excluded(chosen);
  const pool=items.filter(p=>(configuration?!!configuration.options[p.id]||
      (configuration.replaceable&&isLock(p.code)&&candidate(p,sheet.spec,info)):candidate(p,sheet.spec,info))
      &&!roots.has(p.id)&&p.id!==row?.id
      && (!assembly || !parts.some(c=>c.id===p.id)))
    .sort((a,b)=>family(b)-family(a)||Number(!!paired(b))-Number(!!paired(a)));
  const filtered=pool.filter(p=>partText(p).toLowerCase().includes(search.trim().toLowerCase()));
  const swap=type==="add"&&chosen&&exchange(sheet,chosen.code);
  const advice=picker&&chosen?selection(sheet,chosen.code,row?.id):undefined;
  const alternate=advice?.alternative?pool.find(p=>p.code===advice.alternative):undefined;
  function pick(p:PriceRecord){
    setTarget(p.id); setCustom(false);
    setQty(configuration?.options[p.id]??p.assemblyCount??initialCount(p.code,sheet.spec.model,sheet.spec.height,p.version,row?.unit===p.unit?row.perUnit:undefined));
  }
  function apply(){
    if(conflict||advice?.state==="blocked")return;
    const action: Step={type:cancelGroup?"group":type,id:slot||row?.id||target,reason:reason.trim()};
    if(type==="replace")action.target=target;
    if(type==="quantity"||(picker&&(!automatic||custom)))action.qty=qty;
    if(assembly)Object.assign(action,{parts,mode,fee:mode==="children"&&priced?fee:""});
    submit(action);
  }
  return <form className="bom-adjust" onSubmit={e=>{e.preventDefault();if(!busy)apply();}}
    onKeyDown={e=>{if(e.key==="Enter"&&(e.nativeEvent.isComposing||e.target instanceof HTMLInputElement && e.target.type==="search"))e.preventDefault();}}>
    <header className="bom-line">
      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={cancel}><ChevronLeft size={15}/>返回</Button>
      <strong>{actions[type]}</strong>
    </header>
    <fieldset className="bom-scroll" disabled={busy}>
      {row&&<div className="bom-subject"><strong>{row.name}</strong>
        <small>{[row.code,row.specification].filter(Boolean).join(" · ")}　每台 {row.perUnit} {row.unit}</small></div>}
      {type==="reset"&&<p>按当前柜型和尺寸重新生成标配，清除本清单的增配、替换、改量及总成设置。已保存版本会保留。</p>}
      {type==="restore"&&original&&<p>恢复「{original.label}」，保留其他调整。</p>}
      {type==="remove"&&<div className="bom-options">
        <label><input type="radio" name="scope" checked={!cancelGroup} onChange={()=>setCancelGroup(false)}/>仅移除当前物料</label>
        {row?.group&&<label><input type="radio" name="scope" checked={cancelGroup}
          onChange={()=>setCancelGroup(true)}/>本柜不配{row.group}，改尺寸后仍生效</label>}
        {row?.group==="门锁"&&<small>锁杆（MS821）随实际采用的 MS821 调整。</small>}
      </div>}
      {picker&&<>
        <input type="search" autoFocus aria-label="搜索可用物料" placeholder="搜索名称、编码或规格"
          value={search} onChange={e=>{setSearch(e.target.value);setTarget("");}}/>
        <div className="bom-options bom-picker" role="group" aria-label="可用物料">
          {filtered.map(p=>{
            const fit=selection(sheet,p.code,row?.id),blocked=excluded(p),link=paired(p);
            return <label key={p.id} data-picked={target===p.id}>
              <input type="radio" name="target" disabled={!!blocked} checked={target===p.id} onChange={()=>pick(p)}/>
              <span><strong>{p.name}</strong><small>{[p.kind==="accessory"?"自制":"采购",p.code,p.specification].filter(Boolean).join(" · ")}</small></span>
              {blocked?<em className="ae-fit" data-state="blocked" title={blocked.name}>与{blocked.name}互斥</em>:
                link?<em className="ae-fit" data-state="ok" title={link.name}>配套选件</em>:fit&&<em className="ae-fit" data-state={fit.state} title={fit.reason}>
                {{ok:"可选",adjust:"需调整",blocked:"不适用"}[fit.state]}</em>}
              {priced&&<span>{amount(p.price)} / {p.unit}</span>}
            </label>;
          })}
          {!filtered.length&&<p className="rate-empty">当前范围没有匹配的可选物料</p>}
        </div>
        {advice?.reason&&<div className="ae-advice" role="status">
          <span>{advice.reason}</span>
          {alternate&&<Button size="sm" variant="secondary" type="button" onClick={()=>{setSearch(alternate.code);pick(alternate);}}>选用{alternate.name}</Button>}
        </div>}
      </>}
      {chosen?.assemblyCount&&<div className="bom-line">按装配规则 · 每台 {chosen.assemblyCount} {chosen.unit}</div>}
      {automatic&&!configuration&&!chosen?.assemblyCount&&<label className="bom-auto"><input type="checkbox" checked={!custom}
        onChange={e=>setCustom(!e.target.checked)}/>按选配规则计算用量</label>}
      {!chosen?.assemblyCount&&(type==="quantity"||(picker&&(!automatic||custom)))&&<div className="bom-line">
        <span>{chosen?chosen.name+" · ":""}每台用量</span>
        <Counter label="每台用量" value={qty} update={setQty} unit={part?.unit} metre={part?.measure==="metre"}/>
      </div>}
      {assembly&&<>
        <div className="bom-options">
          <label><input type="radio" name="mode" checked={mode==="self"} onChange={()=>setMode("self")}/>总成核价，子件仅展开</label>
          <label><input type="radio" name="mode" checked={mode==="children"} onChange={()=>setMode("children")}/>子件汇总核价{priced?"，可另加加工费":""}</label>
          {mode==="children"&&priced&&<label>每套加工费（元）<input type="number" min="0" step=".0001"
            value={fee} placeholder="0" onChange={e=>setFee(e.target.value)}/></label>}
        </div>
        <label>每套组成<select aria-label="添加子件" value="" onChange={e=>{
          if(e.target.value)setParts([...parts,{id:e.target.value,qty:1}]);
        }}><option value="">＋ 选择可用子件</option>{pool.map(p=><option key={p.id} value={p.id}>{partText(p)}</option>)}</select></label>
        {parts.map((c,n)=>{
          const p=items.find(i=>i.id===c.id);
          return <div className="bom-line" key={c.id}>
            <span className="bom-fill">{p?partText(p):"失效子件 · "+c.id}</span>
            <Counter value={c.qty} label={"每套用量 "+(p?.name||c.id)} unit={p?.unit} metre={p?.measure==="metre"}
              update={value=>setParts(parts.map((v,i)=>i===n?{...v,qty:value}:v))}/>
            <button type="button" className="bom-icon" aria-label={"移除子件 "+(p?.name||c.id)}
              onClick={()=>setParts(parts.filter((_,i)=>i!==n))}><X size={15}/></button>
          </div>;
        })}
        {composition&&<small>取消总成可在「调整记录」恢复这一项。</small>}
      </>}
      <label>调整原因<input maxLength={180} value={reason} placeholder="选填，如客户要求、工艺调整" onChange={e=>setReason(e.target.value)}/></label>
    </fieldset>
    {error&&<div role="alert" className="mat-warning">{error}</div>}
    <footer className="bom-line">
      <Button variant="secondary" type="button" size="sm" disabled={busy} onClick={cancel}>取消</Button>
      <Button variant={type==="remove"?"danger":"primary"} type="submit" size="sm"
        disabled={busy||!!conflict||advice?.state==="blocked"||(picker&&!chosen)||(assembly&&!parts.length)}><Check size={15}/>{swap?"预览换装":cancelGroup?"确认取消整组":"确认"+actions[type]}</Button>
    </footer>
  </form>;
}
