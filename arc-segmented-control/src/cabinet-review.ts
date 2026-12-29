import {groundPoints} from "./structure-layout";
import type {BomRow,Sheet} from "./bom-data";
import {aeMountedPartName} from "./ae-kits";
import {engineeringKits,kitBasis,type EngineeringKit} from "./engineering-kit-basis";
import type {Plan} from "./assembly-layout";
import type {Spec,MeshData} from "./fitting-layout";
import {stayHeaderIssue} from "./header-section";
import type {CabinetHole} from "./engineering-api";
import {checkPatterns,crosses} from "./cut-audit";
import {mm} from "./ae-linkage";
import {isPunch} from "./engineering-hole-placement";
import {sizing,slot} from "./structure-layout";
import {previewLimit,returnBores} from "./hinge-layout";
import {transmission,keepers} from "./panel-layout";
import {innerJointConflicts} from "./inner-door-layout";
import {innerTravel,transverseParts} from "./inner-door-geometry";
import {clampFit} from "./inner-post-fit";
import {drop,switchZ} from "./door-motion";
import {controlId,stayEnds,guidedLeaf,liftDatum,liftRule,limitAngles,outer} from "./control-layout";
import {advance,closed,defaultMotion,goalPose} from "./lock-motion";
import {hingeTravel} from "./hinge-travel";
import {classifyContacts} from "./fit-check";
import {createClearance,contactText,overlapPoint,controlRef} from "./lock-clearance";
import {axisOf,axisLabel,motionIssues} from "./hinge-layout";

export const kinds=["开孔","种焊","原图","定位"] as const;
type Kind=typeof kinds[number];
export type Operation={kind:Kind;face:string;owner:string;id:string;u:number;v:number;width:number;height:number;
  shape:string;detail:string;state:string;contour?:number[][]};
export type Board={name:string;width:number;height:number;origin:string};
export type Note={fit?:import("./fit-check").Clash;level:"干涉"|"缺项"|"待核";text:string;target?:string;face?:string;point?:string;edge?:"partial"|"outside";other?:Operation;basis?:unknown;seal?:boolean;at?:[number,number];contact?:import("./lock-clearance").Contact};
const seq=(prefix:string,index:number)=>prefix+String(index+1).padStart(2,"0");
const dataOrigin="板面左下 · 向右、向上";
export function boards(s:Spec){
  const {width:w,height:h,depth:d}=s,dual=s.model==="AE-202",mirror=!dual&&s.hinge==="right";
  const [a,b]=sizing(s).leaf,t=s.structure?.wrap??s.frameGauge??1.5;
  const board=(name:string,width:number,height:number,origin=dataOrigin)=>({name,width,height,origin});
  const result:Record<string,Board>={
    door:board(dual?"左门板":"门板",a,b,"铰链侧下角 · 向锁边、向上"),
    door_right:board("右门板",a,b,"铰链侧下角 · 向锁边、向上"),
    back:board("背板",w,h,mirror?"右下 · 向左、向上":dataOrigin),
    left:board(mirror?"右侧板":"左侧板",d-20,h,"后下角 · 向前、向上"),
    right:board(mirror?"左侧板":"右侧板",d-20,h,"后下角 · 向前、向上"),
    top:board("顶板",w-2*t,d-t-24.1,mirror?"右后 · 向左、向前":"左后 · 向右、向前"),
    bottom:board("底板",w-2*t,d-t-24.1,mirror?"右后 · 向左、向前":"左后 · 向右、向前"),
    mount:board("安装板",s.structure?.width??w-55,s.structure?.height??h-35,mirror?"右下 · 向左、向上":dataOrigin),inner:board("内门板",w-60,h-60),
    projection:board("柜内正投影",w,h,"柜体左下 · 向右、向上"),returns:board("围板前折边",w,h),seam:board("上下前折边",w,h),
  };
  return result;
}

