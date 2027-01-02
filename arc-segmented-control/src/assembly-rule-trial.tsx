import {useEffect,useMemo,useState} from "react";
import {ArrowUpRight,RotateCw} from "lucide-react";
import {previewBook,type ConfigBook,type ConfigNode,type ConfigSpec,type ConfigResult} from "./standard-api";
import {family,failed,forDoor,nodeKeys} from "./assembly-readout";
import {axes,byId,errorOwners,localIssues,primary,sampling,specName,tierAxis,type Axis} from "./assembly-rule-text";
import profile from "./ae-linkage.json" with {type:"json"};

export function useRuleTrial(book:ConfigBook,nodes:ConfigNode[],spec:ConfigSpec,current?:ConfigNode,paused=false){
  const [tick,reload]=useState(0);
  const query=useMemo(()=>({book,nodes,spec:sampling(current,nodes,spec),tick}),[book,nodes,spec,current,tick]);
  const [response,finish]=useState<{query:typeof query;result?:ConfigResult;failure?:string}>();
  useEffect(()=>{
    if(paused||response?.query===query)return;
    const request=new AbortController();
    let stop:number|undefined;
    const wait=window.setTimeout(()=>{
      stop=window.setTimeout(()=>{
        request.abort();
        finish({query,failure:"试算超时，修改仍保留"});
      },12000);
      previewBook(book.target,nodes,query.spec,request.signal).then(result=>{
        if(!request.signal.aborted)finish({query,result});
      }).catch(e=>{
        if(!request.signal.aborted)finish({query,failure:failed(e)});
      }).finally(()=>window.clearTimeout(stop));
    },320);
    return ()=>{window.clearTimeout(wait);window.clearTimeout(stop);request.abort();};
  },[query,paused,response]);
  const reply=response?.query===query?response:undefined,result=reply?.result;
  const errors=useMemo(()=>{
    const map=localIssues(nodes,book),catalog=byId(book.items);
    for(const msg of result?.errors||[])for(const n of errorOwners(msg,nodes,catalog)){
      if(!map.has(n.id))map.set(n.id,msg);
    }
    return map;
  },[result,nodes,book]);
  return {errors,result,loading:!reply,failure:reply?.failure,retry:()=>reload(tick+1),sample:query.spec};
}

function resize(spec:ConfigSpec,axis:Axis,value:number,ae:boolean){
  const next={...spec,[axis]:value,measurements:{}};
  if(!ae)return next;
  if(axis==="doorHeight")next.height=value+2*profile.outerDoorRule.endGap;
  if(axis==="doorWidth")next.width=value*spec.doors+2*profile.outerDoorRule.sideGap+(spec.doors===2?profile.outerDoorRule.middleGap:0);
  return {...forDoor(next,spec.hinge),selected:spec.selected};
}

type Props={book:ConfigBook;nodes:ConfigNode[];node:ConfigNode;spec:ConfigSpec;update:(s:ConfigSpec)=>void;
  trial:ReturnType<typeof useRuleTrial>;open:()=>void;price:()=>void;review:boolean};
