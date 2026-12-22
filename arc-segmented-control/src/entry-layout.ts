import profile from "./ae-linkage.json" with {type:"json"};
import type {Spec} from "./fitting-layout";
import type {FixingPlan} from "./fixing-layout";
import type {CabinetHole} from "./engineering-api";

export const rule=profile.entry;
export type Plate=typeof rule.plate;
export type EntryRule=typeof profile.entryRule|typeof profile.flatEntryRule;
export type Template=EntryRule["templates"][number];
export type Config={standard?:string;revision?:number;plates:Plate[];sync:boolean;cut:boolean;approved?:string};
export type Mark={x:number;y:number;u:number;v:number};
export type Panel=Mark&{openingY?:number;width:number;depth:number;clearWidth:number;clearDepth:number;points:Mark[];issue:string};
export type FrameWindow={left:number;right:number;front:number;rear:number;unsupported:boolean};
export type Plan={frameWindow?:FrameWindow|null;standard?:Template;rule?:EntryRule;hold?:string;config:Config;plates:Panel[];holes:CabinetHole[];marks:Mark[];issues:string[];check:string;
  pending:boolean;kits:{name:string;unit:string;perUnit:number}[]};
export type Handle="move"|"left"|"right"|"front"|"rear";
export type View="whole"|"bottom"|"explode"|"holes";
export type Obstacle={x:number;y:number;width:number;depth:number;label:string;circle?:boolean};
export const blank:Config={plates:[],sync:true,cut:false};
export const recommended=(s:Spec)=>s.model==="AE-202"&&s.width>=rule.pairAt?2:1;
export const mm=(n:number)=>Math.round(n*1e4)/1e4;
export const clamp=(n:number,min:number,max:number)=>mm(Math.max(min,Math.min(n,max)));

export function preset(s:Spec,count=recommended(s),boss=false):Config{
  if(!count)return blank;
  const p=rule.plate;
  // A nominal example, retaining the front return and rear seal on shallow cabinets.
  const side=clamp((s.width/count-100)/2,24,p.side);
  const rear=clamp((s.depth-116)/2,16,p.rear);
  return {...blank,plates:Array.from({length:count},()=>({...p,side,inner:count===2?p.inner:side,
    rear,front:rear+20,boss:boss?24:0}))};
}
export function update(cfg:Config,index:number,v:Partial<Plate>):Config{
  const p={...cfg.plates[index],...v};
  return {sync:cfg.sync,cut:cfg.cut,plates:cfg.plates.map((a,i)=>i===index||cfg.sync?p:a)};
}
export function drag(cfg:Config,index:number,handle:Handle,dx:number,dy:number){
  const p=cfg.plates[index];
  const delta=(k:Handle,n:number)=>handle==="move"||handle===k?n:0;
  const outer=index?-delta("right",dx):delta("left",dx);
  const inner=index?delta("left",dx):-delta("right",dx);
  // Stop at the centreline without squeezing a panel dragged as a unit.
  const x=handle==="move"?clamp(outer,-p.side,p.inner):outer;
  const y=handle==="move"?clamp(dy,-p.front,p.rear):dy;
  return update(cfg,index,{side:clamp(p.side+x,...range("side")),
    inner:clamp(p.inner+(handle==="move"?-x:inner),...range("inner")),
    front:clamp(p.front+delta("front",y),...range("front")),rear:clamp(p.rear-delta("rear",y),...range("rear"))});
}
export const range=(k:keyof typeof rule.limits)=>rule.limits[k] as [number,number];