// Work from the resolved plans. Hardware and manual cuts sharing one ID are a single operation.
export function operations(s:Spec,sheet:Sheet,manual:CabinetHole[]=[]){
  const {width:w,height:h,depth:d}=s,dual=s.model==="AE-202",mirror=!dual&&s.hinge==="right";
  const c=sheet.structurePlan,f=sheet.fixingPlan,t=c?.wrap??s.frameGauge??1.5;
  const p=c?.panels,l=c?.controls,e=c?.entry,a=c?.fastening,hp=sheet.hingePlan;
  const rows:Operation[]=[];
  const add=(kind:Kind,face:string,owner:string,u:number,v:number,detail:string,pending=false,
    id="",width=0,height=0,shape="point")=>{
    const state=kind==="定位"?"不加工":kind==="原图"?"原图保留":pending?"待技术复核":"方案";
    if(kind==="种焊"&&!width){
      const diameter=Number(/^M(\d+)/.exec(detail)?.[1]??6);
      width=height=diameter;shape="circle";
    }
    rows.push({kind,face,owner,u,v,id:id||seq("P",rows.length),detail,width,height,shape,state});
  };
  function hole(k:CabinetHole,name:string,review=false){
    const [x,y]=k.type==="circle"?[k.diameter,k.diameter]:[k.width,k.height];
    const old=rows.find(r=>r.kind==="开孔"&&r.id===k.id&&r.face===k.face&&r.u===k.u&&r.v===k.v&&
      r.shape===k.type&&r.width===x&&r.height===y&&(k.type!=="profile"||JSON.stringify(k.contour)===JSON.stringify(r.contour)));
    if(old){
      if(!old.owner.includes(name))old.owner+=" / "+name;
      if(review)old.state="待技术复核";
      return;
    }
    const detail=k.type==="circle"?(isPunch(k)?"样冲点 Ø1.5":"Ø"+x):(k.type==="profile"?"异形 ":k.type==="slot"?"长孔 ":"矩形 ")+x+" × "+y;
    add("开孔",k.face,name,k.u,k.v,detail,review,k.id,x,y,k.type);
    if(k.type==="profile")rows[rows.length-1].contour=k.contour;
  }
  const activeInner=f?.innerDoor;
  if(activeInner?.complete)for(const cut of activeInner.parts.find(part=>part.kind==="leaf")?.cuts??[])
    hole(cut,activeInner.lockCuts?.some(k=>k.id===cut.id)?"内门锁":"内门板");
  for(const k of sheet.lockPlan??[])for(const row of k.holes??[])hole(row,k.kind,!!k.check&&!k.confirmed);
  for(const row of p?.holes??[]){
    const group=p!.groups.find(g=>g.ids.includes(row.id));
    hole(row,group?.name??"门板与通风",group?p!.pending.includes(group.name):!!p!.pending.length);
  }
  for(const row of a?.holes??[])hole(row,"资料盒",a!.pending);
  for(const row of a?.marks??[])add("种焊",row.face,"资料盒",row.u,row.v,"螺柱",a!.pending);
  for(const box of a?.boxes??[])if(box.option.mode==="locate"||a?.issues.length)
    for(const q of box.points)add("定位",q.face,box.code,q.u,q.v,"固定点");
  for(const row of e?.holes??[])hole(row,row.type==="rectangle"?"进线口":"进线板固定",e!.pending);
  for(const q of e?.marks??[])add("种焊","bottom","进线板",q.u,q.v,"螺柱",e!.pending);
  for(const q of e?.plates??[])if(!e!.config.cut||!e!.check){
    const v=q.openingY==null?q.v:mm(q.v+q.y-q.openingY);
    add("定位","bottom","进线口",q.u,v,"试装",false,"",q.clearWidth,q.clearDepth,"rectangle");
    const r=e?.rule;
    for(const pt of q.points){
      if(r&&"studLength" in r)add("定位","bottom",r.name,pt.u,pt.v,r.thread+" 向柜外种焊 · 待核",false,
        "",r.studDiameter,r.studDiameter,"circle");
      else add("定位","bottom","进线板",pt.u,pt.v,"固定点");
    }
  }
  for(const q of l?.marks??[])add(l!.config.mark&&!l!.issues.length?"种焊":"定位","top",q.owner,q.u,q.v,"M6×16",l!.pending);
  for(const [i,q] of (l?.config.leaves??[]).entries()){
    const face=dual&&i===0?"door_right":"door",width=sizing(s).leaf[0];
    for(const end of stayEnds(q)){
      const offset=drop(guidedLeaf(q,l?.innerGuide));
      add("定位",face,end==="bottom"?"下限位门销":"上限位门销",q.pivot+axisOf(s)-2.5,mm((end==="bottom"?offset:h-offset)-3),"门销中心");
    }
    if(q.lift&&q.liftR1){
      const r=sheet.liftRule??liftRule;
      for(const side of [-1,1])add(r.hardware?"种焊":"定位",face,r.name,width-q.liftX+side*r.pitch/2,q.rise,r.hardware?"M5×12 · 长圆孔中心":"安装孔中心 · 固定方式待核");
    }else if(q.lift)add("定位",face,"提升器",width-q.liftX,q.rise-3,"滚轮基准");
    if(q.sensor)add("定位",face,"行程开关触点",q.sense-2.5,mm(switchZ(h,c?.panel.top??1.5,q)-3),"关门触点");
  }
  for(const seat of l?.seats??[]){
    const [x,y,z,X,Y,Z]=seat.bounds;
    if(/限位支座|提升座/.test(seat.name)){
      const label=seat.name.replace(/(?<![上下])限位支座/,"上限位支座");
      add("定位","projection",label,(x+X)/2,(z+Z)/2,"包络中心 · 距柜前 "+mm((y+Y)/2)+" mm");
    }
  }
  for(const row of f?.holes??[]){
    const station=f!.stations.find(v=>v.holeId===row.id);
    hole(row,station?station.kind==="wall"?"壁挂件":"吊环":row.face==="top"?"防雨顶":"底座",!station&&!!f?.outfit?.pending);
  }
  for(const row of manual)hole(row,row.sourceId?"导入孔":"手工孔");
  const owner=(face:string,u:number,v:number,label:string)=>{
    const row=rows.find(r=>r.face===face&&Math.hypot(r.u-u,r.v-v)<.001);
    if(row){if(!row.owner.includes(label))row.owner+=" / "+label;}
    else add("定位",face,label,u,v,"固定点");
  };
  for(const x of [20,w-20])for(const z of [20,h-20])add("原图","back","背板压型",x,z,"Ø8.5",false,"",8.5,8.5,"circle");
  for(const q of f?.stations??[])owner(q.face,q.u,q.v,q.kind==="wall"?"壁挂件":"吊环");
  for(const q of f?.outfit?.parts??[])for(const pt of q.points)owner(q.face,pt.u,pt.v,q.face==="top"?"防雨顶":"底座");
  const {edge,pitch,diameter}=returnBores;
  const rails=hp?.sides==="none"?[]:hp?.sides==="installed"&&!dual?[s.hinge==="left"?edge:w-edge]:[edge,w-edge];
  for(const z of hp?.levels??[])for(const x of rails)for(const dz of [-pitch/2,pitch/2])
    add("开孔","returns",dual||(x<w/2)===(s.hinge==="left")?"铰链":"换向预留",x,z+dz,"Ø"+diameter,false,"",diameter,diameter,"circle");
  if(dual)for(const z of [slot.base,h-slot.base])add("原图","seam","密封胶槽",w/2,z,"槽口 "+slot.width+" × "+slot.height,false,"",slot.width,slot.height,"rectangle");
  for(const [x,z] of c?.studs??[]){
    add("种焊","back","安装板",mirror?w-x:x,z,"M8×32");
    const u=x-(c?.origin?.[0]??27.5);
    add("原图","mount","螺柱缺口",mirror?(c?.width??w-55)-u:u,z-(c?.origin?.[1]??17.5),"开口槽 · 螺柱轴线");
  }
  if(c)for(const [face,y,z] of groundPoints(c))add("种焊",face,"接地",d-y,z,"M6×14");
  const side=(face:string)=>mirror?(face==="left"?"right":"left"):face;
  for(const q of l?.pilots??[]){
    const cap=q.face==="top";
    add("定位",cap?"top":side(q.face),q.owner,cap?(mirror?w-q.x:q.x)-(c?.wrap??1.5):d-q.y,
        cap?d-(c?.wrap??1.5)-.1-q.y:q.z,"试装 · 不加工",true);
  }
  const g=a?.ground;
  if(g){
    const k=a!.config.mark&&!!a!.check?"种焊":"定位";
    add(k,"inner","内门接地",g.x,g.y,"M6×"+g.length,a!.pending);
    for(const q of g.marks??[])add(k,side(q.face),"内门立柱",d-q.depth,q.v,"M6×16",a!.pending);
  }
  for(const q of f?.interior?.parts??[]){
    const face=q.position.face;
    for(const [x,y] of q.points)if(face==="left"||face==="right")owner(side(face),d-y,x,q.name);
    else owner(face,(mirror?w-x:x)-t,d-t-.1-y,q.name);
  }
  for(const [i,q] of (f?.crossbars?.parts??[]).entries())for(const [x,y,z] of q.points)
    add("定位","projection",q.name+" · 第 "+(i+1)+" 排",x,z,"距柜前 "+y+" mm");
  if(p){
    const lock=p.config.lock,[width,height]=sizing(s).leaf;
    for(const k of keepers(s,lock))
      add("定位","projection","中缝锁扣",width+2.5+k.width/2,k.z+3,"试装搭接 "+k.engagement+" mm");
    const drive=transmission(lock,height);
    if(drive)for(const r of [drive.upper,drive.lower])add("定位",dual?"door_right":"door","MS830 导向座",width-lock.edge,r.guide,"试装中心");
    for(const q of p.groups)if(!q.ids.length)add("定位",q.face,q.name,q.at[0],q.at[1],"未开孔");
  }
  return rows;
}

