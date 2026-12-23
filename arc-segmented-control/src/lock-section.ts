import * as T from "three";
import type { Mount } from "./fitting-layout";
import { kindOf } from "./lock-pattern";

// Intersect the displayed triangles with a door-local plane. This includes the
// current folds, manual holes and swinging neighbours, not a stock lock diagram.
function slice(ctx:CanvasRenderingContext2D,mesh:T.Mesh,view:T.Matrix4,scale:number) {
  const g=mesh.geometry, positions=g.getAttribute("position");
  if(!positions)return;
  const matrix=new T.Matrix4().multiplyMatrices(view,mesh.matrixWorld);
  if(!g.boundingBox)g.computeBoundingBox();
  const bounds=g.boundingBox!.clone().applyMatrix4(matrix);
  if(bounds.min.z>0||bounds.max.z<0||bounds.max.x< -120||bounds.min.x>120||bounds.min.y>110||bounds.max.y< -110)return;
  const v=[new T.Vector3(),new T.Vector3(),new T.Vector3()];
  const index=g.index,count=index?.count??positions.count;
  const stroke=new Path2D(), fill=new Path2D();
  const center=bounds.getCenter(new T.Vector3());
  for(let i=0;i<count;i+=3) {
    for(let j=0;j<3;j++)v[j].fromBufferAttribute(positions,index?index.getX(i+j):i+j).applyMatrix4(matrix);
    if((v[0].z<0)===(v[1].z<0) && (v[0].z<0)===(v[2].z<0))continue;
    // XOR a triangle fan per mesh. Nested loops leave through holes unfilled.
    let first=true;
    fill.moveTo(center.x,center.y);
    for(let j=0;j<3;j++) {
      const a=v[j],b=v[(j+1)%3];
      if((a.z<0)===(b.z<0))continue;
      const t=a.z/(a.z-b.z);
      const x=a.x+(b.x-a.x)*t,y=a.y+(b.y-a.y)*t;
      if(first)stroke.moveTo(x,y);else stroke.lineTo(x,y);
      first=false;
      fill.lineTo(x,y);
    }
    fill.closePath();
  }
  const material=mesh.material as T.MeshStandardMaterial;
  const hot=material.emissive?.getHex();
  ctx.fillStyle=hot?"#e86c52":material.color?.getStyle()??"#c3d2dc";
  ctx.fill(fill,"evenodd");
  ctx.lineWidth=.88/scale;
  ctx.strokeStyle=hot?"#bb391f":"#395367";
  ctx.stroke(stroke);
}

export function paintSection(canvas:HTMLCanvasElement,base:T.Group,leaf:T.Group,m:Mount,w:number,h:number) {
  const ctx=canvas.getContext("2d");
  if(!ctx)return;
  const dpi=Math.min(window.devicePixelRatio||1,2);
  if(canvas.width!==Math.round(w*dpi))canvas.width=Math.round(w*dpi);
  if(canvas.height!==Math.round(h*dpi))canvas.height=Math.round(h*dpi);
  ctx.setTransform(dpi,0,0,dpi,0,0);
  ctx.clearRect(0,0,w,h);
  const big=kindOf(m)==="MS821"||!!m.lockFrame,right=m.hand==="right";
  // Small offsets avoid coplanar triangles on the symmetry plane.
  const plane=big ? new T.Matrix4().set(0,1,0,0, 0,0,-1,m.y, 1,0,0,-m.x-.07, 0,0,0,1)
    :new T.Matrix4().makeTranslation(-m.x,0,-m.y-.07);
  plane.multiply(leaf.matrixWorld.clone().invert());
  const scale=big?Math.min((w-40)/95,Math.max(125,h-126)/145):
    Math.min((w-40)/112,Math.max(108,h-134)/64);
  const x=w/2+(big?-12:(right?16:-16))*scale, y=h/2-(big?0:11)*scale;
  ctx.save();
  ctx.beginPath();ctx.rect(10,57,w-20,h-120);ctx.clip();
  ctx.translate(x,y);ctx.scale(scale,scale);
  base.traverseVisible(o=>{if(o instanceof T.Mesh)slice(ctx,o,plane,scale);});
  ctx.restore();
  ctx.save();
  ctx.strokeStyle="#46768788";ctx.lineWidth=1;ctx.setLineDash([7,5,2,5]);
  ctx.beginPath();
  const cy=y+(m.lockFrame?0:m.rotation===2?-15:15)*scale;
  if(big){ctx.moveTo(Math.max(15,x-26*scale),cy);ctx.lineTo(Math.min(w-15,x+39*scale),cy);}
  else {ctx.moveTo(x,y-13*scale);ctx.lineTo(x,y+32*scale);}
  ctx.stroke();
  ctx.restore();
  ctx.font="600 12px system-ui, sans-serif";ctx.textAlign="center";ctx.textBaseline="middle";
  const label=(text:string,u:number,v:number)=>{
    const width=ctx.measureText(text).width+18;
    ctx.fillStyle="rgba(250,253,254,.95)";
    ctx.beginPath();ctx.roundRect(u-width/2,v-11,width,22,6);ctx.fill();
    ctx.fillStyle="#294d5a";ctx.fillText(text,u,v);
  };
  if(big) {
    label("门外",Math.max(35,x-26*scale),76);
    label("门内",Math.min(w-35,x+45*scale),76);
  } else {
    label("门外",w/2,Math.max(75,y-14*scale));
    label("门内",w/2,Math.min(h-78,y+36*scale));
  }
  return {x,y,scale};
}
