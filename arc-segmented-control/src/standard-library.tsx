import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronRight, CircleAlert, Copy, History, Plus, Search, Trash2 } from "lucide-react";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import {RuleBoard} from "./assembly-rules";
import {NewRule} from "./assembly-rule-new";
import {errorOwners,localIssues,sampleName,sampling} from "./assembly-rule-text";
import { materialsChanged, notifyMaterialsChanged } from "./material-events";
import { loadBook, previewBook, saveBook, type ConfigBook, type ConfigNode, type ConfigResult, type ConfigSpec } from "./standard-api";
import profile from "./ae-linkage.json" with {type:"json"};
import { PanelLeft, ClipboardCheck, Network, ListTree, Box, Columns3, Check, X } from "lucide-react";
import {AssemblyOverview, type AssemblyPage} from "./assembly-overview";
import {hands, doors, forDoor, modelOf, nodeKeys, type Hand} from "./assembly-readout";
import {Boundaries, CompareRevision, dependents, Diff, Reuse} from "./assembly-rule-tools";
import "./standard-library.css";

const {outerDoorRule} = profile;
function leafWidth(width:number,doors:number) {
  return Math.max(0, (width-outerDoorRule.sideGap*2-(doors===2 ? outerDoorRule.middleGap : 0))/doors);
}

const failure = (error:unknown) => error instanceof Error ? error.message : "请求失败，请重试";
const newId = () => "n" + Array.from(crypto.getRandomValues(new Uint32Array(3)), i => i.toString(36)).join("");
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

function branch(nodes:ConfigNode[], root:string) {
  const ids = new Set([root]);
  for (const id of ids) for (const n of nodes) if (n.parent === id) ids.add(n.id);
  return ids;
}

const foamId = "process:" + profile.foamRule.family;
function trialName(nodes:ConfigNode[],id:string,name:string) {
  const node=nodes.find(n=>n.id===id);
  const owner=nodes.find(n=>n.id===node?.parent);
  return owner && (node?.itemId===foamId || nodes.some(n=>n.id!==id&&n.name===node?.name))
    ? owner.name+" · "+name : name;
}

