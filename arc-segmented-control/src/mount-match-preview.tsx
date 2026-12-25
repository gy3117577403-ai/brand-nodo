import {useEffect,useRef,useState} from "react";
import {ArrowLeft,LocateFixed,Scan,Settings2} from "lucide-react";
import Segments from "./arc/segmented-control/segmented-control";
import Button from "./arc/button/button";
import {FittingStage} from "./fitting-stage";
import {useAssemblyMeshes} from "./fitting-data";
import {ModelViewer} from "./price-model-viewer";
import {errorText} from "./standard-config";
import {adapted,canPreviewRule} from "./mount-directory-data";
import {labels,type Subject,type Data} from "./mount-review";
import {loadMatch,sampleSize,parameters,type Detail,type Spot} from "./mount-match-data";
import type {Child} from "./welded-assemblies";
import type {OpenScope} from "./mount-scope";
import {materialRequest,type PriceRecord} from "./price-library-api";
import "./mount-match.css";

export type MatchRequest={id:string;scope?:string;role?:Child};
type Props={data:Data;item:PriceRecord;entries:Subject[];request:MatchRequest;
  busy:boolean;wait:(v:boolean)=>void;syncMatch:()=>void;
  fromPrice:boolean;back:()=>void;editScope:OpenScope;edit:(s:Subject)=>void};
const tabs=[{value:"place",label:"默认装配位置"},{value:"parameters",label:"参数"},{value:"rules",label:"规则"}];

export function MatchPreview(props:Props){
  const {data,item,entries,request}=props;
  const [scope,choose]=useState(request.scope),[tab,select]=useState("place");
  const s=entries.find(q=>q.scope===scope)??entries.find(q=>canPreviewRule(data.directory,item,q.scope))??entries[0];
  const ready=!!s&&canPreviewRule(data.directory,item,s.scope);
  const matched=!!s&&adapted(data.directory,item,s.scope);
  const size=s&&sampleSize(s,data);
  return <div className="ae-match">
    <div className="ae-match-head">
      <Button size="sm" variant="ghost" disabled={props.busy} onClick={props.back}><ArrowLeft/>{props.fromPrice?"返回价格库":"返回列表"}</Button>
      {entries.length>1?<Segments label="预览柜型" variant="workbench" value={s.scope} onValueChange={choose}
        options={entries.map(v=>({value:v.scope,label:labels[v.scope]}))}/>:s&&<b>{labels[s.scope]}</b>}
      {ready&&size&&<span aria-label="样柜尺寸">{size.width} × {size.height} × {size.depth} mm</span>}
      <div className="mr-spacer"/>
      <span className="ae-match-state" role="status" data-ok={matched||undefined}>{matched?"已匹配":"未匹配"}</span>
    </div>
    <MatchBody key={(s?.key??item.id)+"@"+s?.entry.stamp+"@"+s?.entry.revision} {...props}
      s={s} ready={ready} tab={tab} select={select}/>
  </div>;
}

