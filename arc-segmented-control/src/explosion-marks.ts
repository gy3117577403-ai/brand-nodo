import {Vector3} from "three";
import {caption,type Unit} from "./explosion-tree";
import {isProblem} from "./explosion-check";
import {measureText,type Inspection,type Measure} from "./explosion-dimensions";
import {panelSize,type Spec} from "./fitting-layout";
import {doorOrigin} from "./explosion-scene";
import {dim} from "./installation-features";

type Point={x:number;y:number};
const ink="#17324b",teal="#006d69",blue="#205aa5",orange="#bc461d";
const shift=(p:Point,x:number,y:number)=>({x:p.x+x,y:p.y+y});
const clamp=(v:number,a:number,b:number)=>Math.max(a,Math.min(b,v));
const midpoint=(a:Point,b:Point)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
const length=(a:Point,b:Point)=>Math.hypot(b.x-a.x,b.y-a.y);
const font=(n:number)=>"600 "+n+"px system-ui, 'Microsoft Yahei', sans-serif";
export function locatorSize(w:number,h:number){
  const compact=w<560||h<590;
  return {compact,width:compact?111:151,height:compact?107:145,show:w>=315&&h>=255};
}

// The front locator stays in cabinet coordinates, including while orbiting.
// Witness lines in the main view end on the moving carrier, not on the
// displaced part. Only the dashed pull line spans the display separation.
export function drawInspection(g:CanvasRenderingContext2D,w:number,h:number,spec:Spec,n:Unit,data:Inspection,
    project:(p:Vector3)=>Point,base:Vector3,reference:Vector3,drawn:Vector3,anchor?:Vector3){
  const r=n.line!,bad=isProblem(r),{actual,expected,schematic,measures}=data;
  const feature=data.feature,location=feature?.locator;
  const spot=location??actual??anchor,closed=spot&&project(spot.clone().add(base));
  const rule=expected&&project(expected.clone().add(reference)),tip=spot&&project(spot.clone().add(drawn));
  const absent=!n.surfaces.length,wrong=r.result==="位置偏差",tint=wrong||absent?orange:teal;
  const {compact,width:locatorWidth,height:locatorHeight,show}=locatorSize(w,h);
  const inside=(p:Point)=>p.x>=0&&p.x<=w&&p.y>=0&&p.y<=h;
  g.save();g.textBaseline="middle";g.textAlign="center";g.lineJoin="round";g.lineCap="round";
  function line(a:Point,b:Point,color:string,thickness=1.2,dash:number[]=[]){
    g.beginPath();g.strokeStyle=color;g.lineWidth=thickness;g.setLineDash(dash);
    g.moveTo(a.x,a.y);g.lineTo(b.x,b.y);g.stroke();g.setLineDash([]);
  }
  function rect(x:number,y:number,width:number,height:number,color:string,stroke:string,radius=6){
    g.beginPath();g.roundRect(x,y,width,height,radius);g.fillStyle=color;g.fill();
    g.lineWidth=1;g.strokeStyle=stroke;g.stroke();
  }
  function dot(p:Point,color:string,size=5){
    g.beginPath();g.arc(p.x,p.y,size,0,Math.PI*2);g.fillStyle=color;g.fill();
    g.lineWidth=1.8;g.strokeStyle="white";g.stroke();
  }
  function cross(p:Point,size=10){
    dot(p,orange,size);line(shift(p,-size*.55,0),shift(p,size*.55,0),"white",1.8);
    line(shift(p,0,-size*.55),shift(p,0,size*.55),"white",1.8);
  }
  function arrow(a:Point,b:Point,color:string){
    const angle=Math.atan2(b.y-a.y,b.x-a.x);
    for(const k of [-1,1])line(b,shift(b,-6*Math.cos(angle+.42*k),-6*Math.sin(angle+.42*k)),color,1.45);
  }
  const occupied:{x:number;y:number;u:number;v:number}[]=[];
  const space=(x:number,y:number,u:number,v:number)=>occupied.push({x,y,u,v});
  function tag(at:Point,text:string,color:string,dx:number,dy:number,leader=true){
    if(!inside(at)||!text)return;
    g.font=font(compact?11:12);
    const width=Math.min(w-20,Math.ceil(g.measureText(text).width)+17),height=24;
    const x=clamp(at.x+dx-width/2,8,w-width-8);
    let y=clamp(at.y+dy-height/2,8,h-height-8);
    for(const d of [0,1,-1,2,-2,3,-3,4,-4]){
      const test=y+d*29;
      if(test<7||test>h-height-7)continue;
      if(occupied.every(r=>test+height+3<r.y||test>r.v+3||x+width+4<r.x||x>r.u+4)){y=test;break;}
    }
    if(leader||Math.abs(y+height/2-at.y-dy)>5)line(at,{x:x+width/2,y:y+height/2},color,1.1);
    rect(x,y,width,height,"#fffffffa",color+"62",5);
    g.fillStyle=color;g.fillText(text,x+width/2,y+height/2+.4,width-9);
    space(x,y,x+width,y+height);
  }
  const vertical:Measure|undefined=location?{axis:"z",label:"标高",actual:location.z,from:location.clone().setZ(0),to:location}:
    measures.find(d=>d.axis==="z");
  function value(d:Measure){return measureText(d.expected??d.actual)+" mm";}
  function locator(){
    const width=locatorWidth,height=locatorHeight,x=w-width-11,y=11;
    const span=Math.min((width-42)/spec.width,(height-53)/spec.height);
    const cw=spec.width*span,ch=spec.height*span;
    const left=x+(width-cw)/2-7,bottom=y+25+(height-53+ch)/2;
    const point=(p:Vector3)=>({x:left+p.x*span,y:bottom-p.z*span});
    space(x,y,x+width,y+height);
    rect(x,y,width,height,"#ffffffef","#b9c9d6",8);
    g.font=font(11);g.fillStyle=ink;g.fillText("整柜正视 · "+spec.model,x+width/2,y+13,width-10);
    rect(left,bottom-ch,cw,ch,"#d2dbe4","#50677f",2);
    const panel=panelSize(spec);
    for(const hand of spec.model==="AE-202"?["left","right"] as const:[spec.hinge]){
      const o=doorOrigin(spec,hand,panel.width),start=point(o);
      rect(start.x+1,start.y-panel.height*span+1,Math.max(1,panel.width*span-2),Math.max(1,panel.height*span-2),
        n.carrier===hand?"#daefed":"#f5f8fc","#8094a8",1);
    }
    if(vertical){
      const a=point(vertical.from),b=point(vertical.to),x0=left+cw+9;
      const p={x:x0,y:a.y},q={x:x0,y:b.y};
      line(a,p,blue,.9,[3,3]);line(b,q,blue,.9,[3,3]);line(p,q,blue,1.2);
      for(const e of [p,q])line(shift(e,-3,0),shift(e,3,0),blue);
      g.fillStyle=blue;g.fillText(vertical.label+" "+value(vertical),x+width/2,y+height-13,width-8);
    }else{
      g.fillStyle=ink;g.fillText(schematic?"示意位置":r.side,x+width/2,y+height-13,width-8);
    }
    if(spot&&!absent)dot(point(spot),teal,4.5);
    if(expected&&(absent||wrong))cross(point(expected),5.5);
  }
  if(show)locator();
  const name="#"+r.no+"  "+caption(n);
  const sub=(r.manual?"人工调整 · ":"")+(feature?feature.title+" · 合柜原位":absent?"仅显示规则位置":data.note);
  const max=Math.max(110,w-(compact?147:188));
  g.font=font(compact?12:14);
  const header=Math.min(max,Math.max(g.measureText(name).width,sub.length*11)+24);
  rect(11,11,header,sub?54:32,"#ffffffef","#c4d0dc",7);
  space(11,11,header+11,sub?65:43);
  g.fillStyle=ink;g.fillText(name,11+header/2,28,header-14);
  if(sub){g.font=font(11);g.fillStyle=tint;g.fillText(sub,11+header/2,49,header-12);}
  if(feature){
    const warning=feature.state==="配合异常";
    const info=feature.reading+"  ·  "+feature.state;
    g.font=font(compact?11:13);
    const band=Math.min(w-16,Math.ceil(g.measureText(info).width)+30);
    space(0,h-53,w,h);
    rect((w-band)/2,h-46,band,34,warning?"#972f14":"#1b3950","#ffffff99",8);
    g.fillStyle="white";g.fillText(info,w/2,h-28,band-16);
    const section=feature.section;
    if(section?.outside&&section.profile.length&&feature.locator&&w>440&&h>360){
      // Section through the actual extreme and bore axis. The same scale is
      // used in both directions. The main projection remains at true scale.
      const width=compact?159:202,height=compact?124:150,x=12,y=h-height-61;
      space(x,y,x+width,y+height);
      rect(x,y,width,height,"#fffffffa","#acbcc9",9);
      const depth=section.peak.y-feature.locator.y,gap=-section.gap;
      const k=height*.15/gap,cx=x+width*.43,cy=y+height*.61;
      const projectSection=(p:{x:number;y:number})=>({x:cx+k*(p.x-depth),y:cy-k*p.y});
      const front=cx-depth*k,back=front+section.depth*k;
      g.save();
      g.beginPath();g.rect(x+8,y+28,width-16,height-56);g.clip();
      g.fillStyle="#d8e8f8";g.fillRect(front,y,back-front,cy-y);
      line({x:front,y},{x:front,y:cy},blue,1.6);
      line({x:front,y:cy},{x:back,y:cy},blue,1.6);
      for(let i=0;i<section.profile.length;i+=2){
        line(projectSection(section.profile[i]),projectSection(section.profile[i+1]),teal,2.2);
      }
      line({x:cx,y:cy},{x:cx,y:cy-gap*k},orange,3);
      dot({x:cx,y:cy-gap*k},orange,3.5);g.restore();
      g.font=font(11);g.fillStyle=ink;
      g.fillText("局部剖面 · 径向放大",x+width/2,y+15,width-14);
      g.fillStyle=blue;g.fillText("围板",x+width-32,y+43);
      g.fillStyle=teal;g.fillText("螺钉",x+32,y+height-42);
      g.fillStyle=orange;g.fillText("模型越界 "+dim(gap,4)+" mm",x+width/2,y+height-15,width-10);
    }
    let left=0,right=0;
    for(const mark of feature.marks){
      const rule=mark.role==="rule",part=mark.role==="part",alert=mark.role==="alert",color=rule||alert?orange:part?teal:blue;
      const pts=mark.points.map(project);
      if(!pts.length)continue;
      g.beginPath();
      pts.forEach((p,i)=>i&&(!mark.segments||i%2)?g.lineTo(p.x,p.y):g.moveTo(p.x,p.y));
      if(mark.loop)g.closePath();
      if(!mark.segments){g.strokeStyle="#ffffffde";g.lineWidth=4;g.stroke();}
      if(rule)g.setLineDash([5,4]);
      g.strokeStyle=color;g.lineWidth=mark.segments?1.2:2;g.stroke();g.setLineDash([]);
      if(!mark.label)continue;
      const center=mark.loop?pts.reduce((t,p)=>shift(t,p.x/pts.length,p.y/pts.length),{x:0,y:0}):midpoint(pts[0],pts[pts.length-1]);
      const side=alert?center.x<w/2?-1:1:part||rule?-1:1,index=side<0?left++:right++;
      const at=mark.loop?pts.reduce((a,b)=>side*a.x>side*b.x?a:b):center;
      dot(at,color,alert?5:3.5);
      const dy=mark.loop&&center.y<h*.42?-28:mark.loop&&center.y>h*.6?28:(index%2?1:-1)*38;
      tag(at,mark.label,color,side*Math.min(compact?74:112,w*.22),dy);
    }
    g.restore();return;
  }
  // Show the two measured hole rims in the ordinary separated view too.
  const pair=r.audit?.items.find(i=>i.id==="pair");
  for(const mark of pair?.marks??[]){
    if(!mark.loop||mark.role==="rule")continue;
    const pts=mark.points.map(p=>project(p.clone().add(mark.role==="part"?drawn:base)));
    g.beginPath();pts.forEach((p,i)=>i?g.lineTo(p.x,p.y):g.moveTo(p.x,p.y));g.closePath();
    g.lineWidth=3;g.strokeStyle="#ffffffd9";g.stroke();
    g.strokeStyle=mark.role==="part"?teal:blue;g.lineWidth=1.6;g.stroke();
  }
  if(closed&&tip&&!absent&&length(closed,tip)>5){
    line(closed,tip,"#ffffffc9",3.3,[6,5]);line(closed,tip,teal,1.7,[6,5]);dot(tip,teal,3.5);
  }
  // Draw the contour in the door's true (possibly mirrored) drawing frame.
  for(const loop of data.contours){
    const color=loop.source==="linked"?orange:blue;
    const points=loop.points.map(p=>project(p.clone().add(reference)));
    g.beginPath();points.forEach((p,i)=>i?g.lineTo(p.x,p.y):g.moveTo(p.x,p.y));g.closePath();
    g.fillStyle=color+"19";g.fill();
    g.strokeStyle="#ffffffc9";g.lineWidth=3.4;g.stroke();
    g.strokeStyle=color;g.lineWidth=1.7;g.setLineDash(loop.source==="rule"?[5,3]:[]);g.stroke();g.setLineDash([]);
  }
  if(closed&&!absent){
    dot(closed,teal,7);dot(closed,"white",1.5);
  }
  if(rule&&(wrong||absent)){
    if(closed&&!absent&&length(rule,closed)>3){
      line(closed,rule,orange,2,[4,3]);arrow(closed,rule,orange);
    }
    cross(rule);
  }
  if(wrong&&rule&&closed&&r.target&&r.instance&&(r.angle??0)>1e-5){
    // Select the local axis with the greatest change. A rotation about
    // the mounting pin can leave every linear dimension unchanged.
    const candidates=[new Vector3(1,0,0),new Vector3(0,1,0),new Vector3(0,0,1)].map(axis=>{
      const aim=axis.clone().transformDirection(r.target!);
      const seen=axis.clone().transformDirection(r.instance!.world);
      const vector=(a:Vector3)=>{
        const p=project(a),o=project(new Vector3());
        return {x:p.x-o.x,y:p.y-o.y};
      };
      const a=vector(aim),b=vector(seen);
      return {a,b,score:length(a,b)};
    }).sort((a,b)=>b.score-a.score);
    const {a,b}=candidates[0];
    function direction(p:Point,v:Point,color:string){
      const size=Math.hypot(v.x,v.y);
      if(size<.001)return;
      const q=shift(p,38*v.x/size,38*v.y/size);
      line(p,q,"#ffffffde",4);line(p,q,color,2);arrow(p,q,color);
    }
    direction(closed,b,teal);direction(rule,a,orange);
  }
  if(r.manual&&r.original&&rule){
    const old=project(r.original.clone().add(reference));
    if(inside(old)&&length(old,rule)>9){
      line(old,rule,ink,1.1,[3,4]);dot(old,ink,4);tag(old,"调整前",ink,-48,21);
    }
  }
  if(bad||absent){
    const title=absent?(r.result==="缺件"?"缺件 · 规则安装点":"待确认 · 仅有规则位置"):
      wrong?"位置偏差  "+measureText(r.delta)+" mm  /  "+measureText(r.angle)+"°":
        r.result==="孔位不符"&&data.contours.some(l=>l.source==="linked")?"孔位不符 · 橙色实线为引用孔":r.result;
    tag({x:w/2,y:h-25},title,orange,0,0,false);
    if(wrong&&closed&&inside(closed))tag(closed,"实际原位",teal,-65,46);
    if(wrong&&rule&&inside(rule))tag(rule,"规则位置",orange,75,42);
  }
  function dimension(d:Measure){
    const shiftBy=d.expected==null?base:reference;
    const a=project(d.from.clone().add(shiftBy)),b=project(d.to.clone().add(shiftBy));
    if(!inside(b))return;
    const dist=length(a,b),dx=(b.x-a.x)/(dist||1),dy=(b.y-a.y)/(dist||1);
    const vertical=d.axis==="z",depth=d.axis==="y";
    const color=schematic?teal:blue,label=d.label+" "+value(d);
    if(!inside(a)||dist<18){
      if(!vertical||!show||r.key.startsWith("foam/"))
        tag(b,label,color,depth||schematic?-78:60,depth?75:-64);
      return;
    }
    // Offset parallel to the projected dimension normal. The witnesses remain
    // attached to the same 3D endpoints even after rotating or zooming.
    const offset=vertical?(dy>0?-1:1)*57:(dx<0?-1:1)*(depth?57:-63);
    const p=shift(a,-dy*offset,dx*offset),q=shift(b,-dy*offset,dx*offset);
    if(!inside(p)||!inside(q)){
      if(!vertical||!show)tag(b,label,color,0,depth?60:-62);
      return;
    }
    for(const [u,v] of [[a,p],[b,q]]){
      line(u,v,color+"ac",1,[3,2]);
      line(shift(v,-dy*4,dx*4),shift(v,dy*4,-dx*4),color);
    }
    line(p,q,"#ffffffcd",3);line(p,q,color,1.3);arrow(p,q,color);arrow(q,p,color);
    const center=midpoint(p,q);
    tag(center,label,color,vertical?50:0,vertical?0:depth?18:-18,false);
  }
  for(const d of measures)dimension(d);
  if(data.holeLabel&&rule&&!absent){
    const loop=data.contours[0];
    const end=loop?.points.map(p=>project(p.clone().add(reference))).sort((a,b)=>b.y-a.y)[0]??rule;
    const away=tip&&tip.x<rule.x?1:-1;
    tag(end,data.holeLabel,blue,away*78,60);
  }
  if(!measures.length&&closed&&!absent&&inside(closed))tag(closed,schematic?"示意原位":"模型原位",teal,45,-55);
  g.restore();
}