export function layout(s:Spec,cfg:Config,manual:CabinetHole[]=[],fixture?:FixingPlan){
  const {width:w,depth:d}=s,wrap=s.structure?.wrap??s.frameGauge??1.5;
  const reverse=s.model==="AE-101"&&s.hinge==="right";
  const mark=(x:number,y:number)=>({x:mm(x),y:mm(y),u:mm((reverse?w-x:x)-wrap),v:mm(d-wrap-.1-y)});
  const pair=cfg.plates.length===2;
  const gap=pair?mm(cfg.plates[0].inner+cfg.plates[1].inner):0;
  const base=fixture?.outfit?.parts.find(p=>p.kind==="base");
  const obstacles:Obstacle[]=manual.filter(h=>h.face==="bottom").map(h=>({
    x:reverse?w-wrap-h.u:wrap+h.u,y:d-wrap-.1-h.v,circle:h.type==="circle",
    width:h.type==="circle"?h.diameter:h.width,depth:h.type==="circle"?h.diameter:h.height,label:"已有孔 "+h.id
  }));
  for(const group of [fixture?.interior,fixture?.innerDoor,fixture?.crossbars]){
    for(const item of group?.parts??[]){
      const [a,b,z,c,e]=item.bounds;
      if(z<(s.structure?.panel.bottom??1.5)+18)obstacles.push({x:(a+c)/2,y:(b+e)/2,width:c-a,depth:e-b,label:item.code});
    }
  }
  // Keep the bottom fastening envelope clear of the rear mounting plate.
  if(s.structure&&s.structure.panel.bottom+18>(s.structure.origin?.[1]??17.5)){
    const g=s.structure.gauge.mount;
    obstacles.push({x:(s.structure.origin?.[0]??27.5)+s.structure.width/2,y:d-25-g/2,width:s.structure.width,depth:g,label:"安装板下沿"});
  }
  for(const {x,y} of base?.points??[])obstacles.push({x,y,width:18,depth:18,circle:true,label:"底座固定点"});
  const issues:string[]=[];
  const plates=cfg.plates.map((p,i)=>{
    const x0=i?w/2+p.inner:p.side,x1=i?w-p.side:(pair?w/2:w)-p.inner,y0=p.front,y1=d-p.rear;
    const width=mm(x1-x0),depth=mm(y1-y0),clearWidth=mm(width-2*p.lap),clearDepth=mm(depth-2*p.lap);
    const name=pair?(i?"右板":"左板"):"进线板";
    const faults:string[]=[];
    if(Math.min(x0-wrap,w-wrap-x1,y0-22.5,d-wrap-.1-y1)<rule.bend)faults.push("靠近底板折边或密封槽");
    if(pair&&gap<rule.minGap)faults.push("中缝不足，请增大板间距");
    if(Math.min(clearWidth,clearDepth)<rule.minClear)faults.push("净开口过小，请减小搭边或加大盖板");
    if(p.edge<p.bore/2+2||p.lap-p.edge-p.bore/2<p.seal+rule.sealLand+1)faults.push("固定孔超出板边或压住密封带");
    if(p.boss&&p.boss<2*p.gauge)faults.push("凸台高度小于两倍板厚");
    if(base){
      if(Math.min(x0-.5,w-.5-x1,y0-20,d-y1)<rule.frame)faults.push("与底座翻边重叠");
      if(p.boss+p.gauge+rule.sealThickness>=base.height)faults.push("凸台超出底座");
    }
    for(const v of obstacles)if(x0<v.x+v.width/2+1&&x1>v.x-v.width/2-1&&y0<v.y+v.depth/2+1&&y1>v.y-v.depth/2-1)faults.push("与"+v.label+"重叠");
    const points:Mark[]=[];
    const a=mm(width-2*p.edge),b=mm(depth-2*p.edge);
    if(Math.min(a,b)>0){
      const nx=Math.max(1,Math.ceil(a/p.pitch)),ny=Math.max(1,Math.ceil(b/p.pitch));
      for(let k=0;k<=nx;k++)for(const y of [y0+p.edge,y1-p.edge])points.push(mark(x0+p.edge+a*k/nx,y));
      for(let k=1;k<ny;k++)for(const x of [x0+p.edge,x1-p.edge])points.push(mark(x,y0+p.edge+b*k/ny));
    }
    issues.push(...faults.map(t=>name+t));
    return {...mark((x0+x1)/2,(y0+y1)/2),width,depth,clearWidth,clearDepth,points,issue:faults.length?name+faults[0]:""};
  });
  return {plates,config:cfg,issues,base,obstacles,gap};
}
export type Layout=ReturnType<typeof layout>&Pick<Plan,"frameWindow">;
