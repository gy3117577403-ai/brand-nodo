import {useId,useState,type ReactNode} from "react";
import * as Popover from "@radix-ui/react-popover";
import {BookOpenCheck,Box,Boxes,Check,ChevronDown,Columns2,DoorOpen,Fan,Folder,FolderCog,FolderOpen,
  GripHorizontal,Layers,Lightbulb,PanelBottom,PanelLeft,PanelTop,Plus,Settings2,SlidersHorizontal,
  Unplug,Wrench,ArrowDownToLine,LayoutPanelTop,SquareDashed,RotateCcw} from "lucide-react";
import Button from "./arc/button/button";
import {Checkbox} from "./arc/checkbox/checkbox";
import {SearchField} from "./arc/search-field/search-field";
import Segments from "./arc/segmented-control/segmented-control";
import {states,isMain,type Data,type Subject,type State} from "./mount-review";
import {basicStates,moreStates,criteria,clearFilter,modelCode,tidy,unique,
  type View,type Type,type Filter,type Facet} from "./mount-directory-data";
import {Location,Cabinet} from "./mount-directory-parts";

export type Change=(f:Partial<Filter>)=>void;
export type Manage=(t:Type,mode?:"add"|"assign")=>void;
type Props={data:Data;list:Subject[];view:View;f:Filter;update:Change;manage:Manage;
  folded:boolean;fold:()=>void;refresh:()=>void};
