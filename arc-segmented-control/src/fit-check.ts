import type {Plan} from "./assembly-layout";
import type {Note} from "./cabinet-review";
import type {Sheet} from "./bom-data";
import {overlaps,panelSize,type Mount} from "./fitting-layout";
import {accessDefault,topSpace} from "./ae-layout-advice";
import {innerJointConflicts,overlapsBounds} from "./inner-door-layout";
import {rails} from "./interior-layout";
import {controlRef} from "./lock-clearance";

export type Decisions=Record<string,"ignore"|"contact">;
export type Gap={key:string;target:string;title:string;other?:string};
export type Clash={
  key:string;a:string;b?:string;label:string;code:string;kind:"review"|"clearance"|"process";
  decision?:Decisions[string];
};
export const controlName:Record<string,string>={sensor:"行程开关",stop:"门限位器",lift:"门提升器",light:"照明灯"};
export function partLabel(id:string,mounts:Mount[],fallback="结构件"){
  const m=mounts.find(q=>q.id===id);
  if(m){
    const same=mounts.filter(q=>q.material.id===m.material.id);
    const side=m.hand==="left"?"左":"右";
    return m.material.name.replace("（图纸版）","")+(same.length>1?" · "+side+" "+(m.index+1):"");
  }
  if(id.startsWith("control/stop/"))return id.endsWith("/bottom")?"门限位器 · 下":"门限位器 · 上";
  if(id.startsWith("control/"))return controlName[id.split("/")[1]]??fallback;
  if(id.startsWith("panel/v"))return "通风件 "+(+id.slice(7)+1);
  return ({diagram:"图纸锁",keeper:"中缝锁扣",foam:"发泡条",seam:"中缝搭边"} as Record<string,string>)[id]??fallback;
}
function key(value:unknown){
  const str=JSON.stringify(value,(_,v)=>typeof v==="number"?Math.round(v*1e5)/1e5:v);
  let x=2166136261,y=0x9e3779b9;
  for(let i=0;i<str.length;i++){
    x=Math.imul(x^str.charCodeAt(i),16777619);
    y=Math.imul(y^str.charCodeAt(i),2246822519);
  }
  return "fit-"+[x,y].map(n=>(n>>>0).toString(16).padStart(8,"0")).join("");
}

