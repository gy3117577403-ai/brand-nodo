import { useState, type MouseEventHandler, type ReactNode } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Box, Boxes, Check, Columns3, FileStack, FolderCog, FolderSearch, History,
  ListChecks, PanelLeft, RotateCcw, Settings2, SlidersHorizontal, Table2, Tag } from "lucide-react";
import Button from "./arc/button/button";
import { Checkbox } from "./arc/checkbox/checkbox";
import { SearchField } from "./arc/search-field/search-field";
import Segments from "./arc/segmented-control/segmented-control";
import { Menu } from "./mount-directory-filters";
import { ModelAudit } from "./model-audit";
import type { useMaterials } from "./material-management";
import { progressOptions } from "./material-zone";
import { type MaterialCatalog, type ModelKind, type PriceRecord } from "./price-library-api";
import { costLabel, defaults, type Layout, type Query } from "./price-list-data";

export type Manager=ReturnType<typeof useMaterials>;
import {isAE} from "./material-hub-data";
import type {Layer} from "./material-hub";
type Props={
  rememberMode:(mode:string)=>void;
  launch:(layer:Layer)=>void; compact:boolean;condense:(on:boolean)=>void;
  supplies?:boolean;
  specificationKey:(p:PriceRecord)=>string;
  info:MaterialCatalog; kind:ModelKind; manager:Manager; manage:boolean;hidden:boolean;canMaintain:boolean;
  query:Query;update:(q:Partial<Query>)=>void;layout:Layout;arrange:(l:Partial<Layout>)=>void;
  list:boolean;showList:(on:boolean)=>void;rows:PriceRecord[];categories:string[];reset:()=>void;
  firstCategories:string[];tryCost?:(origin:HTMLButtonElement)=>void;
  order:string;orderBy:(byCode:boolean)=>void;
};
export function Command({children,onClick,active,disabled}:{children:ReactNode;onClick:MouseEventHandler<HTMLButtonElement>;active?:boolean;disabled?:boolean}){
  return <Popover.Close asChild>
    <Button type="button" size="sm" variant="ghost" disabled={disabled} data-current={active||undefined} onClick={onClick}>
      {children}{active&&<Check size={14}/>}
    </Button>
  </Popover.Close>;
}
export function CatalogTools({query,update,list,showList,compact,condense,rememberMode,tryCost}:Props){
  return <div className="price-toolbar pc-top">
    <div className="md-search"><SearchField label="搜索物料" placeholder="名称、型号、编码、规格或分类"
      clearLabel="清空搜索" value={query.text} onValueChange={text=>update({text})}/></div>
    {tryCost&&<Button type="button" size="sm" variant="secondary" onClick={e=>tryCost(e.currentTarget)}>成本试算</Button>}
    <Segments className="pc-view" label="显示方式" value={list?compact?"紧凑":"列表":"图库"}
      onValueChange={v=>{rememberMode(v);condense(v==="紧凑");showList(v!=="图库");}}
      options={["列表","紧凑","图库"].map(label=>({value:label,label}))}/>
  </div>;
}

