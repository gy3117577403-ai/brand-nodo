import * as T from "three";
import {RoomEnvironment} from "three/addons/environments/RoomEnvironment.js";
import type {Lens,Pin,Site,Plan} from "./sales-studio";
import {display,type Source} from "./studio-display";
import {room} from "./studio-site";

export type Mode="one"|"pair"|"reveal";
export type Side={source:Source;plan:Plan};
export type Shot={sides:Side[];mode:Mode;ratio:number;highlight:boolean;lens:Lens;site:Site;focus:string;
  pins:Pin[];instant:boolean};
type View={source:Source;scene:T.Scene;model:ReturnType<typeof display>;camera:T.OrthographicCamera;
  key:string;world:ReturnType<typeof room>;light:T.DirectionalLight;rect:{x:number;w:number}};
const newVec=()=>new T.Vector3();
export function stage(canvas:HTMLCanvasElement,ink:HTMLCanvasElement,pinLayer:HTMLElement){
  const gl=new T.WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:"high-performance"});
  const environment=new RoomEnvironment(),pmrem=new T.PMREMGenerator(gl);
  const lightbox=pmrem.fromScene(environment,.055,.1,100,{size:64});environment.dispose();pmrem.dispose();
  const ctx=ink.getContext("2d")!,views:View[]=[];
  const reduced=matchMedia("(prefers-reduced-motion: reduce)");
  let w=0,h=0,frame=0,last=0,state:Shot|undefined,pose:Lens|undefined,opened=0,spread=0,clear=0;
  gl.autoClear=false;
  const siteKey=(s:Site)=>JSON.stringify([s.mode,s.figure,s.grid,s.aisle,s.wallHeight,s.clearance]);
  function mount(source:Source,site:Site){
    const scene=new T.Scene(),model=display(source,scene);
    const light=new T.DirectionalLight(0xfffcf5,1.86),rim=new T.DirectionalLight(0xc4e7ff,1.05);
    const center=model.closedBox.getCenter(newVec()),r=model.closedBox.getSize(newVec()).length();
    light.target.position.copy(center);light.position.copy(center).addScaledVector(new T.Vector3(-.8,-1.26,1.98),r);
    rim.target.position.copy(center);rim.position.copy(center).addScaledVector(new T.Vector3(2,.6,1.15),r);
    scene.add(light,light.target,rim,rim.target,new T.HemisphereLight(0xf3fbff,0xb4c8d5,1.13));
    scene.environment=lightbox.texture;scene.environmentRotation.x=Math.PI/2;scene.environmentIntensity=.72;
    const camera=new T.OrthographicCamera(-1,1,1,-1,1,200000);camera.up.set(0,0,1);
    const world=room(source,model.closedBox,site);scene.add(world.group);
    return {source,scene,model,camera,key:siteKey(site),world,light,rect:{x:0,w:1}};
  }
  function release(v:View){v.world.dispose();v.model.dispose();v.light.shadow.dispose();v.scene.clear();}
  function redraw(){if(!frame&&w&&h&&state)frame=requestAnimationFrame(draw);}
  function resize(){
    w=canvas.clientWidth;h=canvas.clientHeight;
    if(!w||!h)return;
    const dpr=Math.min(2,devicePixelRatio||1,4096/w,4096/h);
    gl.setPixelRatio(dpr);gl.setSize(w,h,false);ink.width=canvas.width;ink.height=canvas.height;
    ctx.setTransform(dpr,0,0,dpr,0,0);redraw();
  }
  const observer=new ResizeObserver(resize);observer.observe(canvas);resize();
  const right=newVec(),vertical=newVec(),dir=newVec(),up=new T.Vector3(0,0,1),matrix=new T.Matrix4();
  const project=(v:View,point:T.Vector3)=>{
    const p=point.project(v.camera);
    return {x:v.rect.x+(p.x+1)*v.rect.w/2,y:(1-p.y)*h/2};
  };
  function labels(v:View){
    const area=v.model.closedBox;
    const {min,max}=area;
    const size="size" in v.source?v.source.size:[v.source.spec.width,v.source.spec.height,v.source.spec.depth];
    const point=(x:number,y:number,z:number)=>project(v,new T.Vector3(x,y,z));
    function line(a:{x:number;y:number},b:{x:number;y:number},value:number){
      const d=Math.hypot(a.x-b.x,a.y-b.y);if(d<43)return;
      ctx.lineWidth=1.2;ctx.strokeStyle="#0c7785";ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();
      const x=(a.x+b.x)/2,y=(a.y+b.y)/2;
      const title=value+" mm";
      ctx.font="600 12px system-ui";const len=ctx.measureText(title).width+14;
      ctx.fillStyle="#f9fffff2";ctx.beginPath();ctx.roundRect(x-len/2,y-11,len,22,7);ctx.fill();
      ctx.fillStyle="#075963";ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillText(title,x,y);
    }
    const pad=area.getSize(newVec()).length()*.055;
    const edgeA=point(min.x,min.y,min.z-pad),edgeB=point(max.x,min.y,min.z-pad);
    line(edgeA,edgeB,size[0]);line(edgeB,point(max.x,max.y,min.z-pad),size[2]);
    line(point(min.x-pad,min.y,min.z),point(min.x-pad,min.y,max.z),size[1]);
  }
  function draw(now:number){
    frame=0;
    if(!state||!pose||!w||!h)return;
    if(!views.length){gl.setScissorTest(false);gl.clear();ctx.clearRect(0,0,w,h);last=0;return;}
    const ms=last?Math.min(now-last,54):17;last=now;
    const {lens,mode,ratio}=state;
    let move=false;
    const lerp=(a:number,b:number,delta:number)=>{
      if(reduced.matches||Math.abs(a-b)<=delta)return b;
      move=true;return a+Math.sign(b-a)*delta;
    };
    const approach=(a:number,b:number)=>{
      if(reduced.matches||state?.instant||Math.abs(a-b)<.0005)return b;
      move=true;return T.MathUtils.lerp(a,b,1-Math.exp(-ms/89));
    };
    for(const key of ["az","el","zoom","x","y"] as const)pose[key]=approach(pose[key],lens[key]);
    if(!spread||!lens.open)opened=lerp(opened,Number(lens.open),ms/1210);
    spread=lerp(spread,Number(!opened&&lens.spread),ms/900);
    clear=lerp(clear,Number(lens.clear),ms/285);
    if((lens.open&&opened<1)||(lens.spread&&spread<1))move=true;
    const {az,el,zoom}=pose;
    dir.set(Math.sin(az)*Math.cos(el),-Math.cos(az)*Math.cos(el),Math.sin(el));
    right.crossVectors(up,dir).normalize();vertical.crossVectors(dir,right).normalize();
    matrix.makeBasis(right,vertical,dir).transpose();
    const pair=mode==="pair"&&views.length===2,slide=mode==="reveal"&&views.length===2;
    const vw=pair?w/2:w;
    const universe=new T.Box3();
    for(const [i,v] of views.entries()){
      v.model.transform(opened,spread);
      v.model.finish(state.sides[i].plan,state.highlight?state.sides[1-i]?.plan:undefined,clear,state.focus);
      universe.union(v.model.box).union(v.world.extent);
    }
    const aligned=universe.applyMatrix4(matrix),span=aligned.getSize(newVec()),mid=aligned.getCenter(newVec());
    const half=(lens.size?.68:.57)*Math.max(span.x*h/vw,span.y,1)/zoom;
    const center=right.clone().multiplyScalar(mid.x-pose.x*half*2*vw/h)
      .addScaledVector(vertical,mid.y+pose.y*half*2).addScaledVector(dir,mid.z);
    gl.setScissorTest(false);gl.clear();gl.setScissorTest(true);ctx.clearRect(0,0,w,h);
    for(const [i,v] of views.entries()){
      const x=pair?i*vw:0,clip=slide?Math.round(w*ratio):vw;
      const left=slide?i*clip:x,width=slide&&i?w-clip:clip;
      v.rect={x,w:vw};
      gl.setViewport(x,0,vw,h);gl.setScissor(left,0,width,h);
      const cam=v.camera;
      cam.position.copy(center).addScaledVector(dir,90000);
      cam.lookAt(center);Object.assign(cam,{left:-half*vw/h,right:half*vw/h,top:half,bottom:-half});
      cam.updateProjectionMatrix();cam.updateMatrixWorld(true);
      gl.render(v.scene,cam);
      if(lens.size){
        ctx.save();ctx.beginPath();ctx.rect(left,0,width,h);ctx.clip();labels(v);ctx.restore();
      }
    }
    for(const b of pinLayer.querySelectorAll<HTMLElement>("[data-pin]")){
      const spot=state.pins.find(p=>p.id===b.dataset.pin)?.spot;
      const v=views[0],pos=spot&&v.model.point(spot);
      if(!pos){b.hidden=true;continue;}
      const p=project(v,pos);
      b.hidden=p.x<0||p.x>(slide?w*ratio:vw)||p.y<0||p.y>h;
      b.style.transform="translate3d("+Math.round(p.x-11)+"px,"+Math.round(p.y-11)+"px,0)";
    }
    if(move)redraw();else last=0;
  }
  return {
    update(next:Shot){
      while(views.length>next.sides.length)release(views.pop()!);
      next.sides.forEach(({source},i)=>{
        let v=views[i];
        if(v?.source!==source){
          if(v)release(v);v=views[i]=mount(source,next.site);
        }else if(v.key!==siteKey(next.site)){
          v.scene.remove(v.world.group);v.world.dispose();v.key=siteKey(next.site);
          v.world=room(source,v.model.closedBox,next.site);v.scene.add(v.world.group);
        }
      });
      state=next;pose??={...next.lens};redraw();
    },
    hit(x:number,y:number){
      const v=views[0];
      if(!v||x>v.rect.w||state?.mode==="reveal"&&x>w*state.ratio)return;
      return v.model.hit(2*x/v.rect.w-1,1-y*2/h,v.camera);
    },
    dispose(){
      cancelAnimationFrame(frame);observer.disconnect();views.forEach(release);lightbox.dispose();gl.dispose();
    }
  };
}
