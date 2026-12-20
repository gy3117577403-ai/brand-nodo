import {Vector3} from "three";
import {lockFit,lockPattern,stockCuts} from "./lock-pattern";
import type {CheckInput,CheckLine} from "./explosion-check";
import type {Surface} from "./explosion-scene";
import {boundsOf,throughOpenings,unique,type Aperture} from "./installation-geometry";
import {delta,dim,gapXZ,missing,nominal,path,point,rectangle,rim,type Audit,type Feature} from "./installation-features";

const body=(r:CheckLine)=>unique(r.instance?.surfaces.filter(s=>!s.line&&s.name?.startsWith("H_后锁体"))??[]);
const inside=(at:Vector3,h:Aperture)=>Math.abs(at.x-h.center.x)<=h.w/2&&Math.abs(at.z-h.center.z)<=h.h/2;

function latch(c:CheckInput,r:CheckLine,core?:Surface):Feature{
  const {reading,plan:{spec}}=c,m=r.reference!,dual=spec.model==="AE-202",right=m.hand==="right";
  const tongue=unique(r.instance!.surfaces.filter(s=>!s.line&&s.name?.startsWith("R_锁舌")));
  const fit=lockFit(m,spec,c.sheet.linkage?.settings);
  const rule="闭锁朝锁边，名义搭接 "+dim(fit.overlap)+" mm"+(fit.issue?" · "+fit.issue:"");
  const name="锁舌搭接",id="tongue";
  if(!tongue||!core)return missing(id,name,rule,"需识别闭锁轴心与锁舌端面");
  const at=boundsOf(core).getCenter(new Vector3()),box=boundsOf(tongue);
  const tip=right?box.min.x:box.max.x,reach=Math.abs(at.x-tip);
  const part="轴心至舌端 "+dim(reach)+"，舌前面 Y "+dim(box.min.y);
  const keeper=dual&&!!spec.structure?.panels?.config.lock.keeper;
  const target=keeper?"试装锁扣":dual?"左门搭边":"柜框折边";
  const match=keeper?reading.shell.left.filter(s=>!s.line&&s.part==="keeper"&&
    Math.abs(boundsOf(s).getCenter(new Vector3()).z-at.z)<=boundsOf(s).getSize(new Vector3()).z/2):
    (dual?reading.shell.left:reading.shell.body).filter(s=>!s.line&&s.feature===(dual?"lip":right?"return-left":"return-right"));
  const lip=unique(match);
  if(!lip||dual&&!right)return missing(id,name,rule,"缺少对应的"+target,part);
  const b=boundsOf(lip);
  const start=Math.max(box.min.x,b.min.x),end=Math.min(box.max.x,b.max.x);
  const overlap=end-start,depth=box.min.y-b.max.y;
  const high=Math.min(box.max.z,b.max.z)-Math.max(box.min.z,b.min.z);
  const issue=overlap<=0||high<=0?"锁舌未搭接"+target:depth<0&&box.max.y>b.min.y?"深度包络重叠":
    box.max.y<=b.min.y?"锁舌在挡边前方":"";
  const p=new Vector3(tip,box.min.y,at.z),a=new Vector3(b.min.x,b.max.y,at.z),z=a.clone().setX(b.max.x);
  const matched=nominal(overlap,fit.overlap,spec.width);
  return {id,title:name,rule,part,mate:target+" X "+dim(b.min.x)+" – "+dim(b.max.x)+"，背面 Y "+dim(b.max.y),
    state:issue?"配合异常":matched&&!fit.issue?"几何符合":"待确认",
    reading:issue||"投影 "+dim(overlap)+" · 深度间隙 "+dim(depth)+" mm",values:{overlap,depth,reach,high},
    surfaces:[lip,core,tongue],view:"back",
    marks:[path("mate",[a,z],target),path("part",[p,p.clone().setX(at.x)],"舌长 "+dim(reach)),
      path("rule",[a.clone().setX(start),z.clone().setX(end)],issue?"无有效搭接":"搭接 "+dim(overlap))]};
}