function Fields({list}:{list:[string,string][]}){
  return <dl>{list.map(([name,value],i)=><div key={name+i}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>;
}

function MatchBody({s,ready,tab,select,data,request,item,entries,edit,editScope,busy,wait,syncMatch}:Props&{s?:Subject;ready:boolean;tab:string;select:(t:string)=>void}){
  const [result,set]=useState<Detail>(),[error,fail]=useState(""),[attempt,retry]=useState(0);
  const [target,point]=useState<Spot>(),[focus,zoom]=useState(0),[through,see]=useState<boolean>(),[isolate,solo]=useState(false);
  const [door,setDoor]=useState<boolean>();
  const [saveError,report]=useState("");
  const writing=useRef(false);
  const record=data.directory.adaptations?.[item.id];
  const matched=!!record?.scopes.length;
  const scopeNames=entries.filter(e=>record?.available.includes(e.scope)).map(e=>labels[e.scope]).join("、");
  async function changeMatch(){
    if(!record||busy||writing.current)return;
    writing.current=true;wait(true);report("");
    try{
      await materialRequest("mount-directory",{kind:"material",id:item.id,task:matched?"unmatch":"match",
        matchToken:record.matchToken,revision:data.directory.revision});
      syncMatch();
    }catch(e){report(errorText(e));}
    finally{writing.current=false;wait(false);}
  }
  const body=useRef<HTMLDivElement>(null);
  const {assets,errors,reload}=useAssemblyMeshes(result?.plan.mounts??[]);
  useEffect(()=>{
    if(!ready||!s)return;
    const ctl=new AbortController();
    fail("");
    loadMatch(s,data,ctl.signal).then(v=>{
      if(ctl.signal.aborted)return;
      set(v);
      point(request.role?v.related.find(row=>row.role===request.role):undefined);
    }).catch(e=>{if(!ctl.signal.aborted)fail(errorText(e));});
    return ()=>ctl.abort();
  },[data,s?.key,ready,attempt,request.role]);
  const current=target??result?.main;
  const ids=current?.ids??[],selected=result?.plan.mounts.find(m=>ids.includes(m.id));
  function locate(v?:Spot){
    point(v);see(undefined);zoom(f=>f+1);
    // Stacked mode uses one scroll container for both model and details.
    if(body.current?.scrollTop)body.current.scrollTop=0;
  }
  const meshError=Object.values(errors).find(Boolean);
  const reason=!s?"尚未关联 AE 单开门或双开门。":!item.meshUrl?"缺少可用于装配的三维模型。":
    item.code==="CL253-1"?"此型号只有参考模型，铰链轴线与叶片孔距还没有对应的装配规则。":
    s.reason||"当前型号与该柜型的装配规则不一致。";
  const toggle=through??current?.through??false;
  const position=(v:Spot,main=false)=><button type="button" className="ae-match-link" key={v.ids.join()}
    onClick={()=>locate(main?undefined:v)} aria-pressed={current===v} aria-label={"定位 "+v.name}>
    <LocateFixed/><span>{v.name}</span><small>{v.qty}</small>
  </button>;
  return <div className="ae-match-body" ref={body}>
    <div className="ae-match-model">
      {!ready?<ModelViewer item={item}/>:result?<div className="cp-scene auto-canvas" aria-label="三维装配预览">
        <FittingStage spec={result.plan.spec} mounts={result.plan.mounts} assets={assets} selected={selected}
          select={id=>{const v=[result.main,...result.related].find(row=>row.ids.includes(id));if(v){point(v);see(undefined);}}}
          open={door??result.open} setOpen={setDoor} linkage={result.sheet.linkage?.settings} linked={!!result.sheet.hingePlan}
          inspection={{ids,through:toggle,isolate,focus,locate:()=>zoom(x=>x+1)}} automatic compact/>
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
      <div className="ae-match-id"><span>{item.code}</span>
        <Button variant="ghost" size="sm" onClick={e=>editScope(item,e.currentTarget)}>适用柜型<Settings2/></Button>
      </div>
      <Segments fullWidth label="装配详情" variant="workbench" options={tabs} value={tab} onValueChange={select}/>
      <div className="ae-match-scroll" key={tab}>
        {!ready?<div className="ae-match-reason">{tab==="parameters"?
          <Fields list={[["规格",item.specification??""],["材质",item.material??""],["型号",item.modelCode??""]]}/>:
          <><h3>未匹配原因</h3><p>{reason}</p></>}</div>:result?
        <>{tab==="place"?<Fields list={result.positions}/>:tab==="parameters"?<Fields list={parameters(result,item.id,assets[item.id])}/>:
          <div className="ae-match-rules">
            <h3>{item.name} · {s&&labels[s.scope]}</h3>
            {result.rules.map((rule,i)=><p key={i}>{rule}</p>)}
            {s?.usage.map((line,i)=><p key={"use"+i}>{line}</p>)}
            {s?.current?.actor&&<small>最近核对 · {s.current.actor}</small>}
          </div>}
          <section className="ae-match-related">
            <h3>相关物料</h3>{position(result.main,true)}{result.related.map(v=>position(v))}
          </section>
        </>:null}
      </div>
      {s&&<div className="ae-match-foot">
        {ready&&<small>匹配范围　{scopeNames}</small>}
        {saveError&&<small role="alert">{saveError}</small>}
        {(!ready||s.ready)&&<Button variant="ghost" size="sm" disabled={busy} onClick={()=>edit(s)}>{ready?"核对装配规则":"查看装配定义"}</Button>}
        {ready&&<Button size="sm" variant={matched?"secondary":"primary"} loading={busy}
          disabled={busy||(!matched&&(!result||!!meshError))} onClick={changeMatch}>
          {matched?"取消匹配":"确认匹配"}
        </Button>}
      </div>}
    </aside>
  </div>;
}
