import {useEffect,useMemo,useRef,useState} from "react";
import {Check,DoorClosed,DoorOpen,RotateCcw,Trash2} from "lucide-react";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import {materialRequest,type PriceRecord} from "./price-library-api";
import {CabinetBar,Switch,Value} from "./fitting-controls";
import {FittingStage} from "./fitting-stage";
import {useAssemblyMeshes} from "./fitting-data";
import {presets,type Mount,type Spec} from "./fitting-layout";
import {defaultFixing,type Fixing} from "./fixing-layout";
import {planAssembly} from "./assembly-layout";
import {checkDoorClearance} from "./lock-clearance";
import {blank,contact} from "./fastening-layout";
import {innerJointConflicts,pairedLift,linkedPost} from "./inner-door-layout";
import {innerTravel} from "./inner-door-geometry";
import {plan as controlPlan} from "./control-layout";
import {offsetOf,postMeshIssue} from "./inner-post-rule";
import {clampFit} from "./inner-post-fit";
import {postRuleOf,type InnerPostRule,inner,innerAvailable,initialInner,innerDirection,positionPost,postDistance,innerMount,partName,previewInner,type InnerConfig,type InnerView} from "./inner-door-layout";
import type {Sheet} from "./bom-data";
import "./inner-door.css";

export type ApplyInner=(config:InnerConfig,remove:boolean)=>Promise<void>;
type Props={initial:Spec;records:PriceRecord[];close:()=>void;start?:PriceRecord;sheet?:Sheet;
  embedded?:InnerPostRule;apply?:ApplyInner;positionOnly?:boolean;current?:Mount;assembly?:Mount[]};
const message=(e:unknown)=>e instanceof Error?e.message:"内门组件暂不可用";
const views:[InnerView["mode"],string][]=[["cabinet","整柜"],["inner","看内门"],["studs","看焊点"]];
const same=(a:InnerConfig,b:InnerConfig)=>a.hand===b.hand&&a.axis===b.axis&&a.pivot===b.pivot&&a.recess===b.recess;

export function InnerDoorStudio(props:Props){
  const [spec,setSpec]=useState<Spec>(()=>props.sheet?props.initial:
    {...presets["AE-101"],hinge:props.initial.hinge,gauge:inner.doorGauge,frameGauge:1.5});
  const [source,setSource]=useState(props.sheet);
  const [error,fail]=useState("");
  const [attempt,retry]=useState(0);
  const {width,height,depth,hinge}=spec;
  useEffect(()=>{
    if(props.sheet)return;
    const ctrl=new AbortController();
    fail("");
    materialRequest<Sheet>("bom",{document:crypto.randomUUID(),revision:0,units:1,steps:[],
      spec:{model:"AE-101",width,height,depth,hinge,door:"single",material:"steel",baseHeight:0,thickness:1.5}
    },ctrl.signal).then(data=>{
      if(!data.linkage)throw new Error("未找到 AE-101 安装规则");
      if(!ctrl.signal.aborted)setSource(data);
    }).catch(e=>{if(!ctrl.signal.aborted)fail(message(e));});
    return ()=>ctrl.abort();
  },[attempt,width,height,depth,hinge]);
  if(!source?.linkage&&props.embedded)return <div role="status" className="fit-warning">{error||"正在读取内门规则…"}
    {error&&<button type="button" onClick={()=>retry(v=>v+1)}>重试</button>}</div>;
  if(!source?.linkage)return <Dialog open onOpenChange={v=>{if(!v)props.close();}}>
    <DialogContent className="arc-workbench-theme" title="内门组件" closeLabel="返回">
      <p role="status">{error||"正在读取安装位置…"}</p>
      {error&&<button type="button" onClick={()=>retry(v=>v+1)}>重试</button>}
    </DialogContent></Dialog>;
  return <Editor {...props} source={source} spec={spec} setSpec={setSpec}
    refreshError={error} retry={()=>retry(v=>v+1)}/>;
}

