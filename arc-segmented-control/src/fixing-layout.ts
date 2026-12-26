import {points as studPoints} from "./structure-layout";
import profile from "./ae-linkage.json" with {type:"json"};
import {mm} from "./ae-linkage";
import type {CabinetDraft,CabinetHole} from "./engineering-api";
import type {Spec, Mount} from "./fitting-layout";

import type {PriceRecord} from "./price-library-api";

// The review index includes registered engineering trials in addition to catalog targets.
// Mirror the exact model/version predicates without extending the commercial catalog.
export function registeredTrial(p:PriceRecord,scope:string,{wallRule:wall,liftingRule:lift,railRule:rail,baseWindowRule:windows}:{railRule?:typeof profile.railRule;baseWindowRule?:typeof profile.baseWindowRule;wallRule?:WallRule;liftingRule?:LiftingRule}){
  if(!p.selectable)return false;
  if(rail?.scopes.includes(scope)&&p.version===rail.modelVersion&&p.code===p.modelCode&&p.meshUrl&&
      Object.hasOwn(profile.interior.rails,p.code)&&!p.fitting?.revision)return true;
  if(windows?.scopes.includes(scope)&&p.version===windows.modelVersion&&p.code===p.modelCode&&p.meshUrl&&p.fitting&&
      p.targets?.includes("AE-101")&&[profile.outfitCodes.base,profile.outfitCodes.cover].includes(p.code))return true;
  if(wall?.scopes.includes(scope)&&p.version===wall.modelVersion&&p.code===p.modelCode&&p.meshUrl&&
      wall.variants.some(v=>v.code===p.code))return true;
  return scope==="AE-202"&&!!lift?.scopes.includes(scope)&&p.version===lift.modelVersion&&
    !!p.targets?.includes("AE-101")&&((p.code===lift.code&&p.modelCode==="AE-PUR-"+p.code)||
      (p.code===lift.plate&&p.modelCode===p.code));
}

export type WallDirection=keyof typeof profile.wallRule.directions;
export type WallRule=typeof profile.wallRule;
export type WallVariant=WallRule["variants"][number];
export const wallCodes=profile.wallRule.variants.map(v=>v.code);
export const eyeCode="30315000020", plateCode="FJ.AE.DHJQB.50";
export type Fixing=typeof profile.fixing & {wallDirection?:WallDirection;structure?:import("./structure-layout").Core;crossbars?:import("./crossbar-layout").CrossSettings;innerDoor?:import("./inner-door-layout").InnerConfig;interior?:import("./interior-layout").InteriorSettings;outfit?:import("./outfit-layout").OutfitSettings};
export type Point=Fixing["wall"]["points"][number];
export type Family=keyof typeof profile.fixing;
export type Station={
  kind:Family; corner?:string; item:string; index:number; x:number; y:number; z:number; turn:number;
  wallSeat?:{origin:[number,number,number];quarter:number;gap:number};
  offset?:number[];
  face:"back"|"top"; u:number; v:number; diameter:number; source:"native"|"manual"|"new"|"off";
  holeId?:string; issue:string;
};
export type LiftingRule=typeof profile.liftingRule & {minHeight?:number;maxHeight?:number};
export function liftingParts(parts:CabinetDraft["parts"],depth:string) {
  const r=profile.liftingRule,d=Number(depth);
  if(!(d>=1&&d<=10000))return parts;
  const qty=d>=r.fourFromDepth?r.deepQuantity:r.quantity;
  const change=(p:typeof parts[number])=>p.code===r.code&&p.version===r.modelVersion&&p.perUnit!==qty;
  return parts.some(change)?parts.map(p=>change(p)?{...p,perUnit:qty}:p):parts;
}
export type FixingPlan={wallRule?:WallVariant & {direction?:WallDirection;pending:string[];edge:number;quantity:number;revision:number};liftingRule?:LiftingRule;crossbars?:import("./crossbar-layout").CrossPlan;innerDoor?:import("./inner-door-layout").InnerPlan;interior?:import("./interior-layout").InteriorPlan;outfit?:import("./outfit-layout").OutfitPlan;settings:Fixing;stations:Station[];holes:CabinetHole[];issues:string[];wrap?:number;top?:number};
export const defaultFixing=profile.fixing;
export function trialFixings():Fixing{
  const out=structuredClone({...profile.fixing,outfit:profile.outfit});
  for(const f of [out.wall,out.ring,out.outfit.base,out.outfit.slope,out.outfit.weld])f.drill=false;
  return out;
}

