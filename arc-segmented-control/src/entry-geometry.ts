import * as T from "three";
import {sheetMetal} from "./sheet-finish";
import {socket} from "./structure-geometry";
import type {Spec} from "./fitting-layout";
import {rule,type Layout,type Plan} from "./entry-layout";

import {opening} from "./fitting-panel";
type Parts=Pick<Plan,"plates"|"config"|"standard"|"rule">;
function rounded(x:number,y:number,w:number,d:number,r:number){
  const shape=new T.Shape(),a=w/2-r,b=d/2-r;
  for(const [i,dx,dy] of [[0,a,b],[1,-a,b],[2,-a,-b],[3,a,-b]])
    shape.absarc(x+dx,y+dy,r,i*Math.PI/2,(i+1)*Math.PI/2,false);
  shape.closePath();
  return shape;
}
function formedLayer(group:T.Group,outer:T.Shape,holes:T.Path[],z:number,height:number,color:string){
  outer.holes=holes;
  const m=mesh(group,new T.ExtrudeGeometry(outer,{depth:height,bevelEnabled:false,curveSegments:12}),color,ink);
  m.position.z=z;
  return m;
}
const ink="#476679",teal="#06857f",amber="#c68639";
function rectangle<TPath extends T.Path>(path:TPath,x:number,y:number,w:number,d:number){
  path.moveTo(x-w/2,y-d/2);path.lineTo(x+w/2,y-d/2);
  path.lineTo(x+w/2,y+d/2);path.lineTo(x-w/2,y+d/2);path.closePath();
  return path;
}
const rect=(x:number,y:number,w:number,d:number)=>rectangle(new T.Path(),x,y,w,d);
const circle=(x:number,y:number,r:number)=>new T.Path().absarc(x,y,r,0,Math.PI*2,false);
function mesh(group:T.Group,g:T.BufferGeometry,color:string,outline?:string){
  const m=new T.Mesh(g,new T.MeshStandardMaterial({color,roughness:.58,metalness:.12}));
  group.add(m);
  if(outline){
    const line=new T.LineSegments(new T.EdgesGeometry(g,35),new T.LineBasicMaterial({color:outline,transparent:true,opacity:.6}));
    line.raycast=()=>{};
    m.add(line);
  }
  return m;
}
function sheet(group:T.Group,x:number,y:number,w:number,d:number,z:number,t:number,color:string,holes:T.Path[]=[],outline=ink){
  const shape=rectangle(new T.Shape(),x,y,w,d);
  shape.holes=holes;
  const m=mesh(group,new T.ExtrudeGeometry(shape,{depth:t,bevelEnabled:false,curveSegments:10}),color,outline);
  m.position.z=z;
  return m;
}
function pin(group:T.Group,x:number,y:number,r:number,z:number,t:number,color:string,n=20){
  const m=mesh(group,new T.CylinderGeometry(r,r,t,n).rotateX(Math.PI/2),color);
  m.position.set(x,y,z+t/2);
  return m;
}
function ring(group:T.Group,x:number,y:number,r:number,z:number,color:string){
  const m=mesh(group,new T.RingGeometry(r,r+1.6,28),color);
  m.position.set(x,y,z);m.rotation.x=Math.PI;
  return m;
}
function perimeter(g:T.Group,x:number,y:number,w:number,d:number,z:number,color:string){
  const arr=rect(x,y,w,d).getPoints().map(v=>new T.Vector3(v.x,v.y,z));
  const l=new T.Line(new T.BufferGeometry().setFromPoints(arr),new T.LineDashedMaterial({color,dashSize:6,gapSize:4}));
  l.computeLineDistances();l.raycast=()=>{};g.add(l);
}
export function floorSkin(root:T.Group,s:Spec,plan:Parts,inspect=false){
  const w=s.width,d=s.depth,wrap=s.structure?.wrap??1.5,bottom=s.structure?.panel.bottom??1.5;
  const holes:T.Path[]=[];
  const t=plan.standard,r=plan.rule;
  if(t&&r){
    for(const cut of s.bodyCuts??[]){
      if(cut.face!=="bottom")continue;
      const path=opening(cut).getPoints(24).map(v=>new T.Vector2(
        s.model==="AE-101"&&s.hinge==="right"?w-wrap-v.x:wrap+v.x,d-wrap-.1-v.y));
      holes.push(new T.Path(path));
    }
    for(const a of plan.plates){
      if(a.issue)continue;
      const {x,y,width,depth,points}=a;
      if("frameGap" in r){
        holes.push(rect(x,a.openingY!,a.clearWidth,a.clearDepth));
        continue;
      }
      const rim=(gap:number)=>rounded(x,y,width+2*gap,depth+2*gap,t.radius+gap);
      holes.push(rim(1));
      const side=formedLayer(root,rim(1+bottom),[rim(1)],bottom,r.formedHeight-2*bottom,"#a1b5c5");
      const top=formedLayer(root,rim(1+bottom),[rounded(x,y,a.clearWidth,a.clearDepth,t.opening[2]),
        ...points.map(pt=>circle(pt.x,pt.y,r.pilot/2))],r.formedHeight-bottom,bottom,"#bdcfda");
      side.userData.surface=top.userData.surface="bottom";
      sheetMetal(side,"z",undefined,true);sheetMetal(top,"-z");
    }
  }
  if(plan.config.cut)plan.plates.forEach(({x,y,clearWidth:a,clearDepth:b,points,issue},i)=>{
    if(issue||Math.min(a,b)<=0)return;
    const p=plan.config.plates[i];
    holes.push(rect(x,y,a,b));
    if(!p.stud)for(const pt of points)holes.push(circle(pt.x,pt.y,p.bore/2));
  });
  const front=22.5,end=d-wrap-.1;
  const skin=sheet(root,w/2,(end+front)/2,w-2*wrap,end-front,0,bottom,"#c9d7e1",holes,"");
  sheetMetal(skin,"-z").userData.surface="bottom";
  if(inspect&&r&&"frameGap" in r)for(const a of plan.plates){
    if(a.issue)continue;
    perimeter(root,a.x,a.y,a.width,a.depth,-.2,teal);
    for(const v of a.points)pin(root,v.x,v.y,r.studDiameter/2,-.55,.5,amber);
  }
  if(inspect&&!t)for(const [i,a] of plan.plates.entries()){
    if(a.issue||Math.min(a.clearDepth,a.clearWidth)<=0)continue;
    const p=plan.config.plates[i];
    const g=new T.Group();g.userData.entry=i;root.add(g);
    perimeter(g,a.x,a.y,a.width,a.depth,-.2,"#41918a");
    if(!plan.config.cut)perimeter(g,a.x,a.y,a.clearWidth,a.clearDepth,-.4,amber);
    else sheet(g,a.x,a.y,a.clearWidth+4,a.clearDepth+4,-.4,.35,"#168e88",
      [rect(a.x,a.y,a.clearWidth,a.clearDepth)],"");
    for(const v of a.points){
      if(p.stud||!plan.config.cut)pin(g,v.x,v.y,2.5,-.55,.5,amber);
      ring(g,v.x,v.y,p.stud?3:p.bore/2,-.25,p.stud||!plan.config.cut?amber:teal);
    }
  }
}
export const spacing=(s:Spec)=>Math.max(142,s.width*.2,s.depth*.89);
export const spreadFactor=1.46;

