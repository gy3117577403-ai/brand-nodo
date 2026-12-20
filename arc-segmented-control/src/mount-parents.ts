import {Group,Matrix4,Vector3} from "three";
import type {Mount,Size,Spec,Hand} from "./fitting-layout";
import {pose} from "./fitting-layout";
import type {Surface} from "./datum-layout";
import type {BomRow} from "./bom-data";
import {adjustPose,reviewBase} from "./review-pose";
import {isFace,memberAt} from "./window-attachment";
import {setSites,inheritWindows,seatMatrix} from "./surface-sites";
import {positionInside} from "./interior-geometry";

export type PlaneData={origin:Size;u:Size;v:Size;n:Size;width:number;height:number};
export type FaceChoice={id:string;name:string;triangles?:number[]}&Partial<PlaneData>;
export type ParentSample={id:string;count:number};
export type ParentChoice=ParentSample&{version:number;name:string;digest:string;face:string;label:string;
  mode:"single"|"each"|"top"|"bottom";index:number;reverse:boolean;point?:[number,number]};
type Source={kind:"mesh"|"rail"|"weld"|"base";bounds?:[Size,Size];asset:string};
export type HostOffer=Source&Pick<ParentChoice,"id"|"name"|"version"|"digest"|"count">&{faces:FaceChoice[]};
export type ParentRule=Source&ParentChoice&{plane:FaceChoice};
export type Frame=PlaneData&{surface:Surface;parent:string;side:"inside"|"outside";depth:number;path:string[];point?:[number,number]};
export type LinkResult={seats?:Record<string,Pick<NonNullable<Mount["pose"]>,"at"|"rotation"|"rect"|"surface">&{hand:Hand;parent?:string}>;sites?:string[];issue?:string;instances?:{hand:Hand;frame:Frame;profile?:import("./profile-geometry").Reading}[]};
export const modes={single:"指定实例",each:"每件一个",top:"最上方",bottom:"最下方"};
export const hostTitle=(h:ParentChoice)=>h.name+" · "+h.label+(h.mode!=="single"?" · "+modes[h.mode]:h.count>1?" · "+(h.index+1)+" 号":"");
const vec=(p:Size)=>new Vector3(...p);
const plane=(origin:Size,u:Size,v:Size,n:Size,width:number,height:number):PlaneData=>({origin,u,v,n,width,height});

import {deform} from "./profile-geometry";