const {panel,panelLayout,bracket,bracketLayout}=profile.crossbars;
const panelCounts:Readonly<Record<number,number>>=panelLayout.counts;
type Height=string|number;
type PanelItem={code:string;version:number|null;perUnit:number};
export function panelCount(model:string|undefined,height?:Height){
  return model==="AE-101"||model==="AE-202"?panelCounts[Number(height)]:undefined;
}

// Match the saved quantity to the old drawing before resizing. A custom row
// layout or a different quantity belongs to the project, including on reload.
export function resizePanels<T extends PanelItem>(parts:T[],model:string,from:Height,to:Height,fixing?:Fixing):T[]{
  const old=panelCount(model,from),qty=panelCount(model,to);
  if(!old||!qty||old===qty||fixing?.crossbars?.[panel]?.length)return parts;
  const auto=(p:T)=>p.code===panel&&p.version===panelLayout.version&&p.perUnit===old;
  return parts.some(auto)?parts.map(p=>auto(p)?{...p,perUnit:qty}:p):parts;
}

// Preview and commit the same immutable patch. A failed check or an undo
// still has the prior cabinet's positions. Each SKU owns its own settings.
export function syncCrossRemoval(d:CabinetDraft,patch:Partial<CabinetDraft>):Partial<CabinetDraft>{
  const fixing=patch.fixingSettings??d.fixingSettings;
  const parts=patch.parts;
  if(!parts||!fixing?.crossbars)return patch;
  const crossbars={...fixing.crossbars};
  let changed=false;
  for(const [code,version] of [[panel,panelLayout.version],[bracket,bracketLayout.version]] as const){
    if(crossbars[code]&&!parts.some(p=>p.code===code)&&d.parts.some(p=>p.code===code&&p.version===version)){
      delete crossbars[code];
      changed=true;
    }
  }
  if(!changed)return patch;
  const next:Fixing={...fixing,crossbars};
  if(!Object.keys(crossbars).length)delete next.crossbars;
  return {...patch,fixingSettings:next};
}

export function initialCount(code:string,model?:string,height?:Height,version?:number|null,previous?:number) {
  if(code===panel&&version===panelLayout.version)return panelCount(model,height)??previous??1;
  if(code===bracket&&version===bracketLayout.version&&(model==="AE-101"||model==="AE-202"))return 1;
  if(previous!==undefined)return previous;
  if(model==="AE-101"&&code===eyeCode)return 2;
  return (model==="AE-101"||model==="AE-202")&&wallCodes.includes(code)?4:1;
}
export const cornerNames=["左上","右上","左下","右下"];
export function positionName(m:Mount){
  return m.fix?.kind==="wall" ? "背面"+cornerNames[m.index] : (m.fix?.corner??(m.index?"右":"左"))+(m.hardware==="plate"?"加强板":"吊环");
}
export function adjustPoint(f:Fixing,kind:Family,i:number,patch:Partial<Point>,sync=f[kind].sync):Fixing {
  const active=f[kind], point={...active.points[i],...patch};
  return {...f,[kind]:{...active,sync,points:active.points.map((p,j)=>sync||i===j?point:p)}};
}
export function dragFixing(f:Fixing,s:Spec,at:Station,x:number,y:number,snap:boolean):Fixing {
  const wall=at.kind==="wall",i=at.index;
  if(at.offset){x-=at.offset[0];y-=at.offset[wall?2:1];}
  const clamp=(v:number,max:number)=>mm(Math.min(max,Math.max(0,v)));
  let a=clamp(Boolean(i%2)===wall ? x : s.width-x,s.width);
  let b=wall?clamp(i<2?s.height-y:y,s.height):mm(clamp(y,s.depth)-(s.depth+20)/2);
  if(snap&&wall&&Math.hypot(a-20,b-20)<9)a=b=20;
  if(snap&&!wall&&Math.abs(b)<5)b=0;
  return adjustPoint(f,at.kind,i,{a,b});
}

