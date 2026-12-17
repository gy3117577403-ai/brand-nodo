import {mm} from "./ae-linkage";
import {avoidDoors} from "./ae-smart";
import {plan as controlPlan,refs,type Settings} from "./control-layout";
import {moveBox,preview,replaceBox,startState,type DraftPoints} from "./fastening-layout";
import {panelSize,type Hand,type Mount,type Spec} from "./fitting-layout";
import {trialFixings,type Fixing} from "./fixing-layout";
import {innerTravel} from "./inner-door-geometry";
import {overlapsBounds} from "./inner-door-layout";
import {availableInside,insideMount,planInside,rails,settingsFor,side,type Entry} from "./interior-layout";
import {createClearance} from "./lock-clearance";
import {closed,defaultMotion} from "./lock-motion";
import type {CabinetDraft,CabinetHole} from "./engineering-api";
import type {Plan} from "./assembly-layout";
import type {Sheet} from "./bom-data";
import type {PriceRecord} from "./price-library-api";

export type Advice={
  title:string; label:string; fixing:Fixing; trial?:string;
  swap?:{from:string;to:string}; size?:{width:number;height:number;depth:number}; omit?:string;
};
export type Context={
  sheet:Sheet; plan:Plan; records:PriceRecord[]; manual:CabinetHole[]; pins:string[];
  fixing?:Fixing; access?:number;
};
export const accessDefault=20;
export const specPin=(id:string)=>"spec/"+id;
export function advicePatch(d:CabinetDraft,records:PriceRecord[],a:Advice):Partial<CabinetDraft>|undefined{
  const patch:Partial<CabinetDraft>={fixingSettings:a.fixing};
  if(a.omit){
    const old=d.parts.find(p=>p.id===a.omit);
    if(!old||old.origin!=="engineering"||old.perUnit!==1||d.positionPins?.includes(old.id+"/0"))return;
    patch.parts=d.parts.filter(p=>p!==old);
  }
  if(a.size)patch.dimensions={...d.dimensions,width:String(a.size.width),height:String(a.size.height),depth:String(a.size.depth)};
  if(a.swap){
    const {from,to}=a.swap;
    const part=d.parts.find(p=>p.id===from),r=records.find(p=>p.id===to);
    if(!part||!r||part.origin==="sales"||r.kind!=="accessory"&&r.kind!=="auxiliary"||
        d.parts.some(p=>p.id===to)||d.positionPins?.includes(specPin(from)))return;
    const kind=r.kind;
    patch.parts=d.parts.map(p=>p!==part?p:{
      id:to,kind,code:r.code,name:r.name,unit:r.unit,specification:r.specification,version:r.version,
      origin:"engineering",perUnit:p.perUnit,partId:null,state:"placeable",note:""
    });
  }
  return patch;
}
const fixing=(c:Context)=>c.fixing??c.sheet.fixingPlan?.settings??c.sheet.linkage?.settings.fixing??trialFixings();
const ordered=<T>(a:T[])=>[...new Set(a)];
const interiorEntries=(sheet:Sheet):Entry[]=>(sheet.fixingPlan?.interior?.parts??[]).map(p=>({
  id:p.item+"/"+p.index,code:p.code,position:p.position
}));