function Trial({spec, nodes, target, change}:{spec:ConfigSpec; nodes:ConfigNode[]; target:string; change:(v:ConfigSpec)=>void}) {
  const dims = {width:"柜宽",height:"柜高",depth:"柜深",thickness:"板厚",doorWidth:"门板宽",doorHeight:"门板高"};
  const hidden = new Set<string>();
  const active = (n:ConfigNode)=>n.enabled && (n.mode!=="optional" || spec.selected.includes(n.id));
  for (const n of nodes) if (!active(n)) hidden.add(n.id);
  for (const key of hidden) for (const n of nodes) if(n.parent===key) hidden.add(n.id);
  const choices = nodes.filter(n=>n.enabled && n.mode === "optional" && !hidden.has(n.parent));
  const needsBrace = (n:ConfigNode) => n.itemId === "inner:brace" &&
    choices.some(p=>p.parent === n.parent && p.itemId === "inner:strip" && spec.selected.includes(p.id));
  const [manual, setManual] = useState(()=>({
    doorHeight:spec.doorHeight!==spec.height-2*outerDoorRule.endGap,
    doorWidth:spec.doorWidth!==leafWidth(spec.width,spec.doors),
  }));
  const update = (changes:Partial<ConfigSpec>) => {
    const next = {...spec,...changes};
    if (changes.height !== undefined && !manual.doorHeight && target.startsWith("AE-")) next.doorHeight = Math.max(0,next.height-2*outerDoorRule.endGap);
    if (changes.width !== undefined && !manual.doorWidth && target.startsWith("AE-")) next.doorWidth = leafWidth(next.width,next.doors);
    change(next);
  };
  return <>
    <div className="std-dims">
      {(Object.keys(dims) as (keyof typeof dims)[]).map(key=><label key={key}>{dims[key]} (mm)
        <input type="number" min="0.01" step="any" value={spec[key]||""} onChange={e=>{
          if (key==="doorHeight" || key==="doorWidth") setManual({...manual,[key]:true});
          update({[key]:Number(e.target.value)});
        }}/>
      </label>)}
      <label>柜体材质<select value={spec.material} onChange={e=>update({material:e.target.value as ConfigSpec["material"]})}>
        <option value="steel">普钢</option><option value="stainless">不锈钢</option><option value="galvanized">镀锌板</option>
      </select></label>
      <label>门型<select value={spec.hinge} onChange={e=>{
        const dual=e.target.value==="both";
        update({hinge:e.target.value as ConfigSpec["hinge"],door:dual?"double":"single",doors:dual?2:1,width:spec.width});
      }}>
        {target!=="AE-202" && <><option value="left">左单门</option><option value="right">右单门</option></>}
        {target!=="AE-101" && <option value="both">双开门</option>}
      </select></label>
      {nodes.filter(n=>!hidden.has(n.id)).map(n=>{
        const unit = [n.qty, ...n.rules.map(r=>r.qty)].find(q=>q.type==="length" || q.type==="model");
        if (!unit||n.itemId===foamId||n.rules.some(r=>r.itemId===foamId)) return null;
        return <label key={n.id}>{trialName(nodes,n.id,n.name)}（{unit.type==="length"?"米":"模型量"}）
          <input type="number" min="0.0001" step="any" placeholder="待补用量" value={spec.measurements[n.id]??""}
            onChange={e=>{
              const measurements={...spec.measurements};
              if (e.target.value) measurements[n.id]=Number(e.target.value);
              else delete measurements[n.id];
              update({measurements});
            }}/>
        </label>;
      })}
    </div>
    {choices.length>0 && <div className="std-actions std-choices"><strong>选配</strong>{choices.map(n=>
      <label key={n.id}><input type="checkbox" checked={spec.selected.includes(n.id)||needsBrace(n)} disabled={needsBrace(n)}
        onChange={e=>{
          if(e.target.checked) {
            const defaults = nodes.filter(p=>p.enabled && p.parent===n.id && p.itemId==="inner:hinges" &&
              profile.innerDoor.postRule.panel.defaultHinges);
            return update({selected:[...spec.selected,n.id,...defaults.map(p=>p.id)]});
          }
          const removed=branch(nodes,n.id);
          update({selected:spec.selected.filter(id=>!removed.has(id)),
            measurements:Object.fromEntries(Object.entries(spec.measurements).filter(([key])=>!removed.has(key)))});
        }}/>{trialName(nodes,n.id,n.name)}</label>)}</div>}
  </>;
}

