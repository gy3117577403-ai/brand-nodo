import {useEffect,useMemo,useRef,useState} from "react";
import {ArrowLeft,ArrowRight,Check,ChevronRight,ClipboardList,Download,RefreshCw,Search,TriangleAlert} from "lucide-react";
import {materialRequest} from "./price-library-api";
import {errorText} from "./standard-config";
import {labels,type Dims,type Subject} from "./mount-review";
import Button from "./arc/button/button";
import Segments from "./arc/segmented-control/segmented-control";
import {Select} from "./arc/select/select";
import {measure} from "./mount-profile-fields";
import "./mount-audit.css";

type Reading={index:number;state:string;reason:string;items:{label:string;state:string;reading:string}[]};
type Sample={geometry?:Reading[];dims:Dims;qty:number|null;issues:string[];instances:{index:number;position:string;point:number[];parent:string}[];drawingMatch?:boolean};
type Entry={id:string;kind:string;code:string;name:string;scope:string;spec:string;model:number|null;revision:number;
  basis:{mesh:boolean;drawings:number;drawing:boolean;originalMesh?:boolean};edition:number|null;notes:string[];
  samples:Sample[];status:string;review:string;route:string|null};
type Report={rows:Entry[];materials:number;kinds:Record<string,number>;cases:number;samples:number;counts:Record<string,number>};
const group=(r:Entry)=>["待处理","已停用","缺模型","待配置","待确认"].includes(r.status)?"focus":
  r.status==="规则一致"?"passed":r.status==="随总成"?"children":r.status==="仅参考"?"reference":"other";
const keyOf=(r:Entry)=>r.id+"@"+r.scope;
const faults=(r:Entry)=>Array.from(new Set(r.samples.flatMap(s=>s.issues)));
const title=(r:Entry)=>labels[r.scope]||"未绑定";
const order=["focus","passed","children","reference","other"];
const tabs=[["all","全部"],["focus","待处理"],["passed","规则一致"],["children","随总成"],["reference","仅参考"],["other","范围外"]];
const position=(v:Sample["instances"][number])=>"#"+v.index+" "+v.position+(v.point.length?" · "+v.point.join(" / "):"")+(v.parent?" · "+v.parent:"");
const proof=(r:Entry)=>r.samples.some(s=>s.drawingMatch===false)?"图纸不符":
  r.samples.some(s=>s.geometry?.some(g=>g.state==="配合异常"))?"配合异常":
  r.samples.some(s=>s.drawingMatch)?"样板尺寸一致":r.samples.length?"待确认":"—";
const geometry=(s:Sample)=>s.geometry?.flatMap(v=>v.items.length?v.items.map(a=>"#"+v.index+" "+a.label+" · "+a.state+" · "+a.reading):
  ["#"+v.index+" "+v.state+" · "+v.reason]).join(" | ")??"";
