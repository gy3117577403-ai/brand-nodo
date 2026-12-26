import {lampRow,railLength} from "./interior-layout";
import {braceStayNote,braceVariant,hitsDoorBrace} from "./door-brace";
import profile from "./ae-linkage.json" with {type:"json"};
import {panelSize,type Spec,type Hand,type Mount} from "./fitting-layout";
import {sequence,bridge,fit,drop,stayEnds,type StayEnd,switchZ,movingBands,type Sequence} from "./door-motion";
import {innerTravel} from "./inner-door-geometry";
import {transmission,mainFace} from "./panel-layout";
import {axisOf,frontOf,type Angles} from "./hinge-layout";
import type {CabinetHole} from "./engineering-api";
import type {Sheet} from "./bom-data";
import {stayHeaderIssue} from "./header-section";

export const rule=profile.controls;
export const combinations=profile.controlCombinations;
export const refs={stop:"2519.000",...profile.controlMaterials,holder:profile.interior.lamp,strip:profile.interior.strip};
export type Leaf=typeof rule.leaf & Partial<typeof rule.fittings.leaf>;
export type Light=Omit<typeof rule.light,"mount">&Partial<typeof rule.fittings.light>&{mount:"weld"|"strip"|"rail"};
export type Settings={leaves:Leaf[];light:Light;mark:boolean;approved?:string};
export type Item="stop"|"lift"|"sensor"|"light";
export {stayEnds,type StayEnd};
export type Spot={item:Item;index:number;end?:StayEnd};
export const controlId=(c:Spot)=>"control/"+c.item+"/"+c.index+(c.end==="bottom"?"/bottom":"");
export type Mark={owner:string;x:number;y:number;u:number;v:number};
export type Support={x:number;y:number;reuse:boolean;rails?:{x:number;y:number;length:number}[]};
export type Pilot={owner:string;face:"top"|Hand;x:number;y:number;z:number};
export type Plan={innerGuide?:typeof profile.innerDoor.guide;sequence?:Sequence|null;pilots?:Pilot[];seats?:{name:string;bounds:import("./inner-door-layout").Bounds}[];config:Settings;marks:Mark[];leaves:{hand:Hand;limit:number}[];support:Support|null;
  pending:boolean;check:string;issues:string[];notes:string[];kits:{name:string;perUnit:number;unit:string;code?:string;modelVersion?:number}[]};
