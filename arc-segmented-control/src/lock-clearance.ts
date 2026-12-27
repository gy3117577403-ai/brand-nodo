import {groundPoints} from "./structure-layout";
import {postSections} from "./inner-door-layout";
import {drawings,transmission,keepers} from "./panel-layout";
import { Matrix3, Matrix4, Quaternion, Vector3 } from "three";
import { OBB } from "three/addons/math/OBB.js";
import { axisOf, frontOf } from "./hinge-layout";
import { rodGuide, rodHalfSpan, rodProfile } from "./ae-linkage";
import { panelSize, sideReturn, type Hand, type Mount, type Spec } from "./fitting-layout";
import { kindOf } from "./lock-pattern";
import { braceVariant, lockRails } from "./door-brace";
import { slot } from "./structure-layout";
import { defaultMotion, rodPosition, tongueDepth, turnRadians, type Pose, type TrialMotion } from "./lock-motion";
import profile from "./ae-linkage.json" with {type:"json"};

type Part={ref?:string;box:OBB;name:string;item?:Mount;panel?:Hand};
export type Contact={inner?:number;id:string;other?:string;label:string;pose:Pose;spot?:[number,number,number];
  peak?:{mm:number;pose:Pose}};

// Minimum separating translation for two intersecting oriented boxes.
// This estimates the overlap of the test envelopes, not machined metal.
export function envelopeDepth(a:OBB,b:OBB){
  const axes=(box:OBB)=>[0,1,2].map(i=>new Vector3().setFromMatrix3Column(box.rotation,i));
  const first=axes(a),second=axes(b),distance=b.center.clone().sub(a.center);
  const radius=(box:OBB,basis:Vector3[],v:Vector3)=>basis.reduce((sum,u,i)=>
    sum+Math.abs(v.dot(u))*box.halfSize.getComponent(i),0);
  let min=Infinity;
  for(const v of [...first,...second,...first.flatMap(x=>second.map(y=>x.clone().cross(y)))]){
    if(v.lengthSq()<1e-16)continue;
    v.normalize();
    min=Math.min(min,radius(a,first,v)+radius(b,second,v)-Math.abs(distance.dot(v)));
  }
  return Math.max(0,Math.round(min*100)/100);
}
// Alternate closest projections to obtain a camera target inside the overlap.
function spot(a:Part,b:Part){return overlapPoint(a.box,b.box)}
export function overlapPoint(a:OBB,b:OBB):[number,number,number]{
  const p=a.center.clone();
  for(let i=0;i<5;i++){
    b.clampPoint(p.clone(),p);
    a.clampPoint(p.clone(),p);
  }
  return [p.x,p.y,p.z];
}
const rad=Math.PI/180;
const half=(n:number)=>Math.max(.001,n/2-.005); // touching faces are not penetrations
function part(name:string,x:number,y:number,z:number,w:number,d:number,h:number,item?:Mount):Part {
  return {name,item,box:new OBB(new Vector3(x,y,z),new Vector3(half(w),half(d),half(h)))};
}

type Axes={x:number;y:number};
function leaf(spec:Spec,hand:Hand,angle:number,axis:Axes) {
  const right=hand==="right", r=(right?1:-1)*angle*rad;
  const c=Math.cos(r),s=Math.sin(r),px=right?spec.width-axis.x:axis.x;
  const x=(right?spec.width-2.5-panelSize(spec).width:2.5)-px;
  const rot=new Matrix3().set(c,-s,0,s,c,0,0,0,1);
  const origin=new Vector3(px+c*x+s*axis.y,axis.y+s*x-c*axis.y,3);
  return (p:Part)=>{
    p.box.center.applyMatrix3(rot).add(origin);
    p.box.rotation.premultiply(rot);
    return p;
  };
}

