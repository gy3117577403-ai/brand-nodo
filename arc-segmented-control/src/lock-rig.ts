import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { Mount, Spec } from "./fitting-layout";
import { kindOf } from "./lock-pattern";
import { defaultMotion, rodPosition, tongueDepth, turnRadians, type TrialMotion } from "./lock-motion";

type Insert=T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>;
const rotors=new WeakMap<T.Group,{moving:T.Object3D[];centre:T.Vector3;slot?:Insert}>();

function trim(parent:T.Object3D,geom:T.BufferGeometry,color:string,x:number,y:number,z:number) {
  const o=new T.Mesh(geom,new T.MeshStandardMaterial({color,roughness:.44,metalness:.28}));
  o.position.set(x,y,z);
  o.userData.color=color;
  o.userData.detail=true;
  o.castShadow=o.receiveShadow=true;
  parent.add(o);
  return o;
}

export function prepareDrive(root:T.Group,local:T.Group,m:Mount,spec?:Spec) {
  const kind=kindOf(m);
  if (!kind) return;
  const big=kind==="MS821";
  const moving=local.children.filter(o=>/^H_锁芯(_工具孔|中心定位柱)/.test(o.name) ||
    (big ? o.name.startsWith("H_传动轴") : /^(H_连接轴|[HR]_锁舌)/.test(o.name)));
  if(big){
    // Both catalog variants have the same named tool recess and centre pin.
    // Use their own axis and original solids, including in sections and exports.
    const slot=moving.find(o=>o.name.startsWith("H_锁芯_工具孔"));
    const pin=moving.find(o=>o.name.startsWith("H_锁芯中心定位柱"));
    if(!(slot instanceof T.Mesh))return;
    const axis=pin instanceof T.Mesh?pin:slot;
    axis.geometry.computeBoundingBox();
    const centre=axis.geometry.boundingBox?.getCenter(new T.Vector3());
    if(!centre||!Number.isFinite(centre.x)||!Number.isFinite(centre.y))return;
    for(const o of local.children)if(moving.includes(o)||o.name.includes("锁芯环"))o.userData.lockInsert=true;
    rotors.set(root,{moving,centre,slot});
    return;
  }
  const marker=new T.Group();
  marker.name="试装转向标记";
  local.add(marker);
  moving.push(marker);
  // The catalog spindle stops inside the bezel. Show the drive to the tool recess
  // in section without filling in the tool slot itself.
  const front=1.5+21-(spec?tongueDepth(spec,m):22);
  const spindle=trim(marker,new T.CylinderGeometry(5.9,4,6.5-front,48),"#788c9c",0,0,(front+6.5)/2);
  spindle.rotation.x=Math.PI/2;
  trim(marker,new RoundedBoxGeometry(1.35,2.7,.36,2,.18),"#f4bb61",0,4.3,7.92);
  rotors.set(root,{moving,centre:new T.Vector3()});
  // Static previews, explosion and export also need the closed pose.
  if(m.lockFrame)for(const piece of moving)piece.rotation.z=turnRadians(m,0,defaultMotion);
}

// World datum in the leaf's local frame. Cancel the moving rod transform, not the door swing.
export function pinGuide(root:T.Group,m:Mount,spec:Spec){
  if(!m.guide)return;
  const block=root.children.find(child=>child.userData.guide);
  if(!block)return;
  block.quaternion.copy(root.quaternion).invert();
  block.position.set(m.guide.x,spec.gauge??2,m.guide.y).sub(root.position).applyQuaternion(block.quaternion);
}

export function drive(root:T.Group,m:Mount,spec:Spec,release:number,cfg:TrialMotion) {
  if (m.direction) {
    const {x,y,z}=rodPosition(spec,m,release,cfg);
    root.position.set(x,y,z);
    pinGuide(root,m,spec);
    return;
  }
  const rotor=rotors.get(root);
  if(!rotor)return;
  const angle=turnRadians(m,release,cfg);
  if(rotor.slot){
    // Fade only the slotted insert through the unobserved portion of travel.
    // No intermediate rotation direction, extra mesh or accumulated transforms.
    const opacity=T.MathUtils.smoothstep(Math.abs(release-.5),.04,.28);
    const {material,children}=rotor.slot;
    material.transparent=opacity<1;
    material.opacity=opacity;
    for(const edge of children)if(edge instanceof T.LineSegments)edge.visible=opacity>0.6;
  }
  const {centre}=rotor, sin=Math.sin(angle), gap=1-Math.cos(angle);
  const x=centre.x*gap+centre.y*sin, y=centre.y*gap-centre.x*sin;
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
