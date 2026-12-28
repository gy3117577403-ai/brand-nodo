import {aeKitPartName} from "./ae-kits";
import {useEffect, useRef, useState} from "react";
import {ArrowRight, BookOpen, Box, ChevronRight, CircleAlert, Grid2X2, LayoutList, Focus, Search, X} from "lucide-react";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import {GridPoster, Preview, Thumbnail, posterKey} from "./mount-directory-parts";
import type {PriceRecord} from "./price-library-api";
import {inPickPage, pickerCode, type PickPage, type CabinetEntry} from "./cabinet-selection";
import {unitPrice} from "./assembly-evidence";
import {EvidenceTag} from "./assembly-badge";
import {parameter} from "./assembly-mass";
import {norm} from "./material-category-proposal";
import {kitRows,kitWords,KitSwitch,type TechnicalPair} from "./assembly-kits";

export function PickStatus({entry,passed=false,pending=false}:{entry:CabinetEntry;passed?:boolean;pending?:boolean}){
  const good=!!entry.installed;
  const label=pending?"定位待核":passed?"本柜通过":entry.swap?"可换装":entry.state;
  const tone=pending?"amber":good?"gray":passed||label==="可试装"||label==="可换装"?"blue":label==="尺寸不符"||label==="互斥"?"red":
    label==="缺少配套"||label==="待配置"?"amber":"gray";
  return <span className="cp-status" data-tone={tone}>{label}</span>;
}