// Jig dimensions come from the named features in the two catalog variants.
// Split the strap from the wide end fitting so it cannot hit a remote obstacle.
function hardware(spec:Spec,m:Mount,r:number,cfg:TrialMotion):Part[] {
  const {y,direction:dir}=m;
  if(dir) {
    const key=dir===1?"上锁杆":"下锁杆", {x,y:depth,z}=rodPosition(spec,m,r,cfg);
    const {start,end,stock}=rodProfile(m.material.code);
    const {bend,strapWidth,strapThickness,length,width,depth:guideDepth}=rodGuide;
    const bar=(lo:number,hi:number,left:number,right:number,d=strapWidth)=>
      part(key,x+dir*(left+right)/2,depth,z+dir*((lo+hi-m.h)/2),right-left,d,hi-lo,m);
    // The two rigid ends move without scaling. Separate the guide housing,
    // narrow foot and projecting roller in depth measured from the inner skin.
    const head=(lo:number,hi:number,w:number,near:number,far:number)=>
      part(key+"端头",x,(spec.gauge??2)+(near+far)/2,z+dir*(m.h/2-(lo+hi)/2),w,far-near,hi-lo,m);
    const shoulder=stock-end,block=m.guide;
    const fixed=block?[part(key+"导向块",block.x,(spec.gauge??2)+block.rule.depth/2,block.y,
      block.rule.width,block.rule.depth,block.rule.length,m)]:[];
    // On 155/156 the roller sits behind the return when locked. Only the
    // slider (23.35 mm from the tip) occupies the space next to the door.
    const endParts:Part[]=[];
    if(block){
      const tip=depth-(spec.gauge??2)+rodProfile(m.material.code).reach;
      const radius=rodGuide.rollerRadius,start=block.rule.sliderStart,centre=tip-radius;
      endParts.push(head(start,length,width,tip-guideDepth,tip-17.89),
        head(start,43.5,8.7,tip-18.9,tip-2.2),
        head(1,15,12.7,tip-12.8,tip-2.2),
        head(15,start,8.7,tip-14.2,tip-2.2));
      // Bound the circular tread in axial slices. Its front tangent, not
      // the depth of the slider, governs the closed clearance to the frame.
      const step=radius/6;
      for(let i=0;i<12;i++){
        const lo=i*step,hi=lo+step,q=Math.max(0,lo-radius,radius-hi);
        const halfDepth=Math.sqrt(radius*radius-q*q);
        endParts.push(head(lo,hi,4,centre-halfDepth,centre+halfDepth));
      }
    }else endParts.push(head(length-41,length,width,18.9,guideDepth),
      head(0,length,12.7,2.2,18.9),head(2,13,4,0,2.2));
    return [
      bar(0,100,bend-strapThickness/2,rodHalfSpan),
      bar(100,120,-strapThickness/2,rodHalfSpan),
      bar(120,start,-3.5,3.5),bar(start,m.h-shoulder,-3.5,3.5,7),
      bar(m.h-shoulder,m.h-length,-3.5,3.5),
      ...endParts,...fixed,
    ];
  }
  const big=kindOf(m)==="MS821",a=m.rotation*Math.PI/2,x=m.x;
  function oriented(name:string,u:number,v:number,depth:number,w:number,d:number,h:number,angle=a) {
    const c=Math.cos(angle),s=Math.sin(angle);
    const p=part(name,x+c*u-s*v,depth,y+s*u+c*v,w,d,h,m);
    p.box.rotation.set(c,0,-s,0,1,0,s,0,c);
    return p;
  }
  const t=spec.gauge??2;
  // The MS821 insert turns within the fixed face envelope.
  return big ? [
    oriented("锁面",0,0,-4,28,8,117),
    oriented("后安装板",0,0,t+1,22,2,115),
    oriented("传动壳",0,0,t+10,18,16,115),
  ] : [
    oriented("锁面",0,0,-4,31,8,35),
    oriented("锁体",0,0,8.5,20.8,17,20.8),
    oriented("压板",0,0,t+1,26,2,25),
    oriented("锁舌",-17.5,0,tongueDepth(spec,m)+2.25,53,4.5,20,a+turnRadians(m,r,cfg)),
  ];
}

