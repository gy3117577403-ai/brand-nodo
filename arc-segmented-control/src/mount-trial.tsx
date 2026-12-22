import type {BaseCheck,BaseInput,View as BaseView} from "./base-rule-data";
import {useEffect,useMemo,useState,useRef} from "react";
import {Handles} from "./review-handles";
import {Box,Check,Eye,Focus,LocateFixed,RefreshCcw} from "lucide-react";
import Button from "./arc/button/button";
import {NumberField} from "./arc/number-field/number-field";
import {FacePicker,type Inspector} from "./mount-face-controls";
import {doorPanel,openForFace,type BoardFace} from "./mount-faces";
import {FittingStage} from "./fitting-stage";
import {outfitCodes} from "./outfit-layout";
import {ModelViewer} from "./price-model-viewer";
import {useAssemblyMeshes} from "./fitting-data";
import {fixedToBody,planAssembly,type Plan} from "./assembly-layout";
import {materialRequest,type PriceRecord} from "./price-library-api";
import {type Dim,type Mount,dimLabels,dimensions} from "./fitting-layout";
import {type Sheet} from "./bom-data";
import {identity,viewRevision,type Subject,type Dims,example} from "./mount-review";
import {zero,type Changes,type Correction} from "./review-pose";
import {RoofLabels,type RoofHandles} from "./mount-roof-labels";
import type {Parameters} from "./mount-parameter-data";
import {errorText} from "./standard-config";

type TrialSheet=Sheet & {profileCheck?:import("./profile-geometry").Verification;followerCheck?:{token:string;issue:string};baseCheck?:BaseCheck;repair?:string;boards?:import("./mount-registry").Binding[];support?:import("./mount-placement").Support;trialCheck?:string;trialIssues?:string[];scopePlan?:import("./material-management").Proposal["plan"];reviewPlate?:{width:number;depth:number;clearance:number;conflicts:number[]};
  reviewView?:import("./part-review-data").ReviewView};
export type Trial={sheet:TrialSheet;plan:Plan;pieces:Mount[];problem:string};
export function useTrialData(s:Subject,items:PriceRecord[],dims:Dims,previewMoves?:Changes,publishPreview=false,parameters?:Parameters,restore?:number,sampleParent?:import("./mount-parents").ParentSample,plinth?:BaseInput,surface?:{target:import("./surface-sites").Target;bare:boolean},followers?:import("./ae-linkage").DriveSettings,profile?:{profile:import("./profile-geometry").Profile;samples:Dims[]}){
  const [retry,again]=useState(0);
  const previousDrive=useRef<Trial|undefined>(undefined);
  const sceneKey=JSON.stringify([s.key,s.entry.stamp,dims,retry,s.roofTrial]);
  const token=JSON.stringify([sceneKey,s.tryScope&&!publishPreview?null:viewRevision(s),previewMoves,publishPreview,parameters,restore,sampleParent,plinth,surface,followers,profile]);
  // A size change may take a round trip. Only reuse the canvas for the
  // identical material, scope and edition, never its save token or verdict.
  const positionKey=JSON.stringify([s.key,s.entry.stamp,viewRevision(s),previewMoves,restore,surface?.target]);
  const lastPosition=useRef<{key:string;data:Trial}|null>(null);
  const [response,set]=useState<{token:string;sceneKey?:string;linked?:boolean;data?:Trial;error?:string}>();
  useEffect(()=>{
    if(!s.ready)return;
    const request=new AbortController();
    const timer=setTimeout(async()=>{
      try{
        const sheet:TrialSheet=s.roofTrial?
          await materialRequest<TrialSheet>("mount-trial",{id:s.item.id,scope:s.scope,operation:"roofStandard",action:"trial",dims,...s.roofTrial},request.signal):
          s.project?await s.project.preview(s.item,previewMoves??{},request.signal):
          await materialRequest<TrialSheet>("mount-trial",profile?{...identity(s),dims,operation:"profile",...profile}:followers?{...identity(s),dims,operation:"followers",followers,previewMoves}:surface?{...identity(s),dims,operation:"surface",sampleParent,...surface}:plinth?{...identity(s),dims,operation:"baseRule",...plinth}:
            {...identity(s),dims,previewMoves,publishPreview,parameters,restore,sampleParent,placementTools:!s.tryScope},request.signal);
        if(request.signal.aborted)return;
        const plan=planAssembly(sheet,items);
        const pieces=plan.mounts.filter(m=>m.material.id===s.item.id);
        const error=plan.checks.find(q=>q.row.id===s.item.id)?.reason;
        if(!pieces.length)throw Error(error||"该规格未生成安装位置，请核对尺寸与依赖件。");
        const problem=error||pieces.find(m=>m.issue)?.issue||pieces.find(m=>m.outfit?.warning)?.outfit?.warning||"";
        const data={sheet,plan,pieces,problem};
        if(sheet.linkage?.followers?.parent===s.item.id)previousDrive.current=data;
        if(sheet.support)lastPosition.current={key:positionKey,data};
        set({token,sceneKey,linked:!!previewMoves,data});
      }catch(e){if(!request.signal.aborted)set({token,error:errorText(e)});}
    },profile?230:followers?150:parameters?115:s.tryScope&&previewMoves?0:70);
    return ()=>{request.abort();clearTimeout(timer);};
  },[token,items]);
  const result=response?.token===token?response:undefined;
  const trial=result?.data;
  // Keep just the previous canvas while the linked positions are recalculated.
  // Buttons and review results always require the response for this request.
  const retain=profile||followers||s.item.modelCode?.startsWith("JN-MS821-")||surface||plinth||s.entry.template||response?.sceneKey===sceneKey||s.tryScope&&parameters;
  const prior=!result&&retain?response?.data??previousDrive.current:
    result?.error&&followers?previousDrive.current:undefined;
  const held=!trial&&lastPosition.current?.key===positionKey?lastPosition.current.data:undefined;
  const mounts=(trial??prior??held)?.plan.mounts??[];
  const {assets,errors,reload}=useAssemblyMeshes(mounts);
  const [unavailable,failed]=useState(false);
  const error=result?.error||Object.values(errors)[0]||(unavailable?"三维视图不可用，请重新加载。":"");
  const busy=s.ready&&!error&&(!trial||mounts.some(m=>!assets[m.material.id]));
  return {trial,prior,held,wasLinked:response?.linked,assets,token,busy,error,ready:!!trial&&!busy&&!error,
    retry:()=>{failed(false);reload();again(n=>n+1);},failed:()=>failed(true)};
}

