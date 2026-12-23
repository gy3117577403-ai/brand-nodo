import {Box3,Vector3} from "three";
import {seats,slot} from "./structure-layout";
import type {CheckInput,CheckLine} from "./explosion-check";
import type {Surface} from "./explosion-scene";
import {boundsOf,throughOpenings,unique} from "./installation-geometry";
import {dim,missing,nominal,path,point,rectangle,rim,type Audit,type Feature} from "./installation-features";

export function sealAudit(c:CheckInput,r:CheckLine):Audit{
  const {spec}=c.plan,upper=!r.mount!.index;
  const config=spec.structure?.config.pad??c.sheet.linkage?.settings;
  const seat=config&&seats(spec,config)[upper?0:1];
  const face=unique(c.reading.shell.body.filter(s=>!s.line&&s.feature===(upper?"slot-top":"slot-bottom")));
  const pad=unique(r.instance!.surfaces.filter(s=>!s.line)),hole=face&&unique(throughOpenings(face)??[]);
  const rule=(upper?"上":"下")+"中缝槽 "+slot.width+" × "+slot.height+"，距端 "+slot.base+"，前沿 "+slot.front;
  const id="slot",title="槽口覆盖";
  const audit:Audit={source:"中缝规则 · 折边通槽 / 密封件示意体",
    limit:"只检查外形投影和贴合位置。圆角接触面、压缩量与密封性能待确认。",
    items:[missing(id,title,rule,"缺少唯一的通槽、示意体或本版参数")]};
  if(!face||!hole?.rect||!pad||!seat)return audit;
  const b=boundsOf(pad),p=b.getCenter(new Vector3()),size=b.getSize(new Vector3()),at=hole.center;
  const dx=p.x-at.x,dz=p.z-at.z,x=(size.x-hole.w)/2-Math.abs(dx),z=(size.z-hole.h)/2-Math.abs(dz);
  const gap=at.y-b.max.y,exact=nominal(hole.w,slot.width,spec.width)&&nominal(hole.h,slot.height,spec.height)&&
    nominal(at.z,seat.z,spec.height)&&nominal(at.x,seat.x,spec.width)&&nominal(at.y,seat.y,slot.front);
  // Re-evaluate the project's existing seat rule on the observed envelope.
  // Its gap criterion belongs only to this seam, not to screws or lock bores.
  const observed=seats(spec,{...config!,sealDepth:slot.front-gap-size.y,sealThickness:size.y,
    sealHeight:size.z,sealWidth:size.x,sealX:dx,
    [upper?"sealTop":"sealBottom"]:slot.base+(upper?-dz:dz)-size.z/2})[upper?0:1];
  const issue=observed.issue||seat.issue;
  const projected=p.clone().setY(b.max.y);
  const part="示意体 "+dim(size.x)+" × "+dim(size.z)+" × "+dim(size.y)+"，偏移 X/Z "+dim(dx)+" / "+dim(dz);
  const mate="通槽 "+dim(hole.w)+" × "+dim(hole.h)+"，中心 "+point(at);
  const surfaces=[pad,face],marks=[rim(hole,"槽 "+dim(hole.w)+" × "+dim(hole.h)),
    path("part",rectangle(projected,size.x,size.z),"示意外形 "+dim(size.x)+" × "+dim(size.z),true)];
  const cover=x>=0&&z>=0;
  audit.items=[{id,title,rule,part,mate,values:{dx,dz,x,z},marks,surfaces,view:"front",
    state:!cover?"配合异常":exact?"几何符合":"待确认",
    reading:!cover?"投影未覆盖通槽":!exact?"槽位与本版不同":"投影余量 X "+dim(x)+" / Z "+dim(z)+" mm"},
    {id:"contact",title:"贴合深度",rule:"沿用中缝贴合规则，要求贴合折边",part:"示意体背面 Y "+dim(b.max.y),
      mate:"槽口前面 Y "+dim(at.y),values:{gap},surfaces,view:"side",
      marks:[...marks,path("rule",[projected,at],"间隙 "+dim(gap))],
      reading:issue||"面间距 "+dim(gap)+" mm · 示意",state:issue?"配合异常":"待确认"}];
  return audit;
}

