import {balancedLift,mm,type LinkSettings} from "./ae-linkage";
import {drag as slide,layout as bottom,type Config as EntrySettings} from "./entry-layout";
import {isBox} from "./fastening-layout";
import {defaultFixing} from "./fixing-layout";
import {layout,pct,span,type PanelSettings} from "./panel-layout";
import {moveBox,preview,replaceBox,startState,type DraftPoints} from "./fastening-layout";
import {plan as lighting,reach,type Leaf,type Settings} from "./control-layout";
import {innerTravel} from "./inner-door-geometry";
import {overlapsBounds,type InnerPlan} from "./inner-door-layout";
import {checkDoorClearance} from "./lock-clearance";
import {insideMount,planInside,rails,setPosition,settingsFor,type Entry} from "./interior-layout";
import {panelSize,type Mount,type Spec} from "./fitting-layout";
import type {CabinetHole} from "./engineering-api";
import type {PriceRecord} from "./price-library-api";
import type {Sheet} from "./bom-data";
import type {Plan} from "./assembly-layout";

// Search the same face only. Euclidean distance first, then prefer vertical displacement.
// The list is built once, on demand. No search runs during a drag or animation.
let grid:number[][]|undefined;
function nearest<T>(probe:(dx:number,dy:number)=>T|undefined){
  if(!grid){
    grid=[];
    for(let i=-60;i<=60;i++)for(let j=60;j>=-60;j--){
      const r=i*i+j*j;
      if(r&&r<=3600)grid.push([5*i,5*j,r]);
    }
    grid.sort((a,b)=>a[2]-b[2]||Math.abs(a[0])-Math.abs(b[0]));
  }
  for(const [x,y] of grid){
    const result=probe(x,y);
    if(result)return result;
  }
}
const delta=(dx:number,dz:number)=>[dx?(dx>0?"向右 ":"向左 ")+Math.abs(dx):"",dz?(dz>0?"上移 ":"下移 ")+Math.abs(dz):""].filter(Boolean).join(" · ")+" mm";
export function avoidVent(s:Spec,cfg:PanelSettings,sheet:Sheet,manual:CabinetHole[],mounts:Mount[],index:number){
  const item=cfg.vents[index];
  if(!item)return;
  const {width,height}=span(s,item.face);
  const before=layout(s,cfg,sheet,manual,mounts);
  if(!before.faults.length)return;
  const start=before.groups.find(g=>g.id==="v"+index)!;
  return nearest((dx,dz)=>{
    const u=start.u+dx,v=start.v+dz;
    if(u<start.a||v<start.b||u>width-start.a||v>height-start.b)return;
    const vents=cfg.vents.slice();
    vents[index]={...item,x:pct(u,width),z:pct(v,height)};
    const next={...cfg,vents,approved:undefined};
    const result=layout(s,next,sheet,manual,mounts);
    if(result.faults.length>=before.faults.length||result.groups.find(g=>g.id==="v"+index)?.issue)return;
    if(result.faults.some(f=>!before.faults.includes(f)))return;
    return {next,label:start.name+" "+delta(dx,dz)};
  });
}

export function avoidBox(s:Spec,d:DraftPoints,sheet:Sheet,records:PriceRecord[],manual:CabinetHole[],index:number){
  const prev=preview(s,d,sheet,records,manual);
  const selected=prev.boxes.find(b=>b.index===index);
  if(!selected?.issue||/内门|安装板|固定点|规则/.test(selected.issue))return;
  const m=selected.mount,{width,height}=panelSize(s);
  return nearest((dx,dz)=>{
    const x=m.x+dx,y=m.y+dz;
    if(x<m.w/2+18||x>width-m.w/2-18||y<m.h/2+18||y>height-m.h/2-18)return;
    const next=replaceBox(d,index,{rule:moveBox(s,m,x,y,false)});
    next.cfg.approved=undefined;
    const result=preview(s,next,sheet,records,manual);
    if(result.issues.length>=prev.issues.length||result.boxes.find(b=>b.index===index)?.issue)return;
    if(result.issues.some(f=>!prev.issues.includes(f)))return;
    return {next,label:m.material.name+" "+delta(dx,dz)};
  });
}

