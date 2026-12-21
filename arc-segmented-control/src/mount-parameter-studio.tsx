import {useEffect,useRef,useState} from "react";
import {Plus,X} from "lucide-react";
import Button from "./arc/button/button";
import {materialRequest,PriceRequestError} from "./price-library-api";
import {errorText} from "./standard-config";
import {example,identity,labels,type Data,type Dims,type Subject,type RecordEntry} from "./mount-review";
import {dimsText,initialSamples,matchSize,edges,edgeDistances,customAxis,withEdges,axisOf,xEdges,type Edge,type CheckResult,type ParameterTemplate,type WorkingRule} from "./mount-parameter-data";
import {ParameterFields} from "./mount-parameter-fields";
import {changes,describeChanges,preserveDraft} from "./mount-parameter-selection";
import "./mount-parameter.css";

type Props={s:Subject;template:ParameterTemplate;data:Data;assigned:boolean;
  save:(record:RecordEntry)=>void;busy:boolean;wait:(busy:boolean)=>void;initial?:Dims};

const equal=(ds:Dims[],d:Dims)=>ds.some(e=>matchSize(d,e));

function starting(s:Subject,template:ParameterTemplate){
  const {active,parameterDraft}=s.entry;
  // The parent review may predate the current subassembly. Start on the actual
  // cabinet used to save this edition, never infer how sample-only parts scale.
  const kit=active?.roofKit?.schema===2?active.roofKit.rules:undefined;
  const witness=kit?s.entry.history.find(r=>r.matches&&r.edition?.number===active?.number):undefined;
  const dims=witness?.dims??s.current?.dims??parameterDraft?.dims??example(s);
  const prior=s.entry.history.find(r=>r.matches&&r.samples?.length&&r.edition?.number===active?.number);
  const examples=initialSamples(dims,s.scope==="AE-202");
  const fromParent=s.entry.history.find(r=>r.matches&&r.samples?.length&&r.selected&&r.revision===active?.roofKit?.parentRelease)?.samples;
  const limitedWidth=kit&&(kit.left.across==="sample"||kit.right.across==="sample");
  const limitedDepth=kit&&(kit.lid.riseMode==="sample"||[kit.left,kit.right].some(p=>p.lengthMode==="sample"||p.pitchMode==="sample"));
  const suggestions=kit&&witness?[dims,...(fromParent??examples).filter(d=>!matchSize(d,dims)&&
    (!limitedWidth||d.width===dims.width)&&(!limitedDepth||d.depth===dims.depth))].slice(0,12):examples;
  // Sample dimensions may be reused, but opening an old draft must never publish its values.
  const rule:WorkingRule={parameters:active?.parameters??template.defaults,moves:active?.moves??{},
    samples:s.current?.samples??witness?.samples??parameterDraft?.samples??(!kit?prior?.samples:undefined)??suggestions};
  return {dims,rule};
}
function issue(report?:CheckResult){
  const failed=report?.results.find(row=>row.issues.length);
  return failed?dimsText(failed.dims)+" · "+failed.issues[0]:report?.missing[0]??"";
}

