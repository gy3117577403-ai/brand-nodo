import {useEffect,useMemo,useState,useRef} from "react";
import {Handles} from "./review-handles";
import {Box,Check,Eye,Focus,LocateFixed,RefreshCcw} from "lucide-react";
import Button from "./arc/button/button";
import {NumberField} from "./arc/number-field/number-field";
import {FittingStage} from "./fitting-stage";
import {outfitCodes} from "./outfit-layout";
import {ModelViewer} from "./price-model-viewer";
import {useAssemblyMeshes} from "./fitting-data";
import {fixedToBody,planAssembly,type Plan} from "./assembly-layout";
import {materialRequest,type PriceRecord} from "./price-library-api";
import {type Dim,type Mount,dimLabels,dimensions} from "./fitting-layout";
import {type Sheet} from "./bom-data";
import {identity,type Subject,type Dims,example} from "./mount-review";
import {zero,type Changes,type Correction} from "./review-pose";
import {errorText} from "./standard-config";

type TrialSheet=Sheet & {reviewPlate?:{width:number;depth:number;clearance:number;conflicts:number[]};
  reviewView?:import("./part-review-data").ReviewView};
export type Trial={sheet:TrialSheet;plan:Plan;pieces:Mount[];problem:string};
export function useTrialData(s:Subject,items:PriceRecord[],dims:Dims,previewMoves?:Changes){
  const [retry,again]=useState(0);
  const token=JSON.stringify([s.key,s.entry.stamp,dims,retry,previewMoves]);
  const [response,set]=useState<{token:string;data?:Trial;error?:string}>();
  useEffect(()=>{
    if(!s.ready)return;
    const request=new AbortController();
    const timer=setTimeout(async()=>{
      try{
        const sheet=await materialRequest<Sheet>("mount-trial",{...identity(s),dims,previewMoves},request.signal);
        if(request.signal.aborted)return;
        const plan=planAssembly(sheet,items);
        const pieces=plan.mounts.filter(m=>m.material.id===s.item.id);
        const error=plan.checks.find(q=>q.row.id===s.item.id)?.reason;
        if(!pieces.length)throw Error(error||"该规格未生成安装位置，请核对尺寸与依赖件。");
        const problem=error||pieces.find(m=>m.issue)?.issue||pieces.find(m=>m.outfit?.warning)?.outfit?.warning||"";
        set({token,data:{sheet,plan,pieces,problem}});
      }catch(e){if(!request.signal.aborted)set({token,error:errorText(e)});}
    },70);
    return ()=>{request.abort();clearTimeout(timer);};
  },[token,items]);
  const result=response?.token===token?response:undefined;
  const trial=result?.data;
  const mounts=trial?.plan.mounts??[];
  const {assets,errors,reload}=useAssemblyMeshes(mounts);
  const [unavailable,failed]=useState(false);
  const error=result?.error||Object.values(errors)[0]||(unavailable?"三维视图不可用，请重新加载。":"");
  const busy=s.ready&&!error&&(!trial||mounts.some(m=>!assets[m.material.id]));
  return {trial,assets,token,busy,error,ready:!!trial&&!busy&&!error,
    retry:()=>{failed(false);reload();again(n=>n+1);},failed:()=>failed(true)};
}

export function TrialStage({s,trialData,instance,pick,moves,original,adjust,all,apply}:{
  adjust:boolean;all:boolean;apply:(moves:Changes,first:boolean)=>void;
  s:Subject;trialData:ReturnType<typeof useTrialData>;instance:number;pick:(i:number)=>void;moves:Changes;original:boolean
}){
  const {trial,assets,error,busy,retry,failed}=trialData;
  const target=useRef<HTMLDivElement>(null);
  const parts=trial?.pieces??[],m=parts[instance]??parts[0];
  const [through,xray]=useState(false),[isolated,isolate]=useState(false),[focus,locate]=useState(0);
  const [camera,see]=useState("");
  const [opened,open]=useState<boolean>();
  const cam=m?.outfit?.face==="top"||m?.hardware==="ring"||m?.hardware==="plate"?"top":
    m?.hardware==="wall"?"rear":m?.outfit?"bottom":"auto";
  const needsOpen=m&&(!!m.inner||!!m.interior||!!m.crossbar||m.hardware==="plate"||!!m.direction||
    m.hardware==="hinge"||m.hardware==="tube"||(!fixedToBody(m)&&m.rule.side==="inside"));
  const preview=useMemo(()=>{
    const shifts:Changes={};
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
  },[moves,original,trial]);
  if(!s.ready)return <div className="mr-reference">
    <ModelViewer item={s.item}/>
    <span>原件视图 · {s.type}</span>
  </div>;
  const aim=()=>locate(n=>n+1);
  return <div className="mr-scene">
    {error?<div className="mr-message" role="alert">{error}<Button variant="secondary" onClick={retry}><RefreshCcw/>重试</Button></div>:
    busy||!trial||!m?<div className="mr-message" role="status"><span className="mr-spin"/>正在试装 {s.item.code===outfitCodes.weld?"防雨顶":s.item.name}</div>:
    <>
      <FittingStage spec={trial.plan.spec} mounts={trial.plan.mounts} selected={m} assets={assets} automatic
        reviewPose={{moves:preview,camera:camera||cam,handles:adjust&&!original?target:undefined,onError:failed}}
        select={id=>{const i=parts.findIndex(q=>q.id===id);if(i>=0)pick(i);}}
        inspection={{ids:[m.id],through,isolate:isolated,focus,locate:aim}}
        open={opened??!!needsOpen} setOpen={open} linkage={trial.sheet.linkage?.settings}/>
      {adjust&&!original&&<Handles target={target} instance={instance} parts={parts.length} moves={moves} all={all} apply={apply}
        axes={trial.sheet.reviewView?.seats[instance]?.axes.map(f=>f.axis)}/>}
      <div className="mr-sights" role="group" aria-label="辅助查看">
        <button type="button" onClick={aim}><LocateFixed/>定位</button>
        <button type="button" aria-pressed={through} onClick={()=>{xray(!through);isolate(false);}}><Eye/>透视</button>
        <button type="button" aria-pressed={isolated} onClick={()=>{isolate(!isolated);xray(false);if(!isolated)aim();}}><Focus/>隔离</button>
      </div>
      <div className="mr-camera">
        <Box/><select aria-label="观察方向" value={camera} onChange={e=>see(e.target.value)}>
          <option value="">推荐视角</option><option value="front">正视</option><option value="side">右视</option>
          <option value="top">俯看</option><option value="rear">背面</option><option value="bottom">仰看</option>
        </select>
      </div>
      {original&&<span className="mr-original">原始位置</span>}
      {((m.outfit?.kind==="weld"&&!original)||m.outfit?.kind==="slope")&&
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
