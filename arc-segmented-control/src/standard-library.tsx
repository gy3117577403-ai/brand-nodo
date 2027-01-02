import { useEffect, useRef, useState } from "react";
import { History, Search } from "lucide-react";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import {RuleBoard} from "./assembly-rules";
import {StandardNodeEditor} from "./standard-node-editor";
import {commitDraft,validateRules} from "./assembly-rule-trial";
import {NewRule,emptyRule} from "./assembly-rule-new";
import {byId,ruleLabel} from "./assembly-rule-text";
import { materialsChanged, notifyMaterialsChanged } from "./material-events";
import { loadBook, saveBook, type ConfigBook, type ConfigNode, type ConfigSpec } from "./standard-api";
import profile from "./ae-linkage.json" with {type:"json"};
import { PanelLeft, ClipboardCheck, Network, ListTree, Box, Columns3, Check, X } from "lucide-react";
import {AssemblyOverview, type AssemblyPage} from "./assembly-overview";
import {hands, doors, forDoor, modelOf, nodeKeys, type Hand} from "./assembly-readout";
import {CompareRevision, Diff} from "./assembly-rule-tools";
import "./standard-library.css";

const {outerDoorRule} = profile;
function leafWidth(width:number,doors:number) {
  return Math.max(0, (width-outerDoorRule.sideGap*2-(doors===2 ? outerDoorRule.middleGap : 0))/doors);
}

const failure = (error:unknown) => error instanceof Error ? error.message : "请求失败，请重试";
function initialSpec(target:string):ConfigSpec {
  const dual = target === "AE-202";
  return {width:1000, height:1800, depth:600, thickness:1.5, doorWidth:leafWidth(1000,dual ? 2 : 1), doorHeight:1800-2*outerDoorRule.endGap,
    doors:dual ? 2 : 1, door:dual ? "double" : "single", material:"steel", hinge:dual ? "both" : "left",
    measurements:{}, selected:[]};
}
function Loading({label}:{label:string}) {
  const [start] = useState(Date.now);
  const [seconds, set] = useState(0);
  useEffect(() => {
    const tick = window.setInterval(() => set(Math.floor((Date.now() - start)/1000)), 1000);
    return () => window.clearInterval(tick);
  }, [start]);
  return <span role="status">{label} · {seconds} 秒</span>;
}

