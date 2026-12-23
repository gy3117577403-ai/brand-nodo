import profile from "./ae-linkage.json" with {type:"json"};
import {mm} from "./ae-linkage";
import {initialRule,trialId,type Spec,type Mount,type Size} from "./fitting-layout";
import type {PriceRecord} from "./price-library-api";
import type {FixingPlan} from "./fixing-layout";
import type {Step,Sheet} from "./bom-data";

export const kit=profile.interior;
export const railRule=profile.railRule;
export const railLength=(depth:number)=>railRule.lengths.includes(depth-railRule.deduct)?depth-railRule.deduct:0;
export function lampRow(depth:number,target:number){
  const count=(kit.railColumns as Record<number,number>)[railLength(depth)];
  const first=railRule.front+kit.railFirst;
  return count?first+Math.max(0,Math.min(count-1,Math.round((target-first)/kit.pitch)))*kit.pitch:target;
}
export const rails:Record<string,number>=kit.rails;
export const insideCodes=[kit.strip,...Object.keys(rails),kit.lamp];
export const faceNames={left:"左侧",right:"右侧",top:"顶部",bottom:"底部"};
export type Face=keyof typeof faceNames;
export const side=(f:Face)=>f==="left"||f==="right";
export const mirror=(f:Face):Face=>f==="right"?"left":"right";
export type Offset={face:Face;across:number;along:number;pair:number};
export type InteriorSettings=Record<string,Offset[]>;
export type Entry={id:string;code:string;position:Offset};
export type Zone={first:number;last:number;low:number;high:number;gauge:number;clear:number;recommended:number};
export type Block={face:Face;u:number;y:number;a:number;b:number;title:string;bore:number};
type Bounds=[number,number,number,number,number,number];
type Point=[number,number];
export type InsidePart={
  linked?:boolean;pending?:string[];railVersion?:number;item:string;code:string;name:string;index:number;position:Offset;u:number;y:number;
  bounds:Bounds;points:Point[];size:Size;gauge:number;issue:string;
};
export type InteriorPlan={parts:InsidePart[];zones:Record<Face,Zone>;blocks:Block[]};
export const insideName=(code:string)=>code===kit.strip?"安装条 477":code===kit.lamp?"灯支架 400":"扩展轨 "+rails[code];
const supported=(code:string,version?:number|null)=>version===1||!!rails[code]&&version===railRule.modelVersion;
export function insideModel(m:PriceRecord) {
  return insideCodes.includes(m.code)&&m.modelCode===m.code&&supported(m.code,m.version)&&!m.fitting?.revision;
}
export const availableInside=(m:PriceRecord,s:Spec)=>insideModel(m)&&m.selectable!==false&&m.meshUrl&&m.applicable!==false&&
  m.targets?.some(t=>[s.model,"AE","*"].includes(t));
export function defaultPosition(code:string,i=0,spec?:Spec):Offset {
  if(rails[code]){
    const step=2*kit.pitch;
    const spare=spec?zone(spec,"left").clear-rails[code]:Infinity;
    // Match the server. Leave the middle lock/hinge free on a close fit.
    const across=spare>=0&&spare<step
      ?(3*kit.pitch+Math.floor(i/4)*step)*(i%4>=2?-1:1)
      :Math.floor(i/2)*step;
    return {face:i%2?"right":"left",across,along:0,pair:0};
  }
  return {face:code===kit.strip?"bottom":"top",across:0,along:i*50,pair:0};
}
export function zone(spec:Spec,face:Face):Zone {
  const gauge=spec.frameGauge??1.5,wall=side(face);
  const first=wall?20+gauge:22.5,last=mm(spec.depth-(wall?gauge:27.5)),clear=Math.max(0,mm(last-first));
  return {first,last,clear,low:gauge,high:mm((wall?spec.height:spec.width)-gauge),gauge,
    recommended:railLength(spec.depth)};
}
export const mid=(z:Zone)=>(z.low+z.high)/2;
export const depthMid=(z:Zone)=>(z.first+z.last)/2;
export const partSize=(code:string):Size=>rails[code]?[kit.railSpan,rails[code],kit.railRise]:
  [...(code===kit.strip?kit.stripSize:kit.lampSize)] as Size;