function Editor({embedded,source,spec,setSpec,records,close,start,sheet,apply,positionOnly,current,assembly,refreshError,retry}:
  Props & {source:Sheet;spec:Spec;setSpec:(s:Spec)=>void;refreshError:string;retry:()=>void}){
  const link=source.linkage!;
  const previous=sheet?.fixingPlan?.innerDoor;
  const fixing:Fixing=source.fixingPlan?.settings??link.settings.fixing??defaultFixing;
  const linked=pairedLift(source);
  const [base,reset]=useState<InnerConfig>(()=>sheet&&!apply&&previous?previous.config:
    initialInner(spec,linked?fixing.innerDoor:previous?.config??fixing.innerDoor,postRuleOf(source)));
  const [cfg,update]=useState(base);
  const [version,setVersion]=useState(link.revision);
  const opener=useRef(document.activeElement);
  const [mode,view]=useState<InnerView["mode"]>(embedded?"studs":"cabinet");
  const [open,outer]=useState(true);
  const [ready,setReady]=useState(false);
  const [angle,turn]=useState(0);
  const [target,select]=useState(current?.inner?.code??start?.code??inner.codes.leaf);
  const [error,fail]=useState(""),[note,say]=useState(""),[busy,pending]=useState(false);
  const editable=!sheet||!!apply,dirty=!same(cfg,base);
  const refreshing=!sheet&&(source.spec.width!==spec.width||source.spec.height!==spec.height||
    source.spec.depth!==spec.depth||source.spec.hinge!==spec.hinge);
  const interior=source.fixingPlan?.interior;
  const outside=useMemo(()=>assembly??(refreshing?[]:planAssembly(source,records,[],false,spec.gauge).mounts),
    [assembly,source,records,spec.gauge,refreshing]);
  const {mounts,parts,plan,travel,trialSpec}=useMemo(()=>{
    const catalog=records.filter(innerAvailable);
    const plan=previous&&(!editable||positionOnly&&!previous.complete)?previous:
      previewInner(spec,linkedPost(cfg,source),catalog,previous,interior,postRuleOf(source));
    const ground=(!sheet||source.structurePlan?.fastening)&&plan.complete
      ?contact(plan,source.structurePlan?.fastening?.config.ground??blank.ground,spec):undefined;
    const parts=plan.fits?plan.parts.flatMap(p=>{
      const m=catalog.find(m=>m.id===p.item);
      return m?[innerMount(p.kind==="leaf"&&ground?{...p,ground}:p,m,records,source.spec.material)]:[];
    }):[];
    const mounts=[...outside.filter(m=>!m.inner).map(m=>({...m})),...parts];
    checkDoorClearance(mounts,spec);
    const core=source.structurePlan,fixture=source.fixingPlan;
    let trial=source,trialSpec=spec;
    if(core?.controls&&fixture&&editable&&plan.complete&&plan.fits){
      trial={...source,fixingPlan:{...fixture,innerDoor:plan}};
      const controls=controlPlan(spec,core.controls.config,trial,[],mounts);
      const structure={...core,controls};
      trial={...trial,structurePlan:structure};
      trialSpec={...spec,structure};
    }
    return {plan,mounts,parts,trialSpec,travel:innerTravel(trialSpec,plan,interior,ground,trial)};
  },[spec,cfg,records,outside,interior,editable,positionOnly,previous,source,sheet]);
  const {assets,errors,reload}=useAssemblyMeshes(mounts);
  const missing=plan.fits&&parts.length!==plan.parts.length;
  const loading=refreshing&&!refreshError||mounts.some(m=>!assets[m.material.id]&&!errors[m.material.id]);
  const loadError=Object.values(errors)[0];
  const visible=parts.filter(m=>mode!=="studs"||m.inner?.kind!=="leaf");
  const selected=visible.find(m=>m.material.code===target)??visible[0];
  const r=plan.postRule;
  const post=plan.parts.find(p=>p.clamp),fit=post&&clampFit(post);
  const check=embedded&&(!postRuleOf(source)||r?.revision!==embedded.revision)?"请重新读取内门立柱规则。":"";
  const modelIssue=useMemo(()=>!loading&&!missing&&plan.fits?postMeshIssue(plan,assets):"",[loading,missing,plan,assets]);
  const issue=check||(editable&&r?.excludeStay&&source.structurePlan?.controls?.config.leaves.some(l=>l.stop)?"请先移除门限位器，再选配内门":"")||plan.issues[0]||modelIssue||(missing?"请核对内门组件的模型版次":parts.find(m=>m.issue)?.issue);
  const blocked=!!issue||!!refreshError||!!loadError||loading||busy;
  const allowTurn=mode!=="studs"&&!blocked&&(mode==="inner"||open&&ready)&&travel.limit>0;
  const frame=useRef(0);
  function stop(){cancelAnimationFrame(frame.current);}
  useEffect(()=>stop,[]);
  useEffect(()=>{if(!allowTurn){stop();turn(0);}},[allowTurn]);
  function scrub(value:number){stop();turn(value);}
  function toggle(){
    stop();
    const end=angle?0:travel.limit;
    if(matchMedia("(prefers-reduced-motion: reduce)").matches){turn(end);return;}
    const start=performance.now(),duration=240+Math.abs(end-angle)*4;
    function tick(time:number){
      const t=Math.min(1,Math.max(0,(time-start)/duration));
      turn(Math.round(angle+(end-angle)*t*t*(3-2*t)));
      if(t<1)frame.current=requestAnimationFrame(tick);
    }
    frame.current=requestAnimationFrame(tick);
  }
  function edit(patch:Partial<InnerConfig>){
    scrub(0);fail("");say("");update({...cfg,...patch});
  }
  const back=()=>{if(!busy&&(!dirty||window.confirm("放弃这次内门调整？")))close();};
  const add=!!sheet&&!positionOnly&&!previous?.complete;
  async function save(remove=false){
    if(embedded||busy||!editable||(!remove&&(blocked||!!travel.warning||!dirty&&!add)))return;
    if(remove&&!window.confirm("移除本清单的内门板、两款立柱及配套件？"))return;
    if(!sheet&&!window.confirm("保存 AE-101 内门的立柱距离和轴位？不会更改标配、板厚或价格。"))return;
    if(!remove&&add&&previous&&!window.confirm("按每台一块内门板、两款立柱各一根补齐并统一用量？"))return;
    pending(true);fail("");
    try{
      if(apply){await apply(cfg,remove);close();return;}
      const res=await materialRequest<{revision:number}>("linkage",{action:"linkage",model:"AE-101",
        revision:version,settings:{...link.settings,fixing:{...fixing,innerDoor:cfg}}});
      setVersion(res.revision);reset(cfg);say("已保存默认位置 · V"+res.revision);
      window.dispatchEvent(new Event("nodo-materials-changed"));
    }catch(e){fail(message(e));}finally{pending(false);}
  }
  const warning=error||refreshError||loadError||issue||travel.warning||innerJointConflicts(plan).join("，");
  const actual=allowTurn?Math.min(angle,travel.limit):0;
  const depthMax=Math.max(24,Math.floor(spec.depth-inner.postDepth-27.5)-inner.fold-(r?.gap??inner.gap));
  const body=<div className="fit-layout inner-layout">
        <section className="fit-main" inert={busy}>
          <CabinetBar spec={spec} single update={sheet?undefined:s=>{edit({hand:s.hinge});setSpec(s);}}/>
          <div className="fit-work">
            <FittingStage spec={trialSpec} mounts={mounts} assets={assets} selected={selected} compact automatic
              open={open} setOpen={outer} onOuterReady={setReady}
              innerView={{mode,angle:actual,pivot:plan.pivot}}
              select={id=>{const m=parts.find(m=>m.id===id);if(m)select(m.material.code);}}/>
            <Switch items={views} label="内门视图" active={mode} pick={v=>{scrub(0);view(v);}}/>
            {loading&&<div className="fit-wait" role="status">正在装配…</div>}
            {!plan.fits&&<span className="inner-space" role="status">空间不足，已暂停内门试装</span>}
          </div>
          <div className="inner-play">
            {mode==="studs"?<span>种焊螺钉 M6×16 · 6 件</span>:<>
              {mode==="cabinet"&&<button type="button" disabled={!!actual} onClick={()=>{scrub(0);outer(!open);}}>
                {open?<DoorClosed/>:<DoorOpen/>}{open?"关外门":"开外门"}</button>}
              <button type="button" disabled={!allowTurn} onClick={toggle}>
                {actual?<DoorClosed/>:<DoorOpen/>}{actual?"关内门":"开内门"}</button>
              <input type="range" aria-label="内门开度" disabled={!allowTurn} value={actual} min="0" max={travel.limit}
                onChange={e=>scrub(+e.target.value)}/><output>{actual}°</output>
            </>}
            <small>{mode==="studs"?"两侧各 3 个焊点 · 柜板不开孔":mode==="inner"?"金色虚线为转轴 · 拖动旋转":"拖动旋转 · 滚轮缩放"}</small>
          </div>
        </section>
        <aside className="fit-side">
          <div className="fit-controls">
            <div className="inner-head"><strong>内门与立柱</strong>
              {editable&&dirty&&<button type="button" disabled={busy} onClick={()=>edit(base)}><RotateCcw/>还原</button>}</div>
            <div className="inner-parts">
              {parts.map(m=><button type="button" key={m.id} aria-pressed={m===selected}
                onClick={()=>{select(m.material.code);if(m.inner!.kind==="leaf"&&mode==="studs")view("inner");}}>
                <span>{partName(m.inner!)}</span><small>{m.inner!.kind==="leaf"?plan.width+" × "+plan.height:plan.height+" mm"}</small>
              </button>)}
            </div>
            {r&&<div className="inner-rule" role="status">
              <div><strong>焊点距柜前 {Number((plan.config.recess+offsetOf(r)).toFixed(2))} mm</strong><span>试装待核</span></div>
              <small>转轴距柜前 {plan.pivot[1]} mm · 距门侧边 {cfg.axis} mm</small>
              {r.joint&&<small>{r.joint.pending.join("、")}待核</small>}
              <small>内门 {plan.config.recess} + 折边 {r.fold} + 间隙 {r.gap} + 孔位 {r.slotDepth}</small>
              <small>距柜底 {r.edge+r.postEnd} / {spec.height/2} / {spec.height-r.edge-r.postEnd} mm</small>
              {post?.clamp&&fit&&<details><summary>M6 锁紧空间 · 试装待核</summary>
                <small>焊钉根部 Ø{post.clamp.root} · 单侧余 {fit.root} mm</small>
                <small>法兰 Ø{post.clamp.flange} · 侧隙 {fit.flange} mm</small>
                <small>套筒 Ø{post.clamp.socket} · 侧隙 {fit.socket} mm</small>
                <small>名义外露 {fit.projection} mm · 焊后啮合待核</small>
                <small>先紧固立柱，再装铰链</small>
              </details>}
              <details><summary>立柱宽度 · 03 为 {r.joint?.postWidth??r.postWidth} mm，03.01 为 {r.postWidth} mm</summary>
                {r.joint&&<small>铰链孔 {r.joint.slot.join(" × ")} mm，孔距 {r.joint.pitch} mm</small>}
                <small>图号 {r.drawing} · 规则 V{r.revision}。短折边朝门，长折边朝柜内。按展开图长圆孔 {r.slot.join(" × ")} mm 试装，成形图孔心相差 4 mm。</small>
              </details>
            </div>}
            <fieldset disabled={busy||!editable}>
              <legend>内门转轴</legend>
              <label>随外门<b>{innerDirection(cfg.hand)}</b></label>
              {linked?<label>立柱距外门<b>随 TS015 · {postDistance(plan.config,r)} mm</b></label>:<>
              <label>立柱距外门<Value label="立柱距外门外表面" value={postDistance(cfg,r)}
                min={postDistance({...cfg,recess:24},r)} max={postDistance({...cfg,recess:depthMax},r)}
                change={v=>edit(positionPost(cfg,v,r))}/>mm</label>
              <input type="range" aria-label="滑动调整立柱距外门外表面" min={postDistance({...cfg,recess:24},r)}
                max={postDistance({...cfg,recess:depthMax},r)} value={postDistance(cfg,r)} step={0.1}
                onChange={e=>edit(positionPost(cfg,+e.target.value,r))}/></>}
              <details><summary>微调轴位</summary>
                <label>轴距门侧边<Value label="轴距门侧边" min={0} max={30} value={cfg.axis} change={axis=>edit({axis})}/>mm</label>
                <label>轴深偏移<Value label="轴深偏移" min={-15} max={15} value={cfg.pivot} change={pivot=>edit({pivot})}/>mm</label>
                <small>以门面为零，正值向柜内</small>
              </details>
              <div className="inner-info">
                <label>随外门板厚{sheet?<b>{plan.gauge}</b>:<Value label="外门板厚" value={plan.gauge} min={1} max={3}
                  change={gauge=>setSpec({...spec,gauge})}/>}mm</label>
                <small>{plan.parts.find(p=>p.kind==="leaf")?.cuts?.length? "按板面开孔":"默认无孔板"} · 立柱厚 2 mm</small>
              </div>
            </fieldset>
            {apply&&!positionOnly&&previous&&<button type="button" className="inner-drop" disabled={busy} onClick={()=>save(true)}><Trash2/>移除整套</button>}
          </div>
          <div className="fit-actions">
            {warning?<span className="fit-warning" role="alert">{warning}{(loadError||refreshError)&&<button type="button" onClick={refreshError?retry:reload}>重试</button>}</span>:
              <span className="fix-note" role="status">{note||(!editable?"此版本仅查看":"试装尺寸 · 轴位与进深待实物核对")}</span>}
            {!embedded&&<div><button type="button" disabled={busy} onClick={back}>{dirty?"取消":"返回"}</button>
              {editable&&<button type="button" className="fit-primary" disabled={blocked||!!travel.warning||!dirty&&!add} onClick={()=>save()}>
                <Check/>{busy?"正在应用…":!sheet?"保存默认位置":positionOnly?"应用到工程":add?(previous?"补齐整套":"加入清单"):"应用到清单"}</button>}</div>}
          </div>
        </aside>
      </div>;
  if(embedded)return <div className="stud-library inner-inline">{body}</div>;
  return <Dialog open onOpenChange={v=>{if(!v)back();}}>
    <DialogContent className="arc-workbench-theme fit-dialog" title="内门组件" closeLabel="关闭内门组件"
      onCloseAutoFocus={e=>{
        const button=opener.current;
        if(button instanceof HTMLButtonElement&&button.isConnected){e.preventDefault();button.focus({preventScroll:true});}
      }}>{body}
    </DialogContent>
  </Dialog>;
}