// The end returns use the same 22 mm section as the sides, reflected into
// YZ. Keep the door socket and its relief open on double-door cabinets.
function formedEnd(spec:Spec,upper:boolean,gauge:number){
  const {width:W,height:H}=spec,mid=W/2,span=W-44;
  const g=(upper?spec.structure?.panel.top:spec.structure?.panel.bottom)??gauge;
  const name=upper?"上框":"下框",z=(v:number)=>upper?H-v:v;
  const dual=spec.model==="AE-202",parts:Part[]=[];
  const across=(gap:number,add:(x:number,w:number)=>void)=>{
    if(!gap)return add(mid,span);
    const w=(span-gap)/2;
    for(const sign of [-1,1])add(mid+sign*(gap+w)/2,w);
  };
  const face=(x:number,w:number,lo:number,hi:number)=>
    parts.push(part(name,x,slot.front+g/2,z((lo+hi)/2),w,g,hi-lo));
  across(dual?slot.width:0,(x,w)=>face(x,w,0,22));
  if(dual){
    face(mid,slot.width,0,slot.base-slot.height/2);
    face(mid,slot.width,slot.base+slot.height/2,22);
    const edge=slot.tip+1.5-g;
    parts.push(part(name,mid,(slot.front+edge)/2,z(22-g/2),slot.relief,slot.front-edge,g));
  }
  across(dual?slot.relief:0,(x,w)=>{
    for(const fold of sideReturn(H,g,false)){
      const angle=(upper?-1:1)*fold.angle,c=Math.cos(angle),s=Math.sin(angle);
      const p=part(name,x,fold.y,z(fold.x),w,fold.angle?fold.w:fold.d,fold.angle?fold.d:fold.w);
      p.box.rotation.set(1,0,0,0,c,-s,0,s,c);
      parts.push(p);
    }
  });
  return parts;
}

function cabinetParts(mounts:Mount[]){
  const fixed:Part[]=[];
  for(const m of mounts)if(m.interior||m.inner||m.crossbar){
    for(const [a,b,c,A,B,C] of m.crossbar?.supports??[])
      fixed.push(part("横装侧支承",(a+A)/2,(b+B)/2,(c+C)/2,A-a,B-b,C-c,m));
    for(const [x,y,z,X,Y,Z] of m.inner?postSections(m.inner):[(m.interior??m.crossbar!).bounds])
      fixed.push(part(m.material.name,(x+X)/2,(y+Y)/2,(z+Z)/2,X-x,Y-y,Z-z,m));
  }
  return fixed;
}
// Panel editions can be off-centre and rotated onto any face. Their pose is
// already in the cabinet frame except when the support is a moving door.
const boardFixture=(m:Mount)=>!!m.pose&&!!m.material.fitting?.datum?.fit&&m.pose.surface!=="door";
function attachment(m:Mount,gauge:number) {
  const f=m.material.fitting;
  if(m.pose&&f?.datum?.fit&&f.bounds){
    const [lo,hi]=f.bounds;
    const q=new Quaternion().fromArray(m.pose.rotation);
    const center=new Vector3(...lo).lerp(new Vector3(...hi),.5)
      .sub(new Vector3(...f.datum.pin)).applyQuaternion(q).add(new Vector3(...m.pose.at));
    const box=part(m.material.name,center.x,center.y,center.z,hi[0]-lo[0],hi[1]-lo[1],hi[2]-lo[2],m);
    box.box.rotation.setFromMatrix4(new Matrix4().makeRotationFromQuaternion(q));
    return box;
  }
  const d=m.size[2],depth=m.rule.side==="inside"?gauge+d/2:-d/2;
  return part(m.material.name,m.x,depth,m.y,m.w,d,m.h,m);
}

