import {useEffect,useMemo,useRef,useState} from "react";
import {ArrowLeft,ChevronRight,Link2,ListChecks,LocateFixed,MapPin,Ruler,Scan,Settings2} from "lucide-react";
import Segments from "./arc/segmented-control/segmented-control";
import Button from "./arc/button/button";
import {Checkbox} from "./arc/checkbox/checkbox";
import {FittingStage} from "./fitting-stage";
import {doorContacts} from "./cabinet-review";
import {contactText} from "./lock-clearance";
import {useAssemblyMeshes} from "./fitting-data";
import {ModelViewer} from "./price-model-viewer";
import {errorText} from "./standard-config";
import {adapted,canPreviewRule,matchMembers} from "./mount-directory-data";
import {labels,type Subject,type Data} from "./mount-review";
import {loadMatch,sampleSize,parameters,type Detail,type Spot} from "./mount-match-data";
import type {Child} from "./welded-assemblies";
import type {OpenScope} from "./mount-scope";
import {materialRequest,type PriceRecord} from "./price-library-api";
import {QuickSwitch,type Choice,type Selection} from "./mount-quick";
import "./mount-match.css";

export type MatchRequest={id:string;scope?:string;role?:Child;locate?:boolean};
type Workspace={title:string;auto:boolean;advance:(on:boolean)=>void;hasNext:boolean;
  afterMatch:(yes:boolean,all:boolean)=>void};
type Props={data:Data;item:PriceRecord;entries:Subject[];request:MatchRequest;
  busy:boolean;wait:(v:boolean)=>void;syncMatch:()=>void}&(
  {workspace:Workspace;editScope?:never;edit?:never}|
  {workspace?:never;fromPrice:boolean;back:()=>void;editScope:OpenScope;edit:(s:Subject)=>void});
const tabs=[{value:"place",label:"默认装配位置"},{value:"parameters",label:"参数"},{value:"rules",label:"规则"}];

export function MatchPreview(props:Props){
  const {data,item,entries,request}=props;
  const [scope,choose]=useState(request.scope),[tab,select]=useState("place");
  const s=props.workspace?entries[0]:entries.find(q=>q.scope===scope)??entries.find(q=>canPreviewRule(data.directory,item,q.scope))??entries[0];
  const members=matchMembers(data.directory,item);
  const ready=!!s&&canPreviewRule(data.directory,item,s.scope)&&members.every(row=>row.available.includes(s.scope));
  const matched=!!s&&adapted(data.directory,item,s.scope)&&members.every(row=>row.scopes.includes(s.scope));
  const size=s&&sampleSize(s,data);
  const rule=ready?data.directory.adaptations?.[item.id]?.quick?.[s.scope]:undefined;
  // Carry the comparison between compatible cabinets, without changing either default.
  const [preview,compare]=useState<{kind:Choice["kind"];value:Selection;scope:string}>();
  const value=rule&&preview?.kind===rule.kind&&(rule.kind!=="plinth"||preview.scope===s.scope)&&(!rule.options||rule.perLeaf||
      rule.options.some(o=>o.value===preview.value&&!o.disabled))
    ?preview.value:rule?.value;
  function change(value:Selection){if(rule&&!props.busy)compare({kind:rule.kind,value,scope:s.scope});}
  if(props.workspace)return <div className="ae-match">
    <MatchBody key={(s?.key??item.id)+"@"+s?.entry.stamp+"@"+s?.entry.revision} {...props}
      s={s} ready={ready} rule={rule} value={value} change={change} tab={tab} select={select}/>
  </div>;
  return <div className="ae-match">
    <div className="ae-match-head">
      <Button size="sm" variant="ghost" disabled={props.busy} onClick={props.back}><ArrowLeft/>{props.fromPrice?"返回价格库":"返回列表"}</Button>
      {entries.length>1?<Segments label="预览柜型" variant="workbench" value={s.scope} onValueChange={v=>{if(!props.busy)choose(v);}}
        options={entries.map(v=>({value:v.scope,label:labels[v.scope]}))}/>:s&&<b>{labels[s.scope]}</b>}
      {ready&&size&&<span aria-label="样柜尺寸">{size.width} × {size.height} × {size.depth} mm</span>}
      <div className="mr-spacer"/>
      <span className="ae-match-state" role="status" data-ok={matched||undefined}>{matched?"已匹配":"未匹配"}</span>
    </div>
    <MatchBody key={(s?.key??item.id)+"@"+s?.entry.stamp+"@"+s?.entry.revision} {...props}
      s={s} ready={ready} rule={rule} value={value} change={change} tab={tab} select={select}/>
  </div>;
}

