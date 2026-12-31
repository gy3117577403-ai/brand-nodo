import {useState,useRef} from "react";
import {ArrowDown,ArrowUp,Boxes,Box,ChevronRight,
  FolderOpen,GripVertical,Plus,ShieldCheck,SlidersHorizontal,Workflow,RotateCcw} from "lucide-react";
import Tooltip from "./arc/tooltip/tooltip";
import Button from "./arc/button/button";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import {SearchField} from "./arc/search-field/search-field";
import {Menu} from "./mount-directory-filters";
import {Command,type Manager} from "./price-list-filters";
import {materialRequest,type PriceRecord,type MaterialCatalog} from "./price-library-api";
import {notifyMaterialsChanged} from "./material-events";
import {normalize,specificationGroups,targetName,type Query,type Entry} from "./price-list-data";
import {cabinetName, cabinetGroup, distinctGroups, inZone} from "./material-zone";
import {excludedModel} from "./mount-scope-data";
import {affiliation,area,areaKey,leaf,doorName,isAE,sourceLabel,sourceLabels,assemblyFilters,legend,type Cell,type Verdict,type Source} from "./material-hub-data";
import {icons} from "./material-sections";
import "./material-hub.css";

type Base={manager:Manager;info:MaterialCatalog;query:Query;update:(q:Partial<Query>)=>void;manage:boolean};
export type Layer={mode:"assign"|"classify"|"order"|"retire"|"import"|"coverage";items:PriceRecord[];search?:string};
type Launch=(layer:Layer)=>void;
type Progress={key:string;confirmed:number;total:number;issue:number;trial:number}[];
export function HubHeader({manager:m,info,query:q,update,manage,progress,launch,ready,modelMode}:Base&{
  modelMode?:boolean;
  progress:Progress;launch:Launch;ready:boolean;
}){
  const [term,search]=useState("");
  const scope=m.filter, parent=m.active?.parent||scope, ae=isAE(scope);
  const family=info.families.find(f=>f.code===parent);
  const pick=(key:string,hand="")=>{
    m.batchMode(false);m.setFilter(key);
    update({hand,assembly:"",automatic:false,affiliation:"",category:"",config:"",eligibility:""});
  };
  const hits=progress.reduce((n,v)=>n+v.confirmed,0);
  const total=progress.reduce((n,v)=>n+v.total,0);
  const pct=total?Math.floor(hits*1000/total)/10:0;
  const door=(title:string,key:string,hand="")=><button key={key+hand} type="button"
    aria-pressed={key===scope&&(q.hand||"")===hand} onClick={()=>pick(key,hand)}>{title}</button>;
  const title=family?cabinetName(family):scope?targetName(info,scope):"物料总库";
  return <>
    <button type="button" className="mh-root" aria-pressed={!scope} onClick={()=>pick("")}><Boxes size={16}/>总库</button>
    <Menu title="选择柜型" active={!!scope} trigger={<><Box size={15}/>{scope?title:"选择柜型"}</>}>
      <SearchField label="查找产品系列" placeholder="系列 / 柜型" value={term} onValueChange={search} clearLabel="清空"/>
      <div className="pc-options">
        <Command onClick={()=>{search("");pick("");}} active={!scope}>物料总库</Command>
        {info.families.filter(f=>!term||normalize([f.code,f.name,f.displayCode,...f.aliases,...f.models.flatMap(c=>[c.code,c.name])].join(" ")).includes(normalize(term))).map(f=>
          <Command key={f.code} active={parent===f.code} onClick={()=>{pick(f.code);search("");}}>
            {cabinetName(f)}<small className="mh-caption">{f.code==="AE"?"三维已接入":"待开发"}</small>
          </Command>)}
      </div>
    </Menu>
    {family&&<div className="mh-switch mh-models">
      {door("全系列",family.code)}
      {family.models.flatMap(c=>c.code==="AE-101"?[door("左单门",c.code,"AE-101:left"),door("右单门",c.code,"AE-101:right")]:
        [door(c.code==="AE-202"?"双开门":cabinetName(c),c.code)])}
    </div>}
    {!scope&&<Menu title="柜型关联" active={!!q.affiliation} trigger={q.affiliation||"柜型关联"}>
      {["","未关联","已关联","通用物料"].map(key=><Command key={key} active={(q.affiliation||"")===key}
        onClick={()=>update({affiliation:key})}>{key||"全部"}</Command>)}
    </Menu>}
    {family&&!ae&&<span className="mh-hint">三维装配待开发</span>}
    {ae&&manage&&!modelMode&&<button className="mh-progress" type="button" disabled={!ready} onClick={()=>launch({mode:"coverage",items:[]})}
        title="查看装配方式图例、各门型可装组数与异常数">
        装配匹配<meter min={0} max={100} value={pct}/><b>{ready&&total?pct+"%":"—"}</b></button>}
    <div className="mh-switch mh-source">{(Object.keys(sourceLabels) as Source[]).map(k=>
      <button key={k} type="button" aria-pressed={(q.origin||"all")===k} onClick={()=>{
        update({origin:k,category:"",firstCategory:"",formula:""});
        const u=new URL(location.href);
        if(u.searchParams.get("view")==="prices"&&!u.searchParams.has("priceItem")){
          u.searchParams.set("library",k==="all"?"materials":k);
          history.replaceState(history.state,"",u);
        }
      }}>{sourceLabels[k]}</button>)}</div>
    {ae&&manage&&!modelMode&&<Menu title="筛选装配状态" active={!!q.assembly&&q.assembly!=="安全清理"||!!q.automatic}
      trigger={q.automatic?"可自动装配":q.assembly&&q.assembly!=="安全清理"?q.assembly:"装配筛选"}>
      {["",...assemblyFilters].map(key=>
        <Command key={key} active={!q.automatic&&(q.assembly||"")===key}
          onClick={()=>update({assembly:key,automatic:false})}>{key||"全部状态"}</Command>)}
      <Command active={q.automatic} onClick={()=>update({automatic:!q.automatic,assembly:""})}>仅看可自动装配</Command>
    </Menu>}
    {ae&&manage&&!modelMode&&<button type="button" className="mh-clean" disabled={!ready&&q.assembly!=="安全清理"}
      aria-pressed={q.assembly==="安全清理"} title="仅筛出整组无装配、配置依赖和单据引用的物料，不自动移出"
      onClick={()=>{m.batchMode(false);update({automatic:false,assembly:q.assembly==="安全清理"?"":"安全清理"});}}>
      <ShieldCheck size={14}/>安全清理</button>}
  </>;
}

