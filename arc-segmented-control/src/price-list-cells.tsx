import { useRef, type ReactNode } from "react";
import { BookOpenCheck, Box, Factory, ShoppingBag, CircleAlert, Ellipsis, FileText, Folder, History, MoveRight } from "lucide-react";
import { Badge } from "./arc/badge/badge";
import { Checkbox } from "./arc/checkbox/checkbox";
import Tooltip from "./arc/tooltip/tooltip";
import { Card } from "./arc/card/card";
import { Thumbnail, GridPoster, posterKey, tint } from "./mount-directory-parts";
import { Menu } from "./mount-directory-filters";
import { costLabel, listProgress, targetName, type Entry } from "./price-list-data";
import { Command, type Manager } from "./price-list-filters";
import type { MaterialCatalog, PriceRecord } from "./price-library-api";
import { titleOf } from "./standard-config";
import { specificationCategory, specificationLabel } from "./material-cost";
import { MaterialProgress } from "./material-zone-controls";

import type {Layer} from "./material-hub";
import {isAE,sourceLabel} from "./material-hub-data";
type RowProps={launch?:(layer:Layer)=>void;row:Entry;manager:Manager;manage:boolean;info:MaterialCatalog};
type Detail={open:(p:PriceRecord,trigger:HTMLElement,edit?:boolean)=>void;preview:(p:PriceRecord)=>void};
const tones:Record<string,string>={"标配":"green","条件标配":"sky","选配":"violet","仅参考":"gray","待设置":"amber"};
const listedCode=(p:PriceRecord,group?:Entry["group"])=>group?.paired?"1 套 · 2 根":p.code||p.modelCode;
export function Identity({row,manager:m,manage,open,preview,selected,code}:Omit<RowProps,"info"|"row">&Detail&{
  row:Pick<Entry,"p"|"warnings">&Partial<Pick<Entry,"name"|"review"|"group">>;selected:boolean;code?:boolean;
}){
  const {p,warnings,group,name=p.name}=row;
  const target=useRef<HTMLButtonElement>(null);
  const caption=listedCode(p,group);
  const title=[name,caption,group?.paired?"":specificationLabel(p)].filter(Boolean).join(" · ");
  return <div className="md-item" data-item={p.id} data-selected={selected||undefined} data-grouped={!!group||undefined}>
    {manage&&<Checkbox aria-label={"选择 "+title} disabled={!!group?.paired}
      title={group?.paired?"请在分件档案中分别维护":undefined} checked={m.selected.includes(p.id)} onCheckedChange={()=>m.toggle(p.id)}/>}
    <Thumbnail key={posterKey(p)} item={name===p.name?p:{...p,name}}
      preview={()=>group?.paired&&target.current?open(p,target.current):preview(p)}/>
    <button ref={target} type="button" className="md-name" title={title} aria-label={"查看 "+title} onClick={e=>open(p,e.currentTarget)}>
      <strong>{name}</strong>
      {(group?.paired||code)&&<small>{caption}</small>}
    </button>
    <span className="mr-source" title={sourceLabel(p)} aria-label={sourceLabel(p)} role="img">
      {p.kind==="auxiliary"?<ShoppingBag size={13}/>:<Factory size={13}/>}
    </span>
    {!!warnings.length&&<Tooltip content={<span className="pc-tip">{warnings.join(" · ")}</span>}>
      <button type="button" className="md-alert" aria-label={warnings.join("、")} onClick={e=>open(p,e.currentTarget)}>
        {row.review?<span className="pc-review">待核</span>:<CircleAlert/>}
      </button>
    </Tooltip>}
  </div>;
}

