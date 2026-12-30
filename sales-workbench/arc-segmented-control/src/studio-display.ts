import * as T from "three";
import {advance,closed,goalPose} from "./lock-motion";
import type {Component, Layer, SalesModel} from "./sales-scene";
import {colors,type Plan,type Site,type Zone,type Spot} from "./sales-studio";
import type {MobileMesh} from "./sales-mobile-mesh";

export type Source=SalesModel|MobileMesh;
const vector=()=>new T.Vector3();
const layers:Layer[]=["body","left","right","mount","inner","roof","base"];
const words=["箱体","左门板","右门板","安装板","内门","顶部组件","底座"];
const turn=(n:number)=>T.MathUtils.degToRad(n);
export const region=(c:Component):Zone|undefined=>!c.major?undefined:c.layer==="left"||c.layer==="right"?"door":
  c.layer==="body"||c.layer==="base"?c.layer:undefined;
function label(c:Component){
  if(c.major)return words[layers.indexOf(c.layer)];
  for(const word of ["门锁","锁杆","铰链","密封条","吊环","防雨顶","门限位器","底座","安装条","文件袋","灯支架"]){
    if(c.name.includes(word)||(word==="门锁"&&/大锁|小锁|MS\d+/i.test(c.name)))return word;
  }
  return "附件";
}
type Leaf={x:number;y:number;angle:number;radius:number;start:number};
const sweepCache=new WeakMap<Source,{leaves:Leaf[];reach:number}>();
export function envelope(source:Source){
  const saved=sweepCache.get(source);if(saved)return saved;
  const leaves:Leaf[]=[];
  if("motion" in source){
    const [w]=source.size;
    for(const i of [1,2]){
      const [x,y,a]=source.motion[i];
      if(a)leaves.push({x,y,angle:turn(a),radius:(source.door===2?w/2:w)-2.5-(i===1?x:w-x),start:i===1?0:Math.PI});
    }
  }else source.sample(closed,0,()=>{
    const goal=goalPose(source.spec,true,false);
    for(const [pivot,c] of source.roots){
      if(!c.major||(c.layer!=="left"&&c.layer!=="right"))continue;
      const {x,y}=pivot.getWorldPosition(vector()),b=new T.Box3().setFromObject(pivot);
      const left=c.layer==="left";
      const angle=turn(left?-goal.left:goal.right);
      const radius=left?b.max.x-x:x-b.min.x;
      if(Number.isFinite(radius)&&radius>0&&angle)leaves.push({x,y,angle,radius,start:left?0:Math.PI});
    }
  });
  const reach=leaves.length?Math.ceil(Math.max(...leaves.map(l=>l.radius*Math.sin(Math.min(Math.PI/2,Math.abs(l.angle)))-l.y))):0;
  const info={leaves,reach};sweepCache.set(source,info);return info;
}
export function spaceReport(source:Source,site:Site){
  const {reach,leaves}=envelope(source);
  const height="size" in source?source.size[1]:source.bounds.max.z-source.bounds.min.z;
  const room=Number(site.clearance),aisle=Number(site.aisle);
  const left=reach&&room>0?Math.floor(room-reach):null;
  const note=left===null?"现场净空待确认":left<0?"预计不足 "+-left+" mm":"余量 "+left+" mm"+
    (aisle>0?(left<aisle?" · 小于预留通道":" · 满足所填预留"):" · 通道待确认");
  return {reach,note,short:left!==null&&(left<0||aisle>0&&left<aisle),height:Math.ceil(height),
    degrees:leaves.map(l=>Math.round(Math.abs(T.MathUtils.radToDeg(l.angle))))};
}
function brush(){
  const a=new Uint8Array(256*4);
  for(let i=0;i<256;i++)a.set([233+Math.sin(i*8)*11,235+Math.sin(i*8)*11,238+Math.sin(i*8)*11,255],4*i);
  const texture=new T.DataTexture(a,1,256);
  texture.wrapT=T.RepeatWrapping;texture.repeat.y=4;texture.needsUpdate=true;
  return texture;
}
type Slot={source?:T.Mesh|T.Line;index:number;c:Component;target:T.Mesh|T.Line;mat:T.Material[]};
type Finish={material:T.MeshStandardMaterial;zone:Zone;original:T.Color};
export function display(source:Source,stage:T.Scene){
  const objects=new T.Group(),slots:Slot[]=[],glazes:Finish[]=[];
  const glass=new Set<T.Material>(),owned=new Set<T.Material>(),buffers:T.BufferGeometry[]=[];
  const meshes:T.Mesh[]=[],labels=new Map<T.Object3D,Slot>();
  const borrowed="sample" in source,free=borrowed?source.retain():undefined;
  const brushMap=brush();
  const materials=new Map<T.Material,Map<string,T.Material>>();
  const frozenColor=[0xb8cbd2,0x627782,0x282b2e,0xb79248];
  let box=new T.Box3(),previous="";
  function add(g:T.BufferGeometry,c:Component,raw:T.Material|T.Material[],origin?:T.Mesh|T.Line,index=0){
    const line=origin instanceof T.Line;
    const zone=region(c);
    const mats=(Array.isArray(raw)?raw:[raw]).map(m=>{
      const key=c.layer+"-"+zone+"-"+line+"-"+c.name;
      const saved=materials.get(m)??new Map<string,T.Material>();materials.set(m,saved);
      if(saved.has(key))return saved.get(key)!;
      const clone=m.clone();saved.set(key,clone);owned.add(clone);
      if(clone instanceof T.MeshStandardMaterial){
        clone.emissive.set(0);clone.emissiveIntensity=1;
        if(zone&&(clone.color.g>.16||zone==="base")){
          glazes.push({material:clone,zone,original:clone.color.clone()});
        }
      }
      if(zone&&zone!=="base"&&!line){
        clone.opacity=1;clone.transparent=false;clone.depthWrite=true;glass.add(clone);
      }
      return clone;
    });
    const material=Array.isArray(raw)?mats:mats[0];
    const target=line?new T.LineSegments(g,material):new T.Mesh(g,material);
    target.matrixAutoUpdate=false;
    const slot={target,source:origin,index,c,mat:mats};
    if(target instanceof T.Mesh){meshes.push(target);labels.set(target,slot);}
    objects.add(target);slots.push(slot);
    if(!g.boundingBox)g.computeBoundingBox();
  }
  if(borrowed){
    function walk(node:T.Object3D,c:Component,model:SalesModel){
      if(!node.visible)return;
      const parent=model.roots.get(node)??c;
      if(node instanceof T.Mesh||node instanceof T.Line)add(node.geometry,parent,node.material,node);
      for(const child of node.children)walk(child,parent,model);
    }
    source.sample(closed,0,()=>walk(source.base,source.roots.get(source.base)!,source));
  }else{
    for(const [i,tone,data,indices] of source.parts){
      const g=new T.BufferGeometry();buffers.push(g);
      g.setAttribute("position",new T.Float32BufferAttribute(data,3));
      g.setIndex(indices);g.computeVertexNormals();
      const mat=new T.MeshStandardMaterial({color:frozenColor[tone],side:T.DoubleSide,flatShading:true});
      add(g,{layer:layers[i],name:words[i],major:!tone},mat,undefined,i);
      mat.dispose();
    }
  }
  stage.add(objects);
  const end=borrowed?goalPose(source.spec,true,false):closed;
  const matrix=new T.Matrix4(),tmp=new T.Box3();
  function transform(open:number,spread:number){
    if(previous===open+"/"+spread)return;
    previous=open+"/"+spread;
    const sync=()=>{
      box.makeEmpty();
      for(const slot of slots){
        const {target,source:node,index}=slot;
        if(node)target.matrix.copy(node.matrixWorld);
        else if(!borrowed){
          const [x,y,a,dx,dy,dz]=source.motion[index];
          target.matrix.makeTranslation(x+dx*spread,y+dy*spread,dz*spread)
            .multiply(matrix.makeRotationZ(turn(a)*open)).multiply(matrix.makeTranslation(-x,-y,0));
        }
        target.matrixWorldNeedsUpdate=true;
        if(target.geometry.boundingBox)box.union(tmp.copy(target.geometry.boundingBox).applyMatrix4(target.matrix));
      }
      objects.updateMatrixWorld(true);
    };
    if(borrowed){
      const pose=open<=0?closed:open>=1?end:advance(closed,end,open*1210).at(-1)??closed;
      source.sample(pose,spread,sync);
    }else sync();
  }
  transform(0,0);
  const closedBox=box.clone();
  const ray=new T.Raycaster();
  function hit(x:number,y:number,camera:T.Camera){
    ray.setFromCamera(new T.Vector2(x,y),camera);
    const nearest=ray.intersectObjects(meshes,false).find(h=>{
      const s=labels.get(h.object)!;
      return !s.mat.some(m=>glass.has(m)&&m.opacity<.55);
    });
    if(!nearest)return;
    const item=labels.get(nearest.object)!;
    return {node:slots.indexOf(item),xyz:nearest.object.worldToLocal(nearest.point).toArray(),label:label(item.c)};
  }
  const tint=new T.Color();
  let lastColor="";
  function finish(plan:Plan,compare:Plan|undefined,clear:number,focus:string){
    const visual=JSON.stringify([plan.paint,plan.spec,compare?.paint,compare?.spec,focus]);
    if(lastColor!==visual){
      lastColor=visual;
      const stainless=/SUS|stainless/.test(plan.spec.metal);
      for(const {zone,material:m,original} of glazes){
        const code=plan.paint[zone],rgb=colors[code]||(/^#[0-9a-f]{6}$/i.test(code)?code:"");
        m.color.copy(rgb?tint.set(rgb):original);
        const hairline=code==="拉丝本色"||(stainless&&!code);
        m.metalness=hairline?.72:.16;
        m.roughness=hairline?.34:/橘纹|桔纹/.test(plan.spec.finish)?.64:.46;
        const map=hairline?brushMap:null;
        if(map!==m.roughnessMap){m.roughnessMap=map;m.needsUpdate=true;}
      }
      for(const {c,mat} of slots){
        const zone=region(c),a=plan.spec,b=compare?.spec;
        const different=compare&&b&&(
          (zone&&(compare.paint[zone]!==plan.paint[zone]||a.metal!==b.metal||a.thickness!==b.thickness||a.finish!==b.finish))||
          (zone==="door"&&a.door!==b.door)||(zone==="body"&&(a.height!==b.height||a.width!==b.width||a.depth!==b.depth))||
          ((/锁|门控/.test(c.name)||c.layer==="left"&&!c.major||c.layer==="right"&&!c.major)&&a.lock!==b.lock&&/锁|MS\d+|门控/.test(c.name))||
          (c.layer==="inner"&&(JSON.stringify(a.inner)!==JSON.stringify(b.inner)||!!a.picks.find(p=>/内门板/.test(p.name))!==!!b.picks.find(p=>/内门板/.test(p.name))))||
          (!c.major&&a.picks.some(p=>p.name===c.name&&!b.picks.some(o=>o.id===p.id&&o.perUnit===p.perUnit))));
        const lit=focus==="内部"?(c.layer==="mount"||c.layer==="inner"):
          focus==="附件"?!c.major:focus==="安装"?(c.layer==="base"||/挂件|挂板/.test(c.name)):false;
        for(const m of mat)if(m instanceof T.MeshStandardMaterial)m.emissive.set(different?0x05877d:lit?0x14564e:0);
      }
    }
    for(const m of glass){
      const transparent=clear>.01;
      if(m.transparent!==transparent){m.transparent=transparent;m.depthWrite=!transparent;m.needsUpdate=true;}
      m.opacity=1-.82*clear;
    }
  }
  function point(pin:Spot){
    const node=slots[pin.node];
    if(node&&label(node.c)===pin.label)return vector().fromArray(pin.xyz).applyMatrix4(node.target.matrixWorld);
  }
  function dispose(){
    stage.remove(objects);owned.forEach(m=>m.dispose());buffers.forEach(b=>b.dispose());brushMap.dispose();free?.();
  }
  return {box,closedBox,transform,finish,point,hit,dispose};
}
