import * as T from "three";
import { axisOf, frontOf, returnBores, type HingeView } from "./hinge-layout";
import { panelSize, type Mount, type Spec, type MeshData } from "./fitting-layout";
import type { Doors } from "./fitting-geometry";

function solid(root:T.Group,geometry:T.BufferGeometry,color:string) {
  const object=new T.Mesh(geometry,new T.MeshStandardMaterial({color,metalness:.26,roughness:.57,side:T.DoubleSide}));
  object.castShadow=object.receiveShadow=true;
  object.add(new T.LineSegments(new T.EdgesGeometry(geometry,35),new T.LineBasicMaterial({color:"#314558",opacity:.34,transparent:true})));
  root.add(object);
  return object;
}

// Rebuild only the two planar returns of an editable CAD preview. Retain
// the folded webs, other panels and manual holes on their original meshes.
export function splitReturns(wrap:MeshData["parts"][number],spec:Spec) {
  if(!wrap.vertices||!wrap.triangles)return;
  const t=wrap.thickness??spec.frameGauge??1.5;
  const side=wrap.vertices.map(([x,y])=>Math.min(Math.abs(y-20),Math.abs(y-20-t))<.001 ?
    x<24?1:x>spec.width-24?-1:0:0);
  const borders=new Set<number>();
  const triangles=wrap.triangles.filter(([i,j,k])=>{
    if(!side[i]||side[i]!==side[j]||side[i]!==side[k])return true;
    if(side[i]===1){borders.add(i);borders.add(j);borders.add(k);}
    return false;
  });
  const points=Array.from(borders,i=>wrap.vertices![i]);
  if(!points.length)return;
  const near=Math.min(...points.map(v=>v[0])),far=Math.max(...points.map(v=>v[0]));
  if(near>5||far<16)return;
  const bottom=(x:number)=>Math.min(...points.filter(v=>Math.abs(v[0]-x)<.001).map(v=>v[2]));
  const profile={near,far,low:bottom(near),high:bottom(far),t};
  return {profile,wrap:{...wrap,triangles}};
}

type ReturnProfile={near:number;far:number;low:number;high:number;t:number};
function face(spec:Spec,levels:number[],profile?:ReturnProfile) {
  const {near,far,low,high,t:gauge}=profile??{near:0,far:22,low:2,high:24,t:spec.frameGauge??1.5};
  const path=new T.Shape();
  path.moveTo(near,low);path.lineTo(far,high);path.lineTo(far,spec.height-high);
  path.lineTo(near,spec.height-low);path.closePath();
  const {pitch,edge,diameter,front}=returnBores;
  for (const h of levels) for (const offset of [-pitch/2,pitch/2]) {
    const cut=new T.Path();
    cut.absarc(edge,h+offset,diameter/2,0,2*Math.PI,true);
    path.holes.push(cut);
  }
  const g=new T.ExtrudeGeometry(path,{depth:gauge,bevelEnabled:false,curveSegments:26});
  g.rotateX(Math.PI/2);g.translate(0,front+gauge,0);
  return g;
}

// Seated trial envelope at the door return. Keep the raw purchase asset untouched.
export function roller(leg:number,length=21.2) {
  const s=new T.Shape(),outer=length===25?4.75:4.8,inner=outer-1.5;
  s.moveTo(-leg,-outer);s.lineTo(0,-outer);s.absarc(0,0,outer,-Math.PI/2,Math.PI/2,false);
  s.lineTo(-leg,outer);s.lineTo(-leg,inner);s.lineTo(0,inner);
  s.absarc(0,0,inner,Math.PI/2,-Math.PI/2,true);s.lineTo(-leg,-inner);s.closePath();
  return new T.ExtrudeGeometry(s,{depth:length,bevelEnabled:false,curveSegments:30}).translate(0,0,-length/2);
}

