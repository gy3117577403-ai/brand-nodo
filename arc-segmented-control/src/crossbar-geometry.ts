import * as T from "three";
import {cross,crossShape} from "./crossbar-layout";
import type {Size,Spec} from "./fitting-layout";

// Drawings use X for length, Y for height and Z for folds. Centre the pattern on the
// actual seating face of the mounting ears, never on the midpoint of the bounding box.
export function seatCrossbar(root:T.Group,code:string,centre:Size){
  const raw=root.children[0];
  raw.position.set(-cross.width/2,-cross.height/2,crossShape(code).ear);
  raw.scale.set(1,1,-1);
  root.rotation.set(Math.PI/2,0,0);
  root.position.set(...centre);
}

export function crossMarkers(root:T.Group,show:boolean){
  let marks=root.children[1];
  if(!show){if(marks)marks.visible=false;return;}
  if(!marks){
    marks=new T.Group();root.add(marks);
    for(const a of [-1,1])for(const b of [-1,1]){
      const ring=new T.Mesh(new T.RingGeometry(4.8,7,32),
        new T.MeshBasicMaterial({color:0xffad32,side:T.DoubleSide,depthTest:false}));
      ring.position.set(a*cross.pitchX/2,b*cross.pitchZ/2,0);ring.renderOrder=40;
      const dot=new T.Mesh(new T.CircleGeometry(2,18),
        new T.MeshBasicMaterial({color:0xffce73,side:T.DoubleSide,depthTest:false}));
      dot.renderOrder=41;ring.add(dot);marks.add(ring);
    }
  }
  marks.visible=true;
}

export function crossFrame({width:w,height:h,depth:d}:Spec){
  const group=new T.Group();
  // Keep front and back recognisable from the side without obscuring the part.
  for(const [y,colour] of [[0,0x188577],[d,0x8196a6]]){
    const points=[new T.Vector3(0,y,0),new T.Vector3(w,y,0),new T.Vector3(w,y,h),new T.Vector3(0,y,h)];
    group.add(new T.LineLoop(new T.BufferGeometry().setFromPoints(points),new T.LineBasicMaterial({color:colour})));
  }
  for(const x of [0,w])for(const z of [0,h]){
    const geo=new T.BufferGeometry().setFromPoints([new T.Vector3(x,0,z),new T.Vector3(x,d,z)]);
    group.add(new T.Line(geo,new T.LineBasicMaterial({color:0x82929c})));
  }
  return group;
}
