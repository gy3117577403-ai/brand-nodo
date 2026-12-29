import {useWork} from "./ae-workflow";
import {useCallback,useEffect,useMemo,useRef,useState} from "react";
import {AlertTriangle,ArrowRight,Box,CheckCircle2,ChevronRight,Download,Focus,RotateCcw,ScanLine} from "lucide-react";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import {materialRequest,loadAssemblyPrices,modelKinds,type PriceRecord} from "./price-library-api";
import {CabinetBar,Switch,Value} from "./fitting-controls";
import {outline} from "./cut-audit";
import {FittingStage,type Spotlight} from "./fitting-stage";
import {useAssemblyMeshes} from "./fitting-data";
import {planAssembly,type Plan} from "./assembly-layout";
import {assemblyEntries} from "./assembly-entries";
import {structureItems} from "./assembly-structure";
import {presets,type Spec,type MeshData,type Size} from "./fitting-layout";
import type {Draft,Sheet,Step} from "./bom-data";
import type {CabinetHole} from "./engineering-api";
import {defaultLink,mm} from "./ae-linkage";
import {defaultFixing,initialCount} from "./fixing-layout";
import {coreDefault} from "./structure-layout";
import {cross,crossModel} from "./crossbar-layout";
import {defaultSettings} from "./control-layout";
import {defaults,stock} from "./panel-layout";
import {swing as fullSwing} from "./lock-motion";
import {previewLimit} from "./hinge-layout";
import {inspectCabinet,kinds,assemblyReviewCSV,reviewCSV,type Operation,type Note,type Board,type PriceCheck} from "./cabinet-review";
import {choices,dimensionsOf,samplePose} from "./reference-trial";
import "./cabinet-review.css";

type Props={close:(adjust?:boolean)=>void;initial:Spec;records:PriceRecord[];sheet?:Sheet;plan?:Plan;manual?:CabinetHole[];savedHoles?:CabinetHole[];cabinet?:MeshData;
  avoid?:()=>void;adjust?:(id:string)=>void;toBom?:import("./panel-studio").OpenBom;selectPart?:(id:string)=>void};
type Page="check"|"board"|"sample";
const tabs:[Page,string][]=[["check","整柜检查"],["board","加工点"],["sample","候选试装"]];
const zero:Size=[0,0,0],noManual:CabinetHole[]=[];
const ink={"开孔":"#176da4","种焊":"#a45a18","原图":"#66748a","定位":"#13766c"};
const heading=(q:Operation)=>q.owner+" · "+q.detail;
const coords=(q:Operation)=>mm(q.u)+" × "+mm(q.v);
const trialTitle="AE 联动试装";
function trial(s:Spec,records:PriceRecord[],demo:boolean):Draft{
  const {model,width,height,depth,hinge}=s,dual=model==="AE-202";
  const spec={model,width,height,depth,hinge:dual?"both":hinge,door:dual?"double":"single",material:"steel",thickness:1.5,baseHeight:0};
  const steps:Step[]=[];
  if(demo){
    const panel=records.find(m=>m.code===cross.panel&&crossModel(m));
    if(!panel)throw new Error("未匹配 1U 图纸模型，可切换到标配。");
    const lock={...stock(s,"MS821"),followAssembly:true};
    const qty=initialCount(panel.code,model,height,panel.version);
    const fixing={...defaultFixing,...(panel.version===1?{crossbars:{[cross.panel]:[{lift:0,offset:0,support:32}]}}:{}),
      structure:{...coreDefault,controls:defaultSettings(s,true),panels:{...defaults,lock}}};
    steps.push({type:"add",id:panel.id,qty,spec,units:1,reason:"试装 1U 面板"},
      {type:"linkage",id:model,spec,units:1,settings:{...defaultLink,fixing},panelLock:true,reason:"试装门控与 MS821 锁杆"});
  }
  return {document:crypto.randomUUID(),revision:0,title:demo?trialTitle:"",spec,units:1,steps};
}