export function lockInspector(c:CheckInput,lines:CheckLine[]){
  const {plan:{spec},reading}=c,panels=new Map<Surface,Aperture[]|undefined>();
  return (r:CheckLine):Audit=>{
    const m=r.reference!,core=body(r),project=new Vector3().setFromMatrixPosition(r.target!);
    const door=unique(reading.shell[m.hand].filter(s=>!s.line&&["door","door-cut","door-cad"].includes(s.feature??"")));
    const pattern=lockPattern(m,spec),standard=stockCuts("MS813","door",0,0,m.id,m.rule.allowance)[0];
    const size=standard.type==="rectangle"?standard.width:0,enabled=!!pattern.length;
    const rule=(enabled?"规则方孔 ":"未启用联动孔 · 标准参考 ")+dim(size)+" × "+dim(size);
    const id="lock-bore",title="锁体与门孔",noCut=m.rule.cut===false;
    if(door&&!panels.has(door))panels.set(door,door.feature==="door-cad"?undefined:throughOpenings(door));
    const openings=door&&panels.get(door);
    const box=core&&boundsOf(core),at=box?.getCenter(new Vector3()),wh=box?.getSize(new Vector3());
    const part=at&&wh?"后锁体 "+dim(wh.x)+" × "+dim(wh.z)+"，中心 X/Z "+dim(at.x)+" / "+dim(at.z):"后锁体未识别";
    const candidates=at&&openings?.filter(h=>inside(at,h)),hole=candidates&&unique(candidates);
    const aliases=hole&&lines.filter(l=>{
      if(l.mount?.hand!==m.hand)return false;
      const surface=body(l);
      return surface&&inside(boundsOf(surface).getCenter(new Vector3()),hole);
    });
    const matched=hole&&aliases?.length===1;
    const reason=!openings?"无可确认的门板通孔轮廓":!at?"无法配对后锁体":
      !candidates?.length?"锁位未见通孔":!matched?"门孔配对不唯一":!hole.rect?"孔型不是矩形":"";
    let bore=missing(id,title,rule,reason,part);
    if(core&&door&&box&&at&&wh){
      const projection=at.clone().setY(project.y);
      bore.marks=[path("part",rectangle(projection,wh.x,wh.z),"后锁体 "+dim(wh.x),true),
        path("rule",rectangle(project,size,size),(enabled?"规则孔 ":"参考 · 未启用 ")+dim(size),true)];
      bore.surfaces=[core,door];bore.view="front";
      bore.reading=!enabled?(noCut?"未启用开孔":"未生成联动孔")+" · "+(reason||"另有门孔"):reason;
      if(matched&&hole){
        bore.marks.push(rim(hole,"门孔 "+dim(hole.w)+" × "+dim(hole.h)));
        bore.mate="通孔 "+dim(hole.w)+" × "+dim(hole.h)+"，孔心 "+point(hole.center);
        if(hole.rect){
          const x=(hole.w-wh.x)/2-Math.abs(at.x-hole.center.x),z=(hole.h-wh.z)/2-Math.abs(at.z-hole.center.z);
          const offset=gapXZ(at,hole.center),gap=Math.min(x,z);
          const nominalCut=nominal(size,hole.w,spec.width)&&nominal(size,hole.h,spec.height)&&
            nominal(gapXZ(project,hole.center),0,Math.max(spec.width,spec.height));
          bore.values={offset,gap,width:hole.w,height:hole.h};
          // A quarter-turn of the plate can leave a residual Y component
          // (sin(pi) × panel extent). Guard only double-precision arithmetic.
          const roundoff=Math.max(spec.width,spec.height)*Number.EPSILON;
          const issue=gap<0?"锁体投影超出门孔":box.max.y<hole.back-roundoff||box.min.y>hole.center.y+roundoff?"锁体未贯穿门板":"";
          bore.reading=issue||"偏心 "+delta(offset)+" · 最小边隙 "+dim(gap)+" mm";
          bore.state=issue?"配合异常":enabled&&nominalCut?"几何符合":"待确认";
          if(r.result==="已核对"&&bore.state==="几何符合")bore.proof=r.evidence;
        }
      }else if(enabled&&candidates?.length===0&&door.feature==="door-cut"){
        bore.state="配合异常";bore.reading="应开孔，锁位未见对应通孔";
      }
    }
    const tongue=latch(c,r,core);
    return {items:[bore,tongue],source:"MS813 · 物料网格 / "+(door?.feature==="door-cad"?"归档门板":"参数化门板")+" / 闭锁原位",
      limit:(noCut?"标准方孔仅供参考。":"")+(core?.name?.includes("未实测")?"后锁体尺寸未实测。":"")+
      "搭接按闭锁投影计算，啮合量、运动余量与公差需工程确认。"};
  };
}
