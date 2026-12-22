import type {RuleField, RoofRules} from "./cabinet-roof-rules";

type P=[number,number,number];
export type Callout={
  bottomCut?:boolean;key:RuleField; label:string; a:P; b:P; tip?:P; dots:P[]; box:P[];
  angle:[number,number]; supports:boolean;
};
export type Ruler=Callout & {layer:{readonly current:SVGSVGElement|null}};
export function measureRoof(data:RoofRules,key:RuleField):Callout{
  const {dims,top,edges,drop,plates}=data;
  const left=-edges.left, right=left+top.width, front=-edges.front, back=front+top.depth;
  const z=dims.height, floor=z-drop, high=floor+top.height, low=floor+top.low!;
  const holes=top.points.map(p=>[p.x,p.y,z] as P).sort((a,b)=>a[1]-b[1]||a[0]-b[0]);
  const row=data.lines.find(m=>m.key===key);
  const label=row?row.name+" "+row.value+" mm":"固定板与柜顶贴合";
  const plate=plates.find(p=>p.role==="right")!;
  const axis=right-plate.left-plate.width/2, begin=back-plate.front-plate.length;
  let a:P=[left,front,high],b:P=[right,front,high],angle:[number,number]=[.11,.78];
  let x1=left,x2=right,y1=front,y2=back,z1=floor-50,z2=high;
  let dots:P[]=[],tip:P|undefined;
  const supports=key==="support"||key==="pitchX"||key==="pitchY"||key==="seat";
  if(key==="spanY"){
    a=[right,front,high];b=[right,back,high];tip=[right,back,low];angle=[.85,1.15];
    x1=right-Math.min(top.width,top.depth*1.25);
  }else if(key==="pitchX"||key==="pitchY"){
    angle=[0,Math.PI/2-.0001];dots=holes;
    a=holes[key==="pitchX"?0:1]; b=holes[key==="pitchX"?1:3];
  }else if(key==="support"){
    angle=[.12,1.14];a=[axis,begin,z];b=[axis,back-plate.front,z];dots=holes;
  }else if(key==="seat"){
    angle=[.43,.48];
    const [x,y]=holes[1];
    a=[x,y,z];b=[axis,y+plate.slotLength,z];dots=[a];
    x1=x-99;x2=x+48;y1=y-63;y2=y+130;z1=z-56;z2=high;
  }else if(key==="front"||key==="rear"){
    const rear=key==="rear",y=rear?back:front;
    angle=[rear?Math.PI-.54:.58,.15];a=[right,y,floor];b=[right,y,rear?low:high];
    x1=right-126;y1=rear?back-116:front;y2=rear?back:front+116;z1=floor-24;z2=b[2]+17;
  }
  const box:P[]=[];
  for(const x of [x1,x2])for(const y of [y1,y2])for(const h of [z1,z2])box.push([x,y,h]);
  return {key,label,a,b,dots,box,angle,supports};
}

// Screen-space linework uses the same camera matrix as the cabinet on every
// frame, including pointer rotation, wheel zoom and interrupted camera moves.
export function projectMeasure(m:Ruler,w:number,h:number,project:(p:P)=>number[]){
  const svg=m.layer.current;
  if(!svg)return;
  const [tips,leaders,dimension,ends,caption]=Array.from(svg.children);
  const [x,y]=project(m.a),[u,v]=project(m.b);
  const dx=u-x,dy=v-y,l=Math.hypot(dx,dy)||1;
  const side=m.key==="spanY"||m.key==="pitchY"||m.key==="front"?1:-1;
  const horizontal=m.key==="spanX"||m.key==="pitchX";
  const dir=horizontal?(dx>0?1:-1):(dy>0?-1:1)*side;
  const nx=-dy/l*dir, ny=dx/l*dir;
  const head=m.key==="seat";
  const delta=head?0:Math.min(34,w*.072);
  const ax=x+nx*delta, ay=y+ny*delta, bx=u+nx*delta, by=v+ny*delta;
  const midX=(ax+bx)/2,midY=(ay+by)/2;
  const tag=Math.min(w-18,Math.max(126,Math.round(Array.from(m.label).reduce((n,c)=>n+(c.charCodeAt(0)>127?13:7.7),28))));
  const clamp=(v:number,min:number,max:number)=>Math.max(min,Math.min(max,v));
  const towardCenter=m.key==="pitchY"?-1:1;
  const offsetX=head?-(tag/2+16):horizontal?0:nx*(tag/2+14)*towardCenter;
  // Stay clear of the toolbar, the projected ends and every marked hole.
  const [tx,ty]=m.tip?project(m.tip):[u,v];
  const dots=m.dots.map(p=>project(p));
  const anchors=[[x,y],[tx,ty],[ax,ay],[bx,by],...dots];
  const slot=(sx:number,sy:number)=>[clamp(sx,tag/2+Math.min(62,w*.16),w-tag/2-7),clamp(sy,66,h-22)];
  const preferred=slot(midX+offsetX,midY+(head?-42:horizontal?ny*23:m.key==="spanY"?ny*30:0));
  const positions=[preferred,slot(midX-tag/2-54,midY),slot(midX+tag/2+54,midY),
    slot(midX,Math.max(y,v,ay,by)+30),slot(midX,Math.min(y,v,ay,by)-30),
    slot(w/2,h-22),slot(w/2,66)];
  const [cx,textY]=positions.find(([sx,sy])=>anchors.every(([px,py])=>
    Math.abs(sx-px)>tag/2+11 || Math.abs(sy-py)>24))??preferred;
  const line=(a:number,b:number,c:number,d:number)=>"M"+a+" "+b+"L"+c+" "+d;
  const tick=(a:number,b:number)=>line(a-5*nx,b-5*ny,a+5*nx,b+5*ny);
  const visible=l>4&&Math.max(x,u)>0&&Math.min(x,u)<w&&Math.max(y,v)>0&&Math.min(y,v)<h;
  caption.setAttribute("visibility",visible?"visible":"hidden");
  caption.setAttribute("transform","translate("+cx+" "+textY+")");
  caption.firstElementChild!.setAttribute("width",String(tag));
  caption.firstElementChild!.setAttribute("x",String(-tag/2));
  const toText=visible?line(midX,midY,cx,textY):"";
  leaders.setAttribute("d",line(x,y,ax,ay)+line(tx,ty,u,v)+line(u,v,bx,by)+toText);
  dimension.setAttribute("d",line(ax,ay,bx,by)+tick(ax,ay)+tick(bx,by));
  ends.setAttribute("d",[m.a,m.tip??m.b].map(p=>{const [x,y]=project(p);return "M"+x+" "+y+"h.01";}).join(""));
  for(let i=0;i<m.dots.length;i++){
    const [x,y]=dots[i];tips.children[i]?.setAttribute("transform","translate("+x+" "+y+")");
  }
}
