import profile from "./ae-linkage.json" with {type:"json"};
import type {InnerPlan} from "./inner-door-layout";
import type {Leaf} from "./control-layout";
import {axisOf,frontOf,previewLimit} from "./hinge-layout";
import type {Spec,Mount} from "./fitting-layout";

export const fit=profile.controls.jointFit;
export type Sequence={outer:number;minimum:number|null;inner:number;gap:number;issue:string;blockedAt?:number};
const gap=fit.clearance;
type Rect=[number,number,number,number,number,number];
const rad=Math.PI/180;

export type StayEnd="top"|"bottom";
export function stayEnds(q:Leaf):StayEnd[]{
  // Existing configurations have no end flags and contain one upper stay.
  if(!q.stop)return [];
  const ends:StayEnd[]=[];
  if(q.stopTop??true)ends.push("top");
  if(q.stopBottom)ends.push("bottom");
  return ends;
}
export const drop=(l:Leaf)=>l.low?l.guideDrop??fit.guideDrop:l.down;

// Z in the closed cabinet. The door's machining origin is 3 mm above the cabinet bottom.
export const switchZ=(h:number,topThickness:number,l:Leaf)=>
  h-(l.fit&&l.fit!=="jp"?fit.transferDrop:topThickness+40);
export function bridge(door:InnerPlan|undefined,l:Leaf,t:number){
  const leaf=door?.parts.find(p=>p.kind==="leaf");
  let rear=95;
  if(door&&leaf){
    const [a,b]=door.pivot;
    const [x,,,X,Y]=leaf.bounds;
    rear=b+Math.hypot(a-(leaf.hand==="left"?x:X),Y-b);
  }
  const stroke=l.pinSwitch&&l.fixedStroke?l.fixedStroke:Math.ceil(rear+gap+1)+(l.offsetY??0);
  return {anchor:Math.round((stroke+t+85.8-l.press)*1e4)/1e4,stroke};
}

function box(x:number,y:number,X:number,Y:number,a:number,b:number,degrees:number):Rect{
  const c=Math.cos(degrees*rad),s=Math.sin(degrees*rad);
  const dx=(x+X)/2-a,dy=(y+Y)/2-b;
  return [a+dx*c-dy*s,b+dx*s+dy*c,(X-x)/2,(Y-y)/2,c,s];
}
function overlaps([x,y,w,h,c,s]:Rect,[X,Y,W,H,C,S]:Rect){
  const u=x-X,v=y-Y,r=Math.abs(c*C+s*S),t=Math.abs(c*S-s*C);
  return Math.abs(c*u+s*v)<w+r*W+t*H+gap-1e-7&&Math.abs(c*v-s*u)<h+r*H+t*W+gap-1e-7&&
    Math.abs(C*u+S*v)<W+r*w+t*h+gap-1e-7&&Math.abs(C*v-S*u)<H+r*h+t*w+gap-1e-7;
}

// Bounds in closed, hinge-relative coordinates. Only parts with overlapping Z
// intervals participate. A right-hand door has already been reflected here.
export type Band=[number,number,number,number,number,string];
export function movingBands(s:Spec,mounts:Mount[]):Band[]{
  const out:Band[]=[];
  for(const m of mounts)if(m.profile==="box"&&m.rule.side==="inside"){
    const x=m.hand==="right"?s.width-5-m.x:m.x;
    out.push([x-m.w/2,x+m.w/2,m.y-m.h/2,m.y+m.h/2,m.size[2],m.material.name]);
  }
  for(const v of s.structure?.panels?.config.vents??[])if(v.face==="door"&&v.kit!=="filter"){
    const {size,pitch}=profile.panels.vents[v.model],r=(pitch+10)/2;
    const x=(s.width-5)*v.x/100,z=(s.height-6)*v.z/100;
    out.push([x-r,x+r,z-r,z+r,Math.min(32,size*.26)+(v.model===5&&v.kit==="pair"?8:0),"门板通风件"]);
  }
  return out;
}

// V2 outlines relative to the moving pin at (142,25,39). The tapered nose
// leaves two corners empty in the broad-phase box. Check actual faces there.
function clevisContact([x,y,w,h,c,s]:Rect,[X,Y,,,C,S]:Rect,parts:typeof profile.stayClevis){
  const u=C*(x-X)+S*(y-Y)+4,v=C*(y-Y)-S*(x-X)-10;
  const a=c*C+s*S,b=s*C-c*S;
  return parts.some(part=>{
    if(part.radius!=null)return Math.hypot(Math.max(0,Math.abs(a*u+b*v)-w),
      Math.max(0,Math.abs(a*v-b*u)-h))<part.radius+gap-1e-7;
    const points=part.outline,axes=[[a,b],[-b,a]];
    points.forEach(([x,y],i)=>{
      const [X,Y]=points[(i+points.length-1)%points.length];
      const r=Math.hypot(x-X,y-Y);
      axes.push([(y-Y)/r,(X-x)/r]);
    });
    return axes.every(([dx,dy])=>{
      const reach=w*Math.abs(a*dx+b*dy)+h*Math.abs(a*dy-b*dx)+gap-1e-7;
      const signed=points.map(([px,py])=>dx*(px-u)+dy*(py-v));
      return Math.min(...signed)<reach&&Math.max(...signed)>-reach;
    });
  });
}