function FaceMap({board,points,selected,pick}:{board:Board;points:Operation[];selected?:Operation;pick:(q:Operation)=>void}){
  const w=Math.max(board.width,1),h=Math.max(board.height,1),r=Math.max(w,h)/118;
  const x=selected?.u,y=h-(selected?.v??0);
  return <div className="audit-drawing">
    <svg aria-label={board.name+"加工点示意"} viewBox={[-6*r,-6*r,w+12*r,h+12*r].join(" ")}>
      <rect width={w} height={h} rx={.5*r} fill="#fafdff" stroke="#8ca4b5" strokeWidth={.22*r}/>
      {selected&&<path d={"M0 "+y+" H"+x+" V"+h} stroke="#8ca4b5" strokeDasharray={r+" "+.5*r} strokeWidth={.23*r} fill="none"/>}
      {points.map((q,i)=>{
        const stroke=ink[q.kind],active=q===selected;
        return <g key={i} transform={"translate("+q.u+" "+(h-q.v)+")"} onClick={()=>pick(q)} style={{cursor:"pointer"}}>
          <title>{heading(q)+" · "+coords(q)}</title>
          {q.shape==="circle"?<circle r={Math.max(q.width/2,r*.42)} fill={stroke} strokeWidth={r*.2} stroke={stroke}/>:
          q.shape==="point"?<path d={"M-"+r+" 0 H"+r+" M0 -"+r+" V"+r} stroke={stroke} strokeWidth={.4*r}/>:
          q.shape==="profile"?<polygon points={outline(q).map(p=>[p.x-q.u,q.v-p.y].join(",")).join(" ")}
            fill={stroke} fillOpacity={.18} stroke={stroke} strokeWidth={r*.17}/>:
          <rect x={-q.width/2} y={-q.height/2} width={q.width} height={q.height} rx={q.shape==="slot"?Math.min(q.width,q.height)/2:0}
            fill={stroke} fillOpacity={.12} stroke={stroke} strokeWidth={r*.25}/>}
          <circle r={2*r} fill="transparent" stroke={active?"#d67024":"none"} strokeWidth={r*.4}/>
        </g>;
      })}
      <path d={"M0 "+(h-4*r)+" V"+h+" H"+4*r} fill="none" stroke="#1d716f" strokeWidth={r*.48}/>
    </svg>
    <div>{board.name}　{mm(w)} × {mm(h)} mm　{board.origin}</div>
  </div>;
}

function useReferences(active:boolean){
  const [records,set]=useState<PriceRecord[]>([]),[state,status]=useState("读取中…");
  useEffect(()=>{
    if(!active)return;
    const controller=new AbortController();
    const keys=new Set<string>(choices.flatMap(q=>[q[0],q[2]]));
    Promise.all(modelKinds.map(k=>loadAssemblyPrices(k,controller.signal))).then(data=>{
      if(controller.signal.aborted)return;
      const found=new Map<string,PriceRecord>();
      for(const m of data.flatMap(q=>q.items))if(keys.has(m.code)&&m.version===1&&m.meshUrl&&
        (m.modelCode===m.code||m.modelCode==="AE-PUR-"+m.code))found.set(m.code,m);
      set([...found.values()]);status("");
    }).catch(()=>{if(!controller.signal.aborted)status("请核对模型访问权限");});
    return ()=>controller.abort();
  },[active]);
  return {records,state};
}

