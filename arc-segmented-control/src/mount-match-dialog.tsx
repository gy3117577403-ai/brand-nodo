import {useEffect,useMemo,useRef,useState} from "react";
import {Check,ChevronRight,Maximize2,Minimize2,PanelLeft,SearchX} from "lucide-react";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import {SearchField} from "./arc/search-field/search-field";
import Segments from "./arc/segmented-control/segmented-control";
import Button from "./arc/button/button";
import {Accordion} from "./arc/accordion/accordion";
import {sectionsFor,fallbackSection} from "./material-sections";
import {areaOf,optionName} from "./cabinet-areas";
import {stripId} from "./assembly-structure";
import {MatchPreview} from "./mount-match-preview";
import {aeKits,aeTariffs,kitWords} from "./ae-kits";
import {adapted,canPreviewRule,matchMembers} from "./mount-directory-data";
import {labels,loadLibrary,subjects,type Data} from "./mount-review";
import {sampleSize} from "./mount-match-data";
import {materialsChanged,notifyMaterialsChanged} from "./material-events";
import {errorText} from "./standard-config";
import type {PriceRecord} from "./price-library-api";
import type {ReviewLaunch} from "./mount-review-library";
import "./mount-match-dialog.css";

const doors=["AE-101:left","AE-101:right","AE-202"];
type Props={open:boolean;close:()=>void;start?:ReviewLaunch};
const tidy=(v:string)=>v.toLocaleLowerCase().replace(/\s+/g,"");
const titleOf=(p:PriceRecord)=>optionName(p)+(p.specification?.endsWith("配置")?" · "+p.specification.slice(0,-2):"");

function initial(data:Data,start?:ReviewLaunch){
  const r=data.directory.adaptations?.[start?.id??""];
  const candidates=doors.filter(k=>r?r.admitted.includes(k):data.items.some(p=>data.directory.adaptations?.[p.id]?.admitted.includes(k)));
  const scoped=candidates.filter(k=>k===start?.scope||k.split(":")[0]===start?.scope);
  const options=scoped.length?scoped:candidates;
  const exact=start?.locate&&start.scope&&doors.includes(start.scope)?start.scope:undefined;
  const scope=exact??options.find(k=>r?.scopes.includes(k))??options.find(k=>r?.available.includes(k))??options[0]??doors[0];
  const item=data.items.find(p=>p.id===start?.id);
  const members=item&&matchMembers(data.directory,item);
  return {scope,id:start?.id??"",done:!!members?.length&&members.every(m=>m.scopes.includes(scope))};
}