export const hands=(s:Spec):Hand[]=>s.model==="AE-202"?["right","left"]:[s.hinge];
export const singles=(s:Spec)=>s.model==="AE-101";
export const liftRule=profile.liftRule;
export const liftAvailable=(s:Pick<Spec,"width"|"height">,r=liftRule)=>s.width>=r.minWidth||s.height>=r.minHeight;
export const recommends=(s:Spec)=>liftAvailable(s);
export function presetLift(q:Leaf,on:boolean,r=liftRule):Leaf{
  const {liftX,rise,gap}=rule.leaf;
  const clean={...q,compact:false,lift:on,liftR1:on};
  // The old cam's roller parameter has a different range and meaning.
  delete clean.roller;
  return on?{...clean,liftX:r.edge,rise:r.bottom,gap:0}:{...clean,liftX,rise,gap};
}
// In the TS015 trial rise measures the fixing-hole row from the door bottom.
// In historical configurations it denotes the old follower's absolute height.
export function liftDatum(s:Spec,q:Leaf,r=liftRule){
  const x=panelSize(s).width+2.5-q.liftX,row=r.doorEnd+q.rise;
  const y=(s.gauge??2)+r.standOff+r.depth/2,low=row-r.drop,radius=r.wheel/2;
  return {x,row,y,low,radius,axis:low+radius};
}
// Separate footprints keep a box beside the narrow roller clear of the wider
// mounting plate. The second region includes the protruding axle fasteners.
export function liftFootprint(q:Leaf,r=liftRule){
  const h=r.height/2;
  return [[q.rise,r.width/2,h],[q.rise-(r.drop+h)/2,r.wheel/2,(r.drop-h)/2]];
}
export const fixed=(n:number)=>Math.round(n*1e4)/1e4;
export const stay=profile.stayRule;
export const guidedLeaf=(q:Leaf,guide?:Plan["innerGuide"])=>guide&&q.stopR1?{...q,low:true,guideDrop:fit.guideDrop}:q;
export function presetStay(q:Leaf,on:boolean,r=stay):Leaf{
  const {angle,pivot,seat,back,down}=rule.leaf;
  return on?{...q,stop:true,stopR1:true,stopTop:true,stopBottom:r.revision>=2,low:false,pinStop:true,pivot:fixed(r.pivotX-r.axis),
    seat:fixed(r.side-r.axis),angle:r.angle,down:r.drop,back:r.blockY}:
    {...q,stop:false,stopR1:false,stopTop:false,stopBottom:false,pinStop:false,low:false,angle,pivot,seat,back,down};
}
export function setStayEnd(q:Leaf,end:StayEnd,on:boolean,r=stay):Leaf{
  const active=stayEnds(q);
  const stopTop=end==="top"?on:active.includes("top");
  const stopBottom=r.revision>=2&&(end==="bottom"?on:active.includes("bottom"));
  return {...presetStay(q,stopTop||stopBottom,r),stopTop,stopBottom};
}
export const enabled=(q:Settings)=>q.light.enabled||q.leaves.some(l=>l.stop||l.lift||l.sensor);
export const spin=(side:Hand)=>side==="left"?1:-1;
export const outer=(s:Spec,hand:Hand,n:number)=>hand==="right"?s.width-n:n;
export const label=(s:Spec,h:Hand)=>singles(s)?"门板":h==="right"?"右门":"左门";
export const defaultSettings=(s:Spec,demo=false):Settings=>({
  leaves:hands(s).map(()=>({...rule.leaf,stop:demo,lift:demo,sensor:demo})),
  light:{...rule.light,enabled:demo,mount:"weld"},mark:true
});
export function mechanism(s:Spec,l:Leaf,a:number){
  const angle=a*Math.PI/180,x=l.pivot,y=(s.gauge??2)+(l.stopR1?stay.pivotY:rule.pinY)-frontOf(s);
  const u=x*Math.cos(angle)+y*Math.sin(angle),v=frontOf(s)+y*Math.cos(angle)-x*Math.sin(angle);
  const span=Math.hypot(u-l.seat,v-l.back);
  return {span,u:u+axisOf(s),v,yaw:Math.atan2(v-l.back,u-l.seat)};
}
export function reach(s:Spec,l:Leaf){
  const [lo,hi]=l.stopR1?stay.slot:rule.slot;
  const ok=(n:number)=>{const {span}=mechanism(s,l,n);return span>=lo-1e-6&&span<=hi+1e-6};
  if(!l.stop)return 147.6;
  if(!ok(0))return 0;
  const limit=l.stopR1?stay.angle:147.6;
  for(let i=1;i<=Math.ceil(limit*4);i++){
    const a=Math.min(limit,i/4);
    if(ok(a))continue;
    let low=(i-1)/4,high=a;
    for(let n=0;n<18;n++){const mid=(low+high)/2;if(ok(mid))low=mid;else high=mid;}
    return Math.floor(low*10)/10;
  }
  return limit;
}
function sweep(s:Spec,q:Leaf,limit:number,width:number,wrap:number,blocks:[string,number,number,number,number][]){
  const end=Math.min(q.angle,limit);
  for(let i=0;i<=Math.ceil(end*2);i++){
    const {u,v,yaw}=mechanism(s,q,Math.min(end,i/2));
    const dx=-Math.cos(yaw),dy=-Math.sin(yaw),tail=u+142*dx;
    if(tail<wrap+9||tail>width-4||v+142*dy>s.depth-wrap-9)return "限位臂摆动超出柜内";
    for(const [title,left,front,right,rear] of blocks){
      let lo=q.stopR1?1:-8,hi=q.stopR1?133:142;
      for(const [start,delta,a,b] of [[u,dx,left-9,right+9],[v,dy,front-9,rear+9]]){
        if(Math.abs(delta)<1e-8){
          if(start<a||start>b)hi=lo-1;
          continue;
        }
        const t0=(a-start)/delta,t1=(b-start)/delta;
        lo=Math.max(lo,Math.min(t0,t1));hi=Math.min(hi,Math.max(t0,t1));
      }
      if(lo<=hi)return "限位臂摆动与"+title+"重叠 · 外门 "+Math.min(end,i/2)+"°";
    }
  }
  return "";
}
export function contact(s:Spec,l:Leaf,angle:number){
  const r=angle*Math.PI/180;
  const gap=angle>=89.99?Infinity:((l.sense-axisOf(s))*Math.sin(r)+(frontOf(s)-(s.gauge??2))*(1-Math.cos(r)))/Math.cos(r);
  const depth=Math.max(0,l.press+(l.pad??0)-gap);
  const state=depth>l.travel?"压入过量":depth>=l.trip?"已触发":angle<.001?"未触发":"已释放";
  return {depth,pressed:depth>=l.trip,state};
}
export function lit(s:Spec,c:Settings,angles:Angles){
  const linked=c.leaves.some(l=>l.sensor);
  return c.light.enabled&&(!linked||hands(s).some((hand,i)=>{
    const l=c.leaves[i];
    return l?.sensor&&!contact(s,l,angles[hand]).pressed;
  }));
}
// The low shoe has its own follower. Keep the door mounting datum and the original cam travel.
export const followerZ=(l:Leaf)=>l.liftR1?liftRule.doorEnd+l.rise-liftRule.drop+liftRule.wheel/2:
  l.compact?rule.compactLift.axis:l.rise;