// Check the motion before the user applies a position. The door stays seated during release.
// During the subsequent swing the full player also probes the moving leaves.
export function checkDoorClearance(mounts:Mount[],spec:Spec) {
  const fixed=cabinetParts(mounts);
  if(!fixed.length)return;
  for(const p of fixed)for(const q of fixed){
    const a=p.item!,b=q.item!;
    if(!(a.interior&&b.inner||a.crossbar&&(b.inner||b.interior)))continue;
    if(p.box.intersectsOBB(q.box)){
      a.issue||="与"+q.name+"重叠";
      b.issue||="与"+p.name+"重叠";
    }else if(a.crossbar&&b.inner?.kind==="leaf"){
      const box=a.crossbar.bounds,door=b.inner.bounds;
      if(box[4]<=door[1]&&box[5]>door[2]&&box[2]<door[5]){
        a.issue||="挡住内门开合，请向柜内移动";
        b.issue||="开门时请避开"+p.name;
      }
    }
  }
  const axis={x:axisOf(spec),y:frontOf(spec)};
  for(const m of mounts){
    if(m.hardware&&!m.direction||boardFixture(m))continue;
    const move=leaf(spec,m.hand,0,axis);
    const lock=kindOf(m);
    const steps=m.direction?Math.ceil(defaultMotion.stroke*2):lock==="MS813"?Math.ceil(defaultMotion.turn):0;
    for(let i=0;i<=steps;i++){
      if(fixed.every(o=>o.item!.issue))return;
      const release=i/(steps||1);
      const shapes=m.direction||lock?hardware(spec,m,release,defaultMotion):[attachment(m,spec.gauge??2)];
      for(const moving of shapes.map(move))for(const other of fixed){
        const mount=other.item!;
        if(!mount.issue&&moving.box.intersectsOBB(other.box)){
          const stage=i?"解锁约 "+Math.round(release*100)+"% 时":"关门时";
          mount.issue=stage+"请核对"+moving.name+"间隙";
        }
      }
    }
  }
}

export function controlRef(spec:Spec,name:string){
  const item=/开关|触片|传动片|侧装横座/.test(name)?"sensor":/限位|导向座/.test(name)?"stop":/提升/.test(name)?"lift":/灯/.test(name)?"light":"";
  return item?"control/"+item+"/"+Number(spec.model==="AE-202"&&name.startsWith("左门"))+(item==="stop"&&/下限位|下导向座|限位器下座|下框/.test(name)?"/bottom":""):undefined;
}

