import * as T from "three";
import type {CheckLine,CheckInput} from "./explosion-check";
import {attachment,seatName} from "./window-attachment";
import type {Surface} from "./explosion-scene";

// Numerical roundoff of the installed matrices only, not a manufacturing tolerance.
const roundoff=1e-5;
type Plate=Pick<Surface,"geometry"|"matrix">;
function holes(part:Plate,wall:boolean){
  const g=part.geometry;
  if(!(g instanceof T.ExtrudeGeometry))return;
  const s=g.parameters.shapes;
  if(Array.isArray(s)||!s||s.holes.length!==(wall?5:4))return;
  const z=wall?g.parameters.options.depth:0;
  if(z==null)return;
  const centres:T.Vector3[]=[];
  for(const h of s.holes.slice(wall?1:0)){
    const c=h.curves[0];
    if(!(c instanceof T.EllipseCurve)||c.xRadius!==(wall?2.1:3)||c.yRadius!==c.xRadius)return;
    centres.push(new T.Vector3(c.aX,c.aY,z).applyMatrix4(part.matrix));
  }
  return centres;
}
export function windowFit(wall?:Plate,cover?:Plate){
  const pins=wall&&holes(wall,true),cuts=cover&&holes(cover,false);
  if(!pins||!cuts||!wall||!cover)return;
  const axis=(p:Plate)=>new T.Vector3(0,0,1).transformDirection(p.matrix);
  const aligned=axis(wall).distanceTo(axis(cover))<roundoff;
  const expected=new T.Vector3(),actual=new T.Vector3();
  let max=0;
  for(const p of pins){
    expected.addScaledVector(p,.25);
    const best=cuts.reduce((q,v)=>p.distanceToSquared(v)<p.distanceToSquared(q)?v:q);
    actual.addScaledVector(best,.25);cuts.splice(cuts.indexOf(best),1);
    max=Math.max(max,p.distanceTo(best));
  }
  if(!Number.isFinite(max))return;
  return {max,expected,actual,aligned,ok:aligned&&max<roundoff};
}

export function inspectWindow(line:CheckLine,c:CheckInput){
  const m=line.mount!,p=m.outfit!,row=line.row!;
  const result=(result:CheckLine["result"],reason:string)=>{line.result=result;line.reason=reason;};
  const hosts=c.plan.mounts.filter(b=>b.outfit?.kind==="base");
  const host=hosts[0],base=host?.outfit;
  const slot=base&&attachment(p,base,host.material.version);
  if(hosts.length!==1||!slot)return result("待确认","对应的底座、焊件或窗口版本不明确");
  const turn=host.editionPose?.[5]??0;
  line.side="焊件 "+(slot.member==="one"?1:2)+" · "+seatName(slot.side,turn);
  line.ruleText=line.side+" · 四孔居中 · 160 × 60 mm";
  const root=c.sheet.rows.find(r=>!r.depth&&r.id===base!.item);
  const mount=c.reading.instances.filter(a=>a.id===host.id);
  const mounted=mount[0];
  if(!root||!root.modelVersion||mount.length!==1||c.paused.includes(host.id)||c.errors[root.id]||
     !c.assets[root.id]?.parts.some(a=>a.triangles?.length&&a.vertices?.length)||
     mounted.model?.id!==root.id||mounted.model.version!==root.modelVersion||mounted.model.code!==root.modelCode||
     mounted.parent!=="body"||root.fitting?.placeholder||host.issue)
    return result("待确认","缺少可匹配的底座原位或模型版本");
  const pinned=c.sheet.mountPolicy?.[c.sheet.spec.model+":"+c.sheet.spec.hinge+"|"+root.id];
  if((pinned!=null&&pinned!==root.mountEdition?.revision)||(root.mountEdition&&host.editionNumber!==root.mountEdition.number))
    return result("待确认","底座规则版本不一致");
  const covers=c.plan.mounts.filter(b=>b.outfit?.kind==="cover");
  if(covers.length!==row.perUnit||covers.filter(b=>b.outfit!.side===slot.side).length!==1)
    return result("实例冲突","数量不一致或同一个窗口重复安装");
  const wall=mounted.surfaces.filter(s=>!s.line&&s.part==="weldment/"+slot.member&&s.feature==="window/"+slot.side);
  if(wall.length!==1)return result("待确认","缺少对应焊件的检修窗模型");
  const seen=line.instance;
  if(!seen)return result("缺件","已选盖板，原装配场景缺少对应实例");
  if(seen.model?.id!==row.id||seen.model.version!==row.modelVersion||seen.model.code!==row.modelCode||seen.locationOnly)
    return result("待确认","盖板原件或版本无法匹配");
  const caps=seen.surfaces.filter(s=>!s.line&&s.feature?.startsWith("cover/"));
  if(caps.length!==1)return result("待确认","缺少唯一的盖板实体");
  if(seen.parent!=="body"||caps[0].feature!=="cover/"+slot.side)return result("位置偏差","盖板安装面与选配窗口不一致");
  const fit=windowFit(wall[0],caps[0]);
  if(!fit)return result("待确认","缺少可核对的四孔轮廓");
  line.delta=fit.max;
  if(!fit.aligned||fit.actual.distanceTo(fit.expected)>roundoff)return result("位置偏差","盖板未在窗口原位贴合");
  if(!fit.ok)return result("孔位不符","四个固定孔未一一对齐");
  const issue=m.issue||p.issue||c.issues?.find(i=>i.target===m.id||i.fit?.b===m.id)?.title;
  if(issue)return result("配合异常",issue);
  if(!p.seat)return result("待确认","旧版快照缺少检修窗尺寸依据");
  return result("规则一致","原位四孔同心，盖板覆盖窗口 · 生成模型对照");
}
