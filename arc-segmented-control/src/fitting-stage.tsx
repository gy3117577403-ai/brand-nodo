import {pickParent,frameOverlay,type FaceHit,type FacePick} from "./mount-parent-pick";
import {projectRoof} from "./mount-roof-labels";
import {projectMeasure} from "./cabinet-measure";
import {useWork,type CameraState} from "./ae-workflow";
import {adjustPose,reviewBase,type Changes} from "./review-pose";
import {projectHandles} from "./review-handles";
import {isStructure,structureGroup,braceId,stripId} from "./assembly-structure";
import { selectionPass, type Inspection } from "./assembly-highlight";
import {buildRig,focusPoint,type Library,type ControlScene} from "./control-rig";
import {enabled,limitAngles,spin,controlId,type Spot} from "./control-layout";
import {trialObject,type TrialOverlay} from "./reference-trial";
import {useControlAssets} from "./control-assets";
import {crossFrame,crossMarkers} from "./crossbar-geometry";
import type {CrossMode} from "./crossbar-layout";
import type {InnerView} from "./inner-door-layout";
import {placeInner} from "./inner-door-geometry";
import {hasSheetFinish,sheetFinish} from "./sheet-finish";
import {insideMarkers,insidePlane,insideShell,type InsideView} from "./interior-geometry";
import {side,atFace} from "./interior-layout";
import { useLayoutEffect, useRef, useState } from "react";
import * as T from "three";
import { DoorClosed, DoorOpen, Focus, LockKeyhole, LockKeyholeOpen, Maximize, Minus, Plus, RotateCcw, Ruler } from "lucide-react";
import type { LinkSettings } from "./ae-linkage";
import { frontOf, previewLimit, isJoint, type HingeView, type Angles } from "./hinge-layout";
import { isolateJoint, jointGeometry } from "./hinge-geometry";
import {outfitPlate,positionOutfit} from "./outfit-geometry";
import {fixingCamera,fixingPlane,fixingPlate,type FixView} from "./fixing-geometry";
import { fixedToBody } from "./assembly-layout";
import type { CabinetHole } from "./engineering-api";
import { defaultMotion, rodPosition, swing, type TrialMotion } from "./lock-motion";
import { drive, flagContact } from "./lock-rig";
import { playback, type InnerDrive, type Reading } from "./lock-playback";
import { paintSection } from "./lock-section";
import { LockTools, Risk, type LockView } from "./lock-motion-controls";
import { kindOf } from "./lock-pattern";
import {readAssembly,rememberPiece,type Piece,type AssemblySource} from "./explosion-scene";
import {explosionViewer,type Connect} from "./explosion-viewer";
import { accessory, disposeTree, enclosure, locate, lockDoors, sealPaths, type Doors } from "./fitting-geometry";
import {paintBoards,type Tray} from "./mount-board-thumbs";
import {boardCamera,installedFace,doorPanel,faceLayer,hitBoard,pickBoard,windowAt,type BoardView,type BoardFace} from "./mount-faces";
import {mountingFace} from "./datum-layout";
import { guide, panelSize, positionRule, type Hand, type MeshData, type Mount, type Rule, type Spec } from "./fitting-layout";

export type Spotlight={review?:string; ghost?:Mount; clear?:boolean; showMark?:boolean; key:string;other?:string;
  contact?:import("./lock-clearance").Contact;previewPose?:import("./lock-motion").Pose;wide?:boolean};
export type SceneProps = {
  releaseOnUnmount?:boolean;
  assemblySource?:AssemblySource;
  boardView?:BoardView;
  panelTray?:Tray;
  parentPick?:FacePick;
  windowPick?:import("./mount-placement").WindowPick;
  reviewPose?:{basePin?:number;parameterView?:boolean;roofLabels?:{target:{readonly current:HTMLDivElement|null};part:import("./outfit-layout").OutfitPart};
    moves:Changes;camera:string;handles?:Parameters<typeof projectHandles>[0];onError:()=>void;
    pins?:{target:{readonly current:HTMLDivElement|null};points:{x:number;y:number;z?:number}[];margin?:number}};
  spotlight?:Spotlight;
  inspection?:Inspection;
  /** Report an actual geometry hit, including after async mesh loading. */
  onInspectionMatch?:(found:boolean)=>void;
  /** Reuse the active list so a pick can't open an option editor in review. */
  materialTargets?:ReadonlySet<string>;
  hiddenTrial?:string[];
  spec: Spec; cabinet?: MeshData; assets: Record<string, MeshData>; mounts: Mount[]; selected?: Mount;
  select: (id: string) => void; change?: (rule: Rule) => void; open: boolean; setOpen: (value: boolean) => void;
  manualHoles?:CabinetHole[]; bare?:boolean; lockOnly?:boolean;allowBox?:boolean;
  hingeView?:HingeView; viewHinge?:(view:HingeView)=>void; linked?:boolean; angles?:Angles; onShiftHinge?:(m:Mount,z:number)=>void;
  fixView?:FixView; viewFix?:(v:FixView)=>void; onFix?:(item:Mount,x:number,y:number,snap:boolean)=>void;
  onFace?:(face:string)=>void;
  controls?:ControlScene;sample?:TrialOverlay;hideDoorButton?:boolean;
  crossView?:CrossMode;onCross?:(m:Mount,lift:number,offset:number,snap:boolean)=>void;
  innerView?:InnerView;onOuterReady?:(ready:boolean)=>void;
  innerDrive?:InnerDrive;
  insideView?:InsideView;onFlat?:(flat:boolean)=>void;onInside?:(m:Mount,across:number,along:number,snap:boolean)=>void;
  linkage?:LinkSettings; highlightFoam?:boolean; onLift?:(y:number)=>void;
  automatic?: boolean; focusField?: (key: "x" | "y") => void; compact?: boolean;
};
type Pointer = { parentHit?:FaceHit;windowSide?:string;board?:BoardFace; x: number; y: number; yaw: number; pitch: number; center: T.Vector3; hand?: Hand; hit?: string;
  device?:Spot;surface?:string; item?: Mount; local?: T.Vector3; moved: boolean; mode: "pan" | "rotate" | "move" };