export function AddMaterials({manager:m,manage,launch}:Pick<Base,"manager"|"manage">&{launch:Launch}){
  if(!manage||m.batch)return null;
  return <div className="mh-add">
    <Menu title="添加物料" align="end" trigger={<><Plus size={14}/>添加物料</>}>
      {m.active&&<Command onClick={()=>launch({mode:"assign",items:[]})}><Boxes size={15}/>从总库添加</Command>}
      <Command onClick={()=>m.create("accessory")}><Box size={15}/>新建自制件</Command>
      <Command onClick={()=>m.create("auxiliary")}><Box size={15}/>新建采购件</Command>
      <Command onClick={()=>launch({mode:"import",items:[]})}><Workflow size={15}/>按编码批量关联</Command>
    </Menu>
  </div>;
}

export function StructureTree({manager:m,info,query,update,manage,launch,items,keyOf}:Base&{
  launch:Launch;items:PriceRecord[];keyOf:(p:PriceRecord)=>string;
}){
  const [open,expand]=useState(query.category.split("/")[0]);
  const [diagram,toggle]=useState(false);
  const [hover,highlight]=useState("");
  const order=info.structure?.order??Object.keys(icons);
  const chosen=query.category;
  const select=(name:string)=>{expand(name);update({category:name});};
  const count=(rows:PriceRecord[])=>new Set(rows.map(keyOf)).size;
  const zones=["顶部组件","外门组件","内门组件","柜体组件","背部组件","内部安装","电气附件","通风温控","底部组件","底座组件"];
  const paths=["M29 17 105 17 131 6 55 6Z","M4 40 38 26V118L4 139Z","M43 32H58V111H43Z","M109 22 131 11V121L109 133Z","M137 20 153 14V111L137 119Z","M63 33H100V103H63Z","M66 22H100V28H66Z","M112 64 128 56V75L112 83Z","M42 117H103V127H42Z","M40 134H104V144H40Z"];
  return <nav className="mh-tree" aria-label="结构分类">
    <div className="mh-tree-title"><button type="button" aria-pressed={!chosen} onClick={()=>select("")}>全部分类 <small>{count(items)}</small></button>
      <button title="柜体导航" aria-label="柜体导航" aria-pressed={diagram} onClick={()=>toggle(!diagram)}><Box size={15}/></button>
      {manage&&<button title="排列分类" aria-label="排列分类" onClick={()=>launch({mode:"order",items:[]})}><SlidersHorizontal size={14}/></button>}</div>
    {diagram&&<div className="mh-map"><svg viewBox="0 0 158 150" aria-label="按柜体位置筛选">{zones.map((z,i)=>
      <path key={z} d={paths[i]} role="button" tabIndex={0} aria-label={z} data-lit={hover===z||chosen.startsWith(z)}
        onMouseEnter={()=>highlight(z)} onMouseLeave={()=>highlight("")} onFocus={()=>highlight(z)} onBlur={()=>highlight("")}
        onClick={()=>select(z)} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();select(z);}}}><title>{z}</title></path>)}</svg>
      <small>{hover||chosen.split("/")[0]||"点选安装位置"}</small></div>}
    {[...order,"待分类"].map(section=>{
      const rows=items.filter(p=>area(p)===section);
      if(!rows.length&&section!==chosen.split("/")[0])return null;
      const Icon=icons[section]||FolderOpen;
      const unfolded=open===section;
      const leaves=[...new Set(rows.map(leaf))];
      return <div className="mh-node" key={section}>
        <button type="button" aria-pressed={chosen===section} aria-expanded={unfolded}
          onMouseEnter={()=>highlight(section)} onMouseLeave={()=>highlight("")}
          onClick={()=>{expand(unfolded?"":section);update({category:section});}}>
          <Icon size={15}/><span>{section}</span><small>{count(rows)}</small><ChevronRight size={12}/></button>
        {unfolded&&<div className="mh-branches">{leaves.map(l=>{
          const id=section+"/"+l;
          return <button key={id} type="button" aria-pressed={chosen===id} onClick={()=>update({category:chosen===id?section:id})}>
            <span>{l}</span><small>{count(rows.filter(p=>areaKey(p)===id))}</small></button>;
        })}</div>}
      </div>;
    })}
    {manage&&<button className="mh-tree-settings" type="button" onClick={e=>m.openDirectory(e.currentTarget,{tab:"category"})}><SlidersHorizontal size={14}/>用途分类管理</button>}
  </nav>;
}