// Mirror into outer-hinge coordinates. Sample the closing path in reverse too:
// every accepted start angle must be reachable without passing another collision.
export function sequence(door:InnerPlan,s:Spec,q:Leaf,limit:number,
    joint:(s:Spec,l:Leaf,angle:number)=>{u:number;v:number;yaw:number},bands:Band[]=[],lockKinds?:string[]):Sequence|undefined{
  const part=door.parts.find(p=>p.kind==="leaf");
  if(s.model!=="AE-101"||!door.fits||!door.complete||!part)return;
  const w=s.width,t=s.gauge??2,left=s.hinge==="left";
  const [x,y,,X,Y,Z]=part.bounds,[a,b]=door.pivot;
  const dir=part.hand===s.hinge?-1:1;
  const poses=Array.from({length:181},(_,i)=>box(left?x:w-X,y,left?X:w-x,Y,left?a:w-a,b,dir*i/2));
  const end=previewLimit(s,q.stop?Math.min(q.angle,limit):147.6),axis=axisOf(s),front=frontOf(s);
  const swept=bands.filter(v=>v[2]+3<Z+gap&&v[3]+3>part.bounds[2]-gap);
  // Both arms share one XY sweep. Include it when either end intersects the inner leaf's Z range.
  const arm=stayEnds(q).some(end=>end==="top"?s.height-drop(q)-1.7<Z+gap:drop(q)+1.7>part.bounds[2]-gap);
  const start=q.stop?(arm?4:3):2;
  const title=(i:number)=>i>=start?swept[i-start][5]:i===3?"限位臂":"外门组件";
  const table:Record<string,number>|undefined=door.postRule?.lockDepth;
  let depth=table&&lockKinds?17:44,label="外门组件";
  if(table&&lockKinds)for(const kind of lockKinds){
    const reach=(table[kind]??44)+(kind==="MS821"?t-2:0);
    if(reach>depth){depth=reach;label=table[kind]?kind:"外门锁具";}
  }
  function moving(angle:number){
    const parts=[box(2.5,0,w-2.5,17,axis,front,-angle),box(w-100,0,w-18,depth,axis,front,-angle)];
    if(q.stop){
      const x=axis+q.pivot;
      parts.push(box(x-19,t,x+27,t+(q.stopR1?32:31),axis,front,-angle));
      if(arm){
        const p=joint(s,q,angle),c=-Math.cos(p.yaw),sn=-Math.sin(p.yaw);
        parts.push([p.u+67*c,p.v+67*sn,75,9,c,sn]);
      }
    }
    for(const [lo,hi,,,depth] of swept)parts.push(box(lo+2.5,t,hi+2.5,t+depth,axis,front,-angle));
    return parts;
  }
  const details=q.stopR1?profile.stayClevis.filter(p=>stayEnds(q).some(end=>{
    const upper=end==="top",level=upper?s.height-drop(q):drop(q);
    const [lo,hi]=p.z;
    return level+(upper?lo:-hi)<Z+gap&&level+(upper?hi:-lo)>part.bounds[2]-gap;
  })):[];
  const hits=(pose:Rect,box:Rect,index:number)=>overlaps(pose,box)&&
    (index!==2||!q.stopR1||clevisContact(pose,box,details));
  const output:Sequence={outer:end,minimum:null,inner:90,gap,issue:""};
  for(let i=0;i<=Math.ceil(end*2);i++){
    const d=Math.min(end,i/2),j=moving(d).findIndex((v,j)=>hits(poses[0],v,j));
    if(j>=0){
      output.blockedAt=0;
      output.issue="外门开至约 "+d+"° 时"+title(j)+"与内门间隙不足";
      if(j===1&&d===0&&label!=="外门组件"&&door.postRule){
        const target=Math.ceil(depth+gap+door.postRule.fold+door.postRule.gap);
        output.issue=label+" 与内门间隙不足 "+gap+" mm";
        if(!door.issues.some(v=>v.includes("接地螺柱")))output.issue+="，建议立柱距外门调至 "+target+" mm";
      }
      return output;
    }
  }
  for(let i=Math.ceil(end*2);i>=0;i--){
    const d=Math.min(end,i/2),solids=moving(d);
    const hit=poses.findIndex(v=>solids.some((q,j)=>hits(v,q,j)));
    if(hit>=0){
      if(output.minimum===null){
        const obstacle=solids.findIndex((q,j)=>hits(poses[hit],q,j));
        output.blockedAt=hit/2;
        const detail=obstacle>=start?title(obstacle):obstacle===2&&q.stopR1?
          "限位器门座，请核对内门净空":"";
        output.issue="外门开至 "+end+"°，内门约 "+hit/2+"° 时受阻"+(detail?" · "+detail:"");
      }
      break;
    }
    output.minimum=d;
  }
  return output;
}
