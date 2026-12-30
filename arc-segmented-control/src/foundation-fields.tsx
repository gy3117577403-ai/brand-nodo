import { useRef, useState, type ReactNode } from "react";
import { BookOpen, Check, X } from "lucide-react";
import { Dialog, DialogContent, DialogTrigger } from "./arc/dialog/dialog";
import { Input } from "./arc/input/input";
import { Select } from "./arc/select/select";
import { FoundationLibrary, display, normalize, remember } from "./foundation-library";
import { foundationNames, materials, type Foundation, type RecordOption, type useSeriesBook } from "./series-data";
import type { Specs } from "./selection-api";

type Source=ReturnType<typeof useSeriesBook>;
type Patch=Partial<Record<Foundation,string>>;
type Props={
  besideMaterial?:ReactNode; afterMaterial?:ReactNode;
  source:Source;fields:Specs;ae:boolean;grades?:string[];disabled:boolean;problem:string|null;
  personal?:string[];apply:(patch:Patch)=>void;tools:(key:Foundation)=>ReactNode;hint?:(key:Foundation)=>ReactNode;
};
const kinds=Object.keys(foundationNames) as Foundation[];
const other=":nodo-temporary-color:";
const clear=":nodo-clear-color:";

function LibraryButton({source,kind,disabled,value,allowed,pick}:{
  source:Source;kind:Foundation;disabled:boolean;value:string;allowed:(row:RecordOption)=>string;pick:(code:string)=>void;
}) {
  const [open,toggle]=useState(false);
  const guard=useRef<((fn:()=>void)=>void)|null>(null);
  function close(){
    if(guard.current)guard.current(()=>toggle(false));else toggle(false);
  }
  const title=foundationNames[kind]+"库";
  return <Dialog open={open} onOpenChange={v=>{if(v){toggle(true);source.refresh();}else close();}}>
    <DialogTrigger asChild><button type="button" className="sc-launch" title={"打开"+title}
      aria-label={title} disabled={disabled}><BookOpen size={14} strokeWidth={1.75}/></button></DialogTrigger>
    <DialogContent className="arc-workbench-theme sc-dialog" title={title} aria-describedby={undefined}
      closeLabel={"关闭"+title} onKeyDown={e=>{if(e.key!=="Tab")e.stopPropagation();}}>
      <FoundationLibrary kind={kind} source={source} guard={guard}
        picker={{value,allowed,close,choose:r=>{pick(r.code);toggle(false);}}}/>
    </DialogContent>
  </Dialog>;
}

