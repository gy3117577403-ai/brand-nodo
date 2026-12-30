import * as T from "three";
import type { Part } from "./sales-inspection";
import type { SalesModel } from "./sales-scene";

type Point = { x: number; y: number };
type Area = ReturnType<typeof bounds>;
const bounds = (x:number,y:number,w:number,h:number) => ({x:x-w/2,y:y-h/2,w,h});
const mm = (n:number) => Number(n.toFixed(1)) + " mm";
const xy = (b:T.Box3) => {
  const d = b.getSize(new T.Vector3());
  return Number(d.x.toFixed(1)) + " × " + mm(d.z);
};

// Sample the installed assembly, before any inspection pose is applied. This is a
// local ray from the plate face, never a guarantee of equipment clearance.
export function dimensions(model:SalesModel, list:Part[], solids:Map<T.Mesh,Part>) {
  const {width, height, depth, model:kind} = model.spec;
  const casing = new T.Box3(new T.Vector3(),new T.Vector3(width,depth,height));
  const installed = new Map(list.map(p => [p,p.box.clone()]));
  const mount = list.find(p => p.major && p.layer === "mount" && !p.box.isEmpty());
  const plate = mount && installed.get(mount);
  function sample() {
    if (!plate || !mount) return;
    const meshes = [...solids.keys()];
    const center = plate.getCenter(new T.Vector3());
    const ray = new T.Raycaster();
    for (const ratio of kind === "AE-202" ? [.3,.7] : [.5]) {
      const start = new T.Vector3(T.MathUtils.lerp(plate.min.x,plate.max.x,ratio),0,center.z);
      ray.set(start,new T.Vector3(0,1,0));
      const face = ray.intersectObjects(meshes.filter(m => solids.get(m) === mount),false)[0];
      if (!face) continue;
      ray.set(face.point,new T.Vector3(0,-1,0));
      const hit = ray.intersectObjects(meshes.filter(m => solids.get(m) !== mount),false)[0];
      if (hit && hit.distance > .1 && hit.point.y >= 0 && hit.distance < depth)
        return {anchor:face.point, distance:hit.distance};
    }
  }
  const spacing=sample();
  return (ctx:CanvasRenderingContext2D, camera:T.Camera, w:number, h:number, open:boolean, level:number, focus?:Part, highlight?:number) => {
    const scale = T.MathUtils.clamp(Math.min(w/710,h/420),.88,1.25);
    const screen = (v:T.Vector3):Point => {
      const p=v.clone().project(camera);
      return {x:(1+p.x)*w/2, y:(1-p.y)*h/2};
    };
    const used:Area[]=[];
    ctx.save();
    ctx.font="600 "+(scale*12)+"px 'Segoe UI','Microsoft YaHei UI',sans-serif";
    ctx.textAlign="center"; ctx.textBaseline="middle";
    ctx.lineWidth=1.1*scale; ctx.lineCap="round";
    function place(text:string,x:number,y:number,clamp=false) {
      const tw=ctx.measureText(text).width+15*scale, th=23*scale;
      if (clamp) {
        x=T.MathUtils.clamp(x,tw/2+4,w-tw/2-4);
        y=T.MathUtils.clamp(y,th/2+4,h-th/2-4);
      }
      const a=bounds(x,y,tw,th);
      if (a.x<2 || a.y<2 || a.x+tw>w-2 || a.y+th>h-2 ||
        used.some(b=>a.x<b.x+b.w+4 && a.x+a.w+4>b.x && a.y<b.y+b.h+4 && a.y+a.h+4>b.y)) return;
      used.push(a);
      return () => {
        ctx.beginPath();ctx.roundRect(a.x,a.y,tw,th,7*scale);
        ctx.fillStyle="rgba(249,254,255,.97)";ctx.fill();
        ctx.strokeStyle="#a9cfd5";ctx.stroke();
        ctx.fillStyle="#075c69";ctx.fillText(text,x,y+.4);
      };
    }
    function line(a:Point,b:Point) {
      ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y);
    }
    function axis(box:T.Box3, index:number, text:string) {
      const center=screen(box.getCenter(new T.Vector3()));
      const options=[];
      for(let i=0;i<8;i++) {
        if (i&(1<<index)) continue;
        const a3=new T.Vector3(i&1?box.max.x:box.min.x,i&2?box.max.y:box.min.y,i&4?box.max.z:box.min.z);
        const a=screen(a3), b=screen(a3.setComponent(index,box.max.getComponent(index)));
        const len=Math.hypot(b.x-a.x,b.y-a.y);
        if (len<20) return;
        const x=(a.x+b.x)/2,y=(a.y+b.y)/2;
        const nx=(b.y-a.y)/len,ny=(a.x-b.x)/len;
        const dot=nx*(x-center.x)+ny*(y-center.y);
        const dir=dot<0?-1:1;
        options.push({a,b,x,y,nx:nx*dir,ny:ny*dir,score:Math.abs(dot)+(index===0?y:-y)*.016});
      }
      for (const {a,b,x,y,nx,ny} of options.sort((a,b)=>b.score-a.score)) {
        const shift=(p:Point,d:number)=>({x:p.x+nx*d*scale,y:p.y+ny*d*scale});
        const A=shift(a,18),B=shift(b,18);
        const tag=place(text,x+nx*22*scale,y+ny*22*scale,true);
        if (!tag) continue;
        ctx.save();
        if(highlight!==undefined){
          if(index!==highlight)ctx.globalAlpha=.37;
          else ctx.lineWidth=2.25*scale;
        }
        ctx.beginPath();line(shift(a,3),shift(a,24));line(shift(b,3),shift(b,24));line(A,B);
        for(const p of [A,B]) line({x:p.x+(-nx+ny)*4*scale,y:p.y+(-ny-nx)*4*scale},
          {x:p.x+(nx-ny)*4*scale,y:p.y+(ny+nx)*4*scale});
        ctx.strokeStyle=highlight===index?"#0098a2":"#167988";ctx.stroke();tag();ctx.restore();return;
      }
    }
    function pointTag(p:Point,text:string,off=0) {
      if (p.x<0 || p.y<0 || p.x>w || p.y>h) return;
      for (const n of [0,-1,1,-2,2]) {
        const tag=place(text,p.x,p.y+(off+n*28)*scale,true);
        if(tag){tag();return;}
      }
    }
    if (focus) {
      const original=installed.get(focus);
      if (original) {
        const d=original.getSize(new T.Vector3());
        pointTag({x:w/2,y:h-20}, "外包尺寸  "+[d.x,d.z,d.y].map(v=>Number(v.toFixed(1))).join(" × ")+" mm");
      }
    } else if (level>.12) {
      for (const part of list) {
        const ref=installed.get(part);
        if (!ref || !part.major || part.box.isEmpty()) continue;
        const name=part.layer==="body"?"箱体":part.name;
        pointTag(screen(part.box.getCenter(new T.Vector3())),name+"  "+xy(part.layer==="body"?casing:ref));
      }
    } else if (open && plate && mount) {
      const d=plate.getSize(new T.Vector3());
      axis(plate,0,"板宽 "+mm(d.x));axis(plate,2,"板高 "+mm(d.z));
      if (spacing) {
        const p=screen(spacing.anchor);
        ctx.beginPath();ctx.arc(p.x,p.y,3.5*scale,0,Math.PI*2);
        ctx.fillStyle="#0f7b85";ctx.fill();ctx.strokeStyle="white";ctx.stroke();
        pointTag(p,"此处板前间距 "+mm(spacing.distance),-22);
      }
    } else {
      axis(casing,0,"宽 "+mm(width));axis(casing,2,"高 "+mm(height));axis(casing,1,"深 "+mm(depth));
    }
    ctx.restore();
  };
}