function Lamp({kind}:{kind:string}){
  return <i aria-hidden="true" data-kind={kind}/>;
}

export function MatchBadge({value,wide,name,id,onClick}:{
  value:Verdict;wide:boolean;name:string;id:string;onClick?:(el:HTMLButtonElement,cell?:Cell)=>void;
}){
  const render=(cell?:Cell)=>{
    const label=cell?cell.label:value.label;
    const kind=cell?(cell.label==="—"?"none":cell.kind):value.kind??"none";
    const info=cell?[cell]:value.cells;
    const hint=[name,...info.map(c=>doorName(c.key)+" · "+c.label+" · "+c.why)].join("\n");
    const active=onClick&&label!=="—"&&info.length;
    const body=<><Lamp kind={kind}/>{!wide&&label}</>;
    const props={"data-tone":kind,"aria-label":hint};
    if(!active)return <span {...props} key={cell?.key} title={hint}>{body}</span>;
    return <Tooltip key={cell?.key} side="top" content={<span className="pc-tip">
      <strong>{name}{cell?" · "+doorName(cell.key):""}</strong>
      {info.map(c=><span key={c.key}>{!cell&&doorName(c.key)+" · "}{c.label}　{c.why}</span>)}
      {value.specGap&&<span>本组仅部分规格适配，状态灯对应当前规格。</span>}
      {value.guard&&<span>移出保护 · {value.guard}</span>}
    </span>}>
      <button type="button" data-match-item={id} {...props}
        onClick={e=>{e.stopPropagation();onClick(e.currentTarget,cell);}}>{body}</button>
    </Tooltip>;
  };
  return <div className="mh-fit" data-wide={wide&&value.cells.length?true:undefined}>
    {wide&&value.cells.length?value.cells.map(render):render(value.cells.length===1?value.cells[0]:undefined)}
  </div>;
}