export function datums(code:string,u:number,y:number):Point[] {
  if(rails[code])return [[u,mm(y-rails[code]/2+railRule.clamp)]];
  const pitch=code===kit.lamp?kit.lampPitch:kit.stripPitch;
  return [-1,1].map(sign=>[mm(u+sign*pitch/2),mm(y+(code===kit.lamp?13.75:0))]);
}
export function columns(p:InsidePart):Point[]{
  const len=rails[p.code];
  if(len){
    const total=(kit.railColumns as Record<string,number>)[len];
    return Array.from({length:total*2},(_,i)=>[p.u+(i%2?6.25:-6.25),mm(p.y-len/2+kit.railFirst+Math.floor(i/2)*kit.pitch)]);
  }
  if(p.code===kit.strip)return Array.from({length:18},(_,i)=>[p.u-212.5+i*kit.pitch,p.y]);
  return [];
}
export function atFace(p:InsidePart,u=p.u,y=p.y):Size {
  const face=p.position.face,b=p.bounds;
  if(side(face))return [face==="left"?b[0]:b[3],y,u];
  return [u,y,face==="top"?b[5]:b[2]];
}
const intersect=(a:Bounds,b:Bounds)=>[0,1,2].every(i=>Math.min(a[i+3],b[i+3])>Math.max(a[i],b[i])+.001);
export function planInside(spec:Spec,entries:Entry[],fixed?:FixingPlan):InteriorPlan {
  const zones=fixed?.interior?.zones??Object.fromEntries((Object.keys(faceNames) as Face[]).map(f=>[f,zone(spec,f)])) as Record<Face,Zone>;
  const blocks:Block[]=fixed?.interior?.blocks??[];
  if(!fixed?.interior){
    for(const s of fixed?.stations??[])if(s.kind==="ring")blocks.push({face:"top",u:s.x,y:s.y,a:50,b:50,title:"吊环加强板",bore:0});
    for(const p of fixed?.outfit?.parts??[])for(const point of p.points)
      blocks.push({face:p.face,u:point.x,y:point.y,a:16,b:16,title:p.face==="top"?"顶盖固定点":"底座固定点",bore:0});
  }
  const parts:InsidePart[]=[];
  for(const e of entries){
    const {code}=e,position=rails[code]?{...e.position,along:0}:e.position,face=position.face,z=zones[face],wall=side(face);
    const size=partSize(code),[a,b,rise]=size,u=mm(mid(z)+position.across),y=mm(rails[code]?railRule.front+b/2:depthMid(z)+position.along);
    const g=z.gauge+rise/2,x=wall?(face==="left"?g:spec.width-g):u,h=wall?u:face==="bottom"?g:spec.height-g;
    const dx=(wall?rise:a)/2,dz=(wall?a:rise)/2;
    const bounds=[x-dx,y-b/2,h-dz,x+dx,y+b/2,h+dz].map(mm) as Bounds;
    const points=datums(code,u,y);
    const part:InsidePart={code,position,size,u,y,gauge:z.gauge,bounds,points,item:e.id,name:insideName(code),
      index:parts.filter(p=>p.code===code).length,issue:""};
    if(rails[code]&&b!==z.recommended)part.issue=z.recommended?"该柜深需 L"+z.recommended+" 扩展轨":"该柜深无 D−23 标准扩展轨";
    else if(rails[code]&&Math.abs((spec.frameGauge??1.5)-railRule.rear)>.005)part.issue="非标准围板厚度，请核对前后夹紧位置";
    else if(!rails[code]&&b>z.clear)part.issue="净深 "+z.clear+" mm，放不下 "+b+" mm";
    else if(u-a/2<z.low-.005||u+a/2>z.high+.005)part.issue="超出安装面";
    else if(!rails[code]&&(y-b/2<z.first-.005||y+b/2>z.last+.005))part.issue="前后位置超界";
    if(!rails[code]&&wall&&z.gauge+rise>27.5&&y+b/2>spec.depth-27.5)part.issue||="与安装板重叠";
    for(const block of blocks){
      if(block.face!==face||Math.abs(u-block.u)>=(a+block.a)/2||Math.abs(y-block.y)>=(b+block.b)/2)continue;
      if(code===kit.strip&&block.bore>0&&block.bore<=6.8&&points.some(([x,v])=>Math.abs(x-block.u)<.01&&Math.abs(v-block.y)<.01))continue;
      part.issue||="与"+block.title+"重叠";
    }
    for(const old of parts)if(intersect(bounds,old.bounds)){
      part.issue||="与"+old.name+"重叠";old.issue||="与"+part.name+"重叠";
    }
    parts.push(part);
  }
  return {parts,zones,blocks};
}

export function insideMount(p:InsidePart,m:PriceRecord,id=trialId(m.id,p.index)):Mount{
  const [x,y,z,x1,y1,z1]=p.bounds;
  return {id,material:m,interior:p,hardware:"interior",profile:"panel",index:p.index,rule:initialRule("panel"),
    size:p.size,x:(x+x1)/2,y:(z+z1)/2,w:x1-x,h:z1-z,hand:"left",rotation:0,issue:p.issue};
}