// The back camera looks toward -Y. The drawing still measures X from the front left.
export function liveStation(s:Spec,f:Fixing,seed:Station,count:number,manual:CabinetHole[],wrap=s.frameGauge??1.5):Station {
  const {width:w,height:h,depth:d}=s,{index:i,kind}=seed, wall=kind==="wall";
  const {drill,points,diameter,sync}=f[kind], {a,b,turn}=points[i];
  const [dx,dy,dz]=seed.offset??[0,0,0];
  const x=mm((!wall&&count===1&&sync ? w/2 : Boolean(i%2)===wall ? a : w-a)+dx);
  const y=wall?d:mm((d+20)/2+b+dy), z=wall?mm((i<2?h-b:b)+dz):h;
  const ux=s.model==="AE-101"&&s.hinge==="right"?w-x:x;
  const u=mm(wall?ux:ux-wrap),v=wall?z:mm(d-wrap-.1-y);
  const at:Station={...seed,x,y,z,u,v,turn,diameter,source:"off",holeId:undefined,issue:""};
  if(wall){
    if(Math.min(u,v,w-u,h-v)<4+diameter/2)at.issue="壁挂孔过于靠近板边";
    for(const [sx,sy] of studPoints(w,h,f.structure))
      if(Math.hypot(x-sx,z-sy)<=6+diameter/2)at.issue||="避开安装板螺柱";
    const edge=Math.hypot(Math.min(u,w-u)-20,Math.min(v,h-v)-20);
    if(edge<.001){at.source="native";at.diameter=8.5;}
    else if(edge<=9.1+diameter/2)at.issue||="靠近背板压型，请吸附原孔或移远";
  }else if(Math.min(u,w-2*wrap-u,v,d-22.6-wrap-v)<27)at.issue="吊装位置过于靠近折边";
  for(const hole of manual){
    if(hole.face!==at.face)continue;
    const du=Math.abs(u-hole.u),dv=Math.abs(v-hole.v);
    const gap=hole.type==="circle"?Math.hypot(du,dv)-hole.diameter!/2:
      Math.hypot(Math.max(0,du-hole.width!/2),Math.max(0,dv-hole.height!/2));
    if(gap>diameter/2+.001)continue;
    if(at.source==="off"&&hole.type==="circle"&&Math.abs(hole.diameter!-diameter)<.001&&Math.hypot(du,dv)<.001){
      at.source="manual";at.holeId=hole.id;
    }else at.issue||="与孔位 "+hole.id+" 重叠";
  }
  if(!at.issue&&drill&&at.source==="off")at.source="new";
  return at;
}
export function fixings(plan:FixingPlan,s:Spec,f:Fixing|undefined,manual:CabinetHole[]){
  if(!f)return plan.stations;
  const count=plan.stations.filter(p=>p.kind==="ring").length;
  const points=plan.stations.map(p=>p.wallSeat||plan.liftingRule&&p.kind==="ring"?p:liveStation(s,f,p,count,manual,plan.wrap));
  for(const p of points){
    const wall=p.kind==="wall";
    if(points.some(q=>q!==p&&q.kind===p.kind&&Math.abs(q.u-p.u)<(wall?59:52)&&Math.abs(q.v-p.v)<(wall?59:50)))
      p.issue||="安装件相互重叠";
  }
  return points;
}