function Single({title,value,values,change}:{title:string;value:string;values:string[];change:(v:string)=>void}){
  return <Menu title={title} active={!!value} trigger={<span>{value||title}</span>}>
    {["",...values].map(v=><Command key={v} active={v===value} onClick={()=>change(v)}>{v==="选配"?"选配（含默认）":v||"全部"}</Command>)}
  </Menu>;
}
function PriceFilters({query:q,update,kind,supplies}:Props){
  const self=kind==="accessory";
  const count=[q.rate,q.formula,q.face].filter(Boolean).length;
  function field(key:"rate"|"formula"|"face",label:string,options:string[]){
    return <fieldset className="pc-price-filter"><legend>{label}</legend>
      {["",...options].map(v=><Button key={v} type="button" size="sm" variant="ghost"
        aria-pressed={v===q[key]} onClick={()=>update({[key]:v})}>{v||"全部"}</Button>)}
    </fieldset>;
  }
  return <Menu title="价格状态" active={!!count} trigger={<span>价格状态{count?" "+count:""}</span>}>
    {field("rate",q.origin==="all"?"价格":supplies?"单价":costLabel(kind),["已定价","待定价",...self?["公式价"]:[],"业务价","参考价"])}
    {self&&field("formula","成本公式",["已匹配","待匹配"])}
    {field("face","面价",["已定面价","待补面价","待核对"])}
    <footer><Button size="sm" variant="ghost" onClick={()=>update({rate:"",formula:"",face:""})}>清空</Button>
      <Popover.Close asChild><Button size="sm">完成</Button></Popover.Close></footer>
  </Menu>;
}
function MoreFilters({query:q,hidden,update,order,orderBy,firstCategories,kind,supplies}:Props) {
  const n=q.progress.length+Number(!!q.mesh)+Number(!!q.firstCategory);
  function check(v:string,on:boolean){
    const keep=q.progress.filter(k=>k!==v&&k!=="已完成"&&v!=="已完成");
    update({progress:on?[...keep,v]:keep});
  }
  return <Menu title="更多筛选" active={!!n} trigger={<><SlidersHorizontal size={15}/><span>筛选{n?" "+n:""}</span></>}>
    <strong>目录排序</strong>
    <Segments label="目录排序" value={order} onValueChange={v=>orderBy(v==="code")}
      options={[...hidden?[]:[{value:"priced",label:"已定价优先"}],{value:"code",label:"按型号排序"}]}/>
    {!supplies&&<label className="pc-class-filter">原档分类
      <select value={q.firstCategory} onChange={e=>update({firstCategory:e.target.value})}>
        <option value="">全部分类</option>
        {firstCategories.map(v=><option value={v} key={v}>{v}</option>)}
      </select>
    </label>}
    <strong>模型状态</strong>
    <Segments label="模型状态" value={q.mesh} onValueChange={mesh=>update({mesh})}
      options={["","有三维","暂无三维",...(kind==="accessory"?["待核"]:[])].map(value=>({value,label:value||"全部"}))}/>
    <strong>完善状态</strong>
    {progressOptions.filter(v=>!hidden||(v!=="待定价"&&v!=="已完成")).map(v=>
      <Checkbox key={v} label={v} checked={q.progress.includes(v)} onCheckedChange={on=>check(v,!!on)}/>
    )}
    <footer><Button size="sm" variant="ghost" onClick={()=>update({progress:[],mesh:"",firstCategory:""})}>清空</Button>
      <Popover.Close asChild><Button size="sm">完成</Button></Popover.Close></footer>
  </Menu>;
}

