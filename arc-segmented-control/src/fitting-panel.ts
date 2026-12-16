import * as T from "three";
import type { CabinetHole } from "./engineering-api";
import { bounds, touches } from "./lock-pattern";

// CAD face U points toward the outside hinge on the left leaf, and is reversed
// on a right leaf. Sketch in drawing coordinates and orient the whole face once.
export function opening(h:CabinetHole) {
  const p=new T.Path(), {u,v}=h;
  if (h.type==="profile") {
    h.contour.forEach(([x,y,b],i)=>{
      if (!i) p.moveTo(x+u,y+v);
      const [ex,ey]=h.contour[(i+1)%h.contour.length];
      if (Math.abs(b)<1e-9) { p.lineTo(ex+u,ey+v); return; }
      const k=(1-b*b)/(4*b), cx=(x+ex)/2-(ey-y)*k, cy=(y+ey)/2+(ex-x)*k;
      const start=Math.atan2(y-cy,x-cx);
      p.absarc(u+cx,v+cy,Math.hypot(x-cx,y-cy),start,start+4*Math.atan(b),b<0);
    });
  } else if (h.type==="circle") p.absarc(u,v,h.diameter/2,0,Math.PI*2);
  else {
    const a=h.width/2,b=h.height/2;
    if(h.type==="rectangle") {
      p.moveTo(u-a,v-b); p.lineTo(u+a,v-b); p.lineTo(u+a,v+b); p.lineTo(u-a,v+b);
    } else if (a>b) {
      p.absarc(u+a-b,v,b,-Math.PI/2,Math.PI/2);
      p.absarc(u-a+b,v,b,Math.PI/2,Math.PI*1.5);
    } else {
      p.absarc(u,v+b-a,a,0,Math.PI);
      p.absarc(u,v-b+a,a,Math.PI,2*Math.PI);
    }
  }
  p.closePath();
  return p;
}

export function piercedPanel(w:number,h:number,t:number,right:boolean,holes:CabinetHole[]) {
  const s=new T.Shape();
  s.moveTo(0,0); s.lineTo(w,0); s.lineTo(w,h); s.lineTo(0,h); s.closePath();
  // The engineering kernel handles manual edge/union cuts. Never feed intersecting
  // rings to the lightweight triangulator or modify the imported source geometry.
  const accepted:CabinetHole[]=[];
  for (const hole of holes) {
    const {a,b}=bounds(hole);
    if (hole.u<=a || hole.u>=w-a || hole.v<=b || hole.v>=h-b || accepted.some(c=>touches(c,hole))) continue;
    accepted.push(hole);
    s.holes.push(opening(hole));
  }
  const g=new T.ExtrudeGeometry(s,{depth:t,bevelEnabled:false,curveSegments:24});
  g.rotateX(Math.PI/2);
  if (right) { g.rotateZ(Math.PI); g.translate(w,0,0); }
  else g.translate(0,t,0);
  g.userData.omitted=holes.length-accepted.length;
  return g;
}