type Snapshot={nodes:ConfigNode[];focus:string;spec:ConfigSpec};
type Panel = "new"|"changes"|"reuse"|"trial"|"history"|"publish"|"delete"|"leave"|"restore"|"check";
type Guard = { current: ((leave:()=>void)=>void) | null };
export function StandardLibrary({guard,start,review}:{guard:Guard;review:boolean;start?:{target:string;item:string}}) {
  const [book,setBook] = useState<ConfigBook>();
  const [nodes,setNodes] = useState<ConfigNode[]>([]);
  const [focused,setFocused] = useState("");
  const [past,remember]=useState<Snapshot[]>([]);
  const [base,begin]=useState<Snapshot>();
  const [back,fromList]=useState(false);
  const [parentId,parentFor]=useState("");
  const [notice,announce]=useState("");
  const [attempt,tryAgain]=useState(0);
  const [paired,setPaired]=useState<ConfigResult>();
  const [filter,setFilter] = useState("");
  const [panel,show] = useState<Panel>();
  const [busy,setBusy] = useState("读取配置");
  const [error,setError] = useState("");
  const [spec,setSpec] = useState(()=>initialSpec(""));
  const [trialKey,resetTrial] = useState(0);
  const [result,setResult] = useState<ConfigResult>();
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
  const [prior,setPrior]=useState<ConfigResult>();
  const [properties,inspect]=useState(false);
  const [liveSpec,setLiveSpec]=useState(()=>initialSpec("AE-101"));
  const leave = useRef<()=>void>(()=>{});
  const token = useRef<AbortController|null>(null);
  const current = nodes.find(n=>n.id===focused);
  const [changed,markChanged] = useState(false);
  const publishing = useRef(false);
  const dirty = !!book && nodes !== book.nodes && JSON.stringify(nodes)!==JSON.stringify(book.nodes);
  const editable = !!book?.editable && !busy;
  const ask = (action:()=>void) => {
    if (busy) return;
    if (!dirty) {action();return;}
    leave.current=action;
    show("leave");
  };
  useEffect(()=>{
    guard.current=ask;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault(); e.returnValue=true;};
    if(dirty) window.addEventListener("beforeunload",warn);
    return ()=>{guard.current=null;window.removeEventListener("beforeunload",warn);};
  },[dirty,busy,guard]);

  function adopt(next:ConfigBook, historical=false, hand?:Hand) {
    markChanged(false);setBook(next);setNodes(historical ? [...next.nodes] : next.nodes);
    const ae=next.target==="AE-101"||next.target==="AE-202";
    const direction=hand??(next.target==="AE-202"?"both":liveSpec.hinge==="right"?"right":"left");
    const context=ae?forDoor(liveSpec,direction):initialSpec(next.target);
    if(ae)setLiveSpec(context);
    setFocused("");inspect(false);remember([]);begin(undefined);fromList(false);setSpec(context);announce("");
    const opening=new URLSearchParams(location.search);
    if(!ae||historical||page==="rules"||!book&&opening.get("assembly")==="rules")go("rules");
    else if(!hand||page==="stage"&&!next.previewModels)go("summary");
    compare(0);
    setResult(undefined);show(undefined);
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
          markChanged(false);setBook(next);setNodes(next.nodes);setResult(undefined);remember([]);begin(undefined);
          if(!next.previewModels&&page==="stage")go("summary");
        }else adopt(next,revision!==undefined,hand);
        if(hand&&position&&next.previewModels){go("stage");setEntry({key:position,hand});}
        if(!book && start?.item) {
          const item=next.items.find(i=>i.parts?.some(part=>part.id===start.item))?.id ?? start.item;
          const node=next.nodes.find(n=>n.itemId===item || n.rules.some(r=>r.itemId===item));
          if(node){go("rules");setFocused(node.id);inspect(true);}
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
    return ()=>token.current?.abort();
  },[]);
  useEffect(()=>{
    if(!notice)return;
    const timer=window.setTimeout(()=>announce(""),3200);
    return ()=>clearTimeout(timer);
  },[notice]);
  useEffect(()=>{
    if(panel!=="trial"||!book)return;
    const controller=new AbortController();
    let timeout:number|undefined;
    setResult(undefined);setError("");
    const wait=window.setTimeout(()=>{
      timeout=window.setTimeout(()=>{controller.abort();setError("试算超时，请重试");},12000);
      previewBook(book.target,nodes,spec,controller.signal).then(value=>{
        if(!controller.signal.aborted)setResult(value);
      }).catch(e=>{if(!controller.signal.aborted)setError(failure(e));}).finally(()=>clearTimeout(timeout));
    },300);
    return ()=>{clearTimeout(timeout);clearTimeout(wait);controller.abort();};
  },[panel,book,nodes,spec,attempt]);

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
  function edit(next:ConfigNode[],active=focused) {
    if(properties&&!base&&active===focused)begin(checkpoint());
    remember(old=>[...old.slice(-39),{nodes,focus:focused,spec}]);
    setNodes(next);setFocused(active);setResult(undefined);setError("");announce("");
    const ids=new Set(next.map(n=>n.id));
    setSpec({...spec,selected:spec.selected.filter(id=>next.some(n=>n.id===id && n.mode==="optional")),
      measurements:Object.fromEntries(Object.entries(spec.measurements).filter(([key])=>ids.has(key)))});
  }
  function checkpoint(){return {nodes,spec,focus:focused};}
  function undoStep(){
    const prior=past[past.length-1];
    if(!prior||busy)return;
    remember(past.slice(0,-1));
    setNodes(prior.nodes);setSpec(book?.target==="AE-101"?{...prior.spec,hinge:spec.hinge}:prior.spec);setFocused(prior.focus);
    inspect(false);begin(undefined);setResult(undefined);setError("");announce("已撤销上一步");
  }
  function finish(cancel=false){
    if(busy)return;
    if(cancel&&base&&base.nodes!==nodes){
      const at=past.findIndex(h=>h.nodes===base.nodes);
      remember(at<0?[]:past.slice(0,at));
      setNodes(base.nodes);setSpec(base.spec);setResult(undefined);setError("");
      announce("已取消本次编辑");
    }else if(base&&base.nodes!==nodes)announce("已加入编辑区，尚未发布");
    inspect(false);begin(undefined);
  }
  function add(parent:string){parentFor(parent);show("new");}
  function create(value:Omit<ConfigNode,"id">){
    const id=newId();
    begin(checkpoint());edit([...nodes,{...value,id}],id);inspect(true);show(undefined);
  }
  function duplicate(current:ConfigNode) {
    begin(checkpoint());
    const ids = new Map([...branch(nodes,current.id)].map(id=>[id,newId()]));
    const cloned=nodes.filter(n=>ids.has(n.id)).map(n=>({...n,id:ids.get(n.id)!,parent:ids.get(n.parent)??n.parent,
      name:n.id===current.id ? n.name+" 副本" : n.name,
      rules:n.rules.map(r=>({...r,groups:r.groups.map(g=>g.map(c=>c.field==="has" ?
        {...c,value:ids.get(String(c.value))??c.value}:c))}))}));
    const id=ids.get(current.id)!;
    edit([...nodes,...cloned],id);
    inspect(true);
  }
  function reveal(id:string){
    if(page==="summary"&&book)fromList(true);
    if(id!==focused||!properties||!base)begin(checkpoint());
    go("rules");setFocused(id);show(undefined);setError("");inspect(true);
  }
  if (!book) return <div className="std-actions">{busy ? <Loading label={busy}/> : <>
    <span role="alert">{error}</span><Button size="sm" onClick={()=>read()}>重试</Button></>}</div>;

  const {items,targets,target,history,revision,published} = book;
  const ae=target==="AE-101"||target==="AE-202";
  const rules=page==="rules"||!ae;
  const changeDoor=(hand:Hand)=>{
    if(hand===liveSpec.hinge||busy)return;
    const next=modelOf(hand);
    if(next!==target)ask(()=>read(next,undefined,hand));
    else {
      setLiveSpec(forDoor(liveSpec,hand));setSpec({...forDoor(spec,hand),selected:spec.selected});
      if(base)begin({...base,spec:{...forDoor(base.spec,hand),selected:base.spec.selected}});
    }
  };
  const locate=(hand:Hand,key:string)=>{
    if(busy||!book.previewModels)return;
    const next=modelOf(hand);
    if(next!==target){ask(()=>read(next,undefined,hand,key));return;}
    changeDoor(hand);go("stage");setEntry({key,hand});
  };
  const label = targets.find(t=>t.code===target)?.name || target;
  const subtree = current ? branch(nodes,current.id) : new Set<string>();
  const blocked=dependents(nodes,subtree);
  const siblings = nodes.filter(n=>n.parent===current?.parent);
  const index = siblings.findIndex(n=>n===current);
  const live = book.source && book.source !== target ? "沿用 "+book.source+" V"+book.live :
    published ? "已发布 V"+published : book.source ? "默认配置" : "未配置";
  const versions = revision && revision!==published ? "草稿 V"+revision+" · "+live : live;
  const catalog = new Map(items.map(p=>[p.id,p]));
  const kit = (n:ConfigNode) => nodeKeys(n).some(id=>catalog.get(id)?.kind==="kit");
  const innerSlot = (n:ConfigNode) => catalog.get(n.itemId)?.kind === "inner";
  const matches = (t:ConfigBook["targets"][number]) => [t.name,t.code,t.displayCode,t.parent].join(" ").toLowerCase().includes(filter.trim().toLowerCase());
  const groups = targets.filter(t=>!t.parent || !targets.some(p=>p.code===t.parent)).map(t=>{
    const children=targets.filter(child=>child.parent===t.code && (matches(t)||matches(child)));
    return matches(t)||children.length ? [t,...children] : [];
  }).filter(group=>group.length>0);
  const labels = new Map(nodes.map(n=>[n.id,n.name]));
  function order(offset:number) {
    if(!current)return;
    const next = [...nodes], a=next.indexOf(current), b=next.indexOf(siblings[index+offset]);
    [next[a],next[b]]=[next[b],next[a]];
    edit(next);
  }
  async function check(intent:"trial"|"publish"|"check") {
    setError("");setResult(undefined);show(intent);
    if(intent==="trial"){
      if(properties&&current)setSpec(sampling(current,nodes,spec));
      return;
    }
    setBusy("检查配置");
    setPrior(undefined);setPaired(undefined);
    const controller=new AbortController();
    const timer=window.setTimeout(()=>controller.abort(),16000);
    try {
      const [after,before,mirror]=await Promise.all([previewBook(target,nodes,spec,controller.signal),
        intent==="publish"&&book?.liveNodes.length?previewBook(target,book.liveNodes,spec,controller.signal).catch(()=>undefined):undefined,
        target==="AE-101"&&intent==="publish"?previewBook(target,nodes,{...spec,hinge:spec.hinge==="left"?"right":"left"},controller.signal):undefined]);
      setPaired(mirror);setPrior(before);setResult(after);
    }
    catch(e){setError(controller.signal.aborted?"检查超时，请重新检查。":failure(e));}
    finally{window.clearTimeout(timer);setBusy("");}
  }
  async function save(publish:boolean) {
    if(busy||!book?.editable||publishing.current)return false;
    publishing.current=true;
    setBusy(publish?"正在发布":"保存草稿");setError("");
    try {
      const next=await saveBook(target,revision,nodes,spec,publish);
      setBook(next);setNodes(next.nodes);setResult(undefined);show(undefined);
      remember([]);begin(undefined);inspect(false);markChanged(false);
      announce((publish?"已发布":"草稿已保存")+" · V"+next.revision);
      if(publish)notifyMaterialsChanged();
      return true;
    } catch(e){setError(failure(e));}
    finally{publishing.current=false;setBusy("");}
  }
  const close=()=>{if(!busy){show(undefined);setError("");}};
  const title = {new:"新增装配规则",changes:"对比生效规则",reuse:"复用柜型规则",trial:"实时试算",history:"版本记录",publish:"发布装配规则",check:"配置检查",delete:"删除配置",leave:"放弃未保存的更改？",restore:"载入历史版本"};
  const conflicts=localIssues(nodes,book);
  const scopeHint=ae?"柜体自带的安装板由板件规则生成，单独列在装配清单。":"";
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
              <button key={id} aria-pressed={page===id} disabled={!!busy} onClick={()=>{if(id!=="rules"){inspect(false);fromList(false);begin(undefined);}go(id);}}><Icon/>{name}</button>)}
        </div>}
        {ae&&<button className="ab-action" aria-pressed={page==="checks"} disabled={!!busy} onClick={()=>go(page==="checks"?"summary":"checks")}><ClipboardCheck/>装配检查</button>}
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
        setSpec={s=>{setLiveSpec(s);setSpec(s);}} reveal={reveal}/>}
      {rules&&<RuleBoard key={target+"/"+liveSpec.hinge} door={liveSpec.hinge} {...{book,nodes,spec,setSpec,dirty,edit,reveal,duplicate,add}}
        review={review&&book.review} busy={!!busy} paused={!!panel||!!busy} current={properties?current:undefined} close={finish}
        undo={past.length?undoStep:undefined} remove={n=>{setFocused(n.id);inspect(false);begin(undefined);show("delete");}}
        other={ae&&targets.some(t=>t.code==="AE")?()=>ask(()=>read("AE")):
          target==="AE"&&targets.some(t=>t.code==="AE-101")?()=>ask(()=>read("AE-101")):undefined}
        returnToList={back&&ae?()=>{finish();fromList(false);go("summary");}:undefined}
        action={key=>{
          if(key==="changes"||key==="reuse")show(key);
          else if(key==="save")void save(false);
          else void check(key);
        }} manage={<>
        {current&&properties&&book.editable&&<div className="std-manage">
          <label>归属<select value={current.parent} disabled={!editable||innerSlot(current)} onChange={e=>{
            const parent=e.target.value;
            edit(nodes.map(n=>n===current?{...n,parent}:n));
          }}>
            <option value="">顶层</option>
            {nodes.filter(n=>!subtree.has(n.id)&&!innerSlot(n)).map(n=><option key={n.id} value={n.id}>{n.name}</option>)}
          </select></label>
          {!innerSlot(current)&&<button title="添加下级规则" aria-label="添加下级规则" disabled={!editable} onClick={()=>add(current.id)}><Plus size={15}/></button>}
          <button aria-label="上移" title="上移" disabled={!editable||index<=0} onClick={()=>order(-1)}><ArrowUp size={15}/></button>
          <button aria-label="下移" title="下移" disabled={!editable||index>=siblings.length-1} onClick={()=>order(1)}><ArrowDown size={15}/></button>
          <button aria-label="复制配置" title="复制配置及下级" disabled={!editable||innerSlot(current)||kit(current)} onClick={()=>duplicate(current)}><Copy size={15}/></button>
          <button aria-label="删除配置" title="删除配置" disabled={!editable} onClick={()=>show("delete")}><Trash2 size={15}/></button>
        </div>}
        </>}/>}
    </div>
    <Dialog open={!!panel} onOpenChange={open=>{if(!open)close();}}>
      <DialogContent className={"arc-workbench-theme std-dialog"+(panel==="trial"?" std-wide":"")}
        title={panel?title[panel]:""} closeLabel="关闭" aria-describedby={undefined}>
        {panel==="new"&&editable&&<NewRule book={book} nodes={nodes} parent={parentId} apply={create}/>}
        {panel==="changes"&&<Diff from={book.liveNodes} to={nodes} items={items}/>}
        {panel==="reuse"&&editable&&<Reuse book={book} nodes={nodes} apply={next=>{
          edit(next,next[0]?.id);begin(undefined);inspect(false);close();
        }}/>}
        {panel==="trial"&&<fieldset disabled={!!busy}>
          <Trial key={trialKey} spec={spec} nodes={nodes} target={target} change={next=>{setSpec(next);setResult(undefined);setError("");}}/>
        </fieldset>}
        {panel==="trial"&&!result&&!error&&<span role="status">正在试算…</span>}
        {busy&&<Loading label={busy}/>}
        {!!error&&<p role="alert" className="std-warn">{error}</p>}
        {panel==="publish"&&<>
          <p>应用于 {target==="AE-101"?"AE 箱左单门和右单门":target==="AE-202"?"AE 箱双开门":label}
            {book.inherited.length?" · 沿用此规则的柜型 "+book.inherited.join("、"):""}。新选型和新装配生效，历史报价和工程修订保持原版本。</p>
          <Diff from={book.liveNodes} to={nodes} items={items}/>
          {result&&<p>{sampleName(spec)} · 命中 {result.rows.length} 条规则
            {paired&&"　"+(spec.hinge==="left"?"右单门":"左单门")+" · 命中 "+paired.rows.length+" 条规则"}</p>}
          {scopeHint&&<small>{scopeHint}</small>}
          {!!paired?.errors.length&&<div role="alert" className="std-warn">{spec.hinge==="left"?"右单门":"左单门"} · {paired.errors.join("、")}</div>}
          {paired?.warnings.filter(v=>!result?.warnings.includes(v)).map(v=><small key={v}>{spec.hinge==="left"?"右单门":"左单门"} · {v}</small>)}
          {result&&<RuleImpact before={prior} after={result} spec={spec} items={items}/>}
        </>}
        {panel==="check"&&result&&<Boundaries {...{target,nodes,spec}}/>}
        {(panel==="trial"||panel==="check"||panel==="publish")&&result&&<>
          {result.errors.length ? <div className="std-warn" role="alert">
            <strong><CircleAlert size={15}/> 发现 {result.errors.length} 项问题，修改后可发布</strong>
            {result.errors.map((text,i)=>{
              const related=errorOwners(text,nodes,catalog);
              if(text.includes("循环"))related.push(...nodes.filter(n=>conflicts.get(n.id)?.includes("循环")));
              return <div key={i}>{text} {related.map(n=><Button size="sm" variant="ghost" key={n.id}
                onClick={()=>reveal(n.id)}>定位{trialName(nodes,n.id,n.name)}</Button>)}</div>;
            })}</div> :
            panel!=="trial"&&!paired?.errors.length&&!conflicts.size&&<p className="std-ok">未发现规则冲突</p>}
          {conflicts.size>0&&!result.errors.length&&[...conflicts].map(([id,msg])=><button key={id} className="std-warn" onClick={()=>reveal(id)}>{labels.get(id)} · {msg}</button>)}
          {result.warnings.length>0&&<div className="std-note">{result.warnings.map((text,i)=><div key={i}>{text}</div>)}</div>}
          {panel==="trial"&&scopeHint&&<small>{scopeHint}</small>}
          {panel==="trial"&&(result.rows.length>0 ? <div className="std-table">
            <div><strong>匹配配件</strong><strong>每台用量</strong><strong>匹配依据</strong></div>
            {result.rows.map((r,i)=><button key={r.id+i} onClick={()=>reveal(r.id)} title={"定位到"+labels.get(r.id)}>
              <span>{trialName(nodes,r.id,r.name)}<small>{catalog.get(r.itemId)?.code}</small></span>
              <span>{catalog.get(r.itemId)?.kind==="inner"?"随技术装配":r.quantity==null?"待取量":r.quantity+" "+r.unit}</span>
              <span>{r.reason}{r.costStatus&&" · "+r.costStatus} <ChevronRight size={14}/></span>
            </button>)}</div>:!result.errors.length&&<p>当前条件未匹配到配件</p>)}
        </>}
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
        {panel==="delete"&&!!blocked.length&&<p className="std-warn">请先调整引用此项的规则 · {blocked.map(n=>n.name).join("、")}</p>}
        {panel==="delete"&&<p>删除「{current?.name}」{subtree.size>1?"及下级 "+(subtree.size-1)+" 项配置":""}？物料档案会保留。</p>}
        <div className="std-actions std-footer">
          <Button size="sm" variant="secondary" disabled={!!busy} onClick={close}>{panel==="leave"?"继续编辑":"关闭"}</Button>
          {panel==="trial"&&<Button size="sm" variant="secondary" disabled={!!busy} onClick={()=>{
            resetTrial(k=>k+1);setSpec(ae?forDoor(initialSpec(target),liveSpec.hinge):initialSpec(target));setResult(undefined);setError("");
          }}>重置参数</Button>}
          {panel==="trial"&&error&&<Button size="sm" onClick={()=>tryAgain(v=>v+1)}>重试</Button>}
          {panel==="trial"&&!error&&<small>{sampleName(spec)}</small>}
          {panel==="leave"&&book.editable&&<Button size="sm" disabled={!!busy} onClick={async()=>{
            const saved=await save(false);if(saved)leave.current();
          }}>保存草稿后离开</Button>}
          {panel==="publish"&&<Button size="sm" disabled={!editable||!result||!!result.errors.length||!!paired?.errors.length||!!conflicts.size||!!error}
            onClick={()=>save(true)}>确认发布</Button>}
          {panel==="leave"&&<Button size="sm" variant="danger" onClick={()=>{close();leave.current();}}>放弃修改</Button>}
          {panel==="restore"&&<Button size="sm" disabled={!editable} onClick={()=>read(target,restore)}>确认载入</Button>}
          {panel==="delete"&&<Button size="sm" disabled={!editable||!!blocked.length} variant="danger" onClick={()=>{
            const remaining=nodes.filter(n=>!subtree.has(n.id));
            edit(remaining,current?.parent||remaining[0]?.id||"");inspect(false);begin(undefined);close();
          }}>确认删除</Button>}
        </div>
      </DialogContent>
    </Dialog>
  </section>;
}