// Each layer is always positioned relative to its original mating face. No cumulative translations.
export function covers(root:T.Group,s:Spec,plan:Parts,active=-1){
  const layers:{group:T.Group;factor:number}[]=[];
  const spread=spacing(s);
  const guides:T.Line[]=[];
  const gasket=rule.sealThickness;
  for(const [i,a] of plan.plates.entries()){
    const {x,y,width:w,depth:d,clearWidth:c,clearDepth:l}=a;
    if(Math.min(w,d)<=0)continue;
    const layer=(name:string,factor:number)=>{
      const group=new T.Group();group.userData.entry=i;group.name=name;
      root.add(group);layers.push({group,factor});return group;
    };
    const p=plan.config.plates[i],g=p.gauge,k=p.boss;
    const t=plan.standard,r=plan.rule;
    const flat=r&&"frameGap" in r;
    const cover=layer("cover",1),fix=layer("fix",flat?0:spreadFactor);
    const edge=a.issue?"#c24537":active===i?teal:ink;
    const color=a.issue?"#eda797":active===i?"#73c3c0":"#acbfd0";
    const valid=Math.min(c,l)>0&&!a.issue,step=valid&&k>=g*2;
    const holes=valid?a.points.map(pt=>circle(pt.x,pt.y,p.bore/2)):[];
    if(r&&"frameGap" in r){
      if(valid){
        sheetMetal(sheet(cover,x,y,w,d,-g,g,color,holes,edge),"-z");
        // The five welds stay on the cabinet during removal. No assumed gasket.
        for(const pt of a.points)pin(fix,pt.x,pt.y,r.studDiameter/2,-r.studLength,r.studLength,"#566f83");
      }
      continue;
    }
    const seal=layer("seal",.50);
    if(t&&r){
      if(!valid)continue;
      const strip=(offset:number)=>rounded(x,y,c+2*offset,l+2*offset,t.opening[2]+offset);
      formedLayer(seal,strip(4.5),[strip(1)],g,r.seal,"#344852");
      sheetMetal(formedLayer(cover,rounded(x,y,w,d,t.radius),holes,0,g,color),"-z");
      for(const point of a.points){
        // Schematic thread root inside the tapped hole. The M4 head is outside.
        pin(fix,point.x,point.y,r.pilot/2,0,r.formedHeight+3,"#637f93");
        pin(fix,point.x,point.y,3.8,-2.4,2.4,"#506678");
        pin(fix,point.x,point.y,1.4,-2.6,.2,"#263e51",6);
      }
      continue;
    }
    if(valid){
      const land=rule.sealLand*2;
      sheet(seal,x,y,c+land+p.seal*2,l+land+p.seal*2,-gasket,gasket,"#344852",[rect(x,y,c+land,l+land)]);
    }
    if(step){
      holes.push(rect(x,y,c-2*g,l-2*g));
      sheetMetal(sheet(cover,x,y,c,l,-gasket-k,k-g,active===i?"#318b8e":"#839aaa",[rect(x,y,c-2*g,l-2*g)],edge),"-z",undefined,true);
      sheetMetal(sheet(cover,x,y,c,l,-gasket-k-g,g,color,[],edge),"-z");
    }
    sheetMetal(sheet(cover,x,y,w,d,-gasket-g,g,color,holes,edge),"-z");
    if(!valid)continue;
    if(active>=0)for(const pt of a.points){
      const guide=new T.Line(new T.BufferGeometry().setFromPoints([new T.Vector3(),new T.Vector3(0,0,-spread*spreadFactor)]),
        new T.LineDashedMaterial({color:ink,dashSize:5,gapSize:6,transparent:true,opacity:.42}));
      guide.position.set(pt.x,pt.y,0);guide.computeLineDistances();guide.raycast=()=>{};
      root.add(guide);guides.push(guide);
    }
    for(const pt of a.points){
      const x=pt.x,y=pt.y,r=p.bore/2,z=-gasket-g;
      // Studs stay welded to the blank. Loose nuts, washers and bolts come off first.
      if(p.stud)pin(root,x,y,r*.82,-16,16,amber);
      else pin(fix,x,y,r*.82,z,16,"#667c8b");
      pin(fix,x,y,r*1.98,z-1,1,"#526979");
      pin(fix,x,y,r*1.64,z-4,3,p.stud?"#d9a961":"#ebf2f8",6);
      pin(fix,x,y,r*.72,z-4.35,.38,p.stud?"#73634b":"#496071",6);
    }
  }
  return (t:number)=>{
    for(const line of guides){line.visible=t>.05;line.scale.z=t;}
    for(const {group,factor} of layers){
      const start=factor>1?0:factor===1?.12:.3;
      const progress=Math.max(0,Math.min(1,(t-start)/(1-start)));
      group.position.z=-spread*factor*progress;
    }
  };
}

