import * as T from "three";
import type {MeshData,Mount,Spec} from "./fitting-layout";
import {accessory,disposeTree,enclosure,locate} from "./fitting-geometry";
import {doorPanel,skin} from "./mount-faces";

export type Tray={root:HTMLDivElement|null;extras?:Record<string,Mount>};

// Render the closed sample at the current dimensions, independently of the
// interactive camera, animated doors, door handles and the user's draft.
export function paintBoards(renderer:T.WebGLRenderer,spec:Spec,tray:Tray,assets:Record<string,MeshData>){
  const tiles=Array.from(tray.root?.querySelectorAll<HTMLCanvasElement>("canvas[data-panel]:not([data-painted])")??[]);
  if(!tiles.length)return;
  const canvas=renderer.domElement,dpr=renderer.getPixelRatio();
  const side=Math.floor(Math.min(164,canvas.width,canvas.height)/dpr);
  if(side<4)return;
  const pixels=Math.round(side*dpr);
  const {base}=enclosure(spec,undefined,true);
  const assembly=new T.Group(),scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.1,80000);
  camera.up.set(0,0,1);
  const key=new T.DirectionalLight(0xfffaf4,1.68);
  key.position.set(-2,-4,6);
  const rim=new T.DirectionalLight(0xe8f6ff,.94);
  rim.position.set(4,3,1);
  scene.add(assembly,key,rim,new T.HemisphereLight(0xf6fbff,0xbacada,1.7));
  const fill=new T.MeshStandardMaterial({color:0x229d98,roughness:.56,side:T.DoubleSide});
  const body=new T.MeshStandardMaterial({color:0xc1d1de,roughness:.65,side:T.DoubleSide});
  const ghost=new T.MeshBasicMaterial({color:0xadbfcf,transparent:true,opacity:.092,depthWrite:false});
  const line=new T.LineBasicMaterial({color:0x225763,transparent:true,opacity:.85});
  const edge=new T.LineBasicMaterial({color:0x556f85,transparent:true,opacity:.62});
  const clip=renderer.getScissor(new T.Vector4()),rect=renderer.getViewport(new T.Vector4());
  const clipped=renderer.getScissorTest(),dirty=renderer.shadowMap.needsUpdate;
  const sources=new Map<string,T.Group>();
  base.updateMatrixWorld(true);
  const bounds=new T.Box3(new T.Vector3(),new T.Vector3(spec.width,spec.depth,spec.height));
  function add(o:T.Mesh,active:boolean,solid:boolean){
    const mesh=new T.Mesh(o.geometry,active?fill:solid?body:ghost);
    mesh.matrixAutoUpdate=false;
    mesh.matrix.copy(o.matrixWorld);
    assembly.add(mesh);
    for(const child of o.children)if(child instanceof T.LineSegments){
      const stroke=new T.LineSegments(child.geometry,active?line:edge);
      stroke.matrixAutoUpdate=false;
      stroke.matrix.copy(child.matrixWorld);
      assembly.add(stroke);
    }
  }
  try{
    renderer.setScissorTest(true);
    renderer.setScissor(0,0,side,side);
    renderer.setViewport(0,0,side,side);
    renderer.shadowMap.needsUpdate=false;
    for(const tile of tiles){
      const id=tile.dataset.panel!,m=tray.extras?.[id],box=bounds.clone();
      assembly.clear();
      let match=id==="all";
      const inner=id==="inner"||id==="mount";
      const kit=!!m?.outfit;
      base.traverseVisible(o=>{
        if(!(o instanceof T.Mesh))return;
        const board=skin(o,spec);
        if(!board||board==="mount"&&id!=="mount")return;
        const picked=id===board||id==="door"&&doorPanel(board);
        if(inner&&doorPanel(board))return;
        match||=picked;
        add(o,picked,!inner&&!picked&&id!=="back"&&!kit);
      });
      if(m&&assets[m.material.id]){
        const root=accessory(assets[m.material.id],m,spec);
        sources.set(id,root);
        locate(root,m,spec,false);root.updateMatrixWorld(true);
        root.traverseVisible(o=>{
          if(o instanceof T.Mesh&&(kit||o.userData.innerSheet)){
            add(o,true,false);
            box.expandByObject(o);match=true;
          }
        });
      }
      if(!match)continue;
      const sideWall=id==="right"||id==="left";
      const horizontal=id==="top"||id==="bottom";
      const dir=new T.Vector3((id==="left"?-1:1)*(sideWall?1.36:inner?.86:.67),
        id==="back"?1:-1,(id==="bottom"?-1:1)*(horizontal?1.15:m?.outfit?.kind==="base"?.32:.57)).normalize();
      const center=box.getCenter(new T.Vector3());
      camera.position.copy(center).addScaledVector(dir,30000);
      camera.lookAt(center);camera.updateMatrixWorld();
      const extent=box.applyMatrix4(camera.matrixWorldInverse).getSize(new T.Vector3());
      camera.right=camera.top=Math.max(extent.x,extent.y,1)*.535;
      camera.left=camera.bottom=-camera.top;camera.updateProjectionMatrix();
      renderer.render(scene,camera);
      const ctx=tile.getContext("2d");
      if(ctx){
        ctx.drawImage(canvas,0,canvas.height-pixels,pixels,pixels,0,0,tile.width,tile.height);
        tile.dataset.painted="yes";
      }
    }
  }finally{
    renderer.setViewport(rect);renderer.setScissor(clip);renderer.setScissorTest(clipped);
    renderer.shadowMap.needsUpdate=dirty;
    assembly.clear();disposeTree(base);
    sources.forEach(disposeTree);
    for(const material of [fill,body,ghost,line,edge])material.dispose();
  }
}
