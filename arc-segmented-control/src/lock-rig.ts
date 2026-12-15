import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { Mount, Spec } from "./fitting-layout";
import { kindOf } from "./lock-pattern";
import { rodPosition, tongueDepth, turnRadians, type TrialMotion } from "./lock-motion";

const rotors=new WeakMap<T.Group,{moving:T.Object3D[];pivot:number}>();

function trim(parent:T.Object3D,geom:T.BufferGeometry,color:string,x:number,y:number,z:number) {
  const o=new T.Mesh(geom,new T.MeshStandardMaterial({color,roughness:.44,metalness:.28}));
  o.position.set(x,y,z);
  o.userData.color=color;
  o.userData.detail=true;
  o.castShadow=o.receiveShadow=true;
  parent.add(o);
  return o;
}

// The catalog has a face, spindle and closed gear case but no operable lever or gears.
// Keep the travel indicators separate from the purchased meshes and their dimensions.
export function prepareDrive(root:T.Group,local:T.Group,m:Mount,spec?:Spec) {
  const kind=kindOf(m);
  if (!kind) return;
  const big=kind==="MS821",pivot=big?43.5:0;
  const moving=local.children.filter(o=>/^H_锁芯(_工具孔|中心定位柱)/.test(o.name) ||
    (big ? o.name.startsWith("H_传动轴") : /^(H_连接轴|[HR]_锁舌)/.test(o.name)));
  const marker=new T.Group();
  marker.name="试装转向标记";
  local.add(marker);
  moving.push(marker);
  // The catalog spindle stops inside the bezel. Show the drive to the tool recess
  // in section without filling in the tool slot itself.
  const front=big?2:1.5+21-(spec?tongueDepth(spec):22);
  const spindle=trim(marker,new T.CylinderGeometry(5.9,big?5:4,6.5-front,48),"#788c9c",0,pivot,(front+6.5)/2);
  spindle.rotation.x=Math.PI/2;
  trim(marker,new RoundedBoxGeometry(1.35,2.7,.36,2,.18),"#f4bb61",0,pivot+4.3,7.92);
  if (big) {
    marker.name="试装把手";
    const rim=new T.Shape();
    rim.absarc(0,0,10.5,0,2*Math.PI,false);
    const aperture=new T.Path();
    aperture.absarc(0,0,8.1,0,2*Math.PI,true);
    rim.holes.push(aperture);
    trim(marker,new T.ExtrudeGeometry(rim,{depth:4,bevelEnabled:false,curveSegments:24}),"#364e60",0,pivot,7.05);
    trim(marker,new RoundedBoxGeometry(12,52,6,4,2.9),"#294454",0,pivot+34,11);
    trim(marker,new RoundedBoxGeometry(3,32,.6,3,.3),"#87a1ae",0,pivot+38,14);
  }
  rotors.set(root,{moving,pivot});
}

export function drive(root:T.Group,m:Mount,spec:Spec,release:number,cfg:TrialMotion) {
  if (m.direction) {
    const {y,z}=rodPosition(spec,m,release,cfg);
    root.position.set(m.x,y,z);
    return;
  }
  const rotor=rotors.get(root);
  if(!rotor)return;
  const angle=turnRadians(m,release,cfg);
  const x=rotor.pivot*Math.sin(angle), y=rotor.pivot*(1-Math.cos(angle));
  for(const part of rotor.moving) {
    part.rotation.z=angle;
    part.position.x=x;
    part.position.y=y;
  }
}

export function flagContact(object:T.Group,active:boolean) {
  if (!!object.userData.contact===active) return;
  object.userData.contact=active;
  object.traverse(o=>{
    if(o instanceof T.Mesh && o.material instanceof T.MeshStandardMaterial)
      o.material.emissive.setHex(active?0xd52611:0);
  });
}
