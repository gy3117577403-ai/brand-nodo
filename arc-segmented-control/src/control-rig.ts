import {railRule} from "./interior-layout";
import * as T from "three";
import type {Spec,MeshData} from "./fitting-layout";
import {panelSize} from "./fitting-layout";
import {axisOf,frontOf,type Angles} from "./hinge-layout";
import {fit,drop,switchZ} from "./door-motion";
import {contact,mechanism,outer,refs,rule,stay,spin,lit,liftStroke,followerZ,guidedLeaf,stayEnds,type Plan,type Spot} from "./control-layout";
import {liftDatum,liftRule} from "./control-layout";
import {lifterModel} from "./ts015-model";

export type Library=Partial<Record<keyof typeof refs | "originalStop" | `rail${number}`,MeshData>>;
export type CameraMode="whole"|"detail"|"marks";
export type ControlScene={plan:Plan;swing?:import("./inner-door-layout").InnerView;previous?:Plan;active?:Spot;mode:CameraMode;drag?:(spot:Spot,dx:number,dy:number,first:boolean)=>void;
  loaded?:(assets:Library)=>void;motion?:(pose:Angles)=>void;forceLight?:boolean};
const steel=0x8195a9,ink=0x31485f,brass=0xcc9039,teal=0x117574;
type V=[number,number,number];
function part(node:T.Object3D,geo:T.BufferGeometry,color:number,at:V=[0,0,0]){
  const mat=new T.MeshStandardMaterial({color,metalness:.24,roughness:.43,side:T.DoubleSide});
  const m=new T.Mesh(geo,mat);
  m.position.set(...at);m.castShadow=true;m.receiveShadow=true;node.add(m);return m;
}
function box(node:T.Object3D,size:V,at:V,color:number){
  return part(node,new T.BoxGeometry(...size),color,at);
}
function pin(node:T.Object3D,r:number,h:number,at:V,color:number,axis="z"){
  const obj=part(node,new T.CylinderGeometry(r,r,h,24),color,at);
  if(axis==="z")obj.rotation.x=Math.PI/2;
  if(axis==="x")obj.rotation.z=Math.PI/2;
  return obj;
}
function solid(parent:T.Object3D,p:MeshData["parts"][number],color:number){
  const g=new T.BufferGeometry();
  g.setAttribute("position",new T.Float32BufferAttribute(p.vertices!.flat(),3));
  g.setIndex(p.triangles!.flat());g.computeVertexNormals();
  return part(parent,g,color);
}
function mount(parent:T.Object3D,at:V=[0,0,0],spot?:Spot){
  const g=new T.Group();
  g.position.set(...at);
  if(spot)g.userData.control=spot;
  parent.add(g);return g;
}
export function buildRig(s:Spec,plan:Plan,assets:Library,mode:CameraMode="whole",target?:Spot,previous?:Plan){
  const t=s.gauge??2,h=s.height,w=s.width,top=h-(s.structure?.panel.top??1.5);
  const config=plan.config,axis=axisOf(s),leaf=panelSize(s).width;
  const root=new T.Group(),animate:((angles:Angles)=>void)[]=[],illuminate:((on:boolean)=>void)[]=[];
  const flag=(spot:Spot)=>mode==="detail"&&target?.index===spot.index&&target.item===spot.item;
  const dots=new T.Group();root.add(dots);
  const detail=mode==="detail"?target:undefined;
  function datum(parent:T.Object3D,size:V,at:V){
    const plate=box(parent,size,at,0x8ca6bc);
    Object.assign(plate.material,{transparent:true,opacity:.24,depthWrite:false});
    plate.castShadow=false;
    plate.raycast=()=>{};
    plate.add(new T.LineSegments(new T.EdgesGeometry(plate.geometry),new T.LineBasicMaterial({color:0x95aebc,opacity:.55,transparent:true})));
  }
  for(const [index,requested] of config.leaves.entries()){
    const q=guidedLeaf(requested,plan.innerGuide);
    const hand=plan.leaves[index].hand,dir=spin(hand);
    const side=mount(root,[outer(s,hand,0),0,0]);
    side.scale.x=dir;
    const moving=mount(side,[axis,frontOf(s),0]);
    moving.name=hand+"-door";
    animate.push(a=>moving.rotation.z=-T.MathUtils.degToRad(a[hand]));
    if(detail&&(detail.index!==index||detail.item==="light"))continue;
    const ends=stayEnds(q);
    if(q.stop&&(!detail||detail.item==="stop"))for(const end of ends){
      const bottom=end==="bottom",spot:Spot={item:"stop",index,end};
      if(detail&&end!==(detail.end&&ends.includes(detail.end)?detail.end:ends[0]))continue;
      const z=bottom?drop(q):h-drop(q),chosen=flag(spot);
      if(chosen)datum(moving,[118,t,152],[q.pivot,t/2-frontOf(s),z+(bottom?12:-12)]);
      const support=mount(side,[axis+q.seat,q.back,z],spot);
      const joint=mount(moving,[q.pivot,t+(q.stopR1?stay.pivotY:rule.pinY)-frontOf(s),z],spot);
      const arm=mount(side,[0,0,z],spot);
      // Mirror the complete linkage about the door's mid-height, keeping its
      // moving clevis on the leaf and the guide fixed to the lower frame.
      if(bottom)joint.scale.z=support.scale.z=arm.scale.z=-1;
      arm.name=hand+"-arm"+(bottom?"-bottom":"");
      support.name=hand+"-slider"+(bottom?"-bottom":"");
      if(plan.innerGuide)support.userData.item=bottom?"stay-guide/bottom":"stay-guide";
      const fixed=mount(joint,[-142,-25,-39]),head=mount(support,[-22,-25,-39]),beam=mount(arm,[-142,-25,-39]);
      // The 2519 drawing separates the slotted link, moving clevis and captured pin.
      const model=q.stopR1?assets.stop:assets.originalStop??assets.stop;
      if(model?.parts.some(p=>p.name==="长槽限位臂")&&(!q.stopR1||model.parts.some(p=>p.name==="滑块上座"))){
        for(const p of model.parts){
          const partName=p.name??"";
          const group=partName==="长槽限位臂"?beam:/滑块|旋钮座|顶帽/.test(partName)?head:fixed;
          if(q.low&&group===head)continue;
          solid(group,p,group===head?ink:group===beam?chosen?teal:brass:steel);
        }
      }else if(!q.stopR1){
        box(joint,[36,4,34],[0,-23,-17],steel);
        box(joint,[14,24,5],[0,-11,-6],ink);
        for(const y of [-6.5,6.5])box(arm,[142,5,3],[-67,y,0],brass);
        for(const x of [-131,-9])box(arm,[22,8,3],[x,0,0],brass);
        pin(joint,5,11,[0,0,-2],ink);
        if(!q.low){
          pin(support,4,14,[0,0,0],steel);pin(support,10,6,[0,0,10],ink);
          pin(support,4,11,[0,0,18.5],ink);
        }
      }
      if(!q.stopR1||plan.innerGuide){
        const span=drop(q)-(s.structure?.panel[end]??1.5);
        // Short return from the frame to the guide; no assumed holes.
        const width=plan.innerGuide?.width??q.saddle??24;
        if(q.low){
          // The reference cap/slider does not fit the header. The drawn slot,
          // moving pin and clevis keep their actual dimensions and pivot.
          box(support,[width,plan.innerGuide?.depth??18,2],[0,0,span-1],teal);
          box(support,[width-5,12,span-6],[0,0,(span+2)/2],steel);
          pin(support,6,2,[0,0,3],ink);
          const reach=plan.innerGuide?.pinDrop??1.6;
          pin(support,3.5,2+reach,[0,0,(2-reach)/2],brass);
        }else{
          for(const side of [-1,1]){
            const x=side*(width/2-3);
            box(support,[2,10,Math.min(15,span-26)],[x,7,span-8],ink);
          }
          box(support,[width-5,3,span-26],[0,13,(span+26)/2],steel);
          box(support,[width-5,24,3],[0,4,25],steel);
          box(support,[width,18,2],[0,9,span-1],ink);
        }
        if(!q.stopR1)for(const x of [-13,21])pin(joint,2.2,3,[x,-22,-21],brass,"y");
      }
      animate.push(a=>{
        const {u,v,yaw}=mechanism(s,q,a[hand]);
        arm.position.set(u,v,z);arm.rotation.z=yaw;
      });
    }
    if(q.lift&&q.liftR1&&(!detail||detail.item==="lift")){
      const spot:Spot={item:"lift",index};
      // Frozen R1 sheets used the only valid 118 / 62.5 preset and round bores.
      const legacy=q.liftX===118&&q.rise===62.5;
      const model=legacy?{...liftRule,width:64,bore:6,slot:0,drop:43.5}:liftRule;
      const {x,y,row,low,radius}=liftDatum(s,q,model),front=frontOf(s);
      const body=lifterModel(model,!legacy),distance=x-axis;
      if(detail)datum(moving,[118,t,100],[distance,t/2-front,row-15]);
      body.position.set(distance,t+liftRule.standOff-front,row);
      body.userData.control=spot;
      for(const child of body.children)if(child.userData.liftKit)
        child.userData.assembly="lift-kit/"+index+"/"+child.userData.liftKit;
      moving.add(body);
      const roll=body.getObjectByName("滚轮")!;
      // During contact the centre travels along local -Y by distance * angle.
      // Roll only over the flat segment. The axle and body are rigidly attached
      // to the leaf, even after the tyre loses contact with the bottom return.
      if(distance>0&&Math.abs(low-liftRule.frameTop)<1e-5){
        const length=Math.hypot(distance,y-front);
        const crossing=(edge:number)=>Math.atan2(y-front,distance)-
          Math.asin(T.MathUtils.clamp((edge-front)/length,-1,1));
        const enter=Math.max(0,crossing(liftRule.frameBand[1])),leave=crossing(liftRule.frameBand[0]);
        animate.push(a=>{
          const span=Math.max(0,Math.min(T.MathUtils.degToRad(a[hand]),leave)-enter);
          roll.rotation.x=span*distance/radius;
        });
      }
    }else if(q.lift&&(!detail||detail.item==="lift")){
      const spot:Spot={item:"lift",index};
      const x=leaf+2.5-q.liftX;
      if(detail)datum(moving,[102,t,102],[x-axis,t/2-frontOf(s),q.rise+8]);
      const z0=followerZ(q),extension=q.rise-z0;
      const saddle=mount(side,[x,23,z0],spot),cam=mount(moving,[x-axis,t-frontOf(s),z0],spot);
      const wheel=mount(cam,[0,11,0]);wheel.name=hand+"-follower";
      box(cam,[30,3,36],[0,1.5,1+extension],flag(spot)?teal:ink);
      for(const side of [-1,1]){
        box(cam,[3,12,21],[side*11,8,0],steel);
        if(extension>0)box(cam,[3,3,extension],[side*11,4.5,10.5+extension/2],steel);
        pin(cam,2.2,4,[side*9,3,14+extension],brass,"y");
      }
      const radius=q.roller??7;
      const roll=pin(wheel,radius,17,[0,0,0],brass,"x");pin(wheel,2.7,28,[0,0,0],steel,"x");
      const floor=(s.structure?.panel.bottom??1.5)-z0;
      const rampZ=5-q.gap-(radius+1.5)*Math.hypot(1,1/3)+(3-t)/3;
      const toe=floor+3,crest=rampZ+3;
      box(saddle,[32,16,3],[0,7,floor+1.5],ink).name=hand+"-foot";
      box(saddle,[32,3,crest-toe],[0,1.25,(toe+crest)/2],steel).name=hand+"-post";
      for(const sign of [-1,1])box(saddle,[2,11,Math.max(1,crest-toe-4)],[sign*13,7,(toe+crest-4)/2],steel);
      const ramp=box(saddle,[24,19,3],[0,-9,rampZ],steel);
      ramp.name=hand+"-ramp";ramp.rotation.x=Math.atan(1/3);
      animate.push(a=>{const z=liftStroke(s,q,a[hand]);wheel.position.z=z;roll.rotation.x=-z*3/radius;});
    }
    if(q.sensor&&(!detail||detail.item==="sensor")){
      const spot:Spot={item:"sensor",index};
      const extended=!!q.fit&&q.fit!=="jp";
      const rear=plan.seats?.find(p=>p.name.endsWith("后置开关"));
      const y=extended&&rear?rear.bounds[4]-10:t+85.8-q.press;
      const z=switchZ(h,h-top,q),extra=y-(t+85.8-q.press),level=extended?z+10-top:-28;
      const blade=extended?mount(side,[q.sense,t-q.press,z],spot):null;
      if(detail){
        datum(side,[134,95+extra,2],[q.sense,62+extra/2,top+1]);
        datum(moving,[120,t,100],[q.sense-axis,t/2-frontOf(s),top-52]);
      }
      if(q.pad)box(moving,[18,q.pad,extended?2:16],[q.sense-axis,t+q.pad/2-frontOf(s),z],brass);
      const group=mount(side,[q.sense,y,top],spot);
      const bracket=mount(group,[-30.5,-61,-30]);
      const tag="control/bracket/"+index;
      if(!extended)bracket.userData.matchPart=tag;
      if(blade){
        group.name="AE-"+q.fit;
        blade.name="guided-transfer";
        const tint=flag(spot)?teal:steel;
        box(blade,[12,extra,fit.blade],[0,extra/2,0],brass);
        box(blade,[16,1.5,2],[0,.75,0],brass);
        // A shallow U guide on the top carries the blade without moving the body.
        for(const sign of [-1,1])box(group,[2,12,-level+13],[sign*7,-78,(level-13)/2],tint);
        box(group,[16,12,1],[0,-78,level-13],tint);
        box(group,[42,78,2],[0,-41,level+1],tint);
        if(q.fit==="side"){
          const length=q.sense-(s.frameGauge??1.5);
          box(group,[length,20,2],[-length/2,-8,level+3],tint);
          box(group,[2,22,44],[-length+1,-8,-23],tint);
        }else{
          box(group,[61,18,2],[0,0,-1],tint);
          for(const sign of [-1,1])box(group,[3,14,-level-2],[sign*19,0,(level-2)/2],tint);
        }
      }else if(assets.bracket)for(const p of assets.bracket.parts)solid(bracket,p,flag(spot)?teal:steel);
      else{
        box(group,[61,11,2],[0,0,-1],steel).userData.matchPart=tag;
        box(group,[61,2,30],[0,-7,-15],steel).userData.matchPart=tag;
        box(group,[36,53,2],[0,-34,-29],steel).userData.matchPart=tag;
      }
      const body=mount(group,[0,-43,level]);body.rotation.z=-Math.PI/2;body.scale.z=-1;
      const button=mount(body);button.name=hand+"-plunger";
      if(assets.sensor?.parts.some(p=>p.name?.includes("Plunger"))){
        for(const p of assets.sensor.parts){
          const n=p.name??"";
          if(n.includes("Cable")||n.includes("MountingHoles"))continue;
          solid(n.includes("Plunger")?button:body,p,n.includes("Red")?0xb94230:n.includes("White")?0xe5edf3:n.includes("Silver")?steel:ink);
        }
      }else{
        box(body,[69,31,28],[0,0,16],0xb0473a);box(body,[68,31,5],[0,0,30],ink);
        pin(button,3.3,10,[37.8,0,10],steel,"x");
      }
      const status=pin(body,3,1.2,[17,0,32.6],teal);
      animate.push(a=>{
        const state=contact(s,q,a[hand]);
        button.position.x=-Math.min(state.depth,q.travel);
        if(blade)blade.position.y=t-q.press-button.position.x;
        status.material.emissive.setHex(state.pressed?0x00ad80:0xe39825);
      });
    }
  }

  const lamp=config.light;
  if(plan.support&&lamp.enabled&&(!detail||detail.item==="light")){
    const {x,y,reuse}=plan.support,spot:Spot={item:"light",index:0};
    const group=mount(root,[x,y,top],spot);
    group.name="light";
    const mountDepth=lamp.mount==="weld"?20:lamp.mount==="rail"?railRule.railPlane:10;
    const depth=mountDepth+(lamp.drop??4);
    if(!reuse||detail){
      if(lamp.mount==="weld"&&assets.holder){
        const holder=mount(group,[-200,-21.75,0]);holder.rotation.x=-Math.PI/2;
        for(const p of assets.holder.parts)solid(holder,p,steel);
      }else if(lamp.mount==="weld"){
        box(group,[400,20,1.5],[0,11,-.75],ink);
        box(group,[400,2,18],[0,2,-10],steel);
        box(group,[400,25,1.5],[0,-9,-19.25],steel);
      }else if(lamp.mount==="strip"&&assets.strip){
        const strip=mount(group,[238.5,-12.5,0]);strip.rotation.y=Math.PI;
        for(const p of assets.strip.parts)solid(strip,p,steel);
      }else if(lamp.mount==="strip"){
        box(group,[477,25,10],[0,0,-5],steel);
        for(let i=-9;i<=9;i++)pin(group,2.1,1,[i*25,0,-10],ink);
      }else for(const rail of plan.support.rails??[]){
        const ref=assets[`rail${rail.length}`];
        if(ref){
          const row=mount(group,[rail.x-x+17.5,rail.y-y-rail.length/2,-18.5]);
          row.rotation.z=Math.PI/2;
          for(const p of ref.parts)solid(row,p,steel);
        }else{
          box(group,[35,rail.length,24.62],[rail.x-x,rail.y-y,-12.31],steel);
          for(let j=0;j<Math.floor(rail.length/25);j++)pin(group,3,3,[rail.x-x,rail.y-y+12+j*25-rail.length/2,-23],ink);
        }
      }
    }
    const len=lamp.original?987:lamp.length;
    const gap=lamp.clip||Math.min(240,len-36);
    const xs=lamp.mount==="rail"?(plan.support.rails??[]).map(p=>p.x-x):[-gap/2,gap/2];
    for(const u of xs){
      const clip=mount(group,[u,lamp.mount==="weld"?-8:0,-mountDepth]);
      clip.name="lamp-clip";
      box(clip,[16,16,2],[0,0,-1],steel);
      box(clip,[16,12,2],[0,0,2-depth+mountDepth-1],ink);
      box(clip,[3,12,depth-mountDepth],[5,0,(mountDepth-depth)/2],brass);
    }
    const materials:T.MeshStandardMaterial[]=[];
    if(lamp.original&&assets.lamp){
      const model=mount(group,[-10.5,-12,-25.5-depth]);
      for(const [i,p] of assets.lamp.parts.entries()){
        const node=solid(model,p,i?steel:0xe5eefe);
        if(!i)materials.push(node.material);
      }
    }else{
      const dz=lamp.original?50:24,dy=lamp.original?116:32;
      box(group,[len,dy,dz*.55],[0,0,-depth-dz*.275],ink);
      materials.push(box(group,[len-18,dy-4,dz*.55],[0,0,-depth-dz*.725],0xe4eaf1).material);
      for(const sign of [-1,1]){
        box(group,[10,dy,dz],[sign*(len-10)/2,0,-depth-dz/2],flag(spot)?teal:steel);
        pin(group,2,2,[sign*(len/2-5),0,-depth-dz],ink);
      }
    }
    const glow=new T.SpotLight(0xffefc9,0,Math.max(500,h*1.1),1.06,.87,1.48);
    glow.position.set(0,0,-depth-(lamp.original?59:33));
    glow.target.position.set(0,30,-h*.65);group.add(glow,glow.target);
    illuminate.push(on=>{
      glow.intensity=on?2400:0;
      materials.forEach(m=>{m.emissive.setHex(on?0xffe6ae:0x000000);m.emissiveIntensity=on?.88:0;});
    });
  }
  const plate=mode==="marks";
  if(plate){
    for(const obj of root.children)obj.visible=obj===dots;
    box(dots,[w-2*(s.structure?.wrap??1.5),s.depth-20,1.4],[w/2,10+s.depth/2,top+1],0xc5d3dc);
  }
  for(const mark of plan.marks){
    const isLamp=mark.owner==="灯支架";
    const index=mark.owner.startsWith("左门")?1:0;
    const item=isLamp?"light":"sensor";
    if(detail&&(item!==detail.item||detail.index!==index))continue;
    const group=mount(dots,[mark.x,mark.y,top],{index,item});
    const color=isLamp?teal:brass;
    if(config.mark)pin(group,3,16,[0,0,-8],color);
    if(plate){
      pin(group,5,1,[0,0,-1],color);
      const ring=part(group,new T.TorusGeometry(12,1.4,8,36),color,[0,0,-2]);
      ring.name="weld";
      for(const v of [0,1])box(group,v?[1,32,1]:[32,1,1],[0,0,-3],color);
    }else if(config.mark)pin(group,6,3,[0,0,-4],ink);
  }
  for(const pt of plan.pilots??[]){
    if(detail&&detail.item!=="sensor")continue;
    const group=mount(dots,[pt.x,pt.y,pt.z],{item:pt.owner==="低矮导向座"?"stop":"sensor",index:0});
    const ring=part(group,new T.TorusGeometry(5,1.1,8,32),brass,[0,0,plate?3:0]);
    if(pt.face!=="top")ring.rotation.y=Math.PI/2;
    ring.name="trial-point";
  }
  if(mode==="whole"&&(previous||plan.issues.length)){
    const before=previous??plan;
    for(const {name,bounds:[x,y,z,X,Y,Z]} of before.seats??[]){
      if(!/开关|限位|传动片|侧装/.test(name))continue;
      const changed=previous&&!plan.seats?.some(q=>q.name===name&&q.bounds[0]===x&&q.bounds[2]===z&&q.bounds[1]===y);
      if(!changed&&!plan.issues.some(e=>e.includes(name)||e.includes("限位")&&name.includes("限位")))continue;
      const outline=box(root,[X-x,Y-y,Z-z],[(x+X)/2,(y+Y)/2,(z+Z)/2],previous?0x7790ac:0xf04739);
      Object.assign(outline.material,{transparent:true,opacity:previous?.14:.32,depthTest:false,depthWrite:false});
      outline.renderOrder=43;outline.raycast=()=>{};
      const wire=new T.LineSegments(new T.EdgesGeometry(outline.geometry),new T.LineBasicMaterial({
        color:previous?0x7697b1:0xe83928,transparent:true,opacity:.86,depthTest:false,depthWrite:false}));
      wire.renderOrder=44;wire.raycast=()=>{};outline.add(wire);
    }
  }
  function pose(a:Angles,force?:boolean){
    for(const drive of animate)drive(a);
    const on=force??lit(s,config,a);
    illuminate.forEach(fn=>fn(on));
  }
  pose({left:0,right:0});
  return {root,pose};
}

