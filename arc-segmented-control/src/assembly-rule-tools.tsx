import {byId,dependencies,describeRule,formula,localIssues,names,role,specName} from "./assembly-rule-text";
import {useEffect,useRef,useState} from "react";
import Button from "./arc/button/button";
import {loadBook, previewBook, type ConfigBook, type ConfigSpec, type ConfigNode} from "./standard-api";
import {condition, failed, forDoor, nodeKeys} from "./assembly-readout";

export function dependents(nodes:ConfigNode[],removed:Set<string>){
  return nodes.filter(n=>!removed.has(n.id)&&n.rules.some(r=>r.groups.some(g=>g.some(
    c=>c.field==="has"&&removed.has(String(c.value))))));
}
const labels={name:"名称",enabled:"启停",parent:"上级",mode:"配置方式",itemId:"物料",replaceable:"允许替换",
  qty:"数量",rules:"匹配条件或用量"};
const compare=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
export function ruleDiff(from:ConfigNode[],to:ConfigNode[],items:ConfigBook["items"]){
  const old=new Map(from.map(n=>[n.id,n])),catalog=byId(items);
  const changes:{id:string;name:string;details:string[]}[]=[];
  function lines(n:ConfigNode,list:ConfigNode[]){
    const parent=list.find(p=>p.id===n.parent);
    const item=catalog.get(n.itemId);
    const value=[n.enabled?"启用":"停用",names[n.mode],parent?.name||"顶层",n.replaceable?"允许替换":"不替换"];
    if(n.mode!=="group"&&!n.rules.length)value.push(specName(item),item?.code||n.itemId,formula(n,list,catalog).amount);
    return [value.join(" · "),...n.rules.map(r=>describeRule(r,n,list,catalog)+" · "+(catalog.get(r.itemId||n.itemId)?.code||r.itemId))];
  }
  for(const n of to){
    const prev=old.get(n.id);
    if(!prev){changes.push({id:n.id,name:"新增 · "+n.name,details:lines(n,to)});continue;}
    const what=(Object.keys(labels) as (keyof typeof labels)[]).filter(k=>!compare(n[k],prev[k]));
    if(!what.length)continue;
    const before=lines(prev,from),after=lines(n,to);
    const details=Array.from({length:Math.max(before.length,after.length)},(_,i)=>{
      if(before[i]===after[i]&&!(i&& !compare(prev.rules[i-1],n.rules[i-1])))return "";
      return (i?"第 "+i+" 条　":"")+(before[i]||"无")+" → "+(after[i]||"移除");
    }).filter(Boolean);
    changes.push({id:n.id,name:"修改 · "+(n.name!==prev.name?prev.name+" → ":"")+n.name+"（"+what.map(k=>labels[k]).join("、")+"）",details});
  }
  for(const n of from)if(!to.some(p=>p.id===n.id))changes.push({id:n.id,name:"移除 · "+n.name,details:lines(n,from)});
  const first=from.filter(n=>to.some(p=>p.id===n.id)).map(n=>n.id);
  if(to.filter(n=>old.has(n.id)).some((n,i)=>n.id!==first[i]))changes.push({id:"",name:"调整排列顺序",details:[]});
  return changes;
}
export function Diff({from,to,items,draft}:{draft?:boolean;from:ConfigNode[];to:ConfigNode[];items:ConfigBook["items"]}){
  const changes=ruleDiff(from,to,items);
  return <div className="ab-diff"><b>{changes.length?(draft?"对比当前草稿 · ":"对比生效规则 · ")+changes.length+" 处变化":draft?"与当前草稿一致":"与生效规则一致"}</b>
    {changes.map(s=><div key={s.id}><strong>{s.name}</strong>{s.details.map((v,i)=><small key={i}>{v}</small>)}</div>)}</div>;
}
export function CompareRevision({book,revision}:{book:ConfigBook;revision:number}){
  const [items,set]=useState<ConfigNode[]>(),[error,fail]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    loadBook(book.target,controller.signal,revision).then(v=>{if(!controller.signal.aborted)set(v.nodes);})
      .catch(e=>{if(!controller.signal.aborted)fail(failed(e));});
    return ()=>controller.abort();
  },[book,revision]);
  return items?<Diff from={book.liveNodes} to={items} items={book.items}/>:<p>{error||"读取版本…"}</p>;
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
      if(!item||book.references?.[k]?.plate||item.kind==="kit"&&item.parts?.length!==2)missing.add(n.id);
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
  const [checked,pick]=useState<string[]>([]);
  const all=other?.liveNodes||[];
  const required=new Set(checked);
  const local=new Map(nodes.map(n=>[n.id,n]));
  const imported=new Map(all.map(n=>[n.id,n]));
  for(const k of required){
    const n=imported.get(k);
    if(!n)continue;
    for(const id of dependencies(n))if(!local.has(id))required.add(id);
    if(n.mode!=="group")for(const child of all)if(child.parent===k&&child.mode!=="optional")required.add(child.id);
  }
  const collisions:string[]=[];
  for(const n of all) {
    if(!required.has(n.id))continue;
    const prev=local.get(n.id);
    if(prev&&(prev.name!==n.name||prev.parent!==n.parent))collisions.push(n.name+" 与已有规则标识冲突");
    for(const id of dependencies(n)){
      const a=imported.get(id),b=local.get(id);
      if(!a||!b&&!required.has(id))collisions.push(n.name+" 缺少依赖");
      else if(b&&!required.has(id)&&(b.name!==a.name||b.mode!==a.mode||b.parent!==a.parent))collisions.push(n.name+" 上级或关联规则不一致");
    }
    if(missing.has(n.id))collisions.push(n.name+" 不适用当前柜型");
    if(!prev&&nodes.some(p=>p.parent===n.parent&&(p.name===n.name||
      nodeKeys(n).some(k=>k&&nodeKeys(p).includes(k)))))collisions.push(n.name+" 同一位置已有规则");
  }
  const next=nodes.map(n=>required.has(n.id)?imported.get(n.id)??n:n).concat(all.filter(n=>required.has(n.id)&&!local.has(n.id)));
  const conflicts=localIssues(next,book);
  const changes=ruleDiff(nodes,next,book.items);
  return <>
    <div className="std-dims"><label>从生效版本复用<select value={source} onChange={e=>{pick([]);load(undefined);fail("");setSource(e.target.value);}}>
      <option value="">选择来源柜型</option>{book.targets.filter(t=>t.code!==book.target).map(t=>
        <option value={t.code} key={t.code}>{t.name} · {t.code}</option>)}</select></label></div>
    <p>仅合并勾选的规则及必需的主随件。目标柜型仍沿用自己的模型、价格与安装位置。</p>
    {error&&<p role="alert">{error}</p>}
    {source&&!other&&!error&&<p role="status">读取生效规则…</p>}
    {other&&<>
      {!!skip.length&&<div className="std-warn">物料或依赖不适用 · {skip.map(n=>n.name).join("、")}</div>}
      {available.length?<><div className="ar-reuse">{available.map(n=><label key={n.id}>
        <input type="checkbox" checked={required.has(n.id)} disabled={required.has(n.id)&&!checked.includes(n.id)}
          onChange={e=>pick(e.target.checked?[...checked,n.id]:checked.filter(k=>k!==n.id))}/>
        {n.name} · {names[role(n)]}
        <small>{required.has(n.id)&&!checked.includes(n.id)?"关联带入 · ":""}{local.has(n.id)?"同名位置更新":"新增"}</small>
      </label>)}</div>
        {!!checked.length&&<><Diff from={nodes} to={next} items={book.items} draft/>
          {[...new Set([...collisions,...conflicts.values()])].map(v=><p key={v} className="std-warn">{v}</p>)}</>}
        <Button size="sm" disabled={!changes.length||!!collisions.length||!!conflicts.size||!checked.length}
          onClick={()=>apply(next)}>合并到编辑区 · {changes.length} 处变更</Button></>:<p>没有可复用的生效规则</p>}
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
    const timer=window.setTimeout(()=>{
      if(stop.signal.aborted)return;
      stop.abort();wait(false);set([{value,text:"试算超时，可重新比较",warn:true}]);
    },15000);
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
    window.clearTimeout(timer);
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
