import {useEffect,useState} from "react";
import {Check, Move, PanelTop, PanelsTopLeft} from "lucide-react";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import {CabinetBar} from "./fitting-controls";
import {FittingStage} from "./fitting-stage";
import {useAssemblyMeshes} from "./fitting-data";
import {planAssembly} from "./assembly-layout";
import {FixControls,dragMount} from "./fixing-controls";
import {defaultFixing,eyeCode,plateCode,wallCodes,type Fixing,type Family} from "./fixing-layout";
import {materialRequest,assetUrl,type PriceRecord} from "./price-library-api";
import type {FixView} from "./fixing-geometry";
import type {Spec} from "./fitting-layout";
import type {Sheet,Step} from "./bom-data";

export function FixingStudio({initial,start,records,close}:{
  initial:Spec; start?:PriceRecord;records:PriceRecord[];close:()=>void;
}) {
  const lift=start?.code===eyeCode||start?.code===plateCode;
  const [spec,setSpec]=useState<Spec>({...initial,height:Math.max(initial.height,1000),
    ...(lift&&initial.model!=="AE-101"?{model:"AE-101",width:600}:{})});
  const [active,select]=useState<Family>(lift?"ring":"wall");
  const [variant,choose]=useState(Math.max(0,wallCodes.indexOf(start?.code??"")));
  const [point,index]=useState(0);
  const [includeLift,include]=useState(lift);
  const [plate,focusPlate]=useState(start?.code===plateCode);
  const [view,setView]=useState<FixView>(plate?"split":"whole");
  const [sheet,setSheet]=useState<Sheet>();
  const [draft,update]=useState<{settings:Fixing; revision:number}>();
  const [busy,setBusy]=useState(true);
  const [saving,saveBusy]=useState(false);
  const [notice,say]=useState("");
  const [error,fail]=useState("");
  const [retry,reloadSheet]=useState(0);
  const walls=wallCodes.map(code=>records.find(m=>m.code===code&&m.modelCode===code));
  const wall=walls[variant];
  const stainless=start?.specification==="不锈钢配置";
  const eye=records.find(m=>m.code===eyeCode&&m.specification===(stainless?"不锈钢配置":"普钢配置"));
  const extra=spec.model==="AE-101"&&spec.height<1000&&includeLift;
  useEffect(()=>{
    const controller=new AbortController();
    setBusy(true);fail("");
    const timer=setTimeout(async()=>{
      try{
        if(!wall)throw new Error("柜型缺少壁挂件模型");
        const steps:Step[]=[{type:"add",id:wall.id}];
        if(extra&&eye)steps.push({type:"add",id:eye.id,qty:2});
        const data=await materialRequest<Sheet>("bom",{document:crypto.randomUUID(),revision:0,steps,units:1,
          spec:{model:spec.model,hinge:spec.hinge,door:spec.model==="AE-101"?"single":"double",
            width:spec.width,height:spec.height,depth:spec.depth,thickness:spec.gauge||1.5,
            baseHeight:0,material:stainless?"stainless":"steel"}},controller.signal);
        if(controller.signal.aborted)return;
        if(!data.linkage||!data.fixingPlan)throw new Error("请检查当前柜型的安装件与规则");
        setSheet(data);setBusy(false);
      }catch(e){if(!controller.signal.aborted)fail(e instanceof Error?e.message:"读取失败");}
    },90);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[spec,wall,extra,eye,stainless,retry]);
  const current=draft?.settings??sheet?.fixingPlan?.settings??defaultFixing;
  const plan=sheet?.linkage?planAssembly(sheet,records,[],false,undefined,{...sheet.linkage.settings,fixing:current}):undefined;
  const mounts=plan?.mounts.filter(m=>m.fix)??[];
  const {assets,errors,reload}=useAssemblyMeshes(mounts);
  const selected=mounts.find(m=>m.fix!.kind===active&&m.index===point&&(m.hardware==="plate")===(active==="ring"&&plate))??
    mounts.find(m=>m.fix!.kind===active);
  const problem=mounts.find(m=>m.issue)?.issue||plan?.checks.find(c=>[...wallCodes,eyeCode,plateCode].includes(c.row.code))?.reason;
  const meshError=Object.values(errors)[0];
  const leave=()=>!draft||window.confirm("放弃本次调整的安装尺寸？");
  const back=()=>{if(!saving&&leave())close();};
  function change(next:Spec){
    if(saving)return;
    if(spec.model!==next.model){
      if(!leave())return;
      update(undefined);setSheet(undefined);select("wall");include(false);index(0);setView("whole");
      next={...next,height:spec.height};
    }
    setSpec(next);say("");
  }
  function switchTo(kind:Family){
    if(kind===active||kind==="ring"&&spec.model==="AE-202")return;
    if(kind==="ring")include(true);
    focusPlate(false);select(kind);index(0);setView("whole");say("");
  }
  function pick(id:string){
    const m=mounts.find(m=>m.id===id);
    if(m?.fix){
      switchTo(m.fix.kind);index(m.index);
      if(m.hardware==="plate"){focusPlate(true);setView("split");}
      if(m.hardware==="ring"&&view!=="split")focusPlate(false);
    }
  }
  function edit(settings:Fixing){
    if(!sheet?.linkage||saving||busy)return;
    update({settings,revision:draft?.revision??sheet.linkage.revision});fail("");say("");
  }
  async function save(){
    if(!draft||busy||saving||!sheet?.linkage||problem||!selected)return;
    if(!window.confirm("保存 "+spec.model+" 安装尺寸？仅影响以后生成的清单，试装选件不会变成标配。"))return;
    saveBusy(true);fail("");
    try{
      const result=await materialRequest<{revision:number}>("linkage",{action:"linkage",model:spec.model,
        revision:draft.revision,settings:{...sheet.linkage.settings,fixing:current}});
      update(undefined);say("已保存 "+spec.model+" 默认尺寸 · V"+result.revision);
      reloadSheet(v=>v+1);window.dispatchEvent(new Event("nodo-materials-changed"));
    }catch(e){fail(e instanceof Error?e.message:"保存失败");}
    finally{saveBusy(false);}
  }
  return <Dialog open onOpenChange={v=>{if(!v)back();}}>
    <DialogContent className="arc-workbench-theme fit-dialog" title="壁挂与吊装" closeLabel="返回安装规则">
      <div className="fit-layout fix-layout">
        <section className="fit-main">
          <CabinetBar spec={spec} update={change}/>
          <div className="fit-work" inert={busy||saving}>
            {selected&&plan&&<FittingStage spec={plan.spec} mounts={mounts} selected={selected} assets={assets}
              fixView={view} viewFix={setView} select={pick} onFix={dragMount(plan.spec,current,edit)}
              onFace={face=>{if(face==="top"||face==="back")switchTo(face==="top"?"ring":"wall");}}
              open={false} setOpen={()=>{}} compact automatic/>}
            {!error&&(busy||selected&&!assets[selected.material.id]&&!meshError)&&<div className="fit-wait" role="status">正在试装…</div>}
            {selected&&!busy&&<span className="fit-hint"><Move/>拖动{view==="holes"?"孔位":"零件"}定位 · 拖空白旋转</span>}
          </div>
        </section>
        <aside className="fit-side">
          <div className="fit-controls" inert={saving}>
            <div className="fit-switch fix-tabs" role="group" aria-label="选择安装面">
              <button type="button" aria-pressed={active==="wall"} onClick={()=>switchTo("wall")}><PanelsTopLeft/>背板壁挂</button>
              {spec.model==="AE-101"&&<button type="button" aria-pressed={active==="ring"} onClick={()=>switchTo("ring")}><PanelTop/>顶部吊装</button>}
            </div>
            {active==="wall"?<div className="fix-models" role="group" aria-label="壁挂件款式">
              {walls.map((m,i)=><button type="button" key={i} aria-pressed={i===variant} disabled={!m} onClick={()=>{choose(i);say("");}}>
                {m?.imageUrl&&<img src={assetUrl(m.imageUrl)} alt=""/>}
                <span>{i===2?"小壁挂孔件":i?"蝴蝶型 40":"蝴蝶型"}</span></button>)}
            </div>:<div className="fix-kit">
              {mounts.filter(m=>m.index===0&&m.fix?.kind==="ring").map(m=>
                <button key={m.id} type="button" aria-pressed={selected?.hardware===m.hardware}
                  onClick={()=>{focusPlate(m.hardware==="plate");setView(m.hardware==="plate"?"split":"detail");}}>
                  {m.material.imageUrl&&<img src={assetUrl(m.material.imageUrl)} alt=""/>}
                  <span>{m.hardware==="ring"?"M12 吊环":"Φ50 加强板"}</span>× {mounts.filter(v=>v.hardware===m.hardware).length}</button>)}
              <small>{!mounts.some(m=>m.hardware==="plate")?"清单无加强板":extra?"当前高度 · 选配试装":"吊环与加强板同轴移动"}</small>
            </div>}
            {selected?<div inert={busy}><FixControls selected={selected} settings={current} edit={edit}
              mounts={mounts} pick={pick} problem={problem}/></div>:!busy&&<span>当前清单没有可用的安装件</span>}
          </div>
          <div className="fit-actions">
            {error||meshError?<span role="alert" className="fit-warning">{error||meshError}
              <button type="button" onClick={()=>{reload();reloadSheet(v=>v+1);}}>重试</button></span>:
              <span className="fix-note" role="status">{notice||(draft?"尺寸未保存":"试装尺寸 · 仅预览")}</span>}
            <div><button type="button" onClick={back}>返回</button>
              <button type="button" className="fit-primary" disabled={!selected||!draft||busy||saving||!!problem||!!meshError}
                onClick={save}><Check/>{saving?"正在保存…":"保存柜型默认尺寸"}</button></div>
          </div>
        </aside>
      </div>
    </DialogContent>
  </Dialog>;
}
