import {attachment,seatName} from "./window-attachment";
import {Vector3} from "three";
import type {Spec} from "./fitting-layout";
import type {AssemblyReading,Parent,Surface} from "./explosion-scene";
import {parentName,type CheckLine} from "./explosion-check";

// A branch is a rigid subassembly until its direct children are released.
// Surfaces are installed world matrices. Offsets describe one edge only.
export type Unit={
  id:string;name:string;depth:number;parent?:Unit;children:Unit[];
  surfaces:Surface[];offset:Vector3;line?:CheckLine;carrier?:Parent;
  interval?:[number,number];
};
export type AssemblyTree={
  root:Unit; nodes:Map<string,Unit>; order:Unit[]; spec:Spec; hinges:AssemblyReading["hinges"];
};
export function pathTo(node:Unit):Unit[]{
  const path:Unit[]=[];
  for(let n:Unit|undefined=node;n;n=n.parent)path.unshift(n);
  return path;
}
export function contains(root:Unit,node:Unit){
  for(let n:Unit|undefined=node;n;n=n.parent)if(n===root)return true;
  return false;
}
export const itemId=(line:CheckLine)=>"item/"+line.key;
export const canOpen=(u:Unit)=>u.children.length>0;
export function presented(u:Unit,open:ReadonlySet<string>){
  return pathTo(u).find(a=>!open.has(a.id))??u;
}

// Instance labels belong to the navigation layer. The exported BOM, hierarchy
// and installation order keep their original identifiers.
export function caption(n:Unit){
  const line=n.line,m=line?.mount;
  if(!line||!m)return n.name;
  if(m.hardware==="hinge"||m.hardware==="tube"){
    const [where,rank]=line.side.split(" · ");
    return where+" · "+(rank??"")+(m.hardware==="hinge"?"铰链":"铰链管");
  }
  if(m.hardware==="seal")return line.side+"密封件";
  if(m.profile==="lock"&&!m.direction)return line.side.split(" · ")[0]+" · 门锁";
  return n.name;
}
export function treeOrder(tree:AssemblyTree){
  const result:Unit[]=[];
  function visit(n:Unit){
    result.push(n);
    // Group identical hardware by hand, then by station from the top.
    const groups=new Map<string,Unit[]>();
    for(const child of n.children){
      const m=child.line?.mount;
      if(!m||!(m.hardware==="hinge"||m.hardware==="tube"))continue;
      const list=groups.get(m.material.id)??[];
      list.push(child);groups.set(m.material.id,list);
    }
    for(const child of n.children){
      const m=child.line?.mount,same=m&&groups.get(m.material.id);
      if(!same){visit(child);continue;}
      if(same[0]===child) same.slice().sort((a,b)=>{
        const x=a.line!.mount!,y=b.line!.mount!;
        return x.hand===y.hand?y.y-x.y:x.hand==="left"?-1:1;
      }).forEach(visit);
    }
  }
  visit(tree.root);
  return result;
}
export function initialSelection(tree:AssemblyTree,key:string,group:string[]){
  const selectable=tree.order.filter(n=>n.line);
  return selectable.find(n=>n.line!.key===key)??selectable.find(n=>n.line!.link===key||group.includes(n.line!.key))??tree.root;
}
export const canInspect=(n:Unit)=>!!(n.surfaces.length||n.line?.target);
const V=(x=0,y=0,z=0)=>new Vector3(x,y,z);
function partOffset(line:CheckLine,step:number,carrier:Parent){
  const m=line.mount,face=m?.interior?.position.face??m?.pose?.surface;
  if(m?.outfit?.kind==="cover"){
    const side=m.outfit.side;
    return side==="left"||side==="right"?V(side==="left"?-step:step):V(0,side==="back"?step:-step);
  }
  if(m?.hardware==="plate"||face==="bottom")return V(0,0,-step);
  if(m?.hardware==="ring"||face==="top")return V(0,0,step);
  if(m?.hardware==="wall"||face==="back")return V(0,step);
  if(m?.hardware==="hinge"||m?.hardware==="tube"||m?.inner){
    return V((m.inner?.hand??m.hand)==="left"?-step:step);
  }
  if(face==="left"||face==="right")return V(face==="left"?-step:step);
  if(m?.hardware==="seal")return V(0,0,m.index?-step:step);
  if(m?.direction)return V(0,step*.85,step*.48*m.direction);
  if(line.key.startsWith("foam/"))return V(0,step*.62);
  if(carrier!=="body"&&m?.rule.side==="inside")return V(0,step);
  return V(0,-step);
}

