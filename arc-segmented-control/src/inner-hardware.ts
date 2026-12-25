import * as T from "three";
import profile from "./ae-linkage.json" with {type:"json"};
import {inner,innerKitId,type InnerPart} from "./inner-door-layout";
import {initialRule,type MeshData,type Mount,type Spec} from "./fitting-layout";
import {accessory,foamGeometry,locate} from "./fitting-geometry";
import {fixture,rodFixture} from "./assembly-layout";
import {structureSlot} from "./assembly-structure";
import {roller} from "./hinge-geometry";
import {braces,doorStrips} from "./panel-geometry";
import {defaults} from "./panel-layout";
import {lockRails} from "./door-brace";
import {lifterModel} from "./ts015-model";
import {drive} from "./lock-rig";
import {defaultMotion} from "./lock-motion";

// Only the inner leaf's own hardware unlocks before its swing. An outer-door
// motion must not drive an inner spindle or carry its fixed guides along.
const releases=new WeakMap<T.Group,((fraction:number)=>void)[]>();
export function releaseInner(root:T.Group,fraction:number){
  for(const apply of releases.get(root)??[])apply(fraction);
}

// Hardware is expressed in the same X (right), Y (depth), Z (up) frame as the outer leaf.
// Knuckles stay on post 03. Only the tube and door-carried bodies follow the rotating leaf.
export function innerHardware(root:T.Group,m:Mount,p:InnerPart,spec:Spec,assets:Record<string,MeshData>){
  const leaf=p.kind==="leaf",left=p.hand==="left",t=p.gauge;
  const [w,h]=p.size,axis=p.axis??inner.defaults.axis,pivot=p.pivot??inner.defaults.pivot;
  const s:Spec={...spec,model:"AE-101",hinge:p.hand,width:w+profile.sizing.leafTrim,
    height:h+profile.sizing.heightTrim,gauge:t,hingeAxis:spec.hingeAxis??profile.hingeAxis};
  const layer=new T.Group(),kits=p.equipment??[];
  const actuators:((fraction:number)=>void)[]=[];
  if(leaf&&p.joint)releases.set(root,actuators);
  layer.name=leaf?"inner-leaf-hardware":"inner-fixed-hardware";
  root.add(layer);
  const tag=(g:T.Object3D,k:string,i:number)=>{
    const id=structureSlot(innerKitId(k),i);
    g.traverse(o=>{o.userData.assembly=id;delete o.userData.item;delete o.userData.pick;});
  };
  const stock=(geometry:T.BufferGeometry,color:string)=>{
    const obj=new T.Mesh(geometry,new T.MeshStandardMaterial({color,metalness:.25,roughness:.55}));
    obj.castShadow=obj.receiveShadow=true;
    return obj;
  };
  const pair=new T.Group();
  if(leaf&&kits.some(k=>k.kind==="brace")){
    const lock=kits.find(k=>k.kind==="lock");
    braces(pair,s,{...defaults,brace:lockRails(false,lock?.code==="30104000002"?"MS821":"MS813")!});
  }
  const rails=[...pair.children];
  for(const kit of kits){
    const k=kit.kind;
    if(leaf===(k==="hinge"||k==="pin"))continue;
    const material=m.innerAssets?.find(r=>r.code===kit.code),mesh=material&&assets[material.id];
    for(const [i,[u,z]] of kit.points.entries()){
      const x=leaf?u:(left?1:-1)*(inner.edge+axis-(left?p.bounds[0]:spec.width-p.bounds[3]));
      const y=leaf?pivot:p.joint?.depth??(pivot-inner.fold-inner.gap);
      let obj:T.Object3D;
      if(k==="pin"){
        const r=profile.hingeJointRule.pinDiameter/2;
        obj=stock(new T.CylinderGeometry(r,r,kit.length,32),"#c9893d");
        obj.rotation.x=Math.PI/2;obj.position.set(x,y,z);
      }else if(k==="tube"){
        const raw=p.joint&&kit.length===25&&mesh?.parts[0];
        if(raw&&raw.vertices&&raw.triangles){
          const g=new T.BufferGeometry();
          g.setAttribute("position",new T.Float32BufferAttribute(raw.vertices.flat(),3));
          g.setIndex(raw.triangles.flat());g.computeVertexNormals();g.translate(0,0,kit.length!/2);
          obj=stock(g,"#bf915c");
          if(left)obj.rotation.z=Math.PI;
        }else{
          obj=stock(roller(p.joint?.tubeToe??Math.max(0,axis-t),kit.length),"#bf915c");
          if(!left)obj.rotation.z=Math.PI;
        }
        obj.position.set(x,y,z);
      }else if(k==="foam"){
        const rule=profile.foamRule;
        obj=stock(foamGeometry(w,h,t,{...profile.defaults,foam:true,foamRule:rule,inset:rule.inset,radius:rule.radius}),"#425366");
      }else if(k==="brace"){
        obj=rails[i];
        if(!obj)continue;
        if(!left){obj.position.x=w-obj.position.x;obj.scale.x*=-1;}
      }else if(k==="strip"){
        const child=new T.Group(),length=kit.length!,r=profile.doorStripRule;
        doorStrips(child,s,"door",{revision:r.revision,length,span:length-2*r.end,count:kit.count!,first:kit.first!,
          start:x-length/2,low:0,high:h,perUnit:1,seat:t+profile.doorBraceRule.depth,
          points:[{face:"door",step:0,row:0,z}]},r);
        obj=child;
      }else if(k==="lift"){
        obj=lifterModel(profile.liftRule,true);
        obj.position.set(x,t+profile.liftRule.standOff,z);
      }else if(material&&mesh){
        const f=fixture(material,i,"hinge",p.hand,x,z,material.fitting?.size??[15,60,40.125]);
        if(k==="lock"){
          f.hardware=undefined;f.profile="lock";f.rule=initialRule("lock","AE-101",material.modelCode);
          if(p.joint&&kit.code==="30102000002"){
            f.rotation=left?2:0;
            f.innerTongueDepth=kit.tongueDepth;
          }
        }else if(k==="upper"||k==="lower"){
          const guide=profile.lockBraceRule.guide,dir=k==="upper"?1:-1;
          const code=dir===1?"30199000155":"30199000156",end=guide.end+guide.length/2;
          Object.assign(f,rodFixture(material,dir===1?"short":"long",f,h/2-profile.shaft,kit.length!,dir));
          f.rod={length:kit.length};
          f.guide={id:"inner/"+code,owner:material.id,axis:guide.axis[code],x,y:dir===1?h-end:end,rule:guide};
        }
        const body=accessory(mesh,f,s);
        locate(body,f,s,false);
        if(leaf&&p.joint&&(k==="lock"||f.direction))
          actuators.push(fraction=>drive(body,f,s,fraction,defaultMotion));
        if(k==="hinge"){
          body.position.set(x,y,z);
          // Both handed mounts map the supplier's -Z to cabinet +Y.
          if(p.joint)body.traverse(o=>{
            if(o.userData.hingeBack)o.position.z-=p.joint!.backShift;
          });
        }
        obj=body;
      }else continue;
      tag(obj,k,i);
      if(k==="lift"){
        const counts:Record<string,number>={};
        for(const part of obj.children){
          const key=part.userData.liftKit;
          if(key){tag(part,key,counts[key]??0);counts[key]=(counts[key]??0)+1;}
        }
      }
      if(k==="upper"||k==="lower")for(const child of obj.children)if(child.userData.guide)tag(child,"guide",k==="upper"?0:1);
      layer.add(obj);
    }
  }
}
