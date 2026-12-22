import * as T from "three";
import {mountingFace,surfaces,type Surface} from "./datum-layout";
import type {Mount,Spec} from "./fitting-layout";
import interfaces from "./cabinet-interfaces.json" with {type:"json"};
import {swing} from "./lock-motion";
import {previewLimit} from "./hinge-layout";

// A transient view of a real support. Never store this in a rule or correction.
const leaves=interfaces.mounting.boards.door.leaves;
export const boardNames={...surfaces,"door:left":leaves.left,"door:right":leaves.right,inner:interfaces.mounting.optional.inner.name};
export type Board=keyof typeof boardNames;
export type BoardFace={board:Board;inside:boolean;at?:[number,number]};
export type BoardView={assembly?:string;moving?:string;value?:BoardFace;pick:(v:BoardFace)=>void;mini?:boolean};
export const isBoard=(key:string):key is Board=>Object.hasOwn(boardNames,key);
export const faceTitle=({board,inside}:BoardFace)=>board==="mount"?"正面":inside?"内侧":"外侧";
export const doorPanel=(id:Board)=>id==="door"||id==="door:left"||id==="door:right";
export const openForFace=(v:BoardFace)=>v.board==="mount"||v.board==="inner"&&!v.inside||v.inside&&doorPanel(v.board);
// Use the trial instance, never a parsed label or a directory tag. A folded edge,
// a kit member or a piece without a mounting plane is not a broad face.
export function installedFace(m:Mount,s:Spec):BoardFace|undefined{
  if(m.site)return {board:m.site.placement.board,inside:m.site.placement.inside};
  if(m.outfit)return m.outfit.side?undefined:{board:m.outfit.face,inside:false};
  if(m.interior)return {board:m.interior.position.face,inside:true};
  if(m.hardware==="wall")return {board:"back",inside:false};
  if(m.hardware==="ring"||m.hardware==="plate")return {board:"top",inside:m.hardware==="plate"};
  if(m.inner)return m.inner.kind==="leaf"?undefined:{board:m.inner.hand,inside:true};
  if(m.hardware&&!m.direction)return;
  const id=m.pose?.surface??"door";
  const board=id==="door"&&s.model==="AE-202"?m.hand==="left"?"door:left":"door:right":id;
  return {board,inside:id!=="mount"&&(!!m.direction||m.rule.side==="inside")};
}
const matches=(board:Board,id:Board)=>board===id||board==="door"&&doorPanel(id);

export function boardCamera({board:b,inside}:BoardFace,s:Spec,open:boolean):[number,number]{
  const sign=inside?-1:1;
  if(b==="top"||b==="bottom")return [.36,sign*(b==="top"?1.12:-1.12)];
  if(b==="left"||b==="right")return [sign*(b==="left"?-1.28:1.28),.17];
  if(b==="back")return [inside?.21:Math.PI-.25,.16];
  if(b==="inner")return [inside?Math.PI-.19:.19,.12];
  if(doorPanel(b)){
    const left=b==="door:left"||b==="door"&&s.hinge==="left";
    if(b==="door"&&s.model==="AE-202")return [inside!==open?Math.PI:0,.12];
    return [(inside?Math.PI:0)+(left?1:-1)*(.19-(open?T.MathUtils.degToRad(previewLimit(s,swing)):0)),.12];
  }
  return [.16,.12];
}

// Opening a door rotates the plane. A hinge, flange or fastener below the same
// pivot is not a door skin. The live punched mesh takes precedence over the original.
export function skin(o:T.Object3D,s:Spec):Board|undefined{
  const parent=o.parent?.userData;
  if(parent?.hand&&(parent.sketch??parent.sheet)===o)
    return s.model==="AE-202"?(parent.hand==="left"?"door:left":"door:right"):"door";
  if(o.userData.innerSheet)return "inner";
  const key=o.userData.surface;
  if(o instanceof T.Mesh&&key&&Object.hasOwn(surfaces,key)&&key!=="door")return key;
}
function normal(o:T.Object3D,id:Board,s:Spec){
  if(doorPanel(id))return new T.Vector3(0,-1,0).transformDirection(o.parent!.matrixWorld);
  if(id==="inner")return new T.Vector3(0,-1,0).transformDirection(o.parent!.parent!.matrixWorld);
  return mountingFace(s,id as Surface).n.clone();
}
export function pickBoard(hit:T.Intersection,ray:T.Ray,s:Spec):BoardFace|undefined{
  const o=hit.object,id=skin(o,s);
  if(!id||!hit.face)return;
  const axis=normal(o,id,s);
  const n=hit.face.normal.clone().applyNormalMatrix(new T.Matrix3().getNormalMatrix(o.matrixWorld));
  // Only the broad faces count, not the cut edge of a hole or the sheet thickness.
  if(Math.abs(n.dot(axis))<.995||Math.abs(ray.direction.dot(axis))<.0001)return;
  const inside=ray.direction.dot(axis)>0;
  if(id==="mount"&&inside)return; // existing datum only has the working front
  if(id==="inner")return {board:id,inside};
  const door=doorPanel(id);
  const point=door?o.parent!.worldToLocal(hit.point.clone()):hit.point.clone();
  const {origin,u,v}=mountingFace(s,door?"door":id as Surface);
  point.sub(origin);
  return {board:id,inside,at:[point.dot(u),point.dot(v)]};
}

