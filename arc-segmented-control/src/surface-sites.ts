import {Box3,Group,Matrix4,Mesh,Quaternion,Vector3} from "three";
import {axialPosition} from "./ae-linkage";
import {pose,panelSize,type Mount,type Spec,type Size} from "./fitting-layout";
import {outfitMesh} from "./outfit-geometry";
import {seatDatum,type Located} from "./mount-rule-layout";
import {doorPanel,installedFace} from "./mount-faces";
import type {Surface} from "./datum-layout";
import {bindChildren,type ParentRule} from "./mount-parents";
import {memberAt,isFace} from "./window-attachment";
import type {BomRow} from "./bom-data";

export type Target={index:number;role:string};
type Source={asset:string;version:number;bounds:[Size,Size];digest:string};
export type Binding={placement:Located;source:Source;link?:ParentRule;count:number};
export type Sites=Record<string,Binding>;
export type SurfaceOffer=Source&{surface:Target&{slot:string;count:number;current?:Binding}};
export type Seat={role:string;placement:Located};
export const roleOf=(node:Group["children"][number])=>node.userData.weldment??node.userData.support??"lid";
export function startPosition(m:Mount,s:Spec,offer:SurfaceOffer):Located{
  if(offer.surface.current)return offer.surface.current.placement;
  const prev=installedFace(m,s);
  const board=prev?.board??(s.model==="AE-202"?"door:"+m.hand as "door:left"|"door:right":"door");
  // The service plate already turns with its original opening. Use the
  // inward skin of that plate, not its thin bottom edge, as the initial seat.
  const side=m.outfit?.kind==="cover"?m.outfit.side:undefined;
  const seat=isFace(side)?({front:"+y",right:"-x",back:"-y",left:"+x"} as const)[side]:
    m.outfit?.kind==="base"?"+z":m.hardware==="seal"?"+y":"-z";
  return {kind:"panel",board,inside:prev?.inside??false,x:0,y:0,turn:side==="right"||side==="left"?1:0,
    layout:{across:"center",vertical:"center",measure:"edge",gap:0,clearance:0,fit:"strict",seat}};
}

// Use current generated vertices for sheet-metal kits. The source mesh is
// only the shape authority for parts without a parametric generator.
function envelope(m:Mount,s:Spec,role:string,source:Source):[Size,Size]|undefined{
  if(m.outfit){
    const root=outfitMesh(m,s),box=new Box3();
    for(const node of root.children)if(!role||roleOf(node)===role)box.expandByObject(node,true);
    root.traverse(node=>{if(node instanceof Mesh){node.geometry.dispose();node.material.dispose();}});
    if(box.isEmpty())return;
    return [box.min.toArray(),box.max.toArray()];
  }
  if(m.hardware==="seal"){
    const [x,z,y]=m.size;
    return [[-x/2,-y/2,-z/2],[x/2,y/2,z/2]];
  }
  if(m.inner){
    if(m.inner.kind==="leaf")return [[0,0,0],[...m.inner.size]];
    const [lo,hi]=source.bounds;
    return [lo,[hi[0],hi[1]+m.inner.size[1]-740,hi[2]]];
  }
  if(m.rod){
    const stretch=([x,y,z]:Size):Size=>[axialPosition(x,m.material.code,m.h),y,z];
    return [stretch(source.bounds[0]),stretch(source.bounds[1])];
  }
  return source.bounds;
}
export function solveSite(s:Spec,m:Mount,role:string,b:Binding,parents:Mount[]):Mount{
  const {placement:p,source,link}=b;
  const failure=(issue:string):Mount=>({...m,site:undefined,issue});
  if(m.material.version!==source.version)return failure("模型已更新，请重新选面");
  const roof=m.material.fitting?.canopy;
  if(roof&&!m.outfit)m={...m,outfit:roof};
  if(m.outfit?.invalid)return failure(m.outfit.issue||"当前规格未定义零件尺寸");
  const member=role.startsWith("window/")?"":role;
  const bounds=envelope(m,s,member,source);
  if(!bounds)return failure("当前规格缺少可用的零件外形");
  const surface=(doorPanel(p.board)?"door":p.board) as Surface;
  const datum=seatDatum({mode:"fixed",normal:[0,0,1],pin:[0,0,0],offset:0,pitch:0,twist:0,surface},bounds,p.layout);
  const profile=m.material.fitting?.datum?.profile;
  if(profile)datum.profile=profile;
  if(link)datum.host=link;
  const size=bounds[1].map((v,i)=>v-bounds[0][i]) as Size;
  const fitting={revision:0,template:"panel" as const,datum,bounds,digest:source.digest,rules:{},size};
  let part=pose(s,{...m.material,fitting},size,{enabled:true,
    face:p.board==="door:left"?"left":p.board==="door:right"?"right":s.hinge,side:p.inside?"inside":"outside",
    across:p.layout.across,vertical:p.layout.vertical,x:p.x,y:p.y,turn:p.turn},m.index);
  if(link){
    const result=bindChildren(s,[part],parents,link);
    if(!result.children.length)return failure(result.issue);
    part=result.children[0];
  }else if(p.host)return failure("缺少父部件的安装基准");
  return {...part,id:m.id,site:{role,placement:p},outfit:m.outfit,baseHeight:m.baseHeight,siteInner:m.inner,siteRod:m.rod?m.h:undefined,
    hardware:m.hardware==="seal"?"seal":undefined,editionNumber:m.editionNumber};
}