type BrowseProps={
  retry?:()=>void;purchase:boolean; entries: CabinetEntry[]; page: PickPage; setPage:(v:PickPage)=>void;
  query: string; search:(v:string)=>void; group:string; category:(v:string)=>void;
  inspect:(entry:CabinetEntry,button:HTMLElement,trial:boolean)=>void;
  locate:(entry:CabinetEntry)=>void; selected?:string; active:boolean; passed?:string; pending:boolean;
};
const pages=[["candidate","本柜候选"],["confirmed","人工确认"],["trial","试装通过"],["installed","已装配"],["all","全部物料"]] as const;
const title=(p:PriceRecord)=>[aeKitPartName(p.code,p.name),pickerCode(p),parameter(p.specification)].filter(Boolean).join(" · ");
const iconSize=16;
export function CabinetBrowser({purchase,retry,entries,page,setPage,query,search,group,category,inspect,locate,selected,active,passed,pending}:BrowseProps){
  const [preview,show]=useState<PriceRecord>();
  const [grid,setGrid]=useState(false);
  const list=useRef<HTMLDivElement>(null);
  const nav=useRef<HTMLElement>(null);
  const input=useRef<HTMLInputElement>(null);
  const [chosen,setChosen]=useState<Record<string,number>>({});
  const words=norm(query).split(/\s+/).filter(Boolean);
  const matches=entries.filter(({p,category,caption,roofMount,local})=>{
    const text=norm([category,p.name,p.code,kitWords(p.code),pickerCode(p),p.modelCode,p.specification,caption,roofMount?"R2":local].join(" "));
    return words.every(w=>text.includes(w));
  });
  const pageRows=(key:PickPage)=>kitRows(matches.filter(x=>inPickPage(x,key)),e=>e.p,
    e=>JSON.stringify([e.category,e.required,!!e.installed,e.p.kind]),(a,b)=>a.p.unit===b.p.unit&&
    (!a.installed||a.installed.perUnit===b.installed?.perUnit&&a.installed.perUnit>0&&Number.isInteger(a.installed.perUnit)));
  const available=pageRows(page);
  const counts=new Map<string,number>();
  if(purchase&&!query)for(const i of entries)counts.set(i.category,0);
  if(!purchase&&page==="candidate")for(const i of matches)if(i.installed)counts.set(i.category,0);
  available.forEach(({row:i})=>counts.set(i.category,(counts.get(i.category)??0)+1));
  if(group&&!counts.has(group))counts.set(group,0);
  const rank=(e:CabinetEntry)=>e.proof?.grade==="confirmed"?0:e.proof?.grade==="trial"?1:2;
  const rows=available.filter(({row})=>!group||row.category===group);
  if(page==="candidate")rows.sort((a,b)=>rank(a.row)-rank(b.row));
  const scopes=pages.map(([value,label])=>({value,label,accessory:<span className="cp-total">{pageRows(value).length}</span>}));
  const all=[["",available.length] as const,...counts];
  const scope=(key:string)=>{setPage(key as PickPage);category("");};
  const sizeNotice=page==="candidate"&&(query||group)?matches.find(e=>e.category==="门提升器"&&e.state==="尺寸不符"&&(!group||e.category===group))?.reason:undefined;
  const alreadyInstalled=page==="candidate"&&matches.some(e=>e.installed&&(group?e.category===group:!!query));
  useEffect(()=>{if(list.current)list.current.scrollTop=0;},[page,query,group,grid]);
  useEffect(()=>{
    if(group)nav.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({block:"nearest"});
    else if(nav.current)nav.current.scrollTop=0;
  },[page,query,group]);
  useEffect(()=>{if(!active)show(undefined);},[active]);
  const headline=pages.find(([k])=>k===page)!.at(1);
  const clearSearch=()=>{search("");input.current?.focus();};
  const reset=()=>{category("");clearSearch();};
  const row=({row:first,pair}:{row:CabinetEntry;pair?:TechnicalPair<CabinetEntry>})=>{
    const index=pair?chosen[pair.key]??Number(pair.parts[1].p.id===selected):0;
    const entry=pair?.parts[index]??first;
    const toggle=pair&&<KitSwitch kit={pair.kit} value={index} change={i=>setChosen(old=>({...old,[pair.key]:i}))}/>;
    const {p,installed}=entry, approved=passed===p.id;
    const name=title(p), selectedRow=selected===p.id;
    const trial=entry.state==="可试装";
    const thumbnail=purchase&&p.specification.endsWith("配置")?{...p,name:p.name+"（"+p.specification+"）"}:p;
    const action=entry.plate?entry.plate.manual?"编辑":"试装":entry.strip?installed?"编辑":"试装":entry.foam?entry.foam.manual?"查看":"试装":entry.brace?entry.brace.manual?"编辑":"试装":(entry.bottom||entry.wall||entry.lift)&&installed?"规则":entry.roofMode==="fitted"?"规则":entry.roofMode==="compare"?"对比":installed?"定位":trial?entry.swap?"换装":"试装":"看原因";
    const open=(button:HTMLElement,start=false)=>inspect(entry,button,start);
    const id=<div className="md-item" data-item={p.id} data-selected={selectedRow||undefined}>
      {entry.foam?<button type="button" className={grid?"cp-poster":"md-thumb"} aria-label={"预览 "+name} onClick={e=>open(e.currentTarget,true)}>
        <svg viewBox="0 0 80 80" width="100%" height="100%" aria-hidden="true" fill="none" transform="rotate(-14)">
          {entry.foam.count===2&&entry.foam.rule.meeting?.rightOpen?
            <g stroke="#354754" strokeWidth="5">
              <path d={entry.foam.rule.meeting.leftOpen?"M35 11H16Q10 11 10 17V63Q10 69 16 69H35":"M16 11H29Q35 11 35 17V63Q35 69 29 69H16Q10 69 10 63V17Q10 11 16 11Z"}/>
              <path d="M45 11H64Q70 11 70 17V63Q70 69 64 69H45"/>
            </g>:
            <><rect x="18" y="11" width="44" height="58" rx="7" stroke="#354754" strokeWidth="6"/>
              <rect x="17" y="10" width="44" height="58" rx="7" stroke="#82929c" strokeWidth="1.8"/></>}
        </svg>
      </button>:entry.plate?<button type="button" className={grid?"cp-poster":"md-thumb"} aria-label={"预览 "+name} onClick={e=>open(e.currentTarget,true)}>
        <svg viewBox="0 0 80 80" width="85%" height="85%" aria-hidden="true">
          <g transform="matrix(1 -.09 0 1 0 4)"><rect x="13" y="8" width="54" height="64" rx="1.5" fill="#b1c4d2" stroke="#506c82"/>
            {entry.plate.base.studs.map(([x,z],i)=><path key={i} stroke="#506c82" strokeWidth="3" strokeLinecap="round"
              d={"M"+(13+54*(x-(entry.plate!.base.origin?.[0]??0))/entry.plate!.base.width)+" "+(z-(entry.plate!.base.origin?.[1]??0)>entry.plate!.base.height/2?"8v5":"72v-5")}/>)}
          </g>
        </svg>
      </button>:entry.brace?<button type="button" className={grid?"cp-poster":"md-thumb"} aria-label={"预览 "+name} onClick={e=>open(e.currentTarget,true)}>
        <svg viewBox="0 0 80 80" width="100%" height="100%" aria-hidden="true">
          <g transform="rotate(-37 40 40)">
            <path fill="#657e8c" d="M4 32h68l5 7v10H9l-5-7Z"/>
            <path fill="#405969" d="M4 32h68v10H4Z"/>
            <path fill="#bdcdd7" d="M4 32l6-5h66l-4 5Z"/>
            <path fill="#94aebd" d="M4 42h68l5 7H9Z"/>
            {[10,18,26,34,42,50,58,66].map(x=><circle key={x} cx={x} cy="37" r={x===10||x===66?2.45:1.65} fill="#f1f6fa"/>)}
          </g>
        </svg>
      </button>:entry.bottom?<button type="button" className={grid?"cp-poster":"md-thumb"} aria-label={"预览 "+name} onClick={e=>open(e.currentTarget)}>
        <svg viewBox={"frameGap" in entry.bottom.rule?"-95 -50 190 100":"-224 -112 448 224"} width="100%" height="100%" aria-hidden="true">
          <g transform="skewX(-15) rotate(-9)">
            <rect x={-entry.bottom.template.width/2} y={-entry.bottom.template.depth/2} width={entry.bottom.template.width}
              height={entry.bottom.template.depth} rx={entry.bottom.template.radius} fill="#abbfce" stroke="#536d81" strokeWidth={5}/>
            {entry.bottom.template.offsets.map(([x,y],i)=><circle key={i} cx={x} cy={y} r={entry.bottom!.rule.bore/2+1} fill="#304c62"/>)}
          </g>
        </svg></button>:grid?<button type="button" className="cp-poster" onClick={()=>p.meshUrl&&show(p)}
        aria-label={"预览 "+name} aria-disabled={!p.meshUrl}><GridPoster key={posterKey(p)} item={p}/></button>:
        <Thumbnail key={posterKey(p)} item={thumbnail} preview={()=>show(p)}/>}
      <button type="button" className="md-name" title={name} aria-label={"查看 "+name} onClick={e=>open(e.currentTarget)}>
        <strong>{pair?.kit.name??aeKitPartName(p.code,p.name)}</strong><small>{pair?pair.kit.labels[index]:pickerCode(p)}</small>
      </button>
      {!grid&&toggle}
    </div>;
    const state=<><PickStatus entry={entry} passed={approved} pending={approved&&pending}/>{(entry.local||entry.origin)&&<small>{entry.local||entry.origin}</small>}</>;
    const go=<button type="button" className="cp-row-action" data-primary={trial||!!installed}
      onClick={e=>entry.plate||entry.strip||entry.foam||entry.brace||entry.roofMode||(entry.bottom||entry.wall||entry.lift)&&installed?open(e.currentTarget,true):installed?locate(entry):open(e.currentTarget,trial)} aria-label={action+" "+name}>
      {entry.plate||entry.strip||entry.foam||entry.brace?<Box/>:entry.roofMode||(entry.bottom||entry.wall||entry.lift)&&installed?<BookOpen/>:installed?<Focus/>:trial?<Box/>:<CircleAlert/>}{action}</button>;
    const value=parameter(p.specification);
    const spec=[(entry.local||entry.roofMount)&&value?"原规格 "+value:value,
      installed && installed.perUnit+" "+(pair?"套":installed.unit)+"/台"].filter(Boolean).join(" · ");
    const units=installed?.perUnit??entry.strip?.rows.flat().length??entry.bottom?.count??entry.wall?.rule.quantity??entry.brace?.count??entry.foam?.count;
    const price=unitPrice(entry);
    const amount=price&&<small className="ae-money">{pair&&pair.kit.labels[index]+" · "}{p.basis} {price}</small>;
    const sign=entry.proof&&<EvidenceTag value={entry.proof} label={aeKitPartName(p.code,p.name)}/>;
    if(grid)return <article key={p.id} className="cp-card" data-active={selectedRow}>
      {id}<div>{toggle}{spec}{amount}{entry.hint&&<small className="cp-hint">{entry.hint}</small>}</div><div>{sign}{state}</div><footer>
        <button type="button" onClick={e=>open(e.currentTarget)}>详情<ChevronRight/></button>{go}</footer></article>;
    return <tr key={p.id} data-active={selectedRow} onClick={e=>{
      if((e.target as HTMLElement).closest("button"))return;
      const name=e.currentTarget.querySelector<HTMLButtonElement>(".md-name");
      if(name)open(name);
    }}>
      <td>{id}</td><td>{spec}{amount}{!installed&&units!=null&&<small className="ae-units">{units} {p.unit}/台</small>}{entry.hint&&<small className="cp-hint">{entry.hint}</small>}</td><td>{entry.category}</td>
      <td>{sign}</td><td>{state}</td><td>{go}</td>
    </tr>;
  };
  return <section className="cp-browser" hidden={!active}>
    <div className="cp-tools">
      <SegmentedControl label="物料范围" value={page} options={scopes} onValueChange={scope}/>
      {retry&&<button type="button" className="ae-retry" onClick={retry}>重读核对记录</button>}
      <label className="cp-search"><Search size={iconSize}/>
        <input type="search" ref={input} value={query} placeholder="搜索名称、型号、规格或分类" aria-label="搜索名称、型号、规格或分类"
          onChange={e=>search(e.target.value)}/>
        {query&&<button type="button" onClick={clearSearch} aria-label="清空搜索"><X size={15}/></button>}
      </label>
      <div className="cp-mode" role="group" aria-label="目录显示方式">
        <button type="button" title="列表" aria-label="列表" aria-pressed={!grid} onClick={()=>setGrid(false)}><LayoutList/></button>
        <button type="button" title="宫格" aria-label="宫格" aria-pressed={grid} onClick={()=>setGrid(true)}><Grid2X2/></button>
      </div>
    </div>
    <div className="cp-split">
      <nav className="cp-nav" ref={nav} aria-label="物料分类">
        <h3>物料分类</h3>
        {all.map(([key,count])=><button key={key} type="button" aria-pressed={key===group}
          onClick={()=>category(key)}><span>{key||"全部分类"}</span><span>{count}</span></button>)}
      </nav>
      <label className="cp-mobile-category">物料分类
        <select aria-label="物料分类" value={group} onChange={e=>category(e.target.value)}>
          {all.map(([key,count])=><option key={key} value={key}>{key||"全部分类"}（{count}）</option>)}
        </select>
      </label>
      <div className="cp-results" ref={list} aria-label="物料列表">
        <span className="cp-sr" role="status">{headline} · {group||"全部分类"} · {rows.length} 项</span>
        {!rows.length?<div className="cp-empty"><Search/>
          <strong>{alreadyInstalled?"已装配，无需重复添加":sizeNotice?sizeNotice:query?"未找到匹配的物料":group?"「"+group+"」"+(page==="installed"?"暂无已装配件":"暂无本柜候选"):
            page==="confirmed"?"本柜暂无已人工确认的候选或已装件":page==="trial"?"本柜暂无试装通过的候选或已装件":page==="installed"?"本柜尚未添加"+(purchase?"采购件":"自制件"):"没有符合当前条件的物料"}</strong>
          {alreadyInstalled&&
            <button type="button" onClick={()=>setPage("installed")}>{group?"查看本类已装配件":"查看已装配件"} <ArrowRight size={15}/></button>}
          {query||group?<button type="button" onClick={reset}>清除条件</button>:null}
          {page!=="all"&&<button type="button" onClick={()=>setPage("all")}>{group?"查看本类全部物料":"查看全部物料"} <ArrowRight size={15}/></button>}
        </div>:grid?<div className="cp-grid">{rows.map(row)}</div>:
        <table className="cp-table" aria-label="整柜选料">
          <thead><tr><th scope="col">名称 / 型号</th><th scope="col">{entries.some(e=>unitPrice(e))?"规格 / 单价":"规格 / 材质"}</th><th scope="col">物料分类</th>
            <th scope="col">装配核对</th><th scope="col">本柜状态</th><th scope="col">操作</th></tr></thead>
          <tbody>{rows.map(row)}</tbody>
        </table>}
      </div>
    </div>
    <Preview item={preview} close={()=>show(undefined)}/>
  </section>;
}