// Only the parameter data and solver differ. Navigation, target selection,
// save controls, scope and history are owned by the shared rule workspace.
export function useCanopyRules({s,template,data,save,busy,wait,assigned,initial}:Props){
  const [base,accept]=useState(()=>{
    const start=starting(s,template);
    return {...start,dims:initial??start.dims};
  });
  const [dims,size]=useState(base.dims),[rule,set]=useState(base.rule);
  const [buffered,buffer]=useState(false);
  const [pin,pick]=useState(-1);
  const [saved,say]=useState(false),[failure,fail]=useState(""),[conflict,mark]=useState(false);
  const [saving,work]=useState(false),[retry,again]=useState(0);
  const [checked,remember]=useState<{key:string;report?:CheckResult;error?:string;stale?:boolean}>();
  const pending=useRef<{key:string;start:()=>Promise<CheckResult|undefined>}|undefined>(undefined);
  const [history,push]=useState<WorkingRule[]>([]);
  const typing=useRef<HTMLInputElement|null>(null);
  const guard=useRef(false),scroll=useRef<HTMLDivElement>(null);
  const distances=edgeDistances(rule,dims);
  const [together,link]=useState(()=>distances.left===distances.right);
  const linked=together&&distances.left===distances.right;
  const locked=edges.filter(k=>customAxis(rule.parameters,k));
  const other=s.scope==="AE-101:left"?"AE-101:right":"AE-101:left";
  const peer=assigned&&s.scope.startsWith("AE-101:")?data.index[s.item.id]?.[other]:undefined;
  const from=peer?.active,local=s.entry.active;
  const [shared,share]=useState<string[]>([]);
  const common=from&&!peer?.blocked&&!from.placement&&!from.sites&&!local?.sites&&from.version===s.entry.version?
    ["direction",...edges].filter(k=>{
      if(!from.fieldVersions?.[k]||from.inherited?.[k])return false;
      if(local?.fieldVersions?.[k]&&!local.inherited?.[k])return false;
      if(local?.inherited?.[k]?.field===from.fieldVersions[k])return false;
      return k==="direction"||(!customAxis(rule.parameters,k as Edge)&&!!from.parameters&&!customAxis(from.parameters,k as Edge)&&
        !(axisOf(k as Edge)===xEdges?["spanX","x","dx","anchorX"]:["spanY","y","dy","anchorY"]).some(f=>local?.fieldVersions?.[f]));
    }):[];
  function inherit(){
    if(!from||!common.length)return;
    let parameters=rule.parameters;
    const moves=structuredClone(rule.moves);
    if(common.includes("direction")){
      const move=moves[0]??[0,0,0,0,0,0];
      move[5]=from.moves[0]?.[5]??0;moves[0]=move;
    }
    if(from.parameters){
      const values={...distances},source=edgeDistances({parameters:from.parameters,moves:from.moves},dims);
      for(const k of edges)if(common.includes(k))values[k]=source[k];
      for(const k of ["left","front"] as const)if(axisOf(k).some(f=>common.includes(f)))
        parameters=withEdges({parameters,moves},k,values);
    }
    set({...rule,parameters,moves});share(common);reset();
  }
  const selected=shared.length?shared:changes(base.rule,rule,dims),dirty=selected.length>0;
  const extra=!equal(rule.samples,dims);
  const available=extra&&rule.samples.length<12;
  const samples=available?[dims,...rule.samples]:rule.samples;
  const full=extra&&!available;
  const payload=preserveDraft(rule,selected,s.entry.parameterDraft,dims);
  const input={...identity({...s,tryScope:true}),dims,samples,moves:payload.moves,parameters:payload.parameters,selected,
    inherit:shared.length&&peer?{scope:other,stamp:peer.stamp,revision:peer.revision}:undefined};
  const key=JSON.stringify(input);
  const result=checked?.key===key?checked:undefined,report=result?.report;
  const stale=conflict||!!result?.stale;
  const error=failure||result?.error;
  const blocked=full?"已满 12 个规格，请移除一个旧规格":samples.length<2?"请再选一种试装尺寸":issue(report);
  const problems=report&&!full&&samples.length>=2?
    [...report.results.flatMap(row=>row.issues.map(msg=>dimsText(row.dims)+" · "+msg)),...report.missing]:[];
  // A fast click and the idle timer share one request for this exact door, edit and sample set.
  useEffect(()=>{
    if(full||conflict||!s.ready)return;
    const ctl=new AbortController();
    let request:Promise<CheckResult|undefined>|undefined;
    async function check(){
      try{
        const r=await materialRequest<CheckResult>("mount-trial",{...input,operation:"parameterCheck",previewOnly:!dirty},ctl.signal);
        if(ctl.signal.aborted)return;
        if(!r.candidate||r.selected?.length!==selected.length||!selected.every(k=>r.selected.includes(k)))
          throw Error("安装规则已变更，请重新读取。");
        remember({key,report:r});
        return r;
      }catch(e){
        if(!ctl.signal.aborted)remember({key,error:errorText(e),stale:e instanceof PriceRequestError&&e.status===409});
      }
    }
    const start=()=>request??(request=check());
    pending.current={key,start};
    const timer=setTimeout(start,300);
    return ()=>{pending.current=undefined;clearTimeout(timer);ctl.abort();};
  },[key,retry,conflict,full,s.ready]);

  function reset(){say(false);fail("");}
  function update(diff:Partial<WorkingRule>){
    if(busy)return;
    if(shared.length&&!diff.samples)share([]);
    const next={...rule,...diff};
    if(JSON.stringify(next)===JSON.stringify(rule))return;
    const input=document.activeElement,field=input instanceof HTMLInputElement&&scroll.current?.contains(input)?input:null;
    if(!field||field!==typing.current)push(old=>[...old.slice(-39),rule]);
    typing.current=field;
    set(next);reset();
  }
  function changeEdge(k:Edge,v:number,convert=false){
    const axis=axisOf(k),values={...distances};
    if(!convert)for(const edge of linked&&axis===xEdges?axis:[k])values[edge]=v;
    update({parameters:withEdges(rule,k,values)});
  }
  function changeSize(d:Dims){if(!busy){size(d);reset();}}
  function undo(){
    const prev=history.at(-1);if(!prev)return;
    set(prev);push(h=>h.slice(0,-1));reset();
  }
  function load(record?:RecordEntry){
    const parameters=record?.parameters??record?.edition?.parameters??template.defaults;
    update({parameters,moves:record?.moves??{},samples:record?.samples??initialSamples(record?.dims??dims,s.scope==="AE-202")});
    if(record)size(record.dims);
    pick(-1);
  }
  async function submit(rejected:(message:string)=>void){
    if(guard.current||busy||stale||!dirty||blocked)return;
    guard.current=true;wait(true);work(true);reset();
    try{
      const job=pending.current;
      const checked=report??(job?.key===key?await job.start():undefined);
      if(!checked||issue(checked)){rejected(checked?issue(checked):"多规格核对未完成，请检查试装结果。");return;}
      // Only the explicitly named scope action can add a cabinet to the material's range.
      if(checked.change!==(!assigned)||!checked.check){
        mark(true);fail("适用柜型已变更，请重新读取。");rejected("适用柜型已变更，请重新读取。");return;
      }
      const note=labels[s.scope]+" · "+describeChanges(template,rule,dims,selected);
      const log=await materialRequest<RecordEntry>("mount-reviews",{...input,operation:"parameters",state:"confirmed",
        note:note.slice(0,600),acknowledged:true,syncScope:!assigned&&checked.change,check:checked.check});
      if(!log.edition)throw Error("未收到保存结果，请重新读取。");
      const next={...rule,parameters:log.edition.parameters??template.defaults,moves:log.edition.moves,samples};
      share([]);set(next);accept({rule:next,dims});push([]);save(log);say(true);
    }catch(e){
      mark(e instanceof PriceRequestError&&e.status===409);fail(errorText(e));rejected(errorText(e));
    }finally{guard.current=false;wait(false);work(false);}
  }
  function remove(d:Dims){
    const next=rule.samples.filter(row=>!matchSize(row,d));
    if(matchSize(d,dims)&&next.length)changeSize(next[0]);
    update({samples:next});
  }
  const add=()=>update({samples});
  const matrix=<>
    <h4>{samples.length} / 12
      <Button size="sm" variant="secondary" disabled={!available} onClick={add}><Plus/>保留此规格</Button></h4>
    <div className="par-matrix">
      <div className="par-legend"><span>柜宽 × 高 × 深</span><span>顶盖宽 × 深</span><span>结果</span></div>
      {samples.map((d,i)=>{
        const r=report?.results[i],bad=r&&r.issues.length>0;
        return <div key={dimsText(d)} data-current={matchSize(d,dims)||undefined} data-error={bad||undefined}>
          <button type="button" className="par-result" aria-pressed={matchSize(d,dims)}
            aria-label={"查看规格 "+dimsText(d)} onClick={()=>changeSize(d)}>
            <strong>{dimsText(d)}</strong>
            <span>{r?.width&&r.depth?r.width+" × "+r.depth:"—"}</span>
            <b>{r?bad?"异常":"适配":"…"}</b>
            {r&&<small>{bad?r.issues.join(" · "):"四孔 · "+r.pitchX+" × "+r.pitchY+" mm"}</small>}
            {r?.edges?.some(n=>n<0)&&<small>顶盖内缩 · {r.edges.map((n,i)=>n<0?"左右前后"[i]+(-n)+" mm":"").filter(Boolean).join("、")}</small>}
          </button>
          <button type="button" className="par-remove" aria-label={"移除规格 "+dimsText(d)}
            disabled={!equal(rule.samples,d)||rule.samples.length===1} onClick={()=>remove(d)}><X size={14}/></button>
        </div>;
      })}
    </div>
  </>;
  function cancel(){share([]);set(base.rule);push([]);reset();pick(-1);buffer(false);}
  function fields(section:import("./rule-workspace").RuleSection,part?:import("./outfit-layout").OutfitPart){
    return <div className="par-control ur-roof" onBlurCapture={()=>{typing.current=null;}}>
      {section==="size"&&!!common.length&&(!dirty||shared.length>0)&&<div className="ur-inherit">
        <Button variant="secondary" size="sm" disabled={busy} onClick={shared.length?cancel:inherit}>
          {shared.length?"取消继承":"继承"+labels[other].slice(-2)+" V"+from!.number+" 未设项"}</Button>
        <span>{common.map(k=>template.edges?.[k]??template.items[k]).join("、")}</span>
      </div>}
      <ParameterFields section={section} kitRules={s.entry.active?.roofKit?.schema===2?s.entry.active.roofKit.rules:undefined}
        rule={rule} template={template} dims={dims} update={update} edges={distances} linked={linked} link={link}
        changeEdge={changeEdge} items={data.items} itemId={s.item.id} part={part} pin={pin} pick={pick}/>
    </div>;
  }
  return {rule,dims,changeSize,fields,scroll,history,undo,cancel,load,dirty,buffered,saving,saved,
    submit,stale,error,blocked,problems,matrix,pin,pick,labels:{change:changeEdge,buffer,locked,linked},
    retry:()=>{remember(undefined);again(n=>n+1);},update};
}
export type CanopyRules=ReturnType<typeof useCanopyRules>;