// Check both the sweep topology and the actual end-to-end seam. Neither a
// closed rule nor coincident start/end coordinates establish mesh continuity.
function sweep(s:Surface,open:boolean){
  const g=s.geometry,stride=g.userData.foamSection,pos=g.getAttribute("position"),index=g.index;
  if(!Number.isInteger(stride)||stride<3||!index||pos.count%stride||pos.count<stride*4)return;
  const edges=new Map<number,number>();
  const key=(a:number,b:number)=>Math.min(a,b)*pos.count+Math.max(a,b);
  for(let i=0;i<index.count;i+=3)for(let j=0;j<3;j++){
    const a=index.getX(i+j),b=index.getX(i+(j+1)%3);
    if(a===b||a>=pos.count||b>=pos.count)return;
    const k=key(a,b);edges.set(k,(edges.get(k)??0)+1);
  }
  const centers:Vector3[]=[],radii:number[]=[];
  let closed=Array.from(edges.values()).every(n=>n===2);
  const at=(i:number)=>new Vector3().fromBufferAttribute(pos,i).applyMatrix4(s.matrix);
  for(let i=0;i<pos.count;i++){
    // A capped three-sided bead is a closed solid without a closing run.
    const across=edges.has(key(i,(i+stride)%pos.count));
    if(across!==(!open||i+stride<pos.count))closed=false;
    if(i%stride)continue;
    const a=at(i),b=at(i+stride-1);
    centers.push(a.clone().lerp(b,.5));radii.push(a.distanceTo(b)/2);
  }
  return {centers,radii,closed};
}