export function classifyContacts(notes:Note[],plan:Plan,sheet:Sheet){
  const {mounts,spec:s}=plan,c=sheet.structurePlan,f=sheet.fixingPlan;
  const byId=new Map(mounts.map(m=>[m.id,m]));
  const leaf=mounts.find(m=>m.inner?.kind==="leaf")?.id;
  const locks=sheet.lockPlan??[], p=c?.panels;
  const hard=[...[c,p,c?.controls,c?.fastening,c?.entry,f,f?.innerDoor,f?.crossbars].flatMap(v=>v?.issues??[]),
    ...(f?.innerDoor?innerJointConflicts(f.innerDoor):[]),...locks.map(v=>v.issue),sheet.hingePlan?.issue].filter(Boolean);
  const geometry=(id:string|undefined)=>{
    if(!id)return;
    const m=byId.get(id);
    if(m)return [m.id,m.hand,m.size,m.x,m.y,m.rotation,m.rule.side,m.material.version,m.rod?.length,
      m.inner?.bounds,m.interior?.bounds,m.crossbar?.bounds,m.crossbar?.supports,m.fix?.z,m.outfit?.depth,m.inner&&f?.innerDoor?.pivot];
    return id.startsWith("panel/v")?p?.config.vents[+id.slice(7)]:
      id.startsWith("control/")?c?.controls?.config:id==="foam"?sheet.linkage?.settings.radius:p?.config.lock;
  };
  const scope=[s.model,s.hinge,s.width,s.height,s.depth,s.gauge,s.frameGauge,c?.gauge];
  const candidates=(text:string)=>mounts.filter(m=>text.includes(m.material.name)||
    !!m.interior?.name&&text.includes(m.interior.name));
  const paired=new Set<string>();
  // The assembly can fan one post warning out to all three members. Rebuild
  // exact pairs from the envelopes so the camera lands on the physical rail.
  for(const post of mounts.filter(m=>m.inner&&m.inner.kind!=="leaf")){
    for(const rail of mounts.filter(m=>m.interior&&rails[m.interior.code])){
      if(!overlapsBounds(post.inner!.bounds,rail.interior!.bounds))continue;
      const title=post.material.name+"与"+rail.material.name+"重叠";
      const reverse=rail.material.name+" · 与"+post.material.name+"重叠";
      if(!notes.some(n=>n.text===title||n.text===reverse))continue;
      for(let i=notes.length-1;i>=0;i--){
        const n=notes[i];
        if(!n.contact&&!n.fit&&(n.text===title||n.text.endsWith(" · "+title)||n.text===reverse))notes.splice(i,1);
      }
      notes.push({level:"干涉",text:title,target:rail.id,fit:{a:rail.id,b:post.id,label:title,code:"rail-post",kind:"process",
        key:key([scope,geometry(rail.id),geometry(post.id),"rail-post"])}});
    }
  }
  const boxes=mounts.filter(m=>m.fastening);
  const target=c?.fastening?.config.access??accessDefault;
  for(const box of boxes){
    if(box.issue||box.rotation||boxes.length<2)continue;
    const clear=topSpace(box,boxes,panelSize(s).height);
    if(clear<0||clear>=target)continue;
    const other=boxes.find(m=>m.hand===box.hand&&m.y>box.y&&Math.abs(m.y-m.h/2-box.h/2-box.y-clear)<.01&&Math.abs(box.x-m.x)<(box.w+m.w)/2);
    const text=partLabel(box.id,mounts)+" · 上方净空 "+clear+" mm，取放预留 "+target+" mm";
    notes.push({level:"待核",text,target:box.id,fit:{a:box.id,b:other?.id,label:text,code:"box-access",kind:"review",
      key:key([scope,geometry(box.id),geometry(other?.id),target,"access"])}});
  }
  // Enumerate every door pair. The per-part warning used by the renderer only names its first partner.
  const door=mounts.filter(m=>!m.hardware||m.direction);
  for(let i=0;i<door.length;i++)for(const b of door.slice(i+1)){
    const a=door[i];
    if(a.direction&&b.direction||!overlaps(a,b))continue;
    const label=partLabel(a.id,mounts)+" 与 "+partLabel(b.id,mounts);
    const process=hard.some(t=>t&&/重叠|冲突/.test(t)&&[a,b].some(m=>t.includes(m.material.name)||m.issue&&t.includes(m.issue)));
    notes.push({level:"干涉",target:a.id,text:label+" 重叠",fit:{a:a.id,b:b.id,label,code:"overlap",
      kind:process?"process":"review",key:key([scope,geometry(a.id),geometry(b.id),"overlap"])}});
    for(const [m,o] of [[a,b],[b,a]])paired.add(m.id+"|与"+o.material.name+"重叠");
  }
  for(const gap of sheet.fitFindings??[]){
    if(!byId.has(gap.target))continue;
    const generic=!!byId.get(gap.target)?.pose;
    const b=gap.other==="inner"?leaf:gap.other??(generic?undefined:"foam");
    if(generic){
      // Keep the server key for this exact pair so a single review decision suffices.
      for(let i=notes.length-1;i>=0;i--){
        const n=notes[i],f=n.fit;
        if(b&&f?.code==="overlap"&&[f.a,f.b].includes(b)&&[f.a,f.b].includes(gap.target)
          ||!b&&!n.fit&&n.target===gap.target&&n.text.endsWith(gap.title.split(" · ").at(-1)!))notes.splice(i,1);
      }
    }
    notes.push({level:"干涉",text:partLabel(gap.target,mounts)+" · "+gap.title,target:gap.target,
      fit:{key:gap.key,a:gap.target,b,label:gap.title,code:gap.title,kind:"clearance"}});
  }
  for(const n of notes){
    if(n.level!=="干涉"||n.point||n.fit||/\bH\d+\b/.test(n.text))continue;
    const hit=n.contact,t=n.text;
    const exact=mounts.filter(m=>m.issue&&(t===m.issue||t===m.material.name+" · "+m.issue));
    const vent=p?.config.vents.findIndex((_,i)=>{
      const g=p.groups[p.groups.length-p.config.vents.length+i];
      return g?.issue&&t.includes(g.name)&&t.includes(g.issue);
    })??-1;
    const matches=candidates(t);
    const a=n.target??(exact.length===1?exact[0].id:vent>=0?"panel/v"+vent:
      controlRef(s,t)??(matches.length===1?matches[0].id:/内门/.test(t)?leaf:undefined));
    if(!a)continue;
    const main=byId.get(a);
    const related=matches.filter(m=>m.id!==a&&m.material.id!==main?.material.id);
    const vents=p?.groups.slice(p.groups.length-p.config.vents.length)??[];
    const group=vents[vent];
    // Match the same 1 mm separation and insertion order as ae_panels.check.
    // Repeated fans can share the same model number on different sheets.
    const partners=group?.issue==="与其他孔组重叠"?vents.slice(0,vent).flatMap((v,i)=>
      v.face===group.face&&[0,1].every(j=>Math.min(v.bounds[j+2],group.bounds[j+2])+1>
        Math.max(v.bounds[j],group.bounds[j]))?["panel/v"+i]:[]):[];
    const b=hit?hit.other??(/与(上框|下框|左框|右框)$/.test(hit.label)?"frame/"+hit.label.slice(-2):undefined):partners[0]??(related.length===1?related[0].id:/内门/.test(t)&&a!==leaf?leaf:
      /发泡|密封带/.test(t)?"foam":/锁杆|门锁|锁舌/.test(t)&&locks.length===1&&locks[0].id!==a?locks[0].id:undefined);
    const process=hard.some(v=>v&&(v===t||t.endsWith(" · "+v)||v===main?.issue||v.includes(t)))||
      !hit&&!/间隙|干涉|重叠|碰撞|靠近|挡住|避开|接触/.test(t);
    const code=hit?(hit.inner!=null?"inner":"motion"):/间隙|靠近/.test(t)?"distance":"overlap";
    n.target=a;
    n.fit={a,b,label:hit?.label??t,code,kind:process?"process":"review",
      key:key([scope,geometry(a),geometry(b),a,b,hit?.label??t,hit?.spot,hit?.pose,hit?.inner,
        hit&&c?.controls?.config,hit&&p?.config.brace])};
    for(const partner of partners.slice(1)){
      const text=partLabel(a,mounts)+" 与 "+partLabel(partner,mounts)+" 重叠";
      notes.push({level:"干涉",target:a,text,fit:{...n.fit,b:partner,label:text,key:key([scope,a,partner,geometry(a),geometry(partner),code])}});
    }
  }
  // Discard a duplicated text-only catalog note once the same instance
  // has an actionable measurement on the sheet.
  for(let i=notes.length-1;i>=0;i--){
    const n=notes[i];
    if(n.level!=="待核")continue;
    const [name,reason]=n.text.replace("（图纸版）","").split(" · ");
    if(reason&&notes.some(v=>v.fit?.kind==="clearance"&&v.fit.label===reason&&v.text.startsWith(name)))notes.splice(i,1);
  }
  // Put an exact inner-door replay on its process finding. Keep a distinct
  // outer-door sweep, even if both sweeps concern the same two components.
  const replayed=new Set<Note>();
  for(const n of notes){
    const q=n.fit;
    if(q?.kind!=="process"||!n.text.includes("内门开至")||!q.b)continue;
    const replay=notes.find(v=>v.contact?.inner!=null&&v.fit&&
      [q.a,q.b].includes(v.fit.a)&&[q.a,q.b].includes(v.fit.b??"")&&
      Math.abs(Number(n.text.match(/([\d.]+)°/)?.[1])-v.contact.inner)<.6);
    if(replay){n.contact=replay.contact;replayed.add(replay);}
  }
  for(let i=notes.length-1;i>=0;i--)if(replayed.has(notes[i]))notes.splice(i,1);
  // Retain explicit manufacturing failures even if their preview overlaps an advisory.
  const seen=new Set<string>();
  const pairs=notes.filter(n=>n.fit?.b&&n.text.endsWith("重叠")&&n.fit.code==="overlap"&&n.fit.kind==="process"&&byId.get(n.fit.a)?.fastening&&byId.get(n.fit.b)?.fastening);
  const redundant=new Set(notes.filter(n=>n.text.includes("与其他资料盒重叠")&&pairs.some(x=>[x.fit?.a,x.fit?.b].includes(n.target)&&!!n.target||
    (n.target==null&&x.fit&&byId.get(x.fit.a)?.fastening))));
  for(let i=notes.length-1;i>=0;i--)if(redundant.has(notes[i]))notes.splice(i,1);
  for(let i=notes.length-1;i>=0;i--){
    const n=notes[i],q=n.fit;
    if(!q)continue;
    const msg=n.text.split(" · ").at(-1);
    if(seen.has(q.key)||q.kind!=="process"&&paired.has(q.a+"|"+msg)||
       !n.contact&&q.kind!=="process"&&notes.some(o=>o.contact&&o.fit&&[o.fit.a,o.fit.b].includes(q.a)&&
       (q.b?[o.fit.a,o.fit.b].includes(q.b):/解锁|关门/.test(n.text)||/框包络/.test(n.text)&&/框/.test(o.contact.label)||/安装板包络/.test(n.text)&&o.contact.label.includes("安装板")||/铰链包络/.test(n.text)&&o.contact.label.includes("铰链"))))notes.splice(i,1);
    else seen.add(q.key);
  }
}