// Use a cheap rounded-envelope filter before testing signed profile geometry.
function overlap(a:Operation,b:Operation){
  const radius=(r:Operation)=>r.shape==="circle"||r.shape==="slot"?Math.min(r.width,r.height)/2:0;
  const round=radius(a)+radius(b);
  const x=Math.abs(a.u-b.u)-(a.width+b.width)/2+round;
  const y=Math.abs(a.v-b.v)-(a.height+b.height)/2+round;
  return round?Math.hypot(Math.max(0,x),Math.max(0,y))<=round+1e-6:x<=1e-6&&y<=1e-6;
}

// Intersect a vertical ray with the actual CAD surface at the closed wheel's
// contact point. A bounding box alone would also count a gap or a seam relief.
function bottomHeight(model:MeshData,x:number,y:number){
  const bottom=model.parts.find(part=>part.id==="bottom");
  if(!bottom?.vertices||!bottom.triangles)return;
  let highest=-Infinity;
  for(const [i,j,k] of bottom.triangles){
    const a=bottom.vertices[i],b=bottom.vertices[j],c=bottom.vertices[k];
    const u=b[0]-a[0],v=b[1]-a[1],U=c[0]-a[0],V=c[1]-a[1],det=u*V-v*U;
    if(Math.abs(det)<1e-10)continue;
    const s=((x-a[0])*V-(y-a[1])*U)/det,t=((y-a[1])*u-(x-a[0])*v)/det;
    if(Math.min(s,t,1-s-t)<-1e-8)continue;
    highest=Math.max(highest,a[2]+s*(b[2]-a[2])+t*(c[2]-a[2]));
  }
  if(Number.isFinite(highest))return highest;
}