export function AssemblyMethod({value,show}:{value:Verdict;show?:()=>void}){
  const guard=value.guard;
  const title=[...new Set(value.cells.filter(c=>c.counts).map(c=>c.why))].join("\n");
  return <button type="button" className="mh-method" data-tone={value.kind} disabled={!show}
    title={guard?title+"\n移出保护 · "+guard:title} aria-label={value.label+(guard?" · 已保护":"")+"，查看装配依据"}
    onClick={e=>{e.stopPropagation();show?.();}}>
    {value.label}{guard&&<ShieldCheck aria-hidden="true" size={13}/>}
  </button>;
}

export function AssemblyDetails({name,value,close,review,findSupport}:{
  name:string;value:Verdict;close:()=>void;review:(cell:Cell)=>void;findSupport:(code:string)=>void;
}){
  const support=value.cells.find(c=>c.support)?.support;
  return <Dialog open onOpenChange={on=>{if(!on)close();}}>
    <DialogContent className="arc-workbench-theme mh-dialog" data-mode="evidence"
      title={name+" · 装配依据"} closeLabel="关闭" aria-describedby={undefined}>
      {value.cells.map(c=><div className="mh-evidence" key={c.key}>
        <span className="mh-fit"><span data-tone={c.kind}><Lamp kind={c.label==="—"?"none":c.kind}/>{doorName(c.key)}</span></span>
        <div><b>{c.label==="—"?"不适用":c.label}</b><small>{c.why}</small></div>
        {c.counts&&<Button type="button" size="sm" variant="ghost" onClick={()=>review(c)}>
          {c.done||c.kind==="trial"?"定位":"核对"}<ChevronRight size={14}/></Button>}
      </div>)}
      {value.specGap&&<small>本组仅部分规格适配。切换规格可查看对应的装配依据。</small>}
      {value.guard&&<div className="mh-guard"><ShieldCheck size={16}/>移出保护 · {value.guard}</div>}
      {value.candidate&&<small>整组未发现有效装配、配置依赖或现有单据引用。移出仅解除当前柜型关联。</small>}
      <footer>{support&&<Button type="button" size="sm" onClick={()=>findSupport(support)}>从总库查找支架</Button>}
        <Button type="button" size="sm" variant="ghost" onClick={close}>关闭</Button></footer>
    </DialogContent>
  </Dialog>;
}