type StageInput=SceneProps & {references:Library;trial:TrialMotion;lockView:LockView;released:boolean;innerOpen:boolean};
function visibleControlPlan(props:SceneProps,view:LockView){
  const plan=props.controls?.plan??props.spec.structure?.controls;
  return plan&&enabled(plan.config)&&(!props.innerView||props.innerView.mode==="cabinet")&&
    !props.insideView&&!props.crossView&&!props.fixView&&!props.hingeView&&view==="whole"?plan:undefined;
}
function renderStage(canvas: HTMLCanvasElement, overlay: SVGSVGElement, section:HTMLCanvasElement,
                     first: StageInput,report:(r:Reading)=>void,marks:HTMLDivElement) {
  const player=playback(report);
  let reported: { listener:SceneProps["onInspectionMatch"]; found:boolean } | undefined;
  const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer:true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(-1,1,1,-1,.1,80000);
  camera.up.set(0,0,1);
  const light = new T.DirectionalLight(0xfffaf3, 2.15);
  const fill = new T.DirectionalLight(0xd6eeff, 1.05);
  const inspection=new T.DirectionalLight(0xf3f9ff,1.4);
  scene.add(inspection,inspection.target);
  light.castShadow = true;
  light.shadow.mapSize.set(1536,1536);
  light.shadow.bias = -.00035;
  light.shadow.normalBias = .85;
  scene.add(new T.HemisphereLight(0xf3f8ff,0xc0cddd,1.62), light, light.target, fill, fill.target);
  const floor = new T.Mesh(new T.PlaneGeometry(40000,40000), new T.ShadowMaterial({ color: 0x4f677c, opacity: .15 }));
  floor.receiveShadow = true;
  floor.position.z = -4;
  scene.add(floor);
  const ray = new T.Raycaster();
  const center = new T.Vector3(), pan = new T.Vector3();
  let props = first;
  let base: T.Group | undefined, doors: Doors = {},sample:T.Group|undefined;
  const pieces = new Map<string,Piece>();
  // Visual interpolation only. The saved stations and the exported pose are exact.
  const wallTurns=new Map<string,{start:number;from:T.Quaternion;to:T.Quaternion;offset:T.Vector3;target:T.Vector3}>();
  let rig:ReturnType<typeof buildRig>|undefined, rigKey="",wasPose="";
  let joints:T.Group[]=[], jointsKey="";
  const canShift=(m?:Mount)=>!!props.onShiftHinge && !!m && (!!m.end||!!props.inspection) && m.hardware==="hinge";
  let inspectionPlate:T.Group|undefined, plateKey="";
  let outline:T.Group|undefined;
  const canFix=(m?:Mount)=>!!m?.fix&&!!props.onFix||!!m?.interior&&!!props.onInside||
    !!m?.crossbar&&!!props.onCross&&props.crossView!=="points";
  let paths:T.Mesh[]=[], pathKey="";
  const colors=selectionPass();
  let closeUp=false;
  const originals=new Map<string,()=>void>();
  // The same rule can yield a different solid on a resized cabinet or parent.
  // Include the resolved segments and local overlay, not only the saved inputs.
  const shape=(m:Mount)=>m.siteInner?JSON.stringify([m.siteInner,m.material.fitting?.datum]):m.pose?.profile?JSON.stringify([m.material.fitting?.datum,m.pose.profile.stretch,
    m.pose.profile.u,m.pose.profile.v,m.pose.rect,m.pose.x,m.pose.y]):m.site||m.memberSites||m.carrier?JSON.stringify([m.site?.role,m.material.fitting?.datum,m.outfit,m.size,m.memberSites&&Object.keys(m.memberSites)]):m.pose?JSON.stringify([m.material.fitting?.datum,m.material.fitting?.canopy]):m.crossbar?JSON.stringify([m.crossbar.position.support,props.spec.width,props.spec.frameGauge]):m.fastening?JSON.stringify([m.fastening,props.spec.gauge]):m.inner?JSON.stringify([m.inner,m.innerAssets?.map(a=>[a.id,!!props.assets[a.id]])]):m.outfit?JSON.stringify([m.outfit,m.baseHeight]):m.hardware==="seal"?m.size.join("/"):m.direction?JSON.stringify([m.h,m.guide?.rule]):"";
  const canMove=(m?:Mount)=>!!props.change && (!props.parentPick||m?.id===props.selected?.id&&!props.parentPick.point)&& (!props.boardView?.moving||m?.id===props.boardView.moving) && (!props.lockOnly || ((!!kindOf(m)||props.allowBox&&!!m?.fastening)&&m?.id===props.selected?.id));
  const canLift=(m?:Mount)=>!!props.onLift && !!m?.material.modelCode?.startsWith("JN-MS821-");
  let w = 1, h = 1, magnification = 1, az = 0, pitch = .18, door = first.open ? 1 : 0, guides = !first.automatic;
  let drag: Pointer | undefined, frame = 0, last = 0, disposed = false;
  let exploded:ReturnType<Connect>|undefined;
  // Pin the close-up camera to the point picked at zoom time. Dragging a part must not move its own coordinate frame.
  let focus: Pick<Mount,"x"|"y"> | undefined;
  const point = (v: T.Vector3) => {
    const q = v.project(camera);
    return [(1+q.x)*w/2, (1-q.y)*h/2];
  };
  const hand = () => props.selected?.hand ?? props.spec.hinge;
  let previousView:{az:number;pitch:number;pan:T.Vector3;zoom:number;closeUp:boolean}|undefined;
  let windowSide:string|undefined,parentHit:FaceHit|undefined;
  let datumOverlay:ReturnType<typeof frameOverlay>|undefined;
  let faces:ReturnType<typeof faceLayer>|undefined,hoverBoard:BoardFace|undefined;
  let turn:{start:number;az:number;pitch:number;dx:number;dy:number}|undefined;
  function home() {
    turn=undefined;
    closeUp=false;
    az = props.spec.model === "AE-202" ? -.115 : (hand() === "right" ? -.32 : .32);
    pitch = .175;
    magnification = 1;
    focus = undefined;
    pan.set(0,0,0);
    if(props.inspection?.ruler){
      [az,pitch]=props.inspection.ruler.angle;
      return;
    }
    const localFace=props.parentPick&&props.selected?.rule.frame;
    if(localFace){
      const [x,y,z]=localFace.n;
      az=Math.atan2(x,-y)+.23;pitch=T.MathUtils.clamp(Math.asin(T.MathUtils.clamp(z,-1,1))+.12,-1.23,1.23);
      closeUp=!!props.inspection?.isolate;
      return;
    }
    if(props.windowPick?.side){
      const {side,turn}=props.windowPick;
      az=(["front","right","back","left"].indexOf(side)+turn)*Math.PI/2+.36;pitch=.12;
      return;
    }
    if(props.boardView?.value){
      [az,pitch]=boardCamera(props.boardView.value,props.spec,props.open);
      return;
    }
    if(props.boardView?.mini){az=.55;pitch=props.boardView.assembly ? .58 : .35;return;}
    if(props.sample){az=props.sample.rear?Math.PI-.3:.23;pitch=.12;}
    if(props.reviewPose){
      const mode=props.reviewPose.camera;
      const item=props.selected;
      if(mode==="window"&&item?.outfit?.side){
        az=(["front","right","back","left"].indexOf(item.outfit.side)+(item.editionPose?.[5]??0))*Math.PI/2+.44;
        pitch=-.22;
      }
      if(mode==="auto"&&item?.pose){
        const face=installedFace(item,props.spec);
        if(face&&!doorPanel(face.board)){
          [az,pitch]=boardCamera(face,props.spec,props.open);
          if(face.inside){az*=.35;pitch*=.35;}
        }
      }
      if(mode==="drive"){closeUp=true;az=(item?.hand==="right"?-1:1)*.58;pitch=.07;}
      if(mode==="rear"){az=Math.PI+.37;pitch=.22;}
      if(mode==="top"){az=.82;pitch=.49;}
      if(mode==="installation"){az=.34;pitch=.88;}
      if(mode==="plan"){az=0;pitch=Math.PI/2-.00001;}
      if(mode==="roof"){az=props.reviewPose.parameterView ? .16 : .32;pitch=1.06;}
      if(mode==="side"){az=Math.PI/2-.14;pitch=.1;}
      if(mode==="left"){az=-Math.PI/2+.14;pitch=.1;}
      if(mode==="under"){az=.32;pitch=-1.06;}
      if(mode==="oblique"){az=.29;pitch=.16;}
      if(mode==="bottom"){az=.55;pitch=-.38;}
      if(mode==="plinth-mount"){az=.48;pitch=-.57;}
      if(mode==="plinth-width"){az=.04;pitch=-.32;}
      if(mode==="plinth-depth"){az=1.45;pitch=-.36;}
      if(mode==="plinth-full"){az=.38;pitch=-.17;}
      if(mode==="plinth-holes"){az=0;pitch=-Math.PI/2+.00001;}
      if(mode==="front"){az=0;pitch=0;}
      return;
    }
    if(props.controls){
      const {mode,active,plan}=props.controls;
      if(mode==="marks"){az=0;pitch=-Math.PI/2+.00001;}
      else if(mode==="detail"&&active){
        az=(active.item==="light"?.14:active.item==="sensor"?.64:active.item==="lift"?2.04:.53)*spin(plan.leaves[active.index].hand);
        pitch=active.item==="light"?-.56:active.item==="sensor"?-.3:.5;
      }else {pitch=-.115;az=props.spec.model==="AE-202"?-.06:(hand()==="right"?-.25:.25);}
      return;
    }
    const {hingeView,selected}=props;
    if(props.crossView){
      if(props.crossView==="front"){az=0;pitch=0;}
      if(props.crossView==="side"){az=Math.PI/2;pitch=0;}
      if(props.crossView==="points"){az=.16;pitch=.22;}
      return;
    }
    if(props.innerView){
      az=props.innerView.mode==="studs"?.34:(props.spec.hinge==="right"?-.24:.24);
      pitch=props.innerView.mode==="studs"?.12:.16;
      return;
    }
    if(props.insideView){
      const {face,flat}=props.insideView;
      az=side(face)?(face==="right"?-1:1)*(flat?Math.PI/2:.53):.37;
      pitch=side(face)?(flat?0:.2):(face==="top"?-1:1)*(flat?Math.PI/2-.00001:.47);
      if(flat&&!side(face))az=0;
      return;
    }
    if(selected?.interior){
      const face=selected.interior.position.face;
      az=face==="right"?-.45:face==="left"?.45:.12;
      pitch=side(face)?.13:face==="top"?-.36:.36;
    }
    if(props.fixView&&selected?.outfit){
      const top=selected.outfit.face==="top",holes=props.fixView==="holes";
      const side=selected.outfit.side;
      az=holes?0:(side?(["front","right","back","left"].indexOf(side)+(selected.editionPose?.[5]??0))*Math.PI/2:0)+.48;
      pitch=holes?(top?1:-1)*(Math.PI/2-.0001):top?.49:props.fixView==="split"?-.37:.16;
      if(props.fixView!=="whole")focus={x:selected.x,y:selected.y};
    }
    if(props.inspection&&selected?.fix?.wallSeat){az=Math.PI+.24;pitch=.14;}
    if(props.fixView&&selected?.fix){
      [az,pitch]=fixingCamera(selected.fix.kind,props.fixView);
      if(props.fixView!=="whole")focus={x:selected.x,y:selected.y};
    }
    if(hingeView && hingeView!=="cabinet" && selected){
      focus={x:selected.x,y:selected.y};
      az=hingeView==="holes"?0:(selected.hand==="left"?-.78:.78);
      pitch=hingeView==="holes"?0:.18;
    }
  }
  function guideLines() {
    const m = props.selected;
    const group = m && doors[m.hand];
    const sideDrag=m?.crossbar&&canFix(m)&&props.crossView==="side";
    const handle=m?.fix&&canFix(m)&&props.fixView==="whole";
    overlay.classList.toggle("fix-guide",!!handle||!!sideDrag);
    if(m&&(sideDrag||handle)){
      const q=m.fix;
      const [cx,cy]=point(q?new T.Vector3(q.x,q.y,q.z):new T.Vector3(...m.crossbar!.centre));
      const dot=overlay.children[2];
      overlay.style.visibility=!q||(q.kind==="wall"?Math.cos(az)<-.08:pitch>.08)?"visible":"hidden";
      overlay.style.color=m.issue?"#bd4d32":"#106c73";
      dot.setAttribute("transform","translate("+cx+" "+cy+")");
      dot.setAttribute("visibility","inherit");
      dot.children[0].setAttribute("d","");
      return;
    }
    const visible = props.lockView!=="inside" && props.lockView!=="section" && !!m && !m.pose && !m.hardware && group && guides && !props.boardView?.value &&
      !props.bare && (props.lockView==="front" || (m.rule.side === "inside" ? door > .84 : door < .3));
    overlay.style.visibility = visible ? "visible" : "hidden";
    if (!visible || !group || !m) return;
    const screen = (x: number, y: number) => point(group.localToWorld(new T.Vector3(x,0,y)));
    const [cx, cy] = screen(m.x,m.y);
    const [xx, xy] = screen(m.x + 1, m.y);
    if (Math.abs(xx - cx) < .05 && Math.abs(xy - cy) < .05) { overlay.style.visibility="hidden"; return; }
    const lock = m.profile === "lock";
    const lockEdge = lock ? Math.abs(screen(m.x+m.w/2,m.y)[0]-cx) : 0;
    const gripY = lock ? Math.min(h-15,Math.max(16,Math.max(cy+34,screen(m.x,m.y-m.h/2)[1]+23))) : cy;
    const color = m.issue ? "#b63b32" : "#106c73";
    overlay.style.color = color;
    for (const horizontal of [true,false]) {
      const g = overlay.children[horizontal ? 0 : 1];
      const { origin, end, label } = guide(m, props.spec, horizontal);
      const height = m.y + m.h/2 + 20;
      const a = horizontal ? screen(origin,height) : screen(m.x,origin);
      const b = horizontal ? screen(end,height) : screen(m.x,end);
      const c = horizontal ? screen(end,m.y + m.h/2) : screen(m.x,m.y);
      if (label === "居中") {
        const extent = panelSize(props.spec);
        const p = horizontal ? screen(m.x,0) : screen(0,m.y);
        const q = horizontal ? screen(m.x,extent.height) : screen(extent.width,m.y);
        g.children[0].setAttribute("d","M"+p.join(",")+" L"+q.join(","));
      } else {
        g.children[0].setAttribute("d","M"+a.join(",")+" L"+b.join(",")+(horizontal ? " L"+c.join(",") : ""));
      }
      const lx = horizontal ? (a[0]+b[0])/2 : b[0] + (lock ? (m.hand === "right" ? 1 : -1)*(lockEdge+50) : m.hand === "right" && door>.7 ? 42 : -42);
      const ly = horizontal ? (a[1]+b[1])/2-11 : (a[1]+b[1])/2;
      const x = Math.max(38, Math.min(w-38,lx)), y = Math.max(16, Math.min(h-16,ly));
      g.children[1].setAttribute("d","M"+b.join(",")+" L"+x+","+y);
      g.children[2].setAttribute("cx",String(b[0]));
      g.children[2].setAttribute("cy",String(b[1]));
      g.children[3].setAttribute("transform","translate("+x+" "+y+")");
      g.children[3].children[1].textContent = label;
    }
    const dot = overlay.children[2];
    dot.setAttribute("transform","translate("+cx+" "+gripY+")");
    dot.children[0].setAttribute("d",lock ? "M0 -12V"+(cy-gripY+Math.max(4,lockEdge)) : "");
    dot.setAttribute("visibility",props.change || canLift(m) ? "inherit" : "hidden");
  }

  // Follow the second slot on each rigid strap. Keep the two labels on opposite
  // sides when the guide pins approach each other at maximum stroke.
  function rodMarks(release:number,cut?:{x:number;y:number;scale:number}) {
    const m=props.selected;
    const visible=m&&kindOf(m)==="MS821"&&(cut||props.lockView==="inside");
    marks.hidden=!visible;
    if(!visible)return;
    for(const dir of [1,-1]) {
      const tag=marks.children[dir===1?0:1] as HTMLElement;
      const rod=props.mounts.find(p=>p.direction===dir && p.hand===m.hand);
      tag.hidden=!rod||!pieces.has(rod.id);
      if(!rod||tag.hidden)continue;
      const {x,y,z}=rodPosition(props.spec,rod,release,props.trial);
      const height=z+dir*(40.5-rod.h/2);
      const [px,py]=cut?[cut.x+y*cut.scale,cut.y+(m.y-height)*cut.scale]:
        point(doors[rod.hand]!.localToWorld(new T.Vector3(x,y,height)));
      const left=dir===1;
      const span=left?px:w-px;
      if(py<61 || py>h-60 || span<94){tag.hidden=true;continue;}
      tag.style.left=px+"px";tag.style.top=py+"px";
      tag.style.width=Math.min(155,span-8)+"px";
      tag.lastElementChild!.textContent=(left?"上杆 ↓ ":"下杆 ↑ ")+Number((release*props.trial.stroke).toFixed(1))+" mm";
    }
  }
  const mist=new T.MeshBasicMaterial({color:0x839cac,opacity:.095,transparent:true,side:T.DoubleSide,depthWrite:false});
  const red=new T.MeshStandardMaterial({color:0xdd4729,roughness:.62,side:T.DoubleSide});
  const amber=new T.MeshStandardMaterial({color:0xffb121,roughness:.62,side:T.DoubleSide});
  const secondaryInk=new T.MeshStandardMaterial({color:0xffb121,roughness:.62,side:T.DoubleSide,transparent:true,opacity:.67,depthWrite:false});
  const violet=new T.MeshStandardMaterial({color:0x753ae8,emissive:0x4214a0,polygonOffset:true,polygonOffsetUnits:-3,polygonOffsetFactor:-1,roughness:.55,side:T.DoubleSide});
  const violetSheet=sheetFinish(violet.clone());
  const passed=new T.MeshStandardMaterial({color:0x13966e,roughness:.62,side:T.DoubleSide});
  // Archived CAD combines several folds in one mesh. Tint only the front return
  // near the recorded frame contact, leaving the original CAD geometry untouched.
  const frameInk=new T.MeshBasicMaterial({color:0xffad19,side:T.DoubleSide,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2});
  const ghostInk=new T.MeshBasicMaterial({color:0x8266b3,transparent:true,opacity:.19,depthWrite:false});
  const target=document.createElement("span");
  target.className="fit-contact-target";target.hidden=true;target.setAttribute("aria-hidden","true");
  canvas.parentElement!.appendChild(target);
  let before:T.Group|undefined,ghostSource:T.Group|undefined;
  // A replacement uses a different asset. Never stretch its mesh to suggest
  // the original length. Own and release this one preview independently.
  let oldModel:T.Group|undefined;
  let frameFrom:{at:T.Vector3;unit:number;start:number}|undefined,priorUnit=0;
  function highlighted(p:Spotlight){
    const primary=new Set<T.Object3D>(),secondary=new Set<T.Object3D>();
    const bounds=new T.Box3(),partner=new T.Box3();
    const both=p.review&&!p.contact&&p.other&&pieces.has(p.key)&&pieces.has(p.other);
    const match=(o:T.Object3D,key:string)=>{
      const data=o.userData;
      return (key==="foam"&&o.name==="foam")||data.frame===key||data.item===key||pieces.get(key)?.object===o||data.pick===key||
        (data.control&&controlId(data.control)===key)||
        (key==="diagram"&&data.pick==="l0")||(data.pick&&key==="panel/"+data.pick)||
        (key==="panels"&&/^[lv]/.test(data.pick??""))||(key==="entry"&&data.entry!=null)||
        (key==="vent"&&/^v/.test(data.pick??""))||data.control?.item===key;
    };
    base?.traverseVisible(o=>{
      const group=match(o,p.key)?primary:p.other&&match(o,p.other)?secondary:undefined;
      if(group){
        if(!p.review||group===primary)bounds.expandByObject(o);
        else if(both)partner.expandByObject(o);
        o.traverseVisible(q=>group.add(q));
      }
    });
    const overlap=bounds.clone().intersect(partner);
    if(both&&!partner.isEmpty())bounds.union(partner);
    const center=p.contact?.spot?new T.Vector3(...p.contact.spot):bounds.getCenter(new T.Vector3());
    const radius=p.contact?.spot?(p.review?Math.min(245,Math.max(125,bounds.getSize(new T.Vector3()).length()*.57)):92):Math.min(Math.max(85,bounds.getSize(new T.Vector3()).length()*.52),Math.max(props.spec.height,props.spec.width)*.58);
    return !primary.size&&!secondary.size&&!p.contact?.spot?undefined:{primary,secondary,center,radius,pin:overlap.isEmpty()?center:overlap.getCenter(new T.Vector3())};
  }
  let painted:Tray|undefined;
  function render(time: number) {
    frame = 0;
    if (disposed || !base || exploded) return;
    const { spec, selected } = props;
    const { width, height, depth } = spec;
    const instant=!last || matchMedia("(prefers-reduced-motion: reduce)").matches;
    if(turn){
      const t=instant?1:T.MathUtils.clamp((time-turn.start)/295,0,1);
      const eased=t*t*(3-2*t);
      az=turn.az+turn.dx*eased;pitch=turn.pitch+turn.dy*eased;
      if(t<1)draw();else turn=undefined;
    }
    const {pose:currentPose,innerPose,hit,changed,playing}=player.tick(instant?Infinity:Math.max(0,Math.min(55,time-last)));
    const requested=props.spotlight?.previewPose??props.spotlight?.contact?.pose??currentPose;
    const pose={...requested,left:previewLimit(spec,requested.left),right:previewLimit(spec,requested.right)};
    if(changed||props.spotlight?.previewPose)renderer.shadowMap.needsUpdate=true;
    if(playing)draw();
    last=time;
    door=Math.max(pose.left,pose.right)/previewLimit(spec,swing);
    if (doors.left) doors.left.parent!.rotation.z = -T.MathUtils.degToRad(pose.left);
    if (doors.right) doors.right.parent!.rotation.z = T.MathUtils.degToRad(pose.right);
    for(const m of props.mounts) {
      const object=pieces.get(m.id)?.object;
      if(!object)continue;
      const swivel=wallTurns.get(m.id);
      if(swivel){
        const t=instant?1:T.MathUtils.clamp((time-swivel.start)/200,0,1);
        const ease=t*t*(3-2*t);
        object.quaternion.slerpQuaternions(swivel.from,swivel.to,ease);
        object.children[0].position.lerpVectors(swivel.offset,swivel.target,ease);
        if(t<1)draw(true);else wallTurns.delete(m.id);
      }
      if(props.reviewPose)originals.get(m.id)?.();
      if(props.innerDrive&&m.inner?.kind==="leaf"){
        const {pivot,hand}=props.innerDrive;
        placeInner(object,m.inner,{mode:"cabinet",pivot,angle:innerPose[hand]},innerPose.release);
      }
      drive(object,m,spec,pose.release,props.trial);
      const correction=props.reviewPose?.moves[m.id];
      if(correction)adjustPose(object,correction);
      flagContact(object,hit?.id===m.id||hit?.other===m.id);
    }
    if(spec.structure?.panels?.config.lock.drive)base.getObjectByName("ms830-drive")?.userData.slide(pose.release);
    rig?.pose(pose,props.controls?.forceLight);
    if(before&&ghostSource?.parent){
      ghostSource.parent.updateWorldMatrix(true,false);
      before.updateMatrix();
      before.matrix.premultiply(ghostSource.parent.matrixWorld);
      before.matrixAutoUpdate=false;before.matrixWorldNeedsUpdate=true;
    }
    if(props.controls?.motion){
      const k=pose.left+"/"+pose.right+"/"+pose.release;
      if(k!==wasPose){wasPose=k;props.controls.motion({...pose});}
    }
    base.updateMatrixWorld(true);
    if(props.lockView==="section"&&selected&&doors[selected.hand]){
      overlay.style.visibility="hidden";
      rodMarks(pose.release,paintSection(section,base,doors[selected.hand]!,selected,w,h));
      return;
    }
    const spot=props.controls?.mode==="detail"?props.controls.active:undefined;
    const follow=spot?.item==="lift"?props.controls!.plan.leaves[spot.index].hand:undefined;
    const wide=props.spotlight?.wide;
    const onDoor=!wide&&props.spotlight?.review&&!props.spotlight.contact&&selected&&!fixedToBody(selected)&&props.spotlight.key===selected.id;
    const yaw=az+(props.parentPick?(selected?.rule.frame?.surface==="door"?doors[selected.hand]?.parent?.rotation.z??0:0):onDoor?doors[selected.hand]?.parent?.rotation.z??0:follow?doors[follow]?.parent?.rotation.z??0:props.lockView==="whole"?0:doors[hand()]?.parent?.rotation.z??0);
    const dir = new T.Vector3(Math.sin(yaw)*Math.cos(pitch), -Math.cos(yaw)*Math.cos(pitch), Math.sin(pitch));
    const right = new T.Vector3().crossVectors(camera.up,dir).normalize();
    const up = new T.Vector3().crossVectors(dir,right);
    const extents = new T.Box3();
    function include(p: T.Vector3) {
      extents.expandByPoint(new T.Vector3(right.dot(p), up.dot(p), dir.dot(p)));
    }
    const highlight=props.spotlight&&highlighted(props.spotlight);
    const board=props.boardView?.value;
    const selection=!board&&props.inspection&&props.lockView!=="holes"?props.inspection:undefined;
    const box=selection&&colors.collect(selection,base,props.mounts,pieces,paths,id=>hit?.id===id||hit?.other===id);
    if(props.onInspectionMatch && box){
      const found=!box.isEmpty();
      if(reported?.listener!==props.onInspectionMatch||reported.found!==found){
        reported={listener:props.onInspectionMatch,found};
        props.onInspectionMatch(found);
      }
    }
    const fitting=props.reviewPose?.roofLabels?.part;
    const frameRoof=fitting&&["installation","plan"].includes(props.reviewPose!.camera)&&!closeUp;
    const plinth=!board&&selected?.outfit?.kind==="base"&&props.reviewPose?.camera.startsWith("plinth-")&&
      props.reviewPose.camera!=="plinth-full"?selected.outfit:undefined;
    const ruler=props.inspection?.ruler;
    if(ruler){
      for(const p of ruler.box)include(new T.Vector3(...p));
    }else if(plinth){
      const pin=plinth.points[props.reviewPose?.basePin??-1];
      if(pin){
        const pt=new T.Vector3(pin.x,pin.y,0);
        for(const a of [-1,1])for(const b of [-1,1])include(pt.clone().addScaledVector(right,80*a).addScaledVector(up,75*b));
      }else{
        const pose=selected!.editionPose,odd=!!((pose?.[5]??0)%2);
        const x=(plinth.left??(width-plinth.width)/2)+plinth.width/2+(pose?.[0]??0);
        const y=plinth.front+plinth.depth/2+(pose?.[1]??0);
        const hx=(odd?plinth.depth:plinth.width)/2,hy=(odd?plinth.width:plinth.depth)/2;
        const span=props.reviewPose?.pins||closeUp?0:Math.min(height,Math.max(width,depth)*.28);
        for(const u of [Math.min(0,x-hx),Math.max(width,x+hx)])
          for(const v of [Math.min(0,y-hy),Math.max(depth,y+hy)])
            for(const z of [-plinth.height,span])include(new T.Vector3(u,v,z));
      }
    }else if(props.windowPick?.side&&selected){
      const span=Math.max(width,depth)*.18;
      for(const x of [0,width])for(const y of [0,depth])
        for(const z of [-(selected.baseHeight??0)-15,span])include(new T.Vector3(x,y,z));
    }else if(fitting&&frameRoof&&selected){
      const x0=(fitting.left??0)+(selected.editionPose?.[0]??0),y0=fitting.front+(selected.editionPose?.[1]??0);
      const baseZ=height-Math.min(height,Math.max(width,depth)*.46);
      for(const x of [Math.min(x0,0),Math.max(width,x0+fitting.width)])
        for(const y of [Math.min(y0,0),Math.max(depth,y0+fitting.depth)])
          for(const z of [baseZ,height+fitting.height])include(new T.Vector3(x,y,z));
    }else if(props.reviewPose?.pins){
      const {points,margin}=props.reviewPose.pins;
      if(!margin){
        const roof=selected?.outfit,baseZ=props.reviewPose.parameterView?height:height-70;
        const x0=(roof?.left??0)+(selected?.editionPose?.[0]??0);
        const y0=(roof?.front??0)+(selected?.editionPose?.[1]??0);
        const xs=roof?.left!=null?[Math.min(0,x0),Math.max(width,x0+roof.width)]:[0,width];
        const ys=roof?.left!=null?[Math.min(0,y0),Math.max(depth,y0+roof.depth)]:[0,depth];
        for(const x of xs)for(const y of ys)for(const z of [baseZ,height+Math.max(55,roof?.height??0)])include(new T.Vector3(x,y,z));
      }
      for(const p of points){
        const centre=new T.Vector3(p.x,p.y,p.z??height);
        if(margin)for(const r of [-margin,margin])include(centre.clone().addScaledVector(right,r).addScaledVector(up,r));
        else include(centre);
      }
    }else if(!highlight&&closeUp&&selection?.parent&&box&&!box.isEmpty()){
      // Use the projected assembly extent. A sphere around both open doors
      // would make two small mounted parts shrink to a fraction of the viewport.
      const bounds=box.clone().expandByScalar(Math.max(2,box.getSize(new T.Vector3()).length()*.025));
      for(const x of [bounds.min.x,bounds.max.x])for(const y of [bounds.min.y,bounds.max.y])
        for(const z of [bounds.min.z,bounds.max.z])include(new T.Vector3(x,y,z));
    }else if(!highlight&&closeUp&&box&&!box.isEmpty()&&selection?.ids.some(isStructure)){
      // Fit the projected silhouette, keeping enough context around a single stud.
      const singleClamp=selection.ids.some(id=>(id.startsWith("structure/inner-")||id.startsWith("structure/outfit-"))&&id.includes("#"));
      const pad=singleClamp?(selection.isolate?5:13):box.getSize(new T.Vector3()).length()<100?48:22;
      const area=box.clone().expandByScalar(pad);
      for(const x of [area.min.x,area.max.x])for(const y of [area.min.y,area.max.y])
        for(const z of [area.min.z,area.max.z])include(new T.Vector3(x,y,z));
    }else if(!highlight&&closeUp&&box&&!box.isEmpty()){
      const at=box.getCenter(new T.Vector3()),radius=Math.max(55,box.getSize(new T.Vector3()).length()*.58);
      for(const sign of [-1,1])include(at.clone().addScaledVector(right,sign*radius).addScaledVector(up,sign*radius));
    }else if(highlight&&!wide){
      for(const sign of [-1,1])include(highlight.center.clone().addScaledVector(right,sign*highlight.radius).addScaledVector(up,sign*highlight.radius));
    }else if(props.sample?.close){
      const v=new T.Vector3(...props.sample.at);
      for(const sign of [-1,1])include(v.clone().addScaledVector(right,props.sample.span*sign).addScaledVector(up,props.sample.span*sign));
    }else if(props.controls?.mode==="marks"){
      for(const x of [0,width])for(const y of [20,depth])include(new T.Vector3(x,y,height));
    }else if(props.controls?.mode==="detail"&&props.controls.active){
      const {point:spot,size:span}=focusPoint(spec,props.controls.plan,props.controls.active,pose);
      const tall=props.controls.active.item==="light"?Math.min(130,span):span*.77;
      for(const sign of [-1,1])include(spot.clone().addScaledVector(right,span*sign).addScaledVector(up,tall*sign));
    }else if(props.crossView==="points"&&selected?.crossbar){
      const [x,y,z,X,Y,Z]=selected.crossbar.bounds;
      for(const u of [x-16,X+16])for(const v of [y,Y])for(const k of [z-22,Z+22])include(new T.Vector3(u,v,k));
    }else if(props.crossView&&props.crossView!=="cabinet"||props.innerView&&props.innerView.mode!=="cabinet"){
      for(const x of [0,width])for(const y of [0,depth])for(const z of [0,height])include(new T.Vector3(x,y,z));
    }else if(props.insideView?.flat){
      const f=props.insideView.face;
      for(const u of [0,side(f)?height:width])for(const y of [20,depth])
        include(side(f)?new T.Vector3(f==="left"?0:width,y,u):new T.Vector3(u,y,f==="top"?height:0));
    }else if(focus&&selected?.outfit){
      const bottom=selected.outfit.face==="bottom", holes=props.fixView==="holes", split=props.fixView==="split";
      const gap=split?80:0, origin=bottom?0:height;
      const span=holes?[0]:bottom?[-(selected.baseHeight??0)-gap,split?0:70]:[split?0:-70,selected.outfit.height+gap+12];
      for(const x of [-gap-30,width+gap+30])for(const y of [-gap,depth+30+gap])
        for(const z of span)include(new T.Vector3(x,y,origin+z));
    }else if(focus&&selected?.fix){
      const at=selected.fix,wall=at.kind==="wall",split=props.fixView==="split",holes=props.fixView==="holes";
      const span=holes?42:split?92:72;
      const position=drag?.item?.fix??at;
      const target=new T.Vector3(focus.x,position.y+(wall?(split?24:8):0),focus.y+(wall||holes?0:split?5:18));
      include(target.clone().addScaledVector(right,span).addScaledVector(up,span));
      include(target.clone().addScaledVector(right,-span).addScaledVector(up,-span));
    } else if(focus&&selected?.interior){
      const [x,y,z,X,Y,Z]=selected.interior.bounds;
      for(const a of [x-28,X+28])for(const b of [y-28,Y+28])for(const c of [z-28,Z+28])include(new T.Vector3(a,b,c));
    } else if (focus && selected?.pose && pieces.has(selected.id)) {
      const {min,max}=new T.Box3().setFromObject(pieces.get(selected.id)!.object).expandByScalar(22);
      for(const u of [min.x,max.x])for(const v of [min.y,max.y])for(const w of [min.z,max.z])include(new T.Vector3(u,v,w));
    } else if (focus && selected && doors[selected.hand]) {
      const m = selected, group = fixedToBody(m) ? base : doors[m.hand]!;
      const y = m.hardware==="ring" ? (depth+20)/2 : isJoint(m) ? frontOf(props.spec) : m.sealDepth??0;
      for (const u of [-1,1]) for (const v of [-1,1]) {
        const min=isJoint(m)?props.hingeView==="holes"?29:52:
          props.lockView==="whole"?75:kindOf(m)==="MS821"?77:54;
        const off=props.hingeView==="holes"?(m.hand==="right"?-1:1)*(10.5-Math.min(m.x,width-m.x)):0;
        include(group.localToWorld(new T.Vector3(focus.x+off+u*Math.max(min,m.w*.64),y,focus.y+v*Math.max(min,m.h*.64))));
      }
    } else {
      for (const x of [0,width]) for (const y of [0,depth]) for (const z of [0,height]) include(new T.Vector3(x,y,z));
      for (const m of props.mounts) {
        if(m.outfit && !m.outfit.invalid && !m.outfit.side){
          const p=m.outfit;
          const cx=p.left==null?width/2:m.x+(m.editionPose?.[0]??0);
          const cy=p.left==null?(depth+20)/2:p.front+p.depth/2+(m.editionPose?.[1]??0);
          for(const i of [-1,1])for(const j of [-1,1])include(new T.Vector3(cx+i*p.width/2,
            cy+j*p.depth/2,p.face==="top"?height+p.height-(p.roofSeat?.drop??0):-p.height));
        }
        if(m.fix?.kind==="wall")for(const side of [-1,1])include(new T.Vector3(m.x+side*50,depth+47,m.y+side*50));
        if (m.hardware === "ring") include(new T.Vector3(m.x,(depth+20)/2,height+57));
        if (m.issue && !fixedToBody(m)) {
          const group=doors[m.hand];
          if (group) for (const s of [-1,1]) include(group.localToWorld(new T.Vector3(m.x,0,m.y+s*m.h/2)));
        }
      }
      for (const group of Object.values(doors)) {
        for (const x of [0,panelSize(spec).width]) for (const z of [0,height]) {
          include(group.localToWorld(new T.Vector3(x,0,z)));
        }
      }
    }
    if((!highlight||wide)&&props.innerView&&props.innerView.mode!=="studs"){
      const panel=props.mounts.find(m=>m.inner?.kind==="leaf");
      const obj=panel&&pieces.get(panel.id)?.object;
      if(obj&&panel?.inner){
        const [w,h,d]=panel.inner.size;
        for(const x of [0,w])for(const z of [0,h])for(const y of [0,d])include(obj.children[0].localToWorld(new T.Vector3(x,z,y)));
      }
    }
    const size = extents.getSize(new T.Vector3()), mid = extents.getCenter(new T.Vector3());
    // Leave room for the lock controls and the vertical tool rail in narrow views.
    const lockTools=!!kindOf(selected);
    // The narrow review stacks its toolbar below the cabinet, regardless of canvas aspect ratio.
    const roofDock=props.reviewPose&&!props.compact&&props.spec.model==="AE-202"&&
      selected?.outfit?.kind==="weld"&&window.matchMedia("(max-width:780px)").matches;
    const bottomDock = roofDock || !!props.crossView || !!props.innerView || !!props.insideView || lockTools || !!props.fixView || !props.compact && w<=h*1.2;
    const gutter=lockTools && !focus && w<880 ? 47 : 0;
    const freeWidth = props.crossView==="points"&&w>730 ? w-145 : bottomDock ? Math.max(w*.65,w*.93-gutter*1.6) : Math.min(w*.87,Math.max(w*.72,w-122));
    const paramDock=props.reviewPose?.parameterView&&window.matchMedia("(max-width:780px)").matches;
    const freeHeight = paramDock?Math.max(72,h-(props.reviewPose?.pins?116:94)):
      bottomDock ? Math.max(80,h-140) : h*.83;
    const mini=props.boardView?.mini;
    const roomW=ruler?Math.max(w*.62,w-156):mini?w*.86:frameRoof?Math.max(w*.54,w-204):freeWidth;
    const toolSpace=props.boardView&&!props.reviewPose?.parameterView&&w<=560?Math.max(80,h-110):freeHeight;
    const roomH=ruler?Math.max(h*.42,h-170):mini?h*.88:board?Math.max(70,h-120):frameRoof?Math.max(h*.48,h-172):Math.min(freeHeight,toolSpace);
    let unit = Math.max(size.x / roomW, size.y / roomH, .02) / magnification;
    center.copy(pan).addScaledVector(right, mid.x-(ruler?19:gutter*.5)*unit).addScaledVector(up,mid.y+(ruler?5*unit:0)).addScaledVector(dir,mid.z);
    if(frameFrom){
      const progress=Math.max(0,Math.min(1,(time-frameFrom.start)/245));
      const ease=(1-progress)**3;
      center.lerp(frameFrom.at,ease);
      unit+=(frameFrom.unit-unit)*ease;
      if(progress<1)draw();else frameFrom=undefined;
    }
    priorUnit=unit;
    camera.position.copy(center).addScaledVector(dir,35000);
    camera.left = -w*unit/2;
    camera.right = -camera.left;
    camera.top = h*unit/2;
    camera.bottom = -camera.top;
    inspection.visible=!!props.controls&&props.controls.mode!=="whole"||!!props.crossView||!!props.innerView||!!props.insideView||props.lockView==="inside"||!!props.fixView;
    if(inspection.visible){inspection.position.copy(camera.position);inspection.target.position.copy(center);}
    camera.lookAt(center);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    if(ruler)projectMeasure(ruler,w,h,p=>point(new T.Vector3(...p)));
    const layer=props.reviewPose?.roofLabels?.target.current;
    if(layer&&fitting&&selected)projectRoof(layer,fitting,selected.editionPose,height,w,h,
      (x,y,z)=>point(new T.Vector3(x,y,z)));
    const pins=props.reviewPose?.pins;
    if(pins?.target.current){
      const tags=pins.target.current.children;
      pins.points.forEach((p,i)=>{
        const [x,y]=point(new T.Vector3(p.x,p.y,p.z??height));
        const tag=tags[i] as HTMLElement|undefined;
        if(tag)tag.style.transform="translate("+x+"px,"+y+"px) translate(-50%,-50%)";
      });
    }
    if(props.reviewPose?.handles&&box&&selected){
      const host=pieces.get(selected.id)?.object.parent;
      if(host)projectHandles(props.reviewPose.handles,box,host,point,w,h);
    }
    const mark=highlight&&props.spotlight?.review&&!props.spotlight.clear&&props.spotlight.showMark!==false;
    target.hidden=!mark;
    if(mark&&highlight){
      const centerPoint=highlight.pin.clone();
      if(!props.spotlight?.contact?.spot&&props.spotlight?.other==="foam"){
        const m=props.mounts.find(o=>o.id===props.spotlight?.key);
        if(m){
          const [x,y]=[m.x,m.y],panel=panelSize(props.spec);
          const edges=[x-m.w/2,panel.width-x-m.w/2,y-m.h/2,panel.height-y-m.h/2];
          const edge=edges.indexOf(Math.min(...edges));
          const face=doors[m.hand];
          if(face)centerPoint.copy(face.localToWorld(new T.Vector3(x+(edge===0?-m.w/2:edge===1?m.w/2:0),props.spec.gauge??2,
            y+(edge===2?-m.h/2:edge===3?m.h/2:0))));
        }
      }
      const p=centerPoint.project(camera);
      target.hidden=Math.abs(p.x)>1||Math.abs(p.y)>1;
      target.style.left=((p.x+1)*w/2)+"px";target.style.top=((1-p.y)*h/2)+"px";
      target.dataset.approx=props.spotlight?.contact?.spot?"no":"yes";
    }
    if(props.panelTray?.root&&painted!==props.panelTray){
      painted=props.panelTray;
      paintBoards(renderer,spec,painted,props.assets);
    }
    const parent=props.boardView?.assembly&&pieces.get(props.boardView.assembly);
    if(parent){
      (faces??=faceLayer()).host(parent.object,props.windowPick?.side,()=>renderer.render(scene,camera));
    }else if(highlight){
      // Scope temporary materials to one frame so selecting, exporting and disposal see the originals.
      const restore=new Map<T.Mesh,T.Mesh["material"]>(),lines:T.Object3D[]=[];
      base.traverseVisible(o=>{
        if(o instanceof T.Mesh){
          restore.set(o,o.material);
          if(highlight.primary.has(o)){
            if(props.spotlight?.review!=="entry"&&(!o.userData.lockInsert||!props.spotlight?.review||props.spotlight.contact))
              o.material=props.spotlight?.clear?passed:props.spotlight?.review?(hasSheetFinish(o)?violetSheet:violet):red;
          }else if(highlight.secondary.has(o))o.material=props.inspection?.through?secondaryInk:amber;
          else if(props.inspection?.isolate){lines.push(o);o.visible=false;}
          else if(!props.spotlight?.review||props.inspection?.through)o.material=mist;
        }else if(o instanceof T.LineSegments&&(!props.spotlight?.review||props.inspection?.through||props.inspection?.isolate)&&!highlight.primary.has(o)&&!highlight.secondary.has(o)){
          lines.push(o);o.visible=false;
        }
      });
      const overlay:T.Mesh[]=[];
      if(props.spotlight?.other?.startsWith("frame/")&&!highlight.secondary.size){
        const edge=props.spotlight.other.slice(-2);
        const edgePlane=edge==="下框"?new T.Plane(new T.Vector3(0,0,-1),32):
          edge==="上框"?new T.Plane(new T.Vector3(0,0,1),32-height):
          edge==="左框"?new T.Plane(new T.Vector3(-1,0,0),32):new T.Plane(new T.Vector3(1,0,0),32-width);
        frameInk.clippingPlanes=[edgePlane,new T.Plane(new T.Vector3(0,-1,0),26)];
        renderer.localClippingEnabled=true;
        restore.forEach((_,o)=>{
          if(!["back","top","bottom","left","right"].includes(o.userData.surface))return;
          const mesh=new T.Mesh(o.geometry,frameInk);
          mesh.matrixAutoUpdate=false;mesh.matrix.copy(o.matrixWorld);
          scene.add(mesh);overlay.push(mesh);
        });
      }
      try{renderer.render(scene,camera);}
      finally{
        for(const mesh of overlay)mesh.removeFromParent();
        renderer.localClippingEnabled=false;
        restore.forEach((m,o)=>{o.material=m;});for(const o of lines)o.visible=true;
      }
    }else if(board){
      const moving=props.boardView?.moving;
      (faces??=faceLayer()).draw(base,spec,board,()=>renderer.render(scene,camera),moving?pieces.get(moving)?.object:undefined);
    }else if(props.inspection?.ruler?.bottomCut&&props.inspection.through){
      const hide:T.Object3D[]=[];
      base.traverseVisible(o=>{if(o.userData.entry!=null)hide.push(o);});
      for(const o of hide)o.visible=false;
      try{renderer.render(scene,camera);}finally{for(const o of hide)o.visible=true;}
    }else if(selection)colors.draw(renderer,scene,camera,base,doors,spec,props.mounts,selection);
    else renderer.render(scene, camera);
    if(props.parentPick&&selected?.rule.frame){
      const space=fixedToBody(selected)?base:doors[selected.hand];
      if(space)(datumOverlay??=frameOverlay()).draw(renderer,camera,space,selected.rule.frame);
    }
    rodMarks(pose.release);
    guideLines();
  }
  function draw(lightDirty = false) {
    if (lightDirty) renderer.shadowMap.needsUpdate = true;
    if (!frame && !disposed) frame = requestAnimationFrame(render);
  }
  function setProps(next: StageInput) {
    if(exploded)return;
    const old = props;
    const priorAz=az,priorPitch=pitch;
    const nextFace=next.boardView?.value,priorFace=old.boardView?.value;
    const windowChanged=next.windowPick?.side!==old.windowPick?.side||
      next.boardView?.assembly!==old.boardView?.assembly;
    if((nextFace&&!priorFace||next.windowPick?.side&&!old.windowPick?.side)&&next.reviewPose)previousView={az,pitch,pan:pan.clone(),zoom:magnification,closeUp};
    if(old.reviewPose){
      originals.forEach(restore=>restore());
      originals.clear();
    }
    props = next;
    const { spec, cabinet, mounts, selected } = props;
    if(old.hiddenTrial?.length&&base){
      const last=new Set(old.hiddenTrial);
      base.traverse(o=>{
        const x=o.userData;
        if(o.name==="foam"&&last.has("foam")||last.has(x.item)||x.control&&last.has(controlId(x.control))||
          x.pick&&last.has(x.pick==="l0"?"diagram":"panel/"+x.pick))o.visible=true;
      });
      for(const id of last){const piece=pieces.get(id);if(piece)piece.object.visible=true;}
    }
    const reframe=!!props.hingeView && (!base || old.cabinet!==cabinet || old.spec.height!==spec.height ||
      old.spec.width!==spec.width || old.spec.depth!==spec.depth);
    const inspectChanged=old.insideView?.flat!==props.insideView?.flat||old.insideView?.face!==props.insideView?.face;
    const changeView=old.controls?.mode!==props.controls?.mode||
      (props.controls?.mode==="detail"&&JSON.stringify(old.controls?.active)!==JSON.stringify(props.controls.active));
    if(changeView)home();
    if (!base || inspectChanged || old.linked!==props.linked || !!old.manualHoles!==!!props.manualHoles || old.cabinet !== cabinet || !!old.linkage!==!!props.linkage || JSON.stringify(old.spec) !== JSON.stringify(spec)) {
      if (base) { disposeTree(base); pieces.clear(); }
      rig=undefined;rigKey="";
      paths=[]; pathKey="";plateKey="";inspectionPlate=undefined;joints=[];jointsKey="";
      const fresh = props.insideView?insideShell(spec,props.insideView):enclosure(spec,cabinet,props.automatic,!!props.linkage,props.linked,!!props.manualHoles);
      outline=undefined;base = fresh.base; doors = fresh.doors;
      scene.add(base);
      const len = Math.max(spec.width, spec.height, spec.depth, 100);
      light.target.position.set(spec.width/2, 0, spec.height/2);
      light.position.set(-len*1.4, -len*2.7, len*3.2);
      fill.position.set(2*len, -len, len*.55);
      fill.target.position.copy(light.target.position);
      Object.assign(light.shadow.camera, { left: -len*1.7, right: len*1.7, bottom: -len*1.7, top: len*1.7, near: .1, far: len*9 });
      light.shadow.camera.updateProjectionMatrix();
      if (old.spec.model !== spec.model || old.spec.hinge !== spec.hinge || (focus && !props.automatic)) home();
    }
    floor.position.z=-Math.max(mounts.find(m=>m.hardware==="base")?.baseHeight??0,
      ...spec.structure?.entry?.config.plates.map(p=>Math.max(16,p.boss+p.gauge+2))??[])-4;
    // A translucent enclosure must not project an opaque door shadow onto
    // the mounting surface. Restore normal scene lighting on leaving inspection.
    const inspecting=!!(props.boardView?.mini||props.boardView?.value||props.inspection?.ruler);
    renderer.shadowMap.enabled=!inspecting;
    floor.visible=!inspecting&&(!props.crossView||props.crossView==="cabinet")&&(!props.innerView||props.innerView.mode==="cabinet")&&!props.insideView&&props.fixView!=="split"&&props.fixView!=="holes";
    const linked=mounts.filter(m=>isJoint(m));
    const hinges=linked.filter(m=>m.hardware==="hinge");
    const k=props.linked?JSON.stringify([spec.hingeAxis,spec.hingeSides,spec.hinge,hinges.map(m=>[m.id,m.hand,m.y,m.tubeLength,!!m.issue])]):"";
    if (jointsKey!==k) {
      joints.forEach(disposeTree);
      jointsKey=k;
      joints=k?jointGeometry(base,doors,spec,hinges,!!cabinet):[];
    }
    const c=props.linkage;
    const nextKey=c?[c.foam,c.inset,c.radius,c.corner,c.foamRule?.revision,c.foamRule?.meeting?.revision,spec.model,spec.width,spec.height,spec.gauge,props.highlightFoam].join("/"):"";
    if (nextKey!==pathKey) {
      paths.forEach(disposeTree);
      paths=c?sealPaths(spec,doors,c,!!props.highlightFoam):[];
      if(props.inspection)paths.forEach(o=>{o.userData.item=o.userData.foamKey==="lap"?"foam-lap":"foam";});
      pathKey=nextKey;
    }
    if(!drag&&(old.crossView!==props.crossView||old.innerView?.mode!==props.innerView?.mode||inspectChanged||!props.insideView&&old.selected?.interior?.position.face!==selected?.interior?.position.face))home();
    else if(old.fixView!==props.fixView || old.selected?.outfit?.side!==selected?.outfit?.side ||
        old.selected?.outfit?.kind!==selected?.outfit?.kind || old.selected?.fix?.kind!==selected?.fix?.kind || (props.fixView && !drag && old.selected?.id!==selected?.id))home();
    else if(reframe || old.hingeView!==props.hingeView || props.hingeView && old.selected?.id!==selected?.id) {
      home();
    } else if(!props.hingeView && props.lockView==="whole" && (old.selected?.hand !== selected?.hand || (!props.innerDrive&&old.open !== props.open) || (focus && old.selected?.id !== selected?.id))) home();
    if (focus && selected && !drag && (props.automatic || kindOf(selected)) &&
        (old.selected?.x!==selected.x||old.selected?.y!==selected.y)) focus={x:selected.x,y:selected.y};
    for (const [id, entry] of pieces) {
      const m = mounts.find(p => p.id === id);
      if (!m || props.assets[m.material.id] !== entry.mesh || entry.shape!==shape(m)) {
        wallTurns.delete(id);
        disposeTree(entry.object); pieces.delete(id);
      }
    }
    for (const m of mounts) {
      const mesh = props.assets[m.material.id], door = fixedToBody(m) ? base : doors[m.hand];
      if (!mesh || !door) continue;
      let piece = pieces.get(m.id);
      if (!piece) {
        piece = { object: accessory(mesh, m, spec,props.assets), mesh, shape:shape(m) };
        pieces.set(m.id,piece);
      }
      if (piece.object.parent !== door) door.add(piece.object);
      const previous=m.fix?.wallSeat&&old.mounts.find(v=>v.id===m.id)?.fix?.wallSeat;
      const turning=previous&&previous.quarter!==m.fix?.wallSeat?.quarter&&!props.reviewPose&&
        !matchMedia("(prefers-reduced-motion: reduce)").matches
        ?{start:performance.now(),from:piece.object.quaternion.clone(),offset:piece.object.children[0].position.clone()}:undefined;
      const coupled=!!m.direction && selected?.material.modelCode?.startsWith("JN-MS821-");
      locate(piece.object, m, spec, !props.inspection&&(selected?.id === m.id || !!coupled));
      if(turning)wallTurns.set(m.id,{...turning,to:piece.object.quaternion.clone(),target:piece.object.children[0].position.clone()});
      if(props.assemblySource)rememberPiece(piece,m,props.fixView==="split");
      const swing=props.innerView??props.controls?.swing;
      if(m.inner&&swing)placeInner(piece.object,m.inner,swing);
      if(props.reviewPose)originals.set(m.id,reviewBase(piece.object,m));
    }
    if(props.insideView){
      for(const m of mounts){
        const o=pieces.get(m.id)?.object;
        if(!o||!m.interior)continue;
        o.visible=!props.insideView.flat||m.interior.position.face===props.insideView.face;
        insideMarkers(o,m.interior,m.id===selected?.id);
      }
    }else lockDoors(base,doors,spec,mounts,props.manualHoles,props.bare?selected?.hand:undefined);
    if(props.linked)isolateJoint(base,doors,joints,selected,props.hingeView,linked,!!props.bare);
    if(props.innerView&&props.innerView.mode!=="cabinet"){
      for(const obj of base.children){
        const part=mounts.find(m=>m.id===obj.userData.item)?.inner;
        obj.visible=!!part&&(props.innerView.mode!=="studs"||part.kind!=="leaf");
      }
    }
    if(props.crossView){
      const mode=props.crossView;
      if(!outline){outline=crossFrame(spec);base.add(outline);}
      for(const obj of base.children){
        const m=mounts.find(m=>m.id===obj.userData.item);
        if(obj===outline)obj.visible=mode==="front"||mode==="side";
        else if(m?.crossbar){
          const active=selected?.id===m.id;
          obj.visible=mode!=="points"||active;
          crossMarkers(obj as T.Group,active&&(mode==="front"||mode==="points"));
        }else if(mode!=="cabinet")obj.visible=false;
      }
    }
    const isolated=props.fixView==="split"||props.fixView==="holes";
    if(!props.linked && (old.fixView||props.fixView))for(const obj of base.children)obj.visible=true;
    const stamp=isolated&&selected?.outfit?JSON.stringify([props.fixView,selected.id,mounts.map(m=>m.outfit),props.manualHoles]):
      isolated&&selected?.fix?JSON.stringify([props.fixView,selected.id,mounts.map(m=>m.fix),props.manualHoles]):"";
    if(stamp!==plateKey){
      if(inspectionPlate)disposeTree(inspectionPlate);
      inspectionPlate=undefined;plateKey=stamp;
      if(stamp&&selected){
        const inspect=selected.outfit?outfitPlate:fixingPlate;
        inspectionPlate=inspect(spec,selected,mounts,props.manualHoles??[],props.fixView==="split");
        base.add(inspectionPlate);
      }
    }
    if(isolated&&inspectionPlate) {
      for(const obj of base.children)obj.visible=obj===inspectionPlate;
      if(props.fixView==="split")for(const m of mounts){
        const o=pieces.get(m.id)?.object;
        if(o&&m.outfit&&m.outfit.face===selected?.outfit?.face){
          o.visible=true;positionOutfit(o,m,true);continue;
        }
        if(!o||!m.fix||m.fix.kind!==selected?.fix?.kind)continue;
        o.visible=true;
        if(m.hardware==="wall")o.position.y+=32;
        else o.position.z+=m.hardware==="plate"?-61:34;
      }
    }
    const control=props.controls;
    const plan=visibleControlPlan(props,props.lockView);
    const show=!!plan;
    const signature=show?JSON.stringify([plan,control?.mode,control?.active,control?.previous]):"";
    if(signature!==rigKey||old.references!==props.references){
      if(rig)disposeTree(rig.root);
      rigKey=signature;
      rig=show?buildRig(spec,plan,props.references,control?.mode,control?.active,control?.previous):undefined;
      if(rig)base.add(rig.root);
    }
    if(control){
      const all=control.mode==="whole";
      floor.visible=all;
      for(const obj of base.children)if(obj!==rig?.root)obj.visible=all;
    }
    const target=selected&&doors[selected.hand];
    if(target&&props.lockView==="inside")
      for(const obj of base.children)obj.visible=obj===target.parent;
    const ref=props.sample;
    if(ref?.mesh!==old.sample?.mesh||ref&&!sample){
      if(sample)disposeTree(sample);
      sample=ref?trialObject(ref.mesh):undefined;
      if(sample)scene.add(sample);
    }
    if(sample&&ref){
      sample.position.set(...ref.at);sample.rotation.set(...ref.rotation);
    }
    const paused=new Set(props.hiddenTrial);
    for(const [id,item] of pieces)if(paused.has(id))item.object.visible=false;
    if(paused.size)base.traverse(o=>{
      const x=o.userData;
      if(o.name==="foam"&&paused.has("foam")||(x.control&&paused.has(controlId(x.control)))||
        x.pick&&paused.has(x.pick==="l0"?"diagram":"panel/"+x.pick))o.visible=false;
    });
    const previous=props.spotlight?.ghost;
    const source=previous&&(pieces.get(previous.id)??pieces.get(props.spotlight!.key))?.object;
    if(source!==ghostSource||previous!==old.spotlight?.ghost){
      before?.removeFromParent();before=undefined;ghostSource=source;
      if(oldModel){disposeTree(oldModel);oldModel=undefined;}
      if(source&&previous){
        if(!pieces.has(previous.id)&&props.assets[previous.material.id])
          oldModel=accessory(props.assets[previous.material.id],previous,spec);
        before=(oldModel??source).clone();
        before.traverse(o=>{
          if(o instanceof T.Mesh)o.material=ghostInk;
          else if(o instanceof T.Line)o.visible=false;
          o.raycast=()=>{};
        });
        locate(before,previous,spec,false);
        scene.add(before);
      }
    }
    if(props.spotlight?.review!==old.spotlight?.review||(!props.spotlight?.review&&old.spotlight!==props.spotlight)){
      frameFrom=props.spotlight?.review&&priorUnit&&!matchMedia("(prefers-reduced-motion: reduce)").matches?
        {at:center.clone(),unit:priorUnit,start:performance.now()}:undefined;
      home();
      if(props.spotlight){
        const {key,contact}=props.spotlight;
        const up=/^(control\/)?(stop|light|sensor)(\/|$)/.test(key)&&!key.endsWith("/bottom");
        if(props.spotlight.wide){
          az=spec.hinge==="right"?-.42:.42;
          pitch=.22;
        }else if(key==="entry"&&spec.structure?.entry?.rule?.direction==="outside"){
          // Sight through the plinth opening so its lower flange cannot mask the rear welds.
          az=.03;
          pitch=-1.49;
        }else if(props.spotlight.review&&!contact&&selected&&!fixedToBody(selected)){
          az=(selected.rule.side==="inside"?Math.PI:0)+(selected.hand==="right"?.28:-.28);
          pitch=.12;
        }else{
          az=(contact?.spot?.[0]??spec.width/2)<spec.width/2?-.52:.52;
          pitch=up?-.38:key==="entry"?-.84:.24;
        }
      }
    }
    if(old.sample?.key!==ref?.key||old.sample?.close!==ref?.close)home();
    const structural=props.inspection?.ids.find(isStructure);
    if(props.inspection?.ids.join()!==old.inspection?.ids.join()){
      if(closeUp){magnification=1;pan.set(0,0,0);}
      closeUp=false;
    }
    if(props.reviewPose && (old.reviewPose?.camera!==props.reviewPose.camera||
      !nextFace&&!props.windowPick?.side&&(old.selected?.pose?.surface!==selected?.pose?.surface||
      old.selected?.outfit?.side!==selected?.outfit?.side)))home();
    const baseViewChanged=props.reviewPose?.camera.startsWith("plinth-")&&
      (old.reviewPose?.camera!==props.reviewPose.camera||old.reviewPose?.basePin!==props.reviewPose.basePin);
    if(baseViewChanged||windowChanged||nextFace!==priorFace||nextFace&&old.open!==props.open){
      home();
      if(!nextFace&&!props.windowPick?.side&&previousView){
        if(props.selected?.id===old.selected?.id&&props.reviewPose?.camera===old.reviewPose?.camera){
          az=previousView.az;pitch=previousView.pitch;pan.copy(previousView.pan);
          magnification=previousView.zoom;closeUp=previousView.closeUp;
        }
        previousView=undefined;
      }
      if(priorUnit&&!matchMedia("(prefers-reduced-motion: reduce)").matches){
        const start=performance.now(),delta=az-priorAz;
        turn={start,az:priorAz,pitch:priorPitch,dx:Math.atan2(Math.sin(delta),Math.cos(delta)),dy:pitch-priorPitch};
        frameFrom={at:center.clone(),unit:priorUnit,start};
        az=priorAz;pitch=priorPitch;
      }
    }
    const parentChanged=props.parentPick&&(old.parentPick?.target!==props.parentPick.target||
      old.selected?.material.fitting?.datum?.host?.face!==selected?.material.fitting?.datum?.host?.face||
      old.selected?.material.fitting?.datum?.host?.reverse!==selected?.material.fitting?.datum?.host?.reverse);
    const measureChanged=props.inspection?.ruler?.key!==old.inspection?.ruler?.key;
    if(parentChanged||measureChanged){
      home();
      if(priorUnit&&!matchMedia("(prefers-reduced-motion: reduce)").matches){
        const start=performance.now(),delta=az-priorAz;
        turn={start,az:priorAz,pitch:priorPitch,dx:Math.atan2(Math.sin(delta),Math.cos(delta)),dy:pitch-priorPitch};
        frameFrom={at:center.clone(),unit:priorUnit,start};az=priorAz;pitch=priorPitch;
      }
    }
    if((props.parentPick||old.parentPick)&&(props.inspection?.parent!==old.inspection?.parent||
      old.inspection?.isolate!==props.inspection?.isolate||props.inspection?.ids.join()!==old.inspection?.ids.join())){
      closeUp=!!props.parentPick&&!!props.inspection?.isolate;pan.set(0,0,0);magnification=1;
    }
    if(structural&&!props.spotlight&&!props.reviewPose&&!props.inspection?.ruler&&
        (structural!==old.inspection?.ids[0]||props.inspection?.focus!==old.inspection?.focus)){
      const id=structureGroup(structural);
      home();
      const row=spec.structure?.panels?.strips?.points[Number(structural.split("#")[1])];
      const right=spec.model==="AE-101"?spec.hinge==="right":row?.face==="door_right";
      // See the bearing faces, keeping the opposite open leaf clear of the sight line.
      const sideAngle=spec.model==="AE-202"?.91:1.16;
      az=id===stripId&&props.open?(spec.model==="AE-202"&&!row?-.4:right?-sideAngle:sideAngle):spec.model==="AE-101"&&spec.hinge==="right"?-.32:.32;
      if(id.startsWith("structure/inner-")){
        const post=props.mounts.find(m=>m.inner&&id.endsWith("/"+m.inner.kind))?.inner;
        if(post)az=post.hand==="left"?1.04:-1.04;
      }
      pitch=id.startsWith("structure/outfit-")?(id.startsWith("structure/outfit-base")?-.65:.65):
        id==="structure/top"?.79:id==="structure/bottom"?-.79:.14;
      closeUp=true;
      if(priorUnit&&!matchMedia("(prefers-reduced-motion: reduce)").matches){
        const start=performance.now(),delta=az-priorAz;
        turn={start,az:priorAz,pitch:priorPitch,dx:Math.atan2(Math.sin(delta),Math.cos(delta)),dy:pitch-priorPitch};
        frameFrom={at:center.clone(),unit:priorUnit,start};az=priorAz;pitch=priorPitch;
      }
    }else if(props.inspection&&props.inspection.focus!==old.inspection?.focus){
      closeUp=true;pan.set(0,0,0);magnification=1;
    }
    const pivot=(doors.left??doors.right)?.parent?.position;
    const max=props.open?previewLimit(spec,swing):0;
    const angles=show?limitAngles(spec,plan,props.angles??{left:max,right:max}):props.angles;
    if(pivot)player.update({...props,angles,sequence:!!show&&(!props.angles||!!control&&(!max||Math.min(angles!.left,angles!.right)>=16))},{x:doors.left?pivot.x:spec.width-pivot.x,y:pivot.y});
    draw(true);
  }
  const resize=()=>{
    if (disposed || exploded || !canvas.clientWidth || !canvas.clientHeight) return;
    if (canvas.clientWidth===w && canvas.clientHeight===h) return;
    w=canvas.clientWidth; h=canvas.clientHeight;
    // Resizing clears the WebGL drawing buffer. Repopulate it before the browser paints.
    renderer.setSize(w,h,false);
    cancelAnimationFrame(frame);
    render(performance.now());
  };
  const observer = new ResizeObserver(resize);
  function cast(e: PointerEvent) {
    const b = canvas.getBoundingClientRect();
    ray.setFromCamera(new T.Vector2(2*(e.clientX-b.left)/b.width-1,1-2*(e.clientY-b.top)/b.height),camera);
  }
  function onPanel(m:Mount){
    if(!m.pose)return doors[m.hand]&&onDoor(doors[m.hand]!);
    const f=m.rule.frame;
    const {n,u,v}=f?{n:new T.Vector3(...f.n),u:new T.Vector3(...f.u),v:new T.Vector3(...f.v)}:mountingFace(props.spec,m.pose.surface);
    const group=fixedToBody(m)?base:doors[m.hand];
    if(!group)return null;
    const plane=new T.Plane().setFromNormalAndCoplanarPoint(n,new T.Vector3(...m.pose.at)).applyMatrix4(group.matrixWorld);
    const p=ray.ray.intersectPlane(plane,new T.Vector3());
    if(!p)return null;
    group.worldToLocal(p);
    return new T.Vector3(p.dot(u),0,p.dot(v));
  }
  function onDoor(group: T.Group) {
    const plane = new T.Plane(new T.Vector3(0,1,0),0).applyMatrix4(group.matrixWorld);
    const intersection = ray.ray.intersectPlane(plane,new T.Vector3());
    return intersection && group.worldToLocal(intersection);
  }
  function pickAt(e:PointerEvent) {
    hoverBoard=undefined;windowSide=undefined;parentHit=undefined;
    if(props.parentPick){
      const tool=props.parentPick;
      const parent=pieces.get(tool.target)?.object;
      const child=props.selected&&pieces.get(props.selected.id)?.object;
      if(child&&!props.parentPick.point&&props.selected?.rule.frame){
        const hit=ray.intersectObject(child,true).find(h=>h.object instanceof T.Mesh&&h.object.visible);
        if(hit)return hit.object;
      }
      if(tool.targets&&tool.targets.length>1){
        let nearest=Infinity;
        for(const id of tool.targets){
          const root=pieces.get(id)?.object;
          if(!root)continue;
          const hit=ray.intersectObject(root,true).find(h=>h.object instanceof T.Mesh&&h.object.visible);
          if(!hit||hit.distance>=nearest)continue;
          nearest=hit.distance;
          const framed=props.mounts.find(m=>m.rule.frame?.parent===id);
          parentHit=pickParent(tool,root,ray,framed?.rule.frame);
        }
      }else if(parent)parentHit=pickParent(tool,parent,ray,props.selected?.rule.frame);
      return;
    }
    if(props.boardView?.value){
      const moving=props.boardView.moving&&pieces.get(props.boardView.moving);
      if(moving&&moving.object.visible){
        const onPart=ray.intersectObject(moving.object,true).find(h=>h.object instanceof T.Mesh&&h.object.visible);
        if(onPart)return onPart.object;
      }
      hoverBoard=hitBoard(ray.intersectObject(base!,true),ray.ray,props.spec,props.boardView.value);
      return;
    }
    if(props.insideView){
      const rect=canvas.getBoundingClientRect();
      for(const m of props.mounts){
        if(!m.interior||m.id!==props.selected?.id)continue;
        for(const [u,y] of m.interior.points){
          const [sx,sy]=point(new T.Vector3(...atFace(m.interior,u,y)));
          if(Math.hypot(e.clientX-rect.left-sx,e.clientY-rect.top-sy)<12)return pieces.get(m.id)?.object;
        }
      }
    }
    if(props.crossView==="side"){
      // Keep the handle easy to grab even when a 2 mm flange occupies less than a pixel.
      const rect=canvas.getBoundingClientRect();
      const m=props.selected;
      if(m?.crossbar&&props.onCross){
        const [x,y]=point(new T.Vector3(...m.crossbar.centre));
        if(Math.hypot(e.clientX-rect.left-x,e.clientY-rect.top-y)<17)return pieces.get(m.id)?.object;
      }
    }
    if(props.insideView||props.crossView&&(props.crossView!=="cabinet"||props.open)){
      // Holes and the open side of a U-section should drag just like the solid metal.
      let nearest:T.Group|undefined, distance=Infinity;
      const hit=new T.Vector3(), box=new T.Box3();
      for(const m of props.mounts){
        const obj=pieces.get(m.id)?.object;
        const part=props.insideView?m.interior:m.crossbar;
        if(!obj?.visible||!part)continue;
        const b=part.bounds;
        box.min.fromArray(b);box.max.fromArray(b,3);box.expandByScalar(2);
        if(props.crossView==="side"){
          const slack=Math.max(0,14*camera.top*2/h-(b[4]-b[1])/2);
          box.min.y-=slack;box.max.y+=slack;
        }
        if(!ray.ray.intersectBox(box,hit))continue;
        const d=hit.distanceToSquared(ray.ray.origin);
        if(d<distance){nearest=obj;distance=d;}
      }
      if(nearest)return nearest;
    }
    if(props.fixView&&(props.selected?.fix?.kind==="wall"?Math.cos(az)<-.08:pitch>.08)){
      const rect=canvas.getBoundingClientRect();
      for(const m of props.mounts){
        const q=m.fix;
        if(!q||m.hardware==="plate"||q.kind!==props.selected?.fix?.kind)continue;
        const [sx,sy]=point(new T.Vector3(q.x,q.y,q.z));
        if(Math.hypot(e.clientX-rect.left-sx,e.clientY-rect.top-sy)<13)return pieces.get(m.id)?.object;
      }
    }
    if (props.hingeView==="holes" && props.selected) {
      const m=props.selected, pt=ray.ray.intersectPlane(new T.Plane(new T.Vector3(0,1,0),-20),new T.Vector3());
      if(pt && Math.abs(pt.x-m.x)<12 && Math.abs(pt.z-m.y)<22)return pieces.get(m.id)?.object;
      return;
    }
    if (props.bare && props.selected) {
      if(props.selected.rule.cut===false) return;
      const m=props.selected, group=doors[m.hand];
      const p=group && onDoor(group);
      if (p && Math.abs(p.x-m.x)<=m.w/2+4 && Math.abs(p.z-m.y)<=m.h/2+4) return pieces.get(m.id)?.object;
      return;
    }
    const solo=props.inspection?.isolate&&props.inspection.ids.length;
    const firstHit=ray.intersectObject(base!,true).find(hit=>{
      if(!(hit.object instanceof T.Mesh))return false;
      let target="";
      for(let obj:T.Object3D|null=hit.object;obj;obj=obj.parent){
        if(!obj.visible)return false;
        if(obj.userData.assembly)target=obj.userData.assembly;
        if(!target&&obj.userData.item)target=obj.userData.item;
        if(obj.userData.pick==="l0")target="diagram";
        if(/^v\d+$/.test(obj.userData.pick))target="panel/"+obj.userData.pick;
      }
      return !solo||!!props.inspection?.ids.some(id=>id===target||isStructure(id)&&structureGroup(target)===id);
    });
    if(props.boardView&&firstHit&&!solo)hoverBoard=pickBoard(firstHit,ray.ray,props.spec);
    if(props.windowPick&&!solo){
      const host=pieces.get(props.windowPick.parent)?.object;
      if(host)windowSide=windowAt(host,ray.ray,firstHit?.distance??Infinity,props.windowPick.apertureOnly);
    }
    return firstHit?.object;
  }
  function down(e: PointerEvent) {
    if (!base || drag || !e.isPrimary) return;
    e.preventDefault(); canvas.focus({preventScroll:true});
    canvas.setPointerCapture(e.pointerId);
    // When measuring, a drag over a part rotates the camera without picking it.
    if(props.inspection?.ruler){
      drag={x:e.clientX,y:e.clientY,yaw:az,pitch,center:pan.clone(),mode:e.button!==0||e.shiftKey?"pan":"rotate",moved:false};
      return;
    }
    cast(e);
    let node: T.Object3D | null = pickAt(e) ?? null;
    let device:Spot|undefined;
    let surface=node?.userData.surface;
    if(surface==="back"&&props.cabinet&&Math.abs(Math.cos(az))<.08)surface=undefined;
    let hit: string | undefined, hand: Hand | undefined;
    while (node) {
      const target=node.userData.assembly;
      if(!hit&&target&&props.materialTargets?.has(structureGroup(target)))
        hit=target;
      if(props.assemblySource&&props.spec.structure?.panels&&(node.userData.assembly?.startsWith(braceId+"#")||node.userData.assembly?.startsWith(stripId+"#")))
        hit=node.userData.assembly;
      const nested=hit&&props.materialTargets?.has(structureGroup(hit));
      if (node.userData.item&&!nested&&!(props.inspection&&hit?.startsWith("guide/"))) hit = node.userData.item;
      if (node.userData.control) {
        device=node.userData.control;
        surface=controlId(device!);
      }
      if (node.userData.entry!=null) surface="entry/"+node.userData.entry;
      if (node.userData.pick) surface="panel/"+node.userData.pick;
      if (props.inspection&&node.userData.pick==="l0")hit="diagram";
      if (props.inspection&&/^v\d+$/.test(node.userData.pick))hit=surface;
      if (node.userData.hand) hand = node.userData.hand;
      node = node.parent;
    }
    // The on-screen cross is also a handle, including over an open section of a folded part.
    if (props.selected && (props.change||canLift(props.selected)) && guides && overlay.style.visibility === "visible") {
      const rect = overlay.children[2].children[1].getBoundingClientRect();
      if (Math.hypot(e.clientX - rect.x - rect.width/2,e.clientY - rect.y - rect.height/2)<17) hit = props.selected.id;
    }
    let item = props.mounts.find(m => m.id === hit);
    if (!props.inspection && props.onShiftHinge && item?.hardware==="tube") {
      const index=item.index;
      item=props.mounts.find(m=>m.hardware==="hinge" && m.index===index)??item;
      hit=item.id;
    }
    const local = item?.crossbar?new T.Vector3():item?.interior&&props.onInside?insidePlane(ray.ray,item.interior):canFix(item)&&item ? fixingPlane(ray.ray,item) : canShift(item)?new T.Vector3() : item && onPanel(item);
    const mode = e.button !== 0 || e.shiftKey ? "pan" : (canMove(item) || canLift(item) || canShift(item) || canFix(item)) && item && local ? "move" : props.insideView?.flat||props.crossView==="front"||props.crossView==="side" ? "pan" : "rotate";
    drag = { parentHit,windowSide,board:hoverBoard, x:e.clientX, y:e.clientY, yaw:az, pitch, center:pan.clone(), mode, hit, hand, item, device, surface, local:local ?? undefined, moved:false };
    if (!windowSide && !hoverBoard && item && (props.inspection?.minimized || !kindOf(item) || item.id!==props.selected?.id)) props.select(item.id);
    if(hit==="foam"||hit==="foam-lap"||hit==="diagram"||hit?.startsWith("panel/v"))props.select(hit);
    canvas.style.cursor=""; canvas.dataset.tool = mode;
  }
  function move(e: PointerEvent) {
    if (!drag) {
      if (!base || e.pointerType==="touch") return;
      cast(e);
      let node:T.Object3D|null=pickAt(e)??null;
      let cursor=hoverBoard||windowSide?"pointer":"grab";
      while(node) {
        if (node.userData.item) { const m=props.mounts.find(m=>m.id===node!.userData.item); cursor=canMove(m) || canLift(m) || canShift(m) || canFix(m) ? "move":"pointer"; break; }
        if (node.userData.control){cursor=props.controls?.drag?"move":"pointer";break;}
        if ((node.userData.pick||node.userData.entry!=null)&&props.onFace)cursor="pointer";
        if (node.userData.hand && props.change && props.spec.model==="AE-202") cursor="pointer";
        node=node.parent;
      }
      if (canvas.style.cursor!==cursor) canvas.style.cursor=cursor;
      return;
    }
    if (!canvas.hasPointerCapture(e.pointerId)) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.hypot(dx,dy) < 3 && !drag.moved) return;
    if(drag.device&&props.controls?.drag&&drag.mode!=="pan"){
      const unit=2*camera.top/h;
      const factor=drag.device.item==="light"?(pitch>0?1:-1):1;
      props.controls.drag(drag.device,dx*unit,-dy*unit*factor,!drag.moved);
      drag.x=e.clientX;drag.y=e.clientY;drag.moved=true;return;
    }
    if((props.boardView||props.windowPick||props.inspection?.ruler)&&turn){turn=undefined;frameFrom=undefined;}
    drag.moved = true;
    const { item, local } = drag;
    if (drag.mode === "move" && item && local && (canMove(item) || canLift(item) || canShift(item) || canFix(item))) {
      if(item.crossbar&&props.onCross){
        const unit=2*camera.top/h,p=item.crossbar.position;
        props.onCross(item,p.lift-dy*unit/Math.max(.3,Math.cos(pitch)),p.offset+(props.crossView==="side"?dx*unit:0),!e.altKey);
        draw();return;
      }
      if(item.interior&&props.onInside){
        cast(e);
        const p=item.interior,delta=insidePlane(ray.ray,p)?.sub(local);
        if(delta)props.onInside(item,p.position.across+(side(p.position.face)?delta.z:delta.x),p.position.along+delta.y,!e.altKey);
        draw();return;
      }
      if(item.fix&&props.onFix){
        cast(e);
        const delta=fixingPlane(ray.ray,item)?.sub(local);
        if(delta)props.onFix(item,item.x+delta.x,item.fix.kind==="wall"?item.y+delta.z:item.fix.y+delta.y,!e.altKey);
        draw();return;
      }
      if (canShift(item)) {
        props.onShiftHinge?.(item,item.y-dy*2*camera.top/h/Math.max(.3,Math.cos(pitch)));
        draw();return;
      }
      cast(e);
      const delta = onPanel(item)?.sub(local);
      if (!delta) return;
      const { width, height } = item.pose??panelSize(props.spec);
      const clamp = (value: number, total: number, extent: number) =>
        Math.abs(value-total/2) <= 5 && !e.altKey ? total/2 : T.MathUtils.clamp(value,extent/2,total-extent/2);
      if (canLift(item)) props.onLift?.(clamp(item.y+delta.z,height,item.h));
      else if(item.pose?.anchorShift){
        // Asymmetric pins move with the footprint. Clamping the pin as if
        // it were the centre would let half the part leave the panel.
        const [l,b,r,t]=item.pose.rect,dx=item.x-(l+r)/2,dy=item.y-(b+t)/2;
        const pad=item.material.fitting?.datum?.fit?.clearance??0;
        props.change?.(positionRule(props.spec,item,clamp(item.x+delta.x-dx,width,item.w+2*pad)+dx,
          clamp(item.y+delta.z-dy,height,item.h+2*pad)+dy));
      }else props.change?.(positionRule(props.spec,item,clamp(item.x+delta.x,width,item.w),clamp(item.y+delta.z,height,item.h)));
    } else if (drag.mode === "pan") {
      const unit = 2*camera.right/w;
      pan.copy(drag.center).addScaledVector(new T.Vector3().setFromMatrixColumn(camera.matrixWorld,0),-dx*unit)
        .addScaledVector(new T.Vector3().setFromMatrixColumn(camera.matrixWorld,1),dy*unit);
    } else {
      az = drag.yaw - dx*.008;
      pitch = T.MathUtils.clamp(drag.pitch+dy*.008,-1.46,1.46);
    }
    draw();
  }
  function finish(e: PointerEvent) {
    if (!drag) return;
    const d = drag; drag = undefined;
    if(e.type==="pointerup"&&!d.moved&&d.mode!=="pan"){
      if(d.parentHit)props.parentPick?.pick(d.parentHit.id,d.parentHit.at);
      else if(d.windowSide)props.windowPick?.pick(d.windowSide);
      else if(d.board)props.boardView?.pick(d.board);
      else if(d.hit&&(isStructure(d.hit)||!d.item&&props.materialTargets?.has(d.hit)&&
        !d.hit.startsWith("panel/v")&&!d.hit.startsWith("foam")))props.select(d.hit);
      else if(props.inspection&&!props.inspection.ruler&&!d.hit&&!d.surface&&!d.hand)props.select("");
    }
    delete canvas.dataset.tool;
    const m=props.selected;
    if(!d.moved&&d.surface&&!d.hit&&d.mode!=="pan")props.onFace?.(d.surface);
    if(d.moved&&d.mode==="move"&&focus&&m?.fix){focus={x:m.x,y:m.y};draw();}
    if (d.moved && d.mode==="move" && focus && m && (kindOf(m)||canShift(m)) &&
        (canShift(m)||Math.max(Math.abs(focus.x-m.x),Math.abs(focus.y-m.y))>14/magnification)) {
      focus={x:m.x,y:m.y}; draw();
    }
    if (!props.boardView && e.type === "pointerup" && !d.moved && !d.hit && d.hand && d.mode !== "pan" && props.spec.model === "AE-202" && props.selected && !kindOf(props.selected)) {
      props.change?.({ ...props.selected.rule, face:d.hand });
    }
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
  }
  function zoom(factor: number) {
    magnification = T.MathUtils.clamp(magnification * factor,.55,6); draw();
  }
  function wheel(e: WheelEvent) { e.preventDefault(); zoom(Math.exp(-e.deltaY*.001)); }
  function key(e: KeyboardEvent) {
    const m = props.selected;
    if(props.controls?.drag&&props.controls.active&&["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key)){
      e.preventDefault();const step=e.shiftKey?10:1;
      const spot=props.controls.active;
      const fine=spot.item==="stop"&&props.controls.plan.config.leaves[spot.index]?.low;
      props.controls.drag(spot,step*(Number(e.key==="ArrowRight")-Number(e.key==="ArrowLeft")),
        (fine?step/10:step)*(Number(e.key==="ArrowUp")-Number(e.key==="ArrowDown")),!e.repeat);
      return;
    }
    if(m?.crossbar&&props.onCross&&["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key)){
      e.preventDefault();
      const p=m.crossbar.position,step=e.shiftKey?10:1;
      props.onCross(m,p.lift+step*(Number(e.key==="ArrowUp")-Number(e.key==="ArrowDown")),
        p.offset+step*(Number(e.key==="ArrowRight")-Number(e.key==="ArrowLeft")),false);
      return;
    }
    if(m?.interior&&props.onInside&&["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key)){
      e.preventDefault();
      const p=m.interior.position,step=e.shiftKey?10:1;
      const x=step*(Number(e.key==="ArrowRight")-Number(e.key==="ArrowLeft"));
      const y=step*(Number(e.key==="ArrowUp")-Number(e.key==="ArrowDown"));
      const wall=side(p.face);
      props.onInside(m,p.across+(wall?y:x),p.along+(wall?x:y)*(p.face==="right"||p.face==="top"?-1:1),false);
      return;
    }
    if(m?.fix&&props.onFix&&["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key)){
      e.preventDefault();
      const unit=e.shiftKey?10:1;
      const sign=Math.cos(az)<0?-1:1;
      const step=unit*(Number(e.key==="ArrowUp")-Number(e.key==="ArrowDown"));
      props.onFix(m,m.x+unit*sign*(Number(e.key==="ArrowRight")-Number(e.key==="ArrowLeft")),
        m.fix.kind==="wall"?m.y+step:m.fix.y+step*sign,false);
      return;
    }
    if(m && canShift(m) && ["ArrowUp","ArrowDown"].includes(e.key)){
      e.preventDefault();props.onShiftHinge?.(m,m.y+(e.key==="ArrowUp"?1:-1)*(e.shiftKey?10:1));return;
    }
    if (m && canLift(m) && ["ArrowUp","ArrowDown"].includes(e.key)) {
      e.preventDefault();
      props.onLift?.(m.y+(e.key==="ArrowUp"?1:-1)*(e.shiftKey?10:1)); return;
    }
    if (!m || !props.change || !canMove(m) || !["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key)) return;
    e.preventDefault();
    const delta = e.shiftKey ? 10 : 1;
    const sign = doors[m.hand]!.parent!.rotation.z;
    const dir = Math.cos(az - (props.lockView==="whole"?sign:0)) >= 0 ? 1 : -1;
    props.change(positionRule(props.spec,m, m.x+dir*delta*Number(e.key==="ArrowRight")-dir*delta*Number(e.key==="ArrowLeft"),
      m.y+delta*Number(e.key==="ArrowUp")-delta*Number(e.key==="ArrowDown")));
  }
  home(); setProps(first);
  const double=(event:MouseEvent)=>{
    if(!props.inspection||props.boardView?.value||event.button!==0)return;
    cast(event as PointerEvent);
    let o:T.Object3D|null=pickAt(event as PointerEvent)??null;
    while(o){
      if(o.userData.assembly?.startsWith(braceId+"#")||o.userData.assembly?.startsWith(stripId+"#")||o.userData.item||o.userData.pick==="l0"||/^v\d+$/.test(o.userData.pick)){props.inspection.locate();break;}
      o=o.parent;
    }
  };
  canvas.addEventListener("dblclick",double);
  resize(); observer.observe(canvas);
  canvas.addEventListener("pointerdown",down);
  canvas.addEventListener("pointermove",move);
  canvas.addEventListener("pointerup",finish);
  canvas.addEventListener("lostpointercapture",finish);
  canvas.addEventListener("wheel",wheel,{passive:false});
  canvas.addEventListener("keydown",key);
  const explode:Connect=(tree,pick,hover)=>{
    const viewer=explosionViewer(renderer,camera,center,tree,pick,hover);
    exploded=viewer;
    const tabIndex=canvas.tabIndex;
    canvas.tabIndex=-1;
    return {...viewer,dispose(){
      if(exploded!==viewer)return;
      viewer.dispose();exploded=undefined;canvas.tabIndex=tabIndex;
      // A view change can leave the element size intact but change the drawing buffer.
      if(!disposed){renderer.setSize(w,h,false);last=0;draw(true);}
    }};
  };
  return {
    update:setProps, zoom,explode,
    read:()=>base?readAssembly(base,doors,pieces,!!props.cabinet,[inspectionPlate,outline]):undefined,
    capture:():CameraState=>({az,pitch,zoom:magnification,x:pan.x,y:pan.y,z:pan.z,focus:focus&&{...focus}}),
    restore(v:CameraState){turn=undefined;frameFrom=undefined;az=v.az;pitch=v.pitch;magnification=v.zoom;pan.set(v.x,v.y,v.z);focus=v.focus;draw();},
    reset() { frameFrom=undefined; home(); draw(); },
    inspect(view:LockView) {
      const m=props.selected;
      if (!m) return;
      focus={x:m.x,y:m.y}; magnification=1; pan.set(0,0,0);
      const sign=m.hand==="right"?1:-1;
      az=view==="inside"?Math.PI+.26*sign:view==="front"?-.14*sign:0;
      pitch=view==="inside"?.1:view==="front"?.06:0;
      draw(true);
    },
    focus() {
      const m = props.selected;
      if (!m) return;
      if(props.reviewPose){closeUp=!closeUp;magnification=1;pan.set(0,0,0);draw(true);return;}
      if(m.interior){
        const face=m.interior.position.face,detail=!focus;
        home();
        if(detail){
          focus={x:m.x,y:m.y};
          az=face==="right"?-.62:face==="left"?.62:0;
          pitch=side(face)?.13:face==="top"?-.54:.54;
          if(!props.open)props.setOpen(true);
        }
        draw();return;
      }
      if(props.fixView&&m.outfit){home();draw();return;}
      if (props.hingeView && props.hingeView!=="cabinet") { home();draw();return; }
      const inside=m.rule.side==="inside" && m.hardware!=="ring";
      if (props.open !== inside) {
        props.setOpen(inside);
        requestAnimationFrame(()=>{ if (!disposed) { focus={x:m.x,y:m.y}; draw(); } });
      }
      focus = focus ? undefined : {x:m.x,y:m.y}; magnification = 1; pan.set(0,0,0);
      az = m.hardware==="hinge" ? (m.hand==="right"? .46 : -.46) :
        inside ? (m.hand === "right" ? -1 : 1)*Math.PI*.18 : 0;
      pitch = m.hardware==="ring" ? .35 : .02;
      draw();
    },
    front() { home(); az = 0; pitch = 0; draw(); },
    guides(active: boolean) { guides = active; draw(); },
    dispose() {
      disposed = true;
      exploded?.dispose();
      cancelAnimationFrame(frame); observer.disconnect();
      canvas.removeEventListener("pointerdown",down);
      canvas.removeEventListener("dblclick",double);
      datumOverlay?.dispose();colors.dispose();faces?.dispose();
      canvas.removeEventListener("pointermove",move);
      canvas.removeEventListener("pointerup",finish);
      canvas.removeEventListener("lostpointercapture",finish);
      canvas.removeEventListener("wheel",wheel);
      canvas.removeEventListener("keydown",key);
      if(oldModel)disposeTree(oldModel);
      mist.dispose();red.dispose();amber.dispose();secondaryInk.dispose();violet.dispose();violetSheet.dispose();passed.dispose();frameInk.dispose();ghostInk.dispose();before?.removeFromParent();target.remove();
      disposeTree(scene);
      light.shadow.dispose();
      renderer.dispose();
      // The matching queue opens many short-lived views in a single session.
      // Release only detached canvases, never a remounted React view.
      if(first.releaseOnUnmount)queueMicrotask(()=>{if(!canvas.isConnected)renderer.forceContextLoss();});
    },
  };
}

export function FittingStage(props: SceneProps) {
  const canvas = useRef<HTMLCanvasElement>(null), overlay = useRef<SVGSVGElement>(null);
  const live = useRef<ReturnType<typeof renderStage> | null>(null);
  const [show,setShow] = useState(!props.automatic);
  const section=useRef<HTMLCanvasElement>(null);
  const marks=useRef<HTMLDivElement>(null);
  const [inspect,setInspect]=useState<{id:string;side:LockView}>();
  const lock=props.spotlight||props.reviewPose?undefined:kindOf(props.selected);
  // Hold the closed door for a close-up of the insert and rods in the rule editor.
  const inspectDrive=!!props.reviewPose&&!props.spotlight&&!props.boardView?.value&&
    !props.boardView?.mini&&!props.parentPick&&(kindOf(props.selected)==="MS821"||
      !!props.selected?.direction&&props.mounts.some(m=>kindOf(m)==="MS821"));
  const view=lock && inspect?.id===props.selected?.id ? inspect?.side??"whole" : "whole";
  const [request,aim]=useState(0);
  const [trial,setTrial]=useState(defaultMotion);
  const [freeId,release]=useState<string>();
  const [reading,setReading]=useState<Reading>({phase:"已锁闭"});
  const [innerTarget,setInnerTarget]=useState<string>();
  const innerDrive=view==="whole"&&!props.innerView?props.innerDrive:undefined;
  const innerOpen=!!innerDrive&&props.open&&innerTarget===innerDrive.key;
  const innerBlocked=innerOpen&&!!reading.warning&&reading.innerPhase==="已锁闭";
  useLayoutEffect(()=>{
    if(!props.open||innerTarget!==innerDrive?.key)setInnerTarget(undefined);
  },[props.open,innerDrive?.key,innerTarget]);
  const {onOuterReady}=props;
  useLayoutEffect(()=>{
    const source=props.assemblySource;
    if(!source)return;
    source.current={read:()=>live.current?.read(),explode:(...args)=>live.current!.explode(...args)};
    return ()=>{source.current=null;};
  },[props.assemblySource]);
  useLayoutEffect(()=>onOuterReady?.(reading.phase==="已开门"),[reading.phase,onOuterReady]);
  const controlPlan=visibleControlPlan(props,view);
  const references=useControlAssets(controlPlan,props.controls?.mode==="detail"?props.controls.active:undefined);
  const reportRefs=props.controls?.loaded;
  useLayoutEffect(()=>{reportRefs?.(references);},[references,reportRefs]);
  const input:StageInput={...props,innerDrive,innerOpen,references,bare:view==="holes",trial,lockView:view,
    released:!!(lock||inspectDrive)&&!!freeId&&props.selected?.id===freeId};
  const [error,setError] = useState(false);
  useLayoutEffect(() => {
    try { live.current = renderStage(canvas.current!,overlay.current!,section.current!,input,setReading,marks.current!); }
    catch { setError(true); props.reviewPose?.onError(); }
    return () => { live.current?.dispose(); live.current=null; };
  }, []);
  const work=useWork();
  const memory=props.reviewPose?undefined:work?.camera;
  useLayoutEffect(()=>{
    if(!memory||!props.inspection)return;
    memory.capture=()=>live.current!.capture();
    return ()=>{delete memory.capture;};
  },[memory,!!props.inspection]);
  useLayoutEffect(() => {
    live.current?.update(input);
    const pose=memory?.restore??memory?.startup;
    if(memory&&pose&&props.inspection&&live.current){
      live.current.restore(pose);delete memory.restore;
    }
  });
  useLayoutEffect(()=>{ if (view!=="whole") live.current?.inspect(view); },
    [view,request,props.cabinet,props.spec.model,props.spec.hinge,props.spec.width,props.spec.height,props.spec.depth]);
  useLayoutEffect(()=>{ if (!lock||inspect?.id!==props.selected?.id)setInspect(undefined); },
    [lock,props.selected?.id]);
  useLayoutEffect(()=>release(undefined),[props.selected?.id,props.spec.model,props.spec.hinge,props.open,inspectDrive]);
  function choose(side:LockView) {
    setInspect(side==="whole"?undefined:{id:props.selected!.id,side});
    if(side==="whole")live.current?.reset();
    aim(n=>n+1);
  }
  const instructions = props.parentPick?"三维部件试装，点击父件选面，拖动配件定位":props.windowPick?"三维试装，点击底座窗口切换盖板，拖动旋转":props.boardView?"三维选板，点击安装面，拖动旋转，滚轮缩放":props.controls?"门控与照明三维试装，拖动部件定位，方向键微调，拖空白旋转":props.crossView?"上下拖动调高度，侧看时左右调进深，方向键微调":props.insideView?"拖动柜内件定位，方向键微调，点板面换位":props.onFix?"拖动安装点，方向键微调，拖动空白处旋转":props.onShiftHinge?"铰链试装，拖动上下铰链或按上下键微调":
    props.onLift ? "三维试装，拖动大锁或按上下键调节高度，拖动空白处旋转" :
    props.change ? "三维试装，拖动零件定位，方向键微调，拖动空白处旋转" : "三维试装，拖动旋转，滚轮缩放";
  return <div className="fit-stage" data-lock-view={lock?view:undefined}>
    <canvas ref={canvas} tabIndex={view==="section"?-1:0} aria-label={instructions}
      onContextMenu={e => e.preventDefault()} />
    <svg className="fit-guide" aria-hidden="true" ref={overlay}>
      {(["x","y"] as const).map(key => <g key={key}>
        <path strokeDasharray="4 4" /><path /><circle r="3" />
        <g className="fit-measure" onClick={() => props.focusField?.(key)}>
          <rect x="-33" y="-12" width="66" height="24" rx="7" />
          <text textAnchor="middle" y="4" />
        </g>
      </g>)}
      <g className="fit-handle"><path className="fit-lead"/><circle r="12" /><path d="M-6 0H6M0 -6V6M-4 -2L-6 0L-4 2M4 2L6 0L4 -2M-2 -4L0 -6L2 -4M-2 4L0 6L2 4" /></g>
    </svg>
    <canvas className="lock-section" ref={section} role="img" hidden={view!=="section"} aria-label="锁具侧面剖视"/>
    <div className="rod-marks" hidden ref={marks} aria-hidden="true"><span><b/></span><span><b/></span></div>
    {error && <span className="fit-fail" role="alert">三维渲染不可用，请检查浏览器图形加速。</span>}
    <div className="fit-view-tools" aria-label="视图工具">
      <button type="button" aria-label="放大" title="放大" onClick={() => live.current?.zoom(1.24)}><Plus/></button>
      <button type="button" aria-label="缩小" title="缩小" onClick={() => live.current?.zoom(1/1.24)}><Minus/></button>
      {!props.windowPick?.side&&!props.boardView?.value&&!props.boardView?.mini&&!props.controls&&!props.crossView&&!props.innerView&&!props.insideView&&!props.fixView&&<><button type="button" aria-label="正视" title="正视" onClick={() => {if(lock)choose("whole");else setInspect(undefined);live.current?.front();}}><Maximize/></button>
      <button type="button" aria-label="定位零件" title="定位零件" disabled={!props.selected&&!props.inspection?.ids.some(isStructure)}
        onClick={() => props.inspection?.ids.some(isStructure)?props.inspection.locate():lock?choose(view==="whole"?"front":"whole"):live.current?.focus()}><Focus/></button>
      {props.inspection?.measure? <button type="button" aria-label="显示尺寸" title="显示尺寸"
        aria-pressed={!!props.inspection.ruler} onClick={props.inspection.measure}><Ruler/></button> :
      <button type="button" aria-label="显示尺寸" title="显示尺寸" disabled={view==="inside"||view==="holes"||props.automatic && (!props.selected || !!props.selected.hardware)} aria-pressed={show && !props.selected?.hardware} onClick={() => {
        setShow(!show); live.current?.guides(!show);
      }}><Ruler/></button>}
      </>}
      <button type="button" aria-label="复位视角" title="复位视角" onClick={() => {setInspect(undefined);props.viewHinge?.("cabinet");props.viewFix?.("whole");live.current?.reset();}}><RotateCcw/></button>
    </div>
    {props.insideView&&<div className="lock-views" role="group" aria-label="柜内视图">
      {([false,true] as const).map(flat=><button type="button" key={String(flat)}
        aria-pressed={props.insideView!.flat===flat}
        onClick={()=>props.insideView?.flat===flat?live.current?.reset():props.onFlat?.(flat)}>
        {flat?"正看安装面":"看柜内"}</button>)}
    </div>}
    {props.fixView&&<div className="lock-views hinge-views fix-views" role="group" aria-label="安装视图">
      {([["whole","整柜"],["detail","近看"],["holes","看孔"],["split","拆开看"]] as const).map(([mode,title])=>
        <button type="button" key={mode} aria-pressed={props.fixView===mode} onClick={()=>props.fixView===mode?live.current?.reset():props.viewFix?.(mode)}>{title}</button>)}
    </div>}
    {props.hingeView&&<div className="lock-views hinge-views" role="group" aria-label="铰链视图">
      {([["cabinet","整柜"],["joint","配合"],["holes","看孔"],["axis","轴线"]] as const).map(([mode,title])=>
        <button type="button" key={mode} aria-pressed={props.hingeView===mode} onClick={()=>props.hingeView===mode?live.current?.reset():props.viewHinge?.(mode)}>{title}</button>)}
    </div>}
    {lock&&props.selected&&<LockTools key={props.selected.id} kind={lock} pairedFrame={!!props.selected.lockFrame} rods={props.mounts.filter(m=>m.direction).length}
      view={view} choose={choose} reading={reading} trial={trial} change={setTrial} open={props.open}
      released={input.released} action={(open,free)=>{
        if(open!==props.open&&view!=="section")choose("whole");
        else if(view==="holes")choose("front");
        release(free?props.selected!.id:undefined);
        props.setOpen(open);
      }}/>}
    {view!=="holes"&&!props.spotlight?.review&&<Risk reading={reading}/>}
    {view==="holes"&&<span className="lock-legend">{props.selected?.rule.cut===false?"自动开孔已关闭":
      lock==="MS821"?"MS821 · 双异形孔 + 中心孔":"MS813 · 方孔"}{props.selected?.rule.cut!==false && (props.change||props.onLift)?" · 拖孔移位":""}</span>}
    {innerDrive&&!props.hideDoorButton&&<div className="fit-door-btn fit-door-pair" role="group" aria-label="内外门联动">
      <button type="button" aria-pressed={props.open} onClick={()=>{
        release(undefined);setInnerTarget(undefined);props.setOpen(!props.open);
      }} title={props.open&&innerOpen?"先关内门，再关外门":undefined}>
        {props.open?<DoorClosed/>:<DoorOpen/>}{props.open?"关外门":"开外门"}
      </button>
      <button type="button" aria-pressed={innerOpen&&!innerBlocked} disabled={innerBlocked} onClick={()=>{
        setInnerTarget(innerOpen?undefined:innerDrive.key);
        if(!props.open)props.setOpen(true);
      }} title={innerBlocked?reading.warning:innerOpen?"仅关闭内门":props.open?"打开内门":"先开外门，再开内门"}>
        {innerOpen&&!innerBlocked?<DoorClosed/>:<DoorOpen/>}{innerOpen&&!innerBlocked?"关内门":"开内门"}
      </button>
      <span className="sr-only" role="status" aria-live="polite">
        外门{reading.phase}，内门{reading.innerPhase}{reading.innerPhase==="已开门"?" "+innerDrive.limit+"°":""}
      </span>
    </div>}
    {!innerDrive&&!props.hideDoorButton&&!props.crossView&&!props.innerView&&!props.insideView&&!props.fixView&&!props.hingeView&&!lock&&
      (inspectDrive?<div className="fit-door-btn ms821-actions" role="group" aria-label="门锁联动">
        {props.open?<span title="关门后自动锁闭"><LockKeyholeOpen/>{reading.phase==="解锁中"?"解锁中":"已解锁"}</span>:
          <button type="button" title={input.released?"锁闭":"保持关门，单独解锁"}
            onClick={()=>release(input.released?undefined:props.selected?.id)}>
            {input.released?<LockKeyhole/>:<LockKeyholeOpen/>}{input.released?"锁闭":"解锁"}</button>}
        <button type="button" onClick={()=>props.setOpen(!props.open)}>
          {props.open?<DoorClosed/>:<DoorOpen/>}{props.open?"关门":"开门"}</button>
      </div>:<button type="button" className="fit-door-btn" onClick={() => {setInspect(undefined);props.setOpen(!props.open);}}>
        {props.open ? <DoorClosed/> : <DoorOpen/>}{props.open ? "关门" : "开门"}</button>)}
  </div>;
}