export function liftStroke(s:Spec,l:Leaf,a:number){
  if(l.liftR1)return 0; // No confirmed inclined seat or vertical travel.
  const distance=(panelSize(s).width+2.5-l.liftX-axisOf(s))*Math.sin(a*Math.PI/180);
  return Math.max(0,5-l.gap-Math.max(0,distance)/3);
}
export function limitAngles(s:Spec,p:Plan,goal:Angles){
  const out={...goal};
  p.config.leaves.forEach((l,i)=>{
    const leaf=p.leaves[i];
    if(leaf&&l.stop)out[leaf.hand]=Math.min(goal[leaf.hand],leaf.limit,l.angle);
  });
  return out;
}
export function moved(cfg:Settings,s:Spec,spot:Spot,dx:number,dy:number):Settings{
  const {item,index}=spot,light=cfg.light;
  const bound=(key:keyof typeof rule.limits,v:number)=>{
    const [lo,hi]=rule.limits[key];return Math.min(hi,Math.max(lo,Math.round(v*10)/10));
  };
  if(item==="light")return {...cfg,light:{...light,offset:bound("offset",light.offset+dx),at:fixed(Math.min(100,Math.max(0,light.at+dy*100/s.depth)))}};
  if(item==="stop"&&cfg.leaves[index]?.stopR1||item==="lift"&&cfg.leaves[index]?.liftR1)return cfg;
  const side=hands(s)[index],x=dx*spin(side);
  return {...cfg,leaves:cfg.leaves.map((q,i)=>i!==index?q:item==="stop"?
    {...q,pinStop:true,pivot:bound("pivot",q.pivot+x),
      ...(q.low?{guideDrop:bound("guideDrop",drop(q)-dy)}:{down:bound("down",q.down-dy)})}:
    item==="sensor"?{...q,pinSwitch:true,sense:bound("sense",q.sense+x)}:
    {...q,liftX:bound("liftX",q.liftX-x),rise:bound("rise",q.rise+dy)})};
}

