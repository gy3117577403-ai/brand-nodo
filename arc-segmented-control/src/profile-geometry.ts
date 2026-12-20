import {BufferGeometry,Group,LineBasicMaterial,LineLoop,Vector3} from "three";
import type {Size,Spec} from "./fitting-layout";

export const sources={fixed:"固定尺寸",width:"随柜宽",height:"随柜高",depth:"随柜深",faceWidth:"随安装面宽",faceHeight:"随安装面高"};
export const modes={follow:"随件",required:"每柜必装",optional:"选配",exclude:"互斥",fastener:"按孔配套"};
export type Adapt={axis:number;source:keyof typeof sources;value:number;ends:number;step:null|{by:"width"|"height"|"depth";cut:number;value:number}};
export type Pairing={id:string;mode:keyof typeof modes;qty:number;version:number|null};
export type Aperture={type:"circle"|"rect"|"polygon";width:number;height:number;across:"left"|"right"|"center";
  vertical:"bottom"|"top"|"center";x:number;y:number;nx:number;ny:number;dx:number;dy:number;points:[number,number][]};
export type Profile={sizes:Adapt[];links:Pairing[];holes:Aperture[]};
export const emptyProfile:Profile={sizes:[],links:[],holes:[]};
export type Stretch={axis:number;lo:number;hi:number;pin:number;delta:number};
export type Mark={x:number;y:number;group:number;outline:[number,number][]};
export type Resolved={spans:Size;stretch:Stretch[];marks:Mark[];u:Size;v:Size};
export type Reading={spans:Size;holes:number;face:[number,number]};
export type Verification={token:string;results:{dims:{width:number;height:number;depth:number};counts:{id:string;count:number}[];instances:Reading[];issues:string[]}[]};

export function coordinate(x:number,s:Stretch){
  const f=(n:number)=>Math.min(1,Math.max(0,(n-s.lo)/(s.hi-s.lo)));
  return x+s.delta*(f(x)-f(s.pin));
}
export function deform(a:Size,changes:Stretch[]){
  const v=[...a] as Size;
  for(const s of changes)v[s.axis]=coordinate(v[s.axis],s);
  return v;
}
export function resizeBounds(rule:Profile,bounds:[Size,Size],pin:Size,spec:Spec,faceWidth:number,faceHeight:number){
  const dimensions={width:spec.width,height:spec.height,depth:spec.depth,fixed:0,faceWidth,faceHeight};
  const stretch:Stretch[]=[];
  const spans=bounds[0].map((v,i)=>bounds[1][i]-v) as Size;
  let issue="";
  for(const {axis,source,step,ends,value} of rule.sizes){
    const n=dimensions[source]+(step&&spec[step.by]>=step.cut?step.value:value);
    if(!Number.isFinite(n)||n<=ends*2||n>10000||spans[axis]<=ends*2){issue="目标尺寸与两端保留量冲突";continue;}
    stretch.push({axis,lo:bounds[0][axis]+ends,hi:bounds[1][axis]-ends,pin:pin[axis],delta:n-spans[axis]});
    spans[axis]=n;
  }
  return {stretch,spans,issue,bounds:[deform(bounds[0],stretch),deform(bounds[1],stretch)] as [Size,Size]};
}
export function outline(h:Aperture):[number,number][]{
  const a=h.width/2,b=h.height/2;
  if(h.type==="rect")return [[-a,-b],[a,-b],[a,b],[-a,b]];
  if(h.type==="polygon")return h.points;
  return Array.from({length:48},(_,i)=>[a*Math.cos(i*Math.PI/24),a*Math.sin(i*Math.PI/24)]);
}
export function projectHoles(profile:Profile,rect:number[],width:number,height:number){
  const [l,b,r,t]=rect,marks:Mark[]=[],limits:number[][]=[];
  let issue="";
  profile.holes.forEach((h,group)=>{
    const outlinePoints=outline(h);
    for(let i=0;i<h.nx;i++)for(let j=0;j<h.ny;j++){
      const x=h.across==="left"?l+h.x+i*h.dx:h.across==="right"?r-h.x-i*h.dx:(l+r)/2+h.x+(i-(h.nx-1)/2)*h.dx;
      const y=h.vertical==="bottom"?b+h.y+j*h.dy:h.vertical==="top"?t-h.y-j*h.dy:(b+t)/2+h.y+(j-(h.ny-1)/2)*h.dy;
      const xs=outlinePoints.map(p=>x+p[0]),ys=outlinePoints.map(p=>y+p[1]);
      const x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys);
      if(Math.min(x0,y0,width-x1,height-y1)<-1e-8)issue||="孔组超出安装面";
      if(limits.some(([a,c,d,e])=>x0<d&&x1>a&&y0<e&&y1>c))issue||="孔轮廓范围重叠，请核对孔距";
      limits.push([x0,y0,x1,y1]);
      marks.push({x,y,group,outline:outlinePoints});
    }
  });
  return {marks,issue};
}

// Match the board drawing frames used by lockPattern, mounting and ae_outfit.
// The installation plane itself is always addressed in the cabinet's 3D frame.
export function drawingFrame(surface:import("./datum-layout").Surface,hand:string,s:Spec){
  const mirror=s.model==="AE-101"&&s.hinge==="right";
  const door=surface==="door",side=surface==="left"||surface==="right";
  const face=door&&s.model==="AE-202"&&hand==="right"?"door_right":
    side&&mirror?(surface==="left"?"right":"left"):surface;
  return {face,flipX:door?hand==="right":side||mirror,flipY:surface==="top"||surface==="bottom"};
}

// An overlay of proposed contours only. No face is drilled or counted as a verified hole.
export function featureOverlay(root:Group,p:{profile?:Resolved;x:number;y:number}){
  const profile=p.profile;
  if(!profile?.marks.length)return;
  const u=new Vector3(...profile.u),v=new Vector3(...profile.v);
  for(const h of profile.marks){
    const pts=h.outline.map(([a,b])=>u.clone().multiplyScalar(h.x-p.x+a).addScaledVector(v,h.y-p.y+b));
    const line=new LineLoop(new BufferGeometry().setFromPoints(pts),new LineBasicMaterial({color:"#e58016",depthTest:false,depthWrite:false,transparent:true}));
    line.name="拟装孔 "+(h.group+1);line.renderOrder=8;line.userData.profileMark=true;
    root.add(line);
  }
}
