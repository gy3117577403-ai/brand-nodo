// Standalone entry point. No workspace imports, account, document or price requests.
import * as T from "three";
import {galleryPhone} from "./sales-gallery-phone";
import type {ExhibitAsset} from "./sales-gallery";
import type {MobileMesh} from "./sales-mobile-mesh";

const by=(id:string)=>document.getElementById(id)!;
const btn=(id:string)=>by(id) as HTMLButtonElement;
const canvas=by("stage") as HTMLCanvasElement;
const pin=by("pin") as HTMLInputElement,slider=by("amount") as HTMLInputElement;
const reduced=matchMedia("(prefers-reduced-motion: reduce)").matches;
const key=location.hash.slice(1);
const clamp=T.MathUtils.clamp;
let gl:T.WebGLRenderer|undefined;
const surfaces=new Map<MobileMesh["parts"][number],{flat:T.BufferGeometry;wire?:T.EdgesGeometry}>();
function releaseScene(){
  for(const {flat,wire} of surfaces.values()){flat.dispose();wire?.dispose();}
  surfaces.clear();gl?.dispose();gl=undefined;
}
const icons:Record<string,string>={
  full:"M3 9V3H9 M15 3H21V9 M21 15V21H15 M9 21H3V15",
  reset:"M3 11a9 9 0 1 1 2 7 M3 4v7h7",
  door:"M3 21h18M6 21V3h12v18M6 3l9 2v16m-3-9v1",
  explode:"M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5",
  glass:"M2 12Q12-3 22 12Q12 27 2 12z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  size:"M3 21h18V3h-5v13H3z M16 7h2M16 11h2M12 16v2M8 16v2",
  play:"M6 3l14 9-14 9z",stop:"M6 4h3v16H6zM15 4h3v16h-3z",
};
function icon(id:string,text="",path=id){
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.setAttribute("viewBox","0 0 24 24");
  const line=document.createElementNS(svg.namespaceURI,"path");line.setAttribute("d",icons[path]);
  svg.append(line);btn(id).replaceChildren(svg,text);
}
function press(id:string,on:boolean){btn(id).setAttribute("aria-pressed",String(on));}
const axis=new T.Vector3(0,0,1);
function show(data:MobileMesh,spots:number[][]=[],select?:(id:number)=>void){
  const names=["箱体","左门板","右门板","安装板","内门","顶部组件","底座"];
  const [w,h,d]=data.size;
  const {door}=data, pair=door===2;
  if(!pair)names[door+1]="柜门";
  by("title").textContent=pair?"AE-202 · 双开门":door?"AE-101 · 右单门":"AE-101 · 左单门";
  by("outline").textContent=w+" × "+h+" × "+d+" mm";
  if(data.partial)by("foot").textContent="部分附件未展示 · 以确认图纸为准";
  if(gl?.getContext().isContextLost())releaseScene();
  const renderer=gl??=new T.WebGLRenderer({canvas,antialias:true,alpha:true,powerPreference:"low-power"});
  renderer.setClearColor(0,0);renderer.setPixelRatio(Math.min(devicePixelRatio||1,2));
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.1,100000);
  camera.up.copy(axis);
  scene.add(new T.HemisphereLight(0xf4fbff,0xa6bbc7,1.53));
  function light(value:number,color:number,x:number,y:number,z:number){
    const l=new T.DirectionalLight(color,value);l.position.set(x,y,z);scene.add(l);
  }
  light(1.75,0xfff9ee,-2,-4,6);light(1.04,0xe4f8ff,4,-2,1);light(1.26,0xf8ffff,2,3,3);
  const groups=data.motion.map(()=>new T.Group());
  const parts:T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>[]=[];
  const edges:T.LineSegments<T.EdgesGeometry,T.LineBasicMaterial>[]=[];
  const paint=[0xb8cbd5,0x75919e,0x304451,0xb99560];
  for(const chunk of data.parts){
    const [id,tone,positions,indices]=chunk;
    if(!surfaces.has(chunk)){
      const geo=new T.BufferGeometry();
      geo.setAttribute("position",new T.Float32BufferAttribute(positions,3));geo.setIndex(indices);
      const flat=geo.toNonIndexed();geo.dispose();
      flat.computeVertexNormals();flat.computeBoundingBox();
      const wire=indices.length<180000&&tone!==2?new T.EdgesGeometry(flat,38):undefined;
      surfaces.set(chunk,{flat,wire});
    }
    const {flat,wire}=surfaces.get(chunk)!;
    const material=new T.MeshStandardMaterial({color:paint[tone],metalness:tone===3?.31:.14,
      roughness:tone===2?.63:.42,side:T.DoubleSide,flatShading:true});
    const mesh=new T.Mesh(flat,material);
    mesh.userData.layer=id;mesh.userData.tone=tone;parts.push(mesh);
    groups[id].add(mesh);
    if(wire){
      const outline=new T.LineSegments(wire,new T.LineBasicMaterial({
        color:0x324f5e,transparent:true,opacity:.33,depthWrite:false}));
      outline.userData.layer=id;edges.push(outline);groups[id].add(outline);
    }
  }
  const used=groups.map((g,i)=>g.children.length?i:-1).filter(i=>i>=0);
  scene.add(...groups);
  const whole=new T.Box3(),boxes=groups.map(()=>new T.Box3()),tmp=new T.Box3();
  for(const p of parts)boxes[p.userData.layer].union(p.geometry.boundingBox!);
  for(const i of used)whole.union(boxes[i]);
  const origin=whole.getCenter(new T.Vector3()),radius=whole.getSize(new T.Vector3()).length();
  const pen=document.createElement("canvas");pen.width=pen.height=192;
  const ctx=pen.getContext("2d")!,shade=ctx.createRadialGradient(96,96,3,96,96,96);
  shade.addColorStop(0,"#36576650");shade.addColorStop(.55,"#36576629");shade.addColorStop(1,"#36576600");
  ctx.fillStyle=shade;ctx.fillRect(0,0,192,192);
  const tex=new T.CanvasTexture(pen);
  const shadow=new T.Mesh(new T.PlaneGeometry(w*2.3,d*2.7),new T.MeshBasicMaterial({
    map:tex,transparent:true,depthWrite:false}));
  shadow.position.set(origin.x,origin.y,whole.min.z-2);scene.add(shadow);
  const dims=new T.Group(),labelPoints:{p:T.Vector3;el:HTMLElement}[]=[];
  function dimension(start:T.Vector3,end:T.Vector3,dir:T.Vector3,value:string){
    const pts=[start,end,start.clone().sub(dir),start.clone().add(dir),end.clone().sub(dir),end.clone().add(dir)];
    dims.add(new T.LineSegments(new T.BufferGeometry().setFromPoints(pts),new T.LineBasicMaterial({color:0x15808c})));
    const el=document.createElement("span");el.textContent=value;by("labels").append(el);
    labelPoints.push({p:start.clone().lerp(end,.5),el});
  }
  const b=boxes[0], x=b.getCenter(new T.Vector3()).x-w/2,y=b.min.y,z=b.getCenter(new T.Vector3()).z-h/2;
  const gap=.076*Math.max(w,h,d),tick=.115*gap;
  const vec=(x:number,y:number,z:number)=>new T.Vector3(x,y,z);
  dimension(vec(x,y,z-gap),vec(x+w,y,z-gap),vec(0,0,tick),"宽 "+w);
  dimension(vec(x-gap,y,z),vec(x-gap,y,z+h),vec(tick,0,0),"高 "+h);
  dimension(vec(x+w+gap,y,z),vec(x+w+gap,y+d,z),vec(tick,0,0),"深 "+d);
  scene.add(dims);
  const home=door===1?-.5:.5;
  const goal={yaw:home,tilt:.24,zoom:1,panX:0,panY:0,open:0,spread:0,glass:0,dim:0};
  const initial={...goal},now={...initial};
  let raf=0,stamp=0,alive=true,focus=-1,playing=false,start=0,step=-1,manual=false;
  let width=1,height=1,baseTop=0,baseBottom=0,centerY=0,viewHeight=1;
  const cameraCenter=origin.clone(),viewBox=new T.Box3();
  const label=by("hint");
  let timeout=0;
  function note(text=""){
    clearTimeout(timeout);
    if(!text){label.classList.add("dim");return;}
    label.textContent=text;label.classList.remove("dim");
    timeout=window.setTimeout(()=>label.classList.add("dim"),2600);
  }
  const details=by("details"),spread=by("spread");
  const request=()=>{if(!raf&&alive&&!document.hidden&&!by("hall").hidden)raf=requestAnimationFrame(frame);};
  function resize(){
    const nextW=canvas.clientWidth,nextH=canvas.clientHeight;
    if(nextW<2||nextH<2)return;
    if(nextW!==width||nextH!==height){
      width=nextW;height=nextH;renderer.setSize(width,height,false);
    }
    baseTop=document.querySelector("header")!.getBoundingClientRect().bottom+4;
    baseBottom=by("dock").getBoundingClientRect().top-6;
    if(height<460 && width>height)baseTop=10;
    centerY=(baseTop+baseBottom)*.5;request();
  }
  const watches=new ResizeObserver(resize);
  watches.observe(canvas);watches.observe(by("dock"));
  window.addEventListener("resize",resize);
  function update(){
    press("door",!!goal.open);press("explode",!!goal.spread);press("glass",!!goal.glass);
    press("size",!!goal.dim);press("play",playing);press("focus",!details.hidden);
    icon("door",goal.open?"关门":"开门");
    icon("play",playing?"暂停演示":"自动演示",playing?"stop":"play");
    spread.hidden=!goal.spread||playing||!details.hidden;
    for(const el of details.querySelectorAll("button"))el.setAttribute("aria-pressed",String(Number(el.dataset.id)===focus));
    by("percent").textContent=slider.value+"%";
    resize();
  }
  function stop(){
    playing=false;step=-1;by("chapter").textContent="";manual=true;note();
  }
  let targetSpot:number[]|undefined;
  function overview(){
    targetSpot=undefined;focus=-1;goal.zoom=1;goal.panX=goal.panY=0;
  }
  function reset(){
    stop();overview();Object.assign(goal,initial);details.hidden=true;slider.value="83";update();
  }
  function inspect(i:number,spot?:number[]){
    stop();overview();goal.dim=0;targetSpot=spot;
    if(i>=0){
      focus=i;goal.glass=0;goal.spread=0;
      goal.open=Number(i===3||i===4);
      goal.yaw=i===5?.27:i===6?.37:home*.52;
      goal.tilt=i===5?.86:i===6?-.27:.15;
      if(i===3&&used.includes(4))goal.spread=1;
      note(names[i]);
    }else Object.assign(goal,initial);
    update();
  }
  for(const i of [-1,...used]){
    const el=document.createElement("button");el.textContent=i<0?"整柜":names[i];el.dataset.id=String(i);
    el.onclick=()=>inspect(i);details.append(el);
  }
  for(const k of ["full","reset"])icon(k);
  icon("explode","爆炸图");icon("glass","透视");icon("size","尺寸");
  btn("full").onclick=async()=>{
    try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();}
    catch{note("可横放手机，扩大展示区域");}
  };
  btn("reset").onclick=reset;
  btn("focus").onclick=()=>{stop();details.hidden=!details.hidden;if(details.hidden)overview();update();};
  btn("door").onclick=()=>{
    stop();overview();details.hidden=true;goal.open=1-goal.open;goal.dim=goal.spread=0;
    goal.yaw=goal.open?home*.18:home;goal.tilt=goal.open?.12:.24;update();
  };
  btn("glass").onclick=()=>{stop();goal.glass=1-goal.glass;update();};
  btn("size").onclick=()=>{
    stop();overview();details.hidden=true;goal.dim=1-goal.dim;goal.open=goal.spread=0;
    goal.yaw=.56;goal.tilt=.32;update();
  };
  btn("explode").onclick=()=>{
    stop();overview();details.hidden=true;goal.spread=goal.spread?0:Number(slider.value||83)/100;
    goal.dim=goal.open=0;goal.yaw=goal.spread?.42:home;goal.tilt=.25;update();
  };
  slider.oninput=()=>{stop();goal.spread=Number(slider.value)/100;by("percent").textContent=slider.value+"%";request();};
  slider.onchange=()=>{if(!goal.spread)slider.value="83";update();};
  const scenes=["整柜外观","外形尺寸","开门展示","内部空间","装配分层","整柜复原"];
  btn("play").onclick=()=>{
    if(playing){stop();update();return;}
    details.hidden=true;overview();manual=false;start=performance.now();playing=true;step=-1;note();update();
  };
  function tour(time:number){
    const t=(time-start)/1000;
    if(t>25){stop();update();return;}
    const i=[4.2,8,12,15.5,21.5,26].findIndex(n=>t<n);
    if(i!==step){
      step=i;by("chapter").textContent=scenes[i];
      Object.assign(goal,initial,{dim:Number(i===1),open:Number(i===2||i===3),spread:i===4?.95:0,
        tilt:[.23,.35,.15,.08,.26,.24][i],yaw:[home,.54,home*.24,-.05,.43,home][i],zoom:i===3?1.17:1});
      update();
    }
    if(!reduced && i===0)goal.yaw=home*Math.cos(t*.85);
  }

  const dir=vec(0,0,0),right=dir.clone(),up=dir.clone(),basis=new T.Matrix4();
  const keys=Object.keys(goal) as (keyof typeof goal)[];
  const projected=vec(0,0,0);
  function frame(time:number){
    raf=0;if(!alive||document.hidden||by("hall").hidden)return;
    if(playing)tour(time);
    const dt=clamp(time-stamp,4,48);stamp=time;
    let pending=false;
    for(const k of keys){
      const dist=goal[k]-now[k];
      if(reduced||Math.abs(dist)<.00045){now[k]=goal[k];continue;}
      const duration=k==="spread"||k==="open"?167:k==="glass"?87:manual?48:190;
      now[k]+=dist*(1-Math.exp(-dt/duration));pending=true;
    }
    const a=now.yaw,e=now.tilt;
    dir.set(Math.sin(a)*Math.cos(e),-Math.cos(a)*Math.cos(e),Math.sin(e));
    right.crossVectors(axis,dir).normalize();up.crossVectors(dir,right);
    basis.makeBasis(right,up,dir).transpose();
    viewBox.makeEmpty();
    for(const i of used){
      const [x,y,turn,dx,dy,dz]=data.motion[i];
      const g=groups[i],angle=T.MathUtils.degToRad(turn)*now.open;
      g.rotation.z=angle;
      g.position.set(x,y,0).applyAxisAngle(axis,angle).negate().add(vec(x,y,0))
        .addScaledVector(vec(dx,dy,dz),now.spread);
      g.updateMatrix();
      tmp.copy(boxes[i]).applyMatrix4(g.matrix).applyMatrix4(basis);
      if(targetSpot&&i===focus&&[0,1,5,7,9].includes(targetSpot[0])){
        const center=vec(targetSpot[2],targetSpot[3],targetSpot[4]).applyMatrix4(g.matrix).applyMatrix4(basis);
        tmp.setFromCenterAndSize(center,vec(1,1,1).multiplyScalar(Math.max(160,Math.max(h,w)*.33)));
      }
      if(focus<0||focus===i)viewBox.union(tmp);
    }
    for(const p of [...parts,...edges]){
      const id=p.userData.layer;
      const fade=focus>=0&&focus!==id?.94:id<=2?now.glass*.79:0;
      const alpha=p instanceof T.Mesh?1:.34;
      const see=fade>0||alpha<1;
      if(p.material.transparent!==see||p.material.depthWrite===see){
        p.material.transparent=see;p.material.depthWrite=!see;p.material.needsUpdate=true;
      }
      p.material.opacity=alpha*(1-fade);
    }
    shadow.material.opacity=focus===-1?(1-now.spread)*.8:0;
    const ext=viewBox.getSize(vec(0,0,0)),mid=viewBox.getCenter(vec(0,0,0));
    const target=right.clone().multiplyScalar(mid.x).addScaledVector(up,mid.y).addScaledVector(dir,mid.z);
    const available=Math.max(height*.28,baseBottom-baseTop);
    const ideal=Math.max(ext.x/width,ext.y/available,1e-4)*height*(1.12+now.dim*.35)/now.zoom;
    const k=reduced||viewHeight===1?1:1-Math.exp(-dt/(manual?48:130));
    viewHeight=T.MathUtils.lerp(viewHeight,ideal,k);cameraCenter.lerp(target,k);
    pending ||= Math.abs(ideal-viewHeight)>.07||cameraCenter.distanceToSquared(target)>.01;
    const unit=viewHeight/height;
    const anchor=cameraCenter.clone().addScaledVector(right,-now.panX*unit)
      .addScaledVector(up,(centerY-height/2+now.panY)*unit);
    camera.position.copy(anchor).addScaledVector(dir,Math.max(radius*6,3200));
    camera.lookAt(anchor);
    Object.assign(camera,{left:-width*unit/2,right:width*unit/2,top:viewHeight/2,bottom:-viewHeight/2});
    camera.updateProjectionMatrix();camera.updateMatrixWorld(true);
    const measured=!!goal.dim && now.open<.015 && now.spread<.012;
    dims.visible=measured;by("labels").hidden=!measured;
    if(measured){
      const placed:{x:number;y:number}[]=[];
      for(const tag of labelPoints){
        projected.copy(tag.p).project(camera);
        const x=clamp((1+projected.x)*width/2,44,width-44);
        let y=clamp((1-projected.y)*height/2,baseTop+13,baseBottom-13);
        for(const p of placed)if(Math.abs(x-p.x)<83 && Math.abs(y-p.y)<29)y+=y>centerY?-31:31;
        placed.push({x,y});
        tag.el.style.left=x+"px";tag.el.style.top=y+"px";
      }
    }
    renderer.render(scene,camera);
    if(pending||playing)request();
  }
  const fingers=new Map<number,{x:number;y:number}>();
  const ray=new T.Raycaster();
  let moved=false,down=0,dragX=0,dragY=0;
  function pan(dx:number,dy:number){
    goal.panX=clamp(goal.panX+dx,-width*.84,width*.84);goal.panY=clamp(goal.panY+dy,-height*.84,height*.84);
  }
  canvas.onpointerdown=e=>{
    if(fingers.size>=2)return;
    canvas.setPointerCapture(e.pointerId);fingers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    dragX=e.clientX;dragY=e.clientY;down=performance.now();moved=fingers.size===2;stop();update();
  };
  canvas.onpointermove=e=>{
    const p=fingers.get(e.pointerId);if(!p)return;
    const dx=e.clientX-p.x,dy=e.clientY-p.y;
    if(!moved && Math.hypot(e.clientX-dragX,e.clientY-dragY)>5)moved=true;
    if(fingers.size===1){
      goal.yaw+=dx*.009;goal.tilt=clamp(goal.tilt+dy*.008,-1.38,1.38);
    }else{
      const other=[...fingers.values()].find(f=>f!==p)!;
      const before=Math.hypot(p.x-other.x,p.y-other.y);
      if(before>12)goal.zoom=clamp(goal.zoom*Math.hypot(e.clientX-other.x,e.clientY-other.y)/before,.63,5);
      pan(dx*.5,dy*.5);
    }
    p.x=e.clientX;p.y=e.clientY;request();
  };
  canvas.onpointercancel=e=>{fingers.delete(e.pointerId);moved=true;};
  canvas.onlostpointercapture=e=>{fingers.delete(e.pointerId);};
  canvas.onpointerup=e=>{
    if(!fingers.delete(e.pointerId)||moved||performance.now()-down>450)return;
    ray.setFromCamera(new T.Vector2(2*e.clientX/width-1,1-2*e.clientY/height),camera);
    const hit=ray.intersectObjects(parts,false).find(r=>(r.object as typeof parts[number]).material.opacity>.35);
    if(hit){
      const n=hit.object.userData.layer;
      if(select&&!targetSpot){
        const nearby=spots.find(([id,layer,u,v,w])=>{
          if(n!==layer||id>2)return false;
          const q=vec(u,v,w).applyMatrix4(groups[layer].matrixWorld).project(camera);
          return Math.hypot((q.x+1)*width/2-e.clientX,(1-q.y)*height/2-e.clientY)<23;
        });
        if(nearby){select(nearby[0]);return;}
      }
      details.hidden=false;inspect(focus===n?-1:n);
    }
    else if(focus!==-1)reset();
  };
  canvas.onwheel=e=>{e.preventDefault();stop();goal.zoom=clamp(goal.zoom*Math.exp(-e.deltaY*.001),.63,5);update();};
  const resume=()=>{if(document.hidden){stop();cancelAnimationFrame(raf);raf=0;}else update();};
  document.addEventListener("visibilitychange",resume);
  if(by("tools").hidden)note("单指旋转　双指缩放　轻点部件看细节");
  update();
  function pause(){
    stop();update();
  }
  // Use this scene's geometry and camera fitting for a recorded move. Keep
  // labels, gestures and the customer's last orbit out of the recording.
  const movieCamera=camera.clone();
  const smooth=(x:number)=>T.MathUtils.smoothstep(x,0,1);
  function draw(ctx:CanvasRenderingContext2D,t:number){
    const opening=smooth((t-.82)/.62)*(1-smooth((t-1.68)/.51));
    const distance=smooth((t-2.08)/.6);
    const yaw=home*(1-.91*opening)+.32*Math.sin(2.35*t),elev=.26-.14*opening;
    const look=vec(Math.sin(yaw)*Math.cos(elev),-Math.cos(yaw)*Math.cos(elev),Math.sin(elev));
    const east=vec(0,0,0).crossVectors(axis,look).normalize();
    const north=vec(0,0,0).crossVectors(look,east);
    const matrix=new T.Matrix4().makeBasis(east,north,look).transpose(),box=new T.Box3();
    for(const i of used){
      const [u,v,turn,dx,dy,dz]=data.motion[i],g=groups[i],rotation=T.MathUtils.degToRad(turn)*opening;
      g.rotation.z=rotation;
      g.position.set(u,v,0).applyAxisAngle(axis,rotation).negate().add(vec(u,v,0)).addScaledVector(vec(dx,dy,dz),distance);
      g.updateMatrix();box.union(tmp.copy(boxes[i]).applyMatrix4(g.matrix).applyMatrix4(matrix));
    }
    const mid=box.getCenter(vec(0,0,0)),extent=box.getSize(vec(0,0,0));
    const target=east.multiplyScalar(mid.x).addScaledVector(north,mid.y).addScaledVector(look,mid.z);
    const half=Math.max(extent.x*.75,extent.y)*.62;
    movieCamera.position.copy(target).addScaledVector(look,Math.max(3200,radius*6));
    movieCamera.lookAt(target);
    Object.assign(movieCamera,{left:-half*4/3,right:half*4/3,top:half,bottom:-half});
    movieCamera.updateProjectionMatrix();
    dims.visible=false;shadow.material.opacity=.78*(1-distance);
    for(const p of parts){p.material.opacity=1;p.material.depthWrite=true;}
    for(const p of edges)p.material.opacity=.34;
    renderer.render(scene,movieCamera);
    ctx.drawImage(canvas,0,0,ctx.canvas.width,ctx.canvas.height);
    request();
  }
  return {draw,inspect,pause,dispose:()=>{
    alive=false;watches.disconnect();window.removeEventListener("resize",resize);cancelAnimationFrame(raf);clearTimeout(timeout);
    document.removeEventListener("visibilitychange",resume);
    scene.traverse(node=>{if(node instanceof T.Mesh||node instanceof T.Line){
      if(node.userData.layer==null)node.geometry.dispose();node.material.dispose();
    }});
    tex.dispose();
    for(const id of ["full","reset","focus","door","glass","size","explode","play"])btn(id).onclick=null;
    slider.oninput=slider.onchange=null;
    canvas.onpointerdown=canvas.onpointerup=canvas.onpointermove=canvas.onpointercancel=canvas.onlostpointercapture=canvas.onwheel=null;
    by("labels").replaceChildren();details.replaceChildren();
  }};
}