export function assemblyTree(spec:Spec,reading:AssemblyReading,lines:CheckLine[]):AssemblyTree{
  const nodes=new Map<string,Unit>(),w=spec.width,d=spec.depth;
  const step=Math.min(270,Math.max(130,w*.24)),dual=spec.model==="AE-202";
  const plateShift=d+(dual?Math.max(w*1.15,spec.height*1.93):w*1.13);
  const add=(parent:Unit|undefined,id:string,name:string,offset=V(),surfaces:Surface[]=[],line?:CheckLine)=>{
    const u:Unit={parent,id,name,depth:(parent?.depth??0)+1,offset,surfaces,children:[],line,carrier:parent?.carrier};
    nodes.set(id,u);parent?.children.push(u);
    return u;
  };
  const root=add(undefined,"cabinet","整柜总装");
  const group=(parent:Unit,id:string,name:string,offset:Vector3)=>nodes.get(id)??add(parent,id,name,offset);
  const plate=reading.shell.body.filter(s=>s.part==="mount");
  const hasPlate=plate.some(s=>!s.line);
  const inner=lines.some(l=>l.instance?.parent==="body"&&l.mount?.inner?.kind==="leaf");
  // Leave space in front of the box for the mounting plate. In a double-door
  // cabinet allow both frame hinges and door-side fittings to move independently.
  for(const hand of ["body","left","right"] as const){
    const shell=reading.shell[hand],body=hand==="body";
    if(!body&&!shell.some(s=>!s.line)&&!reading.instances.some(i=>i.parent===hand))continue;
    const sign=hand==="left"?-1:1;
    const travel=body?V():dual?V(sign*w*1.05,-w*.52):
      V(0,-(hasPlate?plateShift+w*.98:d+w*.9)-(inner?w*.85:0));
    const unit=add(root,hand,body?"箱体总成":parentName(hand)+"总成",travel);
    unit.carrier=hand;
    if(dual&&!body)unit.interval=[0,.72];
    const fixed=add(unit,hand+"/skin",body?"箱体外壳":parentName(hand)+"板");
    let roller=0;
    for(const surf of shell){
      const tag=surf.part;
      if(tag==="mount"&&hasPlate)continue;
      let leaf=fixed;
      if(tag?.startsWith("entry/")){
        const [,i,kind]=tag.split("/");
        const entry=group(root,"entry/"+i,"进线板总成 "+(+i+1),V(0,0,-step));
        const cover=kind==="cover";
        leaf=group(entry,tag,cover?"进线盖板":kind==="seal"?"密封垫":"紧固件",V(0,0,cover?0:kind==="seal"?step*.42:-step*.48));
      }else if(tag?.startsWith("roller/")){
        const id=hand+"/"+tag;
        leaf=nodes.get(id)??add(unit,id,"门侧滚轮 "+(++roller),V(sign*step*.65));
      }else if(tag==="keeper")leaf=group(unit,hand+"/keeper","试装锁扣",V(0,step));
      else if(tag&&/^b\d+$/.test(tag))leaf=group(unit,hand+"/"+tag,"加强筋 "+(+tag.slice(1)+1),V(0,step*.4));
      leaf.surfaces.push(surf);
    }
  }
  if(hasPlate){
    const mount=add(root,"mount","安装板",V(0,-plateShift),plate);
    mount.carrier="body";
    // Double doors clear the opening before the plate passes through it.
    if(dual)mount.interval=[.48,1];
  }
  const where=(l:CheckLine)=>l.instance?.parent??(l.mount?l.parent:undefined);
  const bases=lines.filter(l=>l.mount?.outfit?.kind==="base"&&where(l)==="body");
  const builtBase=bases.length===1&&!bases[0].mount?.rule.frame&&!bases[0].row?.mountLink?.issue&&
    ["one","two"].every(role=>bases[0].instance?.surfaces.some(s=>s.part==="weldment/"+role))?bases[0]:undefined;
  const baseId=builtBase?itemId(builtBase):"base";
  const drives=lines.filter(l=>l.mount?.profile==="lock"&&l.mount.material.modelCode.startsWith("JN-MS821-"));
  const seen=new Set<AssemblyReading["instances"][number]>();
  // The BOM can list a child before its carrier. Opening a parent applies
  // its travel once; the child separates only on the next level.
  const rank=(r:CheckLine)=>r.mount?.outfit?.kind==="cover"?1:r.mount?.rule.frame?.depth??0;
  const ordered=[...lines].sort((a,b)=>rank(a)-rank(b));
  for(const line of ordered){
    const m=line.mount,p=where(line),outfit=m?.outfit,physical=line.instance;
    let parent=p&&nodes.get(p);
    let offset=partOffset(line,step,p??"body");
    // In the shallower two-door view a short pull would leave the small
    // escutcheon projected on top of the latch edge. Keep the mounting axis.
    if(dual&&m?.profile==="lock"&&!m.direction&&m.rule.side!=="inside")offset.y=-step*2.15;
    // A misplaced part must remain on its observed carrier even if the rule
    // would put it on another door. No geometry is made for missing instances.
    if(p==="body"&&outfit&&!m?.site){
      if(outfit.face==="top"){
        parent=group(root,"roof/"+line.key,"防雨顶总成",V(0,0,step*1.55));offset=V();
      }else if(outfit.kind==="cover"){
        const host=builtBase?.mount;
        const slot=host?.outfit&&attachment(outfit,host.outfit,builtBase?.row?.modelVersion);
        parent=slot&&builtBase?nodes.get("weldment/"+slot.member+"/"+builtBase.key):undefined;
        if(parent)offset.applyAxisAngle(V(0,0,1),(host?.editionPose?.[5]??0)*Math.PI/2);
      }else if(outfit.kind==="base"){
        parent=group(root,baseId,"底座总成",V(0,0,-step*1.6));
        if(outfit.kind==="base")offset=V();
      }else parent=undefined;
    }else if(p==="body"&&m?.inner){
      parent=group(root,"inner","内门总成",V(0,-(hasPlate?plateShift:0)-w*.76));
      if(m.inner.kind==="leaf")offset=V();
    }else if(p==="body"&&m?.pose?.surface==="mount"){
      parent=nodes.get("mount");
      if(parent)parent.name="安装板总成";
    }else if(parent&&p!=="body"&&drives.length===1&&where(drives[0])===p&&
      lines.some(r=>r.mount?.direction&&where(r)===p)&&(line===drives[0]||m?.direction)){
      parent=group(parent,"drive/"+drives[0].key,"MS821 大锁总成",V(0,-step*(dual?2.15:1.25)));
      if(!m?.direction)offset=V();
    }
    const frame=m?.rule.frame;
    if(frame){
      parent=nodes.get("item/"+frame.parent);
      offset=V(...frame.n).multiplyScalar(step*.78);
    }else if(line.row?.mountLink?.issue)parent=undefined;
    if(!parent){parent=group(root,"unassigned","待定位",V());offset=V();}
    const surfaces=physical&&!seen.has(physical)?physical.surfaces:[];
    if(physical)seen.add(physical);
    const name=!m?.site&&outfit?.kind==="cover"&&outfit.seat?"底座盖板 · "+seatName(outfit.seat.side,m?.editionPose?.[5]):m?.direction?(m.direction>0?"上锁杆":"下锁杆")+" · "+m.material.code.slice(-3):line.name;
    // One purchased/manufactured BOM line, two physical welded halves.
    // Keep the original inspection key and the parent's pose for the assembly.
    if(outfit?.kind==="base"&&surfaces.some(s=>s.part==="weldment/one")&&surfaces.some(s=>s.part==="weldment/two")){
      const unit=line===builtBase?parent:add(parent,itemId(line),name,offset);
      unit.line=line;
      unit.surfaces=surfaces.filter(s=>!s.part?.startsWith("weldment/"));
      for(const role of ["one","two"] as const){
        const sign=(outfit.members?.front??"one")===role?1:-1;
        const travel=V(step*.86*sign,-step*.86*sign,0).applyAxisAngle(V(0,0,1),(m?.editionPose?.[5]??0)*Math.PI/2);
        add(unit,"weldment/"+role+"/"+line.key,"底座焊件 "+(role==="one"?"1":"2"),travel,
          surfaces.filter(s=>s.part==="weldment/"+role));
      }
      continue;
    }
    const paired=surfaces.some(s=>s.part?.startsWith("support/"));
    if(paired&&outfit?.face!=="top"){
      parent=group(parent,"roof/"+line.key,"防雨顶总成",offset);offset=V();
    }
    add(parent,itemId(line),paired?"防雨顶板":name,offset,surfaces.filter(s=>!s.part?.startsWith("support/")),line);
    if(paired)for(const side of ["left","right"]){
      const plate=surfaces.filter(s=>s.part==="support/"+side);
      if(plate.length)add(parent,"support/"+side+"/"+line.key,(side==="left"?"左":"右")+"顶盖固定板",V(0,0,-step*.67),plate);
    }
  }
  const order:Unit[]=[];
  function visit(u:Unit){order.push(u);u.children.forEach(visit);}
  visit(root);
  return {root,nodes,order,spec,hinges:reading.hinges};
}