export function doorContacts(sheet:Sheet,{spec:s,mounts}:Plan){
  const l=sheet.structurePlan?.controls;
  // Use the same release, leading-leaf and relocking sequence as the live player.
  const final=goalPose(s,true,false),end=l?limitAngles(s,l,final):final;
  const goal={...end,release:1};
  const scan=createClearance(s,mounts,defaultMotion);
  const trip=[closed,...advance(closed,goal,Infinity),...advance(goal,closed,Infinity)];
  return {trip,goal,end,contacts:scan.path(trip)};
}

export type PriceCheck={id:string;source:string;target?:string;row?:BomRow;kit:EngineeringKit;basis:ReturnType<typeof kitBasis>};
export function priceChecks(sheet:Sheet){
  const missing:PriceCheck[]=[],reference:PriceCheck[]=[],companions:PriceCheck[]=[];
  function collect(line:PriceCheck){
    if(line.basis==="待核价")missing.push(line);
    else if(line.basis==="参考价")reference.push(line);
    else if(!line.row)companions.push(line);
  }
  for(const row of sheet.rows)collect({id:"row/"+row.path,source:row.source,row,kit:row,basis:kitBasis(row)});
  for(const line of engineeringKits(sheet))collect(line);
  return [{label:"待核价",parts:missing},{label:"参考价",parts:reference},{label:"配套明细",parts:companions}]
    .filter(group=>group.parts.length)
    .map(({label,parts})=>({label,title:label+" "+parts.length+" 项",parts:parts.map(line=>({
      ...line,name:aeMountedPartName(line.row??line.kit),
    }))}));
}