const titles={assign:"从总库添加",import:"按编码批量关联",order:"排列结构分类",classify:"设置结构分类",retire:"停用物料",coverage:"装配进度"};
export function HubDialog({layer,manager:m,info,close,progress,items}:{
  layer:Layer;manager:Manager;info:MaterialCatalog;close:()=>void;progress:Progress;items:PriceRecord[];
}){
  const {mode,items:chosen}=layer;
  const [draft]=useState(info.structure);
  const [order,sort]=useState(draft?.order??[]);
  const [section,choose]=useState(draft?.order.includes(chosen[0]?.section||"")?chosen[0].section!:"");
  const [group,rename]=useState(chosen.length===1?chosen[0].sectionGroup||"":"");
  const [target,select]=useState(m.active?.code||"");
  const [text,find]=useState(layer.search??"");
  const [origin,filter]=useState("");
  const [selected,pick]=useState<string[]>([]);
  const [pending,saving]=useState(false);
  const [error,warn]=useState("");
  const drag=useRef(-1);
  const adding=mode==="assign"||mode==="import";
  const families=specificationGroups(items,cabinetGroup);
  const list=Array.from(families.values()).filter(members=>!target||members.every(p=>{
    const excluded=isAE(target)?excludedModel(p):"";
    return !inZone(p,info,target)&&excluded!==target&&!(target==="AE"&&excluded);
  })).map(members=>m.scopeOf(members[0]));
  const needle=normalize(text);
  const filtered=list.filter(head=>families.get(cabinetGroup(head))!.some(p=>
    (!origin||inZone(p,info,origin))&&(!needle||
      normalize([p.code,p.name,p.specification,p.material,area(p),leaf(p),sourceLabel(p)].join(" ")).includes(needle))));
  const codes=mode==="import"?[...new Set(text.toUpperCase().split(/[\s，,;；]+/).filter(Boolean))]:[];
  const candidates=new Map(list.map(head=>[cabinetGroup(head),head]));
  const exact=codes.map(c=>{
    const hits=distinctGroups(items.filter(p=>p.code?.toUpperCase()===c));
    return {c,head:hits.length===1?candidates.get(cabinetGroup(hits[0])):undefined};
  });
  const invalid=exact.filter(e=>!e.head);
  const rows=list.filter(p=>mode==="import"?exact.some(e=>e.head===p):selected.includes(p.id));
  const destinations=info.families.flatMap(f=>[f,...f.models]).filter(c=>c.active);
  const options=destinations.map(c=><option key={c.code} value={c.code}>{c.parent?targetName(info,c.parent)+" · ":""}{cabinetName(c)}</option>);
  const selectAll=filtered.length>0&&filtered.every(p=>selected.includes(p.id));
  const disabled=pending||(adding?(!target||!rows.length||!!invalid.length):mode==="order"?order.join()===draft?.order.join():
    mode==="classify"?(!section||!group.trim()||!draft):false);
  function move(i:number,to:number){
    if(i===to||i<0||to<0||to>=order.length)return;
    const next=order.slice();
    next.splice(to,0,...next.splice(i,1));sort(next);
  }
  async function confirm(){
    if(disabled)return;
    if(adding){m.associate(rows,target,"append");close();return;}
    const archive=mode==="retire";
    saving(true);warn("");
    try{
      await materialRequest(archive?"retire":"structure",archive?{id:chosen[0].id,revision:chosen[0].revision}:
        {revision:draft?.revision,...(mode==="order"?{order}:{section,group,ids:chosen.map(p=>p.id)})});
      m.batchMode(false);notifyMaterialsChanged();m.notice(archive?"已停用物料":"结构分类已更新");close();
    }catch(e){warn(e instanceof Error?e.message:"未保存，请重试");saving(false);}
  }
  return <Dialog open onOpenChange={open=>{if(!open&&!pending)close();}}>
    <DialogContent title={titles[mode]} closeLabel="关闭" aria-describedby={undefined} className="arc-workbench-theme mh-dialog" data-mode={mode}>
      {adding&&<>
        <div className="mh-fields"><label>关联到<select value={target} onChange={e=>{select(e.target.value);pick([]);}}>
          <option value="">选择目标柜型</option>{options}</select></label>
        {mode==="assign"&&<label>物料来源<select value={origin} onChange={e=>filter(e.target.value)}>
          <option value="">全部可添加物料</option><option value="pending">未关联</option><option value="multiple">跨柜型使用</option>{options}
        </select></label>}</div>
        {mode==="import"?<>
          <textarea aria-label="物料编码" placeholder="粘贴物料编码，用换行或逗号分隔" rows={4} value={text} onChange={e=>find(e.target.value)}/>
          {!!invalid.length&&<div className="mh-error" role="alert">请核对重复、缺失、已关联或不适用的编码　{invalid.map(e=>e.c).join("、")}</div>}
        </>:<>
          <SearchField label="搜索总库" value={text} placeholder="物料名称、编码、规格或结构分类" onValueChange={find} clearLabel="清空"/>
          <div className="mh-pick"><label><input type="checkbox" checked={selectAll} disabled={!filtered.length} onChange={()=>{
            const ids=new Set(filtered.map(p=>p.id));
            pick(selectAll?selected.filter(k=>!ids.has(k)):[...new Set([...selected,...ids])]);
          }}/>全选筛选结果　{filtered.length}</label><button type="button" disabled={!selected.length} onClick={()=>pick([])}>清空已选</button></div>
        </>}
        <div className="mh-scroll">{(mode==="assign"?filtered:rows).map(p=><label key={p.id} className="mh-choice">
          {mode==="assign"&&<input type="checkbox" checked={selected.includes(p.id)} onChange={()=>pick(prev=>prev.includes(p.id)?prev.filter(k=>k!==p.id):[...prev,p.id])}/>}
          <span><b>{p.name}</b><small>{p.code} · {p.specification||leaf(p)}</small></span>
          <small>{sourceLabel(p)} · {area(p)}</small>
          <small title={p.targets?.map(v=>targetName(info,v)).join("、")}>{p.targets?.length?p.targets.map(v=>targetName(info,v)).join("、"):affiliation(p)}</small>
        </label>)}
        {mode==="assign"&&!filtered.length&&<p>没有符合条件的可添加物料</p>}</div>
        <small>已选 {rows.length} 项　同名同型号的全部规格一起移入。</small>
      </>}
      {mode==="coverage"&&<><div className="mh-key">
        {legend.map(([kind,text])=><div className="mh-fit" key={kind}>
          <span data-tone={kind}><Lamp kind={kind}/>{text}</span></div>)}
      </div><div className="mh-scroll">{progress.map(({key,confirmed,total,issue,trial})=>
        <div key={key} className="mh-coverage">
          <div><strong>{doorName(key)}</strong><meter min={0} max={total||1} value={confirmed}/>
          <span>{confirmed} / {total}</span></div>
          <small>{total?"未适配 "+(total-confirmed-issue-trial)+"　仅试装 "+trial+"　异常 "+issue:"暂无适用项"}</small>
        </div>)}</div>
        <small>按门型和物料组统计。全部适用规格都能按规则装配才计入可装数，包含随柜和联动件。</small></>}
      {mode==="order"&&<><div className="mh-scroll">{order.map((name,i)=>
        <div key={name} className="mh-reorder" draggable onDragStart={e=>{drag.current=i;e.dataTransfer.setData("text/plain",name);}}
          onDragEnd={()=>drag.current=-1} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();move(drag.current,i);}}>
          <GripVertical size={15}/><small>{i+1}</small><b>{name}</b>
          <button type="button" disabled={!i} aria-label={"上移"+name} onClick={()=>move(i,i-1)}><ArrowUp size={15}/></button>
          <button type="button" disabled={i===order.length-1} aria-label={"下移"+name} onClick={()=>move(i,i+1)}><ArrowDown size={15}/></button>
        </div>)}</div>
        <button type="button" className="mh-restore" onClick={()=>sort(draft?.defaults??order)}><RotateCcw size={14}/>恢复从上到下</button></>}
      {mode==="classify"&&<><strong>{chosen.length===1?chosen[0].name:"已选 "+chosen.length+" 项"}</strong>
        <div className="mh-fields"><label>安装位置<select value={section} onChange={e=>{choose(e.target.value);rename("");}}>
          <option value="">选择一级分类</option>{order.map(x=><option key={x}>{x}</option>)}</select></label>
        <label>二级分类<input value={group} onChange={e=>rename(e.target.value)} maxLength={24} list="mh-groups" placeholder="选择或输入"/>
        <datalist id="mh-groups">{[...new Set(items.filter(p=>p.section===section).map(leaf))].map(x=><option key={x} value={x}/>)}</datalist></label></div>
        <small>同步销售、标配和技术选件的分类，不改变安装位置、数量或价格。</small></>}
      {mode==="retire"&&<p>确认从可用物料中移除「{chosen[0].name}」？已关联柜型、已有引用的物料会保留。历史记录和原模型保留。</p>}
      {error&&<div className="mh-error" role="alert">{error}</div>}
      <footer><Button type="button" variant="ghost" size="sm" disabled={pending} onClick={close}>{mode==="coverage"?"关闭":"取消"}</Button>
        {mode!=="coverage"&&<Button size="sm" type="button" disabled={disabled} onClick={confirm}>
          {pending?"正在保存…":adding?"核对关联":mode==="retire"?"确认停用":"保存"}</Button>}
      </footer>
    </DialogContent>
  </Dialog>;
}
