import * as T from "three";
import type {Frame,HostOffer} from "./mount-parents";

export type FaceHit={id:string;at?:[number,number]};
export type FacePick={target:string;targets?:string[];source:HostOffer;point:boolean;pick:(id:string,at?:[number,number])=>void};
const v=(a:number[])=>new T.Vector3().fromArray(a);
export function pickParent(tool:FacePick,root:T.Group,ray:T.Raycaster,frame?:Frame):FaceHit|undefined{
  const hit=ray.intersectObject(root,true).find(h=>h.object instanceof T.Mesh&&h.object.visible);
  if(!hit)return;
  const {source}=tool;
  const coords=(point:T.Vector3,f:Pick<Frame,"u"|"v"|"width"|"height">):[number,number]=>
    [T.MathUtils.clamp(point.dot(v(f.u))/f.width,0,1),T.MathUtils.clamp(point.dot(v(f.v))/f.height,0,1)];
  if(source.kind==="weld"||source.kind==="base"){
    let obj:T.Object3D|null=hit.object,window:string|undefined;
    while(obj&&obj!==root){window??=obj.userData.windowFace?.name;obj=obj.parent;}
    const id=window??"roof";
    if(!frame||!root.parent)return;
    const delta=root.parent.worldToLocal(hit.point.clone()).sub(v(frame.origin));
    if(source.kind==="weld"&&Math.abs(delta.dot(v(frame.n)))>.0001)return;
    return {id,at:Math.abs(delta.dot(v(frame.n)))<=.0001?coords(delta,frame):undefined};
  }
  if(hit.faceIndex==null||hit.object.userData.faceStart==null)return;
  const i=hit.object.userData.faceStart+hit.faceIndex;
  const f=source.faces.find(x=>x.triangles?.includes(i));
  if(f?.origin&&f.width&&f.height&&f.u&&f.v)
    return {id:f.id,at:coords(hit.object.worldToLocal(hit.point.clone()).sub(v(f.origin)),{u:f.u,v:f.v,width:f.width,height:f.height})};
}

// Draw only the datum axes and the limits used for edge measurements. Never
// fill the rectangular bounds over holes or over an irregular parent face.
export function frameOverlay(){
  const layer=new T.Scene(),group=new T.Group();
  layer.add(group);
  const mat=new T.LineDashedMaterial({color:0x00826a,dashSize:5,gapSize:3,depthTest:false});
  const outline=new T.Line(new T.BufferGeometry(),mat);
  const axes=[0x00826a,0xb57a16,0x3c63d2].map(color=>new T.ArrowHelper(new T.Vector3(1,0,0),new T.Vector3(),20,color));
  group.add(outline,...axes);group.matrixAutoUpdate=false;
  let last:Frame|undefined;
  function draw(renderer:T.WebGLRenderer,camera:T.Camera,space:T.Object3D,frame:Frame){
    if(last!==frame){
      const {width:w,height:h,point:p}=frame,start=v(frame.origin),u=v(frame.u),a=v(frame.v);
      const offset=(x:number,y:number)=>start.clone().addScaledVector(u,w*x).addScaledVector(a,h*y);
      outline.geometry.setFromPoints([start,offset(1,0),offset(1,1),offset(0,1),start]);
      outline.geometry.computeBoundingSphere();outline.computeLineDistances();
      axes.forEach((arrow,i)=>{
        arrow.position.copy(offset(p?.[0]??.5,p?.[1]??.5));
        arrow.setDirection([u,a,v(frame.n)][i]);arrow.setLength(Math.min(w,h)*.15);
      });
      last=frame;
    }
    group.matrix.copy(space.matrixWorld);group.matrixWorldNeedsUpdate=true;
    const clear=renderer.autoClear;
    renderer.autoClear=false;renderer.clearDepth();renderer.render(layer,camera);renderer.autoClear=clear;
  }
  return {draw,dispose(){outline.geometry.dispose();mat.dispose();axes.forEach(a=>a.dispose());}};
}