// A side rail needs one continuous run behind both posts. Use the actual folded depth,
// rear limit and current offsets. A paired set changes SKU together or not at all.
export function railAdvice(c:Context):Advice[]{
  const {sheet,plan:{spec:s},pins,records,manual}=c;
  const f=sheet.fixingPlan,door=f?.innerDoor,layout=f?.interior;
  if(!door?.complete||!door.fits||!layout)return [];
  const post=door.parts.filter(k=>k.kind!=="leaf");
  const conflict=layout.parts.find(p=>rails[p.code]&&side(p.position.face)&&
    (p.issue||post.some(k=>overlapsBounds(p.bounds,k.bounds))));
  if(!conflict)return [];
  const src=conflict.code,group=layout.parts.filter(p=>p.item===conflict.item);
  if(group.some(p=>!side(p.position.face)))return [];
  const lockDoor=door.parts.some(k=>pins.includes(k.item+"/0"));
  const base=fixing(c),entries=interiorEntries(sheet);
  const locked=group.some(p=>pins.includes(p.item+"/"+p.index));
  const stock=records.filter(r=>rails[r.code]&&availableInside(r,s)&&
    !sheet.rows.some(row=>row.code===r.code)&&rails[r.code]<rails[src]);
  const alternatives=locked||pins.includes(specPin(conflict.item))?[]:
    stock.filter(r=>stock.filter(k=>k.code===r.code).length===1).sort((a,b)=>rails[b.code]-rails[a.code]);
  const choices=[records.find(r=>r.id===conflict.item),...alternatives];
  const results:Advice[]=[];
  const end=Math.max(...post.map(p=>p.bounds[4]));
  for(const row of choices){
    if(!row)continue;
    const code=row.code,swapping=code!==src;
    const positions=group.map(p=>{
      const zone=layout.zones[p.position.face],middle=(zone.first+zone.last)/2;
      const rear=zone.last-rails[code]/2-middle-1;
      const need=end+1+rails[code]/2-middle;
      const along=locked?p.position.along:Math.min(Math.floor(rear/5)*5,
        Math.max(p.position.along,Math.ceil(need/5)*5));
      return {p,along,front:middle+along-rails[code]/2};
    });
    const clearance=Math.min(...positions.map(p=>p.front))-end;
    const forward=Math.max(0,Math.ceil((1-clearance)/5)*5);
    const recess=mm(door.config.recess-forward);
    if(recess<24||forward&&lockDoor)continue;
    const innerDoor={...door.config,recess};
    const next=entries.map(e=>{
      const off=positions.find(v=>v.p.item+"/"+v.p.index===e.id);
      return off?{id:row.id+"/"+off.p.index,code,position:{...e.position,along:off.along}}:e;
    });
    const built=planInside(s,next,f);
    if(built.parts.some(p=>p.issue&&p.code===code))continue;
    const testSheet={...sheet,fixingPlan:{...f,interior:built}};
    const check=preview(s,{...startState(sheet),inner:innerDoor},testSheet,records,manual);
    if(!check.inner?.complete||check.inner.issues.length||check.ground?.issue||
        innerTravel(s,check.inner,built,check.ground,testSheet).warning)continue;
    const interior=settingsFor(next,base.interior,entries);
    if(swapping)delete interior[src];
    const motion=ordered(positions.map(v=>mm(v.along-v.p.position.along))).map(d=>
      d>0?"后移 "+d:d<0?"前移 "+(-d):"保持原位").join(" / ");
    results.push({title:swapping?"换用 "+rails[code]+" mm 轨":"保留 "+rails[src]+" mm 轨",
      label:"轨道"+motion+(motion==="保持原位"?"":" mm")+" · 内门进深 "+
        (forward?door.config.recess+" → ":"保持 ")+recess+" mm",
      fixing:{...base,innerDoor,interior},swap:swapping?{from:conflict.item,to:row.id}:undefined});
  }
  return results;
}

