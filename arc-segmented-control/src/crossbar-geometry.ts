import * as T from "three";
import {cross,crossShape} from "./crossbar-layout";
import type {CrossPart} from "./crossbar-layout";
import type {Size,Spec} from "./fitting-layout";

// Drawings use X for length, Y for height and Z for folds. Centre the pattern on the
// actual seating face of the mounting ears, never on the midpoint of the bounding box.
export function seatCrossbar(root:T.Group,code:string,centre:Size,part?:CrossPart){
  const raw=root.children[0];
  raw.position.set(-cross.width/2,-cross.height/2,crossShape(code,part?.modelVersion).ear);
  raw.scale.set(1,1,-1);
  root.rotation.set(Math.PI/2,0,0);
  root.position.set(...centre);
  if(!part?.supports||root.getObjectByName("side-brackets"))return;
  const pair=new T.Group();pair.name="side-brackets";root.add(pair);
  for(const [i,[x,y,,X,Y]] of part.supports.entries()){
    const len=X-x,depth=Y-y;
    if(len<=0||depth<=0)continue;
    const side=i?1:-1;
    const place=(geo:T.BufferGeometry,a:number,b:number,c:number,color:number)=>{
      const mesh=new T.Mesh(geo,new T.MeshStandardMaterial({color,metalness:.38,roughness:.56}));
      mesh.position.set(a,b,-c);pair.add(mesh);
    };
    const mid=(X+x)/2-centre[0],end=side*(Math.abs(mid)+len/2-1);
    const plate=new T.Shape();
    plate.moveTo(-len/2,-24);plate.lineTo(len/2,-24);plate.lineTo(len/2,24);plate.lineTo(-len/2,24);plate.closePath();
    for(const dz of [-1,1]){
      const hole=new T.Path();
      hole.absarc(side*cross.pitchX/2-mid,dz*cross.pitchZ/2,3.5,0,Math.PI*2,true);
      plate.holes.push(hole);
    }
    place(new T.ExtrudeGeometry(plate,{depth:2,bevelEnabled:false}),mid,0,2,0x30868b);
    place(new T.BoxGeometry(2,48,depth-2),end,0,depth/2+1,0x365a70);
    for(const dz of [-1,1])place(new T.BoxGeometry(len-2,2,Math.min(12,depth-2)),mid-side,dz*23,8,0x46788b);
  }
}

export function crossMarkers(root:T.Group,show:boolean){
  let marks=root.getObjectByName("ear-markers");
  if(!show){if(marks)marks.visible=false;return;}
  if(!marks){
    marks=new T.Group();marks.name="ear-markers";root.add(marks);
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