// The geometry reference is local to the ORIGINAL parent mesh. A change of its
// own registration moves the mesh and every child together. Never keep a world
// translation as the installation rule.
function parentFrame(parent:Mount,link:ParentRule,s:Spec):Frame|undefined{
  const root=new Group(),local=new Group();
  root.add(local);
  let face:PlaneData;
  const canopy=parent.material.fitting?.canopy,p=canopy??parent.outfit,prior=parent.rule.frame;
  if(link.kind==="weld"||link.kind==="base"){
    if(!p||p.kind!==link.kind||p.invalid)return;
    const x=p.left??(s.width-p.width)/2,y=p.front??(s.depth+20-p.depth)/2;
    if(link.kind==="weld"){
      // The generated sheet starts at its low edge before the edition turn.
      // Offset by its gauge along the actual normal, then apply the parent pose once.
      const low=p.low??25,rise=p.height-low,length=Math.hypot(p.depth,rise),skin=p.structure?.skin??p.skin??1.5;
      if(canopy&&parent.pose){
        root.position.fromArray(parent.pose.at);
        root.quaternion.fromArray(parent.pose.rotation);
        local.position.fromArray(parent.material.fitting!.datum!.pin).negate();
      }
      face=plane([canopy?0:x,(canopy?0:y)-skin*rise/length,(canopy?0:s.height)+low-skin+skin*p.depth/length],[1,0,0],[0,p.depth/length,rise/length],
        [0,-rise/length,p.depth/length],p.width,length);
    }else{
      const i=["front","right","back","left"].indexOf(link.face);
      if(i<0)return;
      const corners:Size[]=[[x,y,-p.height],[x+p.width,y,-p.height],[x+p.width,y+p.depth,-p.height],[x,y+p.depth,-p.height]];
      const dirs:Size[]=[[1,0,0],[0,1,0],[-1,0,0],[0,-1,0]];
      face=plane(vec(corners[i]).addScaledVector(vec(dirs[i]),2).toArray(),dirs[i],[0,0,1],dirs[(i+3)%4],(i%2?p.depth:p.width)-4,p.height);
    }
  }else{
    if(!link.plane.origin||!link.bounds)return;
    face=link.plane as PlaneData;
    if(link.kind==="rail"&&parent.interior){
      positionInside(root,parent.interior);
    }else if(parent.pose&&parent.material.fitting?.datum){
      root.position.fromArray(parent.pose.at);root.quaternion.fromArray(parent.pose.rotation);
      local.position.fromArray(parent.material.fitting.datum.pin).negate();
    }else if(parent.profile==="box"&&!parent.hardware){
      const [lo,hi]=link.bounds,inside=parent.rule.side==="inside",reverse=parent.material.modelCode==="FJ.A4";
      root.position.set(parent.x,inside?(s.gauge??2):0,parent.y);
      root.rotation.set(Math.PI/2,inside?Math.PI:0,0);
      root.rotateOnWorldAxis(new Vector3(0,1,0),-parent.rotation*Math.PI/2);
      local.position.set((reverse?1:-1)*(lo[0]+hi[0])/2,-(lo[1]+hi[1])/2,reverse?hi[2]:-lo[2]);
      if(reverse)local.rotation.y=Math.PI;
    }else return;
  }
  if(parent.editionPose){reviewBase(root,parent);adjustPose(root,parent.editionPose);}
  root.updateMatrixWorld(true);
  const matrix:Matrix4=p&&parent.site&&!canopy?seatMatrix(parent):local.matrixWorld;
  const dir=(axis:Size)=>vec(axis).transformDirection(matrix);
  const changes=parent.pose?.profile?.stretch;
  if(changes?.length&&link.kind==="mesh"){
    // Keep a child on the same physical face. A warped/non-planar support needs re-selection.
    const map=(x:number,y:number)=>vec(deform(vec(face.origin).addScaledVector(vec(face.u),x)
      .addScaledVector(vec(face.v),y).toArray(),changes));
    const o=map(0,0),du=map(face.width,0).sub(o),dv=map(0,face.height).sub(o);
    const w=du.length(),h=dv.length();
    if(!w||!h||Math.abs(du.dot(dv))>1e-8*w*h||Math.abs(du.dot(vec(face.n)))>1e-8*w||
       Math.abs(dv.dot(vec(face.n)))>1e-8*h||map(face.width,face.height).distanceTo(o.clone().add(du).add(dv))>1e-7)return;
    face={...face,origin:o.toArray(),width:w,height:h,u:du.normalize().toArray(),v:dv.normalize().toArray()};
  }
  const origin=vec(face.origin).applyMatrix4(matrix),u=dir(face.u),v=dir(face.v),n=dir(face.n);
  if(link.reverse)n.negate();
  const surface=parent.pose?.surface??(p?p.face:parent.interior?.position.face??"door");
  return {origin:origin.toArray(),u:u.toArray(),v:v.toArray(),n:n.toArray(),width:face.width,height:face.height,
    parent:parent.id,point:link.point,depth:(prior?.depth??0)+1,path:[...prior?.path??[],parent.id],surface,
    side:prior?.side??(canopy||parent.site?parent.rule.side:p?"outside":parent.interior?"inside":parent.rule.side)};
}