export function inspectCabinet(sheet:Sheet,plan:Plan,manual:CabinetHole[]=[],cabinet?:MeshData){
  const {spec:s,mounts,checks}=plan,{structurePlan:c,fixingPlan:f,hingePlan:hp}=sheet;
  const p=c?.panels,l=c?.controls,e=c?.entry,a=c?.fastening,inner=f?.innerDoor,dual=s.model==="AE-202";
  const faces=boards(s),rows=operations(s,sheet,manual);
  const notes:Note[]=[];
  function report(level:Note["level"],text?:string,target?:string,face?:string,point?:string,meta?:Pick<Note,"edge"|"other">){
    if(!text)return;
    const previous=notes.find(n=>n.text===text&&n.level===level&&n.face===face&&n.point===point&&(!target||!n.target||n.target===target));
    if(previous){previous.target??=target;return;}
    notes.push({level,text,target,face,point,...meta,
      basis:meta?[s.model,s.hinge,s.width,s.height,s.depth,face&&faces[face]?.width,face&&faces[face]?.height]:undefined});
  }
  for(const q of [c,p,l,a,e,f,inner,f?.crossbars])for(const msg of q?.issues??[])report("干涉",msg);
  l?.config.leaves.forEach((q,i)=>{
    const title=dual?(l.leaves[i].hand==="left"?"左门":"右门"):"门板";
    if(q.lift&&q.liftR1&&cabinet){
      const {x,y,low}=liftDatum(s,q,sheet.liftRule??liftRule);
      const z=bottomHeight(cabinet,outer(s,l.leaves[i].hand,x),y);
      if(z==null||low>z+1e-4)report("待核",title+"提升器滚轮与下框接触位置待核","control/lift/"+i);
      else if(low<z-1e-4)report("干涉",title+"提升器滚轮与下框重叠","control/lift/"+i);
    }
    if(!q.stop||!q.stopR1)return;
    for(const end of stayEnds(q)){
      const issue=stayHeaderIssue(dual,c?.panel[end]??1.5,drop(guidedLeaf(q,l.innerGuide)),q.back,s.height,cabinet,l.innerGuide,end);
      if(issue)report("干涉",title+issue,controlId({item:"stop",index:i,end}));
    }
  });
  for(const m of mounts)if(m.issue)report("干涉",m.material.name+" · "+m.issue,m.id);
  for(const {row,reason} of checks)report(reason==="沿用原工程定位"||reason==="按长度计量"?"待核":"缺项",row.name+" · "+reason);
  for(const row of sheet.rows){
    if(row.depth||row.measure!=="piece"||checks.some(q=>q.row===row))continue;
    const count=mounts.filter(m=>m.material.id===row.id).length;
    if(count!==row.perUnit)report("缺项",row.name+" · 已装 "+count+" / "+row.perUnit);
  }
  for(const msg of sheet.warnings??[])if(!notes.some(n=>n.text===msg))report("待核",msg);
  if(!c)report("缺项","历史版本未记录板件参数，不能完整复核");
  if(!hp?.levels.length)report("缺项",hp?.issue||(hp?.count===0?"外门铰链已停用":"未匹配铰链安装位"));
  if(hp?.axis?.pending){
    report("待核","转轴"+axisLabel(hp.axis));
    if(Math.abs(hp.axis.edge-2.5-(s.gauge??2)-4.55)<1e-5)
      report("待核","门折边与轴耳相切 · 名义间隙 0 mm");
  }
  if(hp?.joint)report("待核",hp.joint.rule.pending.join("、"));
  else if(hp&&!hp.detached&&!hp.issue&&hp.count>hp.tubeCount)
    report("待核","铰链管长度 · 焊接管 21.2 mm，采购件 25 mm");
  // Keep the over-travel trace out of actionable notes, issue counts and machining checks.
  const limit=previewLimit(s),travel=[];
  for(const event of hingeTravel(s,hp)){
    if(event.angle>limit)travel.push(event);
    else report("干涉",event.text+(event.angle>0?"约 "+event.angle.toFixed(1)+"° 起干涉":"闭门干涉"));
  }
  if(hp?.tubeCount&&!hp.confirmed)report("待核","25 mm 铰链管焊后贴合");
  if(dual&&c&&c.slots.length!==2)report("缺项","双门上下密封胶未配齐");
  if(inner&&!inner.complete)report("缺项","内门板与左右立柱未配齐");
  if(inner?.complete&&inner.postRule)report("待核","内门转轴为试装定位，安装孔及轴位待核",inner.parts.find(p=>p.kind==="leaf")?.item);
  if(inner?.parts.some(p=>p.clamp)){
    const fixed=[...f?.interior?.parts??[],...transverseParts(sheet),...c?.controls?.seats??[]];
    for(const post of inner.parts){
      const fit=clampFit(post,fixed);
      if(fit?.issue)report("干涉",fit.issue,post.item);
    }
    report("待核","内门立柱 · M6 焊钉根部、法兰螺母及焊后螺纹啮合待核",inner.parts.find(p=>p.clamp)?.item);
  }
  if(f?.wallRule)report("待核",f.wallRule.name+" · "+f.wallRule.pending.join("、"));
  if(f?.liftingRule)report("待核","M12 吊环 · "+f.liftingRule.pending.join("、"));
  if(f?.stations.some(q=>q.kind==="ring")&&!mounts.some(m=>m.hardware==="plate"))report("待核","吊环加强板配套");
  const trialLocks=mounts.filter(m=>m.material.fitting?.trialLock);
  if(trialLocks.length){
    if(trialLocks.length>1||sheet.lockPlan?.length||mounts.some(m=>m.direction))report("干涉","门锁与原锁或锁杆重复");
    for(const m of trialLocks)report("待核",m.material.name+" 仅试装定位，锁舌与传动待核，不生成门板孔。",m.id);
  }else if(!sheet.lockPlan?.length&&(!p||p.config.lock.kind==="stock"))report("缺项","未匹配门锁，请核对非标选择");
  if(p?.config.lock.kind==="none")report("待核","已选不装锁");
  for(const k of sheet.lockPlan??[]){
    report("干涉",k.issue,k.id);
    if(k.keeperReview||k.check&&!k.confirmed)report("待核",k.kind+" · "+k.edge+" mm "+(k.keeperReview||"锁扣配合"),k.id);
    if(!k.holes?.length&&!k.reused?.length)report("待核",k.kind+" 未开孔",k.id);
    if(k.kind==="MS821"&&mounts.filter(m=>m.direction).length!==2)report("缺项","MS821 上下锁杆未配齐",k.id);
  }
  if(p?.config.lock.keeper)report("待核","中缝锁扣试装 · 核实搭接与固定方式，不加工","keeper");
  if(p?.config.lock.kind==="MS830")report(p.config.lock.drive?"待核":"缺项",p.config.lock.drive?"MS830 传动行程与导向座待实物核对":"MS830 未试装传动组件");
  for(const msg of p?.pending??[])report("待核",msg+" 图纸孔组");
  if(l?.pilots?.length)report("待核","门控试装支架与触片 · 仅定位");
  if(l?.pending)report("待核","顶板种焊点",undefined,"top");
  if(e?.hold)report("待核",e.hold,undefined,"bottom");
  if(e?.pending)report("待核","底部进线口与紧固点",undefined,"bottom");
  if(a?.pending)report("待核","内门或资料盒固定点");
  if(f?.outfit?.pending)report("待核","外装件孔组");
  const canopy=f?.outfit?.parts.find(q=>q.kind==="weld");
  if(canopy)report("待核",canopy.roofRevision
    ?"焊接防雨顶 R"+canopy.roofRevision+" · 孔距 "+canopy.pitchX+" × "+canopy.pitchY+" mm，安装孔待独立核对"
    :canopy.left!=null?"焊接防雨顶按参数规则定位，安装孔待独立核对":"焊接防雨顶孔距沿用总装，较流程图小 25 mm",undefined,"top");
  for(const v of [...l?.notes??[],...f?.outfit?.notes??[]])report("待核",v);
  for(const q of f?.crossbars?.parts??[])report("待核",q.name+(q.supports?" 侧支承试装":" 仅设安装点")+" · 高 "+q.centre[2]+" mm");
  const {suggested,minimum}=sizing(s,c?.outerDoorRule);
  if(suggested&&suggested!==s.model)report("待核","按柜宽推荐 "+suggested+"，保留当前柜型");

  if(c&&[c.wrap,c.panel.top,c.panel.bottom].some(t=>t<minimum||t>1.5))report("待核","围板或顶底板厚度超出推荐范围");
  const pricing=priceChecks(sheet);
  const missing=pricing.find(group=>group.label==="待核价");
  if(missing)report("待核",missing.title);
  for(const hit of plan.lockContacts??[])notes.push({...hit,level:"干涉",at:[hit.u,hit.v],basis:[s.model,s.hinge,s.width,s.height,s.depth,hit.u,hit.v]});
  for(const q of checkPatterns(sheet,rows,faces)){
    if(q.seal)notes.push(q);
    else report(q.level,q.text,q.target,q.face,q.point);
  }
  const known=new Map<string,Operation[]>();
  for(const r of rows){
    const board=faces[r.face];
    if(!board||![r.u,r.v].every(Number.isFinite)){report("缺项",r.owner+" 缺少板面基准");continue;}
    if(r.kind==="定位")continue;
    const tag=board.name+" · "+r.owner+" "+r.id;
    if(Math.min(r.u-r.width/2,r.v-r.height/2,board.width-r.u-r.width/2,board.height-r.v-r.height/2)<-1e-5)
      report("干涉",tag+" 超出板面",undefined,r.face,r.id,{
        edge:r.u+r.width/2<=0||r.v+r.height/2<=0||r.u-r.width/2>=board.width||r.v-r.height/2>=board.height?"outside":"partial"
      });
    const seen=known.get(r.face)??[];
    for(const prior of seen){
      if(r.kind!=="开孔"&&prior.kind!=="开孔"&&r.kind!=="种焊"&&prior.kind!=="种焊")continue;
      if(!overlap(r,prior))continue;
      const profile=r.shape==="profile"||prior.shape==="profile";
      if(profile&&!crosses(r,prior))continue;
      report("干涉",tag+" 与 "+prior.owner+" "+prior.id+" 重叠",undefined,r.face,r.id,{other:prior});
    }
    seen.push(r);
    known.set(r.face,seen);
  }
  const {trip,goal,end,contacts}=doorContacts(sheet,plan),hit=contacts[0];
  for(const contact of contacts)notes.push({level:"干涉",text:contactText(contact),target:contact.id,contact});
  for(let i=1;i<trip.length;i++){
    const a=trip[i-1],b=trip[i];
    const steps=Math.max(1,Math.ceil(Math.max(Math.abs(b.left-a.left),Math.abs(b.right-a.right))*2));
    for(let j=0;j<=steps;j++){
      const q={left:a.left+(b.left-a.left)*j/steps,right:a.right+(b.right-a.right)*j/steps};
      for(const [id,txt] of motionIssues(s,mounts,q))report("干涉",txt,id);
    }
  }
  const extra=transverseParts(sheet);
  for(const seat of l?.seats??[]){
    for(const q of extra)if(q.bounds.slice(0,3).every((v,i)=>seat.bounds[i]<q.bounds[i+3]&&seat.bounds[i+3]>v))
      report("干涉",q.name+" 与 "+seat.name+" 空间重叠");
  }
  const leaf=mounts.find(m=>m.inner?.kind==="leaf");
  if(inner)for(const conflict of innerJointConflicts(inner))report("干涉",conflict,leaf?.id);
  const swing=inner&&innerTravel(s,inner,f?.interior,a?.ground??undefined,sheet,(name,angle,moving,obstacle,bounds)=>{
    const other=controlRef(s,name)??(bounds&&mounts.find(m=>[m.inner?.bounds,m.interior?.bounds,m.crossbar?.bounds,...m.crossbar?.supports??[]]
      .some(b=>b?.every((v,i)=>v===bounds[i])))?.id);
    const label="内门与"+name,id=leaf?.id??"inner";
    notes.push({level:"干涉",text:label+" · 开至约 "+angle+"°",target:id,
      contact:{id,other,label,pose:goal,inner:angle,spot:overlapPoint(moving,obstacle)}});
  });
  classifyContacts(notes,plan,sheet);
  return {faces,notes,travel,rows,pricing,end,swing,hit};
}

