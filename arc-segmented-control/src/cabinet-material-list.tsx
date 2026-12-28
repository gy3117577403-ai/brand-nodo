import {useId,useLayoutEffect,useRef,useState} from "react";
import {ChevronDown,CircleAlert,Search,X} from "lucide-react";
import {entryMatches} from "./assembly-entries";
import {matchesMaterial,selectedMaterial,summaryRows,type MaterialLine,type MaterialSnapshot} from "./cabinet-materials";
import type {FitReview} from "./fit-review";
import "./cabinet-material-list.css";

type Selection={
  active:string;select:(id:string,group?:boolean)=>void;disabled?:boolean;
  branches?:{pickRequest:number;locateRequest?:number};
};
type Props=Selection&{rows:(MaterialLine & {entry:NonNullable<MaterialLine["entry"]>})[];fit?:Pick<FitReview,"pending">};

export function CabinetMaterialList(p:Props){
  const rows=p.rows.map(row=>({...row}));
  for(const row of rows){
    const entry=row.entry;
    const clash=p.fit?.pending.find(({fit})=>[fit.a,fit.b].some(id=>id&&entryMatches(entry,id)));
    if(clash)row.risk=clash.title;
  }
  return <Materials rows={rows} selection={p}/>;
}

export function CabinetMaterialSummary({message,selectedPart,onSelect,...snapshot}:MaterialSnapshot&{
  message?:string;selectedPart?:string|null;onSelect?:(id:string)=>void;
}){
  return <Materials rows={summaryRows(snapshot)} message={message}
    selection={onSelect?{active:selectedPart??"",select:onSelect}:undefined}/>;
}

function Materials({rows,selection,message}:{rows:MaterialLine[];selection?:Selection;message?:string}){
  const [expanded,setExpanded]=useState(false);
  const [search,setSearch]=useState<string|null>(null);
  const group=useId();
  const scroll=useRef<HTMLDivElement>(null);
  const opener=useRef<HTMLButtonElement>(null);
  const active=selection?.active;
  const pick=selection?.branches?.pickRequest;
  const locate=selection?.branches?.locateRequest;
  const [linked,setLinked]=useState<{id:string;pick?:number;locate?:number}>();
  const selected=selectedMaterial(rows,active,linked?.pick===pick&&linked?.locate===locate?linked?.id:undefined);
  const query=search?.trim().toLowerCase()??"";
  const matching=rows.filter(line=>matchesMaterial(line,query));
  const stock=matching.filter(r=>r.standard);
  const others=matching.filter(r=>!r.standard);
  const open=expanded||!!query;

  // Only a new pick may expand the group or clear an incompatible filter.
  // A manual collapse must survive camera movement, data refresh and typing.
  useLayoutEffect(()=>{
    if(!selected)return;
    if(selected.standard)setExpanded(true);
    if(!matchesMaterial(selected,query))setSearch("");
  },[active,selected?.id,selected?.standard,pick,locate]);

  const visible=selected&&matching.includes(selected)&&(!selected.standard||open);
  useLayoutEffect(()=>{
    const list=scroll.current;
    const line=list?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if(!list||!line||!visible)return;
    const reveal=()=>{
      const bounds=list.getBoundingClientRect(),item=line.getBoundingClientRect();
      if(item.top<bounds.top)list.scrollTop+=item.top-bounds.top;
      else if(item.bottom>bounds.bottom)list.scrollTop+=item.bottom-bounds.bottom;
    };
    reveal();
    const observer=new ResizeObserver(reveal);
    observer.observe(list);
    return ()=>observer.disconnect();
  },[active,selected?.id,pick,locate,visible]);

  function closeSearch(){
    setSearch(null);
    requestAnimationFrame(()=>opener.current?.focus({preventScroll:true}));
  }
  function render(row:MaterialLine){
    const {name,qty,code,specification,risk,entry}=row;
    const title=[name,specification,code,qty,risk].filter(Boolean).join(" · ");
    const content=<>
      <span className="cabinet-material-name">{name}
        {specification&&!name.includes(specification)&&<small>{specification}</small>}
      </span>
      {risk&&<CircleAlert className="cabinet-material-risk" size={15} aria-label={risk}/>}
      <span className="cabinet-material-qty">{qty}</span>
    </>;
    const target=row.meshId??entry?.target;
    return selection&&target?<button key={row.id} type="button" className="cabinet-material-row" title={title}
      disabled={selection.disabled} aria-pressed={selected===row}
      onClick={()=>{
        // Only this pick belongs to the child. A later click on the shared
        // mesh must select its main material, even if the target stays put.
        setLinked(entry?.related&&entry.id!==target?{id:row.id,pick:pick==null?undefined:pick+1,locate}:undefined);
        selection.select(target,!!entry&&entry.parts.length>1);
      }}>{content}</button>:
      <div key={row.id} className="cabinet-material-row" title={title}>{content}</div>;
  }
  return <section className="engineering-card cabinet-material-list" aria-label="装配清单">
    <header className="ae-options-head">
      {search===null?<><h2>装配清单</h2>
        <button ref={opener} type="button" title="搜索物料" aria-label="搜索物料" onClick={()=>setSearch("")}><Search/></button></>:
        <><Search aria-hidden="true"/><input type="search" autoFocus value={search} placeholder="名称、规格或物料编码" aria-label="搜索物料"
          onChange={e=>setSearch(e.target.value)} onKeyDown={e=>{
            if(e.key==="Escape"&&!e.nativeEvent.isComposing){e.preventDefault();e.stopPropagation();closeSearch();}
          }}/>
          <button type="button" aria-label="关闭搜索" onClick={closeSearch}><X/></button></>}
    </header>
    <div className="cabinet-material-scroll" ref={scroll}>
      {message&&<p role="status">{message}</p>}
      {stock.length>0&&<>
        <button type="button" className="cabinet-material-stock" aria-label="标配" aria-expanded={open}
          aria-controls={group} disabled={!!query} onClick={()=>setExpanded(!expanded)}>
          标配 <small>{stock.length}</small><ChevronDown size={16} aria-hidden="true"/>
        </button>
        <div id={group} hidden={!open}>{open&&stock.map(render)}</div>
      </>}
      {others.map(render)}
      {!matching.length&&(query||!message)&&<p role="status">{query?"没有匹配的物料":"暂无装配物料"}</p>}
    </div>
  </section>;
}
