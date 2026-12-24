import * as T from "three";
import profile from "./ae-linkage.json" with {type:"json"};

// Local origin: midpoint of the two fixing holes on the back of the mounting
// plate. X follows the hole row, +Y faces into the cabinet, +Z points up.
// The catalogue does not dimension the axle fittings or the tyre section.
// These represent the assembly silhouette, not separate procurement parts.
export function lifterModel(r=profile.liftRule){
  const group=new T.Group();
  group.name=r.code;
  const zinc=0x93aabc,steel=0xb3bec5,rubber=0x222932;
  const h=r.height/2,w=r.width/2,t=r.thickness,half=r.tread/2;
  const axleY=r.depth/2,radius=r.wheel/2,axleZ=radius-r.drop;
  const journal=3,spacer=1,cheek=half+spacer;
  function solid(name:string,geometry:T.BufferGeometry,color:number,x:number,y:number,z:number){
    const tyre=color===rubber;
    const mesh=new T.Mesh(geometry,new T.MeshStandardMaterial({
      color,roughness:tyre ? .65 : .38,metalness:tyre ? .06 : .44,side:T.DoubleSide
    }));
    mesh.name=name;
    mesh.position.set(x,y,z);
    mesh.castShadow=mesh.receiveShadow=true;
    group.add(mesh);
    return mesh;
  }
  function bore(shape:T.Shape,u:number,v:number,radius:number){
    const path=new T.Path();
    path.absarc(u,v,radius,0,2*Math.PI,true);
    shape.holes.push(path);
  }
  function press(shape:T.Shape,depth:number){
    return new T.ExtrudeGeometry(shape,{depth,bevelEnabled:false,curveSegments:24});
  }
  // Real circular through-holes. Leave the door-side fixing and any inclined
  // seat out of both this model and the bill until their details are known.
  const plate=new T.Shape(),c=1;
  plate.moveTo(-w+c,-h);
  plate.lineTo(w-c,-h);plate.quadraticCurveTo(w,-h,w,-h+c);
  plate.lineTo(w,h-c);plate.quadraticCurveTo(w,h,w-c,h);
  plate.lineTo(-w+c,h);plate.quadraticCurveTo(-w,h,-w,h-c);
  plate.lineTo(-w,-h+c);plate.quadraticCurveTo(-w,-h,-w+c,-h);
  for(const sign of [-1,1])bore(plate,sign*r.pitch/2,0,r.bore/2);
  solid("安装板",press(plate,t).rotateX(Math.PI/2),zinc,0,t,0);

  // A cheek is drawn in (-Z,Y), then extruded along the wheel axis X.
  const arm=new T.Shape(),bottom=-axleZ+7;
  arm.moveTo(-h,t);arm.lineTo(bottom-c,t);
  arm.quadraticCurveTo(bottom,t,bottom,t+c);
  arm.lineTo(bottom,r.depth-c);arm.quadraticCurveTo(bottom,r.depth,bottom-c,r.depth);
  arm.lineTo(-h,r.depth);arm.closePath();
  bore(arm,-axleZ,axleY,journal);
  for(const side of [-1,1]){
    solid(side<0?"左叉耳":"右叉耳",press(arm,t).rotateY(Math.PI/2),zinc,side<0?-cheek-t:cheek,0,0);
  }
  solid("叉顶",new T.BoxGeometry(2*cheek,r.depth-t,t),zinc,0,(r.depth+t)/2,h-t/2);

  // A small radial rendering clearance keeps the turning 64-sided bore off
  // the fixed shaft's facets. This is not a machining tolerance.
  const rim=.8,hub=journal+.02;
  const section=[[hub,-half],[radius-rim,-half],[radius,-half+rim],
    [radius,half-rim],[radius-rim,half],[hub,half],[hub,-half]];
  solid("滚轮",new T.LatheGeometry(section.map(([x,y])=>new T.Vector2(x,y)),64)
    .rotateZ(-Math.PI/2),rubber,0,axleY,axleZ);
  const nut=4,out=cheek+t+spacer;
  for(const side of [-1,1]){
    for(const x of [half,cheek+t]){
      const washer=new T.Shape();
      washer.absarc(0,0,5,0,2*Math.PI,false);bore(washer,0,0,journal);
      solid("轴套",press(washer,spacer).rotateY(Math.PI/2),steel,side<0?-x-spacer:x,axleY,axleZ);
    }
    const cap=new T.Shape();
    for(let k=0;k<6;k++){
      const a=k*Math.PI/3,x=5*Math.sin(a),y=5*Math.cos(a);
      if(k)cap.lineTo(x,y);else cap.moveTo(x,y);
    }
    cap.closePath();bore(cap,0,0,journal);
    solid("轴端",press(cap,nut).rotateY(Math.PI/2),steel,side<0?-out-nut:out,axleY,axleZ);
  }
  solid("轮轴",new T.CylinderGeometry(journal, journal,2*(out+nut+1),48).rotateZ(-Math.PI/2),
    steel,0,axleY,axleZ);
  return group;
}