function Columns({layout,arrange,hidden,manage,kind,supplies}:Props){
  const choices=[["code","型号 / 编码"],["spec","规格 / 材质"],...hidden?[]:[["price",supplies?"单价":costLabel(kind)],["face","面价"]],...manage?[["assembly","装配状态"]]:[]];
  return <Menu title="列设置" icon align="end" trigger={<Columns3 size={16}/>}>
    <strong>显示列</strong>
    {choices.map(([id,label])=><Checkbox key={id} label={label} checked={!layout.hidden.includes(id)}
      onCheckedChange={on=>arrange({hidden:on?layout.hidden.filter(k=>k!==id):[...layout.hidden,id]})}/>)}
    <small>拖动表头分隔线调整列宽，双击复位</small>
    <footer><Button size="sm" variant="ghost" onClick={()=>arrange({...defaults,collapsed:layout.collapsed})}>
      <RotateCcw size={14}/>恢复默认</Button>
      <Popover.Close asChild><Button size="sm">完成</Button></Popover.Close></footer>
  </Menu>;
}
function Operations({supplies,manager:m,canMaintain,manage,rows,kind}:Props){
  const [audit, showAudit] = useState(false);
  return <><Menu title="更多操作" trigger="更多操作" align="end">
    {canMaintain&&<Command disabled={!rows.some(p=>p.editable&&p.selectable!==false)} onClick={m.rates}><Tag/>批量录价</Command>}
    {manage&&<Command onClick={()=>m.batchMode(!m.batch)}><ListChecks/>{m.batch?"退出批量":"批量管理"}</Command>}
    <Command onClick={m.standard}><Boxes/>标配预览</Command>
    <Command onClick={m.bom}><Table2/>非标与 BOM</Command>
    {manage&&<>
      {(!m.active||isAE(m.filter))&&<Command onClick={m.test}><Box/>装配试装</Command>}
      <Command onClick={()=>showAudit(true)}><FolderSearch/>模型查重</Command>
      <Command onClick={()=>m.edit("history")}><History/>变更记录</Command>
      {!supplies&&<><Command onClick={e=>m.openDirectory(e.currentTarget,{tab:"category",scope:kind})}><FolderCog/>用途分类管理</Command>
      <Command onClick={e=>m.openDirectory(e.currentTarget)}><Settings2/>目录管理</Command></>}
    </>}
  </Menu>
    {manage&&audit&&<ModelAudit close={()=>showAudit(false)}/>}
  </>;
}
export function Filters(props:Props){
  const {manager:m,manage,hidden,query:q,update,arrange,layout,rows,list,reset}=props;
  const chips=(["rate","formula","face","firstCategory","mesh"] as const).filter(k=>q[k]&&(!hidden||k==="firstCategory"||k==="mesh"));
  const captions={rate:props.supplies?"单价":costLabel(props.kind),formula:"成本公式",face:"面价",firstCategory:props.supplies?"产品分类":"原档分类",mesh:"模型状态"};
  const filtered=q.affiliation||q.supplyKind||q.automatic||q.category||q.text||chips.length||q.config||q.progress.length||q.assembly;
  const category=q.category===":reference"?"参考模型":q.category===":pending"?(props.supplies?"产品待分类":"附件分类"):q.category;
  const label=layout.collapsed?"展开分类":"收起分类";
  return <>
    <div className="md-bar pc-actions">
      <Button type="button" size="sm" variant="ghost" className="md-icon" aria-label={label} title={label}
        aria-expanded={!layout.collapsed} onClick={()=>arrange({collapsed:!layout.collapsed})}><PanelLeft size={16}/></Button>
      <Single title="配置属性" value={q.config} values={["标配","条件标配","选配","仅参考","待设置"]} change={config=>update({config})}/>
      {!hidden&&<PriceFilters {...props}/>}
      <MoreFilters {...props}/>
      <small role="status">{m.adding?"可添加 ":""}{rows.length} 项</small>
      {!!filtered&&<Button size="sm" className="md-icon" variant="ghost" title="清空筛选" aria-label="清空筛选" onClick={reset}><RotateCcw size={15}/></Button>}
      <span className="pc-gap"/>
      {manage&&m.batch&&m.selected.length>0&&<Button size="sm" variant="secondary"
        onClick={()=>props.launch({mode:"classify",items:rows.filter(r=>m.selected.includes(r.id))})}>结构分类</Button>}
      {manage&&(!m.active||isAE(m.filter))&&<Button size="sm" variant="secondary" onClick={()=>m.review(undefined,false,q.hand)}><FileStack size={15}/>装配规则库</Button>}
      <Operations {...props}/>
      {list&&<Columns {...props}/>}
    </div>
    {(chips.length>0||q.progress.length>0||(layout.collapsed&&category))&&<div className="pc-chips">
      {layout.collapsed&&category&&<button type="button" onClick={()=>update({category:""})}>{category} ×</button>}
      {chips.map(key=><button type="button" key={key} onClick={()=>update({[key]:""})}
        aria-label={"取消筛选 "+captions[key]+" "+q[key]}>{captions[key]} · {q[key]} ×</button>)}
      {q.progress.map(v=><button type="button" key={v} onClick={()=>update({progress:q.progress.filter(k=>k!==v)})}>{v} ×</button>)}
    </div>}
  </>;
}