export function MatchDialog({open,close,start}:Props){
  const [data,set]=useState<Data>(),[error,fail]=useState(""),[reload,retry]=useState(0);
  const [busy,wait]=useState(false),[loading,load]=useState(true),[wide,max]=useState(false);
  const [notice,say]=useState("");
  const [cursor,move]=useState({scope:doors[0],id:"",done:false});
  const [query,search]=useState(""),[browsing,browse]=useState(false);
  const narrow=()=>window.matchMedia("(max-width: 930px)").matches;
  const [folded,fold]=useState(()=>!!start?.locate||narrow());
  const first=useRef(true),launch=useRef(start);
  const pending=useRef<typeof cursor|undefined>(undefined);
  const locked=busy||loading||!!error;
  const [auto,advance]=useState(!start?.id);
  const tree=useRef<HTMLDivElement>(null);
  const trigger=useRef(document.activeElement);
  useEffect(()=>{
    if(!open)return;
    const refresh=()=>{load(true);retry(i=>i+1);};
    window.addEventListener(materialsChanged,refresh);
    return ()=>window.removeEventListener(materialsChanged,refresh);
  },[open]);
  useEffect(()=>{
    if(!open){first.current=true;return;}
    if(first.current&&!document.activeElement?.closest(".am-dialog"))trigger.current=document.activeElement;
    const controller=new AbortController();
    load(true);fail("");
    // Don't reuse an in-flight read that began before the latest match write.
    loadLibrary(controller.signal).then(next=>{
      if(controller.signal.aborted)return;
      if(first.current){move(initial(next,launch.current));search("");first.current=false;}
      if(pending.current){move(pending.current);pending.current=undefined;}
      set(next);load(false);
    }).catch(e=>{if(!controller.signal.aborted){fail(errorText(e));load(false);}});
    return ()=>controller.abort();
  },[open,reload]);
  useEffect(()=>{
    if(!notice)return;
    const id=setTimeout(()=>say(""),3200);
    return ()=>clearTimeout(id);
  },[notice]);

  const {scope,done}=cursor;
  const list=useMemo(()=>data?subjects(data,true):[],[data]);
  const words=tidy(query);
  const rows=useMemo(()=>{
    if(!data)return [];
    const dir=data.directory;
    const granted=data.items.filter(p=>dir.adaptations?.[p.id]?.admitted.includes(scope));
    const seen=new Set<string>();
    const all=granted.flatMap(item=>{
      const owner=aeTariffs[item.code];
      if(owner&&!item.version&&granted.filter(m=>m.code===owner&&m.name===item.name&&m.version).length===1)return [];
      const id=dir.adaptations?.[item.id]?.kit;
      if(id&&seen.has(id))return [];
      if(id)seen.add(id);
      const kit=aeKits.find(k=>id==="kit:ae:"+k.id);
      const members=id?granted.filter(m=>dir.adaptations?.[m.id]?.kit===id):[item];
      // A legacy half-confirmation must open on the end still needing a match.
      const p=members.find(m=>m.id===cursor.id)??members.find(m=>!adapted(dir,m,scope))??
        members.find(m=>m.code===kit?.codes[0])??item;
      const slot=dir.doorStripRule?.code===p.code?{...p,id:stripId}:p;
      const area=p.section||fallbackSection(areaOf(slot.id,p.code,p.name)),title=kit?.name??titleOf(slot);
      const ready=(!kit||members.length===2)&&members.every(m=>canPreviewRule(dir,m,scope));
      return [{p,area,title,done:ready&&members.every(m=>adapted(dir,m,scope)),ready,members,
        text:tidy([area,title,...members.flatMap(m=>[m.name,m.code,m.modelCode,m.specification,m.material,kitWords(m.code)])].filter(Boolean).join(" "))}];
    });
    return sectionsFor(data.info.structure?.order).flatMap(([area])=>all.filter(r=>r.area===area).sort((a,b)=>
      Number(b.ready)-Number(a.ready)||a.title.localeCompare(b.title,"zh-CN",{numeric:true})||a.p.code.localeCompare(b.p.code)));
  },[data,scope,cursor.id]);
  const found=rows.filter(r=>r.text.includes(words));
  const shown=found.filter(r=>r.done===done);
  // Keep a location request on the requested article even when the technical
  // record changes while the directory is loading. Never fall through to row 1.
  const row=start?.locate?rows.find(r=>r.members.some(m=>m.id===start.id)):shown.find(r=>r.members.some(m=>m.id===cursor.id))??shown[0];
  const p=row?.p;
  const entry=list.find(s=>s.item.id===p?.id&&s.scope===scope);
  const dims=entry&&data&&row?.ready?sampleSize(entry,data):undefined;
  const missing=!!(data&&start?.id&&!browsing&&(start.locate?!row:!data.directory.adaptations?.[start.id]?.admitted.length));
  const next=row&&!start?.locate?shown.slice(shown.indexOf(row)+1).concat(shown.slice(0,shown.indexOf(row))).find(v=>v.ready):undefined;
  const counts=found.filter(r=>r.done).length;
  const changeDoor=(key:string)=>{
    if(locked||!data)return;
    const keep=p&&data.directory.adaptations?.[p.id]?.admitted.includes(key);
    if(start?.locate&&!keep)return;
    move({scope:key,id:keep?p.id:"",done:keep?matchMembers(data.directory,p).every(m=>m.scopes.includes(key)):done});
  };
  function afterMatch(yes:boolean,all:boolean){
    if(!p)return;
    const follow=yes&&auto&&next;
    pending.current={scope,id:follow?follow.p.id:p.id,done:follow?false:yes};
    say(row.title+" · "+(all?"全部适用柜型":labels[scope])+(yes?"已匹配":"已取消匹配"));
    notifyMaterialsChanged();
  }
  const activeGroup=row?.area;
  useEffect(()=>{
    if((narrow()&&folded)||loading||!tree.current)return;
    const target=tree.current.querySelector<HTMLElement>('[aria-current="true"]');
    if(target)target.scrollIntoView({block:"nearest"});
  },[p?.id,done,scope,folded,loading]);
  const sections=sectionsFor(data?.info.structure?.order).flatMap(([area,Icon])=>{
    const members=shown.filter(r=>r.area===area);
    if(!members.length&&(words||!shown.length))return [];
    return [{id:area,title:<span className="am-group"><Icon/>{area}<small>{members.length}</small></span>,
      content:<div className="am-members">{!members.length&&<small className="am-empty-group">暂无{done?"已匹配":"未匹配"}物料</small>}{members.map(r=>
        <button type="button" key={r.p.id} aria-current={p?.id===r.p.id?"true":undefined} disabled={busy||loading}
          title={r.title+" · "+r.members.map(m=>m.code).join(" / ")} onClick={()=>{
            move({scope,id:r.p.id,done});if(narrow())fold(true);
          }}>
          <span><b>{r.title}</b><small>{r.members.length>1?"1 套":r.p.code}</small></span>
          {r.done?<Check/>:r.ready?<ChevronRight/>:<small>{r.p.meshUrl?"缺规则":"缺模型"}</small>}
        </button>)}</div>}];
  });
  const noRows=<div className="am-empty" role="status"><SearchX/>
    <p>{found.length?(done?"暂无已匹配物料":"没有待匹配物料"):words?"未找到相关物料":"该柜型暂无物料"}</p>
    {found.length?<Button size="sm" variant="secondary" onClick={()=>move({scope,id:"",done:!done})}>
      {done?"查看未匹配":"查看已匹配"}</Button>:words?<Button size="sm" variant="secondary" onClick={()=>search("")}>清空搜索</Button>:null}</div>;

  return <Dialog open={open} onOpenChange={v=>{if(!v&&!busy)close();}}>
    <DialogContent title={start?.locate?"装配定位":"三维装配规则"} className="arc-workbench-theme fit-dialog mr-dialog am-dialog"
      data-wide={wide||undefined} closeLabel="关闭三维装配规则" onPointerDownOutside={e=>e.preventDefault()}
      onCloseAutoFocus={e=>{
        const origin=trigger.current;
        const target=origin instanceof HTMLElement&&origin.isConnected&&origin!==document.body?origin:
          start?.id?document.querySelector<HTMLElement>('[data-match-item="'+CSS.escape(start.id)+'"]'):null;
        if(target){e.preventDefault();target.focus({preventScroll:true});}
      }}
      onEscapeKeyDown={e=>{if(busy)e.preventDefault();}}>
      <button className="mr-max" type="button" aria-label={wide?"还原窗口":"最大化"} onClick={()=>max(!wide)}>{wide?<Minimize2/>:<Maximize2/>}</button>
      <div className="mr-body am-desk" data-folded={folded||undefined} aria-busy={loading}>
        {error&&<div role="alert" className="am-failed">{error}
          <Button variant="secondary" size="sm" onClick={()=>retry(n=>n+1)}>重新读取</Button></div>}
        {!data?(!error&&<div className="mr-message" role="status"><span className="mr-spin"/>正在读取装配规则…</div>):
          missing&&start?.locate?<div className="am-empty"><p>此规格与门型的关联已变化，请返回物料总库重新查看。</p>
            <Button variant="secondary" onClick={close}>返回物料总库</Button></div>:
          missing?<div className="am-empty"><p>该物料未关联 AE 柜型。请先在价格库设置适用柜型。</p>
            <Button variant="secondary" onClick={close}>返回价格库</Button>
            <Button onClick={()=>{browse(true);move(initial(data));}}>查看 AE 物料</Button></div>:
          <>
            {!start?.locate&&<div className="am-rail">
              <div className="am-filter">
                <SearchField label="搜索物料" clearLabel="清空搜索" value={query} placeholder="搜索名称、型号或编码"
                  disabled={busy||loading} onValueChange={q=>{search(q);move({...cursor,id:""});}}/>
                <Segments label="匹配状态" variant="workbench" fullWidth value={done?"done":"todo"}
                  onValueChange={v=>{if(!busy&&!loading)move({scope,id:"",done:v==="done"});}}
                  options={[{label:"未匹配",value:"todo",disabled:busy||loading,accessory:<small>{found.length-counts}</small>},
                    {label:"已匹配",value:"done",disabled:busy||loading,accessory:<small>{counts}</small>}]}/>
              </div>
              <div className="am-tree" ref={tree} role="navigation" aria-label="结构物料">
                {words?sections.map(a=><section key={a.id}><h3>{a.title}</h3>{a.content}</section>):
                  <Accordion key={[scope,done,activeGroup].join("/")} items={sections}
                    defaultOpen={Math.max(0,sections.findIndex(a=>a.id===activeGroup))}/>}
                {!sections.length&&noRows}
              </div>
            </div>}
            <div className="am-main">
              <div className="am-toolbar">
                {!start?.locate&&<Button size="sm" variant="ghost" className="am-toggle" aria-label={folded?"显示物料":"隐藏物料"}
                  onClick={()=>fold(!folded)}><PanelLeft/>{folded?"物料":"预览"}</Button>}
                <Segments label="预览柜型" variant="workbench" value={scope} onValueChange={changeDoor}
                  options={doors.map(value=>({value,label:labels[value],disabled:locked||!!start?.locate&&
                    (!p||!data.directory.adaptations?.[p.id]?.admitted.includes(value))}))}/>
                {row&&row.members.length>1&&<select aria-label="查看套件装配位置" value={p?.id} disabled={locked}
                  onChange={e=>move({scope,id:e.target.value,done})}>
                  {row.members.map(m=><option key={m.id} value={m.id}>{m.kitPartName??m.code}</option>)}
                </select>}
                {dims&&<span className="am-dims">{dims.width} × {dims.height} × {dims.depth} mm</span>}
                <span className="mr-spacer"/>
                {loading?<span className="mr-spin" role="status" aria-label="正在同步"/>:
                  p&&<span className="ae-match-state" data-ok={row.done||undefined}>{start?.locate?(row.done?"技术已匹配":"技术未匹配"):done?"已匹配":"未匹配"}</span>}
              </div>
              {p?<MatchPreview key={p.id} item={p} request={{id:p.id,scope,locate:start?.locate}} data={data}
                entries={entry?[entry]:[]} busy={locked} wait={wait} syncMatch={notifyMaterialsChanged}
                workspace={{afterMatch,auto,advance,title:row.title,hasNext:!!next}}/>:noRows}
            </div>
          </>}
        {notice&&<span className="am-notice" role="status"><Check/>{notice}</span>}
      </div>
    </DialogContent>
  </Dialog>;
}
