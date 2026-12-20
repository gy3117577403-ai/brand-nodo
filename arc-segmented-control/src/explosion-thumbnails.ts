import * as T from "three";
import type {AssemblyTree,Unit} from "./explosion-tree";
import type {Surface} from "./explosion-scene";

// One scissored pass on the existing WebGL context. Each icon uses installed
// matrices, never the live explosion transforms, and owns no model buffers.
export function thumbnailPainter(renderer:T.WebGLRenderer,tree:AssemblyTree,
    material:(s:Surface,kind:"shell"|"item",opacity:number)=>T.Material){
  const scene=new T.Scene(),assembly=new T.Group();
  const camera=new T.OrthographicCamera(-1,1,1,-1,.1,80000);
  camera.up.set(0,0,1);
  const key=new T.DirectionalLight(0xfffaf1,2.2);
  key.position.set(-4,-6,8);
  scene.add(assembly,key,new T.HemisphereLight(0xf5faff,0xafc0d2,1.55));
  const cache=new Map<string,HTMLCanvasElement>();
  const byAncestor=new Map<Unit,{surface:Surface;item:boolean}[]>();
  for(const n of tree.order){
    if(!n.surfaces.length)continue;
    const items=n.surfaces.map(surface=>({surface,item:!!n.line}));
    for(let p:Unit|undefined=n;p;p=p.parent){
      const all=byAncestor.get(p)??[];
      all.push(...items);byAncestor.set(p,all);
    }
  }
  function paint(node:Unit,size:number){
    const surfaces=byAncestor.get(node);
    if(!surfaces?.length)return;
    const box=new T.Box3(),temp=new T.Box3();
    assembly.clear();
    for(const {surface:s,item} of surfaces){
      const mat=material(s,item?"item":"shell",1);
      const obj=s.line?new T.LineSegments(s.geometry,mat):new T.Mesh(s.geometry,mat);
      obj.matrixAutoUpdate=false;obj.matrix.copy(s.matrix);
      assembly.add(obj);
      if(!s.geometry.boundingBox)s.geometry.computeBoundingBox();
      box.union(temp.copy(s.geometry.boundingBox!).applyMatrix4(s.matrix));
    }
    if(box.isEmpty())return;
    const center=box.getCenter(new T.Vector3()),m=node.line?.mount;
    const dir=new T.Vector3(m?.hand==="left"?-.54:.54,node.line?.key.startsWith("foam/")?1:-1,.38).normalize();
    camera.position.copy(center).addScaledVector(dir,35000);camera.lookAt(center);camera.updateMatrixWorld();
    const dim=box.applyMatrix4(camera.matrixWorldInverse).getSize(new T.Vector3());
    camera.right=camera.top=Math.max(dim.x,dim.y,1)*.54;camera.left=camera.bottom=-camera.top;
    camera.updateProjectionMatrix();
    renderer.render(scene,camera);
    const icon=document.createElement("canvas");
    icon.width=icon.height=96;
    icon.getContext("2d")!.drawImage(renderer.domElement,0,renderer.domElement.height-size,size,size,0,0,96,96);
    cache.set(node.id,icon);
    return icon;
  }
  return (targets:HTMLCanvasElement[])=>{
    const ratio=renderer.getPixelRatio(),canvas=renderer.domElement;
    const side=Math.floor(Math.min(106,canvas.width,canvas.height)/ratio);
    if(side<4)return false;
    const rect=renderer.getViewport(new T.Vector4()),clip=renderer.getScissor(new T.Vector4()),test=renderer.getScissorTest();
    let changed=false;
    try{
      for(const target of targets){
        const n=tree.nodes.get(target.dataset.thumb!);
        if(!n||!byAncestor.has(n))continue;
        let icon=cache.get(n.id);
        if(!icon){
          if(!changed){
            renderer.setScissorTest(true);renderer.setScissor(0,0,side,side);renderer.setViewport(0,0,side,side);
            changed=true;
          }
          icon=paint(n,Math.round(side*ratio));
        }
        if(icon)target.getContext("2d")!.drawImage(icon,0,0);
      }
    }finally{
      if(changed){
        renderer.setViewport(rect);renderer.setScissor(clip);renderer.setScissorTest(test);
        assembly.clear();
      }
    }
    return changed;
  };
}
