import * as T from "three";
import type {Site} from "./sales-studio";
import {envelope,type Source} from "./studio-display";

function floorShadow(width:number,depth:number){
  const paper=document.createElement("canvas");paper.width=paper.height=128;
  const pen=paper.getContext("2d")!;
  const g=pen.createRadialGradient(64,64,8,64,64,64);
  g.addColorStop(0,"#173d5060");g.addColorStop(.68,"#173d5035");g.addColorStop(1,"#173d5000");
  pen.fillStyle=g;pen.fillRect(0,0,128,128);
  const map=new T.CanvasTexture(paper);
  const shadow=new T.Mesh(new T.PlaneGeometry(width*1.84,depth*1.95),new T.MeshBasicMaterial({map,transparent:true,depthWrite:false}));
  return {map,shadow};
}
// An unmarked, neutral 1700 mm human scale reference in world coordinates.
function reference(){
  const group=new T.Group();
  const mat=new T.MeshStandardMaterial({color:0x78979d,roughness:.8,transparent:true,opacity:.77});
  const body=(x:number,y:number,z:number,w:number,d:number,h:number)=>{
    const m=new T.Mesh(new T.SphereGeometry(1,24,16),mat);
    m.scale.set(w,d,h);m.position.set(x,y,z);group.add(m);return m;
  };
  function limb(a:number[],b:number[],r:number,t:number){
    const start=new T.Vector3().fromArray(a),end=new T.Vector3().fromArray(b);
    const m=new T.Mesh(new T.CylinderGeometry(t,r,start.distanceTo(end),14),mat);
    m.position.lerpVectors(start,end,.5);m.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),end.sub(start).normalize());group.add(m);
  }
  body(0,-7,1585,86,95,115);body(0,0,1458,58,62,85);
  body(0,0,1270,196,113,212);body(0,0,1070,147,95,196);body(0,0,913,168,117,123);
  for(const s of [-1,1]){
    const foot=s*27;
    body(s*178,0,1350,64,74,69);
    limb([s*180,0,1350],[s*231,15,1085],60,44);
    limb([s*231,15,1085],[s*247,-54,862],45,27);
    body(s*247,-65,811,31,45,72);
    limb([s*81,0,895],[s*94,-21,491],84,55);
    body(s*94,-21,491,55,57,60);
    limb([s*94,-21,491],[s*116,foot,67],53,34);
    body(s*116,foot-52,45,54,122,45);
  }
  return group;
}
export function room(source:Source,box:T.Box3,site:Site){
  const group=new T.Group(),size=box.getSize(new T.Vector3()),mid=box.getCenter(new T.Vector3());
  const w=size.x,d=size.y,h=size.z,scale=Math.max(w,d,h,650);
  const wall=site.mode==="wall",space=site.mode==="space",floor=box.min.z-(wall?Math.max(0,Number(site.wallHeight)||0):0);
  const z=floor-2,gridStep=scale<1050?100:250;
  const {map,shadow}=floorShadow(w,d);
  shadow.position.set(mid.x,mid.y,z+.3);
  if(!wall)group.add(shadow);
  const extent=box.clone();
  if(site.mode!=="product"||site.figure||site.grid){
    const ground=new T.Mesh(new T.PlaneGeometry(scale*15,scale*15),new T.MeshStandardMaterial({color:0xe4eff1,roughness:1}));
    ground.position.set(mid.x,mid.y,z-1);group.add(ground);
    if(!wall)ground.receiveShadow=true;
    extent.min.z=z;
  }
  if(site.grid||space){
    const n=Math.ceil(4*scale/gridStep);
    const grid=new T.GridHelper(2*n*gridStep,2*n,0x498993,0x92acb6);
    grid.rotation.x=Math.PI/2;grid.position.set(mid.x,mid.y,z);
    grid.material.opacity=.3;grid.material.transparent=true;group.add(grid);
  }
  if(wall){
    const panel=new T.Mesh(new T.PlaneGeometry(12*scale,8*scale),
      new T.MeshStandardMaterial({color:0xdae9ec,roughness:.9,side:T.FrontSide}));
    panel.rotation.x=Math.PI/2;
    panel.position.set(mid.x,box.max.y+4,z+4*scale);panel.receiveShadow=true;group.add(panel);
    // The wall is a reference plane. Never add imaginary mounting brackets.
  }
  if(site.figure){
    const person=reference();person.position.set(box.max.x+Math.max(365,w*.29),mid.y,floor);
    group.add(person);extent.expandByObject(person);
  }
  if(space){
    const arcs=envelope(source);
    const near=Number(site.clearance),short=near>0&&near<arcs.reach+(Number(site.aisle)||0);
    const ink=short?0xc4792f:0x007d81;
    for(const l of arcs.leaves){
      if(!(l.radius>0))continue;
      const fan=new T.Mesh(new T.CircleGeometry(l.radius,80,l.start,l.angle),
        new T.MeshBasicMaterial({color:ink,side:T.DoubleSide,transparent:true,opacity:.14,depthWrite:false}));
      fan.position.set(l.x,l.y,z+3);group.add(fan);extent.expandByObject(fan);
      const edge=new T.Mesh(new T.RingGeometry(Math.max(0,l.radius-scale*.003),l.radius,80,1,l.start,l.angle),
        new T.MeshBasicMaterial({color:ink,side:T.DoubleSide,transparent:true,opacity:.9}));
      edge.position.copy(fan.position);edge.position.z++;group.add(edge);
    }
    if(near>0&&near<=15000){
      const line=new T.Mesh(new T.BoxGeometry(w*1.4,Math.max(3,scale*.003),scale*.008),new T.MeshBasicMaterial({color:ink}));
      line.position.set(mid.x,-near,z+4);group.add(line);extent.expandByObject(line);
    }
  }
  return {group,extent,gridStep,dispose(){
    map.dispose();
    if(wall){shadow.geometry.dispose();shadow.material.dispose();}
    group.traverse(o=>{if(o instanceof T.Mesh||o instanceof T.GridHelper){
      o.geometry.dispose();for(const m of Array.isArray(o.material)?o.material:[o.material])m.dispose();
    }});
  }};
}