export function setSites(s:Spec,parts:Mount[],byId:Map<string,Mount[]>,row:BomRow,rows:BomRow[]){
  const sites=row.mountEdition!.sites!;
  const deps=(b:Binding)=>b.link?byId.get(b.link.id)??[]:[];
  for(const [slot,b] of Object.entries(sites)){
    const window=slot.startsWith("window/");
    if((!window&&b.count!==parts.length)||b.source.asset!==row.modelAsset)return "数量或模型已变化，请重新选择安装实例";
    if(window&&!parts.some(m=>"window/"+m.outfit?.side===slot))continue;
    if(b.link&&rows.find(r=>!r.depth&&r.id===b.link!.id)?.modelAsset!==b.link.asset)return "父部件模型已变化，请重新选面";
    if(!window&&!/^\d+$/.test(slot))continue;
    const index=parts.findIndex(m=>window?"window/"+m.outfit?.side===slot:String(m.index)===slot);
    if(index<0)return "找不到指定的安装实例";
    const q=solveSite(s,parts[index],window?slot:"",b,deps(b));
    if(!q.site)return q.issue;
    parts[index]=q;
  }
  for(const [role,b] of Object.entries(sites)){
    if(role.startsWith("window/")||/^\d+$/.test(role))continue;
    const q=solveSite(s,parts[0],role,b,deps(b));
    if(!q.site||q.issue)return q.issue||"内部件安装面不可用";
    parts[0]={...parts[0],memberSites:{...parts[0].memberSites,[role]:q}};
  }
  return "";
}
// Map an outfit vertex (in its original assembly coordinates) to the chosen
// attachment frame. Keep inherited windows and each weldment on the same transform.
export function seatMatrix(m:Mount){
  const rot=new Quaternion().fromArray(m.pose!.rotation);
  const origin=new Vector3(...m.pose!.at).sub(new Vector3(...m.material.fitting!.datum!.pin).applyQuaternion(rot));
  return new Matrix4().makeRotationFromQuaternion(rot).setPosition(origin);
}
function closedFrame(m:Mount,s:Spec){
  return m.pose?.surface==="door"?new Matrix4().makeTranslation(m.hand==="left"?2.5:s.width-2.5-panelSize(s).width,0,3):new Matrix4();
}
export function memberPositions(object:Group,m:Mount,s:Spec){
  if(!m.memberSites)return;
  object.updateMatrix();
  const group=m.material.fitting?.canopy&&!m.outfit?object.children[0]:object;
  group.updateMatrix();
  const inv=closedFrame(m,s).multiply(object.matrix);
  if(group!==object)inv.multiply(group.matrix);
  inv.invert();
  for(const child of group.children){
    const target=m.memberSites[roleOf(child)];
    if(!target)continue;
    child.updateMatrix();
    const original=child.userData.initialMember??=child.matrix.clone();
    const tr=inv.clone().multiply(closedFrame(target,s)).multiply(seatMatrix(target)).multiply(original);
    tr.decompose(child.position,child.quaternion,child.scale);
  }
}
export function inheritWindows(mounts:Mount[]){
  for(const m of mounts){
    const p=m.outfit;
    const parent=p?.parent??p?.seat?.host;
    if(!p||!parent||m.site||!isFace(p.side))continue;
    const base=mounts.find(q=>q.material.id===parent&&q.outfit?.kind==="base");
    if(!base?.outfit)continue;
    const owner=base.memberSites?.[memberAt(base.outfit,p.side)]??base;
    if(!owner.site)continue;
    m.carrier=owner;m.editionPose=undefined;m.hand=owner.hand;
  }
}