export function TrialStage({s,follower,chooseFollower,baseFocus,baseView,boardView,placement,trialData,instance,pick,moves,original,adjust,all,apply,pins,parameterView,label3d}:{
  follower?:import("./ae-linkage").FollowerRole;chooseFollower?:(v?:import("./ae-linkage").FollowerRole)=>void;
  baseFocus?:()=>void;baseView?:BaseView;placement?:import("./mount-placement").PlacementEditor;boardView:Inspector;label3d?:RoofHandles;parameterView?:boolean;pins?:{index:number;pick:(index:number)=>void};
  adjust:boolean;all:boolean;apply:(moves:Changes,first:boolean)=>void;
  s:Subject;trialData:ReturnType<typeof useTrialData>;instance:number;pick:(i:number)=>void;moves:Changes;original:boolean
}){
  const {assets,error,busy,retry,failed}=trialData;
  const prior=trialData.prior??(placement?.draft?trialData.held:undefined);
  const [tray,setTray]=useState<HTMLDivElement|null>(null);
  const trayRoot=tray??placement?.gallery;
  const measurement=useRef<HTMLDivElement>(null);
  const trial=placement?.live??trialData.trial??prior;
  const target=useRef<HTMLDivElement>(null),pinLayer=useRef<HTMLDivElement>(null);
  const parentPick=placement?.facePick;
  const rod=follower&&trial?.plan.mounts.find(p=>p.rod?.side===follower&&!p.site);
  const parts=trial?.pieces??[],m=rod??parts[instance]??parts[0]??trial?.plan.mounts.find(q=>q.id===parentPick?.target);
  const [through,xray]=useState(false),[isolated,isolate]=useState(false),[focus,locate]=useState(0);
  const [camera,see]=useState("");
  const [opened,open]=useState<boolean>();
  useEffect(()=>{if(chooseFollower){
    open(!!follower);see("");isolate(false);xray(false);if(follower)locate(n=>n+1);
  }},[follower,rod?.id]);
  const [manual,setManual]=useState<{face:BoardFace;open:boolean}>();
  const selectedFace=parentPick?undefined:boardView?.value;
  const leaf=trayRoot&&trial?.plan.mounts.find(p=>p.inner?.kind==="leaf");
  const swing=selectedFace&&manual?.face===selectedFace?manual.open:undefined;
  const cam=rod?"drive":m?.site?"auto":m?.outfit?.face==="top"||m?.hardware==="ring"||m?.hardware==="plate"?"top":
    m?.hardware==="wall"?"rear":m?.outfit?.side?"window":m?.outfit?"bottom":"auto";
  const needsOpen=m&&(!!m.inner||!!m.interior||!!m.crossbar||m.hardware==="plate"||!!m.direction||
    m.hardware==="hinge"||m.hardware==="tube"||m.pose?.surface==="mount"||(m.rule.frame?m.rule.frame.side==="inside":(m.pose||!fixedToBody(m))&&m.rule.side==="inside"));
  const preview=useMemo(()=>{
    const shifts:Changes={};
    if(chooseFollower){
      // Keep pointer feedback relative to the last solved lock position.
      // The next response supplies both real lengths and the final shaft.
      if(prior&&adjust&&m&&!rod){
        const baked=trial?.sheet.rows.find(r=>r.id===s.item.id&&!r.depth)?.mountEdition?.moves[0]??zero;
        const next=moves[0]??zero;
        const delta:Correction=[next[0]-baked[0],0,next[2]-baked[2],0,0,0];
        for(const part of prior.plan.mounts)if(part===m||part.direction&&!part.site)shifts[part.id]=delta;
      }
      return shifts;
    }
    if(baseView){
      // The release pose is already baked into the loaded scene. Only preview
      // the delta under the pointer while the next set of centres is in flight.
      const x=moves[0]??zero,a=m?.editionPose??zero;
      if(prior&&adjust&&m&&x[5]===a[5])shifts[m.id]=[x[0]-a[0],x[1]-a[1],0,0,0,0];
      return shifts;
    }
    if(!original)parts.forEach((p,i)=>{if(moves[i])shifts[p.id]=moves[i];});
    const view=trial?.sheet.reviewView;
    if(!original&&view)for(const partner of trial!.plan.mounts){
      if(!view.related.includes(partner.material.id))continue;
      const move=moves[partner.index];
      if(!move)continue;
      if(view.kind==="inner")shifts[partner.id]=[0,move[1],0,0,0,0];
      if(view.kind==="ring"||view.kind==="plate")shifts[partner.id]=[move[0],move[1],0,0,0,0];
      if(view.kind==="tube")shifts[partner.id]=[0,0,move[2],0,0,0];
      if(view.kind==="lock"&&partner.direction)shifts[partner.id]=[move[0],0,move[2],0,0,0];
    }
    return shifts;
  },[moves,original,trial,baseView,adjust,prior,!!chooseFollower,rod]);
  if(!s.ready)return <div className="mr-reference">
    <ModelViewer item={s.item}/>
    <span>原件视图 · {s.type}</span>
  </div>;
  const aim=()=>{baseFocus?.();locate(n=>n+1);};
  // V1 and direction-only editions use the original centred geometry without a parameter block.
  const roof=m?.outfit;
  const surface=label3d&&trial&&roof&&!roof.invalid?{...roof,
    left:roof.left??(trial.plan.spec.width-roof.width)/2,
    low:roof.low??s.entry.template?.defaults.formulas.low.add}:undefined;
  return <div className="mr-scene" inert={!!prior&&!error&&!baseView&&!chooseFollower} aria-busy={busy}>
    {error&&!prior?<div className="mr-message" role="alert">{error}<Button variant="secondary" onClick={retry}><RefreshCcw/>重试</Button></div>:
    (busy&&!prior)||!trial||!m?<div className="mr-message" role="status"><span className="mr-spin"/>正在试装 {s.item.code===outfitCodes.weld?"防雨顶":s.item.name}</div>:
    <>
      <FittingStage panelTray={boardView&&trayRoot?{root:trayRoot,extras:leaf?{inner:leaf}:undefined}:undefined}
        parentPick={parentPick} boardView={parentPick?undefined:boardView} change={placement?.change} windowPick={placement?.windowPick} spec={trial.plan.spec} mounts={trial.plan.mounts} selected={m} assets={assets} automatic
        reviewPose={{moves:preview,parameterView,roofLabels:!selectedFace&&surface?{target:measurement,part:surface}:undefined,camera:baseView?"plinth-"+baseView:(pins?"roof":camera||(parameterView?"installation":cam)),
          basePin:baseView?pins?.index:undefined,
          pins:pins&&m.outfit?{target:pinLayer,points:baseView?m.outfit.points.map(q=>({...q,z:0})):m.outfit.points}:undefined,handles:adjust&&!original?target:undefined,onError:failed}}
        select={id=>{
          const child=trial.plan.mounts.find(q=>q.id===id&&!q.site)?.rod?.side;
          if(chooseFollower&&child){chooseFollower(child);return;}
          const i=parts.findIndex(q=>q.id===id);
          if(i>=0){if(follower)chooseFollower?.();pick(i);}
        }}
        inspection={{ids:parentPick?parts.map(q=>q.id):[m.id],parent:parentPick?.target??m.rule.frame?.parent,parents:parentPick?.targets,
          through:parentPick?!!placement?.overview:through&&!placement?.draft,
          isolate:parentPick?!placement?.overview:isolated&&!placement?.draft,focus,locate:aim}}
        open={selectedFace?swing??openForFace(selectedFace):opened??(m.rule.frame?.side==="inside"||!!needsOpen)}
        setOpen={next=>{
          if(!selectedFace)open(next);
          else if(!boardView?.moving&&doorPanel(selectedFace.board))boardView?.pick({...selectedFace,inside:next});
          else setManual({face:selectedFace,open:next});
        }} linkage={trial.sheet.linkage?.settings}/>
      {!selectedFace&&label3d&&surface&&surface.low!=null&&
        <RoofLabels target={measurement} p={surface} pose={m.editionPose}
          width={trial.plan.spec.width} depth={trial.plan.spec.depth} handles={label3d}/>}
      {pins&&m.outfit&&<div className="roof-pins" ref={pinLayer}>
        {m.outfit.points.map((_,i)=><button key={i} type="button" aria-label={"三维 "+(i+1)+" 号孔"}
          aria-pressed={i===pins.index} data-bad={trial.sheet.reviewPlate?.conflicts.includes(i)||undefined}
          onClick={()=>pins.pick(i)}>{i+1}</button>)}
      </div>}
      {adjust&&!original&&<Handles target={target} instance={instance} parts={parts.length} moves={moves} all={all} apply={apply}
        axes={s.tryScope?[0,1]:trial.sheet.reviewView?.seats[instance]?.axes.map(f=>f.axis)}/>}
      <div className="mf-bar">
        {parentPick&&placement?<div className="mr-sights" role="group" aria-label="部件视图">
          <button type="button" aria-pressed={!placement.overview} onClick={()=>placement.showAll(false)}><Focus/>部件</button>
          <button type="button" aria-pressed={placement.overview} onClick={()=>placement.showAll(true)}><Box/>整柜</button>
        </div>:boardView&&<FacePicker root={setTray} boards={trial.sheet.boards} spec={trial.plan.spec} mounts={trial.plan.mounts} view={boardView} back={boardView.close}/>}
        {!selectedFace&&!placement?.draft&&<div className="mr-sights" role="group" aria-label="辅助查看">
        <button type="button" onClick={aim}><LocateFixed/>{baseView?"聚焦底座":"定位"}</button>
        <button type="button" aria-pressed={through} onClick={()=>{xray(!through);isolate(false);}}><Eye/>透视</button>
        <button type="button" aria-pressed={isolated} onClick={()=>{isolate(!isolated);xray(false);if(!isolated)aim();}}><Focus/>隔离</button>
        </div>}
      </div>
      {!baseView&&!pins&&!selectedFace&&!placement?.draft&&<div className="mr-camera">
        <Box/><select aria-label="观察方向" value={camera} onChange={e=>see(e.target.value)}>
          <option value="">{parameterView?"安装视角":"推荐视角"}</option>
          {parameterView&&<option value="plan">正俯视</option>}<option value="front">正视</option><option value="side">右视</option>
          <option value="top">俯看</option><option value="rear">背面</option><option value="bottom">仰看</option>
        </select>
      </div>}
      {original&&<span className="mr-original">原始位置</span>}
      {!selectedFace&&!parameterView&&!m.site&&((m.outfit?.kind==="weld"&&!original)||m.outfit?.kind==="slope")&&
        <RoofOrientation weld={m.outfit.kind==="weld"} correction={preview[m.id]??m.editionPose}/>}
    </>}
  </div>;
}

