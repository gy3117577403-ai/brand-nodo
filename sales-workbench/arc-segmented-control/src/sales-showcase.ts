import * as T from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { advance, closed, goalPose } from "./lock-motion";
import { inspect } from "./sales-inspection";
import type { SalesModel, Layer } from "./sales-scene";

export type ShotPose = {
  azimuth:number; elevation:number; door:number; expansion:number;
  close?:number; dimensions?:number; labels?:number;
};
export const hero:ShotPose={azimuth:.52,elevation:.246,door:0,expansion:0};
export const opened:ShotPose={...hero,azimuth:.092,elevation:.115,door:1};
export const diagram:ShotPose={...hero,azimuth:.435,elevation:.29,expansion:1,labels:1};
export const measured:ShotPose={...hero,azimuth:.59,elevation:.32,dimensions:1};
export type Legend={name:string; count:string; layer:Layer};
export function catalogue(model:SalesModel) {
  const both=model.spec.model==="AE-202";
  const layers=Array.from(model.roots.values());
  const rows:Legend[]=[];
  function add(layer:Layer,name:string,count="1 件") {
    if(layers.some(v=>v.layer===layer && v.major)) rows.push({layer,name,count});
  }
  add("body","箱体");add("left",both?"左门板":"外门板");add("right",both?"右门板":"外门板");
  add("inner","内门组件","1 套");add("mount","安装板");add("base","底座组件","1 套");
  if(layers.some(v=>v.layer==="roof"))rows.push({layer:"roof",name:"顶部附件",count:"1 组"});
  return rows;
}
const smooth=T.MathUtils.smoothstep;
const zAxis=new T.Vector3(0,0,1);
type Material=T.Material|T.Material[];
const vec=()=>new T.Vector3();

