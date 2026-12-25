import {useEffect,useState} from "react";
import {Check, Minus, Move3D} from "lucide-react";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import {CabinetBar} from "./fitting-controls";
import {FittingStage} from "./fitting-stage";
import {useAssemblyMeshes} from "./fitting-data";
import {planAssembly} from "./assembly-layout";
import {eyeCode,defaultFixing,type Fixing} from "./fixing-layout";
import {materialRequest,assetUrl,type PriceRecord} from "./price-library-api";
import type {FixView} from "./fixing-geometry";
import type {Spec} from "./fitting-layout";
import type {Sheet,Step} from "./bom-data";
import type {LinkSettings} from "./ae-linkage";
import {faces as windowFaces,faceNames,facing} from "./window-attachment";
import {defaultOutfit,outfitCodes,outfitKind,outfitNames,type OutfitKind} from "./outfit-layout";
import {OutfitDetails} from "./outfit-controls";

type Roof="weld"|"slope";
type Draft={revision:number;settings:LinkSettings};
export function OutfitStudio({initial,start,records,close}:{
  initial:Spec;start?:PriceRecord;records:PriceRecord[];close:()=>void;
}){
  const first=outfitKind(start?.code??"")??"base";
  const [spec,setSpec]=useState<Spec>({...initial,model:"AE-101",width:first==="weld"?400:first==="base"?500:600,
    height:800,depth:first==="slope"?300:first==="cover"?350:250});
  const [base,setBase]=useState(first==="base"||first==="cover");
  const [roof,setRoof]=useState<Roof|undefined>(first==="slope"||first==="weld"?first:undefined);
  const [faces,setFaces]=useState<string[]>(first==="cover"?["front"]:[]);
  const [active,focus]=useState<{kind:OutfitKind;side?:string}>({kind:first});
  const [view,setView]=useState<FixView>("whole");
  const [sheet,setSheet]=useState<Sheet>();
  const [draft,update]=useState<Draft>();
  const [busy,setBusy]=useState(true);
  const [saving,saveBusy]=useState(false);
  const [notice,say]=useState("");
  const [error,fail]=useState("");
  const [retry,retryLoad]=useState(0);
  const [lift,showLift]=useState(true);
  const item=(key:OutfitKind)=>records.find(m=>m.code===outfitCodes[key]&&m.code===m.modelCode&&m.version===1&&
    m.selectable!==false&&!m.fitting?.revision&&m.targets?.some(t=>["AE-101","AE","*"].includes(t)));
  const eye=records.find(m=>m.code===eyeCode&&m.specification==="普钢配置");
  useEffect(()=>{
    const controller=new AbortController();
    setBusy(true);fail("");
    const timer=setTimeout(async()=>{
      try{
        const steps:Step[]=[];
        const add=(kind:OutfitKind,qty=1)=>{
          const m=item(kind);
          if(!m)throw new Error("请核对"+outfitNames[kind]+"的适用柜型和模型版次");
          steps.push({type:"add",id:m.id,qty});
        };
        if(base)add("base");
        if(base&&faces.length)add("cover",faces.length);
        if(roof)add(roof);
        if(!lift&&eye&&spec.height>=1000)steps.push({type:"remove",id:eye.id});
        if(draft)steps.push({type:"linkage",id:"AE-101",settings:draft.settings});
        const data=await materialRequest<Sheet>("bom",{document:crypto.randomUUID(),revision:0,steps,units:1,
          spec:{model:spec.model,hinge:spec.hinge,door:"single",width:spec.width,height:spec.height,depth:spec.depth,
            thickness:spec.frameGauge||1.5,baseHeight:0,material:"steel"}},controller.signal);
        if(controller.signal.aborted)return;
        if(!data.linkage)throw new Error("请检查当前柜型的安装规则");
        setSheet(data);setBusy(false);
      }catch(e){if(!controller.signal.aborted){fail(e instanceof Error?e.message:"试装失败");setBusy(false);setSheet(undefined);}}
    },80);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[spec,base,roof,faces,draft,records,lift,eye,retry]);
  const plan=sheet&&planAssembly(sheet,records);
  const details=sheet?.fixingPlan?.outfit;
  const weld=details?.parts.find(p=>p.kind==="weld");
  const current:Fixing=draft?.settings.fixing??sheet?.fixingPlan?.settings??sheet?.linkage?.settings.fixing??defaultFixing;
  const mounts=plan?.mounts.filter(m=>m.outfit||m.fix?.kind==="ring")??[];
  const foot=mounts.find(m=>m.hardware==="base"),spin=foot?.editionPose?.[5]??0;
  const installed=mounts.filter(m=>m.outfit?.kind==="cover"&&m.outfit.side).map(m=>m.outfit!.side!);
  const chosen=busy||!base||!sheet?faces:installed;
  const selected=mounts.find(m=>m.hardware===active.kind&&(!active.side||m.outfit?.side===active.side))??mounts.find(m=>m.outfit);
  const {assets,errors,reload}=useAssemblyMeshes(mounts);
  const problem=sheet?.fixingPlan?.issues[0]||plan?.checks.find(c=>outfitKind(c.row.code))?.reason;
  const meshError=Object.values(errors)[0];
  const back=()=>{if(!saving&&(!draft||window.confirm("放弃本次安装尺寸调整？")))close();};
  function select(kind:OutfitKind,side?:string){
    focus({kind,side});setView("whole");say("");
  }
  function pick(id:string){
    const p=mounts.find(m=>m.id===id)?.outfit;
    if(p)focus({kind:p.kind,side:p.side});
  }
  function edit(fixing:Fixing){
    if(!sheet?.linkage||saving)return;
    update({settings:{...sheet.linkage.settings,fixing},revision:draft?.revision??sheet.linkage.revision});say("");
  }
  function toggleFace(side:string){
    const next=chosen.includes(side)?chosen.filter(f=>f!==side):[...chosen,side];
    setFaces(next);
    const setup=current.outfit??defaultOutfit;
    edit({...current,outfit:{...setup,windowOrder:true,approved:undefined,sides:[...next,...setup.sides.filter(k=>!next.includes(k))]}});
    select(next.length?"cover":"base",next.includes(side)?side:next[0]);
  }
  async function save(){
    if(!draft||busy||saving||!selected||problem)return;
    if(!window.confirm("保存 AE-101 默认尺寸及盖板顺序？试装款式和数量不会设为标配。"))return;
    saveBusy(true);fail("");
    try{
      const res=await materialRequest<{revision:number}>("linkage",{action:"linkage",model:"AE-101",...draft});
      update(undefined);say("已保存默认尺寸 · V"+res.revision);retryLoad(v=>v+1);
      window.dispatchEvent(new Event("nodo-materials-changed"));
    }catch(e){fail(e instanceof Error?e.message:"保存失败");}
    finally{saveBusy(false);}
  }
  function tile(name:string,chosen:boolean,click:()=>void,key?:OutfitKind){
    const record=key&&item(key);
    return <button type="button" aria-pressed={chosen} disabled={!!key&&!record} onClick={click}>
      {record?.imageUrl?<img src={assetUrl(record.imageUrl)} alt=""/>:<Minus/>}
      <span>{name}</span>{chosen&&<Check className="outfit-check"/>}
    </button>;
  }
  return <Dialog open onOpenChange={v=>{if(!v)back();}}>
    <DialogContent className="arc-workbench-theme fit-dialog" title="底座与防雨" closeLabel="返回安装规则">
      <div className="fit-layout fix-layout outfit-layout">
        <section className="fit-main">
          <CabinetBar spec={spec} single update={s=>{setSpec(s);say("");}}/>
          <div className="fit-work" inert={busy||saving}>
            {plan&&<FittingStage spec={plan.spec} mounts={mounts} selected={selected} assets={assets}
              windowPick={foot&&base&&item("cover")&&view==="whole"&&!busy&&!saving?{
                parent:foot.id,turn:spin,apertureOnly:true,pick:k=>{if(!chosen.includes(k))toggleFace(k);}
              }:undefined}
              fixView={selected?view:undefined} viewFix={setView} select={pick} open={false} setOpen={()=>{}} compact automatic/>}
            {busy&&<div className="fit-wait" role="status">正在试装…</div>}
            <div className="outfit-height">柜高 {spec.height}<span>安装总高 <strong>{details?.totalHeight??spec.height}</strong> mm</span></div>
          </div>
        </section>
        <aside className="fit-side">
          <div className="fit-controls" inert={saving}>
            <div className="outfit-title"><strong>底座</strong>
              <span className="outfit-compact-height">总高 {details?.totalHeight??spec.height} mm</span></div>
            <div className="outfit-tiles" role="group" aria-label="选择底座">
              {tile("无",!base,()=>{setBase(false);if(roof)select(roof);})}
              {tile("焊接底座",base,()=>{setBase(true);select("base");},"base")}
            </div>
            {base&&<div className="outfit-strip">
              <span>盖板</span>
              <div className="outfit-faces" role="group" aria-label="选择盖板安装面">
                {windowFaces.map(side=><button key={side} type="button" aria-pressed={chosen.includes(side)}
                  disabled={busy||!item("cover")} onClick={()=>toggleFace(side)}>{faceNames[facing(side,spin)]}</button>)}
              </div>
            </div>}
            <div className="outfit-title"><strong>防雨顶</strong></div>
            <div className="outfit-tiles" role="group" aria-label="选择防雨顶">
              {tile("无",!roof,()=>{setRoof(undefined);select("base");})}
              {tile("焊接式",roof==="weld",()=>{setRoof("weld");select("weld");},"weld")}
              {tile("FJD1",roof==="slope",()=>{setRoof("slope");select("slope");},"slope")}
            </div>
            {roof==="weld"&&<small>前后孔距 {weld?.pitchY??"—"} mm，安装孔待独立核对。</small>}
            {spec.height>=1000&&eye&&<label className="outfit-lift">
              <input type="checkbox" checked={lift} onChange={e=>showLift(e.target.checked)}/>试装顶部吊环</label>}
            {selected&&details&&<div inert={busy}>
              <div className="outfit-title"><strong>{selected.outfit?.face==="bottom"?"底座":outfitNames[selected.outfit!.kind]}尺寸</strong>
                <button type="button" aria-label={view==="split"?"合起当前部件":"拆开当前部件"} onClick={()=>setView(view==="split"?"whole":"split")}><Move3D/>{view==="split"?"合起":"拆开看"}</button>
              </div>
              <OutfitDetails studio selected={selected} mounts={mounts} pick={pick} settings={current} plan={details} cabinetDepth={spec.depth}
                edit={edit} problems={sheet?.fixingPlan?.issues??[]}/>
            </div>}
          </div>
          <div className="fit-actions">
            {error||meshError?<span className="fit-warning" role="alert">{error||meshError}
              <button type="button" onClick={()=>{reload();retryLoad(v=>v+1);}}>重试</button></span>:
              <span className="fix-note" role="status">{notice||(draft?"尺寸未保存":"试装不更改清单")}</span>}
            <div><button type="button" onClick={back}>返回</button>
              <button type="button" className="fit-primary" disabled={!selected||!draft||busy||saving||!!problem||!!meshError}
                onClick={save}><Check/>{saving?"正在保存…":"保存柜型默认尺寸"}</button></div>
          </div>
        </aside>
      </div>
    </DialogContent>
  </Dialog>;
}
