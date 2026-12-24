import * as T from "three";
import {sheetMetal} from "./sheet-finish";
import {atFace,faceNames,kit,rails,side,type Face,type InsidePart,type InteriorPlan} from "./interior-layout";
import type {Spec,Size} from "./fitting-layout";

export type InsideView={face:Face;flat:boolean;plan:InteriorPlan};
const forward=new T.Vector3(0,1,0);
const across=(face:Face)=>side(face)?new T.Vector3(0,0,1):new T.Vector3(1,0,0);
const inward=(face:Face)=>new T.Vector3(...({
  left:[1,0,0],right:[-1,0,0],top:[0,0,-1],bottom:[0,0,1]
} as Record<Face,Size>)[face]);
const sign=(face:Face)=>face==="left"||face==="top"?-1:1;

export function insidePlane(ray:T.Ray,p:InsidePart){
  const plane=new T.Plane().setFromNormalAndCoplanarPoint(inward(p.position.face),new T.Vector3(...atFace(p)));
  if(Math.abs(plane.normal.dot(ray.direction))<.05)return;
  return ray.intersectPlane(plane,new T.Vector3());
}

export function positionInside(root:T.Group,p:InsidePart){
  const f=p.position.face,n=inward(f),u=across(f).multiplyScalar(sign(f)),v=forward;
  const basis=new T.Matrix4();
  const local=root.children[0];
  // All three raw meshes use different mounting planes. Preserve their hand and their actual holes.
  if(rails[p.code]){
    basis.makeBasis(v,u,n.clone().negate());
    local.position.set(-rails[p.code]/2,-17.5,-18.5);
  }else if(p.code===kit.lamp){
    basis.makeBasis(u.negate(),n,v);
    local.position.set(-200,0,-21.75);
  }else{
    basis.makeBasis(u,v,n);
    local.position.set(-238.5,-12.5,0);
  }
  root.quaternion.setFromRotationMatrix(basis);
  root.position.set(...atFace(p));
}

function faceCenter(spec:Spec,face:Face,g:number){
  const {width:w,height:h,depth:d}=spec;
  return new T.Vector3(face==="left"?g:face==="right"?w-g:w/2,(d+20)/2,face==="top"?h-g:face==="bottom"?g:h/2);
}

export function insideShell(spec:Spec,view:InsideView){
  const base=new T.Group(),{width:w,height:h,depth:d}=spec;
  const drawEdge=(obj:T.Mesh,opacity:number)=>{
    const edge=new T.LineSegments(new T.EdgesGeometry(obj.geometry),
      new T.LineBasicMaterial({color:0x55778d,transparent:true,opacity,depthWrite:false}));
    obj.add(edge);
  };
  for(const face of Object.keys(faceNames) as Face[]){
    const z=view.plan.zones[face],u=across(face),n=inward(face),span=side(face)?h:w;
    const sheet=new T.Mesh(new T.PlaneGeometry(span,d-20),new T.MeshStandardMaterial({
      color:face===view.face?0xb6dcde:0xdce5ef,roughness:.8,side:T.FrontSide}));
    sheet.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(u.multiplyScalar(sign(face)),forward,n));
    sheet.position.copy(faceCenter(spec,face,z.gauge));
    sheet.userData.surface=face;
    sheet.visible=!view.flat||face===view.face;
    sheet.receiveShadow=true;
    base.add(sheet);drawEdge(sheet,.46);
    // The two bands are the front return and the clearance reserved at the mounting plate.
    for(const [start,end] of [[20,z.first],[z.last,d]]){
      if(end-start<=0)continue;
      const band=new T.Mesh(new T.PlaneGeometry(span,end-start),new T.MeshBasicMaterial({color:0x91a4b4,transparent:true,opacity:.5}));
      band.position.set(0,(start+end-d-20)/2,.025);
      band.userData.surface=face;
      sheet.add(band);
    }
    if(face!==view.face)continue;
    if(view.flat){
      const pts:T.Vector3[]=[],pitch=kit.pitch;
      const x0=(z.low+z.high)/2-Math.floor((z.high-z.low)/(2*pitch))*pitch;
      const y0=(z.first+z.last)/2-Math.floor(z.clear/(2*pitch))*pitch;
      for(let x=x0;x<=z.high;x+=pitch)
        for(let y=y0;y<=z.last;y+=pitch)pts.push(new T.Vector3((x-span/2)*sign(face),y-(d+20)/2,.04));
      if(pts.length)sheet.add(new T.Points(new T.BufferGeometry().setFromPoints(pts),
        new T.PointsMaterial({color:0x577f89,size:2,sizeAttenuation:false,transparent:true,opacity:.5})));
    }
    for(const b of view.plan.blocks)if(b.face===face){
      const obj=new T.Mesh(b.bore?new T.CircleGeometry(b.bore/2,30):new T.PlaneGeometry(b.a,b.b),
        new T.MeshBasicMaterial({color:b.bore?0x516877:0xbd804a,transparent:true,opacity:.75}));
      obj.position.set((b.u-span/2)*sign(face),b.y-(d+20)/2,.09);
      obj.userData.surface=face;sheet.add(obj);
    }
  }
  if(!view.flat){
    const back=new T.Mesh(new T.BoxGeometry(w,d>20?1:.1,h),new T.MeshStandardMaterial({color:0xc6d1dc}));
    sheetMetal(back,"y");
    back.position.set(w/2,d,h/2);back.receiveShadow=true;drawEdge(back,.36);base.add(back);
    const plate=new T.Mesh(new T.BoxGeometry(Math.max(1,w-55),2.5,Math.max(1,h-35)),new T.MeshStandardMaterial({color:0xdde5ec}));
    sheetMetal(plate,"-y");
    plate.position.set(w/2,d-26.25,h/2);plate.receiveShadow=true;drawEdge(plate,.42);base.add(plate);
    for(const x of [50,w-50])for(const z of [27.5,h-27.5]){
      const bolt=new T.Mesh(new T.CylinderGeometry(6,6,6,6),new T.MeshStandardMaterial({color:0x8599a9}));
      bolt.position.set(x,d-30,z);bolt.castShadow=true;base.add(bolt);
    }
  }
  return {base,doors:{}};
}
export function insideMarkers(obj:T.Group,p:InsidePart,show:boolean){
  let marks=obj.children[1];
  if(!show){if(marks)marks.visible=false;return;}
  if(!marks){
    marks=new T.Group();obj.add(marks);
    for(let i=0;i<p.points.length;i++){
      const ring=new T.Mesh(new T.RingGeometry(3.5,6.5,36),
        new T.MeshBasicMaterial({color:0xffb443,depthTest:false,side:T.DoubleSide}));
      ring.renderOrder=40;
      const dot=new T.Mesh(new T.CircleGeometry(3.4,28),new T.MeshBasicMaterial({color:0x65441d,depthTest:false,side:T.DoubleSide}));
      dot.renderOrder=41;ring.add(dot);marks.add(ring);
    }
  }
  marks.visible=true;
  obj.updateMatrix();
  const inverse=obj.matrix.clone().invert();
  marks.children.forEach((ring,i)=>{
    const [u,y]=p.points[i];ring.position.set(...atFace(p,u,y)).applyMatrix4(inverse);
    ring.quaternion.setFromUnitVectors(new T.Vector3(0,0,1),inward(p.position.face).applyQuaternion(obj.quaternion.clone().invert()));
  });
}