export function focusPoint(s:Spec,plan:Plan,target:Spot,angles:Angles){
  const {index,item}=target;
  const leaf=plan.leaves[index],q=plan.config.leaves[index],side=leaf.hand;
  const h=s.height,w=panelSize(s).width,t=s.gauge??2;
  if(item==="light"){
    const pos=plan.support;
    return {point:new T.Vector3(pos?.x??s.width/2,pos?.y??s.depth/2,h-32),size:plan.config.light.original?580:Math.max(240,plan.config.light.length*.6)};
  }
  if(item==="sensor"){
    const y=plan.seats?.find(p=>p.name.endsWith("后置开关"))?.bounds[4]??92;
    return {point:new T.Vector3(outer(s,side,q.sense),y/2,h-32),size:Math.max(82,y*.72)};
  }
  if(item==="stop"){
    const p=mechanism(s,q,angles[side]),ends=stayEnds(q);
    const bottom=(target.end&&ends.includes(target.end)?target.end:ends[0])==="bottom";
    const offset=drop(guidedLeaf(q,plan.innerGuide));
    return {point:new T.Vector3(outer(s,side,(p.u+axisOf(s)+q.seat)/2),(q.back+p.v)/2,bottom?offset:h-offset),size:136};
  }
  const a=angles[side]*Math.PI/180,x=w+2.5-q.liftX,d=x-axisOf(s);
  if(q.liftR1){
    const {y,axis,row}=liftDatum(s,q),front=frontOf(s);
    return {point:new T.Vector3(outer(s,side,axisOf(s)+d*Math.cos(a)+(y-front)*Math.sin(a)),
      front+(y-front)*Math.cos(a)-d*Math.sin(a),(axis+row)/2),size:98};
  }
  return {point:new T.Vector3(outer(s,side,axisOf(s)+d*Math.cos(a)+(t+3)*Math.sin(a)),10-d*Math.sin(a),q.rise),size:75};
}
