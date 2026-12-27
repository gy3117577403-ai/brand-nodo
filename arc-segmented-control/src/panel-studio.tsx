import {braceSideLabel,braceStandard,braceVariant} from "./door-brace";
import {confirmedLocks,permitsLockSelection,type LockChoiceKind} from "./door-lock-policy";
import {avoidVent} from "./ae-smart";
import {useRef,useState} from "react";
import {AlertTriangle,Check,ChevronRight,Copy,Fan,FlipHorizontal2,KeyRound,PanelLeft,Plus,ScanLine,Trash2,Undo2} from "lucide-react";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import type {PriceRecord} from "./price-library-api";
import {CabinetBar,Switch,Value} from "./fitting-controls";
import {FittingStage} from "./fitting-stage";
import {useAssemblyMeshes} from "./fitting-data";
import {initialRule,pose,type Spec,type Mount} from "./fitting-layout";
import {mm,rodSize,station,type LinkSettings} from "./ae-linkage";
import {defaultFixing,type Fixing} from "./fixing-layout";
import {rodFixture,planAssembly} from "./assembly-layout";
import type {Draft,Sheet} from "./bom-data";
import type {CabinetHole} from "./engineering-api";
import {PanelStage} from "./panel-stage";
import {defaults,drawings,duplicate,faceName,layout,mainFace,makeVent,pct,span,stock,switchesLock,withLock,ventPatch,
  type PanelSettings,type Vent,type Face,type PanelPlan} from "./panel-layout";
import "./panel.css";

export type ApplyPanels=(settings:LinkSettings,reselect:boolean)=>Promise<void>;
export type OpenBom=(draft:Draft,close:()=>void)=>import("react").ReactNode;
type Props={initialVent?:number;toBom?:OpenBom;spec:Spec;records:PriceRecord[];close:()=>void;sheet?:Sheet;assembly?:Mount[];source:Sheet;requestError:string;
  resize:(s:Spec)=>void;onPanels?:ApplyPanels;technical?:(f:Fixing,reselect?:boolean,position?:boolean)=>void;manual?:CabinetHole[]};
type Mode="whole"|"door"|"vent"|"holes";
const modes:[Mode,string][]=[["whole","整柜"],["door","门板"],["vent","通风"],["holes","看孔"]];
const types:[LockChoiceKind,string][]=[["stock","随清单"],["MS813","MS813 小方锁"],["MS821","MS821 大锁"],["none","不装锁"]];
const kits:[Vent["kit"],string][]=[["pair","组合"],["filter","滤网"],["fan","风机"]];

const mmField=(title:string,n:number,set:(n:number)=>void,min=0,max=5000)=>
  <label>{title}<Value value={mm(n)} label={title} change={set} min={min} max={max}/>mm</label>;

function previewLocks(s:Spec,c:PanelSettings,source:Sheet,records:PriceRecord[],assembly:Mount[],plan:ReturnType<typeof layout>){
  if(c.lock.followAssembly&&source.lockPlan?.[0]?.kind===c.lock.kind&&source.lockPlan.length===c.lock.count||
      c.lock.kind==="stock"&&(!source.structurePlan?.config.panels||source.structurePlan.config.panels.lock.kind==="stock"))
    return assembly.filter(m=>m.profile==="lock"||m.direction);
  const k=plan.lock.kind;
  if(k!=="MS813"&&k!=="MS821")return [];
  const approved=confirmedLocks[k];
  const model=source.spec.material==="stainless"?approved.stainless:approved.steel;
  const rec=records.find(r=>r.code===approved.code&&r.modelCode===model&&permitsLockSelection(r));
  if(!rec?.fitting?.size)return [];
  const parts=plan.groups.filter(g=>g.id[0]==="l").map((g,i)=>{
    const rule={...initialRule("lock",s.model,rec.modelCode),cut:plan.lock.cut,x:plan.lock.edge,vertical:"ratio" as const,
      y:plan.lock[i?"bottom":"top"]};
    const model=pose(s,rec,rec.fitting!.size!,rule,i);
    if(k==="MS813"&&s.model==="AE-202"&&plan.lock.count===2&&!plan.lock.keeper)model.lockFrame=i?"bottom":"top";
    model.y+=plan.lift;model.lift=plan.lift;
    return model;
  });
  if(k==="MS821"&&parts[0]){
    const lock=parts[0],shaft=lock.y-station;
    for(const code of ["30199000155","30199000156"]){
      const rec=records.find(r=>r.code===code&&r.modelCode==="AE-PUR-"+code);
      if(!rec)continue;
      const rod=rodSize(code,shaft,s.height-6,source.linkage!.settings),length=rod.length??0;
      if(length<=0)continue;
      const d=rod.side==="top"?1:-1;
      parts.push({...rodFixture(rec,code.endsWith("55")?"short":"long",lock,shaft,length,d,rod.issue),rod});
    }
  }
  return parts;
}