export function avoidInside(s:Spec,entries:Entry[],sheet:Sheet,index:number,mounts:Mount[]=[]){
  const e=entries[index],fixed=sheet.fixingPlan;
  if(!e)return;
  const old=planInside(s,entries,fixed);
  const q=old.parts[index];
  const parts=mounts.filter(m=>m.interior);
  if((!q.issue&&!parts[index]?.issue)||q.size[1]>old.zones[e.position.face].clear)return;
  for(let n=5;n<=Math.max(s.width,s.height);n+=5)for(const dx of [n,-n]){
    const next=setPosition(entries,e.id,{...e.position,across:mm(e.position.across+dx)});
    const test=planInside(s,next,fixed);
    if(test.parts[index].issue||test.parts.some((p,i)=>p.issue&&!old.parts[i].issue))continue;
    if(test.parts.some((p,i)=>next[i]!==entries[i]&&[...fixed?.innerDoor?.parts??[],...fixed?.crossbars?.parts??[]]
        .some(b=>overlapsBounds(p.bounds,b.bounds))))continue;
    if(parts.length===entries.length){
      const copy=test.parts.map((p,i)=>insideMount(p,parts[i].material));
      checkDoorClearance([...copy,...mounts.filter(m=>!m.interior).map(m=>({...m}))],s);
      if(copy.some((m,i)=>m.issue&&(next[i]!==entries[i]||!parts[i].issue)))continue;
    }
    const vertical=e.position.face==="left"||e.position.face==="right";
    return {next,label:q.name+" "+delta(vertical?0:dx,vertical?dx:0)};
  }
}

export function avoidLight(s:Spec,cfg:Settings,sheet:Sheet,manual:CabinetHole[],mounts:Mount[]){
  if(!cfg.light.enabled)return;
  const start=lighting(s,cfg,sheet,manual,mounts);
  if(!start.issues.length)return;
  const light={...cfg.light},edits:string[]=[];
  if(light.original&&s.width-2*(s.frameGauge??1.5)<987){
    Object.assign(light,{length:330,original:false,offset:0});
    edits.push("改用 330 mm 短灯示意");
  }
  if(light.mount==="rail"&&s.depth-50<Math.min(...Object.values(rails))){
    light.mount="weld";
    edits.push("改用灯支架");
  }
  const check=(at:number)=>{
    if(at<0||at>100)return;
    const next:Settings={...cfg,light:{...light,at},approved:undefined};
    const result=lighting(s,next,sheet,manual,mounts);
    if(result.issues.length||!result.support)return;
    const label=[...edits];
    if(at!==light.at)label.push("灯具移至柜深 "+at+"%");
    if(label.length)return {next,label:label.join(" · ")};
  };
  const search=()=>{
    for(let i=0;i<=100;i++){
      const hit=check(light.at+i)??(i?check(light.at-i):undefined);
      if(hit)return hit;
    }
  };
  const move=search();
  if(move||light.mount!=="weld"||start.support?.reuse||!start.issues.some(t=>t.includes("吊环加强板")))return move;
  // Shallower strip support is a separate, explicitly accepted trial kit.
  light.mount="strip";
  edits.push("灯支架换 477 mm 安装条 · 固定待核");
  return search();
}

export const bracketName=(l:Leaf)=>l.fit==="side"?"AE 侧装支架":l.fit==="bridge"?"AE 紧凑支架":"JP 原支架";