export function roofDirection(weld:boolean,correction:Correction=zero){
  const [,,,x,y,z]=correction;
  return x||y?"已翻转 · 请核对安装面":weld?
    ["门侧低 · 背侧高","右侧低 · 左侧高","门侧高 · 背侧低","右侧高 · 左侧低"][z]:
    ["开口朝后","开口朝左","开口朝前","开口朝右"][z];
}
function RoofOrientation({weld,correction}:{weld:boolean;correction?:Correction}){
  return <span className="mr-facing" aria-live="polite">{roofDirection(weld,correction)}</span>;
}

export function Sizes({s,dims,projectSize,change}:{s:Subject;dims:Dims;projectSize?:Dims;change:(value:Dims)=>void}){
  const update=(k:Dim,n:number)=>change({...dims,[k]:n});
  return <div className="mr-sizes">
    {dimensions.map(k=><NumberField key={k} size="sm" label={"柜"+dimLabels[k]} min={50} max={5000}
      value={dims[k]} step={1} scrub onValueChange={n=>update(k,n)}/>)}
    {projectSize&&<Button size="sm" variant="ghost" onClick={()=>change(projectSize)}>本柜尺寸</Button>}
    <Button size="sm" variant="ghost" onClick={()=>change(example(s))}>推荐尺寸</Button>
  </div>;
}
export function changeText(v:Correction=zero){
  const names=["右","后","上","绕横轴","绕深度轴","绕竖轴"];
  return v.map((n,i)=>!n?"":i>=3?names[i]+n*90+"°":(n>0?names[i]:["左","前","下"][i])+Math.abs(n)+" mm")
    .filter(Boolean).join(" · ")||"未偏移";
}
export function Adjust({parts,instance,moves,apply,together,sync,hideGroup}:{parts:Mount[];instance:number;moves:Changes;apply:(next:Changes)=>void;
  together:boolean;sync:(next:boolean)=>void;hideGroup?:boolean}){
  const curr=moves[instance]??zero;
  const revise=(f:(v:Correction)=>Correction)=>{
    const next={...moves};
    parts.forEach((_,i)=>{
      if(!together&&i!==instance)return;
      const v=f([...(moves[i]??zero)]);
      if(v.some(Boolean))next[i]=v;else delete next[i];
    });
    apply(next);
  };
  const change=(i:number,n:number)=>revise(v=>{
    v[i]=i<3?Math.max(-5000,Math.min(5000,Math.round((v[i]+n-curr[i])*100)/100)):(v[i]+n)%4;
    return v;
  });
  return <>
    {!hideGroup&&parts.length>1&&<label className="mr-all"><input type="checkbox" checked={together} onChange={e=>sync(e.target.checked)}/>
      同步调整本组 {parts.length} 件</label>}
    <h4>校正方向</h4>
    <div className="mr-turns">{["左右轴","前后轴","竖直轴"].map((label,i)=>
      <div key={label}><span>{label}</span><strong>{curr[i+3]*90}°</strong>
        <button type="button" aria-label={label+"反转 90 度"} onClick={()=>change(i+3,3)}>−90°</button>
        <button type="button" aria-label={label+"正转 90 度"} onClick={()=>change(i+3,1)}>+90°</button>
      </div>)}</div>
    <Button variant="secondary" size="sm" className="mr-flip" onClick={()=>change(5,2)}>前后调转 180°</Button>
    <h4>位置偏移 <small>mm</small></h4>
    <div className="mr-offsets">{["左右","前后","上下"].map((name,i)=>
      <div key={name}><span>{["左 −","前 −","下 −"][i]}</span>
        <NumberField label={name+"偏移"} size="sm" step={.1} largeStep={1} formatOptions={{maximumFractionDigits:1}} min={-5000} max={5000}
          value={curr[i]} onValueChange={n=>change(i,n)} limitHint={false}/>
        <span>{["+ 右","+ 后","+ 上"][i]}</span>
      </div>)}</div>
    <div className="mr-tip">拖动方向标微调 · {fixedToBody(parts[instance]??parts[0])?"以柜体正面为准":"以关门时为准，随门转动"}</div>
    <div className="mr-reset">
      <Button variant="ghost" size="sm" onClick={()=>revise(()=>[...zero])}>恢复原位</Button>
      <span><Check/>保存校正后仍可试装</span>
    </div>
  </>;
}
