import {useState} from "react";
import {ArrowLeft,Box,Scan} from "lucide-react";
import Button from "./arc/button/button";
import {PanelMenu} from "./mount-board-picker";
import {sides} from "./outfit-layout";
import {partTitle} from "./part-review-data";
import type {SampleHosts} from "./mount-sample-hosts";
import Segments from "./arc/segmented-control/segmented-control";
import {FittingStage} from "./fitting-stage";
import {mountingFace,type Surface} from "./datum-layout";
import {surfaceName,type Binding,type Design} from "./mount-registry";
import type {Spec,Mount} from "./fitting-layout";
import {boardNames,doorPanel,faceTitle,installedFace,openForFace,type BoardFace,type BoardView} from "./mount-faces";
import type {Data} from "./mount-review";
import "./mount-faces.css";

export function useBoardInspection(key:string,enabled:boolean){
  const [selection,set]=useState<{key:string;value:BoardFace}>();
  if(selection&&(!enabled||selection.key!==key))set(undefined);
  if(!enabled)return;
  return {value:selection?.key===key?selection.value:undefined,close:()=>set(undefined),
    pick:(value:BoardFace)=>set({key,value})};
}
export type Inspector=(NonNullable<ReturnType<typeof useBoardInspection>>&{moving?:string})|undefined;

export function locationValue(title:string,view:Inspector,m?:Mount,s?:Spec){
  const v=view&&m&&s&&installedFace(m,s);
  if(!v||!view)return title;
  const name=boardNames[v.board]+faceTitle(v);
  // Never offer a link to a different face from the one named by this row.
  if(title.split(" · ")[0]!==name)return title;
  return <Button type="button" variant="ghost" size="sm" title={"查看"+name} className="mf-location"
    onClick={()=>view.pick(v)}><Scan/>{title}</Button>;
}

function Side({value,pick,binding}:BoardView&{binding?:Binding}){
  if(!value)return null;
  const faces=binding?.faces;
  if(faces?.length===1||value.board==="mount")
    return <span className="mf-side-label">{faceTitle(value)}</span>;
  return <Segments className="mf-side" label="查看安装面" value={value.inside?"in":"out"}
    options={[{value:"out",label:"外侧"},{value:"in",label:"内侧"}]}
    onValueChange={v=>pick({...value,inside:v==="in"})}/>;
}

export function FacePicker({view,spec,mounts,back,boards,root}:{
  view:BoardView;spec:Spec;mounts:Mount[];back:()=>void;boards?:Binding[];root:(el:HTMLDivElement|null)=>void
}){
  return <div className="mf-picker">
    <PanelMenu root={root} view={view} boards={boards} spec={spec} mounts={mounts}/>
    {view.value&&<>
      <Side {...view} binding={boards?.find(b=>b.id===view.value?.board)}/>
      {!view.moving&&<Button type="button" variant="ghost" size="sm" className="mf-return" onClick={back}
        aria-label="返回试装" title="返回试装"><ArrowLeft/><span className="mf-return-label">返回试装</span></Button>}
    </>}
  </div>;
}

// The directory model uses the existing AE preview presets; it is not a material trial.
// Panel IDs drive the material filter. The face is view state only.
type Preview={data:Data;view:BoardView;design?:Design;spec?:Spec;hosts:SampleHosts;
  current?:string;tray:HTMLDivElement|null;side:string;switchSide:(side:string)=>void};
export function DirectoryModel(props:Preview){
  if(!props.spec)return <div className="mf-model mf-unavailable">该柜型暂无三维样板</div>;
  return <CabinetSample {...props} spec={props.spec}/>;
}
function CabinetSample({data,view,design,spec,hosts,current,tray,side,switchSide}:Preview&{spec:Spec}){
  const {value}=view;
  const dual=design?design.leaves>1:spec.model==="AE-202";
  const selected=design?.boards.find(b=>b.id===value?.board);
  const binding=selected??(value?.board==="door"?design?.boards.find(b=>b.type==="door"):undefined);
  const inner=value?.board==="inner";
  const mount=current?hosts.parts[current]:undefined;
  const host=mount?.outfit?mount:undefined;
  const ref=host&&data.directory.registry?.models[host.material.id];
  const available=ref?.windows;
  const windowPick=host&&available?.length?{parent:host.id,turn:host.editionPose?.[5]??0,
    side:available.includes(side)?side:available[0],pick:(v:string)=>{if(available.includes(v))switchSide(v);}}:undefined;
  const pending=current&&hosts.loading.includes(current);
  const unavailable=!!(value&&design&&!binding)||inner&&!mount||!!current&&hosts.failed.includes(current);
  const plane=binding?.profile?data.directory.registry?.planes[binding.profile]?.[binding.type]:undefined;
  const face=value&&!inner&&!unavailable?mountingFace(spec,doorPanel(value.board)?"door":value.board as Surface,plane):undefined;
  const dimensions=face?[face.width,face.height]:inner?mount?.inner?.size.slice(0,2):undefined;
  const sizes=dimensions?.map(n=>Number(n.toFixed(3))).join(" × ");
  const axes=face?[face.u,face.v].map(v=>v.x?"左右":v.y?"前后":"上下").join(" × "):"左右 × 上下";
  const [manual,open]=useState<{value?:BoardFace;open:boolean}>();
  const opened=manual&&manual.value===value?manual.open:!!value&&openForFace(value);
  const title=host?ref?.family??partTitle(host.material):selected?.name??(value?boardNames[value.board]:"整柜");
  return <section className="mf-model" aria-label="三维选板">
    <header>
      <strong title={host?partTitle(host.material):undefined} aria-live="polite"><Box size={16}/>{title}</strong>
      {windowPick?<Segments label="选择底座安装窗口" className="mf-side mg-windows"
        value={windowPick.side} options={available!.map(key=>({value:key,label:sides[key]+"窗"}))}
        onValueChange={windowPick.pick}/>:host&&ref?.support?
        <span className="mf-side-label">{surfaceName(ref.support)}{ref.side==="inside"?"内侧":"外侧"}</span>:
        !unavailable&&<Side {...view} binding={binding}/>}
    </header>
    <div className="mf-canvas">
      <FittingStage spec={spec} mounts={mount?[mount]:[]} assets={hosts.assets} automatic compact
          panelTray={{root:tray,extras:hosts.parts}} windowPick={windowPick}
          boardView={{...view,value:unavailable?undefined:value,mini:true,assembly:host?.id}}
          select={()=>{}} open={opened} setOpen={openNow=>{
            if(value&&doorPanel(value.board))view.pick({...value,inside:openNow});
            else open({value,open:openNow});
          }}/>
      {(pending||unavailable)&&<div className="mg-status" role="status">{pending?"加载部件…":"暂无三维样板"}</div>}
    </div>
    <span className="mf-caption">{dual?"双开门":spec.hinge==="left"?"单开门 · 左开":"单开门 · 右开"} · 样板</span>
    <div className="mb-plane">
      {host?.outfit?<><span>{windowPick?"底座 · "+sides[windowPick.side]+"窗":"部件尺寸"}</span>
        <b>{[host.outfit.width,host.outfit.depth,host.outfit.height].map(n=>+n.toFixed(3)).join(" × ")} mm</b></>:
        sizes&&!unavailable?<><span>{dual&&value?.board==="door"?"单扇":"安装面"} · {axes}</span><b>{sizes} mm</b></>:
        <><span>柜体尺寸</span><b>{spec.width} × {spec.height} × {spec.depth} mm</b></>}
    </div>
  </section>;
}