function Fields({list,className}:{list:[string,string][];className?:string}){
  return <dl className={className}>{list.map(([name,value],i)=><div key={name+i}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>;
}

function Placement({positions}:Pick<Detail,"positions">){
  const quantity=positions.find(([key])=>key==="本柜用量");
  const location=positions.find(([key])=>key==="安装位置");
  const offsets=positions.filter(row=>row!==quantity&&row!==location);
  return <section>
    <div className="am-sheet-head">
      <h3><MapPin aria-hidden/>默认装配位置</h3>
      {quantity&&<span>{quantity[0]} <b>{quantity[1]}</b></span>}
    </div>
    {location&&<div className="am-location">{location[1]}</div>}
    {offsets.length>0&&<Fields className="am-distances" list={offsets}/>}
  </section>;
}

function MatchBody({s,ready,rule,value,change,tab,select,data,request,item,workspace,edit,editScope,busy,wait,syncMatch}:Props&{s?:Subject;ready:boolean;rule?:Choice;value?:Selection;change:(v:Selection)=>void;tab:string;select:(t:string)=>void}){
  const [loaded,set]=useState<{result:Detail;value?:Selection}>(),[error,fail]=useState(""),[attempt,retry]=useState(0);
  const [target,point]=useState<Spot>(),[focus,zoom]=useState(0),[through,see]=useState<boolean>(),[isolate,solo]=useState(false);
  const [door,setDoor]=useState<boolean>();
  const [saveError,report]=useState("");
  const [saving,savingDefault]=useState(false),[saved,mark]=useState<Selection>();
  const result=loaded?.result;
  const pending=ready&&(!loaded||loaded.value!==value)&&!error;
  const cache=useMemo(()=>new Map<Selection|undefined,Detail>(),[data,attempt]);
  const writing=useRef(false);
  const record=data.directory.adaptations?.[item.id];
  const members=matchMembers(data.directory,item);
  const paired=!!record?.kit;
  const complete=(key:string)=>members.length>0&&members.every(r=>r.scopes.includes(key));
  const matched=!!s&&complete(s.scope);
  const remaining=record?.available.filter(k=>!complete(k))??[];
  const [action,run]=useState<"all"|"current">();
  // A closed view must not hide a collision with the selected part during unlock.
  const risk=useMemo(()=>{
    if(!result||!rule||value===rule.value||loaded?.value!==value)return;
    if(!["lamp","face","box","inner"].includes(rule.kind))return;
    const targets=new Set(result.main.ids);
    if(rule.kind==="lamp")for(const m of result.plan.mounts)if(m.interior?.linked)targets.add(m.id);
    const hit=doorContacts(result.sheet,result.plan).contacts.find(c=>targets.has(c.id)||c.other&&targets.has(c.other));
    return hit&&contactText(hit);
  },[rule?.kind,rule?.value,result,value,loaded]);
  async function saveDefault(){
    if(!rule||!s||value===undefined||busy||writing.current||pending||error||risk||!loaded||value===rule.value)return;
    writing.current=true;wait(true);savingDefault(true);report("");
    try{
      await materialRequest("mount-directory",{kind:"default",task:"set",id:item.id,scope:s.scope,choice:value,
        dims:sampleSize(s,data),revision:data.directory.revision,stamp:s.entry.stamp,ruleRevision:s.entry.revision,
        token:rule.token});
      mark(value);syncMatch();
    }catch(e){report(errorText(e));}
    finally{writing.current=false;savingDefault(false);wait(false);}
  }
  async function changeMatch(all=false){
    if(!record||!s||busy||writing.current||((all||!matched)&&blocked))return;
    const yes=all||!matched;
    writing.current=true;wait(true);report("");run(all?"all":"current");
    try{
      await materialRequest("mount-directory",{kind:"material",id:item.id,task:yes?"match":"unmatch",scope:all?"all":s.scope,
        matchToken:record.matchToken,revision:data.directory.revision});
      if(workspace)workspace.afterMatch(yes,all);else syncMatch();
    }catch(e){report(errorText(e));}
    finally{writing.current=false;wait(false);run(undefined);}
  }
  const body=useRef<HTMLDivElement>(null);
  const {assets,errors,reload}=useAssemblyMeshes(result?.plan.mounts??[]);
  useEffect(()=>{
    if(!ready||!s)return;
    const ctl=new AbortController();
    fail("");report("");
    const apply=(v:Detail)=>{
      if(ctl.signal.aborted)return;
      if(cache.size>=8&&!cache.has(value))cache.delete(cache.keys().next().value);
      cache.set(value,v);set({result:v,value});
      point(old=>old?v.related.find(row=>row.ids.join()===old.ids.join()):
        request.role?v.related.find(row=>row.role===request.role):undefined);
    };
    const cached=cache.get(value);
    if(cached){apply(cached);return;}
    const run=()=>loadMatch(s,data,ctl.signal,value).then(apply)
      .catch(e=>{if(!ctl.signal.aborted)fail(errorText(e));});
    const timer=rule?.kind==="inner"||rule?.kind==="plate"||rule?.kind==="plinth"?window.setTimeout(run,160):undefined;
    if(timer===undefined)void run();
    return ()=>{ctl.abort();window.clearTimeout(timer);};
  },[data,s?.key,ready,cache,request.role,rule?.kind,value]);
  const current=target??result?.main;
  const ids=current?.ids??[],selected=result?.plan.mounts.find(m=>ids.includes(m.id));
  function locate(v?:Spot){
    point(v);see(undefined);zoom(f=>f+1);
    // Stacked mode uses one scroll container for both model and details.
    if(body.current?.scrollTop)body.current.scrollTop=0;
  }
  const meshError=Object.values(errors).find(Boolean);
  const located=useRef(false);
  useEffect(()=>{
    if(!request.locate||located.current||!result||pending||meshError||!ids.length||
      result.plan.mounts.some(m=>ids.includes(m.id)&&m.material.meshUrl&&!assets[m.material.id]))return;
    // Locate the very same occurrences as the manual button once their meshes
    // are present. Later orbit, zoom and inspection choices belong to the user.
    const frame=requestAnimationFrame(()=>{located.current=true;zoom(v=>v+1);});
    return ()=>cancelAnimationFrame(frame);
  },[request.locate,result,pending,meshError,ids,assets]);
  const reason=record?.conflict?record.conflict:paired&&!ready?"套件未同时满足当前门型的装配条件。":!item.meshUrl?"缺少可用于装配的三维模型。":!s?"该柜型尚未建立装配规则。":
    item.code==="CL253-1"?"此型号只有参考模型，铰链轴线与叶片孔距还没有对应的装配规则。":
    s.reason||"当前型号与该柜型的装配规则不一致。";
  const toggle=through??current?.through??false;
  const blocked=busy||pending||!!error||!!meshError||!result||result.plan.mounts.some(m=>m.material.meshUrl&&!assets[m.material.id]);
  const fields=result?parameters(result,item.id,assets[item.id]):[];
  const secondary=([key]:[string,string])=>/材质|重量|单重|规格/.test(key);
  const mainFields=fields.filter(r=>!secondary(r)),extra=fields.filter(secondary);
  const instructions=[...new Set([...(result?.rules??[]),...(s?.usage??[])])];
  const position=(v:Spot,main=false)=><button type="button" className="ae-match-link" key={v.ids.join()}
    onClick={()=>locate(main?undefined:v)} aria-pressed={current===v} aria-label={"定位 "+v.name}>
    <LocateFixed/><span>{v.name}</span><small>{v.qty}</small>
  </button>;
  const related=result&&<section className="ae-match-related">
    <h3>{workspace&&<Link2 aria-hidden/>}关联物料</h3>{position(result.main,true)}{result.related.map(v=>position(v))}
  </section>;
  return <div className="ae-match-body" ref={body}>
    <div className="ae-match-model" aria-busy={pending}>
      {!ready?<ModelViewer item={item}/>:result?<div className="cp-scene auto-canvas" aria-label="三维装配预览">
        <FittingStage spec={result.plan.spec} mounts={result.plan.mounts} assets={assets} selected={selected} releaseOnUnmount={!!workspace}
          select={id=>{const v=[result.main,...result.related].find(row=>row.ids.includes(id));if(v){point(v);see(undefined);}}}
          open={door??result.open} setOpen={setDoor} linkage={result.sheet.linkage?.settings} linked={!!result.sheet.hingePlan}
          inspection={{ids,through:toggle,isolate,focus,locate:()=>zoom(x=>x+1)}} automatic compact/>
        {pending&&<span className="ae-update" role="status">更新中…</span>}
        {error&&<div className="ae-match-error" role="alert">{error}<Button size="sm" onClick={()=>retry(n=>n+1)}>重试</Button></div>}
        {meshError&&<div role="alert" className="ae-match-error">{meshError}<Button size="sm" onClick={reload}>重新加载</Button></div>}
      </div>:<div className="mr-message" role="status">{error?<>{error}<Button size="sm" onClick={()=>retry(n=>n+1)}>重试</Button></>:<><span className="mr-spin"/>正在装配…</>}</div>}
      {result&&<div className="ae-match-tools" role="group" aria-label="预览操作">
        <strong>{current?.name}</strong>
        <button type="button" onClick={()=>zoom(n=>n+1)}><Scan/>定位</button>
        <button type="button" aria-pressed={toggle} onClick={()=>see(!toggle)}>透视</button>
        <button type="button" aria-pressed={isolate} onClick={()=>solo(!isolate)}>隔离</button>
      </div>}
    </div>
    <aside className="ae-match-info">
      {workspace?<div className="am-identity"><h3>{workspace.title}</h3><span>{item.code}</span></div>:
      <div className="ae-match-id"><span>{item.code}</span>
        <Button variant="ghost" size="sm" disabled={busy} onClick={e=>editScope(item,e.currentTarget)}>适用柜型<Settings2/></Button>
      </div>}
      {!request.locate&&rule&&s&&value!==undefined&&<QuickSwitch rule={rule} value={value} change={change} scope={s.scope} cabinetDepth={sampleSize(s,data).depth}
        detail={result} save={saveDefault} saving={saving} saved={saved===value&&saved===rule.value} disabled={blocked||!!risk} risk={risk}/>}
      {!workspace&&<Segments fullWidth label="装配详情" variant="workbench" options={tabs} value={tab} onValueChange={select}/>}
      <div className="ae-match-scroll" key={tab}>
        {!ready?<div className="ae-match-reason">{tab==="parameters"?
          <Fields list={[["规格",item.specification??""],["材质",item.material??""],["型号",item.modelCode??""]]}/>:
          <><h3>未匹配原因</h3><p>{reason}</p></>}</div>:result&&workspace?
        <div className="am-sheet">
          <Placement positions={result.positions}/>
          {fields.length>0&&<section>
            <h3><Ruler aria-hidden/>装配参数</h3>
            {!!mainFields.length&&<Fields list={mainFields}/>}
            {!!extra.length&&<details><summary><ChevronRight aria-hidden/>物料信息</summary><Fields list={extra}/></details>}
          </section>}
          {!!instructions.length&&<section>
            <h3><ListChecks aria-hidden/>装配规则</h3>
            <ul>{instructions.map(line=><li key={line}>{line}</li>)}</ul>
          </section>}
          {related}
        </div>:result?
        <>{tab==="place"?<Fields list={result.positions}/>:tab==="parameters"?<Fields list={fields}/>:
          <div className="ae-match-rules">
            <h3>{item.name} · {s&&labels[s.scope]}</h3>
            {result.rules.map((rule,i)=><p key={i}>{rule}</p>)}
            {s?.usage.map((line,i)=><p key={"use"+i}>{line}</p>)}
            {s?.current?.actor&&<small>最近核对 · {s.current.actor}</small>}
          </div>}
          {related}
        </>:null}
      </div>
      {s&&!request.locate&&<div className="ae-match-foot">
        {workspace&&ready&&record&&<div className="am-scopes" role="group" aria-label="匹配范围">
          {record.admitted.map(k=><span key={k} data-confirmed={complete(k)||undefined}
            aria-label={labels[k]+(complete(k)?"已匹配":"未匹配")}>
            {labels[k]}{complete(k)?" ✓":""}</span>)}
        </div>}
        {saveError&&<small role="alert">{saveError}</small>}
        {!workspace&&(!ready||s.ready)&&<Button variant="ghost" size="sm" disabled={busy} onClick={()=>edit(s)}>{ready?"核对装配规则":"查看装配定义"}</Button>}
        {workspace&&ready&&!matched&&workspace.hasNext&&<div className="am-auto">
          <Checkbox label="确认后下一件" checked={workspace.auto} disabled={busy} onCheckedChange={v=>workspace.advance(v===true)}/>
        </div>}
        {workspace&&ready&&record&&record.available.length===record.admitted.length&&members.every(r=>record.available.every(k=>r.available.includes(k)))&&remaining.some(k=>k!==s.scope)&&
          <Button size="sm" variant="secondary" loading={action==="all"} disabled={blocked}
            onClick={()=>changeMatch(true)} title={remaining.map(k=>labels[k]).join("、")}>{paired?"整套匹配全部柜型":"匹配全部柜型"}</Button>}
        {ready&&<Button size="sm" variant={matched?"secondary":"primary"} loading={action==="current"}
          disabled={busy||(!matched&&blocked)} onClick={()=>changeMatch()}>
          {paired?(matched?"整套取消匹配":"整套匹配"):(matched?"取消匹配":"确认匹配")} · {labels[s.scope]}
        </Button>}
      </div>}
    </aside>
  </div>;
}