type MobileGallery=ReturnType<typeof galleryPhone>;
let phone:MobileGallery|undefined,dispose:(()=>void)|undefined,checking=false,expires=0;
let expiry=0,renewal=0,networkEpoch=0;
function shutdown(){
  networkEpoch++;
  dispose?.();dispose=undefined;phone=undefined;
  releaseScene();
  clearTimeout(expiry);clearTimeout(renewal);
}
function unavailable(text:string,renew=false,password=false){
  by("hall").hidden=true;by("welcome").hidden=false;by("notice").textContent=text;
  by("access").hidden=!password;by("retry").hidden=!renew;
  shutdown();
}
async function post(options:Record<string,unknown>,keepalive=false){
  const controller=new AbortController(),timer=window.setTimeout(()=>controller.abort(),18000);
  try{
    const response=await fetch("/exhibit/open",{method:"POST",cache:"no-store",credentials:"omit",
      referrerPolicy:"no-referrer",headers:{"Content-Type":"application/json"},keepalive,
      body:JSON.stringify({key,pin:pin.value,...options}),signal:controller.signal});
    return {status:response.status,reply:response.ok?await response.json():undefined};
  }finally{clearTimeout(timer);}
}
async function openView(){
  if(checking)return;
  if(!/^[a-f0-9]{48}$/.test(key))return unavailable("请从销售发来的完整链接或二维码进入。");
  const check=!!dispose,id=networkEpoch;
  checking=true;
  try{
    const {status,reply}=await post({check});
    if(id!==networkEpoch)return;
    if(status===401)return unavailable(pin.value?"访问码有误，请重新输入。":"请输入销售提供的访问码。",false,true);
    if(status===429)return unavailable("操作频繁，请稍后再试。",true);
    if(status===404||status===410)return unavailable("链接已过期或被撤销，请联系销售获取最新方案。");
    if(!reply)throw new Error();
    const left=Number(reply.ttl);
    if(!(left>0&&left<=2592000))return unavailable("展示已到期，请联系销售。");
    expires=Date.now()+left*1000;
    if(!check){
      by("welcome").hidden=true;by("hall").hidden=false;
      if(reply.gallery){
        phone=galleryPhone(reply.gallery,async(slot,piece)=>{
          const r=await post({check:true,piece:[slot,piece]});
          if(id!==networkEpoch)throw Error();
          if([404,410,401].includes(r.status))unavailable("链接已失效，请联系销售获取最新方案。");
          if(!r.reply||id!==networkEpoch)throw Error();
          return r.reply;
        },show,events=>{if(id===networkEpoch)void post({check:true,events},true).catch(()=>{});});
        dispose=phone.dispose;
      }else{
        try{dispose=show(reply.model).dispose;}
        catch{return unavailable("当前设备无法显示三维，请尝试用系统浏览器打开，或向销售索取视频。");}
      }
    }
    clearTimeout(expiry);clearTimeout(renewal);
    const end=()=>{if(Date.now()>=expires)unavailable("展示已到期，请联系销售。");};
    if(left<=86400)expiry=window.setTimeout(end,left*1000+5);
    renewal=window.setTimeout(()=>void openView(),30000);
  }catch{if(id===networkEpoch)unavailable("连接中断，请检查网络后重新连接。",true);}
  finally{
    checking=false;
    if(dispose&&!document.hidden&&by("hall").hidden){
      by("hall").hidden=false;window.dispatchEvent(new Event("resize"));
    }
  }
}
if(window.parent!==window&&!key){
  let assets:ExhibitAsset[]=[];
  window.addEventListener("message",event=>{
    if(event.source!==window.parent)return;
    const packet=event.data;
    if(packet?.type!=="nodo-gallery"&&packet?.type!=="nodo-appearance")return;
    by("welcome").hidden=true;by("hall").hidden=false;btn("full").hidden=true;
    try{
      if(packet.type==="nodo-appearance"){
        if(!dispose)dispose=show(packet.model).dispose;
        return;
      }
      if(packet.assets)assets=packet.assets;
      const meta={...packet.gallery,thumbs:assets.map(s=>s.thumb)};
      if(phone&&!packet.assets){phone.revise(meta);return;}
      if(dispose){dispose();releaseScene();}
      phone=galleryPhone(meta,async(slot,n)=>n===0?assets[slot].mesh:assets[slot].views[n-1],show);
      dispose=phone.dispose;
    }catch{unavailable("请重新打开手机展厅。");}
  });
  window.addEventListener("pagehide",shutdown,{once:true});
}else{
  by("access").onsubmit=e=>{e.preventDefault();void openView();};
  btn("retry").onclick=()=>location.reload();
  window.addEventListener("hashchange",()=>location.reload());
  document.addEventListener("visibilitychange",()=>{
    if(!dispose)return;
    by("hall").hidden=true;
    if(!document.hidden){
      if(Date.now()>=expires)unavailable("展示已到期，请联系销售。");
      else void openView();
    }
  });
  window.addEventListener("pageshow",e=>{if(e.persisted)location.reload();});
  void openView();
}