export function foamAudit(c:CheckInput,r:CheckLine):Audit{
  const cfg=c.sheet.linkage?.settings,hand=r.parent;
  const active=hand==="right",seamIndex=active?0:1;
  const meeting=c.plan.spec.model==="AE-202"?cfg?.foamRule?.meeting:undefined;
  const open=!!meeting?.[active?"rightOpen":"leftOpen"];
  const foam=unique(r.instance!.surfaces.filter(s=>!s.line)),profile=foam&&sweep(foam,open);
  const panel=unique(c.reading.shell[hand].filter(s=>!s.line&&(s.feature==="door"||s.feature==="door-cut")));
  const audit:Audit={source:"发泡设置 · 门板网格 / 半圆扫掠路径",limit:"路径随门生成。缺少实际胶条截面和合门压缩量依据。",
    items:[missing("foam","发泡路径",open?"三边连续":"沿本扇门内侧闭合","缺少有效门板或截面数据")]};
  if(!foam||!profile||!panel||!cfg?.foam||c.foam?.issue||hand==="body")return audit;
  const {centers,radii,closed}=profile;
  const plate=boundsOf(panel),b=new Box3().setFromPoints(centers);
  const insets=[b.min.x-plate.min.x,plate.max.x-b.max.x,plate.max.z-b.max.z,b.min.z-plate.min.z];
  const scale=Math.max(c.plan.spec.width,c.plan.spec.height);
  const terminals=!open||[centers[0],centers[centers.length-1]].every((p,i)=>
    nominal(active?p.x-plate.min.x:plate.max.x-p.x,meeting.rightInset,scale)&&
    nominal(Boolean(i)===active?plate.max.z-p.z:p.z-plate.min.z,cfg.inset,scale));
  const match=terminals&&insets.every((d,i)=>nominal(d,i===seamIndex&&meeting&&(active||open)?meeting.rightInset:i>=2&&cfg.foamRule?cfg.foamRule.edge:cfg.inset,scale));
  const attached=centers.every(p=>nominal(p.y,plate.max.y,plate.max.y));
  const rad=radii.every(v=>nominal(v,cfg.radius,scale));
  const radius=Math.max(...radii),outside=Math.min(...insets)<radius;
  const mate="门内面 Y "+dim(plate.max.y)+"，左 / 右 / 上 / 下 "+insets.map(v=>dim(v)).join(" / ");
  const part="网格 "+centers.length+" 个截面，半径 "+dim(radius)+"，基面 Y "+dim(centers[0].y);
  const view="back",surfaces=[foam,panel],id="foam";
  const top=centers.reduce((a,p)=>a.z>p.z?a:p);
  const marks=[path("part",centers,closed?(open?"三边中心线":"闭合中心线"):"路径不完整",closed&&!open),
    path("mate",[top,top.clone().setZ(plate.max.z)],"距顶 "+dim(insets[2]))];
  const item:Feature={id,title:"发泡路径",part,mate,view,surfaces,marks,rule:(open?"三边发泡，":"闭合一圈，")+(meeting&&(active||open)?"中缝距边 "+meeting.rightInset:"中心距边 "+cfg.inset)+"，半径 "+cfg.radius,
    state:!closed||outside?"配合异常":match&&attached&&rad?"几何符合":"待确认",
    reading:!closed?"扫掠网格未闭合":outside?"路径超出门板":!attached?"基面偏离门内侧":
      !rad?"截面半径与设置不同":!match?"轨迹与设置不同":open?"三边连续 · 两端直收 · 衔接待核":cfg.foamRule?"闭合 · 外角 R"+cfg.foamRule.outer+" · 过渡 "+cfg.foamRule.blend+" mm · 试装待核":"闭合 · 四边距均为 "+dim(insets[0])+" mm",
    values:{radius,left:insets[0],right:insets[1],top:insets[2],bottom:insets[3]}};
  audit.items=[item];
  // Limit this comparison to the straight side runs and to named pressure
  // plates on this same leaf. A projected overlap is a review hint only.
  const locks=c.reading.instances.filter(i=>i.parent===hand);
  for(const l of locks){
    const pressure=unique(l.surfaces.filter(s=>!s.line&&s.name?.startsWith("H_安装压板")));
    if(!pressure)continue;
    const box=boundsOf(pressure),at=box.getCenter(new Vector3());
    const right=at.x>(b.min.x+b.max.x)/2,x=right?b.max.x:b.min.x;
    if(open&&right!==active)continue; // The two free endpoints do not form a vertical seal.
    const side=centers.flatMap((p,i)=>p.x===x?[{z:p.z,r:radii[i]}]:[]);
    if(!closed||side.length<2||box.min.z<Math.min(...side.map(v=>v.z))||box.max.z>Math.max(...side.map(v=>v.z)))continue;
    const sideRadius=Math.max(...side.map(v=>v.r));
    const distance=(right?x-box.max.x:box.min.x-x)-sideRadius;
    if(distance<0)audit.limit="压板尺寸待核验。投影重叠需复核接触高度和压缩量，无法判定实物干涉。";
    const from=new Vector3(x,plate.max.y,at.z),to=from.clone().setX(right?box.max.x:box.min.x);
    const size=box.getSize(new Vector3()),edge=from.clone().setX(x+(right?-sideRadius:sideRadius));
    audit.items.push({id:"plate/"+l.id,title:"锁压板与发泡条",view,surfaces:[foam,pressure,panel],locator:edge,
      rule:"检查同扇门上压板与发泡直段的投影",part:"发泡条半宽 "+dim(sideRadius)+"，中心 X "+dim(x),
      mate:"压板 "+dim(size.x)+" × "+dim(size.z)+"，中心标高 "+dim(at.z)+"，尺寸待核验",
      state:"待确认",values:{distance},reading:(distance<0?"投影重叠 ":"投影间隔 ")+dim(Math.abs(distance))+" mm",
      marks:[path("part",[from,edge],"发泡条边缘"),path("mate",rectangle(at,size.x,size.z),"锁压板",true),
        path("rule",[edge,to])]});
  }
  return audit;
}
