import {useEffect,useRef,useState} from "react";
import Button from "./arc/button/button";
import {loadBook, previewBook, type ConfigBook, type ConfigSpec, type ConfigNode} from "./standard-api";
import {condition, failed, forDoor, nodeKeys} from "./assembly-readout";

export function dependents(nodes:ConfigNode[],removed:Set<string>){
  return nodes.filter(n=>!removed.has(n.id)&&n.rules.some(r=>r.groups.some(g=>g.some(
    c=>c.field==="has"&&removed.has(String(c.value))))));
}
const labels={name:"名称",enabled:"启停",parent:"上级",mode:"配置方式",itemId:"物料",replaceable:"换锁",
  qty:"数量",rules:"匹配条件或用量"};
export function Diff({from,to}:{from:ConfigNode[];to:ConfigNode[]}){
  const old=new Map(from.map(n=>[n.id,n]));
  const changes:string[]=[];
  for(const n of to){
    const prev=old.get(n.id);
    if(!prev){changes.push("新增 · "+n.name);continue;}
    const what=(Object.keys(labels) as (keyof typeof labels)[]).filter(k=>
      JSON.stringify(n[k])!==JSON.stringify(prev[k])).map(k=>labels[k]);
    if(what.length)changes.push("修改 · "+n.name+"（"+what.join("、")+"）");
  }
  for(const n of from)if(!to.some(p=>p.id===n.id))changes.push("移除 · "+n.name);
  const first=from.filter(n=>to.some(p=>p.id===n.id)).map(n=>n.id);
  if(to.filter(n=>old.has(n.id)).some((n,i)=>n.id!==first[i]))changes.push("调整排列顺序");
  return <div className="ab-diff"><b>{changes.length?"对比生效规则 · "+changes.length+" 处变化":"与生效规则一致"}</b>
    {changes.map((s,i)=><span key={i}>{s}</span>)}</div>;
}
export function CompareRevision({book,revision}:{book:ConfigBook;revision:number}){
  const [items,set]=useState<ConfigNode[]>(),[error,fail]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    loadBook(book.target,controller.signal,revision).then(v=>{if(!controller.signal.aborted)set(v.nodes);})
      .catch(e=>{if(!controller.signal.aborted)fail(failed(e));});
    return ()=>controller.abort();
  },[book,revision]);
  return items?<Diff from={book.liveNodes} to={items}/>:<p>{error||"读取版本…"}</p>;
}
export function Reuse({book,nodes,apply}:{book:ConfigBook;nodes:ConfigNode[];apply:(n:ConfigNode[])=>void}) {
  const [source,setSource]=useState(""),[other,load]=useState<ConfigBook>(),[error,fail]=useState("");
  useEffect(()=>{
    if(!source)return;
    const controller=new AbortController();
    loadBook(source,controller.signal).then(b=>{if(!controller.signal.aborted)load(b);})
      .catch(e=>{if(!controller.signal.aborted)fail(failed(e));});
    return ()=>controller.abort();
  },[source]);
  const missing=new Set<string>();
  const catalog=new Map(book.items.map(i=>[i.id,i]));
  for(const n of other?.liveNodes??[]){
    for(const k of nodeKeys(n).filter(Boolean)){
      const item=catalog.get(k);
      if(!item||item.kind==="kit"&&item.parts?.length!==2)missing.add(n.id);
    }
  }
  for(let n=0;n<(other?.liveNodes.length??0);n++){
    const before=missing.size;
    for(const row of other?.liveNodes??[])if(missing.has(row.parent))missing.add(row.id);
    for(const row of dependents(other?.liveNodes??[],missing))missing.add(row.id);
    if(before===missing.size)break;
  }
  const available=other?.liveNodes.filter(n=>!missing.has(n.id))??[];
  const skip=other?.liveNodes.filter(n=>missing.has(n.id))??[];
  return <>
    <div className="std-dims"><label>来源柜型<select value={source} onChange={e=>{load(undefined);fail("");setSource(e.target.value);}}>
      <option value="">选择已生效的柜型</option>{book.targets.filter(t=>t.code!==book.target).map(t=>
        <option value={t.code} key={t.code}>{t.name} · {t.code}</option>)}</select></label></div>
    <p>仅载入当前柜型可用的物料和规则，替换编辑区内容。三维匹配、价格和图号仍取当前柜型，发布前不生效。</p>
    {error&&<p role="alert">{error}</p>}
    {other&&<>
      {!!skip.length&&<div className="std-warn">物料或依赖不适用，跳过 {skip.length} 项 · {skip.map(n=>n.name).join("、")}</div>}
      {available.some(n=>n.mode!=="group")?<><Diff from={book.liveNodes} to={available}/>
        <Button size="sm" onClick={()=>apply(available)}>替换{nodes.length?"当前":""}草稿内容</Button></>:<p>没有可复用的生效规则</p>}
    </>}
  </>;
}