// Reserve free space above each opening, separately from the collision tolerance.
// Keep the user's turn, fastener type, hole pattern and copy numbers.
type Place={x:number;y:number;hand:Hand};
const at=(m:Mount):Place=>({x:m.x,y:m.y,hand:m.hand});
export function topSpace(m:Mount,all:Mount[],height:number){
  return mm(Math.min(height,...all.filter(n=>n!==m&&m.hand===n.hand&&n.y>m.y&&
    Math.abs(n.x-m.x)<(m.w+n.w)/2).map(n=>n.y-n.h/2))-m.y-m.h/2);
}
// This is a separate, explicitly requested change of scope. Never include it
// in a whole-cabinet optimization, even when no two-box pose fits.
export function oneBox(c:Context):Advice[]{
  const core=c.sheet.structurePlan,d=startState(c.sheet);
  if(!core||d.cfg.boxes.length!==2||d.cfg.boxes[0].id===d.cfg.boxes[1].id)return [];
  const access=c.access??d.cfg.access??accessDefault;
  const options:Advice[]=[];
  for(const [i,b] of d.cfg.boxes.entries()){
    const omit=d.cfg.boxes[1-i].id;
    if(c.pins.includes(omit+"/0"))continue;
    const fastening={...d.cfg,boxes:[b],approved:undefined,access};
    const test=preview(c.plan.spec,{...d,cfg:fastening,selected:0},c.sheet,c.records,c.manual);
    const m=test.boxes[0]?.mount;
    if(!m||m.issue||topSpace(m,[m],panelSize(c.plan.spec).height)<access)continue;
    const name=m.material.name.replace("（图纸版）","");
    const removed=c.records.find(r=>r.id===omit)?.name.replace("（图纸版）","");
    options.push({title:"只留 "+name,label:"本柜移除 "+removed+" 及其联动固定点",omit,
      fixing:{...fixing(c),structure:{...core.config,fastening}}});
  }
  return options;
}
export function boxAdvice(c:Context):Advice[]{
  const {sheet,records,manual,pins}=c,orig=c.plan.spec,core=sheet.structurePlan;
  const state=startState(sheet),count=state.cfg.boxes.length;
  if(!core||count!==2)return [];
  const access=c.access??state.cfg.access??accessDefault;
  const answer:Advice[]=[];
  function arrange(s:Spec,resized=false){
    const {width:w,height:h}=panelSize(s);
    const now=preview(s,state,sheet,records,manual);
    const boxes=now.boxes.map(q=>q.mount);
    if(boxes.length!==2||boxes.some(m=>m.rotation!==0))return;
    const [i,j]=boxes[0].h>=boxes[1].h?[0,1]:[1,0],a=boxes[i],b=boxes[j];
    const used=new Set<string>();
    function test(name:string,x:Place,y:Place){
      if(used.has(name))return;
      let d:DraftPoints=state;
      for(const [n,t] of [[i,x],[j,y]] as const){
        const m=boxes[n];
        if(pins.includes(m.id)&&(resized||Math.abs(t.x-m.x)>.001||Math.abs(t.y-m.y)>.001||t.hand!==m.hand))return;
        const rule=moveBox(s,{...m,hand:t.hand},t.x,t.y,false);
        d=replaceBox(d,n,{rule:s.model==="AE-202"?{...rule,face:t.hand}:rule});
      }
      const p=preview(s,d,sheet,records,manual),ms=p.boxes.map(t=>t.mount);
      if(p.boxes.some(t=>t.issue)||ms.length!==2||ms.some(m=>topSpace(m,ms,h)<access)||
          createClearance(s,ms,defaultMotion).at(closed))return;
      if(!resized&&state.cfg.access===access&&ms.every((m,k)=>m.hand===boxes[k].hand&&m.x===boxes[k].x&&m.y===boxes[k].y))return;
      const fastening={...d.cfg,approved:undefined,access};
      const label=[ms[i],ms[j]].map(m=>m.material.name.replace("（图纸版）","")+
        (s.model==="AE-202"?m.hand==="left"?" 左门":" 右门":"")+" "+mm(m.y)).join(" / ");
      answer.push({title:resized?[s.width,s.height,s.depth].join(" × ")+" · "+name:name,
        label:"中心距门底 "+label+" mm · 取放净空 ≥ "+access+" mm",
        fixing:{...fixing(c),structure:{...core!.config,fastening}},
        size:resized?{width:s.width,height:s.height,depth:s.depth}:undefined});
      used.add(name);
    }
    const gap=Math.max(1,access),x=w/2;
    if(s.model==="AE-202"){
      for(const hand of ordered([a.hand,b.hand] as Hand[]).concat(["left","right"])){
        const other=hand==="left"?"right":"left";
        test("左右门分装",{...at(a),hand},{...at(b),hand:other});
        test("左右门分装",{hand,x,y:h/2},{hand:other,x,y:h/2});
      }
    }
    const dy=(a.h+b.h)/2+gap,dx=(a.w+b.w)/2+gap;
    for(const hand of ordered([a.hand,b.hand])){
      for(const sign of [1,-1]){
        const name=sign===1?"大盒在下":"大盒在上";
        if(a.h+b.h+gap+36<=h){
          const mid=(h-a.h-b.h-gap)/2+(sign>0?a.h/2:b.h+a.h/2+gap);
          for(const y of ordered([a.y,b.y-sign*dy,mid,mid-10,mid+10])){
            for(const cx of ordered([x,a.x,b.x,x-20,x+20]))
              test(name,{hand,x:cx,y},{hand,x:cx,y:y+sign*dy});
            test(name,{hand,x:a.x,y},{hand,x:b.x,y:y+sign*dy});
          }
        }
        if(a.w+b.w+gap+36<=w){
          for(const u of [x-sign*(b.w+gap)/2,a.x,b.x-sign*dx]){
            for(const y of [h/2,a.y,b.y])test("并排安装",{hand,x:u,y},{hand,x:u+sign*dx,y});
          }
        }
      }
    }
  }
  arrange(orig);
  if(!answer.length&&orig.model==="AE-101"&&!pins.some(k=>!k.startsWith("spec/"))){
    for(const [width,height,depth] of [[600,800,300],[800,1000,350],[800,1200,400]]){
      if(width<orig.width||height<orig.height||depth<orig.depth||height===orig.height&&width===orig.width)continue;
      arrange({...orig,width,height,depth},true);
      if(answer.length)break;
    }
  }
  return answer.slice(0,3);
}

