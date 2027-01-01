import { AssemblyEntry,CompareAssembly,type RowFacts } from "./assembly-edit-tools";
import type {Comparison} from "./assembly-edit-model";
import {aeMountedPartName} from "./ae-kits";
import {ancestors,materialOutline,type MaterialNode,type MaterialSection,type Group} from "./material-outline";
import {type ReactNode,useId,useLayoutEffect,useRef,useState} from "react";
import {ChevronDown,CircleAlert,Search,X} from "lucide-react";
import "./material-tree-view.css";

export type Selection={
  active:string;select:(id:string,group?:boolean)=>void;disabled?:boolean;
  branches?:{pickRequest:number;locateRequest?:number};
};

type Line={
  id:string;name:string;qty:string;standard:boolean;owner?:string;section?:MaterialSection;
  code?:string;specification?:string;risk?:string;meshId?:string;
  entry?:{id:string;target:string;related?:boolean;parts:readonly {direction?:number}[];row?:{rod?:{side?:string}|null}};
};

// The standalone viewer and the archived order use different mesh indexes.
// Only the caller can resolve a scene hit back to the corresponding physical item.
export function MaterialTreeView<MaterialLine extends Line>({
  rows,selection,message,groupedMaterials,matchesMaterial,selectedMaterial,facts,compare,bottom,summary,
}:{
  rows:MaterialLine[];selection?:Selection;message?:ReactNode;facts?:(item:MaterialLine)=>RowFacts;compare?:Comparison;bottom?:ReactNode;summary?:ReactNode;
  groupedMaterials:(rows:MaterialLine[])=>Group<MaterialLine>[];
  matchesMaterial:(row:MaterialLine,query:string)=>boolean;
  selectedMaterial:(rows:MaterialLine[],active?:string,preferred?:string)=>MaterialLine|undefined;
}){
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
  const [opened,setOpened]=useState<Record<string,boolean>>({"section/standard":true,"section/optional":true});
  const {sections,index}=materialOutline(groupedMaterials(rows));
  type Node=MaterialNode<MaterialLine>;
  const names=(line:MaterialLine)=>aeMountedPartName({...line,rod:line.entry?.row?.rod},line.entry?.parts[0]?.direction);
  const matches=new Set<string>();
  const revealPath=new Set<string>();
  if(query){
    function includeBranches(node:Node){
      for(const child of node.children){matches.add(child.key);includeBranches(child);}
      if(node.children.length)revealPath.add(node.key);
    }
    for(const node of index.values()){
      const line=node.line!;
      if(!matchesMaterial(line,query)&&!names(line).toLowerCase().includes(query))continue;
      matches.add(node.key);
      includeBranches(node);
      for(const key of ancestors(node)){matches.add(key);revealPath.add(key);}
    }
  }
  const isOpen=(key:string)=>revealPath.has(key)||!!opened[key];
  const path=ancestors(selected&&index.get(selected.id));
  const visible=selected&&(!query||matches.has("item/"+selected.id))&&path.every(isOpen);
  // Reveal only on an explicit pick, never on every camera movement or refresh.
  const pathKey=JSON.stringify(path);
  useLayoutEffect(()=>{
    if(!selected)return;
    if(path.some(key=>!opened[key]))setOpened(before=>({...before,...Object.fromEntries(path.map(k=>[k,true]))}));
    if(query&&!matches.has("item/"+selected.id))setSearch("");
  },[active,selected?.id,pick,locate,pathKey]);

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
  function render(node:Node,depth=0):ReactNode {
    if(query&&!matches.has(node.key))return null;
    const row=node.line;
    const name=row?names(row):node.name;
    const {entry}=row??{};
    const {key,qty,risk}=node;
    const open=isOpen(key);
    const branch=node.children.length>0&&(!query||revealPath.has(key));
    const toggle=()=>setOpened(old=>({...old,[key]:!old[key]}));
    const arrow=<ChevronDown size={15} aria-hidden="true"/>;
    const alert=risk&&<CircleAlert className="cabinet-material-risk" size={14} aria-label={risk}/>;
    const target=row?.meshId??entry?.target;
    const content=<><span className="cabinet-material-name">{name}</span>{alert}</>;
    // Kit headings are display-only. Keep their per-cabinet quantity and both
    // components discoverable without treating the heading as a third part.
    const details:RowFacts|undefined=row?facts?.(row):key.startsWith("kit/")?{
      actions:[],info:[["每台用量",qty],["组成",node.children.map(child=>
        (child.line?names(child.line):child.name)+" × "+child.qty).join("、")],["核对",risk||""]]
    }:undefined;
    const wrapper=(body:ReactNode)=>details?
      <AssemblyEntry name={name} entryKey={row?.id??key} facts={details}>{body}</AssemblyEntry>:
      <div className="cabinet-material-pick">{body}</div>;
    const id=depth===0?group+"-"+key.slice(8):undefined;
    return <div key={key} className="cabinet-material-branch">
      {depth===0?<button type="button" className="cabinet-material-stock" aria-label={name}
        aria-expanded={open} aria-controls={id} disabled={!!query} onClick={toggle}>
        {name}{alert}<span style={{marginLeft:"auto"}}>{arrow}</span>
      </button>:wrapper(<>
        {branch&&target&&selection&&<button type="button" className="cabinet-material-toggle"
          aria-label={(open?"收起":"展开")+name+"的配件"} aria-expanded={open} disabled={!!query} onClick={toggle}>{arrow}</button>}
        {row&&selection&&target?<button type="button" className="cabinet-material-row"
          disabled={selection.disabled} aria-pressed={selected===row}
          onClick={()=>{
            // Preserve the picked fastener when its geometry belongs to the parent.
            setLinked(entry?.related&&entry.id!==target?{id:row.id,pick:pick==null?undefined:pick+1,locate}:undefined);
            selection.select(target,!!entry&&entry.parts.length>1);
            if(branch&&!open)toggle();
          }}>{content}</button>:branch?
          <button type="button" className="cabinet-material-row"
            aria-expanded={open} disabled={!!query} onClick={toggle}>{arrow}{content}</button>:
          <div className="cabinet-material-row">{content}</div>}
      </>)}
      {branch&&<div id={id} hidden={!open} className={depth?"cabinet-material-children":undefined}>
        {open&&node.children.map(child=>render(child,depth+1))}
      </div>}
    </div>;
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
    {compare&&<CompareAssembly compare={compare}/>}
    <div className="cabinet-material-scroll" ref={scroll}>
      {!query&&!message&&summary}
      {message&&<p role="status">{message}</p>}
      {sections.map(node=>render(node))}
      {bottom}
      {(!sections.length||query&&!matches.size)&&(query||!message)&&<p role="status">{query?"没有匹配的物料":"暂无装配物料"}</p>}
    </div>
  </section>;
}