function RuleImpact({before,after,spec,items}:{before?:ConfigResult;after:ConfigResult;spec:ConfigSpec;items:ConfigBook["items"]}){
  const describe=(row:ConfigResult["rows"][number]|undefined)=>{
    if(!row)return "—";
    const item=items.find(i=>i.id===row.itemId);
    return [item?.name||row.name,item?.specification,row.quantity==null?"按模型":row.quantity+" "+row.unit].filter(Boolean).join(" · ");
  };
  if(!before||before.errors.length||after.errors.length)return <p className="std-warn">无完整的前后试算结果，请核对上方规则差异。</p>;
  const keys=new Set([...before.rows,...after.rows].map(r=>r.id));
  const changes=[...keys].map(id=>{
    const old=before.rows.find(r=>r.id===id),next=after.rows.find(r=>r.id===id);
    return {id,old:describe(old),next:describe(next),changed:old?.itemId!==next?.itemId};
  }).filter(r=>r.old!==r.next||r.changed);
  return <section className="ad-impact"><h3>本次试算变化 · {spec.width} × {spec.height} × {spec.depth} mm</h3>
    {changes.length?changes.map(row=><div key={row.id}><span>{row.old}</span><b>→ {row.next}</b></div>):<p>此参数下，物料和用量没有变化。</p>}
  </section>;
}