import {structureSlot,tubeId,pinId,wrapId} from "./assembly-structure";
export function jointGeometry(base:T.Group,doors:Doors,spec:Spec,hinges:Mount[],cad:boolean) {
  const items:T.Group[]=[];
  const side=axisOf(spec),front=frontOf(spec);
  const root=new T.Group();root.name="returns";base.add(root);items.push(root);
  const levels=[...new Set(hinges.map(m=>m.y))].sort((a,b)=>a-b);
  const safe=hinges.some(m=>m.issue)?[]:levels;
  for(const right of [false,true]) {
    const drilled=spec.hingeSides!=="none"&&(spec.hingeSides!=="installed"||spec.model==="AE-202"||right===(spec.hinge==="right"));
    const rail=solid(root,face(spec,drilled?safe:[],base.userData.returnProfile),"#c5d2df");
    rail.userData.assembly=wrapId;
    rail.userData.feature=right?"return-right":"return-left";
    if(right){rail.scale.x=-1;rail.position.x=spec.width;}
  }
  root.userData.cad=cad&&!base.userData.returnProfile;
  let tube=0;
  for(const m of hinges){
    const hand=m.hand,door=doors[hand];
    if(!door)continue;
    const support=new T.Group();
    support.userData.item=m.id;support.userData.joint=true;
    door.add(support);items.push(support);
    const axis=new T.Group();
    axis.name="hinge-axis";axis.userData.item=m.id;
    base.add(axis);items.push(axis);
    axis.position.set(m.x,front,m.y);
    const radius=(m.joint?.rule.pinDiameter??4.9)/2;
    const pin=solid(axis,new T.CylinderGeometry(radius,radius,m.joint?.rule.pinLength??60,28),"#c9893d");
    pin.rotation.x=Math.PI/2;
    if(m.joint){pin.name="hinge-pin";pin.userData.assembly=structureSlot(pinId,tube);}
    const center=solid(axis,new T.CylinderGeometry(.45,.45,94,14),"#c97326");
    center.name="center-line";center.rotation.x=Math.PI/2;
    support.position.set(hand==="left"?side-2.5:panelSize(spec).width-side+2.5,front,m.y-3);
    if(hand==="right")support.rotation.z=Math.PI;
    if(m.joint||m.tubeLength!==25)solid(support,roller(side-2.5-(spec.gauge??2),m.tubeLength),"#bf915c").userData.assembly=structureSlot(tubeId,tube++);
  }
  return items;
}

export function isolateJoint(base:T.Group,doors:Doors,items:T.Group[],selected:Mount|undefined,
  view:HingeView|undefined,linked:Mount[],hidden:boolean) {
  const pick=view && view!=="cabinet" && selected;
  const joint=pick&&linked.find(m=>m.hardware==="hinge"&&m.index===pick.index);
  const ids=new Set(joint?linked.filter(m=>m.index===joint.index).map(m=>m.id):[]);
  const pivots=Object.values(doors).map(d=>d.parent);
  for(const obj of base.children){
    if(obj.name==="hinge-axis") {
      obj.visible=!hidden&&(!pick||view!=="holes"&&ids.has(obj.userData.item));
      obj.children[1].visible=view==="axis";
    }else if(obj.name==="returns"){
      obj.visible=!hidden&&(!obj.userData.cad||!!pick);
    }else if(pick&&!pivots.includes(obj)){
      obj.visible=view!=="holes"&&ids.has(obj.userData.item);
    }
    if (obj.userData.item && !items.includes(obj as T.Group)) obj.traverse(o=>{
      if(o instanceof T.Mesh) {
        const transparent=!!(pick&&view==="axis"&&ids.has(obj.userData.item));
        if(transparent!==o.material.transparent) {
          o.material.transparent=transparent;o.material.opacity=transparent ? .24 : 1;
          o.material.depthWrite=!transparent;o.material.needsUpdate=true;
        }
      }
    });
  }
  if(pick)for(const door of Object.values(doors)) for(const obj of door.children)
    obj.visible=view!=="holes"&&ids.has(obj.userData.item);
}