export function Readout({book,nodes,node,spec,update,trial,open,price,review}:Props){
  const items=byId(book.items),hit=trial.result?.rows.find(r=>r.id===node.id);
  const axis=tierAxis(node);
  const ae=book.target==="AE-101"||book.target==="AE-202";
  const keys=nodeKeys(node),stock=keys.map(id=>items.get(id)).filter(i=>!!i);
  const foam=stock.some(i=>i.kind==="process"),ring=ae&&stock.some(i=>i.code===profile.liftingRule.code);
  const owner=primary(node,nodes);
  const attached=nodes.filter(n=>n.parent===node.id&&n.enabled&&n.mode!=="optional");
  const chosen=trial.sample.selected.filter(id=>!spec.selected.includes(id)).map(id=>nodes.find(n=>n.id===id)?.name);
  const conflict=trial.errors.get(node.id);
  const active=hit?items.get(hit.itemId):undefined;
  const scope=book.target==="AE-101"?book.target+":"+spec.hinge:book.target;
  const match=book.references?.[hit?.itemId||keys[0]]?.scopes[scope];
  const cuts=axis?[...new Set(node.rules.flatMap(r=>r.groups[0].filter(c=>c.field===axis&&Number(c.value)>0).map(c=>Number(c.value))))].sort((a,b)=>a-b):[];
  const dims:Axis[]=axis?[axis]:["width","height","depth"];
  const step=axis==="thickness" ? 0.1 : 1;
  const result=trial.result;
  const ref=hit?.itemId||keys[0];
  const related=result?.rows.filter(r=>r.id===owner?.id||attached.some(n=>n.id===r.id))||[];
  return <section className="ar-live">
    <div className="ar-flex"><b>实时试算</b><button onClick={open}>完整试算</button></div>
    <div className="ar-params">
      {dims.map(key=><label key={key}>{axes[key]} (mm)
        <input type="number" min=".01" step="any" value={spec[key]||""}
          onChange={e=>update(resize(spec,key,Number(e.target.value),ae))}/></label>)}
      <label>材质<select value={spec.material} onChange={e=>update({...spec,material:e.target.value,measurements:{}})}>
        {Object.entries(family).map(([v,l])=><option value={v} key={v}>{l}</option>)}</select></label>
    </div>
    {axis&&cuts.length>0&&<div className="ar-cuts"><span>临界值</span>
      {cuts.map(c=><span key={c}>{[-step,0,step].map(d=>Number((c+d).toFixed(4))).filter(v=>v>0).map(v=>
        <button key={v} aria-pressed={spec[axis]===v} onClick={()=>update(resize(spec,axis,v,ae))}>{v}</button>)}</span>)}</div>}
    {chosen.length>0&&<small>本次模拟选用 {chosen.join("、")}</small>}
    <div aria-live="polite" className="ar-answer">
      {trial.loading?"试算中…":trial.failure?<button onClick={trial.retry}><RotateCw/> {trial.failure} · 重试</button>:
        conflict?<strong className="ar-error">{conflict}</strong>:
        hit?<><b>{specName(active)}　{hit.quantity==null?"待模型取量":hit.quantity+" "+hit.unit}</b>
          {hit.costStatus&&<span className="ar-error"> · {hit.costStatus}</span>}</>:
        !node.enabled?"规则已停用":node.mode==="group"?("当前命中 "+related.length+" 项直接下级"):
        owner&&!result?.rows.some(r=>r.id===owner.id)?owner.name+" 未带入，当前项不装配":"当前条件不带入该物料"}
      {related.map(r=><small key={r.id}>{r.id===owner?.id?"主件":"随件"} · {r.name}　{r.quantity==null?"待取量":r.quantity+" "+r.unit}</small>)}
      {!conflict&&!!result?.errors.length&&<small className="ar-error">另有规则冲突，暂不可发布</small>}
    </div>
    {foam&&<div className="ar-flex"><span>随门发泡 · 每米单价 × 实际米数</span>
      {book.canSetRate&&<button onClick={price}>标配单价</button>}</div>}
    {ring&&<small>与{profile.liftingRule.exclude.map(code=>book.items.find(i=>i.code===code)?.name||code).join("、")}互斥，位置由三维装配规则控制。</small>}
    {active?.parts&&<small>整套带入 · {active.parts.map(p=>p.name).join("、")}，按套计一次</small>}
    {(match||review&&ae&&book.references?.[ref])&&<div className="ar-flex">
      <span>{match?.label}{match?.guard?" · "+match.guard:""}</span>
      {review&&<a href={"?view=prices&library=mount-rules&mountItem="+encodeURIComponent(ref)+"&mountScope="+encodeURIComponent(scope)}
        target="_blank" rel="noopener">三维装配规则 <ArrowUpRight/></a>}</div>}
  </section>;
}
