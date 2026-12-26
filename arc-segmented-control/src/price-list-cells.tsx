import { useRef, type ReactNode } from "react";
import { BookOpenCheck, Box, CircleAlert, Ellipsis, FileText, Folder, History, MoveRight, Settings2 } from "lucide-react";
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
import { MaterialProgress } from "./material-zone-controls";
import { MaterialTags } from "./material-management";

type RowProps={row:Entry;manager:Manager;manage:boolean;info:MaterialCatalog};
type Detail={open:(p:PriceRecord,trigger:HTMLElement)=>void;preview:(p:PriceRecord)=>void};
const tones:Record<string,string>={"标配":"green","条件标配":"sky","选配":"violet","仅参考":"gray","待设置":"amber"};
const cabinetTones:Record<string,string>={"AE-101":"sky","AE-202":"violet",AE:"cyan",JA:"green",JE:"amber","*":"slate"};
const palette=["sky","violet","teal","orchid","green","rose"];

export function Identity({row,manager:m,manage,open,preview,code,selected}:Omit<RowProps,"info"|"row">&Detail&{
  row:Pick<Entry,"p"|"warnings">;code:boolean;selected:boolean;
}){
  const {p,warnings}=row;
  const title=[p.name,p.code,p.specification].filter(Boolean).join(" · ");
  return <div className="md-item" data-item={p.id} data-selected={selected||undefined}>
    {manage&&<Checkbox aria-label={"选择 "+title} checked={m.selected.includes(p.id)} onCheckedChange={()=>m.toggle(p.id)}/>}
    <Thumbnail key={posterKey(p)} item={p} preview={()=>preview(p)}/>
    <button type="button" className="md-name" title={title} aria-label={"查看 "+title} onClick={e=>open(p,e.currentTarget)}>
      <strong>{p.name}</strong>{code&&(p.code||p.modelCode)&&<small>{p.code||p.modelCode}</small>}
    </button>
    {!!warnings.length&&<Tooltip content={<span className="pc-tip">{warnings.join(" · ")}</span>}>
      <button type="button" className="md-alert" aria-label={warnings.join("、")} onClick={e=>open(p,e.currentTarget)}><CircleAlert/></button>
    </Tooltip>}
  </div>;
}

export function ScopeTags({row,info,manager:m,manage,trial}:RowProps&{trial?:string}){
  const {p}=row;
  const targets=p.targets?.length?p.targets:trial?[]:[""];
  const caption=[targets.length?row.cabinet:"",trial].filter(Boolean).join(" · ");
  // On a resized column show at most two readable pills. The tooltip always contains the whole scope.
  return <Tooltip content={<span className="pc-tip">{caption}{manage&&!m.batch&&<span>点击设置适用柜型</span>}</span>}>
    <button type="button" className="pc-tag pc-scopes" data-trial={trial||undefined} aria-label={"适用柜型 "+titleOf(p)+" "+caption}
      aria-disabled={!manage||m.batch} onClick={()=>{if(manage&&!m.batch)m.edit("scope",p);}}>
      {targets.slice(0,2).map(code=>{
        const index=Array.from(code).reduce((i,k)=>i+k.charCodeAt(0),0)%palette.length;
        const color=code?cabinetTones[code]??palette[index]:"gray";
        const label=code?targetName(info,code):"待分类";
        return <Badge key={code} pill size="sm" outline={!code} className="md-label" style={tint(color)}>{label}</Badge>;
      })}
      {targets.length>2&&<small>+{targets.length-2}</small>}
      {trial&&<small className="ae-trial-scope">{trial}</small>}
    </button>
  </Tooltip>;
}
export function Rule({row,manager:m,manage}:RowProps){
  const {p,configs,details,config}=row;
  const active=manage&&!m.batch&&p.selectable!==false;
  const summary=p.selectable===false?"仅作模型参考，不参与选料":config==="待设置"?"未设置专用规则，按选配处理":"";
  return <Tooltip side="left" content={<span className="pc-tip">
    <strong>{p.name} · {config}</strong>{summary}
    {details.map((text,i)=><span key={i}>{text}</span>)}
    {active&&<span>点击编辑配置规则</span>}
  </span>}>
    <button type="button" className="pc-tag" aria-label={"配置规则 "+titleOf(p)+" "+config} aria-disabled={!active}
      onClick={()=>{if(active)m.edit("standards",p);}}>
      <Badge pill size="sm" style={tint(tones[configs[0]])} className="md-label">{configs[0]}</Badge>
      {configs.length>1&&<small>+{configs.length-1}</small>}
    </button>
  </Tooltip>;
}
export function Actions({row,manager:m,manage,open,preview,info}:RowProps&Detail){
  const p=row.p;
  const target=useRef<HTMLDivElement>(null);
  const disabled=m.batch;
  function details(){
    const node=target.current?.closest("tr")?.querySelector<HTMLElement>(".md-name")??target.current;
    if(node)open(p,node);
  }
  return <div className="pc-more" ref={target}>
    <Menu title={"管理 "+titleOf(p)} icon align="end" trigger={<Ellipsis size={17}/>}>
      <strong>{titleOf(p)}</strong>
      <Command onClick={details}><FileText/>物料详情</Command>
      {p.meshUrl&&<Command onClick={()=>preview(p)}><Box/>预览模型</Command>}
      {manage&&!disabled&&<>
        <Command onClick={()=>m.review(p.id)}><BookOpenCheck/>查看装配</Command>
        <Command onClick={()=>m.edit("scope",p)}><Settings2/>适用柜型</Command>
        {p.selectable!==false&&<Command onClick={()=>m.edit("standards",p)}><Settings2/>配置规则</Command>}
        <Command onClick={()=>m.edit("category",p)}><Folder/>修改分类</Command>
        <Command onClick={()=>m.edit("move",p)}><MoveRight/>{p.kind==="accessory"?"移至采购件库":"移至自制件库"}</Command>
        <Command onClick={()=>m.edit("history",p)}><History/>变更记录</Command>
      </>}
      <MaterialProgress item={p} info={info} status={listProgress(row,info,m.filter)} full/>
    </Menu>
  </div>;
}

export function GridCard({row,manager:m,open,info,rate,face,evidence,trial}:RowProps&Detail&{rate:ReactNode;face:ReactNode;evidence?:ReactNode;trial?:string}){
  const {p}=row;
  return <Card className="price-card" title={p.name} description={[p.code,p.specification].filter(Boolean).join(" · ")}
    media={<div className="price-cover">
      <GridPoster key={posterKey(p)} item={p}/>
      {p.meshUrl&&<span className="price-3d-mark"><Box size={13}/>3D</span>}
    </div>}>
    {p.firstCategory&&<small className="pc-level">{p.firstCategory}</small>}
    {(rate||face)&&<div className="pc-card-prices">
      <div><small>{costLabel(p.kind)}</small>{rate}</div>
      <div><small>面价</small>{face}</div>
    </div>}
    <div className="zone-card-row">{evidence}<MaterialProgress item={p} info={info} status={listProgress(row,info,m.filter)}/></div>
    <MaterialTags item={p} info={info}/>{trial&&<small className="ae-trial-scope">{trial}</small>}{m.badge(p)}
    <button type="button" className="price-card-target" aria-label={(m.batch?"选择 ":"查看 ")+[p.name,p.code,p.specification].join(" ")}
      aria-pressed={m.batch?m.selected.includes(p.id):undefined}
      onClick={e=>m.batch?m.toggle(p.id):open(p,e.currentTarget)}/>
    {m.action(p)}
  </Card>;
}
