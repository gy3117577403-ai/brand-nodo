import * as T from "three";
import {OrbitControls} from "three/addons/controls/OrbitControls.js";
import {pointOf,isProblem} from "./explosion-check";
import type {Surface} from "./explosion-scene";
import {caption,contains,pathTo,presented,type AssemblyTree,type Unit} from "./explosion-tree";
import {advance,ease,positions,type Branches,type Progress} from "./explosion-motion";

import {thumbnailPainter} from "./explosion-thumbnails";
import {drawInspection,locatorSize} from "./explosion-marks";
import type {Inspection} from "./explosion-dimensions";

export type View={selected:Unit;open:Branches;amount:number;labels:boolean;through:boolean;reverse:boolean;solo:boolean;hover?:Unit;hidden:Branches;inspection?:Inspection};
type Label={x:number;y:number;ox:number;oy:number;node:Unit;text:string;half:number};
const ink="#126766",warn="#c34420",navy="#33495e";
export type Connect=(tree:AssemblyTree,pick:(node:Unit)=>void,hover:(node?:Unit)=>void)=>ReturnType<typeof explosionViewer>;

// Keep the workbench canvas, renderer and native buffers. Only the display transforms,
// selection materials and camera belong to this view. Never write to a mounted mesh.
export function explosionViewer(renderer:T.WebGLRenderer,source:T.OrthographicCamera,initial:T.Vector3,
                                tree:AssemblyTree,pick:(node:Unit)=>void,hover:(node?:Unit)=>void){
  const canvas=renderer.domElement,overlay=document.createElement("canvas");
  overlay.className="ex-marks";
  overlay.setAttribute("aria-label","分级爆炸图，点总成展开，拖动旋转，滚轮缩放");
  canvas.parentElement!.append(overlay);
  const savedRatio=renderer.getPixelRatio();
  const ctx=overlay.getContext("2d")!;
  const scene=new T.Scene(),camera=source.clone(),spec=tree.spec,dual=spec.model==="AE-202";
  const startDirection=source.getWorldDirection(new T.Vector3()).negate();
  const origin=initial.clone(),startSpan=source.top-source.bottom;
  const orbit=new OrbitControls(camera,overlay);
  orbit.target.copy(origin);
  orbit.zoomToCursor=true;orbit.minZoom=.18;orbit.maxZoom=40;orbit.screenSpacePanning=true;
  const sun=new T.DirectionalLight(0xfffbf7,2.55),rim=new T.DirectionalLight(0xdbeaff,1.8);
  const fill=new T.DirectionalLight(0xf6fbff,1.13);
  sun.position.set(-3,-5,6);rim.position.set(4,3,2);fill.position.set(3,-6,-2);
  scene.add(new T.HemisphereLight(0xf6faff,0xb4c1cf,1.54),sun,rim,fill);
  let w=1,h=1,ratio=1,view:View|undefined,frame=0,labels:Label[]=[];
  const progress:Progress=new Map(),motion=matchMedia("(prefers-reduced-motion: reduce)");
  let manual=false,enter=Object.values(tree.hinges??{}).some(a=>Math.abs(a.angle)>.001)?1:0;
  let distance=1,previous=0,resting=true,disposed=false;
  const shared=new Map<string,T.Material>();
  function material(surface:Surface,kind:"shell"|"item"|"active"|"focus"|"hover"|"fault"|"ghost"|"dim",opacity:number){
    const line=surface.line;
    const shade=kind==="fault"?0xd95a28:kind==="active"?0x078f8c:kind==="hover"?0x287bde:0x36526f;
    const metal=surface.color.clone();
    if(kind==="shell")metal.lerp(new T.Color(0x99aabd),.23);
    else if(kind==="dim")metal.lerp(new T.Color(0xdce7ee),.71);
    else if(kind==="focus"){
      if(metal.b>=metal.r)metal.lerp(new T.Color(0x008582),metal.g<.055?.03:.23);
    }
    else metal.lerp(new T.Color(shade),kind==="item"?.35:kind==="active"?.64:.78);
    const color=kind==="ghost"?0x007771:line?kind==="active"?0x013e43:0x172e44:metal.getHex();
    const a=line?kind==="ghost"?.28:Math.max(.12,opacity*(kind==="dim"?.6:.78)):opacity;
    const key=[line,color,a,kind].join("/");
    let mat=shared.get(key);
    if(!mat){
      const common={color,transparent:a<1,opacity:a,depthWrite:a===1,depthTest:kind!=="ghost"};
      mat=line?new T.LineBasicMaterial(common):new T.MeshStandardMaterial({...common,roughness:kind==="focus"?.41:.64,
        metalness:kind==="dim"?.08:.16,flatShading:true,side:T.DoubleSide});
      shared.set(key,mat);
    }
    return mat;
  }
  function build(surfaces:Surface[],node:Unit){
    const root=new T.Group();
    const objects=surfaces.map(surface=>{
      const mat=material(surface,node.line?"item":"shell",1);
      const o=surface.line?new T.LineSegments(surface.geometry,mat):new T.Mesh(surface.geometry,mat);
      o.matrixAutoUpdate=false;o.matrix.copy(surface.matrix);o.userData.node=node;
      root.add(o);return o;
    });
    scene.add(root);
    const bounds=new T.Box3().setFromObject(root);
    function style(kind:Parameters<typeof material>[1],opacity:number,focus?:Surface[]){
      objects.forEach((o,i)=>{
        const s=surfaces[i];
        o.visible=!focus||focus.includes(s);
        o.material=material(s,kind,opacity);o.renderOrder=kind==="ghost"?3:opacity<1?1:0;
      });
    }
    return {root,bounds,style,meshes:objects.filter(o=>o instanceof T.Mesh)};
  }

  const thumbnails=thumbnailPainter(renderer,tree,material);
  const parts=tree.order.filter(n=>n.surfaces.length).map(node=>{
    const item=build(node.surfaces,node),center=item.bounds.getCenter(new T.Vector3());
    const line=node.line;
    if(line?.key.startsWith("foam/"))center.z=item.bounds.max.z-5;
    const anchor=line?.instance&&!line.instance.locationOnly&&!line.mount?.outfit?pointOf(line.instance.world):center;
    return {...item,node,anchor,center};
  });
  const byNode=new Map(parts.map(p=>[p.node,p]));
  let ghost:ReturnType<typeof build>|undefined;
  let offsets=positions(tree,progress,1);
  function move(){
    // A feature can mate to a second door or a separate roller. Temporarily
    // bring every carrier to the installed pose without changing the slider.
    offsets=positions(tree,progress,view?.inspection?.feature?0:distance);
    // A detail view shortens only the last visual stroke. All dimensions
    // continue to reference the unshifted matrices of the installed assembly.
    if(view?.solo&&view.selected.line&&view.selected.parent){
      const u=view.selected,base=attachmentOffset(u),p=byNode.get(u);
      if(p){
        const size=p.bounds.getSize(new T.Vector3());
        const limit=T.MathUtils.clamp(Math.max(size.x,size.y,size.z)*1.08,50,155);
        const offset=offsets.get(u)!;
        const extent=u.parent!.id.startsWith("drive/")?u.parent!.offset.clone().add(u.offset).length():u.offset.length();
        offset.sub(base).multiplyScalar(Math.min(1,limit/(extent||1))).add(base);
      }
    }
    for(const p of parts){
      const hand=p.node.carrier;
      const hinge=hand&&hand!=="body"&&tree.hinges?.[hand];
      p.root.position.copy(offsets.get(p.node)!);
      if(hinge){
        p.root.rotation.z=hinge.angle*ease(enter);
        if(enter)p.root.position.add(hinge.pivot).sub(hinge.pivot.clone().applyQuaternion(p.root.quaternion));
      }
      p.root.updateMatrix();
    }
    if(ghost&&view){
      const {selected}=view;
      ghost.root.position.copy(attachmentOffset(selected));
      ghost.root.visible=!enter&&ghost.root.position.distanceToSquared(offsets.get(selected)!)>1;
    }
  }
  function attachmentOffset(u:Unit){
    const parent=u.parent??tree.root;
    const mount=view?.solo&&parent.id.startsWith("drive/")?parent.parent!:parent;
    return offsets.get(mount)!;
  }
  function ruleOffset(u:Unit){
    if(u.line&&u.line.parent!==u.carrier)return offsets.get(tree.nodes.get(u.line.parent)??tree.root)!;
    return attachmentOffset(u);
  }
  type CameraState={span:number;center:T.Vector3;dir:T.Vector3};
  let transition:CameraState|undefined,elapsed=0;
  function animateCamera(){
    if(!motion.matches&&view){
      transition={span:(camera.top-camera.bottom)/camera.zoom,center:orbit.target.clone(),
        dir:camera.position.clone().sub(orbit.target).normalize()};
      elapsed=0;
    }
    manual=false;
  }
  // Fit the projected parts and their attachment points. A hand-operated orbit
  // takes priority until the next selection or explicit view change.
  function fit(){
    if(!view||manual)return;
    const {selected,solo,reverse,inspection}=view,line=selected.line,m=line?.mount;
    const feature=inspection?.feature;
    const inside=selected.carrier!=="body"&&(m?.rule.side==="inside"||line?.key.startsWith("foam/"));
    const back=solo&&inside?!reverse:reverse;
    const hinge=m?.hardware==="hinge"||m?.hardware==="tube",seal=m?.hardware==="seal";
    const sign=m?.hand==="left"?-1:1;
    const facing=feature?.view==="back"?!reverse:reverse;
    const panel=solo&&m?.outfit?.kind==="cover"&&selected.offset.lengthSq()?
      selected.offset.clone().normalize().applyAxisAngle(new T.Vector3(0,0,1),.25+(reverse?Math.PI:0)).setZ(.24).normalize():undefined;
    const dir=panel?panel:feature?.view==="front"?new T.Vector3(0,facing?1:-1,0):
      feature?new T.Vector3(feature.view==="axis"?-sign*.78:feature.view==="side"?2.8:
      feature.id==="tongue"?-.48:.08,facing?1:-1,
      feature.view==="axis"?.38:feature.id==="tongue"?.82:feature.view==="side"?.4:.045).normalize():
      solo?new T.Vector3(hinge?-sign*.55:m?.profile==="lock"?sign*.76:.58,back?1:-1,
      seal?(m.index?-.55:.55):hinge?.31:.34).normalize():
      new T.Vector3(dual?.24:1.13,back?1:-1,dual?.76:.48).normalize();
    const t=solo||reverse?1:ease(progress.get(tree.root.id)??0);
    const direction=startDirection.clone().lerp(dir,t).normalize();
    camera.position.copy(direction).multiplyScalar(35000);
    camera.lookAt(0,0,0);camera.updateMatrixWorld();
    const bounds=new T.Box3(),transform=new T.Matrix4(),box=new T.Box3();
    for(const p of parts){
      if(!p.root.visible||solo&&!contains(selected,p.node))continue;
      transform.multiplyMatrices(camera.matrixWorldInverse,p.root.matrix);
      bounds.union(box.copy(p.bounds).applyMatrix4(transform));
    }
    function include(point:T.Vector3,shift:T.Vector3){
      bounds.expandByPoint(point.clone().add(shift).applyMatrix4(camera.matrixWorldInverse));
    }
    if(solo&&ghost&&selected.parent){
      const shift=attachmentOffset(selected);
      bounds.union(box.copy(ghost.bounds).translate(shift).applyMatrix4(camera.matrixWorldInverse));
      include(byNode.get(selected)?.anchor??ghost.bounds.getCenter(new T.Vector3()),shift);
    }
    if(inspection?.expected&&(solo||!line?.instance||line.result==="位置偏差")){
      const shift=ruleOffset(selected);
      include(inspection.expected,shift);
      if(solo){
        for(const d of inspection.measures)if(d.from.distanceTo(d.to)<=85)include(d.from,shift);
        for(const loop of inspection.contours)for(const a of loop.points)include(a,shift);
      }
    }
    if(feature?.marks.length){
      bounds.makeEmpty();
      for(const mark of feature.marks)for(const p of mark.points)bounds.expandByPoint(p.clone().applyMatrix4(camera.matrixWorldInverse));
    }
    if(bounds.isEmpty())bounds.setFromCenterAndSize(new T.Vector3(0,0,-35000),new T.Vector3(500,500,0));
    const dimensions=bounds.getSize(new T.Vector3());
    const center=bounds.getCenter(new T.Vector3()).applyMatrix4(camera.matrixWorld);
    const close=solo&&!!line;
    const locator=locatorSize(w,h);
    const reserve=close&&locator.show?locator.height+22:0;
    const limit=feature?Math.max(16,dimensions.y*h/Math.max(h*.38,h-Math.max(202,reserve+95)),dimensions.x*h/Math.max(w*.45,w-196))*1.16:
      Math.max(close?104:200,dimensions.y*h/Math.max(h*.35,h-(close?Math.max(174,reserve+46):88)),
      dimensions.x*h/Math.max(w*.54,w-(close?128:106)));
    const autoFrame=Math.min(1,t*3);
    let span=T.MathUtils.lerp(startSpan,limit*1.025,autoFrame);
    if(reserve&&!feature?.section){
      // Reserve the top band for the orientation inset. Tall fittings can
      // otherwise disappear beneath it, especially in a narrow workbench.
      const space=(h-dimensions.y*h/span)/2;
      const lower=Math.max(0,Math.min(reserve-space,space-30));
      center.addScaledVector(new T.Vector3(0,1,0).transformDirection(camera.matrixWorld),lower*span/h);
    }
    orbit.target.copy(origin).lerp(center,autoFrame);
    if(transition){
      const f=ease(Math.min(1,elapsed/380));
      span=T.MathUtils.lerp(transition.span,span,f);
      orbit.target.lerp(transition.center,1-f);
      const turn=new T.Quaternion().setFromUnitVectors(transition.dir,direction);
      direction.copy(transition.dir).applyQuaternion(new T.Quaternion().slerp(turn,f));
      if(f===1)transition=undefined;
    }
    camera.position.copy(orbit.target).addScaledVector(direction,35000);
    camera.zoom=1;camera.top=span/2;camera.bottom=-span/2;camera.right=w/h*span/2;camera.left=-camera.right;
    camera.lookAt(orbit.target);camera.updateProjectionMatrix();camera.updateMatrixWorld(true);
  }
  function home(){animateCamera();request();}
  function project(p:T.Vector3){
    const a=p.clone().project(camera);
    return {x:(1+a.x)*w/2,y:(1-a.y)*h/2};
  }
  function stroke(a:{x:number;y:number},b:{x:number;y:number},color:string,dash=false){
    ctx.strokeStyle=color;ctx.lineWidth=dash?1.65:1;ctx.setLineDash(dash?[5,4]:[]);
    ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();ctx.setLineDash([]);
  }
  function pin(at:{x:number;y:number},color:string,diameter:number,outline=false){
    ctx.beginPath();ctx.arc(at.x,at.y,diameter/2,0,2*Math.PI);ctx.lineWidth=outline?2.3:1.3;
    ctx.fillStyle=outline?"#ffffffdd":color;ctx.strokeStyle=outline?color:"#ffffff";
    ctx.fill();ctx.stroke();
  }
  function annotations(){
    ctx.clearRect(0,0,w,h);labels=[];
    if(!view||enter||!view.labels)return;
    const {selected,open,solo}=view,active=byNode.get(selected),line=selected.line;
    if(solo&&line&&view.inspection){
      if(!transition)drawInspection(ctx,w,h,tree.spec,selected,view.inspection,project,
        attachmentOffset(selected),ruleOffset(selected),offsets.get(selected)!,active?.anchor);
      return;
    }
    const shown=(u:Unit)=>presented(u,open)===u;
    const major:Label[]=[],minor:Label[]=[];
    // The guide begins at the actual mounting point on the moving parent.
    // Draw the second leg back to the closed cabinet only for the active item.
    for(const p of parts){
      if(!p.root.visible)continue;
      const {node,anchor,root}=p;
      const owner=node.parent!,local=offsets.get(owner)!;
      const visible=shown(node);
      const assembly=node.depth===2?node:node.depth===3&&owner.children[0]===node?owner:null;
      if(assembly&&!solo&&(progress.get(tree.root.id)??0)>.18){
        const lower=assembly.id==="base"||assembly.line?.mount?.outfit?.kind==="base"||assembly.id.startsWith("entry/")||dual&&assembly.id==="mount";
        const tip=p.center.clone();
        tip.z=lower?p.bounds.min.z+4:p.bounds.max.z-4;
        const a=project(tip.add(root.position));
        const delta=offsets.get(assembly)!;
        if(delta.length()>1){
          for(const f of [.17,.84]){
            const point=p.center.clone();
            point.z=T.MathUtils.lerp(p.bounds.min.z,p.bounds.max.z,f);
            stroke(project(point),project(point.add(delta)),navy+"55",true);
          }
        }
        if(a.x>0&&a.x<w&&a.y<h&&a.y>0){
          major.push({node:assembly,text:assembly.name,x:a.x,y:lower?h-20:20,ox:a.x,oy:a.y,half:assembly.name.length*6.5+9});
        }
      }
      if(!visible&&node!==view.hover)continue;
      const tip=project(anchor.clone().add(root.position));
      const via=project(anchor.clone().add(local));
      if(p===active&&node.line){
        if(!solo&&local.length()>1){
          const from=project(anchor);
          stroke(from,via,navy+"aa",true);pin(from,navy,8);
        }
        stroke(via,tip,ink,true);pin(via,ink,13,true);pin(via,ink,5);pin(tip,ink,7);
      }else if(node.depth>2&&local.distanceToSquared(root.position)>1){
        stroke(via,tip,navy+"77",true);pin(via,navy,6,true);
      }
      if(node.line&&node.depth>2){
        const a=project(p.center.clone().add(root.position));
        if(a.x>0&&a.x<w&&a.y>0&&a.y<h)
          minor.push({node,text:node.line.no,x:a.x<w/2?29:w-29,y:a.y,ox:a.x,oy:a.y,half:23});
      }
    }
    if(line?.target&&(!line.instance||line.result==="位置偏差")){
      const to=project(pointOf(line.target).add(ruleOffset(selected)));
      if(active)stroke(project(active.anchor.clone().add(offsets.get(selected.parent!)!)),to,warn,true);
      pin(to,warn,18,true);
      stroke({x:to.x-5,y:to.y},{x:to.x+5,y:to.y},warn);
      stroke({x:to.x,y:to.y-5},{x:to.x,y:to.y+5},warn);
    }
    major.sort((a,b)=>a.x-b.x);
    // Reserve a row for assembly names. With many instances the tree remains complete.
    for(const y of [20,h-20]){
      const row:Label[]=[];
      let needed=4,end=4;
      for(const l of major.filter(m=>m.y===y)){
        needed+=2*l.half+6;
        if(needed>w)break;
        l.x=Math.max(l.x,end+l.half);end=l.x+l.half+6;row.push(l);
      }
      end=w-4;
      for(const l of row.reverse()){l.x=Math.min(l.x,end-l.half);end=l.x-l.half-6;}
      labels.push(...row);
    }
    const top=labels.length?54:17;
    const bottom=h-(labels.some(l=>l.y===h-20)?54:17);
    const cap=Math.max(1,1+Math.floor((bottom-top)/28));
    const priority=(n:Unit)=>n===view!.hover?3:n===selected?2:n.line&&isProblem(n.line)?1:0;
    minor.sort((a,b)=>priority(b.node)-priority(a.node));
    for(const x of [29,w-29]){
      const side=minor.filter(l=>l.x===x).slice(0,cap).sort((a,b)=>a.y-b.y);
      let y=top;
      for(const l of side){l.y=Math.max(l.y,y);y=l.y+28;}
      y=bottom;
      for(const l of side.reverse()){l.y=Math.min(l.y,y);y=l.y-28;}
      labels.push(...side);
    }
    const over=view.hover?.line&&labels.find(l=>l.node===view!.hover);
    if(over){
      over.text+="  "+caption(over.node);ctx.font="600 12px system-ui";
      const half=Math.min(w*.22,ctx.measureText(over.text).width/2+10);
      over.x+=over.x<w/2?half-over.half:over.half-half;
      over.half=half;
    }
    const tint=(n:Unit)=>n.line&&isProblem(n.line)?warn:n===selected?ink:n===view!.hover?"#1f62b0":navy;
    for(const l of labels){
      const end={x:l.ox,y:l.oy},color=tint(l.node);
      stroke(l,end,color+(l.node===selected?"dd":"77"));pin(end,color,5);
    }
    for(const l of labels){
      const color=tint(l.node),on=l.node===selected||l.node===view.hover;
      ctx.fillStyle=on?color:"#fcfeff";ctx.strokeStyle=on?color:"#a6b8c8";ctx.lineWidth=1;
      ctx.beginPath();ctx.roundRect(l.x-l.half,l.y-11,2*l.half,22,6);ctx.fill();ctx.stroke();
      ctx.font="600 12px system-ui";ctx.textAlign="center";ctx.textBaseline="middle";
      ctx.fillStyle=on?"#fff":color;ctx.fillText(l.text,l.x,l.y+.5,2*l.half-6);
    }
  }
  function render(){move();fit();renderer.render(scene,camera);annotations();}
  function draw(now:number){
    frame=0;
    if(!view||disposed)return;
    const ms=motion.matches?Infinity:Math.min(100,Math.max(0,now-previous));previous=now;
    elapsed+=ms;
    enter=Math.max(0,enter-ms/420);
    const busy=enter>0||advance(tree,progress,view.open,ms);
    const target=view.amount/100;
    distance=T.MathUtils.lerp(distance,target,Math.min(1,ms/105));
    if(Math.abs(target-distance)<.002)distance=target;
    render();
    resting=!busy&&distance===target&&!transition;
    if(!resting)request();
  }
  function request(){
    if(!frame&&!disposed){
      if(resting)previous=performance.now();
      frame=requestAnimationFrame(draw);
    }
  }
  function resize(){
    if(disposed)return;
    w=Math.max(1,canvas.clientWidth);h=Math.max(1,canvas.clientHeight);
    ratio=Math.max(1,Math.min(Math.max(2,window.devicePixelRatio),2.5,Math.sqrt(6400000/(w*h))));
    if(ratio!==renderer.getPixelRatio())renderer.setPixelRatio(ratio);
    renderer.setSize(w,h,false);
    overlay.width=w*ratio;overlay.height=h*ratio;ctx.setTransform(ratio,0,0,ratio,0,0);
    camera.right=w/h*camera.top;camera.left=-camera.right;camera.updateProjectionMatrix();
    if(view)render();
  }
  const observer=new ResizeObserver(resize);observer.observe(canvas);resize();
  orbit.addEventListener("change",()=>{manual=true;transition=undefined;request();});
  const ray=new T.Raycaster();
  let down:PointerEvent|undefined,watch=0,last:Unit|undefined;
  function hitTest(e:PointerEvent){
    if(!view)return;
    const rect=overlay.getBoundingClientRect(),x=e.clientX-rect.left,y=e.clientY-rect.top;
    const hit=labels.find(l=>Math.abs(x-l.x)<l.half+1&&Math.abs(y-l.y)<13);
    if(hit)return hit.node;
    ray.setFromCamera(new T.Vector2(2*x/w-1,1-2*y/h),camera);
    const objects=parts.filter(p=>p.root.visible).flatMap(p=>p.meshes.filter(o=>o.visible));
    const intersections=ray.intersectObjects(objects,false);
    const first=view.through?intersections.find(i=>i.object.userData.node.line)??intersections[0]:intersections[0];
    // Small exterior fittings can project to a few pixels. Give their own
    // attachment point a modest hit area only on the corresponding carrier.
    if(!view.solo&&!first?.object.userData.node.line&&ray.ray.direction.y>0){
      let nearest:Unit|undefined,within=11;
      for(const p of parts){
        const m=p.node.line?.mount;
        if(!p.root.visible||!m||!(m.profile==="lock"&&!m.direction||m.hardware==="hinge"))continue;
        if(first&&first.object.userData.node.carrier!==p.node.carrier)continue;
        const pos=project(p.anchor.clone().add(p.root.position)),dist=Math.hypot(pos.x-x,pos.y-y);
        if(dist<within){within=dist;nearest=p.node;}
      }
      if(nearest)return nearest;
    }
    if(!first)return;
    const n:Unit=first.object.userData.node;
    if(view.solo&&view.selected.line&&!contains(view.selected,n))return;
    return n.line?n:presented(n,view.open);
  }
  function highlight(n?:Unit){
    if(n===last)return;
    last=n;hover(n);
    overlay.style.cursor=n?"pointer":"grab";
    overlay.title=n?(n.line?"#"+n.line.no+"  ":"")+caption(n):"";
  }
  function track(e:PointerEvent){
    if(down||e.buttons||watch||e.pointerType==="touch")return;
    watch=requestAnimationFrame(()=>{watch=0;if(!down&&!disposed)highlight(hitTest(e));});
  }
  function leave(){cancelAnimationFrame(watch);watch=0;highlight();}
  const press=(e:PointerEvent)=>{down=e;leave();};
  const release=(e:PointerEvent)=>{
    const start=down;down=undefined;
    if(!start||e.button!==0||Math.hypot(e.clientX-start.clientX,e.clientY-start.clientY)>4)return;
    const n=hitTest(e);
    if(n)pick(n);
  };
  overlay.addEventListener("pointerdown",press);overlay.addEventListener("pointerup",release);
  overlay.addEventListener("pointermove",track);overlay.addEventListener("pointerleave",leave);
  overlay.addEventListener("pointercancel",()=>{down=undefined;leave();});
  return {
    paintIcons(targets:HTMLCanvasElement[]){
      if(!disposed&&thumbnails(targets)&&view)renderer.render(scene,camera);
    },
    update(next:View){
      const old=view;
      const {selected,through,solo,hidden,hover:over}=next;
      const feature=next.inspection?.feature;
      const changed=selected!==old?.selected||solo!==old?.solo||old?.reverse!==next.reverse||feature!==old?.inspection?.feature;
      if(changed)animateCamera();
      view=next;
      if(!old&&solo)enter=0;
      if(selected!==old?.selected){
        if(ghost)scene.remove(ghost.root);
        // A welded base is inspected as a single item, with geometry owned by its two children.
        const reference=selected.line?.mount?.outfit?.kind==="base"?selected.line.instance?.surfaces:selected.surfaces;
        ghost=selected.line&&reference?.length?build(reference,selected):undefined;
        ghost?.style("ghost",.045);
      }
      if(changed||through!==old?.through||hidden!==old?.hidden||over!==old?.hover){
        for(const p of parts){
          const on=selected!==tree.root&&contains(selected,p.node);
          const hot=!!over&&over!==tree.root&&contains(over,p.node);
          const id=p.node.id;
          const support=!!selected.line&&(id===selected.carrier+"/skin"||id===selected.line.parent+"/skin"||
            id==="mount"&&selected.parent?.id==="mount"||
            selected.line.mount?.outfit?.kind==="cover"&&p.node===selected.parent&&id.startsWith("weldment/"));
          if(feature?.surfaces?.length){
            p.root.visible=p.node.surfaces.some(s=>feature.surfaces!.includes(s));
            if(p.root.visible)p.style(on?"focus":"dim",on?(through?.42:1):through?.17:.65,feature.surfaces);
            continue;
          }
          p.root.visible=(!solo||on||support)&&!pathTo(p.node).some(n=>hidden.has(n.id));
          const item=p.node.line??(p.node.id.startsWith("weldment/")?p.node.parent?.line:undefined);
          p.style(item&&isProblem(item)?"fault":hot&&selected!==p.node?"hover":on?solo&&item?"focus":"active":solo&&support?"dim":item?"item":"shell",
            through&&!item&&!on?.19:1);
        }
      }
      if(!next.open.size&&old?.open.size||old?.hidden!==hidden)manual=false;
      request();
    },
    home,
    snapshot(title:string,description:string,legend:string){
      render();
      const out=document.createElement("canvas");out.width=canvas.width;out.height=canvas.height+Math.ceil(96*ratio);
      const g=out.getContext("2d")!;
      g.fillStyle="#f2f6f9";g.fillRect(0,0,out.width,out.height);
      g.drawImage(canvas,0,0);g.drawImage(overlay,0,0);g.scale(ratio,ratio);
      g.fillStyle=navy;g.font="600 14px system-ui";g.fillText(title,18,h+25,w-36);
      g.font="12px system-ui";g.fillText(description,18,h+49,w-36);
      g.fillStyle=ink;g.fillText(legend,18,h+73,w-36);
      return out;
    },
    dispose(){
      if(disposed)return;
      disposed=true;observer.disconnect();orbit.dispose();cancelAnimationFrame(watch);
      renderer.setPixelRatio(savedRatio);
      overlay.remove();cancelAnimationFrame(frame);shared.forEach(m=>m.dispose());
    }
  };
}