export function bindChildren(s:Spec,parts:Mount[],parents:Mount[],link:ParentRule){
  const failure=(issue:string)=>({issue,children:[] as Mount[]});
  if(!parents.length)return failure("缺少父部件 · "+link.name);
  if(parents.some(p=>p.material.version!==link.version||
    (link.kind==="rail"||link.kind==="mesh")&&p.material.fitting?.digest&&p.material.fitting.digest!==link.digest))return failure("父部件模型已变化，请重新选面");
  const faces=parents.map(root=>{
    const role=link.kind==="base"&&root.outfit&&isFace(link.face)?memberAt(root.outfit,link.face):link.kind==="weld"?"lid":undefined;
    const m=(role&&root.memberSites?.[role])||root;
    return {m,frame:parentFrame(m,link,s)};
  });
  if(faces.some(x=>!x.frame))return failure("父部件安装面已失效");
  let targets=faces;
  if(link.mode==="single")targets=faces.filter(x=>x.m.index===link.index);
  if(link.mode==="top"||link.mode==="bottom"){
    const z=({frame:f}:typeof faces[number])=>f!.origin[2]+f!.u[2]*f!.width/2+f!.v[2]*f!.height/2+(f!.surface==="door"?3:0);
    const level=(link.mode==="top"?Math.max:Math.min)(...faces.map(z));
    targets=faces.filter(x=>Math.abs(z(x)-level)<1e-8);
    if(targets.length>1)return failure("父部件同高，请指定实例");
  }
  if(!targets.length)return failure("找不到指定的父部件实例");
  const fault=targets.find(t=>t.m.issue)?.m.issue;
  if(fault)return failure("父部件异常 · "+fault);
  if(parts.length!==targets.length)return failure("配料 "+parts.length+" 件，安装需要 "+targets.length+" 件");
  const children=parts.map((part,i)=>{
    const {m,frame}=targets[i];
    const child=pose(s,part.material,part.size,{...part.rule,face:m.hand,side:frame!.side,frame},part.index);
    if(frame!.path.includes(child.id))child.issue="父子装配存在循环";
    child.editionNumber=part.editionNumber;
    if(link.kind==="base"&&child.pose){
      const [l,b,r,t]=child.pose.rect,cx=frame!.width/2,cy=frame!.height/2;
      if(l<cx+75&&r>cx-75&&b<cy+25&&t>cy-25)child.issue||="占用底座检修窗口";
    }
    return child;
  });
  return {issue:children.find(m=>m.issue)?.issue??"",children};
}

// Resolve in dependency order even if BOM rows or model IDs were reordered.
// Missing parents, cycles and ambiguous choices produce a check, never a ghost
// part at the last known cabinet position.
export function resolveParents(spec:Spec,mounts:Mount[],rows:BomRow[],checks:{row:BomRow;reason:string}[]){
  const waiting=new Map<string,Mount[]>(),byId=new Map<string,Mount[]>(),resolved=new Map<string,Mount>();
  const append=(map:Map<string,Mount[]>,m:Mount)=>{const id=m.material.id;if(!map.has(id))map.set(id,[]);map.get(id)!.push(m);};
  const owners=new Map(rows.filter(r=>!r.depth).map(r=>[r.id,r]));
  for(const m of mounts)append(m.material.fitting?.datum?.host||owners.get(m.material.id)?.mountEdition?.sites?waiting:byId,m);
  if(!waiting.size)return;
  const pending=new Set(waiting.keys());
  while(pending.size){
    const count=pending.size;
    for(const key of pending){
      const parts=waiting.get(key)!,link=parts[0].material.fitting?.datum?.host;
      const row=owners.get(key)!,sites=row.mountEdition?.sites;
      if(link&&pending.has(link.id)||Object.entries(sites??{}).some(([slot,b])=>b.link&&pending.has(b.link.id)&&
        (!slot.startsWith("window/")||parts.some(m=>"window/"+m.outfit?.side===slot))))continue;
      const host=link&&owners.get(link.id);
      const result=!link?{children:[...parts],issue:""}:host?.modelAsset&&host.modelAsset!==link.asset?
        {issue:"父部件资产已变化，请重新选面",children:[]}:bindChildren(spec,parts,byId.get(link.id)??[],link);
      const {children}=result;
      const issue=result.issue||(sites?setSites(spec,children,byId,row,rows):"");
      if(issue&&sites)for(const m of children)m.issue||=issue;
      if(issue)checks.push({row,reason:issue});
      for(const m of children){resolved.set(m.id,m);if(!issue)append(byId,m);}
      pending.delete(key);
    }
    if(count===pending.size){
      for(const key of pending)checks.push({row:rows.find(r=>!r.depth&&r.id===key)!,reason:"父子装配存在循环"});
      break;
    }
  }
  for(let i=mounts.length-1;i>=0;i--)if(waiting.has(mounts[i].material.id)){
    const next=resolved.get(mounts[i].id);
    if(next)mounts[i]=next;else mounts.splice(i,1);
  }
  inheritWindows(mounts);
}