const unit=(r:Entry)=>r.kind==="accessory"?"自制件":"采购件";
const version=(n:number|null)=>n?"V"+n:"—";
function download(report:Report){
  const lines=[["物料编码","物料","规格","类型","柜型与门向","规则版本","模型版本","模型可用","关联原图数","记录号","人工记录","计算结果","说明","试装宽×高×深 mm","清单用量","定位实例","试装差异","样板对图","配合特征"]];
  for(const r of report.rows)for(const s of r.samples.length?r.samples:[undefined]){
    lines.push([r.code,r.name,r.spec,unit(r),title(r),version(r.edition),version(r.model),r.basis.mesh?"是":"否",String(r.basis.drawings),
      String(r.revision),r.review,r.status,r.notes.join(" · "),s?measure(s.dims):"",String(s?.qty??""),
      s?.instances.map(position).join(" | ")??"",s?.issues.join(" · ")??"",s?.drawingMatch===undefined?"":s.drawingMatch?"一致":"不符",s?geometry(s):""]);
  }
  const cell=(v:string)=>'"'+String(v??"").replace(/^[\s]*[=+@-]/,"'$&").replaceAll('"','""')+'"';
  const file=new Blob(["\ufeff"+lines.map(line=>line.map(cell).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"});
  const url=URL.createObjectURL(file),a=document.createElement("a");a.href=url;a.download="装配规则复核.csv";a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function Details({row:r,jump,disabled}:{row:Entry;disabled:boolean;jump?:(v:Entry)=>void}){
  const basis=r.basis;
  return <aside className="ma-detail" aria-label="复核明细">
    <div className="ma-scroll" key={keyOf(r)}>
      <div className="ma-caption"><b>{title(r)}</b><span>{unit(r)}</span></div>
      <h3>{r.name}</h3><small>{r.code}　{r.spec}</small>
      <dl>{[["装配规则",version(r.edition)],["人工记录",r.review||"—"],["三维模型",basis.mesh?version(r.model):"未建模"],
        ["试装结果",r.status],["配合依据",proof(r)],
        ["关联原图",basis.drawings?basis.drawings+" 张":"无"]].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {r.notes.map(v=><p className="ma-note" key={v}>{v}</p>)}
      {!!r.samples.length&&<div className="ma-caption"><strong>规格与定位</strong><small>宽 × 高 × 深 · mm</small></div>}
      {[...r.samples].sort((a,b)=>Number(!!b.issues.length)-Number(!!a.issues.length)).map((s,i)=><article className="ma-sample" key={i} data-problem={!!s.issues.length}>
        <header>{s.issues.length?<TriangleAlert/>:<Check/>}<strong>{measure(s.dims)}</strong>
          <small>{s.qty!==null?"定位 "+s.instances.length+" / "+s.qty:"未生成"}</small></header>
        {s.issues.map(text=><p key={text}>{text}</p>)}
        {s.drawingMatch===true&&<small>原规格尺寸与总装图一致</small>}
        {s.instances.map((a,k)=>{
          const g=s.geometry?.find(v=>v.index===a.index);
          return g?.items.length?<details key={k} className="ma-interface">
            <summary>{position(a)}<em>{g.state}</em></summary>
            {g.items.map((v,j)=><div key={j} data-issue={v.state==="配合异常"}><span>{v.label} · {v.state}</span><small>{v.reading}</small></div>)}
          </details>:<small key={k}>{position(a)}</small>;
        })}
      </article>)}
    </div>
    {jump&&<div className="ma-open"><Button size="sm" disabled={disabled} onClick={()=>jump(r)}>{r.route!==r.id?"查看总成":"查看规则"}<ArrowRight/></Button></div>}
  </aside>;
}
export function LibraryAudit({subjects,back,visit,hidden}:{subjects:Subject[];back:()=>void;visit:(key:string,dims?:Dims)=>void;hidden:boolean}){
  const [snapshot,set]=useState<Report>(),[problem,fail]=useState(""),[pending,wait]=useState(true);
  const [serial,retry]=useState(0),[filter,choose]=useState("all"),[scope,scopeOf]=useState("all");
  const [q,query]=useState(""),[current,select]=useState("");
  const scroll=useRef<HTMLDivElement>(null);
  const stamp=useMemo(()=>JSON.stringify(subjects.map(s=>[s.key,s.item.name,s.item.specification,s.item.managementVersion,s.entry.stamp,s.entry.revision])),[subjects]);
  const loaded=useRef("");
  const returning=useRef(false);
  useEffect(()=>{
    if(hidden){returning.current=true;return;}
    if(!pending&&returning.current){
      const row=scroll.current?.querySelector<HTMLButtonElement>("[aria-pressed=true]");
      row?.focus({preventScroll:true});
      row?.scrollIntoView({block:"nearest"});
      returning.current=false;
    }
  },[hidden,pending]);
  useEffect(()=>{
    if(hidden||loaded.current===stamp&&snapshot)return;
    const request=new AbortController();
    wait(true);fail("");
    materialRequest<Report>("mount-trial",{operation:"libraryAudit",admittedOnly:true},request.signal)
      .then(r=>{if(!request.signal.aborted){loaded.current=stamp;set(r);}})
      .catch(e=>{if(!request.signal.aborted)fail(errorText(e));})
      .finally(()=>{if(!request.signal.aborted)wait(false);});
    return ()=>request.abort();
  },[serial,stamp,hidden]);
  const rows=useMemo(()=>(snapshot?.rows??[]).filter(r=>(scope==="all"||scope===r.scope)&&
    [r.code,r.name,r.spec,r.status,r.review,title(r),proof(r),...r.notes,...faults(r),...r.samples.map(geometry)].join(" ").toLowerCase().includes(q.toLowerCase().trim()))
    .sort((a,b)=>order.indexOf(group(a))-order.indexOf(group(b))||a.name.localeCompare(b.name,"zh-CN",{numeric:true})||a.scope.localeCompare(b.scope)),
    [q,scope,snapshot]);
  const view=filter==="all"?rows:rows.filter(r=>group(r)===filter);
  const picked=view.find(r=>keyOf(r)===current)??view[0];
  useEffect(()=>{scroll.current?.scrollTo(0,0);},[q,scope,filter]);
  const direct=picked?.route&&subjects.find(v=>v.item.id===picked.route&&v.scope===picked.scope);
  const reload=()=>{loaded.current="";retry(n=>n+1);};
  return <section className="md-library ma-audit" aria-label="全库复核" hidden={hidden}>
    <header className="ma-head"><Button size="sm" variant="ghost" autoFocus onClick={back}><ArrowLeft/>返回清单</Button>
      <strong>全库复核</strong>
      {snapshot&&<small>{snapshot.materials} 项物料　·　{snapshot.cases} 个试装组合　·　{snapshot.samples} 个样本</small>}
      <span className="mr-spacer"/>
      <Button size="sm" variant="ghost" disabled={pending} onClick={reload}>{pending?<span aria-hidden className="mr-spin"/>:<RefreshCw/>}重新复核</Button>
      <Button size="sm" variant="secondary" disabled={!snapshot||pending||!!problem} onClick={()=>snapshot&&download(snapshot)}><Download/>导出明细</Button></header>
    {!snapshot&&problem?<div className="mr-message" role="alert">{problem}<Button onClick={reload}>重试</Button></div>:
      !snapshot?<div className="mr-message" role="status"><span className="mr-spin"/>正在按柜型与门向试装…</div>:<>
      <div className="ma-filters">
        <div><Segments label="复核结果" value={filter} onValueChange={v=>{choose(v);select("");}}
          options={tabs.map(([value,name])=>({value,label:name+" "+(value==="all"?rows:rows.filter(r=>group(r)===value)).length}))}/></div>
        <div className="ma-find">
          <Select value={scope} hideLabel label="柜型与门向" className="pr-select" popupClassName="arc-workbench-theme pr-options"
            options={[{value:"all",label:"全部柜型"},...Object.entries(labels).filter(([k])=>k!=="reference").map(([value,label])=>({value,label}))]} onValueChange={v=>{scopeOf(v);select("");}}/>
          <label className="pr-search"><Search/><input aria-label="搜索复核结果" type="search" value={q} onChange={e=>{query(e.target.value);select("");}} placeholder="名称、编码或差异"/></label></div>
      </div>
      <div className="ma-columns" aria-busy={pending}>
        <div className="ma-list" ref={scroll} aria-label="复核组合">
          <div className="ma-row ma-label"><span>物料与差异</span><span>柜型与门向</span><span>规则</span><span>试装结果</span><span/></div>
          {view.map(r=><button type="button" key={keyOf(r)} className="ma-row" aria-pressed={picked===r} onClick={()=>select(keyOf(r))}
            onKeyDown={e=>{if(e.key!=="ArrowDown"&&e.key!=="ArrowUp")return;
              const el=e.key==="ArrowDown"?e.currentTarget.nextElementSibling:e.currentTarget.previousElementSibling;
              if(el instanceof HTMLButtonElement){e.preventDefault();el.focus();el.click();}
            }}>
            <span title={[r.name,r.spec,r.code].join(" · ")}><b>{r.name}{faults(r).length>0&&r.spec&&<i>{r.spec}</i>}</b><small>{faults(r)[0]||[r.code,r.spec].filter(Boolean).join("　")}</small></span>
            <span>{title(r)}</span><span>{version(r.edition)}</span>
            <span><em data-group={group(r)}>{r.status}</em></span><ChevronRight/>
          </button>)}
          {!view.length&&<div className="mr-message"><ClipboardList/>没有匹配的组合<Button size="sm" variant="secondary" onClick={()=>{query("");scopeOf("all");choose("all");}}>清空筛选</Button></div>}
        </div>
        {picked&&<Details row={picked} disabled={pending||!!problem} jump={direct?()=>visit(direct.key,direct.ready&&!direct.tryScope&&picked.id===picked.route?
          (picked.samples.find(sample=>sample.issues.length)??picked.samples[0])?.dims:undefined):undefined}/>}
      </div>
      <footer className="ma-foot" role="status">{pending?"正在复核…":problem?<span role="alert">已保留上次结果 · {problem}</span>:<><span>当前 {new Set(view.map(r=>r.id)).size} 项物料 · {view.length} 条记录</span><small>按柜型与门向分别统计，试装结果独立于人工确认</small></>}</footer>
    </>}
  </section>;
}