type Sample={value:number;text:string;warn:boolean};
export function Boundaries({nodes,spec,target}:{nodes:ConfigNode[];spec:ConfigSpec;target:string}) {
  const [current,choose]=useState(""),[busy,wait]=useState(false),[samples,set]=useState<Sample[]>([]);
  const work=useRef<AbortController|null>(null);
  useEffect(()=>{
    set([]);wait(false);
    return ()=>work.current?.abort();
  },[nodes,spec,target]);
  const cuts=new Map<string,{node:ConfigNode;field:string;value:number;label:string}>();
  for(const node of nodes)if(node.enabled)for(const test of node.rules.flatMap(r=>r.groups.flat())) {
    if(!["width","height","depth","thickness","doorWidth","doorHeight"].includes(test.field)||!Number.isFinite(Number(test.value)))continue;
    const key=[node.id,test.field,test.value].join("/");
    cuts.set(key,{node,field:test.field,value:Number(test.value),label:node.name+" · "+condition(test,nodes).replace(/[!<>=]+/,"边界")});
  }
  if(!cuts.size)return null;
  const active=cuts.get(current)||[...cuts.values()][0];
  async function check(){
    work.current?.abort();
    const stop=new AbortController();
    work.current=stop;
    wait(true);set([]);
    const {node,field,value}=active;
    const step=field==="thickness"?.1:1;
    const rows=await Promise.all([-step,0,step].map(async diff=>{
      const v=Number((value+diff).toFixed(4));
      let dims={...spec,[field]:v};
      if(field==="doorHeight")dims.height+=v-spec.doorHeight;
      if(field==="doorWidth")dims.width+=(v-spec.doorWidth)*spec.doors;
      if(field==="height"||field==="width")dims={...dims,...(field==="height"?{doorHeight:spec.doorHeight+v-spec.height}:
        {doorWidth:spec.doorWidth+(v-spec.width)/spec.doors})};
      if(target==="AE-101"||target==="AE-202")dims={...forDoor(dims,dims.hinge),selected:dims.selected};
      const selected=new Set(dims.selected);
      const ancestors=new Set([node.id]);
      for(const id of ancestors){
        const n=nodes.find(q=>q.id===id);
        if(n?.parent)ancestors.add(n.parent);
        if(n?.mode==="optional")selected.add(id);
      }
      try {
        const r=await previewBook(target,nodes,{...dims,selected:[...selected],measurements:{}},stop.signal);
        const hit=r.rows.find(p=>p.id===node.id);
        const text=hit?hit.name+" · "+(hit.quantity==null?"按模型取量":hit.quantity+" "+hit.unit):"未命中";
        return {value:v,text:[text,...r.errors.slice(0,2)].join(" · "),warn:!!r.errors.length};
      } catch(e){return {value:v,text:failed(e),warn:true};}
    }));
    if(!stop.signal.aborted){set(rows);wait(false);}
  }
  return <div className="ab-boundary">
    <div className="std-actions"><b>边界试算</b>
      <select value={cuts.has(current)?current:[...cuts.keys()][0]} disabled={busy} onChange={e=>{choose(e.target.value);set([]);}}>
        {[...cuts].map(([k,t])=><option key={k} value={k}>{t.label} mm</option>)}</select>
      <Button size="sm" variant="secondary" disabled={busy} onClick={check}>{busy?"计算中…":"比较临界前后"}</Button></div>
    {samples.map(row=><p className={row.warn?"std-warn":""} key={row.value}>{row.value} mm　{row.text}</p>)}
  </div>;
}