const cutaway=(v:BoardFace)=>v.board==="mount"||v.board==="inner"||v.inside&&!doorPanel(v.board);
export function faceLayer(){
  // The two leaves can have independent world normals when open.
  const inks=new Map<Board,{material:T.MeshStandardMaterial;axis:T.Vector3}>();
  const ghost=new T.MeshBasicMaterial({color:0x89a2b8,opacity:.065,transparent:true,depthWrite:false,side:T.DoubleSide});
  const trace=new T.LineBasicMaterial({color:0x59738a,transparent:true,opacity:.19,depthWrite:false});
  const trial=new T.MeshStandardMaterial({color:0x8652ec,roughness:.52,side:T.DoubleSide});
  const contour=new T.LineBasicMaterial({color:0x075f62});
  function ink(id:Board){
    let entry=inks.get(id);
    if(!entry){
      const axis=new T.Vector3();
      const material=new T.MeshStandardMaterial({color:0xc2ced9,roughness:.72,side:T.DoubleSide});
      // Use the actual triangles, including slots and cutouts. Keep the reverse and edges neutral.
      material.onBeforeCompile=shader=>{
        shader.uniforms.installAxis={value:axis};
        shader.fragmentShader="uniform vec3 installAxis;\n"+shader.fragmentShader.replace(
          "#include <normal_fragment_maps>",
          "#include <normal_fragment_maps>\nif(dot(normal,mat3(viewMatrix)*installAxis) > .995) { diffuseColor.rgb=vec3(.025,.50,.45); totalEmissiveRadiance+=vec3(.005,.11,.10); }");
      };
      entry={axis,material};inks.set(id,entry);
    }
    return entry;
  }
  function draw(base:T.Group,s:Spec,v:BoardFace,paint:()=>void,moving?:T.Group){
    const edited=new Map<T.Mesh|T.Line,T.Material|T.Material[]>();
    try{
      base.traverseVisible(o=>{
        if(o instanceof T.Mesh){
          const id=skin(o,s);
          if(id&&matches(v.board,id)){
            const active=ink(id);
            active.axis.copy(normal(o,id,s)).multiplyScalar(v.inside?-1:1);
            edited.set(o,o.material);o.material=active.material;
          }else if(!id||cutaway(v)){
            edited.set(o,o.material);o.material=ghost;
          }
        }else if(o instanceof T.Line&&o.parent instanceof T.Mesh&&edited.has(o.parent)){
          edited.set(o,o.material);o.material=o.parent.material===ghost?trace:contour;
        }
      });
      if(moving){
        moving.traverseVisible(o=>{
          if(o instanceof T.Mesh&&edited.has(o))o.material=trial;
          if(o instanceof T.Line&&edited.has(o))o.material=contour;
        });
      }
      paint();
    }finally{edited.forEach((m,o)=>{o.material=m;});}
  }
  const partInk=new T.MeshStandardMaterial({color:0x229f98,emissive:0x042c29,roughness:.64,side:T.DoubleSide});
  const tint=new T.MeshStandardMaterial({color:0xb3c6d6,side:T.DoubleSide,roughness:.72});
  function host(group:T.Group,side:string|undefined,paint:()=>void){
    const edited=new Map<T.Mesh|T.Line,T.Material|T.Material[]>();
    try{
      for(const child of group.children){
        const active=!side||child.userData.windowFace?.name===side;
        child.traverseVisible(o=>{
          if(o instanceof T.Mesh||o instanceof T.Line){
            edited.set(o,o.material);
            o.material=o instanceof T.Mesh?(active?partInk:tint):active?contour:trace;
          }
        });
      }
      paint();
    }finally{edited.forEach((m,o)=>{o.material=m;});}
  }
  return {draw,host,dispose(){partInk.dispose();tint.dispose();inks.forEach(v=>v.material.dispose());ghost.dispose();trace.dispose();contour.dispose();trial.dispose();}};
}

// In cutaway view the near wall is translucent. Prefer the highlighted sheet
// only where a triangle was hit, keeping the rest of the cabinet selectable.
export function hitBoard(hits:T.Intersection[],ray:T.Ray,s:Spec,active:BoardFace){
  let nearest:BoardFace|undefined;
  for(const h of hits){
    if(!(h.object instanceof T.Mesh))continue;
    let node:T.Object3D|null=h.object;
    while(node?.visible)node=node.parent;
    if(node)continue;
    const face=pickBoard(h,ray,s);
    if(!face)continue;
    if(!cutaway(active)||matches(active.board,face.board))return face;
    nearest??=face;
  }
  return nearest;
}

// A base opening is empty space. Intersect the four actual wall coordinate
// systems, including the window cut-out, without adding a solid to the model.
export function windowAt(root:T.Group,ray:T.Ray,limit:number,apertureOnly=false){
  let result:string|undefined;
  for(const side of root.children){
    const face=side.userData.windowFace;
    if(!face||!side.visible)continue;
    const local=ray.clone().applyMatrix4(side.matrixWorld.clone().invert());
    if(local.direction.y<=0)continue;
    const at=local.at(-local.origin.y/local.direction.y,new T.Vector3());
    if(at.x<0||at.x>face.span||at.z<0||at.z>face.height)continue;
    if(apertureOnly&&(!(face.width>0&&face.opening>0)||Math.abs(at.x-face.span/2)>face.width/2||
       Math.abs(at.z-face.height/2)>face.opening/2))continue;
    const depth=ray.origin.distanceTo(side.localToWorld(at));
    if(depth<=limit){result=face.name;limit=depth;}
  }
  return result;
}
