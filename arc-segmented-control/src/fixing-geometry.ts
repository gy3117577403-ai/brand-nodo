import * as T from "three";
import type {CabinetHole} from "./engineering-api";
import type {Mount,Spec} from "./fitting-layout";
import {piercedPanel} from "./fitting-panel";
import type {Family} from "./fixing-layout";

export type FixView="whole"|"detail"|"holes"|"split";
export const fixingCamera=(kind:Family,view:FixView):[number,number]=>{
  if(kind==="wall")return view==="holes"?[Math.PI,0]:view==="whole"?[Math.PI-.32,.20]:[Math.PI-.72,.27];
  return view==="holes"?[0,Math.PI/2-.0001]:view==="whole"?[.42,.56]:[.54,view==="split"?.22:.38];
};

export function fixingPlane(ray:T.Ray,m:Mount){
  if(!m.fix)return;
  const plane=m.fix.kind==="wall"?new T.Plane(new T.Vector3(0,1,0),-m.fix.y):new T.Plane(new T.Vector3(0,0,1),-m.fix.z);
  if(Math.abs(plane.normal.dot(ray.direction))<.08)return;
  return ray.intersectPlane(plane,new T.Vector3());
}

// Isolated physical plate for inspecting the bores. The original mesh is never altered.
export function fixingPlate(spec:Spec,selected:Mount,mounts:Mount[],manual:CabinetHole[],split:boolean) {
  const at=selected.fix!,wall=at.kind==="wall", root=new T.Group();
  const {width:w,height:h,depth:d}=spec, t=selected.topGauge??1.5;
  const reversed=spec.model==="AE-101"&&spec.hinge==="right";
  const wrap=wall?spec.frameGauge??1.5:Math.round(((reversed?w-at.x:at.x)-at.u)*100)/100;
  const cuts=manual.filter(c=>c.face===at.face);
  const circle=(u:number,v:number,diameter:number)=>cuts.push({
    id:"layout-"+cuts.length,face:at.face,type:"circle",anchor:"left",anchorV:"bottom",u,v,diameter
  });
  if(wall)for(const u of [20,w-20])for(const v of [20,h-20])circle(u,v,8.5);
  for(const m of mounts){
    const p=m.fix;
    if(!p||m.hardware==="plate"||p.face!==at.face)continue;
    if(!m.issue&&(p.source==="new"||p.source==="manual"&&!cuts.some(c=>c.id===p.holeId)))circle(p.u,p.v,p.diameter);
    const pick=new T.Group();
    pick.userData.item=m.id;
    pick.position.set(p.x,p.y,p.z);
    if(wall)pick.rotation.x=-Math.PI/2;
    const color=m.issue?0xcf4531:selected.index===m.index?0x057773:0x516b82;
    const rim=new T.Mesh(new T.RingGeometry(p.diameter/2+1,p.diameter/2+2.4,48),
      new T.MeshBasicMaterial({color,side:T.DoubleSide}));
    rim.position.z=.2;pick.add(rim);
    if(split){
      const line=new T.LineSegments(new T.BufferGeometry().setFromPoints([new T.Vector3(0,0,wall?-45:-77),new T.Vector3(0,0,105)]),
        new T.LineDashedMaterial({color,dashSize:3,gapSize:2,transparent:true,opacity:.85}));
      line.computeLineDistances();pick.add(line);
    }
    root.add(pick);
  }
  const panel=wall ? piercedPanel(w,h,wrap,reversed,cuts) :
    piercedPanel(Math.max(1,w-2*wrap),Math.max(1,d-22.6-wrap),t,reversed,cuts);
  const skin=new T.Mesh(panel,new T.MeshStandardMaterial({color:0xc5d3df,side:T.DoubleSide,roughness:.65}));
  if(wall)skin.position.y=d-wrap;
  else {skin.rotation.x=Math.PI/2;skin.position.set(wrap,d-wrap-.1,h-t);}
  skin.add(new T.LineSegments(new T.EdgesGeometry(panel,36),new T.LineBasicMaterial({color:0x566779,opacity:.42,transparent:true})));
  root.add(skin);
  return root;
}