// Never compensate by reducing travel or by deleting a device. Search the
// original mount first, coarse to fine, keeping both manual positions fixed.
export function avoidDoors(s:Spec,cfg:Settings,sheet:Sheet,manual:CabinetHole[],mounts:Mount[]){
  const inner=sheet.fixingPlan?.innerDoor;
  if(s.model!=="AE-101"||!inner?.complete||!inner.fits)return;
  const src=cfg.leaves[0],list:Leaf[]=[];
  if(!src.stop&&!src.sensor)return;
  if(src.sensor&&(src.press+(src.pad??0)<src.trip||src.press+(src.pad??0)>Math.min(5.8,src.travel)))return;
  const valid=(v:Leaf)=>!v.stop||reach(s,v)>=v.angle;
  if(valid(src))list.push(src);
  if(src.stop&&!src.pinStop){
    for(const back of [32,36,40,45,54]){
      const alt={...src,back};
      if(back!==src.back&&valid(alt))list.push(alt);
    }
  }
  if(src.stop&&!src.pinStop&&!src.low){
    const alternatives=[...list,{...src,pivot:54,seat:78,back:38},{...src,pivot:54,seat:73,back:33}];
    for(const c of alternatives){
      const v={...c,low:true,guideDrop:25.1};
      if(valid(v)&&!list.some(r=>r.low&&r.seat===v.seat&&r.back===v.back&&r.pivot===v.pivot))list.push(v);
    }
  }
  const accept=(l:Leaf)=>{
    const next:Settings={...cfg,leaves:[l],approved:undefined};
    const p=lighting(s,next,sheet,manual,mounts,true);
    if(p.issues.length||p.sequence?.minimum==null)return;
    const text:string[]=[];
    if(src.stop&&l.low&&!src.low)text.push("原长槽臂 · 低矮导向座");
    if(src.stop&&(src.pivot!==l.pivot||src.seat!==l.seat||src.back!==l.back))
      text.push("限位座 "+l.seat+" × "+l.back+" mm");
    if(src.sensor&&(l.fit!==src.fit||l.sense!==src.sense||l.offsetY!==src.offsetY))
      text.push(bracketName(l)+" · 距铰链 "+l.sense+" mm"+(l.offsetY?" · 后移 "+l.offsetY+" mm":""));
    if(text.length)return {next,label:text.join(" · "),plan:p};
  };
  for(const l of list){
    // Eliminate a blocked carrier before trying every switch location.
    if(l.stop){
      const only={...cfg,leaves:[{...l,sensor:false}]};
      if(lighting(s,only,sheet,manual,mounts,true).issues.length)continue;
    }
    if(!l.sensor||l.pinSwitch){
      const same=accept(l);
      if(same)return same;
      continue;
    }
    const primary=l.fit??"jp";
    for(const style of new Set([primary,"jp","bridge","side"])){
      const jp=style==="jp";
      const start=jp?0:l.offsetY??0;
      const spans=jp?[0]:[...new Set([start,0,10,20,30,40,60,80,100,120])];
      const max=style==="side"?Math.min(211,s.width-54):s.width-54;
      // At the original depth a 61 mm shoe cannot fit either 30 mm edge gap.
      const leaf=inner.parts.find(p=>p.kind==="leaf");
      if(jp&&leaf&&leaf.bounds[1]<93.8&&leaf.bounds[4]>39.8)continue;
      const startX=Math.min(max,Math.max(54,Math.round(l.sense)));
      const distances=[0];
      for(let dx=5;dx<=Math.max(startX-54,max-startX)+4;dx+=5)distances.push(dx,-dx);
      for(const offsetY of spans){
        if(!jp&&inner.config.recess+offsetY+110>s.depth-26)continue;
        for(const dx of distances){
          const x=Math.max(54,Math.min(max,startX+dx));
          if(x!==startX+dx&&Math.abs(x-startX)<Math.abs(dx)-4)continue;
          const item={...l,sense:x,fit:style,offsetY};
          const hit=accept(item);
          if(!hit)continue;
          const sign=Math.sign(dx);
          for(let step=4;sign&&step>0;step--){
            const sense=x-step*sign;
            if(sense<54||sense>max||Math.abs(sense-startX)>=Math.abs(x-startX))continue;
            const finer=accept({...item,sense});
            if(finer)return finer;
          }
          return hit;
        }
      }
    }
  }
}

function deeper(s:Spec,door:InnerPlan,sheet:Sheet,records:PriceRecord[],manual:CabinetHole[],mounts:Mount[]){
  if(!door.fits||!door.complete)return;
  const d=startState(sheet);
  const boxFirst=sheet.structurePlan?.fastening?.issues.some(q=>q.includes("与内门间隙不足"));
  for(let n=5;door.config.recess+n<s.depth-27.5;n+=5){
    const next={...door.config,recess:mm(door.config.recess+n)};
    const t=preview(s,{...d,inner:next},sheet,records,manual);
    if(!t.inner?.complete||t.issues.length)continue;
    const controls=sheet.structurePlan?.controls?.config;
    if(!boxFirst&&controls&&lighting(s,controls,{...sheet,fixingPlan:{...sheet.fixingPlan!,innerDoor:t.inner}},manual,[...mounts.filter(m=>!m.inner),...t.mounts.filter(m=>m.inner)]).issues.length)continue;
    if(!boxFirst&&innerTravel(s,t.inner,sheet.fixingPlan?.interior,t.ground,sheet).warning)continue;
    return {next,label:"内门进深 "+door.config.recess+" → "+next.recess+" mm"};
  }
}

export function avoidEntry(s:Spec,cfg:EntrySettings,sheet:Sheet,manual:CabinetHole[]){
  const check=(c:EntrySettings)=>bottom(s,c,manual,sheet.fixingPlan);
  const start=check(cfg);
  if(!start.issues.length||start.issues.some(t=>/净开口|凸台|密封带/.test(t)))return;
  const i=cfg.sync?0:start.plates.reduce((last,p,j)=>p.issue?j:last,-1);
  if(i<0||!cfg.plates.length)return;
  return nearest((dx,dy)=>{
    const next=slide(cfg,i,"move",dx,dy),after=check(next);
    if(after.issues.length>=start.issues.length||after.plates[i].issue||
      after.issues.some(t=>!start.issues.includes(t)))return;
    // A constrained drag may clamp just one edge. Never resize the panel to make it fit.
    if(after.plates.some((p,j)=>p.width!==start.plates[j].width||p.depth!==start.plates[j].depth))return;
    const p=after.plates[i];
    const motion=delta(mm(p.x-start.plates[i].x),mm(p.y-start.plates[i].y)).replace("上移","向后 ").replace("下移","向前 ");
    return {next,label:(cfg.sync&&cfg.plates.length>1?"进线板对称移动 · ":"进线板 ")+motion};
  });
}