export function Menu({title,trigger,children,active,align="start",icon=false}:{
  title:string;trigger:ReactNode;children:ReactNode;active?:boolean;align?:"start"|"end";icon?:boolean}){
  return <Popover.Root>
    <Popover.Trigger asChild>
      <Button type="button" size="sm" variant={icon?"ghost":"secondary"} className={"md-filter"+(icon?" md-icon":"")}
        aria-label={title} title={title} data-on={active||undefined}>{trigger}{!icon&&<ChevronDown/>}</Button>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content align={align} sideOffset={6} collisionPadding={14} aria-label={title}
        className="arc-workbench-theme md-fly" onEscapeKeyDown={e=>e.stopPropagation()}>
        {children}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
function Choose({label,keys,values,change,children}:{label:string;keys:string[];values:string[];change:(v:string[])=>void;children:ReactNode}){
  const id=useId(),n=keys.filter(k=>values.includes(k)).length;
  return <div className="md-choice">
    <Checkbox id={id} aria-label={label} checked={n===0?false:n===keys.length?true:"indeterminate"}
      onCheckedChange={on=>change(on?unique([...values,...keys]):values.filter(k=>!keys.includes(k)))}/>
    <label htmlFor={id}>{children}</label>
  </div>;
}

function PickFooter({reset}:{reset:()=>void}){
  return <footer><Button variant="ghost" size="sm" onClick={reset}>清空</Button>
    <Popover.Close asChild><Button size="sm">完成</Button></Popover.Close></footer>;
}
function Scopes({list,data,f,update}:Props){
  const main=list.filter(isMain);
  const menu=data.info.families.flatMap(g=>{
    const options=(g.models.length?g.models:[g]).flatMap(model=>{
      const keys=unique(main.filter(s=>modelCode(s)===model.code).map(q=>q.scope));
      return keys.length?[{model,keys}]:[];
    });
    return options.length?[{g,options}]:[];
  });
  const choose=(scopes:string[])=>update({scopes:scopes.filter(x=>x!=="unbound"),
    ...(f.group==="related"?{group:"",status:""}:{})});
  return <>
    <strong>适用柜型</strong>
    <div className="md-options">
      {menu.map(({g,options})=><details key={g.code} open className="md-branch">
        <summary>{g.name}<ChevronDown/></summary>
        <Choose label={g.name+" 全系列"} keys={options.flatMap(q=>q.keys)} values={f.scopes} change={choose}>全系列</Choose>
        {options.map(({model,keys})=><div key={model.code}>
          <Choose label={model.displayCode} keys={keys} values={f.scopes} change={choose}>
            <Cabinet code={model.code} label={model.displayCode}/>{model.name}
          </Choose>
          {keys.length>1&&<div className="md-hands">{keys.map(k=><Choose key={k} label={k.endsWith(":left")?"左开门":"右开门"}
            keys={[k]} values={f.scopes} change={choose}>{k.endsWith(":left")?"左开门":"右开门"}</Choose>)}</div>}
        </div>)}
      </details>)}
      <Choose label="通用物料" keys={["*"]} values={f.scopes} change={choose}>通用物料</Choose>
      <Choose label="未绑定柜型" keys={["unbound"]} values={f.scopes}
        change={scopes=>update({scopes:scopes.includes("unbound")?["unbound"]:[],group:scopes.includes("unbound")?"related":"",status:""})}>未绑定柜型 · 关联参考</Choose>
    </div>
    <PickFooter reset={()=>choose([])}/>
  </>;
}
function Positions({data,f,update}:Props){
  const [q,set]=useState("");
  const entries=data.directory.places.filter(r=>tidy(r.name).includes(tidy(q))&&
    (r.active||Object.values(data.directory.links.places).includes(r.id)));
  return <>
    <div className="md-search"><SearchField label="搜索安装位置" placeholder="搜索安装位置" value={q} onValueChange={set} clearLabel="清空位置搜索"/></div>
    <div className="md-options">
      {entries.map(r=><Choose label={r.name} key={r.id} keys={[r.id]} values={f.places}
        change={places=>update({places})}><Location entry={r}/></Choose>)}
      {!entries.length&&<small>没有这个位置</small>}
    </div>
    <PickFooter reset={()=>update({places:[]})}/>
  </>;
}
function Advanced({f,update}:Props){
  return <>
    <strong>高级筛选</strong>
    {(Object.keys(criteria) as Facet[]).map(id=>{
      const value=f.advanced[id];
      const toggle=(v:string)=>{
        const advanced={...f.advanced};
        if(!v)delete advanced[id];else advanced[id]=v==="yes";
        update({advanced});
      };
      const yesNo=["standalone","complete"].includes(id);
      return <div key={id} className="md-condition"><span>{criteria[id]}</span>
        <Segments label={criteria[id]} value={value===undefined?"":value?"yes":"no"} onValueChange={toggle}
          options={[{value:"",label:"不限"},{value:"yes",label:yesNo?"是":"有"},{value:"no",label:yesNo?"否":"无"}]}/>
      </div>;
    })}
    <small>孔位和配套按试装规格判断，定位点、焊接点和槽口单独核对。</small>
    <PickFooter reset={()=>update({advanced:{}})}/>
  </>;
}
export function Toolbar(props:Props){
  const {f,view,list,data,update,folded,fold,manage,refresh}=props;
  const names=unique(f.scopes.map(v=>{
    if(v==="*")return "通用";
    if(v==="unbound")return "未绑定";
    const code=v.split(":")[0],scopeName=view.name(code);
    return list.some(s=>modelCode(s)===code&&!f.scopes.includes(s.scope))?
      scopeName+(v.endsWith(":left")?" 左开":" 右开"):scopeName;
  }));
  const short=(a:string[],fallback:string)=>a.length?a[0]+(a.length>1?" +"+(a.length-1):""):fallback;
  const places=data.directory.places.filter(r=>f.places.includes(r.id)).map(r=>r.name);
  const n=Object.keys(f.advanced).length;
  return <div className="md-bar">
    <Button size="sm" variant="ghost" className="md-icon" aria-label={folded?"展开分类":"折叠分类"} title={folded?"展开分类":"折叠分类"} onClick={fold}><PanelLeft/></Button>
    <Menu title="适用柜型" active={!!names.length} trigger={<span>{short(names,"全部柜型")}</span>}><Scopes {...props}/></Menu>
    <Menu title="安装位置" active={!!places.length} trigger={<span>{short(places,"全部位置")}</span>}><Positions {...props}/></Menu>
    <Segments className="md-kind" label="物料类型" value={f.kind} onValueChange={kind=>update({kind})}
      options={[{value:"",label:"全部"},{value:"accessory",label:"自制件"},{value:"auxiliary",label:"采购件"}]}/>
    <span className="mr-spacer"/>
    <div className="md-search"><SearchField label="搜索装配规则" placeholder="搜索名称、型号、编码或备注"
      clearLabel="清空搜索" value={f.query} onValueChange={query=>update({query})}/></div>
    <Menu title="高级筛选" align="end" active={!!n} trigger={<><SlidersHorizontal/><span>筛选{n?" "+n:""}</span></>}><Advanced {...props}/></Menu>
    <Menu title="目录设置" align="end" icon trigger={<><Settings2/><span className="md-config">目录设置</span></>}>
      {(["groups","places"] as const).map(t=><Popover.Close asChild key={t}>
        <Button variant="ghost" onClick={()=>manage(t)}>{t==="groups"?<><FolderCog/>分类管理</>:<><LayoutPanelTop/>安装位置管理</>}</Button>
      </Popover.Close>)}
      <Popover.Close asChild><Button variant="ghost" onClick={()=>manage("groups","assign")}><Boxes/>批量归类</Button></Popover.Close>
      <Popover.Close asChild><Button variant="ghost" onClick={()=>manage("places","assign")}><Layers/>批量设置位置</Button></Popover.Close>
      <Popover.Close asChild><Button variant="ghost" onClick={refresh}><RotateCcw/>刷新规则</Button></Popover.Close>
    </Menu>
  </div>;
}

const icons:Record<string,typeof Box>={roof:PanelTop,base:PanelBottom,lock:Wrench,hinge:GripHorizontal,
  seal:SquareDashed,door:DoorOpen,inner:Columns2,mount:LayoutPanelTop,inside:Layers,light:Lightbulb,
  fan:Fan,lift:ArrowDownToLine,entry:Unplug,other:Box};
export function Sidebar({view,f,data,update,manage}:Props){
  const button=(id:string,title:string,Icon:typeof Box,inactive=false)=><button type="button" key={id}
    title={title+(inactive?" · 已停用":"")} aria-pressed={f.group===id} onClick={()=>{
      update({group:id,...(id==="related"||view.related?{scopes:[],status:""}:{})});
    }}><Icon/><span>{title}{inactive?" · 已停用":""}</span><small>{view.counts[id]}</small></button>;
  return <nav className="md-nav" aria-label="装配分类">
    {button("","全部物料",Boxes)}
    <div className="md-nav-label">物料分类<Button size="sm" variant="ghost" title="新增分类" aria-label="新增分类" onClick={()=>manage("groups","add")}><Plus/></Button></div>
    {data.directory.groups.map(g=>view.counts[g.id]||f.group===g.id?button(g.id,g.name,icons[g.id]||Folder,!g.active):null)}
    <hr/>
    {button("reference","参考模型",FolderOpen)}
    {button("related","关联参考",BookOpenCheck)}
    <span className="mr-spacer"/>
    <Button size="sm" variant="ghost" onClick={()=>manage("groups")}><FolderCog/>分类管理</Button>
  </nav>;
}
export function StateBar({view,update,f}:Props){
  const more=moreStates.some(k=>k===f.status);
  const filtered=!!(f.query||f.group||f.status||f.scopes.length||f.kind||f.places.length||Object.keys(f.advanced).length);
  return <div className="md-states">
    <Segments label="核对状态" variant="workbench" value={f.status} onValueChange={status=>update({status})}
      options={basicStates.map(key=>({value:key,label:key==="issue"?"有问题":states[key as State]??"全部",accessory:<small>{view.totals[key]}</small>}))}/>
    <Menu title="更多状态" align="end" active={more} trigger={<span>{more?states[f.status as State]+" "+view.totals[f.status]:"更多"}</span>}>
      {moreStates.map(key=><Popover.Close key={key} asChild><Button variant="ghost" onClick={()=>update({status:key})}>
        {f.status===key&&<Check/>}{states[key]}　{view.totals[key]}</Button></Popover.Close>)}
    </Menu>
    <span className="mr-spacer"/>
    {filtered&&!!view.rows.length&&<Button size="sm" variant="ghost" className="md-clear" onClick={()=>update(clearFilter)}>清空筛选</Button>}
    <span className="md-total">{view.rows.length} 条物料</span>
  </div>;
}