export function ReviewStudio(props:Props){
  const {close,sheet:source,initial,records,toBom}=props;
  const [s,resize]=useState(()=>source?initial:{...presets[initial.model],hinge:initial.hinge,width:initial.width,height:initial.height,depth:initial.depth});
  const [example,show]=useState(!source);
  const [data,load]=useState<{sheet:Sheet;draft?:Draft} | undefined>(source?{sheet:source}:undefined);
  const [error,fail]=useState(""),[attempt,retry]=useState(0);
  const [draft,transfer]=useState<Draft>();
  const [tab,page]=useState<Page>("check");
  const [picked,pick]=useState(""),[open,door]=useState(true);
  const [layer,filter]=useState("全部"),[face,board]=useState(""),[index,select]=useState<Operation>();
  const [focus,highlight]=useState<Spotlight>();
  const [issue,viewIssue]=useState<Note>();
  const [price,showPrice]=useState<{id:string;ids:string[];focus:number;found?:boolean}>();
  const match=useCallback((found:boolean)=>{
    showPrice(v=>v&&v.id===price?.id&&v.found!==found?{...v,found}:v);
  },[price?.id]);
  const priceGroup=useRef<HTMLDetailsElement>(null);
  function clear(){highlight(undefined);viewIssue(undefined);showPrice(undefined);}
  useEffect(()=>{clear();},[source,data,tab]);
  const [sample,change]=useState(0),[alt,swap]=useState(false),[closeup,zoom]=useState(true);
  const [shift,move]=useState<Size>(zero),[turn,rotate]=useState(0);
  const current=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if(source)return;
    const ctrl=new AbortController();load(undefined);fail("");
    try{
      const preview=trial(s,records,example);
      materialRequest<Sheet>("bom",preview,ctrl.signal).then(sheet=>{
        if(!sheet.structurePlan)throw new Error("该版本缺少基础结构数据");
        if(!ctrl.signal.aborted)load({draft:preview,sheet});
      }).catch(e=>{if(!ctrl.signal.aborted)fail(e.message);});
    }catch(e){fail(e instanceof Error?e.message:"清单预览失败");}
    return ()=>ctrl.abort();
  },[source,s,records,example,attempt]);
  // The saved CAD mesh already contains its cuts. Only the report needs those coordinates.
  const sheet=source??data?.sheet,manual=props.manual??props.savedHoles??noManual;
  const plan=useMemo(()=>props.plan??(sheet?planAssembly(sheet,records):undefined),[props.plan,records,sheet]);
  const report=useMemo(()=>sheet&&plan?inspectCabinet(sheet,plan,manual,props.cabinet):undefined,[sheet,plan,manual,props.cabinet]);
  const spec=plan?.spec??s,mounts=plan?.mounts??[];
  const {assets,errors,reload}=useAssemblyMeshes(mounts);
  const refs=useReferences(tab==="sample");
  const row=choices[sample];
  const paired=useMemo(()=>refs.records.filter(m=>m.code===row[0]||m.code===row[2]).map(material=>({material})),[refs.records,row]);
  const files=useAssemblyMeshes(paired);
  const record=(code:string)=>paired.find(p=>p.material.code===code)?.material;
  const model=(code:string)=>files.assets[record(code)?.id??""];
  const code=row[alt?2:0],mesh=model(code);
  const ghost=tab==="sample"&&mesh&&sheet?samplePose(sample,alt,mesh,spec,sheet,shift,turn,closeup):undefined;
  const all=report?.rows??[];
  const machining=all.filter(q=>q.kind==="开孔"||q.kind==="种焊");
  const layers=layer==="全部"?all:layer==="只看加工"?machining:all.filter(q=>q.kind===layer);
  const boards=[...new Set(layers.map(q=>q.face))],key=boards.includes(face)?face:boards[0];
  const points=layers.filter(q=>q.face===key),selected=index&&points.includes(index)?index:points[0];
  const warnings=Object.entries(errors).map(([id,v])=>({level:"缺项" as const,text:(mounts.find(m=>m.material.id===id)?.material.name??id)+" · "+v}));
  const flow=useWork();
  const findings=flow?.issues.filter(p=>p.finding)??[];
  const accepted=findings.filter(q=>q.finding?.ignored);
  const pending=findings.filter(q=>!q.finding?.ignored);
  const notes:Note[]=(report?.notes??[]).filter(n=>n.level==="干涉"&&(!flow||flow.issues.some(p=>
    !p.fit?.decision&&!p.finding?.ignored&&(n.fit?p.fit?.key===n.fit.key:p.title===n.text))));
  const conflicts=flow?.issues.filter(p=>p.fit)??[];
  const handled=conflicts.filter(p=>p.fit?.decision);
  const resolved=(n:Note)=>!!n.fit&&handled.some(p=>p.fit?.key===n.fit?.key);
  const items=notes;
  const active=price?.ids[0]??picked;
  const selectedMount=mounts.find(m=>m.id===active);
  const loading=mounts.some(m=>!assets[m.material.id]&&!errors[m.material.id]);
  const hit=notes.filter(q=>q.level==="干涉"&&!resolved(q)).length;
  const reset=()=>{rotate(0);move(zero);};
  function locate(q:Operation){
    select(q);
    requestAnimationFrame(()=>current.current?.scrollIntoView({block:"nearest"}));
  }
  const unresolved=!!pending.length||!!warnings.length;
  const targetOf=(n:Note)=>n.target??(
    /行程开关|开关触点/.test(n.text)?"sensor":/限位|门销/.test(n.text)?"stop":/提升/.test(n.text)?"lift":
    /照明|灯架|短灯|灯支架/.test(n.text)?"light":/进线|底盖|凸台/.test(n.text)?"entry":/通风|滤网|风机/.test(n.text)?"vent":
    /资料盒/.test(n.text)?mounts.find(m=>m.profile==="box")?.id:/内门/.test(n.text)?mounts.find(m=>m.inner?.kind==="leaf")?.id:
    /门锁|锁杆|锁轴/.test(n.text)?mounts.find(m=>m.profile==="lock")?.id:undefined);
  function chooseIssue(n:Note){
    showPrice(undefined);
    const row=n.fit&&conflicts.find(q=>q.fit?.key===n.fit?.key);
    if(row&&flow){close(true);flow.visit(row);return;}
    if(n.face){page("board");filter("全部");board(n.face);select(all.find(r=>r.face===n.face&&r.id===n.point));}
    else {
      const key=targetOf(n);
      if(!key)return;
      pick(mounts.some(m=>m.id===key)?key:"");viewIssue(n);door(false);
      highlight({key,other:n.contact?.other,contact:n.contact});
    }
  }
  function locatePrice(line:PriceCheck){
    clear();pick("");
    if(!sheet||line.id===price?.id)return;
    const {row,target}=line;
    let ids=target?[target]:[];
    if(row&&!row.depth){
      if(row.assemblyRole){
        const {entries}=assemblyEntries({sheet,spec,mounts,structure:structureItems(sheet,mounts),issue:()=>undefined});
        ids=entries.filter(e=>e.roleItem?.id===row.id).map(e=>e.target);
      }else ids=mounts.filter(m=>m.material.id===row.id).map(m=>m.id);
    }
    showPrice({id:line.id,ids,focus:(price?.focus??0)+1});
  }
  useEffect(()=>{
    const q=flow?.next;if(!q||q.go!=="audit")return;
    if(priceGroup.current&&report?.pricing.some(g=>g.label==="待核价"&&g.title===q.title)){
      priceGroup.current.open=true;
      priceGroup.current.querySelector("summary")?.focus();
    }
    const item=notes.find(n=>n.text===q.title);
    if(item)chooseIssue(item);
    flow?.ready();
  },[flow?.next,report]);
  function download(assembly=false){
    if(!report)return;
    const link=document.createElement("a");
    link.href=URL.createObjectURL(new Blob([assembly?assemblyReviewCSV(spec,conflicts):reviewCSV(report,spec,findings)],{type:"text/csv;charset=utf-8"}));
    link.download=[spec.model,spec.width,spec.height,spec.depth,assembly?"装配复核.csv":"加工点复核.csv"].join("-");
    link.click();setTimeout(()=>URL.revokeObjectURL(link.href),3000);
  }
  if(draft&&toBom)return toBom(draft,()=>transfer(undefined));
  return <Dialog open onOpenChange={v=>{if(!v)close();}}>
    <DialogContent className="arc-workbench-theme fit-dialog" title="整柜检查" closeLabel="关闭整柜检查">
      <div className="fit-layout audit-layout">
        <section className="fit-main">
          <CabinetBar spec={source?spec:s} update={source?undefined:q=>{resize(q);pick("");select(undefined);}}/>
          <div className="fit-work">
            {!report||!sheet?<div className="audit-center" role="status">{error||"正在匹配清单和模型…"}
              {error&&<button type="button" onClick={()=>retry(n=>n+1)}>重试</button>}</div>:
              tab==="board"?(report.faces[key]?<FaceMap board={report.faces[key]} points={points} selected={selected} pick={locate}/>:<div className="audit-center">本柜没有这类加工点</div>):
              <FittingStage spec={spec} assets={assets} mounts={mounts} cabinet={props.cabinet} linked automatic compact
                open={tab==="sample"?sample>=3:open} setOpen={door} hideDoorButton manualHoles={props.cabinet?props.manual:manual}
                spotlight={tab==="check"?focus:undefined}
                inspection={tab==="check"&&price?.ids.length?{ids:price.ids,focus:price.focus,through:true,isolate:false,
                  locate:()=>showPrice(v=>v&&{...v,focus:v.focus+1})}:undefined}
                onInspectionMatch={price?.ids.length?match:undefined}
                selected={tab==="check"?selectedMount:undefined} select={id=>{clear();pick(id);}} sample={ghost} linkage={sheet.linkage?.settings}/>}
          </div>
          <div className="audit-bar">
            {tab==="check"?<>
              {focus?<button type="button" onClick={()=>{clear();pick("");door(true);}}><Focus/>查看整柜</button>:
              <button type="button" onClick={()=>door(!open)}>{open?"关闭柜门":"打开柜门"}</button>}
              <span title={issue?.text}>{loading?"正在加载模型…":issue?.text||selectedMount?.material.name||"拖动旋转 · 滚轮缩放"}</span>
              {focus&&props.adjust?<button type="button" onClick={()=>{props.adjust!(focus.key);close(true);}}>手动调整<ArrowRight/></button>:selectedMount&&props.selectPart&&<button type="button" onClick={()=>{props.selectPart!(active);close(true);}}>回到该零件 <ArrowRight/></button>}
            </>:tab==="board"?<>{selected&&<span>{selected.id}　{coords(selected)} mm</span>}
              <button type="button" disabled={!all.length} onClick={()=>download()}><Download/>导出全部 CSV</button></>:
              <><button type="button" onClick={()=>zoom(!closeup)}><Focus/>{closeup?"查看整柜":"查看局部"}</button><span>橙色为静态试装 · 不参与整柜检查</span></>}
          </div>
        </section>
        <aside className="fit-side">
          <Switch label="检查视图" items={tabs} active={tab} pick={v=>{page(v);if(v!=="sample"){reset();swap(false);}}}/>
          <div className="fit-controls" key={tab}>
            {!source&&tab==="check"&&<Switch label="试装清单" items={[["demo","联动示例"],["standard","当前标配"]]}
              active={example?"demo":"standard"} pick={k=>{show(k==="demo");pick("");}}/>}
            {tab==="check"&&report&&<>
              <div className="audit-status" data-warn={!!hit||unresolved} data-risk={!!hit} role="status">
                {hit||unresolved?<AlertTriangle/>:<CheckCircle2/>}<div>
                  <strong>{loading?"正在检查…":hit?"存在干涉 · "+hit+" 项":warnings.length?"模型加载失败":pending.length?"孔位冲突":"未发现阻断问题"}</strong>
                  <small>{spec.model} · {mounts.length} 件库内物料 · {all.filter(q=>q.kind==="开孔").length} 孔 · {all.filter(q=>q.kind==="种焊").length} 焊点</small>
                </div>
              </div>
              {flow&&conflicts.length>0&&<div className="hr-audit">
                <div><strong>装配复核</strong><span>待处理 {conflicts.length-handled.length} · 已忽略 {handled.length}</span></div>
                <button type="button" onClick={()=>{const row=conflicts.find(q=>!q.fit?.decision);close(!!row);if(row)flow.visit(row);else flow.showIgnored();}}>
                  {handled.length===conflicts.length?"查看忽略记录":"定位首个待处理配件"}<ChevronRight size={14}/></button>
                <button type="button" onClick={()=>download(true)}>导出装配复核 CSV<Download size={14}/></button>
              </div>}
              {flow&&findings.length>0&&<div className="hr-audit">
                <div><strong>孔位复核</strong><span>待处理 {pending.length} · 已忽略 {accepted.length}</span></div>
                {pending.slice(0,2).map(q=><button type="button" key={q.finding!.key} onClick={()=>{close();flow.flow.visit(q);}}>
                  {q.title}<ChevronRight size={14}/></button>)}
                <button type="button" onClick={()=>{close();flow.show();}}>查看问题与忽略记录<ChevronRight size={14}/></button>
              </div>}
              {!!hit&&<div className="audit-tools">
                {notes.some(q=>q.level==="干涉"&&(q.face||targetOf(q)))&&<button type="button" onClick={()=>{
                  const q=notes.find(n=>n.level==="干涉"&&!resolved(n)&&(n.face||targetOf(n)));if(q)chooseIssue(q);
                }}><Focus/>定位干涉</button>}
                {props.avoid&&<button type="button" onClick={()=>{close();props.avoid!();}}>预览避让<ArrowRight/></button>}
              </div>}
              <div className="audit-route">
                <div><span>外门开合</span><b>{report.hit?"有干涉风险":spec.model==="AE-202"?"右 "+mm(report.end.right)+"° · 左 "+mm(report.end.left)+"°":mm(Math.max(report.end.left,report.end.right))+"°"}</b></div>
                {report.swing&&<div><span>内门行程</span><b>{report.swing.limit}°</b></div>}
                <button type="button" onClick={()=>{page("board");filter("只看加工");select(undefined);}}><ScanLine/>只看加工<ChevronRight/></button>
              </div>
              {!!report.travel.length&&<details className="audit-travel">
                <summary>超过 {previewLimit(spec)}° 的检查详情</summary>
                <small>模拟至 {fullSwing}°，仅供参考，不影响装配和出图。</small>
                {report.travel.map(q=><div key={q.text}><span>{q.text}</span><span>约 {q.angle.toFixed(1)}° 起干涉</span></div>)}
              </details>}
              <div className="audit-list">
                {items.map((q,i)=><button key={i} type="button" data-level={resolved(q)?"待核":q.level}
                  aria-pressed={!!issue&&issue.text===q.text} disabled={!q.face&&!targetOf(q)} onClick={()=>chooseIssue(q)}>
                  <i/>{resolved(q)?"已忽略 · ":""}{q.text}{(q.face||targetOf(q))&&<ChevronRight/>}</button>)}
                {!items.length&&<small>暂无干涉</small>}
                {!!warnings.length&&<button type="button" onClick={reload}>重新加载模型</button>}
              </div>
              {report.pricing.map(group=><details key={group.label} className="audit-points"
                ref={group.label==="待核价"?priceGroup:undefined}
                onToggle={e=>{if(!e.currentTarget.open&&group.parts.some(q=>q.id===price?.id))clear();}}>
                <summary>{group.title}</summary>
                {group.parts.map(part=>{
                  const {id,kit,name,basis,source}=part,chosen=price?.id===id;
                  const spec=kit.specification??(kit.length==null?"":kit.length+" mm");
                  return <button type="button" key={id} aria-pressed={chosen} onClick={()=>locatePrice(part)}>
                    <span>{name}{group.label==="配套明细"&&<small>{basis}</small>}
                      {chosen&&<><small>{[source,kit.code,spec].filter(Boolean).join(" · ")}</small>
                        {(!price?.ids.length||price.found===false&&!loading)&&<small>本版无独立三维位置</small>}</>}
                    </span><b>{kit.perUnit} {kit.unit??"套"}</b>
                  </button>;
                })}
              </details>)}
              <small>按装配包络采样，检查解锁、开门、合门和回锁。试装尺寸待实物核对。</small>
            </>}
            {tab==="board"&&report&&<>
              <button type="button" className="audit-only" aria-pressed={layer==="只看加工"}
                onClick={()=>{filter(layer==="只看加工"?"全部":"只看加工");select(undefined);}}><ScanLine/>只看加工 · {machining.length} 处</button>
              <div className="audit-tags">{["全部",...kinds].map(k=>
                <button key={k} type="button" aria-pressed={k===layer} onClick={()=>{filter(k);select(undefined);}}>{k} {k==="全部"?all.length:all.filter(q=>q.kind===k).length}</button>)}</div>
              <label className="audit-select">板件<select aria-label="检查板件" value={key??""} onChange={ev=>{board(ev.target.value);select(undefined);}}>
                {boards.map(id=><option key={id} value={id}>{report.faces[id]?.name??id} · {layers.filter(q=>q.face===id).length} 处</option>)}
              </select></label>
              <small>点选孔位查看坐标 · 蓝色开孔，棕色种焊。仅供核对。</small>
              <div className="audit-points">
                {points.map((q,i)=><button type="button" key={i} aria-pressed={selected===q}
                  ref={selected===q?current:undefined} onClick={()=>select(q)}>
                  <i style={{background:ink[q.kind]}}/>
                  <span>{heading(q)}<small>{q.kind} · {q.state} · {q.id}</small></span><b>{coords(q)}</b>
                </button>)}
              </div>
            </>}
            {tab==="sample"&&<>
              <label className="audit-select">选择候选件<select aria-label="选择候选件" value={sample} onChange={ev=>{
                reset();swap(false);change(+ev.target.value);zoom(true);
              }}>{choices.map((v,i)=><option value={i} key={v[0]}>{v[1]}</option>)}</select></label>
              <div className="audit-refs">{[false,true].map(other=>{
                const id=row[other?2:0],obj=model(id),size=dimensionsOf(obj);
                return <button type="button" key={id} aria-pressed={alt===other} onClick={()=>{reset();swap(other);}}>
                  <span>{other?"对照":"候选"} · {row[other?3:1]}</span><small>{id}</small>
                  <b>{size?size.join(" × ")+" mm":refs.state||(!record(id)||files.errors[record(id)!.id]?"无可用模型":"读取中…")}</b>
                </button>;
              })}</div>
              <div className="ae-size">核对{row[4]}<small>原模型外包尺寸 · 暂以外形中心定位</small></div>
              {mesh&&<fieldset>
                {["左右偏移","前后偏移","上下偏移"].map((label,i)=><label key={i}>{label}
                  <Value label={label} value={shift[i]} min={-2000} max={2000} change={num=>move(shift.map((v,j)=>i===j?num:v) as Size)}/>mm</label>)}
                <div className="audit-bar">
                  <button type="button" onClick={()=>rotate((turn+1)%4)}>转 90°</button>
                  <button type="button" onClick={reset}><RotateCcw/>复位</button>
                </div>
              </fieldset>}
              {!!Object.keys(files.errors).length&&<button type="button" onClick={files.reload}>重试读取</button>}
              <small>仅本次查看，退出即清除。保留柜型、标配、价格和加工方案。</small>
            </>}
          </div>
          <div className="fit-actions"><button type="button" onClick={()=>close()}>返回</button>
            {!source&&toBom&&tab==="check"&&<button type="button" className="fit-primary" disabled={!data?.draft||!!error}
              onClick={()=>transfer(data?.draft)}><Box/>带入 BOM</button>}
          </div>
        </aside>
      </div>
    </DialogContent>
  </Dialog>;
}
