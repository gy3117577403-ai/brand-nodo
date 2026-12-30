import { useState, type ReactNode } from "react";
import { ChevronRight, Layers3, RotateCcw } from "lucide-react";
import Button from "./arc/button/button";
import { Input } from "./arc/input/input";
import { Select } from "./arc/select/select";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import type { Specs } from "./selection-api";
import type { Book, BoardKey, PanelCatalog, Profile } from "./series-data";

type Board=PanelCatalog["boards"][number];
type Picks=NonNullable<Specs["panelChoices"]>;
type Sheet={category?:string;grade?:string;thickness?:number;id?:string};
const stock=(f:Specs,k:string)=>f.sheetStock?.[k] as Sheet|undefined;
export const validGauge=(v:string)=>/^\d{1,2}(?:\.\d{1,4})?$/.test(v)&&Number(v)>0;
const permitted=(book:Book|undefined,code:string)=>book?.foundations?.material.find(m=>m.code===code)?.gauges??[];

export function GaugeField({f,book,profile,disabled,error,change,tools,ae}:{
  f:Specs;book?:Book;profile?:Profile;disabled:boolean;error:ReactNode;change:(value:string)=>void;tools:ReactNode;ae:boolean
}){
  const [open,toggle]=useState(false);
  const rule=ae?book?.panelCatalog?.boards.find(b=>b.key==="wrap"):undefined;
  const allowed=permitted(book,f.material);
  const standard=profile?.thickness||String(rule?.gauge||"");
  const matches=(v:string)=>(!allowed.length||allowed.some(g=>Number(g)===Number(v)))&&
    (!rule||Number(v)>=rule.min&&Number(v)<=rule.max);
  const quick=Array.from(new Set([...allowed,standard,...(rule?["1","1.2","1.5","2"]:[])]
    .filter(v=>validGauge(v)&&matches(v)).map(Number))).sort((x,y)=>x-y);
  const warning=f.thickness&&(!validGauge(f.thickness)||!matches(f.thickness));
  return <div className="sel-field tune-gauge" data-spec="thickness" onFocus={()=>toggle(true)}
    onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))toggle(false);}}
    onKeyDown={e=>{if(e.key==="Escape")toggle(false);}}>
    {tools}
    <Input label="箱体料厚 (mm)" required value={f.thickness} disabled={disabled} inputMode="decimal" autoComplete="off"
      onClick={()=>toggle(true)} aria-invalid={!!error||!!warning} onChange={e=>change(e.currentTarget.value.normalize("NFKC").trim())}/>
    {!disabled&&open&&quick.length>0&&<div className="tune-quick" role="group" aria-label="常用料厚">
      {quick.map(v=><button type="button" key={v} aria-pressed={Number(f.thickness)===v}
        title={Number(standard)===v?"系列默认":"选用 "+v+" mm"} onMouseDown={e=>e.preventDefault()}
        onClick={()=>{change(String(v));toggle(false);}}>{v}</button>)}
    </div>}
    {error||(warning&&<small className="sc-problem">{rule?"范围 "+rule.min+"–"+rule.max+" mm，须符合材质规格":"请核对板厚"}</small>)}
  </div>;
}

function prescribed(f:Specs,b:Board) {
  const s=stock(f,b.key);
  if(!s||f.panelChoices?.[b.key])return false;
  return !(b.key==="mount"&&f.salesGauge&&s.category==="galvanized"&&s.thickness===b.gauge&&Object.keys(s).length===2);
}

export function resolved(f:Specs,b:Board,picks:Picks=f.panelChoices??{}) {
  const s=prescribed(f,b)?stock(f,b.key):undefined;
  const selected=picks[b.key];
  const base=b.group==="body"&&b.key!=="brace";
  const gauge=base?f.thickness:String(b.gauge);
  const code=s?.grade||(s?.category==="cold_rolled"?"冷轧板":s?.category==="galvanized"?"SGCC":s?.category==="stainless"?"不锈钢板":undefined);
  return {material:code||selected?.material||(b.key==="mount"?"SGCC":f.material),
    thickness:s?.thickness!=null?String(s.thickness):selected?.thickness??gauge,gauge,base};
}
export function panelIssue(f:Specs,book:Book|undefined,b:Board,picks:Picks) {
  if(!picks[b.key])return "";
  const {material,thickness}=resolved(f,b,picks);
  if(!validGauge(thickness)||+thickness<b.min||+thickness>b.max)return b.label+"应为 "+b.min+"–"+b.max+" mm";
  const allowed=permitted(book,material);
  return allowed.length&&!allowed.some(n=>+n===+thickness)?b.label+"可选 "+allowed.join(" / ")+" mm":"";
}