export function setPosition(entries:Entry[],id:string,position:Offset){
  const target=entries.find(e=>e.id===id);
  if(!target)return entries;
  const group=target.position.pair;
  const pos={...position,pair:side(position.face)?position.pair:0,along:rails[target.code]?0:position.along};
  return entries.map(e=>{
    if(e.id===id)return {...e,position:pos};
    if(!group||e.code!==target.code||e.position.pair!==group)return e;
    return {...e,position:pos.pair?{...pos,face:mirror(pos.face)}:{...e.position,pair:0}};
  });
}
export function removeEntry(entries:Entry[],id:string){
  const target=entries.find(e=>e.id===id);
  return target?setPosition(entries,id,{...target.position,pair:0}).filter(e=>e.id!==id):entries;
}
// Library samples illustrate the fit. Persist only edited material groups and keep other presets.
export function settingsFor(entries:Entry[],prior:InteriorSettings={},samples?:Entry[]):InteriorSettings{
  const settings={...prior};
  const byCode=(list:Entry[],code:string)=>list.filter(e=>e.code===code).map(e=>e.position);
  for(const code of insideCodes){
    const list=byCode(entries,code);
    if(!list.length||samples&&JSON.stringify(list)===JSON.stringify(byCode(samples,code)))continue;
    settings[code]=list;
  }
  return settings;
}
// Keep per-cabinet quantities separate from the positions. No substitutions on resize.
export function deltaSteps(sheet:Sheet,records:PriceRecord[],entries:Entry[]):Step[]{
  const batch:Step[]=[];
  for(const code of insideCodes){
    const row=sheet.rows.find(r=>r.code===code&&!r.depth&&r.modelCode===code&&supported(code,r.modelVersion)&&!r.fitting?.revision);
    const qty=entries.filter(e=>e.code===code).length;
    if((row?.perUnit??0)===qty)continue;
    const id=row?.id??records.find(r=>r.code===code&&insideModel(r))?.id;
    if(!id)throw new Error("物料不可用，请刷新后重试");
    batch.push({type:!row?"add":!qty?"remove":"quantity",id,qty,reason:"柜内安装 · "+insideName(code)});
  }
  return batch;
}

// Snap the two face axes independently. Real existing holes take precedence over pitch guides.
export function snapPosition(p:InsidePart,plan:InteriorPlan,across:number,along:number,snap=true){
  const {face}=p.position,z=plan.zones[face], [a,b]=p.size;
  const span=Math.max(0,(z.high-z.low-a)/2),depth=Math.max(0,(z.clear-b)/2);
  const clamp=(v:number,max:number)=>mm(Math.max(-max,Math.min(v,max)));
  let u=clamp(across,span),v=clamp(along,depth),hint="";
  if(snap){
    const dots=datums(p.code,mid(z)+u,depthMid(z)+v);
    let nearest=8;
    for(const h of plan.blocks)if(h.face===face&&h.bore>0&&p.code===kit.strip&&h.bore<=6.8){
      for(const [x,y] of dots){
        const distance=Math.hypot(x-h.u,y-h.y);
        if(distance<nearest&&Math.abs(u+h.u-x)<=span&&Math.abs(v+h.y-y)<=depth){
          across=u+h.u-x;along=v+h.y-y;nearest=distance;hint="吸附 "+h.title;
        }
      }
    }
    if(hint){u=mm(across);v=mm(along);}
    else{
      const targets=plan.parts.filter(o=>o.item!==p.item&&o.position.face!==face&&side(o.position.face)===side(face)&&
        !(p.position.pair&&p.position.pair===o.position.pair&&p.code===o.code));
      const marks=targets.flatMap(o=>[...columns(o),...o.points]);
      let dx=6,dy=6;
      const au=u,av=v;
      for(const [x,y] of dots)for(const [tx,ty] of marks){
        if(Math.abs(au-p.position.across)>.005&&Math.abs(x-tx)<dx&&Math.abs(au+tx-x)<=span){dx=Math.abs(x-tx);u=mm(au+tx-x);}
        if(Math.abs(av-p.position.along)>.005&&Math.abs(y-ty)<dy&&Math.abs(av+ty-y)<=depth){dy=Math.abs(y-ty);v=mm(av+ty-y);}
      }
      const pitch=(n:number,max:number)=>{
        const q=Math.round(n/kit.pitch)*kit.pitch;
        if(max<.001||Math.abs(q-n)>5||Math.abs(q)>max)return n;
        hint="25 mm 孔距";return q;
      };
      if(dx===6&&Math.abs(au-p.position.across)>.005)u=pitch(u,span);
      if(dy===6&&Math.abs(av-p.position.along)>.005)v=pitch(v,depth);
      if(dx<6||dy<6)hint=dx<6&&dy<6?"对齐对侧孔位":dx<6?(side(face)?"对齐对侧孔高":"对齐对侧孔列"):"对齐对侧孔深";
    }
  }
  return {position:{...p.position,across:u,along:rails[p.code]?0:v},hint};
}