function quote(value:string|number){
  const s=String(value);
  return '"'+(typeof value==="string"&&/^\s*[=+@-]/.test(s)?"'":"")+s.replaceAll('"','""')+'"';
}
export function assemblyReviewCSV(s:Spec,issues:import("./ae-issues").Problem[]){
  const lines=issues.filter(q=>q.fit).map(q=>{
    const {fit,contact:c}=q,p=c?.pose;
    return [s.model,[s.width,s.height,s.depth].join("×"),q.title,q.detail,fit!.a,fit!.b??"",
      p?.left??"",p?.right??"",c?.inner??"",p?Math.round(p.release*100):"",
      fit!.decision==="contact"?"合理接触":fit!.decision?"已忽略":"待处理"];
  });
  return "\ufeff"+[["柜型","宽高深 mm","问题","复核依据","配件编号","关联编号","左门 °","右门 °","内门 °","解锁 %","处理结果"],...lines]
    .map(row=>row.map(quote).join(",")).join("\r\n");
}

export function reviewCSV(report:ReturnType<typeof inspectCabinet>,s:Spec,issues:import("./ae-issues").Problem[]=[]){
  const findings=issues.filter(q=>q.finding);
  const remarks=(id:string)=>findings.filter(p=>id&&p.point===id).map(p=>(p.finding?.ignored?"已忽略 ":"待处理 ")+p.title).join(" / ");
  const records=report.rows.map(r=>[s.model,[s.width,s.height,s.depth].join("×"),report.faces[r.face]?.name??r.face,r.kind,
    r.owner,r.id,r.u,r.v,r.detail,r.state,report.faces[r.face]?.origin??"",r.contour?JSON.stringify(r.contour):"",...(findings.length?[remarks(r.id)]:[])]);
  return "\ufeff"+[["柜型","宽高深 mm","板件","工艺","来源","编号","U mm","V mm","规格","试装复核用","基准","轮廓 x y bulge",...(findings.length?["孔位复核"]:[])],...records]
    .map(row=>row.map(quote).join(",")).join("\r\n");
}