export function PanelEditor({book,f,disabled,apply,grades}:{
  book?:Book;f:Specs;disabled:boolean;apply:(v:Picks)=>void;grades?:string[]
}) {
  const [draft,edit]=useState<Picks>();
  const catalog=book?.panelCatalog;
  if(!catalog)return null;
  const {boards,metals}=catalog;
  const original=f.panelChoices??{};
  const picks=draft??original;
  const ready=f.cabinetMaterial&&validGauge(f.thickness);
  const available=Object.keys(metals).filter(code=>code==="SGCC"||((!grades?.length||grades.includes(code))&&
    book?.foundations?.material.some(r=>r.code===code&&r.available&&r.active)));
  const issues=boards.map(b=>panelIssue(f,book,b,picks)).filter(Boolean);
  const changed=boards.filter(b=>original[b.key]||prescribed(f,b));
  function update(k:BoardKey,patch?:Picks[BoardKey]){
    const next={...picks},value=patch?{...next[k],...patch}:{};
    if(!value.material)delete value.material;
    if(value.thickness===undefined)delete value.thickness;
    if(Object.keys(value).length)next[k]=value;
    else delete next[k];
    edit(next);
  }
  const close=()=>edit(undefined);
  return <>
    <button type="button" className="tune-panel-open" disabled={!ready&&!changed.length}
      title={ready?"查看板件和板料价格关联":"请先选择柜体材质与料厚"} onClick={()=>edit(original)}>
      <Layers3 size={15}/>板件配置<span>{changed.length?changed.map(b=>{
        const v=resolved(f,b);
        return b.label+" "+(original[b.key]?.material||prescribed(f,b)?v.material+" ":"")+v.thickness;
      }).join(" · ")+" mm":"跟随标配"}</span><ChevronRight size={14}/>
    </button>
    {!draft&&issues.length>0&&<small role="alert" className="sc-problem">{issues[0]}</small>}
    {draft&&<Dialog open onOpenChange={v=>{if(!v)close();}}>
      <DialogContent className="arc-workbench-theme sc-dialog tune-dialog" title="板件配置" closeLabel="关闭板件配置"
        aria-describedby={undefined} onKeyDown={e=>{if(e.key!=="Tab")e.stopPropagation();}}>
        <div className="tune-content">
          <div className="tune-lead">{disabled?"已按技术明细锁定":f.material+" · 箱体 "+f.thickness+" mm"}<span>板厚单位 mm</span></div>
          {boards.map(b=>{
            const pick=draft[b.key];
            const fixed=prescribed(f,b)||disabled;
            const {material,thickness,gauge,base}=resolved(f,b,draft);
            const cost=metals[material];
            const issue=panelIssue(f,book,b,draft);
            const options=[{value:"auto",label:b.key==="mount"?"标准镀锌板":"随箱体 · "+(f.material||"—")},
              ...available.filter(v=>v!=="SGCC"||b.key!=="mount").map(v=>({value:v,label:metals[v].label}))];
            if(pick?.material&&!options.some(o=>o.value===pick.material))options.push({value:pick.material,label:pick.material+"（原记录）"});
            return <div className="tune-board" key={b.key} data-custom={!!pick}>
              <div><strong>{b.label}</strong><small>{prescribed(f,b)?"技术指定":pick?"单独指定":base?"随箱体":"模板 "+b.gauge}</small></div>
              {fixed?<span>{material} · {thickness} mm</span>:<>
                <Select label={b.label+"材质"} hideLabel options={options} value={pick?.material||"auto"}
                  onValueChange={v=>update(b.key,{material:v==="auto"?undefined:v})}/>
                <Input label={b.label+"料厚"} inputMode="decimal" value={pick?.thickness??""} placeholder={gauge}
                  aria-invalid={!!issue} onChange={e=>update(b.key,{thickness:e.currentTarget.value.normalize("NFKC").trim()||undefined})}/>
              </>}
              <small title={cost?.source||cost?.issue}>{prescribed(f,b)?"按明细":cost?.issue?"待补价":cost?.unitPrice!=null?"¥"+cost.unitPrice+"/kg":"按价格库"}</small>
              <button type="button" disabled={fixed||!pick} title={"恢复"+b.label} aria-label={"恢复"+b.label} onClick={()=>update(b.key)}><RotateCcw size={14}/></button>
              {issue&&<small className="sc-problem" role="alert">{issue}</small>}
            </div>;
          })}
        </div>
        <div className="tune-actions">
          <Button variant="ghost" type="button" disabled={disabled||!Object.keys(draft).length} onClick={()=>edit({})}>恢复标配</Button>
          <Button variant="secondary" type="button" onClick={close}>取消</Button>
          <Button type="button" disabled={disabled||!ready||!!issues.length||JSON.stringify(original)===JSON.stringify(draft)}
            onClick={()=>{apply(draft);close();}}>应用配置</Button>
        </div>
      </DialogContent>
    </Dialog>}
  </>;
}


export function SavedPanels({fields:f}:{fields:Specs}){
  const names={wrap:"围板",top:"顶板",bottom:"底板",door:"门板",mount:"安装板",brace:"门内加强件"};
  const entries=(Object.keys(names) as BoardKey[]).flatMap(key=>{
    const value=stock(f,key);
    if(!value||!f.panelChoices?.[key])return [];
    const label=value.grade||({cold_rolled:"冷轧板",galvanized:"镀锌板",stainless:"不锈钢板"} as Record<string,string>)[value.category??""]||"";
    return [<div key={key}><dt>{names[key]}</dt><dd>{label} · {value.thickness} mm</dd></div>];
  });
  return entries.length?<section className="sel-surface-fields" aria-label="板件配置"><h3>板件配置</h3><dl>{entries}</dl></section>:null;
}
