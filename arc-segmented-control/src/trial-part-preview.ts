import * as T from "three";
import profile from "./ae-linkage.json" with {type:"json"};
import { solidVolume } from "./assembly-physical";
import type { CabinetMesh } from "./engineering-board-geometry";
import { presets, type Size } from "./fitting-layout";
import { innerMesh } from "./inner-door-geometry";
import { postDrawing } from "./inner-post-rule";
import type { PriceRecord } from "./price-library-api";
import { mounting } from "./structure-geometry";
import { coreDefault, type Structure } from "./structure-layout";
import { trialKind, trialPlate, trialPost, type TrialSize } from "./trial-part-shapes";
export { trialDefault, trialKind, trialPartCover, trialPlate, trialRange, validTrialSize, type TrialSize } from "./trial-part-shapes";

// The catalogue records X, Y and Z as width, depth and height respectively.
// Keep the drawing axes and one catalogue part for the folded plate, including
// the two actual radiused returns. Mirroring the second return reverses winding.
function geometry(objects:T.Mesh[], frame=new T.Matrix4()) {
  const bounds=new T.Box3(), vertices:Size[]=[], triangles:Size[]=[];
  const pt=new T.Vector3();
  for(const mesh of objects) {
    mesh.updateMatrix();
    const matrix=frame.clone().multiply(mesh.matrix), mirror=matrix.determinant()<0;
    const pos=mesh.geometry.getAttribute("position"), index=mesh.geometry.getIndex();
    const start=vertices.length;
    for(let i=0;i<pos.count;i++) {
      pt.fromBufferAttribute(pos,i).applyMatrix4(matrix);
      if(Math.abs(pt.z)<1e-9) pt.z=0; // exact datum after the quarter-turn
      bounds.expandByPoint(pt);
      vertices.push(pt.toArray());
    }
    const at=(i:number)=>start+(index?index.getX(i):i);
    for(let i=0;i<(index?.count??pos.count);i+=3) {
      const a=at(i),b=at(i+1),c=at(i+2);
      triangles.push(mirror?[a,c,b]:[a,b,c]);
    }
  }
  const volumes=objects.map(solidVolume);
  const volume=volumes.every(v=>v!==undefined)?volumes.reduce((a,b)=>a+b,0):undefined;
  return {vertices,triangles,bounds:[bounds.min.toArray(),bounds.max.toArray()],
    size:bounds.getSize(new T.Vector3()).toArray(),solids:objects.length,volume,valid:!!volume};
}

function release(root:T.Group) {
  root.traverse(o=>{
    if(o instanceof T.Mesh || o instanceof T.Line) {
      o.geometry.dispose();
      o.material.dispose();
    }
  });
}

function platePreview(source:CabinetMesh,size?:TrialSize) {
  const {width,height,model,thickness,folded,lip,origin,studs}=trialPlate(size);
  const spec=presets[model];
  const root=new T.Group();
  try {
    // The same AE03 generator used in the cabinet. Supply just its plate inputs.
    mounting(root,spec,{width,height,folded,origin,studs,config:{...coreDefault,lip},gauge:{mount:thickness}} as Structure);
    const frame=new T.Matrix4().set(1,0,0,-origin[0], 0,0,1,-origin[1], 0,-1,0,spec.depth-25, 0,0,0,1);
    const shape=geometry(root.children.filter(c=>c instanceof T.Mesh),frame);
    const part={...source.parts[0],...shape,name:"AE03 安装板",thickness,material:{name:profile.mountPlateRule.material}};
    return {...source,parts:[part],dimensions:{width,depth:height,height:lip||thickness}};
  } finally {
    release(root);
  }
}

function postPreview(source:CabinetMesh,item:PriceRecord,hinge:boolean) {
  // postDrawing authenticates the immutable DWG key, complete part sequence
  // and original return. 03.01 already has its correct web and lock bore.
  if(source.parts[0]?.id!==(hinge?"post-03-1":"post-0301-1") ||
     source.parts.some(p=>!p.vertices?.length || !p.triangles?.length)) return source;
  const drawing=postDrawing(source);
  if(drawing===source) return source;
  // The fixed isometric view hides the lock bore behind the long return.
  if(!hinge) return {...drawing,trialView:"top" as const};
  const post=trialPost(item);
  const root=innerMesh(source,{...post,studs:[]},item.id);
  try {
    const local=root.children[0].children;
    const parts=drawing.parts.map((part,i)=>i===0?part:{...part,...geometry([local[i] as T.Mesh])});
    const [width,depth]=post.size;
    const dimensions={width,depth,height:post.size[2]+profile.innerDoor.postRule.lip-post.gauge};
    return {...drawing,parts,dimensions,trialView:"top" as const};
  } finally {
    release(root);
  }
}

// Work only from the unmodified V1 record and immutable source mesh. Never
// mutate the shared mesh, quote snapshot, price data, assembly or BOM.
export function trialPartPreview(source:CabinetMesh,item:PriceRecord,size?:TrialSize):CabinetMesh & {trialView?:"top"} {
  const kind=trialKind(item);
  if(!kind) return source;
  if(kind!=="plate") return postPreview(source,item,kind==="post03");
  const key=(source as CabinetMesh & {key?:string}).key;
  if(key!=="204e08575cf662d97e616f5d626e0e93057eeee4b7d9a69b168a69290a63cef7" ||
     source.parts.length!==1 || source.parts[0].id!=="source") return source;
  return platePreview(source,size);
}