// A proposal changes one component or linked pair only. The caller recomputes the
// full server BOM and motion review before allowing a user to accept the change.
export function suggest(sheet:Sheet,records:PriceRecord[],plan:Plan,manual:CabinetHole[]=[],recent=""):{settings:LinkSettings;label:string}|undefined{
  const current=sheet.linkage?.settings,core=sheet.structurePlan;
  if(!current||!core)return;
  const {spec:s,mounts}=plan;
  if(sheet.warnings?.some(t=>/净深 .*放不下|内门空间不足|底座试装需要|防雨顶遮挡吊环/.test(t)))return;
  const fixing=current.fixing??sheet.fixingPlan?.settings??defaultFixing;
  const settings=(patch:Partial<typeof core.config>):LinkSettings=>({...current,fixing:{...fixing,structure:{...core.config,...patch}}});
  const cfg=core.config;
  if(cfg.entry&&core.entry?.issues.length){
    const move=avoidEntry(s,cfg.entry,sheet,manual);
    if(move)return {settings:settings({entry:move.next}),label:move.label};
  }
  function pockets(firstOnly:boolean){
    const d=startState(sheet);
    for(let i=d.cfg.boxes.length-1;i>=0;i--){
      if(firstOnly&&records.find(m=>m.id===d.cfg.boxes[i].id)?.code!==recent)continue;
      const move=avoidBox(s,d,sheet,records,manual,i);
      if(move)return {settings:settings({fastening:move.next.cfg}),label:move.label};
    }
  }
  if(isBox(recent)&&core.fastening?.issues.length){
    const move=pockets(true);
    if(move)return move;
  }
  const lock=mounts.find(m=>m.profile==="lock"&&m.material.modelCode?.startsWith("JN-MS821-"));
  if(lock&&plan.hasRods){
    const lift=balancedLift(lock.y,lock.rotation,panelSize(s).height,current);
    if(lift!==undefined&&lift!==current.lift)return {settings:{...current,lift},label:"锁轴"+delta(0,lift-current.lift)+" · 联动上下杆"};
  }
  if(cfg.panels&&core.panels?.issues.length){
    for(let i=cfg.panels.vents.length-1;i>=0;i--){
      const move=avoidVent(s,cfg.panels,sheet,manual,mounts,i);
      if(move)return {settings:settings({panels:move.next}),label:move.label};
    }
  }
  const door=sheet.fixingPlan?.innerDoor;
  if(door&&core.fastening?.issues.some(q=>q.includes("与内门间隙不足"))&&!cfg.controls?.leaves.some(q=>q.pinStop||q.pinSwitch)){
    const move=deeper(s,door,sheet,records,manual,mounts);
    if(move)return {settings:{...current,fixing:{...fixing,innerDoor:move.next}},label:move.label};
  }
  if(door&&cfg.controls&&core.controls?.issues.length){
    const move=avoidDoors(s,cfg.controls,sheet,manual,mounts);
    if(move)return {settings:settings({controls:move.next}),label:move.label};
    if(cfg.controls.leaves.some(q=>q.pinSwitch||q.pinStop||q.sensor&&(
      q.press+(q.pad??0)<q.trip||q.press+(q.pad??0)>q.travel)))return;
  }
  if(door&&(core.controls?.issues.length||core.fastening?.issues.length||innerTravel(s,door,sheet.fixingPlan?.interior,core.fastening?.ground??undefined,sheet).warning)){
    const move=deeper(s,door,sheet,records,manual,mounts);
    if(move)return {settings:{...current,fixing:{...fixing,innerDoor:move.next}},label:move.label};
  }
  if(core.fastening?.issues.length){
    const move=pockets(false);
    if(move)return move;
  }
  if(cfg.controls&&core.controls?.issues.length){
    const move=avoidLight(s,cfg.controls,sheet,manual,mounts);
    if(move)return {settings:settings({controls:move.next}),label:move.label};
  }
  const inside=sheet.fixingPlan?.interior;
  if(inside&&mounts.some(m=>m.interior&&m.issue)){
    const entries=inside.parts.map(({position,code},i)=>({position,code,id:String(i)}));
    for(let i=entries.length-1;i>=0;i--){
      const move=avoidInside(s,entries,sheet,i,mounts);
      if(move)return {settings:{...current,fixing:{...fixing,interior:settingsFor(move.next,current.fixing?.interior,entries)}},label:move.label};
    }
  }
}
