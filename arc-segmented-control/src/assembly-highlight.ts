import * as T from "three";
import {opening} from "./fitting-panel";
import {controlId} from "./control-layout";
import {hasSheetFinish,sheetFinish} from "./sheet-finish";
import {panelSize, type Mount, type Spec} from "./fitting-layout";
import {kindOf,lockPattern} from "./lock-pattern";
import {isStructure,structureGroup} from "./assembly-structure";
import type {Doors} from "./fitting-geometry";

export type Inspection = {
  ruler?:import("./cabinet-measure").Ruler; measure?:()=>void;
  ids:string[]; parent?:string;parents?:string[];hover?:string; through:boolean; isolate:boolean; focus:number; minimized?:boolean;
  locate:()=>void;
};

// A render-only pass. The original parts (including current dynamic contacts) are
// restored before picking, generating sections, saving or disposing the cabinet.
export function selectionPass(){
  const tint=(color:number)=>new T.MeshStandardMaterial({color,emissive:color,emissiveIntensity:.29,
    metalness:.08,roughness:.63,side:T.DoubleSide});
  const parentInk=tint(0x36a7a3);
  const violet=tint(0x7338ef), lilac=tint(0xad81fc), hover=tint(0x9859ff);
  const selectedSheet=sheetFinish(tint(0x8855f4));
  const veil=new T.MeshBasicMaterial({color:0xa5b4c5,opacity:.105,transparent:true,depthWrite:false,side:T.DoubleSide});
  const glow=new T.MeshBasicMaterial({color:0x8b48ff,transparent:true,opacity:.22,depthWrite:false,depthFunc:T.GreaterDepth});
  const line=new T.LineBasicMaterial({color:0x492191,transparent:true,opacity:.76,depthWrite:false});
  const alertLine=new T.LineBasicMaterial({color:0x7836e6,transparent:true,opacity:.8,depthTest:false,depthWrite:false});
  const cut=new T.LineBasicMaterial({color:0xf1ddff,depthTest:false,depthWrite:false,transparent:true});
  const over=new T.Group();
  const outlines=new Map<T.BufferGeometry,T.EdgesGeometry>();
  const loops=new Map<string,T.BufferGeometry>();
  const active=new Map<T.Object3D,T.Material>();
  const bounds=new T.Box3();
  function collect(state:Inspection,base:T.Group,mounts:Mount[],pieces:Map<string,{object:T.Group}>,paths:T.Mesh[],warning:(id:string)=>boolean){
    bounds.makeEmpty();
    active.clear();
    const locks=mounts.filter(m=>state.ids.includes(m.id)&&kindOf(m)==="MS821");
    const add=(root:T.Object3D,solid:T.Material,main:boolean)=>{
      if(main)bounds.expandByObject(root);
      root.traverse(o=>active.set(o,solid));
    };
    for(const m of mounts){
      const root=pieces.get(m.id)?.object;
      if(!root)continue;
      if(state.parent===m.id||state.parents?.includes(m.id)){add(root,parentInk,true);continue;}
      if(m.outfit&&(m.outfit.kind==="weld"||m.outfit.kind==="base")){
        const prefix="member/"+m.id+"/";
        if(state.ids.some(id=>id.startsWith(prefix)))root.traverse(o=>{
          const role=o.userData.weldment??o.userData.support;
          if(role&&state.ids.includes(prefix+role))add(o,violet,true);
          if(o.userData.roofLid&&state.ids.includes(prefix+"lid"))add(o,violet,true);
        });
      }
      const main=state.ids.includes(m.id);
      const linked=m.direction&&!state.isolate&&locks.some(l=>l.hand===m.hand);
      if(main||linked||!state.isolate&&m.material.id===state.hover) {
        const risk=m.issue||m.collision||m.rod?.overLimit||m.outfit?.warning||warning(m.id);
        if(main&&state.ruler?.supports){
          root.traverse(o=>{if(o.userData.support)add(o,risk?line:violet,true);});
        }else add(root,risk?line:main?violet:linked?lilac:hover,main);
      }
    }
    for(const o of paths){
      const key="foam-"+o.userData.foamKey;
      const active=state.ids.includes("foam")||state.ids.includes(key);
      if(active||!state.isolate&&(state.hover==="foam"||state.hover===key))add(o,active?violet:hover,active);
    }
    const guide=(id:string)=>id==="stay-guide"||id==="stay-guide/bottom";
    const panel=state.ids.find(id=>id==="diagram"||id==="entry"||id.startsWith("guide/")||id.startsWith("panel/v")||id.startsWith("control/")||id.startsWith("lift-kit/")||guide(id));
    const structure=state.ids.find(isStructure);
    if(structure||panel||!state.isolate&&state.hover)base.traverseVisible(o=>{
      if(panel==="entry"&&o.userData.entry!=null)add(o,violet,true);
      if(o.userData.matchPart&&state.ids.includes(o.userData.matchPart))add(o,violet,true);
      const target=o.userData.assembly;
      if(target){
        const group=structureGroup(target);
        const main=structure===group||structure===target||state.ids.includes(target);
        if(main||!state.isolate&&state.hover===group)add(o,main?violet:hover,main);
        return;
      }
      const item=o.userData.item;
      if(guide(item)&&(state.ids.includes(item)||!state.isolate&&state.hover===item)){
        const picked=state.ids.includes(item);
        add(o,picked?violet:hover,picked);return;
      }
      const c=o.userData.control;
      if(c){
        const id=controlId(c),picked=state.ids.includes(id);
        if(picked||!state.isolate&&state.hover===id)add(o,picked?violet:hover,picked);
        return;
      }
      const key=o.userData.pick;
      if(!key)return;
      const id=key==="l0"?"diagram":"panel/"+key;
      if(id===panel||!state.isolate&&state.hover===id)add(o,id===panel?violet:hover,id===panel);
    });
    return bounds;
  }
  function draw(renderer:T.WebGLRenderer,scene:T.Scene,camera:T.Camera,base:T.Group,doors:Doors,spec:Spec,mounts:Mount[],state:Inspection){
    const restore=new Map<T.Mesh,T.Mesh["material"]>(), hidden:T.Object3D[]=[];
    const used=new Set<T.BufferGeometry>(),holes=new Set<string>();
    const overlay=(o:T.Object3D,source:T.Object3D,order:number)=>{
      o.matrixAutoUpdate=false;o.matrix.copy(source.matrixWorld);o.renderOrder=order;
      o.raycast=()=>{};over.add(o);
    };
    // Never isolate a missing mesh. The user must still see the cabinet.
    const isolate=state.isolate&&!bounds.isEmpty(), through=state.through&&!isolate;
    base.traverseVisible(o=>{
      const selected=active.get(o);
      if(!selected&&(isolate||through)&&active.size){
        if(o instanceof T.Line||isolate&&o instanceof T.Mesh){hidden.push(o);o.visible=false;}
        else if(o instanceof T.Mesh){restore.set(o,o.material);o.material=veil;}
      }
      if(!selected||!(o instanceof T.Mesh))return;
      // Keep the original slot and chrome ring legible inside a highlighted lock.
      if(o.userData.lockInsert&&selected!==line)return;
      if(selected!==line){restore.set(o,o.material);o.material=selected===violet&&hasSheetFinish(o)?selectedSheet:selected;}
      // Keep a silhouette for parts behind opaque doors, and the risk colour for contacts.
      if(!isolate&&!through)overlay(new T.Mesh(o.geometry,glow),o,10);
      if(selected===line||selected===violet){
        if(!outlines.has(o.geometry))outlines.set(o.geometry,new T.EdgesGeometry(o.geometry,42));
        used.add(o.geometry);
        overlay(new T.LineSegments(outlines.get(o.geometry),selected===line?alertLine:line),o,11);
      }
    });
    for(const m of mounts){
      const leaf=doors[m.hand];
      if(!leaf||!state.ids.includes(m.id)||!kindOf(m))continue;
      for(const h of lockPattern(m,spec)){
        const key=JSON.stringify([h,spec.width,m.hand]);
        holes.add(key);
        if(!loops.has(key)){
          const {width}=panelSize(spec);
          const points=opening(h).getPoints(24).map(p=>new T.Vector3(m.hand==="right"?width-p.x:p.x,0,p.y));
          loops.set(key,new T.BufferGeometry().setFromPoints(points));
        }
        overlay(new T.LineLoop(loops.get(key),cut),leaf,12);
      }
    }
    for(const [source,g] of outlines)if(!used.has(source)){g.dispose();outlines.delete(source);}
    for(const [key,g] of loops)if(!holes.has(key)){g.dispose();loops.delete(key);}
    scene.add(over);
    try {renderer.render(scene,camera);}
    finally{
      scene.remove(over);over.clear();
      restore.forEach((mat,o)=>{o.material=mat;});
      for(const o of hidden)o.visible=true;
    }
  }
  return {collect,draw,dispose(){parentInk.dispose();
    for(const m of [violet,selectedSheet,lilac,hover,veil,line,alertLine,glow,cut,...outlines.values(),...loops.values()])m.dispose();
  }};
}