export function FoundationFields({source,fields:f,disabled,problem,apply,grades,ae,personal,tools,hint,besideMaterial,afterMaterial}:Props) {
  const [custom,write]=useState<string>();
  const [warning,ask]=useState<{patch:Patch;kind:Foundation;reason:string;before:string;revision?:number}>();
  const [error,report]=useState("");
  const {book}=source;
  const data=book?.foundations;
  const current={material:normalize("material",f.material),finish:normalize("finish",f.finish),color:normalize("color",f.color)};
  const find=(k:Foundation,v=current[k])=>data?.[k].find(r=>r.code===v);
  const snapshot=JSON.stringify([f.series,current,f.thickness,...kinds.map(k=>find(k)?.revision)]);
  const material=find("material");
  const gaugeMismatch=(r?:RecordOption)=>!!(f.thickness&&r?.gauges?.length&&!r.gauges.some(g=>Number(g)===Number(f.thickness)));
  function blocked(k:Foundation,r:RecordOption) {
    if(!r.active)return "已停用";
    if(k==="material"){
      if((ae&&!materials.includes(r.code))||(grades?.length&&!grades.includes(r.code)))return "不适用当前系列";
      if(!r.available)return "请先在板材材质库维护单价";
    }
    if(k==="color"&&current.finish==="无")return "当前不喷涂";
    const value=k==="color"?current.finish:current.material;
    if(value&&r.allow?.length&&!r.allow.includes(value))return k==="color"?"不适用当前工艺":"不适用当前材质";
    return "";
  }
  function commit(k:Foundation,patch:Patch) {
    ask(undefined);report("");write(undefined);
    if(book&&patch[k]&&find(k,patch[k]))remember(book,k,patch[k]!);
    apply(patch);
  }
  function pick(k:Foundation,code:string,confirmed=false) {
    if(disabled||source.error||!book)return;
    report("");ask(undefined);
    if(code===other){write(f.color||"");return;}
    if(code===clear)code="";
    const key=normalize(k,code);
    const row=find(k,key);
    if(row&&blocked(k,row)){report(blocked(k,row));return;}
    if(key===current[k]){write(undefined);return;}
    if(!row&&k!=="color"){report("档案已更新，请重新选择。");return;}
    if(k==="color"&&key&&current.finish==="无"){report("不喷涂时无需色号。");return;}
    const patch:Patch={[k]:row?.code??code.trim()};
    const reasons:string[]=[];
    const process=find("finish"),color=find("color");
    if(k==="material"){
      if(gaugeMismatch(row))reasons.push("保留当前料厚，请改为 "+row!.gauges!.join(" / ")+" mm");
      if(process?.allow?.length&&!process.allow.includes(key)){
        patch.finish="";patch.color="";reasons.push("原工艺不适用，将清除表面处理和色号");
      }
    }
    if(k==="finish"&&current.color&&(key==="无"||(color?.allow?.length&&!color.allow.includes(key)))){
      patch.color="";reasons.push("原色号不适用，将清除色号");
    }
    if(reasons.length&&(!confirmed||row?.revision!==warning?.revision)){
      ask({kind:k,patch,reason:reasons.join("。"),before:snapshot,revision:row?.revision});
      return;
    }
    commit(k,patch);
  }
  const gaugeIssue=gaugeMismatch(material);
  return <section className="fd-fields" aria-label="柜体材质、表面处理和色号">
    {kinds.map(k=>{
      const title=foundationNames[k],value=current[k],selected=find(k),isColor=k==="color";
      const opts=(data?.[k]||[]).filter(r=>!blocked(k,r)).map(r=>({
        value:r.code,label:display(k,r),disabled:false,
        icon:r.swatch?<span className="fd-dot" style={{backgroundColor:r.swatch}}/>:undefined,
      }));
      if(isColor&&personal&&current.finish!=="无"){
        for(const code of personal){
          const key=normalize("color",code);
          if(key&&!find(k,key)&&!opts.some(r=>r.value===key))opts.push({value:key,label:code,disabled:false,icon:undefined});
        }
      }
      const old=value&&!opts.some(o=>o.value===value);
      if(old)opts.unshift({value,label:f[k]+(selected||!isColor?"（原记录）":""),disabled:true,icon:undefined});
      if(isColor){
        if(current.finish!=="无")opts.push({value:other,label:"自定义色号 · 仅本单",disabled:false,icon:undefined});
        if(value)opts.push({value:clear,label:"清除色号",disabled:false,icon:undefined});
      }
      const off=isColor&&current.finish==="无"&&!current.color;
      const item=<div key={k} className="sel-field sc-field" data-spec={k} title={selected?display(k,selected)+" · "+selected.link:f[k]}>
        <div className="sc-label"><span>{title}{!isColor&&<i aria-hidden>*</i>}</span>
          <LibraryButton kind={k} value={value} disabled={disabled} source={source} allowed={r=>blocked(k,r)} pick={v=>pick(k,v)}/>
          {tools(k)}
        </div>
        {isColor&&custom!==undefined?<div className="fd-custom"
          onBlur={e=>{
            if(e.currentTarget.contains(e.relatedTarget as Node|null)||!custom.trim())return;
            pick(k,custom);
          }}>
          <Input label="本单色号" placeholder="输入本单色号" autoFocus maxLength={80} value={custom}
            onChange={e=>write(e.currentTarget.value)} disabled={disabled}
            onKeyDown={e=>{
              if(e.nativeEvent.isComposing)return;
              if(e.key==="Escape"){e.preventDefault();e.stopPropagation();write(undefined);report("");}
              if(e.key==="Enter"){e.preventDefault();e.stopPropagation();if(custom.trim())pick(k,custom);}
            }}/>
          <button type="button" title="应用本单色号" disabled={!custom.trim()||disabled} onClick={()=>pick(k,custom)}><Check size={15}/></button>
          <button type="button" title="取消" onClick={()=>{write(undefined);report("");}}><X size={14}/></button>
        </div>:<Select label={title} hideLabel className="sc-select" popupClassName="sc-options" options={opts}
          value={value} disabled={disabled||!!source.error||!data||off||!opts.length}
          aria-invalid={problem===k}
          placeholder={off?"无需色号":!data?"读取中…":!opts.length?"暂无适用项":"选择"+title}
          onValueChange={v=>pick(k,v)}/>}
        {k==="material"&&gaugeIssue&&<small className="sc-problem">可选料厚 {material?.gauges?.join(" / ")} mm</small>}
        {hint?.(k)}
      </div>;
      return k==="material"&&besideMaterial?<div className="sp-metals" key={k}>
        <div className="sp-pair">{item}{besideMaterial}</div>{afterMaterial}
      </div>:item;
    })}
    {warning&&warning.before===snapshot&&<div className="fd-warning" role="alert">
      <span>{warning.reason}。</span>
      <button type="button" onClick={()=>ask(undefined)}>取消</button>
      <button type="button" disabled={disabled} onClick={()=>pick(warning.kind,warning.patch[warning.kind]!,true)}>确认切换</button>
    </div>}
    {error&&<small role="alert" className="sc-problem">{error}</small>}
  </section>;
}
