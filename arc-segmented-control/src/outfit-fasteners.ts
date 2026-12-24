import * as T from "three";
import {outfitHardwareId,type OutfitPart,type OutfitHardware} from "./outfit-layout";

type Hardware=OutfitHardware["model"];
type XY=[number,number];
const steel="#bdcbd4",spring="#71899b",epdm="#293641",nut="#ac9878";
// Use matching angular samples on the screw and the nut bore to avoid faceted overlap.
const segments=40;
const ring=(r:number)=>new T.Path().absarc(0,0,r,0,2*Math.PI);
function plate(outline:XY[],depth:number,bore=0){
  const sketch=new T.Shape(outline.map(([x,y])=>new T.Vector2(x,y)));
  if(bore)sketch.holes=[ring(bore/2)];
  return new T.ExtrudeGeometry(sketch,{depth,curveSegments:segments/2,bevelEnabled:false});
}
function round(stock:XY[]){
  return new T.LatheGeometry(stock.map(([r,z])=>new T.Vector2(r,z)),segments).rotateX(Math.PI/2);
}

// All dimensions are in the host sketch. Do not apply right-hand CAD mirroring here.
// The thread is represented by its major diameter, with a lead-in at the free end.
export function appendOutfitHardware(root:T.Group,p:OutfitPart,height:number){
  const kit=p.hardware;
  if(!kit)return;
  const model:Hardware=kit.model,b=model.bolt;
  const roof="seal" in model;
  const face=roof?height:0,seat=roof?model.seal.seat:0;
  const radius=b.diameter/2,r=b.flats/Math.sqrt(3);
  const hex=Array.from({length:6},(_,i):XY=>[r*Math.cos(i*Math.PI/3),r*Math.sin(i*Math.PI/3)]);
  for(const [i,[x,y]] of kit.local.entries()){
    const point=new T.Group();
    point.position.set(x,y,face);
    if(!roof)point.rotation.x=Math.PI;
    root.add(point);
    const add=(role:"bolt"|"seal"|"cage",type:string,g:T.BufferGeometry,color:string,z:number)=>{
      const m=new T.Mesh(g,new T.MeshStandardMaterial({color,roughness:color===epdm?.88:.41,
        metalness:color===epdm?0:.32,side:T.DoubleSide}));
      m.position.z=z;
      m.castShadow=m.receiveShadow=true;
      m.userData={color,assembly:outfitHardwareId(p,role)+"#"+i,fastener:type};
      m.add(new T.LineSegments(new T.EdgesGeometry(g,38),new T.LineBasicMaterial({color:"#40556b",transparent:true,opacity:.52})));
      point.add(m);
      return m;
    };
    const start=-p.gauge-seat;
    add("bolt","head",plate(hex,b.head),steel,start-b.head);
    const end=start+b.length,lead=b.pitch/2;
    add("bolt","shaft",round([[0,start],[radius,start],[radius,end-lead],[radius-lead,end],[0,end]]),steel,0);
    if("seal" in model){
      const a=model.seal;
      // SWS-E metal backing and seated EPDM sealing lip are one BOM component.
      const inner=a.inner/2,lip=a.outer/2,outer=a.contact/2,z=start+a.steel,top=-p.gauge;
      // NBK section: t is the cup height, h is the web and t1 is the free packing alone.
      add("seal","washer",round([[inner,start],[lip-.4,start],[lip,start+.4],[lip,top],
        [outer,top],[outer,z],[inner,z],[inner,start]]),steel,0);
      add("seal","epdm",round([[inner,z],[outer,z],[outer,top-.15],[outer-.15,top],[inner,top],[inner,z]]),epdm,0);
    }else{
      // KVT KLIPKO: G is the installed projection below the return, not
      // the keeper bore. C describes the free cage. Keep the R1 snapshot pose.
      const a=model.cage,t=a.gauge,n=a.nutWidth/2,w=a.width/2,y=a.span/2;
      const drop=p.baseDrop??0,flange=model.flangeGauge??2,installed=a.installedHeight!=null;
      const neck=a.neck/2,tip=a.envelope/2,base=installed?flange+a.installedHeight:a.height-t;
      const bore=installed?model.bore:(a as {throat?:number}).throat;
      add("cage","square-nut",plate([[-n,-n],[n,-n],[n,n],[-n,n]],a.nutHeight,b.diameter),nut,drop+flange+t);
      add("cage","keeper",plate([[-w,-y],[w,-y],[w,y],[-w,y]],t,bore),spring,drop+base-t);
      // The two lips bear between the plates. The spring walls taper from
      // the widest section F back to the cage floor. Positive Z points down.
      const springSection:XY[]=installed?
        [[y,-t],[y,0],[neck,0],[neck,flange],[tip-t/2,flange],[tip,flange+t/2],
          [y,base-t],[y-t,base-t],[tip-t,flange+t],[neck-t,flange+t],[neck-t,-t]]:
        [[tip,-t],[tip,0],[neck,0],[neck,flange],[y,flange],[y,base-t],
        [y-t,base-t],[y-t,flange+t],[neck-t,flange+t],[neck-t,-t]];
      for(const k of [-1,1]){
        const ear=plate(springSection,a.neck).rotateX(Math.PI/2).rotateZ(Math.PI/2);
        add("cage","clip",ear.translate(-a.neck/2,0,0),spring,drop).rotation.z=k>0?0:Math.PI;
        const wing=plate([[n,base-t],[w,base-t],[w,flange+t],[w-t,flange+t],
          [w-t,base-2*t],[n,base-2*t]],a.neck).rotateX(Math.PI/2);
        add("cage","wing",wing.translate(0,a.neck/2,0),spring,drop).rotation.z=k>0?0:Math.PI;
      }
    }
  }
}
