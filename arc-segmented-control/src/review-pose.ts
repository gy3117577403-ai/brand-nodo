import {Box3, Euler, Group, Matrix4, Quaternion, Vector3, Mesh} from "three";
import type {Mount} from "./fitting-layout";

// Translation in the mounting parent's millimetres and extrinsic XYZ quarter-turns.
// Never bake a trial into the original CAD vertices, the motion rig or a cut pattern.
export type Correction = [number,number,number,number,number,number];
export const zero:Correction=[0,0,0,0,0,0];
export type Changes = Record<string,Correction>;
export function adjustPose(object:Group, shift:Correction) {
  const [x,y,z,a,b,c]=shift;
  if(a||b||c){
    const q=new Quaternion().setFromEuler(new Euler(a*Math.PI/2,b*Math.PI/2,c*Math.PI/2,"ZYX"));
    const pivot=object.userData.reviewPivot as Vector3|undefined;
    if(pivot){
      const off=pivot.clone().applyQuaternion(object.quaternion);
      object.position.add(off).sub(off.clone().applyQuaternion(q));
    }
    object.quaternion.premultiply(q);
  }
  object.position.add(new Vector3(x,y,z));
}

export function reviewBase(object:Group,m:Mount){
  const at=object.position.clone(),q=object.quaternion.clone();
  // Generated sheets are already drawn at cabinet coordinates. Their group origin is
  // the cabinet corner. Rotate each about its own centre instead. Preserve lock/rod pins.
  // The tilted eave projects slightly past the nominal footprint. Use the mounting
  // rectangle so reversing the slope cannot introduce a sub-millimetre translation.
  if(m.outfit&&!m.outfit.side&&Number.isFinite(m.outfit.front)){
    object.userData.reviewPivot=new Vector3(m.x,m.outfit.front+m.outfit.depth/2,m.y);
  }else if(m.outfit&&!object.userData.reviewPivot){
    const box=new Box3();
    object.updateWorldMatrix(true,true);
    const inverse=object.matrixWorld.clone().invert();
    object.traverse(o=>{
      if(!(o instanceof Mesh))return;
      o.geometry.computeBoundingBox();
      box.union(o.geometry.boundingBox.clone().applyMatrix4(new Matrix4().multiplyMatrices(inverse,o.matrixWorld)));
    });
    object.userData.reviewPivot=box.getCenter(new Vector3());
  }
  return ()=>{object.position.copy(at);object.quaternion.copy(q);};
}