export function plan(s:Spec,cfg:Settings,sheet?:Sheet,manual:CabinetHole[]=[],mounts:Mount[]=[],search=false):Plan{
  const {width:w,height:h,depth:d}=s,{width:leaf}=panelSize(s);
  const base=sheet?.structurePlan,wrap=base?.wrap??1.5,t=s.gauge??2,top=base?.panel.top??1.5;
  const issues:string[]=[],marks:Mark[]=[],notes:string[]=[],pilots:Pilot[]=[];
  const inner=sheet?.fixingPlan?.innerDoor;
  const {depth:sharedDepth,at}=combinations.lightWithSwitch;
  const shared=cfg.light.enabled&&d===sharedDepth&&cfg.leaves.some(q=>q.sensor);
  if(cfg.light.enabled){
    const strip=cfg.light.mount==="rail"&&sheet?.lampStrip;
    if(shared||strip)cfg={...cfg,light:{...cfg.light,at:shared?at:cfg.light.at,mount:strip?"strip":cfg.light.mount}};
  }
  const requested=cfg;
  const innerGuide=singles(s)&&inner?.complete&&inner.postRule&&cfg.leaves[0]?.stopR1?profile.innerDoor.guide:undefined;
  if(innerGuide)cfg={...cfg,leaves:cfg.leaves.map(q=>guidedLeaf(q,innerGuide))};
  const lights=cfg.light,list=sheet?.fixingPlan?.interior?.parts??[];
  const volumes:{end:StayEnd;x:number;y:number;a:number;b:number;depth:number;name:string}[]=[];
  const warn=(m:string)=>{if(!issues.includes(m))issues.push(m);};
  function mark(owner:string,x:number,y:number){
    const u=fixed((singles(s)&&s.hinge==="right"?w-x:x)-wrap),v=fixed(d-wrap-.1-y);
    if(Math.min(u,w-2*wrap-u,v,d-wrap-24.1-v)<8)warn(owner+"种焊点靠近顶板折边");
    if(marks.some(m=>Math.hypot(u-m.u,v-m.v)<12))warn(owner+"种焊点重叠");
    for(const hole of [...manual,...sheet?.fixingPlan?.holes??[]]){
      if(hole.face!=="top")continue;
      const a=Math.abs(u-hole.u),b=Math.abs(v-hole.v);
      if(hole.type==="circle"?Math.hypot(a,b)<=3+hole.diameter/2:
          Math.hypot(Math.max(0,a-hole.width/2),Math.max(0,b-hole.height/2))<=3)
        warn(owner+"种焊点与顶板孔 "+hole.id+" 重叠");
    }
    marks.push({owner,x:fixed(x),y:fixed(y),u,v});
  }
  function reserve(name:string,x:number,y:number,a:number,b:number,depth:number,ignore:typeof list=[],end:StayEnd="top"){
    const upper=end==="top",bottom=base?.panel.bottom??1.5;
    const overlapsZ=(z:number,Z:number)=>upper?Z>h-top-depth&&z<h-top:z<bottom+depth&&Z>bottom;
    const near=(u:number,v:number,dx:number,dy:number)=>Math.abs(x-u)*2<a+dx&&Math.abs(y-v)*2<b+dy;
    if(x-a/2<wrap||x+a/2>w-wrap||y-b/2<20||y+b/2>d-(name==="灯用扩展轨"?profile.railRule.rear:26))warn(name+(upper?"超出顶部净空":"超出底部净空"));
    for(const block of volumes)if(block.end===end&&!(name==="照明灯"&&block.name==="灯用扩展轨")&&near(block.x,block.y,block.a,block.b))warn(name+"与"+block.name+"重叠");
    for(const m of mounts){
      if(upper&&m.fix?.kind==="ring"&&near(m.x,m.fix.y,50,50))warn(name+"与吊环加强板重叠");
      if(m.interior&&ignore.some(p=>p.item===m.interior!.item&&p.index===m.interior!.index))continue;
      const q=m.interior??m.crossbar??m.inner;
      if(!q)continue;
      for(const [u,v,z,U,V,Z] of m.crossbar?.supports??[])if(overlapsZ(z,Z)&&near((u+U)/2,(v+V)/2,U-u,V-v))
        warn(name+"与横装侧支承重叠");
      const [u,v,z,U,V,Z]=q.bounds;
      if(overlapsZ(z,Z)&&near((u+U)/2,(v+V)/2,U-u,V-v))warn(name+"与"+m.material.name+"重叠");
    }
    for(const k of [...manual,...sheet?.fixingPlan?.holes??[]]){
      if(k.face!==end)continue;
      const X=singles(s)&&s.hinge==="right"?w-wrap-k.u:wrap+k.u;
      if(near(X,d-wrap-.1-k.v,k.type==="circle"?k.diameter:k.width,k.type==="circle"?k.diameter:k.height))warn(name+(upper?"与顶板孔 ":"与底板孔 ")+k.id+" 重叠");
    }
    volumes.push({name,x,y,a,b,depth,end});
  }
  const seats:NonNullable<Plan["seats"]>=[];
  function seat(name:string,x:number,y:number,z:number,a:number,b:number,c:number){
    const bounds:import("./inner-door-layout").Bounds=[x-a/2,y-b/2,z-c,x+a/2,y+b/2,z];
    seats.push({name,bounds:bounds.map(fixed) as typeof bounds});
    for(const p of sheet?.fixingPlan?.crossbars?.parts??[])for(const area of p.supports??[])
      if([0,1,2].every(i=>area[i]<bounds[i+3]&&area[i+3]>bounds[i]))warn("横装侧支承与"+name+"重叠");
  }
  const leaves=hands(s).map((hand,i)=>{
    const l=cfg.leaves[i],limit=reach(s,l),axis=axisOf(s),title=label(s,hand);
    const X=(x:number)=>outer(s,hand,x);
    function check(name:string,x:number,z:number,a:number,b:number,bracket=false){
      const u=x-2.5,brace=base?.panels?.brace.inset??31,f=singles(s)||hand==="left"?"door":"door_right";
      if(Math.min(u-a,leaf-u-a,z-b,h-z-b)<20)warn(name+"靠近门折边");
      if(!base?.panels?.config.braceDisabled&&!bracket&&hitsDoorBrace(base?.panels?.config.braceVariant,leaf,brace,
        base?.panels?.brace.seam??brace+(singles(s)?0:35),u-a,u+a))warn(name+"与门内弯角件重叠");
      for(const m of mounts){
        if(m.hand!==hand||m.hardware||m.profile==="panel")continue;
        const dx=Math.abs((hand==="right"?leaf-m.x:m.x)-u);
        if(dx<a+m.w/2&&(Math.abs(m.y+3-z)<b+m.h/2||m.material.modelCode?.startsWith("JN-MS821")))warn(name+"与"+m.material.name+"重叠");
      }
      const lock=base?.panels?.config?.lock;
      const drive=lock&&transmission(lock,h-6);
      if(lock&&drive&&f===mainFace(s)&&Math.abs(u-leaf+lock.edge)<a+profile.panels.gear.reach&&
         z+b-3>drive.lower.end&&z-b-3<drive.upper.end)warn(name+"与 MS830 传动重叠");
      for(const g of base?.panels?.groups??[]){
        const [A,B,C,D]=g.bounds;
        if(g.face===f&&u+a>A&&u-a<C&&z+b-3>B&&z-b-3<D)warn(name+"与"+g.name+"重叠");
      }
      for(const p of manual)if(p.face===f&&Math.abs(p.u-u)<a+(p.type==="circle"?p.diameter:p.width)/2&&Math.abs(p.v+3-z)<b+(p.type==="circle"?p.diameter:p.height)/2)warn(name+"与已有孔 "+p.id+" 重叠");
    }
    if(l.stop){
      if(l.angle>limit)warn(title+"限位槽行程不足，最多 "+limit+"°");
      if(l.stopR1){
        for(const end of stayEnds(l)){
          const upper=end==="top",gauge=base?.panel[end]??1.5;
          check(title+(upper?"限位座":"下限位座"),axis+l.pivot+4,upper?h-drop(l)-20:drop(l)+20,23,17,true);
          const conflict=stayHeaderIssue(!singles(s),gauge,drop(l),l.back,h,undefined,innerGuide,end);
          if(conflict)warn(title+conflict);
        }
        if(base?.panels?.config.braceDisabled)warn(title+"门限位器需要弯角件，请先取消限位器或恢复弯角件");
        else if(Math.abs((base?.panels?.brace.inset??stay.braceInset)-stay.braceInset)>.01)warn(title+"限位座与铰链侧弯角件孔位不符");
        if(Math.abs(axis-stay.axis)>.001||Math.abs(mechanism(s,l,l.angle).span-stay.slot[1])>.5)warn(title+"限位臂无法对准 90° 止位孔");
      }else if(l.low){
        if(!singles(s))warn("低矮导向座仅用于单门");
        check(title+"限位座",axis+l.pivot+4,h-drop(l)-20,23,17);
        if(drop(l)+1.7>30-fit.clearance||drop(l)-2.3<22)warn("限位臂与内门或顶框净空不足");
      }else check(title+"限位座",axis+l.pivot,h-l.down,19,23);
      if(l.back>d-42||l.seat+axis>leaf-18)warn(title+"限位支座超出柜内");
      if(!l.stopR1&&l.pivot<52&&sheet?.hingePlan?.levels.some(z=>Math.abs(h-drop(l)-z)<41))warn(title+"限位座靠近铰链");
      if(l.stopR1){
        const x=X(stay.side),a=innerGuide?.width??15,b=innerGuide?.depth??15;
        const extent=drop(l)+(innerGuide?.pinDrop??8.5);
        for(const end of stayEnds(l)){
          const upper=end==="top",gauge=base?.panel[end]??1.5;
          const name=title+(upper?"限位支座":"下限位支座");
          const offset=innerGuide?gauge:stay.top-profile.headerFit.staySeatTopOffset;
          reserve(name,x,l.back,a,b,extent-gauge,[],end);
          seat(name,x,l.back,upper?h-offset:extent,a,b,extent-offset);
        }
        const note="2519.000 · "+(innerGuide?"低矮导向座、固定孔位及":"固定孔位、")+"锁止配合待核";
        if(!notes.includes(note))notes.push(note);
        if(!base?.panels?.config.braceDisabled&&braceVariant(base?.panels?.config.braceVariant)?.profile==="Z"&&
          !notes.includes(braceStayNote))notes.push(braceStayNote);
      }else if(l.low){
        const x=X(axis+l.seat),span=l.saddle??24;
        reserve(title+"限位支座",x,l.back,span,18,drop(l)+1.7-top);
        seat(title+"限位支座",x,l.back,h-top,span,18,drop(l)+1.7-top);
        pilots.push({owner:"低矮导向座",face:"top",x,y:l.back,z:h-top});
        notes.push("2519.000 沿用原长槽臂和门座，低矮导向座仅试装定位");
      }else if(l.down<h-25){
        reserve(title+"限位支座",X(axis+l.seat),l.back+4,l.saddle??24,24,l.down+12);
        seat(title+"限位支座",X(axis+l.seat),l.back+4,h-top,l.saddle??24,24,l.down-top);
      }
    }
    if(l.lift&&l.liftR1){
      const r=liftRule,{x,y,low,radius,axis:wheel}=liftDatum(s,l,r);
      const name=title+"提升器";
      if(!r.specialOrder&&!liftAvailable(s,r))warn(name+"需柜宽 ≥ "+r.minWidth+" mm 或柜高 ≥ "+r.minHeight+" mm");
      for(const [v,a,b] of liftFootprint(l,r))check(name,x,v+r.doorEnd,a,b);
      if(y-radius<t-1e-5)warn(name+"滚轮与门板重叠");
      // The hinge axis is vertical. Z is constant throughout the sweep. A wheel
      // tangent to the highest return at closure moves off its front on opening.
      if(low<r.frameTop-1e-5)warn(name+"滚轮与下框重叠");
      else if(low>r.frameTop+1e-5||y<r.frameBand[0]||y>r.frameBand[1])notes.push(name+"滚轮与下框接触位置待核");
      const foam=sheet?.linkage?.settings;
      if(foam?.foam){
        const {inset,radius:section}=foam.foamRule??foam;
        if(Math.hypot(y-t,wheel-r.doorEnd-inset)<radius+section-1e-5)warn(name+"滚轮与下横发泡条重叠");
      }
    }else if(l.lift){
      check(title+"提升器",leaf+2.5-l.liftX,l.rise,16,18);
      if(l.gap>=5)warn(title+"提升器未搭接");
      const bottom=base?.panel.bottom??1.5;
      const z=followerZ(l),cap=z+rule.compactLift.seatHead;
      seat(title+"提升座",X(leaf+2.5-l.liftX),30,cap,32,16,cap-bottom);
      if(z-l.gap-(l.roller??7)<bottom+5)warn(title+"提升斜座高度不足");
      if(l.compact){
        if(!singles(s)||l.rise-z<16||l.rise-z>42)warn(title+"低矮提升座需单门，挂板落差 16～42 mm");
        notes.push("低矮提升座与下置滚轮为独立试装，待核尺寸和承载，不加工");
      }
    }
    if(l.sensor){
      const extended=!!l.fit&&l.fit!=="jp";
      const contactZ=switchZ(h,top,l);
      check(title+"开关触点",l.sense,contactZ,extended?8:6,extended?1:5);
      if(l.press+(l.pad??0)<l.trip)warn(title+"行程开关未触发");
      if(l.press+(l.pad??0)>l.travel)warn(title+"开关压入过量");
      if(l.trip>l.travel)warn(title+"触发行程超过允许行程");
      const x=X(l.sense);
      if(extended){
        if(!singles(s))warn("AE 专用支架仅用于单门");
        const {anchor:y}=bridge(inner,l,t);
        if(Math.abs(l.press)>5.8||l.press+(l.pad??0)>5.8)warn("触片超出原开关推杆行程");
        reserve(title+"后置开关",x,y-38,61,96,50);
        seat(title+"后置开关",x,y-38,h-top,61,96,50);
        if(l.sense<54||l.sense>w-54)warn("传动触片靠近门框折边");
        reserve(title+"传动片",x,(24+y-86)/2,16,Math.max(1,y-110),fit.transferDrop+1-top);
        seat(title+"传动片",x,(y-86)/2,contactZ+1,16,y-86,2);
        if(l.fit==="side"){
          const span=l.sense-wrap,a=span-30.5;
          if(span>fit.sideReach)warn("侧装支架伸出过长");
          reserve("侧装横座",X(wrap+a/2),y-8,a,24,48);
          seat("侧装横座",X(wrap+a/2),y-8,h-top,a,24,48);
          for(const off of [12,36])pilots.push({owner:"开关侧座",face:hand,x:X(wrap),y:y-8,z:h-top-off});
        }else for(const j of [-1,1])pilots.push({owner:"开关顶座",face:"top",x:x+j*rule.switchHoles/2,y,z:h-top});
        notes.push("支架与触片为试装，原开关外形保留，仅定位");
      }else{
        const y=t+85.8-l.press;
        reserve(title+"行程开关",x,y-19,61,54,64);
        seat(title+"行程开关",x,y-19,h-top,61,54,64);
        for(const j of [-1,1])mark(title+"开关",x+j*rule.switchHoles/2,y);
      }
    }
    return {hand,limit};
  });
  let support:Support|null=null;
  if(lights.enabled){
    const mode=lights.mount;
    const found=list.filter(p=>p.position.face==="top"&&(mode==="rail"?p.code in profile.interior.rails:p.code===(mode==="strip"?refs.strip:refs.holder))).slice(0,mode==="rail"?2:1);
    const average=(k:"u"|"y")=>found.reduce((sum,t)=>sum+t[k],0)/found.length;
    const x=found.length?average("u"):w/2+lights.offset,target=lights.at*d/100;
    const y=shared?target:mode==="rail"?lampRow(d,target):found.length?average("y"):target;
    support={x:fixed(x),y:fixed(y),reuse:!!found.length};
    if(mode==="rail"&&found.length===1)warn("顶部扩展轨需成对支承");
    if(mode==="weld")for(const j of [-1,1])mark("灯支架",x+j*profile.interior.lampPitch/2,y+13.75);
    const [length,depth,height]=lights.original?rule.lightSize:[lights.length,32,24];
    if(mode==="rail"){
      const long=railLength(d);
      const span=Math.min(profile.railRule.lampHalfSpan,(length-36)/2),mid=profile.railRule.front+long/2;
      if(found.length){
        support.rails=found.map(p=>({x:p.u,y:p.y,length:p.size[1]}));
        if(found.some(p=>Math.abs(p.u-x)+12>length/2||Math.abs(p.y-y)+16>p.size[1]/2))warn("灯具未搭接两根扩展轨");
      }else if(!long)warn("该柜深无 D−23 标准扩展轨");
      else{
        support.rails=[-1,1].map(i=>({x:fixed(x+span*i),y:mid,length:long}));
        if(Math.abs(mid-y)+16>long/2)warn("照明灯超出扩展轨支承范围");
        for(const rail of support.rails)reserve("灯用扩展轨",rail.x,mid,35,long,25);
      }
    }
    seat("照明灯",x,y,h-top,length,depth,height+25+(lights.drop??4));
    const span=mode==="strip"?477:400;
    if(mode!=="rail"&&lights.clip&&(lights.clip<20||lights.clip>Math.min(length,span)-16))warn("灯夹间距超出灯具或支承");
    reserve("照明灯",x,y,Math.max(length,mode==="strip"?477:mode==="weld"?400:0),Math.max(mode==="weld"?44:32,depth),height+25+(lights.drop??4),found);
  }
  leaves.forEach(({hand,limit},i)=>{
    const q=cfg.leaves[i];
    if(!q.stop)return;
    const title=label(s,hand);
    for(const end of stayEnds(q)){
      const prefix=end==="top"?title:title+"下",gauge=base?.panel[end]??1.5;
      const level=end==="top"?h-drop(q):drop(q);
      const blocks:[string,number,number,number,number][]=[];
      for(const m of volumes){
        if(m.end!==end||drop(q)>m.depth+gauge+2||m.name===prefix+"限位支座")continue;
        const x=outer(s,hand,m.x);
        const g=q.low?fit.clearance:0;
        blocks.push([m.name,x-m.a/2-g,m.y-m.b/2-g,x+m.a/2+g,m.y+m.b/2+g]);
      }
      for(const p of list){
        if(!p.bounds)continue; // Older snapshots only include the support's two datums.
        const [x,y,z,X,Y,Z]=p.bounds;
        if(z-2<=level&&level<=Z+2)blocks.push([p.name,hand==="right"?w-X:x,y,hand==="right"?w-x:X,Y]);
      }
      if(sheet?.hingePlan?.levels.some(z=>Math.abs(level-z)<26))blocks.push(["铰链",0,-3,23,34]);
      const fault=sweep(s,q,limit,leaf,wrap,blocks);
      if(fault)warn(prefix+fault);
    }
  });
  const result:Plan={config:requested,innerGuide,leaves,seats,pilots,issues,marks,notes,support,kits:[],pending:cfg.mark&&!!marks.length,check:""};
  const perUnit=cfg.leaves.reduce((n,q)=>n+(q.stopR1?stayEnds(q).length:0),0);
  if(innerGuide)result.kits=[{name:innerGuide.link,perUnit,unit:"套"},{name:innerGuide.name,perUnit,unit:"件"}];
  else if(perUnit)result.kits.push({name:stay.name,perUnit,unit:"套"});
  const count=cfg.leaves.filter(q=>q.lift&&q.liftR1).length;
  if(count){
    result.kits.push({name:liftRule.name,perUnit:count*liftRule.perLeaf,unit:"件"});
    const kit=liftRule.hardware;
    for(const k of ["stud","nut","sleeve"] as const)result.kits.push({name:kit[k],perUnit:count*liftRule.perLeaf*kit.count,unit:"件"});
    notes.push("TS015 · "+liftRule.review.join("、")+"待核");
  }
  if(search&&issues.length)return result;
  if(inner&&base&&seats.length){
    const travel=innerTravel(s,inner,sheet.fixingPlan?.interior,base.fastening?.ground??undefined,
      {...sheet,structurePlan:{...base,controls:result}});
    if(travel.warning)warn(travel.warning);
    else if(inner.complete&&inner.fits){
      const safe={...result,seats:seats.map(p=>({...p,bounds:p.bounds.map((n,i)=>n+(i<3?-1:1)*(fit.clearance-.0001)) as typeof p.bounds}))};
      const check=innerTravel(s,inner,sheet.fixingPlan?.interior,base.fastening?.ground??undefined,
        {...sheet,structurePlan:{...base,controls:safe}});
      if(check.warning)warn("内门与门控运动间隙不足 3 mm");
    }
  }
  if(inner&&(!search||!issues.length)){
    const bands=movingBands({...s,structure:base},mounts),q=cfg.leaves[0];
    if(q?.lift&&q.liftR1){
      const r=liftRule,u=leaf-q.liftX;
      // Match ae_controls.lift_sweep. The mounting plate is much shallower than the tyre.
      const radius=r.wheel/2,axle=q.rise-r.drop+radius,high=q.rise+r.height/2;
      const fork=r.tread/2+1+r.thickness,back=r.standOff;
      for(const [a,lo,hi,depth] of [
        [r.width/2,q.rise-r.height/2,high,r.hardware.length],
        [fork,axle-7,high,back+r.depth],
        [fork+6,axle-5,axle+5,back+r.depth/2+5],
        [r.tread/2,axle-radius,axle+radius,back+r.depth/2+radius]
      ])bands.push([u-a,u+a,lo,hi,depth,r.name]);
    }
    const mode=base?.panels?.config.lock.kind??"stock";
    const kinds=mode==="stock"?sheet?.lockPlan?.map(lock=>lock.kind)??[]:mode==="none"?[]:[mode];
    result.sequence=sequence(inner,s,q,leaves[0].limit,mechanism,bands,kinds);
    if(result.sequence?.issue){
      if(result.sequence.issue.endsWith(liftRule.name)&&inner.config.recess<73)
        result.sequence.issue+="，可尝试将立柱距外门调至 90 mm 后复核";
      warn(result.sequence.issue);
    }
  }
  result.pending&&=!issues.length;
  return result;
}