type Panel="edit"|"history"|"publish"|"leave"|"restore";
type Guard = { current: ((leave:()=>void)=>void) | null };
export function StandardLibrary({guard,start,review}:{guard:Guard;review:boolean;start?:{target:string;item:string}}) {
  const [book,setBook] = useState<ConfigBook>();
  const [nodes,setNodes] = useState<ConfigNode[]>([]);
  const [draft,setDraft]=useState<ConfigNode>();
  const [back,fromList]=useState(false);
  const [notice,announce]=useState("");
  const [restored,markRestored]=useState(false);
  const validating=useRef<AbortController|null>(null);
  const trigger=useRef<HTMLElement|null>(null);
  const [filter,setFilter] = useState("");
  const [panel,show] = useState<Panel>();
  const [busy,setBusy] = useState("读取配置");
  const [error,setError] = useState("");
  const [spec,setSpec] = useState(()=>initialSpec(""));
  const [restore,setRestore] = useState(0);
  const [diff,compare]=useState(0);
  const [page,go]=useState<AssemblyPage>("summary");
  const [rail,setRail]=useState(()=>{
    try{return localStorage.getItem("nodo.assembly.rail")==="closed";}catch{return false;}
  });
  const [stageRail,toggleStage]=useState(false);
  const compact=page==="stage"?!stageRail:rail;
  function collapse(value:boolean){
    if(page==="stage"){toggleStage(!value);return;}
    setRail(value);
    try{localStorage.setItem("nodo.assembly.rail",value?"closed":"open");}catch{/* session only */}
  }
  const [searching,searchSeries]=useState(false);
  const [entry,setEntry]=useState<{key:string;hand:Hand}>();
  const [liveSpec,setLiveSpec]=useState(()=>initialSpec("AE-101"));
  const leave = useRef<()=>void>(()=>{});
  const token = useRef<AbortController|null>(null);
  const [changed,markChanged] = useState(false);
  const publishing = useRef(false);
  const saved=draft&&nodes.find(n=>n.id===draft.id);
  const editing=panel==="edit"&&!!draft;
  const modified=!!draft&&JSON.stringify(saved)!==JSON.stringify(draft);
  const dirty=!!book&&(restored||(nodes!==book.nodes&&JSON.stringify(nodes)!==JSON.stringify(book.nodes)));
  const editable = !!book?.editable && !busy;
  const ask = (action:()=>void) => {
    if (busy||editing) return;
    if (!dirty) {action();return;}
    leave.current=action;
    show("leave");
  };
  useEffect(()=>{
    guard.current=ask;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault(); e.returnValue=true;};
    if(dirty||editing&&modified) window.addEventListener("beforeunload",warn);
    return ()=>{guard.current=null;window.removeEventListener("beforeunload",warn);};
  },[dirty,busy,guard,editing,modified]);

  function adopt(next:ConfigBook, historical=false, hand?:Hand) {
    markChanged(false);setBook(next);setNodes(historical ? [...next.nodes] : next.nodes);
    const ae=next.target==="AE-101"||next.target==="AE-202";
    const direction=hand??(next.target==="AE-202"?"both":liveSpec.hinge==="right"?"right":"left");
    const context=ae?forDoor(liveSpec,direction):initialSpec(next.target);
    if(ae)setLiveSpec(context);
    setDraft(undefined);markRestored(historical);fromList(false);setSpec(context);announce("");
    const opening=new URLSearchParams(location.search);
    if(!ae||historical||page==="rules"||!book&&opening.get("assembly")==="rules")go("rules");
    else if(!hand||page==="stage"&&!next.previewModels)go("summary");
    compare(0);
    show(undefined);
  }
  async function read(target?:string, revision?:number,hand?:Hand,position?:string) {
    token.current?.abort();
    const controller=new AbortController();
    token.current=controller;
    setBusy("读取配置");setError("");
    try {
      const next=await loadBook(target,controller.signal,revision);
      if(!controller.signal.aborted) {
        if(book?.target===next.target&&!revision&&!hand&&!dirty){
          markChanged(false);setBook(next);setNodes(next.nodes);
          if(!next.previewModels&&page==="stage")go("summary");
        }else adopt(next,revision!==undefined,hand);
        if(hand&&position&&next.previewModels){go("stage");setEntry({key:position,hand});}
        if(!book && start?.item) {
          const item=next.items.find(i=>i.parts?.some(part=>part.id===start.item))?.id ?? start.item;
          const node=next.nodes.find(n=>n.itemId===item || n.rules.some(r=>r.itemId===item));
          if(node&&node.mode!=="group"){go("rules");setDraft(node);show("edit");}
        }
      }
    } catch(e) {if(!controller.signal.aborted) setError(failure(e));}
    finally {if(!controller.signal.aborted) setBusy("");}
  }
  useEffect(()=>{
    const url=new URLSearchParams(location.search);
    const requested=url.get("assembly")==="rules"&&url.get("cabinet")==="AE";
    const direction=requested?"left":undefined;
    void read(start?.target||(requested?"AE-101":undefined),undefined,start?.target?undefined:direction);
    return ()=>{token.current?.abort();validating.current?.abort();};
  },[]);
  useEffect(()=>{
    if(!notice)return;
    const timer=window.setTimeout(()=>announce(""),3200);
    return ()=>clearTimeout(timer);
  },[notice]);
  useEffect(()=>{
    const update=()=>{if(!publishing.current)markChanged(true);};
    window.addEventListener(materialsChanged,update);
    return ()=>window.removeEventListener(materialsChanged,update);
  },[]);
  useEffect(()=>{
    if(changed&&book&&!dirty&&!busy&&!panel){
      markChanged(false);
      void read(book.target);
    }
  },[changed,book,dirty,busy,panel]);

  function openRule(node:ConfigNode){
    if(busy||node.mode==="group")return;
    trigger.current=document.activeElement instanceof HTMLElement?document.activeElement:null;
    if(page==="summary"&&book)fromList(true);
    setError("");announce("");go("rules");setDraft(node);show("edit");
  }
  function reveal(id:string){
    const node=nodes.find(n=>n.id===id);
    if(node)openRule(node);
  }
  if (!book) return <div className="std-actions">{busy ? <Loading label={busy}/> : <>
    <span role="alert">{error}</span><Button size="sm" onClick={()=>read()}>重试</Button></>}</div>;

  const {items,targets,target,history,revision,published} = book;
  const ae=target==="AE-101"||target==="AE-202";
  const rules=page==="rules"||!ae;
  const currentDoor:Hand=target==="AE-202"?"both":liveSpec.hinge==="right"?"right":"left";
  const changeDoor=(hand:Hand)=>{
    if(hand===liveSpec.hinge||busy)return;
    const next=modelOf(hand);
    if(next!==target)ask(()=>read(next,undefined,hand));
    else {
      setLiveSpec(forDoor(liveSpec,hand));setSpec({...forDoor(spec,hand),selected:spec.selected});
    }
  };
  const locate=(hand:Hand,key:string)=>{
    if(busy||!book.previewModels)return;
    const next=modelOf(hand);
    if(next!==target){ask(()=>read(next,undefined,hand,key));return;}
    changeDoor(hand);go("stage");setEntry({key,hand});
  };
  const label = targets.find(t=>t.code===target)?.name || target;
  const live = book.source && book.source !== target ? "沿用 "+book.source+" V"+book.live :
    published ? "已发布 V"+published : book.source ? "默认配置" : "未配置";
  const versions = revision && revision!==published ? "草稿 V"+revision+" · "+live : live;
  const matches = (t:ConfigBook["targets"][number]) => [t.name,t.code,t.displayCode,t.parent].join(" ").toLowerCase().includes(filter.trim().toLowerCase());
  const groups = targets.filter(t=>!t.parent || !targets.some(p=>p.code===t.parent)).map(t=>{
    const children=targets.filter(child=>child.parent===t.code && (matches(t)||matches(child)));
    return matches(t)||children.length ? [t,...children] : [];
  }).filter(group=>group.length>0);

  const close=()=>{
    if(busy&&!validating.current)return;
    validating.current?.abort();validating.current=null;
    setBusy("");setDraft(undefined);show(undefined);setError("");
  };
  async function confirm(){
    if(!book||!editable||!draft||!modified||validating.current)return;
    const next=commitDraft(book,nodes,draft);
    const row=next.find(n=>n.id===draft.id)!;
    const controller=new AbortController();
    validating.current=controller;
    const timer=window.setTimeout(()=>controller.abort(),12000);
    setBusy("确认中");setError("");
    try{
      const errors=await validateRules(book,next,spec,controller.signal,row);
      if(validating.current!==controller)return;
      if(errors.length){setError(errors[0]);return;}
      setNodes(next);show(undefined);setDraft(undefined);
    }catch(e){
      if(validating.current===controller)setError(controller.signal.aborted?"请求超时，请重试":failure(e));
    }finally{
      clearTimeout(timer);
      if(validating.current===controller){validating.current=null;setBusy("");}
    }
  }
  async function save(publish:boolean){
    if(busy||!book?.editable||publishing.current)return false;
    publishing.current=true;
    setBusy(publish?"正在发布":"保存草稿");setError("");
    const controller=new AbortController();
    const timer=window.setTimeout(()=>controller.abort(),16000);
    try{
      if(publish){
        const errors=await validateRules(book,nodes,spec,controller.signal);
        if(errors.length){setError(errors.slice(0,3).join("，"));return false;}
      }
      clearTimeout(timer);
      const next=await saveBook(target,revision,nodes,spec,publish);
      setBook(next);setNodes(next.nodes);show(undefined);markRestored(false);markChanged(false);
      announce(publish?"已发布":"草稿已保存");
      if(publish)notifyMaterialsChanged();
      return true;
    }catch(e){setError(controller.signal.aborted?"请求超时，请重试":failure(e));return false;}
    finally{clearTimeout(timer);publishing.current=false;setBusy("");}
  }
  const changing=!!draft&&!!saved;
  const editorTitle=changing?ruleLabel(draft!,byId(items)):"新增规则";
  const title={edit:editorTitle,history:"版本记录",publish:"发布装配规则",leave:"放弃未保存的更改？",restore:"载入历史版本"};
  const scope=target==="AE-101"?"AE 箱左单门和右单门":target==="AE-202"?"AE 箱双开门":label;
  return <section className="std-lib" aria-label="装配库">
    <header className="std-head ab-top">
      <div className="std-actions">
        <button className="std-icon" aria-label={compact?"展开产品系列":"收起产品系列"} title="产品系列" aria-expanded={!compact}
          onClick={()=>collapse(!compact)}><PanelLeft size={16}/></button>
        <h2>{ae?"AE 箱":label}</h2>
        {ae&&<div className="ab-switch" aria-label="AE 箱门型">{hands.map(hand=>
          <button key={hand} disabled={!!busy||!targets.some(t=>t.code===modelOf(hand))}
            aria-pressed={liveSpec.hinge===hand} onClick={()=>changeDoor(hand)}>{doors[hand]}</button>)}</div>}
        <span role="status">{busy&&!panel?<Loading label={busy}/> : <>
          {rules?versions:live.startsWith("已发布")?live:""}{dirty?" · 草稿未保存":!rules&&revision!==published?" · 有草稿":""}
        </>}</span>
        {changed&&dirty&&<Button size="sm" variant="ghost" disabled={!!busy} onClick={()=>ask(()=>read(target))}>总库已更新 · 重新读取</Button>}
      </div>
      <div className="std-actions">
        {ae&&<div className="ab-tabs" aria-label="装配库视图">
          {([["summary","装配清单",ListTree],["rules","装配规则",Network],["stage","三维预览",Box],["compare","门型对比",Columns3]] as const)
            .filter(([id])=>id!=="stage"||book.previewModels).map(([id,name,Icon])=>
              <button key={id} aria-pressed={page===id} disabled={!!busy} onClick={()=>{if(id!=="rules"){fromList(false);}go(id);}}><Icon/>{name}</button>)}
        </div>}
        {ae&&!rules&&<button className="ab-action" aria-pressed={page==="checks"} disabled={!!busy} onClick={()=>go(page==="checks"?"summary":"checks")}><ClipboardCheck/>装配检查</button>}
        <Button variant="ghost" size="sm" disabled={!!busy} onClick={()=>{compare(0);show("history");}}><History size={15}/> 版本记录</Button>
      </div>
    </header>
    {notice&&<div role="status" className="ar-flash">{notice}</div>}
    {error&&!panel&&<div role="alert" className="std-actions std-warn">{error}
      <Button variant="secondary" size="sm" onClick={()=>ask(()=>read(target))}>重新读取</Button></div>}
    <div className="ab-layout" data-collapsed={compact}>
      <nav aria-label="产品系列" className="std-targets" hidden={compact}>
        <div className="std-head"><h3>产品系列</h3>
          <button aria-label={searching?"收起搜索":"查找系列"} onClick={()=>{searchSeries(!searching);setFilter("");}}>
            {searching?<X size={15}/>:<Search size={15}/>}</button>
        </div>
        {searching&&<label className="std-search"><Search size={15}/><input autoFocus aria-label="查找柜型" placeholder="名称或编码"
          value={filter} onKeyDown={e=>{if(e.key==="Escape"){setFilter("");searchSeries(false);}}} onChange={e=>setFilter(e.target.value)}/></label>}
        {groups.map(group=><div key={group[0].code}>
          {group.filter(t=>t.code!=="AE-101"&&t.code!=="AE-202"||!group.some(p=>p.code==="AE")).map((t,i)=>{
            const code=t.code==="AE"&&targets.some(k=>k.code==="AE-101")?"AE-101":t.code;
            const active=t.code==="AE"?ae||target==="AE":t.code===target;
            return <button key={t.code} data-child={i>0||undefined} aria-current={active}
              title={[t.name,t.displayCode||t.code,["JA","JE"].includes(t.code)?"AE 历史映射":""].filter(Boolean).join(" · ")}
              disabled={!!busy} onClick={()=>{if(!active||target==="AE"&&code!==target)ask(()=>read(code));}}>
              <span>{t.name}</span>{t.selectionPaused&&<small>暂停</small>}{active&&<Check size={15}/>}</button>;
          })}
        </div>)}
        {!groups.length&&<p>未找到柜型</p>}
      </nav>
      {ae&&<AssemblyOverview book={book} spec={liveSpec} page={page} go={go} entry={entry} locate={locate}
        review={review&&book.review} manage={book.review&&!busy&&!dirty&&!changed} reload={()=>ask(()=>read(target))}
        setSpec={s=>{setLiveSpec(s);setSpec({...s,selected:[],measurements:{}});}} reveal={reveal}/>}
      {rules&&<RuleBoard key={target+"/"+currentDoor} door={currentDoor} book={book}
        nodes={nodes} busy={!!busy} active={draft?.id} dirty={dirty} pending={revision!==published}
        add={()=>openRule(emptyRule())} reveal={reveal} save={()=>void save(false)} publish={()=>{setError("");show("publish");}}
        returnToList={back&&ae?()=>{fromList(false);go("summary");}:undefined}/>}
    </div>
    <Dialog open={!!panel} onOpenChange={open=>{if(!open)close();}}>
      <DialogContent className={"arc-workbench-theme std-dialog"+(editing?" sr-modal":"")}
        data-wide={editing&&!!draft?.rules.length&&items.find(i=>i.id===draft.rules[0].itemId)?.kind!=="kit"||undefined}
        title={panel?title[panel]:""} closeLabel="关闭" aria-describedby={undefined}
        onPointerDownOutside={e=>{if(editing&&modified)e.preventDefault();}}
        onCloseAutoFocus={e=>{
          const origin=trigger.current;
          trigger.current=null;
          if(origin?.isConnected){e.preventDefault();origin.focus({preventScroll:true});}
        }}>
        {editing&&draft&&<div className="sr-form">
          <div className="sr-scroll">
            {!changing&&<fieldset disabled={!!busy}>
              <NewRule book={book} nodes={nodes} node={draft} change={n=>{setError("");setDraft(n);}}/>
            </fieldset>}
            {nodeKeys(draft).some(Boolean)&&<fieldset disabled={!!busy}>
              <StandardNodeEditor key={changing?draft.id:draft.itemId||nodeKeys(draft)[0]}
                node={draft} nodes={nodes} book={book} readOnly={!book.editable}
                onChange={n=>{if(editable){setError("");setDraft(n);}}}/>
            </fieldset>}
          </div>
          {error&&<p className="sr-error" role="alert">{error}</p>}
          <div className="sr-footer">
            <Button size="sm" variant="secondary" onClick={close}>{book.editable?"取消":"关闭"}</Button>
            {book.editable&&<Button size="sm" disabled={!editable||!modified||!nodeKeys(draft).some(Boolean)}
              loading={!!busy} onClick={()=>void confirm()}>确定</Button>}
          </div>
        </div>}
        {!editing&&<>
          {busy&&<Loading label={busy}/>}
          {error&&<p role="alert" className="std-warn">{error}</p>}
          {panel==="publish"&&<p>将修改应用于{scope}{book.inherited.length?"及沿用的柜型 "+book.inherited.join("、"):""}？</p>}
        {panel==="history"&&<>
          {(!history.length||dirty)&&<Diff from={book.liveNodes} to={nodes} items={items}/>}
          {!history.length&&<p>当前柜型暂无保存记录</p>}
        </>}
        {panel==="history"&&history.map(h=><div key={h.revision}><div className="std-head std-revision">
          <div><strong>V{h.revision} · {h.published?"已发布":"草稿"}</strong>
            <small>{h.actor} · {new Date(h.created).toLocaleString("zh-CN")}</small></div>
          <div className="std-actions"><Button size="sm" variant="ghost" onClick={()=>compare(diff===h.revision?0:h.revision)}>{diff===h.revision?"收起":"对比"}</Button>
          {book.editable&&<Button size="sm" variant="secondary" disabled={!!busy} onClick={()=>{setRestore(h.revision);show("restore");}}>载入</Button>}</div>
        </div>{h.revision===diff&&<CompareRevision book={book} revision={diff}/>}</div>)}
        {panel==="restore"&&<p>将 V{restore} 载入编辑区，替换当前未保存的修改。保存后生成新版本。</p>}
          <div className="std-actions std-footer">
            <Button size="sm" variant="secondary" disabled={!!busy} onClick={close}>
              {panel==="leave"?"继续编辑":panel==="history"?"关闭":"取消"}</Button>
            {panel==="leave"&&book.editable&&<Button size="sm" disabled={!!busy} onClick={async()=>{
              const ok=await save(false);if(ok)leave.current();
            }}>保存草稿后离开</Button>}
            {panel==="publish"&&<Button size="sm" disabled={!editable} onClick={()=>void save(true)}>确认发布</Button>}
            {panel==="leave"&&<Button size="sm" variant="danger" onClick={()=>{close();leave.current();}}>放弃修改</Button>}
            {panel==="restore"&&<Button size="sm" disabled={!editable} onClick={()=>read(target,restore)}>确认载入</Button>}
          </div>
        </>}
      </DialogContent>
    </Dialog>
  </section>;
}