export function ScopeTags({row,info,manager:m,manage,trial}:RowProps&{trial?:string}){
  const {p}=row;
  const targets=p.targets?.length?Array.from(new Set(p.targets.map(k=>isAE(k)?"AE":k))):trial?[]:[""];
  const caption=[targets.length?row.cabinet:"",trial].filter(Boolean).join(" · ");
  // On a resized column show at most two readable pills. The tooltip always contains the whole scope.
  const active=manage&&!m.batch&&!row.group?.paired;
  return <Tooltip content={<span className="pc-tip">{caption}{active&&<span>点击设置适用柜型</span>}</span>}>
    <button type="button" className="pc-tag pc-scopes" data-trial={trial||undefined} aria-label={"适用柜型 "+(row.group?.name??titleOf(p))+" "+caption}
      aria-disabled={!active} onClick={()=>{if(active)m.edit("scope",p);}}>
      {targets.slice(0,2).map(code=>{
        const color=code&&code!=="*"?"teal":"gray";
        const label=code?targetName(info,code):"未关联";
        return <Badge key={code} pill size="sm" outline={!code} className="md-label" style={tint(color)}>{label}</Badge>;
      })}
      {targets.length>2&&<small>+{targets.length-2}</small>}
      {trial&&<small className="ae-trial-scope">{trial}</small>}
    </button>
  </Tooltip>;
}
export function Rule({row,manager:m,manage,matched}:RowProps&{matched?:PriceRecord}){
  const {configs,details,config}=row;
  const p=matched??row.p;
  const tree=!!p.standard?.trees;
  const active=manage&&!m.batch&&p.selectable!==false&&(!row.group?.paired||tree);
  const summary=p.selectable===false?"仅作模型参考，不参与选料":config==="待设置"?
    (p.standard?.trees?"未加入标准配置库":"未设置专用规则，按选配处理"):"";
  return <Tooltip side="left" content={<span className="pc-tip">
    <strong>{row.name} · {config}</strong>{summary}
    {details.map((text,i)=><span key={i}>{text}</span>)}
    {active&&<span>{tree?"查看标准配置库":"点击编辑配置规则"}</span>}
  </span>}>
    <button type="button" className="pc-tag" aria-label={"配置规则 "+(row.group?.name??titleOf(p))+" "+config} aria-disabled={!active}
      onClick={()=>{if(active)m.edit("standards",p);}}>
      <Badge pill size="sm" style={tint(tones[configs[0]])} className="md-label">{configs[0]}</Badge>
      {configs.length>1&&<small>+{configs.length-1}</small>}
    </button>
  </Tooltip>;
}
export function Actions({row,manager:m,manage,open,info,launch}:RowProps&Detail){
  const p=row.p;
  const target=useRef<HTMLDivElement>(null);
  const disabled=m.batch;
  function details(){
    const node=target.current?.closest("tr")?.querySelector<HTMLElement>(".md-name")??target.current;
    if(node)open(p,node,!row.group?.paired&&!disabled&&p.editable);
  }
  const title=row.group?.name??row.name;
  if(row.group?.paired)return <div className="pc-more" ref={target}>
    <button className="md-icon" type="button" aria-label={"查看"+title+"分件"} title="查看分件" onClick={details}><FileText size={16}/></button>
  </div>;
  return <div className="pc-more" ref={target}>
    <Menu title={"管理 "+title} icon align="end" trigger={<Ellipsis size={17}/>}>
      <strong>{title} · {sourceLabel(p)}</strong>
      <Command onClick={details}><FileText/>{!disabled&&p.editable?"编辑资料":"物料详情"}</Command>
      {manage&&!disabled&&<>
        {(!m.active||isAE(m.filter))&&<Command onClick={()=>m.review(p.id)}><BookOpenCheck/>装配与规则</Command>}
        <Command onClick={()=>launch?.({mode:"classify",items:[p]})}><Folder/>结构分类</Command>
        {m.active&&!p.targets?.includes("*")&&<Command onClick={()=>m.associate([p],m.filter,"remove")}><MoveRight/>移出当前柜型</Command>}
        <Command onClick={()=>m.edit("move",p)}><MoveRight/>{p.kind==="accessory"?"移至采购件库":"移至自制件库"}</Command>
        <Command onClick={()=>m.edit("history",p)}><History/>变更记录</Command>
        {!m.filter&&info.canRetire&&!p.targets?.length&&!p.kitId&&p.selectable!==false&&
          <Command onClick={()=>launch?.({mode:"retire",items:[p]})}><Folder/>停用物料</Command>}
      </>}
    </Menu>
  </div>;
}

export function GridCard({specPicker,row,manager:m,open,info,rate,face,evidence,trial,manage,launch,preview}:RowProps&Detail&{specPicker?:ReactNode;rate:ReactNode;face:ReactNode;evidence?:ReactNode;trial?:string}){
  const {p,group,name}=row;
  const batch=m.batch&&!group?.paired;
  const caption=group?.paired?listedCode(p,group):specPicker?sourceLabel(p):row.spec;
  return <Card className="price-card" title={name} description={caption}
    media={<div className="price-cover">
      <GridPoster key={posterKey(p)} item={p}/>
      {row.review&&<span className="pc-review" title={row.review}>{row.review.split(" · ")[0]}</span>}
      {p.meshUrl&&<span className="price-3d-mark"><Box size={13}/>3D</span>}
    </div>}>
    {specificationCategory(p)&&<small className="pc-level">{p.firstCategory}</small>}
    {specPicker}
    {(rate||face)&&<div className="pc-card-prices">
      <div><small>{costLabel(p.kind)}</small>{rate}</div>
      <div><small>面价</small>{face}</div>
    </div>}
    <div className="zone-card-row">{evidence}<MaterialProgress item={p} info={info} status={listProgress(row,info,m.filter).filter(value=>value!=="待定价")}/></div>
    {!m.filter&&<ScopeTags row={row} manager={m} manage={manage} info={info}/>}{trial&&<small className="ae-trial-scope">{trial}</small>}{!group?.paired&&m.badge(p)}
    <button type="button" className="price-card-target" aria-label={(batch?"选择 ":"查看 ")+name+" "+caption}
      aria-pressed={batch?m.selected.includes(p.id):undefined}
      onClick={e=>batch?m.toggle(p.id):open(p,e.currentTarget)}/>
    {!group?.paired&&(batch?m.action(p):<Actions row={row} manager={m} manage={manage} info={info}
      launch={launch} open={open} preview={preview}/>)}
  </Card>;
}