export function createClearance(spec:Spec,mounts:Mount[],cfg:TrialMotion,
                                axis:Axes={x:axisOf(spec),y:frontOf(spec)}) {
  const {width:W,height:H}=spec, {width:w,height:h}=panelSize(spec);
  const dual=spec.model==="AE-202",t=spec.gauge??2,g=spec.frameGauge??1.5;
  const locks=mounts.filter(m=>kindOf(m)||m.direction);
  const inside=cabinetParts(mounts).concat(mounts.filter(boardFixture).map(m=>attachment(m,t)));
  const core=spec.structure,mount=core?.gauge.mount??2.5;
  const [left,base]=core?.origin??[27.5,17.5],pw=core?.width??W-55,ph=core?.height??H-35;
  const fixed:Part[]=[
    ...inside,
    part("安装板",left+pw/2,spec.depth-25-mount/2,base+ph/2,pw,mount,ph),
  ];
  if(core){
    if(core.folded)for(const x of [left+mount/2,left+pw-mount/2])
      fixed.push(part("安装板折边",x,spec.depth-25-core.config.lip/2,base+ph/2,mount,core.config.lip,ph-(dual?20:25)));
    for(const [x,z] of core.studs)fixed.push(part("安装板螺柱",x,spec.depth-g-16,z,8,32,8));
    for(const [face,y,z] of groundPoints(core))fixed.push(part("接地螺柱",face==="left"?g+7:W-g-7,y,z,14,6,6));
  }
  const ends:Part[]=[],guidedEnds:Part[]=[];
  for(const s of [0,1]) {
    const side=s?"右框":"左框", end=s?"上框":"下框";
    for(const fold of sideReturn(W,g,!!s)){
      const p=part(side,fold.x,fold.y,H/2,fold.w,fold.d,H-(fold.angle?43:39));
      const c=Math.cos(fold.angle),sine=Math.sin(fold.angle);
      p.box.rotation.set(c,-sine,0,sine,c,0,0,0,1);
      fixed.push(p);
    }
    fixed.push(part(side,s?W-11:11,20+g/2,H/2,22,g,H));
    if(locks.some(m=>m.guide))guidedEnds.push(...formedEnd(spec,!!s,g));
    ends.push(part(end,W/2,20+g/2,s?H-11:11,W,g,22),
      part(end,W/2,16,s?H-22:22,W-42,11,2),
      part(end,W/2,11,s?H-26:26,W-42,2,9));
  }
  for(const m of mounts) {
    if(m.hardware==="seal")fixed.push(part("中缝密封件",m.x,m.sealDepth!,m.y,m.w,m.size[2],m.h,m));
    if(m.hardware==="hinge")fixed.push(part("铰链",m.x,12,m.y,16,18,58,m));
  }
  const panels=core?.panels?.config;
  const fixedBrace=braceVariant(panels?.braceVariant);
  const rails=core?.panels?.brace??core?.config.panels?.brace??
    lockRails(dual,kindOf(locks.find(m=>kindOf(m)))??"",core?.lockBraceRule,core?.doorBraceRule);
  const drive=panels&&transmission(panels.lock,h);
  const liftLeaves=core?.controls?.config.leaves;
  for(const q of core?.controls?.seats??[]){
    const [x,y,z,X,Y,Z]=q.bounds;
    fixed.push({...part(q.name,(x+X)/2,(y+Y)/2,(z+Z)/2,X-x,Y-y,Z-z),ref:controlRef(spec,q.name)});
  }
  const cabinet=fixed.concat(ends);
  const neighbours=mounts.filter(m=>!m.hardware&&!kindOf(m)&&!boardFixture(m));
  const pads=core&&dual?fixed.filter(p=>p.item?.hardware==="seal"):[];
  const active=!!locks.length||!!neighbours.length||!!pads.length||!!drive||!!panels?.vents.length;
  const hands:Hand[]=dual?["left","right"]:[spec.hinge];
  // During live playback stop at first contact. Review records each pair once.
  type Hits=Map<string,Contact>;
  function at(pose:Pose,hits?:Hits):Contact|undefined {
    const record=(id:string,a:Part,b:Part,other=b.item?.id??b.ref)=>{
      const label=a.name+"与"+b.name,key=JSON.stringify([id,other,label]);
      let hit=hits?.get(key);
      if(!hit){
        hit={id,other,label,pose,spot:spot(a,b)};
        if(!hits)return hit;
        hits.set(key,hit);
      }
      // Keep the first pose for playback and independently track the deepest sample.
      const mm=envelopeDepth(a.box,b.box);
      if(!hit.peak||mm>hit.peak.mm)hit.peak={mm,pose};
    };
    if(!active)return;
    const obstacles=fixed.slice(), parts:Part[]=[];
    for(const hand of hands) {
      const move=leaf(spec,hand,pose[hand],axis);
      const panel=part(hand==="left"?"左门":"右门",w/2,t/2,h/2,w,t,h);
      panel.panel=hand; // the mounting hole is checked separately
      obstacles.push(move(panel));
      for(const s of [0,1]) {
        const hinge=rails?.inset??31,latch=rails?.seam??hinge+(dual?35:0);
        const d=Boolean(s)===(hand==="left")?latch:hinge;
        obstacles.push(move(part("门折边",s?w-1:1,8,h/2,2,14,h)),
          move(part("门折边",w/2,8,s?h-1:1,w,14,2)));
        if(!panels?.braceDisabled){
          if(fixedBrace){
            // Treat the two flanges and the web separately. A single box would
            // miss the Z foot or block a tongue in the open part of the section.
            const {frontX,depth,width,length,frontTrim,thickness:g,profile}=fixedBrace;
            const edge=d+(core?.doorBraceRule?.holeOffset??1)-frontX;
            const add=(u:number,y:number,a:number,b:number,trim=0)=>{
              const x=edge+u;
              obstacles.push(move(part("加强件",s?w-x:x,t+y,h/2,a,b,length-2*trim)));
            };
            if(profile==="Z"){
              const web=12.5;
              add(web/2,depth-g/2,web,g);
              add(web,depth/2,g,depth);
              add((web+width)/2,g/2,width-web,g);
            }else{
              add(width/2,g/2,width,g);
              add(g/2,depth/2,g,depth,frontTrim);
              add(width/2,depth-g/2,width,g,frontTrim);
            }
          }else obstacles.push(move(part("加强件",s?w-d:d,t+8,h/2,12,16,h+6-2*(rails?.end??30))));
        }
      }
      if(dual && hand==="left"){
        const seam=move(part("中缝搭边",w+7.5,19.5+t/2,h/2,15,t,spec.height-52.55));
        for(const pad of pads)if(seam.box.intersectsOBB(pad.box))
          {const hit=record(pad.item!.id,seam,pad,"seam");if(hit)return hit;}
        obstacles.push(seam);
        if(panels)for(const k of keepers(spec,panels.lock)){
          const plate=move(part("中缝锁扣",w+k.width/2,19.5+t+.15,k.z,k.width,.3,30));
          for(const q of cabinet)if(plate.box.intersectsOBB(q.box)){const hit=record("keeper",plate,q);if(hit)return hit;}
          obstacles.push(plate);
        }
      }
      for(const m of neighbours)if(m.hand===hand) {
        const moving=move(attachment(m,t));
        // A legacy mesh without a structural plan supplies no validated frame envelope.
        for(const q of core?cabinet:inside)if(moving.box.intersectsOBB(q.box))
          {const hit=record(m.id,moving,q);if(hit)return hit;}
        obstacles.push(moving);
      }
      const index=Number(dual&&hand==="left"),lift=liftLeaves?.[index];
      if(lift?.lift&&lift.liftR1){
        // Keep the mounting plate separate from the deeper fork. During MS813
        // release the tongue can pass behind the plate without hitting it.
        const r=profile.liftRule,ref="control/lift/"+index;
        const x=hand==="right"?lift.liftX:w-lift.liftX,back=t+r.standOff;
        const axle=lift.rise-r.drop+r.wheel/2,y=back+r.depth/2;
        const fork=r.tread+2*(1+r.thickness),top=lift.rise+r.height/2;
        const add=(depth:number,z:number,width:number,span:number,height:number)=>{
          obstacles.push(move({...part(r.name,x,depth,z,width,span,height),ref}));
        };
        add(back+r.thickness/2,lift.rise,r.width,r.thickness,r.height);
        const k=r.hardware;
        for(const sign of [-1,1]){
          const cx=x+sign*r.pitch/2;
          for(const [name,start,length,diameter] of [
            [k.stud,t,k.length,k.diameter],[k.sleeve,t,r.standOff,k.sleeveOD],
            [k.nut,back+r.thickness,k.nutHeight,k.flange]
          ] as const)obstacles.push(move({...part(name,cx,start+length/2,lift.rise,diameter,length,diameter),ref}));
        }
        add(y+r.thickness/2,(top+axle-7)/2,fork,r.depth-r.thickness,top-axle+7);
        // Only the Ø6 spindle extends past the washers and hex heads.
        // A full-width Ø10 box incorrectly catches the lower MS813 tongue.
        add(y,axle,fork+12,6,6);
        add(y,axle,fork+2,10,10);
        add(y,axle,fork+10,5*Math.sqrt(3),10);
        add(y,axle,r.tread,r.wheel,r.wheel);
      }
      if(panels){
        const moving:Part[]=[];
        const right=hand==="right",face=dual&&right?"door_right":"door";
        const main=dual?right:true;
        if(main&&drive){
          const x=right?panels.lock.edge:w-panels.lock.edge;
          moving.push(part("MS830 传动盒",x,(t+22)/2,h*panels.lock.top/100-32,24,22-t,122));
          for(const sign of [1,-1]){
            const r=sign>0?drive.upper:drive.lower;
            moving.push(part("MS830 传动杆",x,drawings.gear.depth,(r.start+r.end)/2-sign*pose.release*drive.stroke,8,5,r.length),
              part("MS830 导向座",x,(t+21)/2,r.guide,24,21-t,14));
          }
        }
        for(const v of panels.vents)if(v.face===face){
          const row=drawings.vents[v.model],a=row.pitch+10;
          const d=v.kit==="filter"?0:Math.min(32,row.size*.26)+(v.model===5&&v.kit==="pair"?8:0);
          const out=v.kit==="fan"?0:8;
          moving.push({...part("门板通风件",w*(right?100-v.x:v.x)/100,(t+d-out)/2,h*v.z/100,a,t+d+out,a),ref:"panel/v"+panels.vents.indexOf(v)});
        }
        for(const component of moving){
          move(component);
          for(const q of ends.concat(obstacles))if(q.panel!==hand&&component.box.intersectsOBB(q.box))
            {const hit=record(component.ref??"diagram",component,q);if(hit)return hit;}
        }
        obstacles.push(...moving);
      }
      for(const m of locks)if(m.hand===hand) {
        for(const p of hardware(spec,m,pose.release,cfg))parts.push(move(p));
      }
    }
    for(const p of parts) {
      // Use the formed section for guided rods throughout lock, release and swing.
      // Other fittings keep their existing frame envelopes.
      for(const group of [p.item!.guide?guidedEnds:ends,obstacles])for(const q of group) {
        if (q.panel===p.item!.hand || p.item===q.item) continue;
        if (p.box.intersectsOBB(q.box)) {const hit=record(p.item!.id,p,q);if(hit)return hit;}
      }
      obstacles.push(p);
    }
  }

  // The flange is only 1–2 mm thick. Bound the travel at the free edge near
  // closure, and include the end point even on a dropped animation frame.
  function sweep(from:Pose,to:Pose,hits?:Hits):Contact|undefined {
    if(!active)return;
    const d=Math.max(Math.abs(to.left-from.left),Math.abs(to.right-from.right));
    const n=Math.max(1,Math.ceil(Math.abs(to.release-from.release)*Math.max(cfg.turn,cfg.stroke*2)),Math.ceil(d*2));
    for(let i=0;i<n;i++) {
      const near=hands.some(hand=>from[hand]!==to[hand] && from[hand]+(to[hand]-from[hand])*i/n<10);
      const steps=near?Math.max(1,Math.ceil(d*w*rad/n/.6)):1;
      for(let j=1;j<=steps;j++) {
        const t=(i+j/steps)/n;
        const hit=at({left:from.left+(to.left-from.left)*t,right:from.right+(to.right-from.right)*t,
          release:from.release+(to.release-from.release)*t},hits);
        if(hit)return hit;
      }
    }
  }
  function path(trip:Pose[]){
    const hits:Hits=new Map();
    if(trip.length)at(trip[0],hits);
    for(let i=1;i<trip.length;i++)sweep(trip[i-1],trip[i],hits);
    return [...hits.values()];
  }
  return {at,sweep,path};
}

export function contactText(hit:Contact) {
  const {left,right,release}=hit.pose;
  const mark=Math.max(left,right);
  return hit.label+"干涉风险 · "+(mark?"门开约 "+Number(mark.toFixed(2))+"°":
    release===0?"锁闭位":release===1?"解锁位":"解锁行程 "+Math.round(100*release)+"%");
}