export function PanelEditor({initialVent,spec:s,source,records,close,sheet,assembly,manual=[],resize,onPanels,technical,requestError,toBom}:Props){
  const opener=useRef(document.activeElement),base=source.structurePlan!,link=source.linkage!;
  const rule=base.doorBraceRule??braceStandard;
  const original=base.config.panels??defaults,dual=s.model==="AE-202",primary=mainFace(s);
  const [draft,transfer]=useState<Draft>();
  const [cfg,update]=useState<PanelSettings>(original);
  const first=initialVent==null?undefined:original.vents[initialVent];
  const [page,view]=useState<Mode>(first?"vent":"whole"),[active,pick]=useState(first?"v"+initialVent:"l0");
  const [open,door]=useState(false),[inside,flip]=useState(first?.kit==="fan"),[spread,split]=useState(false);
  const [otherLeaf,switchLeaf]=useState(false);
  const [busy,pending]=useState(false),[error,fail]=useState("");
  const history=useRef<{cfg:PanelSettings;active:string}[]>([]);
  const editable=!sheet||!!technical||!!onPanels,dirty=JSON.stringify(original)!==JSON.stringify(cfg);
  const old=assembly??planAssembly(source,records).mounts;
  const {vents}=cfg,plan=layout(s,cfg,source,manual,old),{lock,groups,holes,brace}=plan;
  const fixed=braceVariant(cfg.braceVariant);
  const index=+active.slice(1),vent=active.startsWith("v")?vents[index]:undefined,angle=active.startsWith("b");
  const face=vent?.face??(angle&&dual&&!otherLeaf?"door":primary),t=vent&&drawings.vents[vent.model];
  const faces:Face[]=dual?["door","door_right","left","right","back"]:["door","left","right","back"];
  const shape=span(s,face),info=groups.find(g=>g.id===active);
  const ventsOnly=groups.filter(g=>g.id[0]==="v");
  const panels:PanelPlan={config:cfg,brace:plan.brace,issues:plan.faults,check:"",pending:[],groups:[],kits:[],
    holes:groups.filter(g=>g.id[0]==="v"||lock.kind in drawings.templates).flatMap(g=>g.holes)};
  const spec={...s,gauge:base.gauge.door,structure:{...base,config:{...base.config,panels:cfg},panels}};
  const locks=previewLocks(spec,cfg,source,records,old,plan);
  const mounts=[...old.filter(m=>m.profile!=="lock"&&!m.direction),...locks];
  const {assets,errors,reload}=useAssemblyMeshes(mounts);
  const issue=error||requestError||plan.faults[0]||locks.find(m=>m.issue&&!m.collision)?.issue;
  const fresh=sheet||source.spec.width===s.width&&source.spec.height===s.height&&source.spec.depth===s.depth&&
    (dual||source.spec.hinge===s.hinge);
  const currentProblem=!!(plan.faults.length||requestError||!fresh);
  const changedLock=JSON.stringify(cfg.lock)!==JSON.stringify(original.lock);
  const changedSeries=changedLock&&(cfg.lock.kind==="stock"||cfg.lock.kind!==(original.lock.kind==="stock"?
    source.lockPlan?.[0]?.kind??"none":original.lock.kind)||cfg.lock.count!==(source.lockPlan?.length||1));
  const edit=(next:PanelSettings,merge=false)=>{
    if(!editable)return;
    if(!merge){history.current.push({cfg,active});if(history.current.length>60)history.current.shift();}
    const {approved:_,...rest}=next;
    update(rest);fail("");
  };
  const select=(id:string)=>{pick(id);flip(id[0]==="b"||id[0]==="v"&&vents[+id.slice(1)]?.kit==="fan");split(false);};
  function go(next:Mode,id?:string){
    if(id)select(id);
    else if(next==="door")select(angle?active:lock.kind==="none"?"b0":"l0");
    else if(next==="vent")select(vent?active:"v0");
    else if(next==="holes"){select(info?active:groups[0]?.id??"b0");flip(false);}
    view(next);
  }
  const setLock=(patch:Partial<typeof lock>)=>edit({...cfg,lock:{...lock,...patch}});
  const setVent=(patch:Partial<Vent>)=>{
    if(patch.kit)flip(patch.kit==="fan");
    edit({...cfg,vents:vents.map((v,i)=>i===index?ventPatch(v,patch):v)});
  };
  function add(item:Vent){
    if(vents.length>=24)return;
    edit({...cfg,vents:[...vents,item]});go("vent","v"+vents.length);
  }
  function remove(){
    edit({...cfg,vents:vents.filter((_,i)=>i!==index)});
    go("vent","v"+Math.max(0,index-1));
  }
  function leave(){
    if(!busy&&(!sheet||!dirty||window.confirm("放弃这次门板和通风调整？")))close();
  }
  async function save(){
    if(!dirty||busy||currentProblem)return;
    const fixing={...(source.fixingPlan?.settings??link.settings.fixing??defaultFixing),structure:{...base.config,panels:cfg}};
    if(toBom&&!sheet){
      const {spec}=source;
      transfer({document:crypto.randomUUID(),revision:0,title:"",spec,units:1,steps:[{
        type:"linkage",id:spec.model,settings:{...link.settings,fixing},panelLock:changedLock,reason:"从门板与通风试装带入",
        spec,units:1,performed:new Date().toISOString()}]});
      return;
    }
    pending(true);fail("");
    try{
      if(technical)technical(fixing,changedSeries,changedLock);
      else if(onPanels)await onPanels({...link.settings,fixing},changedLock);
      close();
    }catch(e){fail(e instanceof Error?e.message:"无法应用，请检查清单");}
    finally{pending(false);}
  }
  const cutSwitch=(cut:boolean,set:(v:boolean)=>void,disabled=false)=>
    <label className="panels-toggle"><input type="checkbox" checked={cut} disabled={disabled}
      onChange={e=>set(e.target.checked)}/>自动开孔</label>;
  const summary=lock.kind==="none"?"不装锁":lock.kind+(lock.count===2?" · 上下双锁":"");
  const faceList=vents.map((v,i)=>
    <button type="button" key={i} aria-pressed={active==="v"+i} onClick={()=>select("v"+i)}>
      <span>{i+1}</span>{faceName(spec,v.face)} · {drawings.vents[v.model].name}</button>);
  const art=lock.kind in drawings.templates;
  const onDemo=()=>{
    edit({...withLock(spec,cfg,lock.kind,stock(spec,"MS813",2)),vents:[makeVent("door",2,50,32),makeVent("door",0,50,74)]});
    view("whole");door(false);select("l0");
  };
  if(draft&&toBom)return toBom(draft,()=>transfer(undefined));
  return <Dialog open onOpenChange={v=>{if(!v)leave();}}>
    <DialogContent className="arc-workbench-theme fit-dialog" title="门板与通风" closeLabel="关闭门板与通风"
      onCloseAutoFocus={e=>{if(opener.current instanceof HTMLElement&&opener.current.isConnected){
        e.preventDefault();opener.current.focus({preventScroll:true});
      }}}>
      <div className="fit-layout inner-layout core-layout panels-layout">
        <section className="fit-main" inert={busy}>
          <CabinetBar spec={spec} update={sheet?undefined:resize}/>
          <div className="fit-work">
            {page==="whole"||page==="vent"&&!vent?<FittingStage spec={spec} mounts={mounts} assets={assets} compact automatic linked
              open={open} setOpen={door} onFace={key=>{
                if(key.startsWith("panel/")){
                  const id=key.slice(6);
                  go(id.startsWith("v")?"vent":"door",id);
                }
              }} select={id=>{
                const m=locks.find(v=>v.id===id);
                if(m)go("door","l"+(m.direction?0:m.index));
              }} linkage={link.settings} manualHoles={manual}/>:
              <PanelStage spec={spec} cfg={cfg} face={face} plan={plan} active={active} select={id=>go(page==="holes"?"holes":id[0]==="v"?"vent":"door",id)}
                manual={manual} holes={page==="holes"} inside={inside} edit={editable?edit:undefined}
                locks={locks} assets={assets} spread={t&&spread&&page==="vent"?t.pitch*.94:0}/>}
            <Switch label="门板与通风视图" active={page} items={modes} pick={go}/>
          </div>
          <div className="inner-play">
            {page==="whole"||page==="vent"&&!vent?<><button type="button" onClick={()=>door(!open)}>{open?"关闭柜门":"打开柜门"}</button>
              <small>{vents.length||art?"通风件和图纸锁为示意":"拖动旋转 · 滚轮缩放"}</small></>:<>
              <button type="button" onClick={()=>flip(!inside)}>{inside?"看外侧":"看内侧"}</button>
              {vent&&page==="vent"&&<button type="button" onClick={()=>split(!spread)}>{spread?"装回":"拆开看"}</button>}
              <small>{faceName(s,face)} · {editable&&(info||angle)&&page!=="holes"?"拖动圆点定位":"滚轮缩放"}</small>
            </>}
          </div>
        </section>
        <aside className="fit-side">
          <div className="fit-controls" inert={busy}>
            <div className="inner-head"><strong>{page==="whole"?"门板与通风":page==="holes"?"开孔来源":page==="vent"?"风机与滤网":"门板安装"}</strong>
              {editable&&<button type="button" disabled={!history.current.length} onClick={()=>{
                const last=history.current.pop();
                if(last){update(last.cfg);go(page==="whole"?page:last.active[0]==="v"?"vent":"door",last.active);fail("");}
              }}><Undo2/>撤销</button>}</div>
            {page==="whole"&&<>
              <div className="core-index">
                <button type="button" onClick={()=>go("door","l0")}><KeyRound/><span>门锁<small>{summary}</small></span><ChevronRight/></button>
                <button type="button" onClick={()=>go("door","b0")}><PanelLeft/><span>弯角件<small>{plan.brace.length} mm · {plan.brace.perUnit} 根</small></span><ChevronRight/></button>
                <button type="button" onClick={()=>go("vent")}><Fan/><span>风机与滤网<small>{vents.length?vents.length+" 组 · "+ventsOnly.reduce((n,g)=>n+g.holes.length,0)+" 孔":"选择安装面并添加"}</small></span><ChevronRight/></button>
                <button type="button" onClick={()=>go("holes")}><ScanLine/><span>查看孔位<small>{holes.length} 个联动孔</small></span><ChevronRight/></button>
              </div>
              {!sheet&&<button type="button" className="core-go" onClick={onDemo}>试装双锁与通风示例</button>}
            </>}
            {page==="door"&&<>
              <Switch items={[["lock","门锁"],["brace","弯角件"]]} active={angle?"brace":"lock"} label="门板部件" pick={v=>select(v==="lock"?"l0":"b0")}/>
              {angle?<fieldset disabled={!editable}>
                <legend>侧边定位</legend>
                {dual&&<Switch label="查看弯角件" active={otherLeaf?"right":"left"} items={[["left","左门"],["right","右门"]]}
                  pick={v=>switchLeaf(v==="right")}/>}
                {mmField(braceSideLabel(fixed,"铰链侧"),brace.inset-rule.width/2,v=>edit({...cfg,brace:{end:brace.end,inset:v+rule.width/2,seam:brace.seam}}),20,494)}
                {mmField(braceSideLabel(fixed,dual?"中缝侧":"锁侧"),brace.seam-rule.width/2,v=>edit({...cfg,brace:{end:brace.end,inset:brace.inset,seam:v+rule.width/2}}),20,494)}
                {fixed?<small>{fixed.code} · 距柜顶 / 底 {brace.end} mm</small>:
                  mmField("距柜顶 / 底",brace.end,end=>edit({...cfg,brace:{...cfg.brace,end}}),20,500)}
                <div className="core-stat">{plan.brace.length} <small>mm · 每扇 {rule.perLeaf} 根</small></div>
                <small>排孔 {plan.brace.count} × Ø{(fixed??rule).bore} · 间距 {(fixed??rule).pitch} mm</small>
                <small>端孔 Ø{plan.brace.endBore}{fixed?" · 试装件，加工待核":base.doorBraceRule?.pending&&" · 试装待核"}</small>
                <small>焊接固定，门板不打孔</small>
              </fieldset>:<fieldset disabled={!editable}>
                <legend>{dual?"右侧主动门":"门板锁边"}</legend>
                <select aria-label="锁具系列" value={cfg.lock.kind} onChange={e=>{
                  const kind=types.find(([k])=>k===e.target.value)?.[0];
                  if(!kind)return;
                  const next=kind==="stock"?defaults.lock:stock(spec,kind);
                  edit(withLock(spec,cfg,lock.kind,kind==="MS813"||kind==="MS821"?{...next,followAssembly:true}:next));pick("l0");
                }}>{cfg.lock.kind in drawings.templates&&<option disabled value={cfg.lock.kind}>{cfg.lock.kind} · 历史图纸</option>}
                  {types.map(([k,n])=><option key={k} value={k}>{k==="stock"?"随清单"+(cfg.lock.kind==="stock"?" · "+summary:""):n}</option>)}</select>
                {changedSeries&&switchesLock(source.lockPlan?.[0]?.kind,lock.kind)&&
                  <small>弯角件边距随新锁型调整</small>}
                {lock.kind!=="none"&&<>
                  {lock.kind==="MS813"&&!dual&&<Switch label="门锁数量" items={[["one","单锁"],["two","上下双锁"]]} active={lock.count===2?"two":"one"}
                    pick={v=>{setLock({...stock(s,"MS813",v==="two"?2:1),followAssembly:true,cut:lock.cut});pick("l0");}}/>}
                  {mmField("锁边距",lock.edge,edge=>setLock({edge}))}
                  {dual&&lock.kind==="MS813"&&lock.keeper&&
                    <label className="panels-toggle"><input type="checkbox" checked onChange={()=>setLock({keeper:undefined})}/>试装中缝锁扣</label>}
                  {lock.count===2&&<label className="panels-toggle"><input type="checkbox" checked={lock.sync} onChange={e=>setLock({sync:e.target.checked,bottom:e.target.checked?100-lock.top:lock.bottom})}/>上下对称</label>}
                  {mmField(lock.count===2?"上锁距顶":"定位距底",shape.height*(lock.count===2?100-lock.top:lock.top)/100+plan.lift,y=>{
                    const top=lock.count===2?100-pct(y,shape.height):pct(y-plan.lift,shape.height);
                    setLock({top,bottom:lock.sync&&lock.count===2?100-top:lock.bottom});pick("l0");
                  },0,shape.height)}
                  {lock.count===2&&<>
                    {mmField("下锁距底",shape.height*lock.bottom/100,y=>{
                      const bottom=pct(y,shape.height);setLock({bottom,top:lock.sync?100-bottom:lock.top});pick("l1");
                    },0,shape.height)}
                    <Switch label="调整哪把锁" items={[["l0","选上锁"],["l1","选下锁"]]} active={active} pick={select}/>
                  </>}
                  {lock.kind==="MS830"&&<>
                    <label className="panels-toggle"><input type="checkbox" checked={!!lock.drive} onChange={e=>
                      setLock({drive:e.target.checked?{...drawings.transmission}:undefined})}/>试装上下传动杆</label>
                    {plan.drive&&lock.drive&&<>
                      <div className="ae-size"><strong>上杆 {plan.drive.upper.length} · 下杆 {plan.drive.lower.length} mm</strong>
                        <div>开门先收杆 · 导向座不开孔</div></div>
                      {mmField("上端留量",lock.drive.upper,upper=>setLock({drive:{...lock.drive!,upper}}),10,400)}
                      {mmField("下端留量",lock.drive.lower,lower=>setLock({drive:{...lock.drive!,lower}}),10,400)}
                      {mmField("导向座距杆端",lock.drive.guide,guide=>setLock({drive:{...lock.drive!,guide}}),24,400)}
                      {mmField("收杆行程",lock.drive.stroke,stroke=>setLock({drive:{...lock.drive!,stroke}}),1,22)}
                    </>}
                  </>}
                  {cutSwitch(lock.cut,cut=>setLock({cut}))}
                  {art&&<small>图纸孔型 · 锁体示意，待核孔和核价</small>}
                  {lock.kind==="MS813"&&dual&&lock.cut&&<small>出图前逐把核对锁舌搭接</small>}
                  {lock.kind==="MS821"&&<small>上下锁杆随锁位联动</small>}
                  <button type="button" className="core-go" onClick={()=>go("holes",active)}><ScanLine/>看锁孔</button>
                </>}
              </fieldset>}
            </>}
            {page==="vent"&&<>
              <div className="panels-list">{faceList}</div>
              {editable&&<button type="button" className="core-go panels-add" disabled={vents.length>=24}
                onClick={()=>add(vent?duplicate(spec,vent,false):makeVent())}><Plus/>添加通风件</button>}
              {!vent&&<small className="panels-note">选择一组风机和滤网，或只装其中一件</small>}
              {vent&&t&&<fieldset disabled={!editable}>
                <legend>第 {index+1} 组</legend>
                <div className="panels-fields">
                  <select aria-label="安装面" value={face} onChange={e=>setVent({face:e.target.value as Face})}>
                    {faces.map(k=><option key={k} value={k}>{faceName(s,k)}</option>)}</select>
                  <select aria-label="通风规格" value={vent.model} onChange={e=>setVent({model:+e.target.value})}>
                    {drawings.vents.map((d,i)=><option key={i} value={i}>{d.name}{d.fan?" / "+d.fan:""}</option>)}</select>
                </div>
                {t.fan?<Switch label="通风组合" items={kits} active={vent.kit} pick={kit=>setVent({kit})}/>:<small>原图仅滤网</small>}
                {mmField(face.startsWith("door")?"距铰链边":face==="back"?(s.hinge==="right"&&!dual?"距右边":"距左边"):"距背板",
                  vent.x*shape.width/100,x=>setVent({x:pct(x,shape.width)}),0,shape.width)}
                {mmField("中心距底",vent.z*shape.height/100,z=>setVent({z:pct(z,shape.height)}),0,shape.height)}
                {cutSwitch(vent.cut,cut=>setVent({cut}),vent.model===5&&vent.kit==="filter")}
                {vent.model===2&&vent.cut&&mmField("固定孔径",vent.bore,bore=>setVent({bore}),2,10)}
                <small>{vent.cut?"方孔 "+t.size+" · 孔距 "+t.pitch+" · 4 × Ø"+vent.bore:"仅试装，不生成新孔"}</small>
                {vent.model===2&&vent.cut&&<small>9803 原图标注有差异，需核对孔径</small>}
                {vent.model===5&&<small>{vent.kit==="pair"?"2 只滤网、1 台风机 · 孔位待核":"原图注明滤网无孔"}</small>}
                <div className="panels-tools">
                  <button type="button" disabled={vents.length>=24} onClick={()=>add(duplicate(s,vent,false))}><Copy/>复制</button>
                  <button type="button" disabled={vents.length>=24} onClick={()=>{
                    let mirror=duplicate(s,vent,true);
                    if(mirror.face===vent.face&&mirror.x===vent.x&&mirror.z===vent.z){
                      mirror={...mirror,z:73};
                      edit({...cfg,vents:[...vents.map((v,i)=>i===index?{...v,z:27}:v),mirror]});select("v"+vents.length);
                    }else add(mirror);
                  }}><FlipHorizontal2/>镜像</button>
                  <button type="button" onClick={remove}><Trash2/>移除</button>
                </div>
                <button type="button" className="core-go" onClick={()=>go("holes",active)}><ScanLine/>看通风孔</button>
              </fieldset>}
            </>}
            {page==="holes"&&<>
              <div className="panels-schedule">
                {groups.map(g=><button type="button" aria-pressed={active===g.id} key={g.id} onClick={()=>select(g.id)}>
                  <span>{g.name}<small>{faceName(spec,g.face)}{g.review?" · 需核图":""}</small></span>
                  <b>{g.holes.length?g.holes.length+" 孔":"不开孔"}</b></button>)}
              </div>
              {info&&<button type="button" className="core-go" onClick={()=>go(vent?"vent":"door",active)}>回到{vent?"通风":"门锁"}定位</button>}
              <details className="panels-source"><summary>其他孔位与焊点</summary>
                <small>原图保留 · 铰链预留孔{dual?"、中缝槽口":""}</small>
                <small>手工 {manual.filter(v=>!v.sourceId).length} · 导入 {manual.filter(v=>v.sourceId).length} · 安装件 {source.fixingPlan?.holes.length??0}</small>
                <small>焊接 · 弯角件 {plan.brace.perUnit} 根，螺柱 {base.studs.length+2} 点{base.controls?.config.mark?" · 门控与照明 "+base.controls.marks.length+" 点":""}</small>
                {manual.map(row=><small key={row.id}>{row.id} · {faces.includes(row.face as Face)?faceName(s,row.face as Face):row.face} · {mm(row.u)} × {mm(row.v)}</small>)}
              </details>
              {!groups.length&&<small className="panels-note">暂未安装门锁或通风件</small>}
            </>}
          </div>
          <div className="fit-actions">
            {issue?<span role="alert" className="fit-warning"><AlertTriangle/>{issue}</span>:
              Object.keys(errors).length?<span className="fit-warning">部分模型未载入<button onClick={reload} type="button">重试</button></span>:
              <span role="status" className="fit-ok">{!sheet?(!fresh?"正在匹配规格…":toBom?"仅试装 · 不改已有清单":"试装预览 · 到非标 BOM 应用"):!editable?"查看已存版本":vents.length||art?"图纸选件单列待核价":dirty?"待应用 · 仅当前"+(technical?"工程":"清单"):"按柜体尺寸联动"}</span>}
            {editable&&vent&&plan.faults.length>0&&<button type="button" className="core-go" disabled={busy} onClick={()=>{
              const hit=avoidVent(s,cfg,source,manual,old,index);
              if(hit)edit(hit.next);else fail("同面未找到空位，试试换面或缩小规格");
            }}>自动避让</button>}
            <div><button type="button" disabled={busy} onClick={leave}>返回</button>
              {(sheet||toBom)&&editable&&<button type="button" className="fit-primary" disabled={busy||!dirty||currentProblem} onClick={save}>
                <Check/>{busy?"正在应用…":!sheet?"带到非标 BOM":technical?"应用到工程":"应用到清单"}</button>}</div>
          </div>
        </aside>
      </div>
    </DialogContent>
  </Dialog>;
}
