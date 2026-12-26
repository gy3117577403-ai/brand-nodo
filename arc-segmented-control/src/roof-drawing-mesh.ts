import * as T from "three";
import {postDrawing} from "./inner-post-rule";
import {innerFace} from "./inner-door-geometry";
import {innerPanelStock} from "./inner-panel-preview";
import type {CabinetMesh} from "./engineering-board-geometry";
import type {Mount,Spec} from "./fitting-layout";
import type {OutfitPart} from "./outfit-layout";
import {outfitMesh} from "./outfit-geometry";

// Correct only these three immutable DWG-derived catalog previews. Cached source
// data, archived cabinet meshes and subsequent uploads must remain untouched.
const originals=new Map([
  ["eaf822f715433859c1757cf2601fb1df8478cc9ead774be0b6ea81c012181643","roof-400"],
  ["4f0dd69392bd396c73442b619202216b84c51e589be72ccfe214e72280939456","roof-400-top"],
  ["db17d9c5c0a5ad32ff55b7945babf18f77050985bc48986b1890fa9fb2348283","roof-plate"]
]);

type XYZ=[number,number,number];

export function drawingPreview(source:CabinetMesh):CabinetMesh{
  const key=(source as CabinetMesh & {key?:string}).key??"";
  // AE04.600.800.02 (2509165). Keep the catalogue's original gauge and
  // four returns. The configuration preview starts with an uncut face.
  if(key==="c73083b864efe74c1700695536e7e35d20bc1a79d4ee2ce48a7c0d98e2f344c6"&&
      source.parts.length===5&&source.parts.every((p,i)=>p.id==="inner-"+(i+1))){
    const {width,height,gauge}=innerPanelStock;
    const face=innerFace(width,height,gauge,"left"),position=face.getAttribute("position");
    const vertices:XYZ[]=[],triangles:XYZ[]=[];
    for(let i=0;i<position.count;i++){
      vertices.push([position.getX(i),position.getY(i),position.getZ(i)]);
      if(i%3===2)triangles.push([i-2,i-1,i]);
    }
    face.dispose();
    // The catalogue's geometry inspector must not report the four-window volume.
    const panel={...source.parts[0],vertices,triangles,volume:width*height*gauge};
    return {...source,parts:[panel,...source.parts.slice(1)]};
  }
  const name=originals.get(key);
  if(!name)return postDrawing(source);
  if(source.parts.some((p,i)=>p.id!==name+"-"+(i+1)))return source;
  const single=name==="roof-plate",count=single?2:name==="roof-400"?9:5;
  if(source.parts.length!==count)return source;
  const plates=(["left","right"] as const).map(role=>({
    role,left:role==="left"?1.5:372.5,front:8,edge:1.5,end:8,first:58,localFirst:58,
    pitch:120,length:222,width:36,height:17,gauge:1.5,offset:6,slotX:role==="left"?24:12,
    slotWidth:12.5,slotLength:10.5,bearing:"top" as const,lip:role==="left"?-1:1,radius:4.5,error:[0,0,0]
  }));
  const outfit:OutfitPart={kind:"weld",item:name,index:0,face:"top",width:410,depth:270,height:50,
    left:0,front:0,gauge:1.5,pitchX:359,pitchY:120,points:[],issue:"",warning:"",
    structure:{schema:2,skin:1.5,notch:40,notchRadius:4.5,notchCenter:16.5895,issues:[],plates}};
  const root=outfitMesh({outfit} as Mount,{width:410,height:0,depth:270} as Spec);
  root.updateMatrixWorld(true);
  const parts=source.parts.map((p,i)=>{
    const mesh=root.children[single?i+5:i] as T.Mesh;
    const vertices:XYZ[]=[],triangles:XYZ[]=[];
    const position=mesh.geometry.getAttribute("position");
    const bounds=new T.Box3();
    for(let j=0;j<position.count;j++){
      const v=new T.Vector3().fromBufferAttribute(position,j).applyMatrix4(mesh.matrixWorld);
      // Convert from cabinet XYZ to the original document axes.
      const xyz:XYZ=single?[v.y-8,37.5-v.x,17-v.z]:[v.x,v.z,v.y];
      vertices.push(xyz);bounds.expandByPoint(new T.Vector3(...xyz));
      if(j%3===2)triangles.push([j-2,j,j-1]);
    }
    return {...p,vertices,triangles,bounds:[bounds.min.toArray(),bounds.max.toArray()],
      size:bounds.getSize(new T.Vector3()).toArray()};
  });
  root.traverse(o=>{
    if(o instanceof T.Mesh||o instanceof T.LineSegments){o.geometry.dispose();o.material.dispose();}
  });
  return {...source,parts};
}