// A rear switch needs the lamp and its physical carrier to move together. Search
// the actual carrier offsets, not the unused percentage of an already fitted lamp.
export function controlAdvice(c:Context):Advice[]{
  const {sheet,plan:{spec:s,mounts},manual,pins}=c;
  const core=sheet.structurePlan,f=sheet.fixingPlan,door=f?.innerDoor;
  const cfg=core?.controls?.config,l=cfg?.leaves[0];
  if(s.model!=="AE-101"||!f||!door?.complete||!door.fits||!cfg||!l||!core?.controls?.issues.length)return [];
  const base=fixing(c),carrier=f.interior?.parts.find(p=>p.code===refs.holder&&p.position.face==="top");
  const pinned=(key:string)=>pins.includes("control/"+key+"/0");
  const fixedLight=pinned("light")||!!carrier&&pins.includes(carrier.item+"/"+carrier.index);
  const src={...l,pinStop:l.pinStop||pinned("stop"),pinSwitch:l.pinSwitch||pinned("sensor")};
  const pos=interiorEntries(sheet);
  const mountsFor=(y:number)=>{
    if(!carrier||y===carrier.y)return {mounts,sheet,interior:base.interior};
    const id=carrier.item+"/"+carrier.index;
    const entries=pos.map(e=>e.id!==id?e:{...e,position:{...e.position,along:mm(e.position.along+y-carrier.y)}});
    const layout=planInside(s,entries,f);
    if(layout.parts.some(p=>p.issue))return;
    // The lightweight planner uses instance keys. Restore BOM identities so
    // the support reuse check excludes exactly the carrier underneath this lamp.
    layout.parts.forEach((p,i)=>{p.item=f.interior!.parts[i].item;p.index=f.interior!.parts[i].index;});
    const part=layout.parts[entries.findIndex(p=>p.id===id)];
    const updated=mounts.map(m=>m.id===id?insideMount(part,m.material,m.id):m);
    return {mounts:updated,sheet:{...sheet,fixingPlan:{...f,interior:layout}},interior:settingsFor(entries,base.interior,pos)};
  };
  const start=core.controls.support?.y??s.depth*cfg.light.at/100;
  const span=cfg.light.enabled&&!fixedLight&&cfg.light.mount==="weld"?
    ordered([start,...[.6,.65,.7,.75,.55,.8].map(r=>Math.round(s.depth*r)),s.depth-50]):[start];
  const liftLock=pinned("lift"),variants=[src];
  if(src.lift&&!liftLock){
    for(const liftX of [78,98,138,158,188])if(liftX!==src.liftX&&liftX<s.width/2)variants.push({...src,liftX});
    if(!src.compact)variants.push({...src,compact:true,rise:Math.min(64,Math.max(38,src.rise))});
  }
  for(const leaf of variants){
    // Check the whole inner travel against the shoe before spending time
    // searching for the switch. This temporary isolation never changes a BOM.
    if(leaf.lift){
      const shoe=controlPlan(s,{...cfg,leaves:[{...leaf,sensor:false,stop:false}],light:{...cfg.light,enabled:false}},
        sheet,manual,mounts,true);
      if(shoe.issues.length)continue;
    }
    for(const y of span){
      const scope=mountsFor(y);
      if(!scope)continue;
      const next:Settings={...cfg,approved:undefined,leaves:[leaf],light:carrier||y===start?cfg.light:{...cfg.light,at:mm(y/s.depth*100)}};
      const change=avoidDoors(s,next,scope.sheet,manual,scope.mounts);
      const goal=change?.next??next,chosen=goal.leaves[0];
      const controls={...goal,leaves:[{...chosen,pinStop:l.pinStop,pinSwitch:l.pinSwitch}]};
      const test=controlPlan(s,controls,scope.sheet,manual,scope.mounts);
      if(test.issues.length||test.sequence?.minimum==null||test.leaves[0].limit<l.angle)continue;
      const edits=[change?.label,leaf.liftX!==l.liftX?"提升器距锁边 "+leaf.liftX+" mm":"",
        y!==start?(carrier?"灯及支架":"灯具")+" 深度 "+start+" → "+y+" mm":"",
        "外门 "+l.angle+"° · 内门 90°"].filter(Boolean);
      const trial=[chosen.low?"低矮导向座":"",chosen.compact?"低矮提升座及挂板":"",
        chosen.fit&&chosen.fit!=="jp"?"开关支架":""].filter(Boolean);
      return [{title:chosen.compact?"低矮提升座 · 联动试装":"门控联合调位",label:edits.join(" · "),
        fixing:{...base,interior:scope.interior,structure:{...core.config,controls}},
        trial:trial.length?trial.join("、")+"待核 · 不自动加工":undefined}];
    }
  }
  return [];
}