// A print camera holds only the material finish and references to the installed
// parts. The same physical rig runs synchronously and is restored before each await.
export function createShowcase(model:SalesModel) {
  const {base,spec,bounds}=model;
  const original=new Map<T.Material,T.Material>();
  const copy=(m:T.Material)=>{
    let material=original.get(m);
    if(!material){material=m.clone();original.set(m,material);}
    return material;
  };
  const draws:{node:T.Mesh|T.Line; print:Material; live:Material}[]=[];
  base.traverse(node=>{
    if(node instanceof T.Mesh || node instanceof T.Line) {
      const m:Material=node.material;
      draws.push({node,live:m,print:Array.isArray(m)?m.map(copy):copy(m)});
    }
  });
  const legend=catalogue(model);
  const parts=model.sample(closed,0,()=>inspect(model,document.createElementNS("http://www.w3.org/2000/svg","svg")));
  const release=model.retain();
  const camera=new T.OrthographicCamera(-1,1,1,-1,.1,80000);
  camera.up.copy(zAxis);
  const stage=new T.Scene();
  const center=bounds.getCenter(vec()), radius=bounds.getSize(vec()).length();
  const key=new T.DirectionalLight(0xfff9ef,1.48);
  const edge=new T.DirectionalLight(0xdceeff,1.05);
  edge.position.copy(center).addScaledVector(new T.Vector3(1.5,.87,1),radius);
  edge.target.position.copy(center);
  const ground=new T.Mesh(new T.PlaneGeometry(radius*12,radius*12),new T.ShadowMaterial({
    color:0x1c4556,transparent:true,opacity:.115,depthWrite:false
  }));
  ground.receiveShadow=true;
  key.castShadow=true;key.shadow.mapSize.set(1536,1536);
  key.shadow.normalBias=.65;key.shadow.bias=-.00028;
  stage.add(key,key.target,edge,edge.target,ground,new T.HemisphereLight(0xf9fcff,0xb9cfdb,1.17));
  const goal=goalPose(spec,true,false);
  const direction=new T.Vector3(-.5,-.68,2.7);
  const mat=new T.Matrix4(), spin=vec(),vertical=vec(), mid=vec();
  const outer=new T.Box3(),inner=new T.Box3(), local=new T.Box3();
  let renderer:T.WebGLRenderer|undefined, sky:T.WebGLRenderTarget|undefined;
  let disposed=false,previous="";
  function setup() {
    if(!renderer){
      renderer=new T.WebGLRenderer({alpha:true,antialias:true,powerPreference:"high-performance"});
      renderer.shadowMap.enabled=true; renderer.shadowMap.autoUpdate=false;
      renderer.shadowMap.type=T.PCFShadowMap;
      const room=new RoomEnvironment(), pm=new T.PMREMGenerator(renderer);
      try { sky=pm.fromScene(room,.055,.1,100,{size:64}); }
      finally { room.dispose(); pm.dispose(); }
      stage.environment=sky.texture;
      stage.environmentRotation.x=Math.PI/2;
      stage.environmentIntensity=.56;
    }
    if(renderer.getContext().isContextLost()) throw new Error("图形资源不足，请关闭多余的预览后重试。");
    return renderer;
  }
  function draw(ctx:CanvasRenderingContext2D,x:number,y:number,w:number,h:number,frame:ShotPose) {
    if(disposed) throw new Error("当前导出已结束。");
    const gl=setup();
    const px=Math.hypot(ctx.getTransform().a,ctx.getTransform().b);
    const W=Math.round(w*px),H=Math.round(h*px);
    if(gl.domElement.width!==W || gl.domElement.height!==H) {gl.setSize(W,H,false);previous="";}
    const {door,expansion,azimuth:a,elevation:e,close=0,dimensions=0,labels=0}=frame;
    const pose=door<=0?closed:door>=1?goal:advance(closed,goal,door*1150).at(-1)??closed;
    const signature=[door,expansion,a,e,close,dimensions].join("/");
    if(previous!==signature) model.sample(pose,expansion,()=>{
      const parent=base.parent;
      try {
        for(const d of draws){d.live=d.node.material;d.node.material=d.print;}
        stage.add(base);
        const box=parts.measure();
        const oblique=new T.Vector3(Math.sin(a)*Math.cos(e),-Math.cos(a)*Math.cos(e),Math.sin(e));
        spin.crossVectors(zAxis,oblique).normalize();
        vertical.crossVectors(oblique,spin).normalize();
        mat.makeBasis(spin,vertical,oblique).transpose();
        outer.makeEmpty();inner.makeEmpty();
        for(const p of parts.list){
          if(p.box.isEmpty())continue;
          local.copy(p.box).applyMatrix4(mat);
          outer.union(local);
          if(["inner","body","mount"].includes(p.layer))inner.union(local);
        }
        if(inner.isEmpty())inner.copy(outer);
        const aspect=w/h;
        function extent(b:T.Box3){const size=b.getSize(vec());return Math.max(size.x/aspect,size.y,1);}
        const gutter=.584+.10*dimensions+.044*expansion;
        const half=T.MathUtils.lerp(extent(outer)*gutter,extent(inner)*.587,close);
        outer.getCenter(mid).lerp(inner.getCenter(vec()),close);
        const anchor=spin.clone().multiplyScalar(mid.x).addScaledVector(vertical,mid.y).addScaledVector(oblique,mid.z);
        camera.position.copy(anchor).addScaledVector(oblique,5*radius);
        camera.lookAt(anchor);
        Object.assign(camera,{left:-half*aspect,right:half*aspect,top:half,bottom:-half});
        camera.updateProjectionMatrix();camera.updateMatrixWorld(true);
        const range=box.getSize(vec()).length()*.72;
        box.getCenter(key.target.position);
        key.position.copy(key.target.position).addScaledVector(direction,range);
        Object.assign(key.shadow.camera,{left:-range,right:range,top:range,bottom:-range,far:range*6});
        key.shadow.camera.updateProjectionMatrix();
        ground.position.copy(key.target.position);ground.position.z=box.min.z-1;
        ground.material.opacity=.105-expansion*.055;
        gl.shadowMap.needsUpdate=true;
        gl.render(stage,camera);
        cache.width=W;cache.height=H;
        cache.getContext("2d")!.drawImage(gl.domElement,0,0);
        previous=signature;
      } finally {
        stage.remove(base);
        if(parent)parent.add(base);
        for(const d of draws)d.node.material=d.live;
      }
    });
    ctx.save();ctx.translate(x,y);
    ctx.drawImage(cache,0,0,w,h);
    if(dimensions>0) {
      ctx.save();ctx.globalAlpha=dimensions;
      const scale=Math.min(w/695,h/490);
      ctx.scale(scale,scale);
      parts.dimensions(ctx,camera,w/scale,h/scale,false,0);
      ctx.restore();
    }
    if(labels>0){
      ctx.globalAlpha=labels;
      const r=Math.min(w/46,h/32);
      const points=legend.flatMap(({layer},index)=>{
        const group=parts.list.find(p=>p.layer===layer&&p.major&&!p.box.isEmpty()) ??
          parts.list.find(p=>p.layer===layer&&!p.box.isEmpty());
        if(!group)return [];
        const point=group.box.getCenter(vec()).project(camera);
        return [{x:(1+point.x)*w/2,y:(1-point.y)*h/2,n:index+1}];
      }).sort((l,r)=>l.x-r.x);
      points.forEach((p,i)=>{
        const left=(i+.5)*w/points.length;
        const bottom=i%2===1, top=bottom?h-2*r:2*r;
        ctx.strokeStyle="#277484";ctx.lineWidth=Math.max(1,r*.083);
        ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(p.x,top+(bottom?-2:2)*r);ctx.lineTo(left,top);ctx.stroke();
        for(const [u,v,R] of [[left,top,r],[p.x,p.y,.23*r]]) {
          ctx.fillStyle="#095968";ctx.strokeStyle="#fff";ctx.lineWidth=.12*r;
          ctx.beginPath();ctx.arc(u,v,R,0,2*Math.PI);ctx.fill();ctx.stroke();
        }
        ctx.fillStyle="white";ctx.textAlign="center";ctx.textBaseline="middle";
        ctx.font="600 "+r*1.12+"px Arial";ctx.fillText(String(p.n),left,top+.04*r);
      });
    }
    ctx.restore();
  }
  const cache=document.createElement("canvas");
  return {draw,legend,dispose(){
    if(disposed)return;disposed=true;
    release();
    ground.geometry.dispose();ground.material.dispose();key.shadow.dispose();
    for(const material of original.values())material.dispose();
    sky?.dispose();renderer?.dispose();renderer?.forceContextLoss();
    cache.width=cache.height=1;
  }};
}
export type Showcase=ReturnType<typeof createShowcase>;
export const easing=(n:number)=>smooth(n,0,1);
