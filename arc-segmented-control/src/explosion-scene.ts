import * as T from "three";
import type {Hand,MeshData,Mount,Spec} from "./fitting-layout";
import type {Doors} from "./fitting-geometry";

export type Parent = Hand | "body";
export type Piece = {
  object:T.Group; mesh:MeshData; shape:string;
  rest?:T.Matrix4; moving?:Map<T.Object3D,T.Matrix4>;
  model?:{id:string;version:number|null;code:string};
};
export type Surface = {geometry:T.BufferGeometry;matrix:T.Matrix4;line:boolean;color:T.Color;part?:string;
  feature?:string;catalogPart?:string;name?:string};
export type Instance = {
  key:string; id:string; parent:Parent; world:T.Matrix4; surfaces:Surface[];
  model?:Piece["model"]; locationOnly?:boolean;
};
export type AssemblyReading = {instances:Instance[]; shell:Record<Parent,Surface[]>;cad:boolean;
  hinges?:Partial<Record<Hand,{pivot:T.Vector3;angle:number}>>};
export type AssemblySource = {current:{
  read:()=>AssemblyReading|undefined;
  explode:import("./explosion-viewer").Connect;
}|null};

const matrix=(o:T.Object3D)=>new T.Matrix4().compose(o.position,o.quaternion,o.scale);

// Cache the installed pose before display-only motion (opening doors, sliding rods,
// separating plates). Read ordinary objects live so a moved part stays observable.
export function rememberPiece(piece:Piece,m:Mount,split=false) {
  if(!piece.model)piece.model={id:m.material.id,version:m.material.version,code:m.material.modelCode};
  piece.rest=m.direction||m.inner||split&&(m.fix||m.outfit)?matrix(piece.object):undefined;
  if(!piece.moving && (m.profile==="lock"||m.inner||m.outfit)){
    const moving=piece.moving=new Map<T.Object3D,T.Matrix4>();
    piece.object.traverse(o=>{if(o!==piece.object)moving.set(o,matrix(o));});
  }
}

export function doorOrigin(spec:Spec,hand:Hand,width:number){
  return new T.Vector3(hand==="left"?2.5:spec.width-2.5-width,0,3);
}

// Snapshot transforms, never reparent the editor's objects or dispose its geometry.
// Instance identity comes from the mounted scene, not from the expected BOM.
export function readAssembly(base:T.Group,doors:Doors,pieces:Map<string,Piece>,cad:boolean,exclude:(T.Object3D|undefined)[]=[]):AssemblyReading {
  const shell:AssemblyReading["shell"]={body:[],left:[],right:[]},instances:Instance[]=[];
  const roots=new Map(Array.from(pieces,([id,p])=>[p.object as T.Object3D,{id,p}]));
  const used=new Set<string>();
  function visit(o:T.Object3D,parent:Parent,frame:T.Matrix4,current?:Instance,moving?:Piece["moving"],section?:string){
    if(exclude.includes(o)||o.name==="center-line"||o.name==="returns"&&o.userData.cad)return;
    const part=roots.get(o),hint=o.userData.pick;
    const trial=hint==="l0"?"diagram":/^v\d+$/.test(hint)?"panel/"+hint:o.name==="foam"?(o.userData.foamKey==="lap"?"foam-lap":"foam/"+parent):undefined;
    // Only structural identities supplied by the modeller can split a mesh group.
    // Edges inherit the carrier of their mesh. A lock keeper may be on the other door.
    if(o.userData.surface==="mount")section="mount";
    else if(/^b\d+$/.test(hint)||hint==="keeper")section=hint;
    else if(o.userData.joint)section="roller/"+o.userData.item;
    else if(o.userData.weldment)section="weldment/"+o.userData.weldment;
    else if(o.userData.support)section="support/"+o.userData.support;
    else if(o.userData.entry!=null&&["seal","cover","fix"].includes(o.name))section="entry/"+o.userData.entry+"/"+o.name;
    // The axis and door-side roller carry the hinge's pick ID. Neither is
    // another purchased hinge. Keep them with their respective carriers.
    const helper=o.name==="hinge-axis"||o.userData.joint;
    const id=part?.id??trial??(!current&&!helper&&typeof o.userData.item==="string"?o.userData.item:undefined);
    const world=frame.clone().multiply(part?.p.rest??moving?.get(o)??matrix(o));
    if(id&&!current){
      const related=trial&&instances.find(i=>i.id===trial&&i.parent===parent);
      if(related)current=related;
      else{
        const key=used.has(id)?id+"#"+instances.length:id;
        current={key,id,parent,world,surfaces:[],model:part?.p.model,locationOnly:!!trial};
        instances.push(current);used.add(key);
      }
      moving=part?.p.moving;
    }
    if(o instanceof T.Mesh||o instanceof T.LineSegments){
      const mat=Array.isArray(o.material)?o.material[0]:o.material;
      if(o.geometry.getAttribute("position")?.count && (o.geometry.index?.count??3)>=3){
        const panel=parent==="body"?undefined:doors[parent]?.userData;
        const feature=o===panel?.sketch?"door-cut":o===panel?.sheet?(panel.archived?"door-cad":"door"):o.userData.feature;
        (current?.surfaces??shell[parent]).push({matrix:world,geometry:o.geometry,line:o instanceof T.LineSegments,part:section,
          feature,catalogPart:o.userData.catalogPart,name:o.name,
          color:o.userData.color?new T.Color(o.userData.color):mat?.color?.clone()??new T.Color(0x9aaebb)});
      }
    }
    for(const c of o.children)visit(c,parent,world,current,moving,section);
  }
  const pivots=Object.values(doors).map(d=>d.parent);
  for(const o of base.children)if(!pivots.includes(o))visit(o,"body",new T.Matrix4());
  const hinges:AssemblyReading["hinges"]={};
  for(const hand of ["left","right"] as const){
    const d=doors[hand];if(!d?.parent||d.parent.parent!==base)continue;
    // Keep the actual hinge pivot translation, omit only the opening rotation.
    const frame=new T.Matrix4().makeTranslation(d.parent.position).multiply(matrix(d));
    hinges[hand]={pivot:d.parent.position.clone(),angle:d.parent.rotation.z};
    for(const o of d.children)if(o!==d.userData.sheet||!d.userData.sketch)visit(o,hand,frame);
  }
  return {shell,instances,cad,hinges};
}