export function underside(s:Spec,plan:Layout,active:number,inspect:boolean){
  const root=new T.Group(),w=s.width,d=s.depth;
  floorSkin(root,s,plan,inspect);
  // The centre seal slot belongs to the vertical front return, not the cable-entry plane.
  if(s.model==="AE-202"&&s.structure)socket(root,s,s.structure,false);
  else sheet(root,w/2,21,w-4,2,0,24,"#91a5b6");
  for(const [x,y,a,b] of [[w/2,d-1,w,2],[1,(d+20)/2,2,d-20],[w-1,(d+20)/2,2,d-20]]){
    sheet(root,x,y,a,b,0,24,"#aebfcd");
  }
  if(plan.base){
    const {width,depth}=plan.base,frame=rule.frame;
    const v=plan.frameWindow;
    const inner=v?rect((v.left+v.right)/2,(v.front+v.rear)/2,v.right-v.left,v.rear-v.front):
      rect(w/2,(d+20)/2,width-frame*2,depth-frame*2);
    sheet(root,(plan.base.left??(w-width)/2)+width/2,plan.base.front+depth/2,width,depth,-2,2,"#839aaa",[inner]);
  }
  for(const v of plan.obstacles){
    if(plan.plates.some(a=>"openingY" in a)&&v.label==="安装板下沿"&&!plan.issues.length)continue;
    const z=inspect?-2.8:-.7;
    if(v.circle)pin(root,v.x,v.y,v.width/2,z,.5,amber);
    else perimeter(root,v.x,v.y,v.width,v.depth,z,amber);
  }
  const pose=inspect?()=>{}:covers(root,s,plan,active);
  return {root,pose};
}
