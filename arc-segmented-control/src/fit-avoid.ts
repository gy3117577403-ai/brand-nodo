import {planAssembly,type Plan} from "./assembly-layout";
import {avoidBox,avoidDoors,avoidLight,avoidVent,crossMoves,insideMoves,railWithDoor,stackBoxes,stripWithEntry} from "./ae-smart";
import {settingsFor} from "./interior-layout";
import {railAdvice,boxAdvice,controlAdvice,oneBox,advicePatch,type Advice} from "./ae-layout-advice";
import {difference} from "./assembly-choices";
import {moveStation,moveMiddle} from "./hinge-layout";
import {startState} from "./fastening-layout";
import {suggestions} from "./ae-repairs";
import {previewAssembly,type CabinetDraft} from "./engineering-api";
import {activeHoles} from "./hole-policy";
import {positionRule,panelSize} from "./fitting-layout";
import {anchorKey,boxRule,preserveCuts} from "./ae-position";
import {blocks,ignored,type Problem} from "./ae-issues";
import type {Sheet} from "./bom-data";
import type {PriceRecord} from "./price-library-api";
import type {HoleFlow} from "./hole-flow";

type Move={label:string;patch:Partial<CabinetDraft>};
type Option={steps:Move[];plan:Plan;remaining:string[];left:number;solved:number;patch:Partial<CabinetDraft>;
  advice?:Advice;effects?:string[];innerPivot?:[number,number]};
const alive=(issues:Problem[])=>issues.filter(p=>p.fit&&!ignored(p));
const signature=(p:Problem)=>p.fit?[p.fit.a,p.fit.b,p.fit.code,p.fit.kind].join("|"):p.finding?.key??p.title;
const lineage=(d:CabinetDraft,s:Sheet,records:PriceRecord[])=>planAssembly(s,records,d.parts,false,d.sheetStock.door?.thickness,
  s.linkage?.settings,d.lockRules,activeHoles(d),false,d.hingeSettings);

function* moves(id:string,q:Problem,d:CabinetDraft,s:Sheet,plan:Plan,records:PriceRecord[],whole:boolean):Generator<Move>{
  const m=plan.mounts.find(m=>m.id===id),pins=d.positionPins??[];
  if(pins.includes(m?anchorKey(m):id))return;
  const core=s.structurePlan,fix=d.fixingSettings??s.fixingPlan?.settings,manual=activeHoles(d);
  const spec=plan.spec;
  if(m?.profile==="lock"){
    yield* suggestions({...q,go:"assembly",target:m.id},d,s);
  }
  if(m?.hardware==="hinge"&&s.hingePlan){
    const hp=s.hingePlan,n=hp.count/(spec.model==="AE-202"?2:1);
    const offsets=d.hingeSettings??{hingeTop:hp.top,hingeBottom:hp.bottom,sides:hp.sides,middle:hp.middle};
    for(const delta of [-10,10,-25,25,-50,50,-85,85]){
      const z=m.y+delta;
      if(z<30||z>spec.height-30)continue;
      const hingeSettings=m.end?moveStation(spec,offsets,n,m.end,z):moveMiddle(spec,offsets,n,m.rank??1,z);
      yield {label:"铰链 · 距底 "+z+" mm",patch:{hingeSettings}};
    }
  }
  if(!core||!fix)return;
  const patch=(part:Partial<typeof core.config>)=>({fixingSettings:{...fix,structure:{...core.config,...part}}});
  const inside=s.fixingPlan?.interior;
  if(m?.crossbar){
    for(const move of crossMoves(spec,s,plan.mounts,m.crossbar))
      yield {label:move.label,patch:{fixingSettings:{...fix,crossbars:move.next}}};
  }
  if(m?.interior&&inside){
    const entries=inside.parts.map(p=>({id:p.item+"/"+p.index,position:p.position,code:p.code}));
    const i=inside.parts.findIndex(p=>p.item===m.material.id&&p.index===m.index);
    for(const move of insideMoves(spec,entries,s,i,plan.mounts,true)){
      if(move.next.some((e,j)=>e!==entries[j]&&pins.includes(e.id)))continue;
      yield {label:move.label,patch:{fixingSettings:{...fix,interior:settingsFor(move.next,fix.interior,entries)}}};
    }
    if(whole){
      const pair=railWithDoor(spec,s,records,manual,pins);
      if(pair)yield {label:pair.label,patch:{fixingSettings:{...fix,innerDoor:pair.innerDoor,interior:pair.interior}}};
      const joint=stripWithEntry(spec,s,manual,plan.mounts,pins);
      if(joint)yield {label:joint.label,patch:{fixingSettings:{...fix,structure:{...core.config,entry:joint.entry},interior:joint.interior}}};
    }
  }
  if(m?.fastening){
    const state=startState(s,m);
    const size=panelSize(spec),margin=38;
    for(const [x,y] of [[m.x,Math.max(m.h/2+margin,Math.min(size.height-m.h/2-margin,m.y))],
      [Math.max(m.w/2+margin,Math.min(size.width-m.w/2-margin,m.x)),m.y],[size.width/2,m.y],
      [size.width/2,size.height/2],[size.width/2,m.h/2+margin],[size.width/2,size.height-m.h/2-margin]]){
      if(x===m.x&&y===m.y)continue;
      yield {label:m.material.name+" · 中心 "+x+" / "+y+" mm",patch:{fixingSettings:boxRule(s,d,m,positionRule(spec,m,x,y))}};
    }
    const move=avoidBox(spec,state,s,records,manual,state.selected);
    if(move)yield {label:move.label,patch:patch({fastening:move.next.cfg})};
    if(whole){
      const pair=stackBoxes(spec,s,records,manual,pins);
      if(pair)yield {label:pair.label,patch:patch({fastening:pair.next.cfg})};
    }
  }
  if(id.startsWith("panel/v")&&core.panels){
    const m=avoidVent(spec,core.panels.config,s,manual,plan.mounts,+id.slice(7));
    if(m)yield {label:m.label,patch:patch({panels:m.next})};
  }
  if(id.startsWith("control/")&&core.controls){
    const cfg=core.controls.config;
    const move=id.includes("light")?avoidLight(spec,cfg,s,manual,plan.mounts):avoidDoors(spec,cfg,s,manual,plan.mounts);
    if(move&&move.next.light.original===cfg.light.original&&move.next.light.mount===cfg.light.mount){
      const pinned=cfg.leaves.some((l,i)=>{
        const a=move.next.leaves[i];
        return !a||((l.pinStop||pins.includes("control/stop/"+i)||pins.includes("control/stop/"+i+"/bottom"))&&(l.pivot!==a.pivot||l.seat!==a.seat||l.back!==a.back||l.low!==a.low))||
          ((l.pinSwitch||pins.includes("control/sensor/"+i))&&(l.sense!==a.sense||l.offsetY!==a.offsetY||l.fit!==a.fit));
      });
      if(!pinned)yield {label:move.label,patch:patch({controls:move.next})};
    }
  }
  if(m?.inner&&s.fixingPlan?.innerDoor&&!plan.mounts.some(n=>n.inner&&pins.includes(anchorKey(n)))){
    const c=s.fixingPlan.innerDoor.config;
    for(const dy of [5,10,20,35,50,80,-10,-20]){
      const recess=c.recess+dy;
      if(recess<15||recess>spec.depth-28)continue;
      yield {label:"内门进深 "+c.recess+" → "+recess+" mm",patch:{fixingSettings:{...fix,innerDoor:{...c,recess}}}};
    }
  }
}

function effects(before:Sheet,after:Sheet,advice:Advice){
  const lines=difference(before,after);
  const price=(s:Sheet,id:string)=>{
    const r=s.rows.find(v=>v.id===id);
    return r?.price==null||r.price===""?"待核价":(r.basis==="业务价"||r.basis==="business"?"业务价 ":"参考价 ")+r.price+" 元/"+r.unit;
  };
  if(advice.swap){
    const a=price(before,advice.swap.from),b=price(after,advice.swap.to);
    lines.push(a===b?"单价 "+a+" · 按新物料独立计价":a+" → "+b);
  }
  if(advice.size)lines.unshift("保留两盒需调整柜体规格");
  if(after.structurePlan?.fastening?.pending)lines.push("固定点待重新确认");
  if(after.structurePlan?.controls?.pending)lines.push("顶板种焊点待重新确认");
  if(advice.trial)lines.push(advice.trial);
  return lines;
}

export async function arrange(project:string,draft:CabinetDraft,sheet:Sheet,records:PriceRecord[],
  inspect:HoleFlow["inspect"],single:string|undefined,signal:AbortSignal,access?:number,focus?:Problem,keepCabinet=false){
  let d=draft,s=sheet,plan=lineage(d,s,records),issues=inspect(d,s);
  const initial=alive(issues).length,steps:Move[]=[],options:Option[]=[];
  // Test complete alternatives on the real project before exposing any changes.
  // A previously ignored risk must not grant approval to a moved or replaced part.
  const candidates=(state:CabinetDraft,source:Sheet,layout:Plan)=>{
    const ctx={sheet:source,records,plan:layout,manual:activeHoles(state),pins:state.positionPins??[],
      access,fixing:state.fixingSettings};
    const selected=focus?.fit;
    if(keepCabinet)return oneBox(ctx);
    const covers=(id:string)=>!selected||id===selected.a||id===selected.b;
    const weight=(a:Advice)=>a.size?3:a.swap?2:a.trial?1:0;
    const families=[
      {match:layout.mounts.some(m=>m.fastening&&covers(m.id)),rows:layout.mounts.some(m=>m.fastening&&
        (m.issue||m.id===selected?.a||m.id===selected?.b))?boxAdvice(ctx):[]},
      {match:layout.mounts.some(m=>m.interior&&covers(m.id)),rows:railAdvice(ctx)},
      {match:[selected?.a,selected?.b].some(t=>t?.startsWith("control/")),rows:controlAdvice(ctx)}
    ];
    return families.sort((a,b)=>Number(b.match)-Number(a.match)).flatMap(g=>g.rows.sort((a,b)=>weight(a)-weight(b)));
  };
  const check=async(a:Advice,prior:Problem[],state:CabinetDraft,source:Sheet)=>{
    signal.throwIfAborted();
    const patch=advicePatch(state,records,a);
    if(!patch)return;
    const next={...state,...patch};
    const preview=await previewAssembly(project,next,signal);
    signal.throwIfAborted();
    // Only the selected SKU and the size-dependent standard rows can change.
    const expected=source.rows.filter(r=>!r.depth&&!(a.size&&r.standard)&&r.id!==a.omit);
    if(a.omit&&preview.rows.some(r=>r.id===a.omit))return;
    if(expected.some(r=>!preview.rows.some(t=>!t.depth&&t.id===(a.swap?.from===r.id?a.swap.to:r.id)&&t.perUnit===r.perUnit)))return;
    if(a.swap&&preview.rows.some(r=>r.id===a.swap!.from))return;
    const result=inspect(next,preview);
    const previous=new Set(prior.filter(p=>!ignored(p)&&(blocks(p)||p.fit||p.finding)).map(signature));
    if(alive(result).length>=alive(prior).length||result.some(p=>!ignored(p)&&(blocks(p)||p.fit||p.finding)&&!previous.has(signature(p))))return;
    return {patch,next,preview,result,plan:lineage(next,preview,records)};
  };
  if(!single&&initial){
    for(const a of candidates(d,s,plan)){
      if(options.length===3)break;
      const result=await check(a,issues,d,s);
      if(!result)continue;
      let current=result,description=a;
      const parts:Move[]=[{label:a.label,patch:result.patch}];
      // Solve independent groups in sequence, recomputing geometry after each edit.
      for(let round=0;!keepCabinet&&round<3&&alive(current.result).length;round++){
        let extra=false;
        for(const other of candidates(current.next,current.preview,current.plan)){
          if(other.size||other.swap&&description.swap)continue;
          const checked=await check(other,current.result,current.next,current.preview);
          if(!checked)continue;
          current=checked;
          description={...description,trial:other.trial??description.trial,swap:other.swap??description.swap};
          parts.push({label:other.label,patch:checked.patch});
          extra=true;break;
        }
        if(!extra)break;
      }
      const remaining=alive(current.result).map(signature);
      if(focus&&remaining.includes(signature(focus)))continue;
      const patch=Object.assign({},...parts.map(t=>t.patch)) as Partial<CabinetDraft>;
      if(!options.some(t=>JSON.stringify(t.patch)===JSON.stringify(patch)))
        options.push({steps:parts,advice:description,plan:current.plan,remaining,left:remaining.length,solved:initial-remaining.length,
          patch,effects:effects(sheet,current.preview,description),innerPivot:current.preview.fixingPlan?.innerDoor?.pivot});
    }
    if(options.length)return options.sort((a,b)=>b.solved-a.solved);
    // Never fall back to a stack that used a different retrieval allowance.
    const pair=plan.mounts.filter(m=>m.fastening&&(m.id===focus?.fit?.a||m.id===focus?.fit?.b));
    if(keepCabinet||pair.length===2||focus?.fit?.code==="box-access"||focus?.fit?.code==="rail-post")return [];
  }
  const recent=(id:string)=>{
    const m=plan.mounts.find(m=>m.id===id);
    if(!m)return 0;
    const order=d.parts.findIndex(p=>p.id===m.material.id);
    const change=d.assemblyOptions?.actions?.findIndex(a=>a.target===m.material.id)??-1;
    return (change>=0?d.parts.length+change+1:order+1)*100+m.index;
  };
  // Each step is tested on the preceding preview. Never apply an intermediate draft.
  for(let count=0;count<Math.min(initial,24);count++){
    let accepted=false;
    // An earlier move can free a position that was unavailable in the prior scene.
    const tried=new Set<string>();
    const current=alive(issues),previous=new Set(issues.filter(p=>blocks(p)||p.fit||p.finding).filter(p=>!ignored(p)).map(signature));
    for(const q of current){
      const {a,b}=q.fit!;
      const ids=single?[single].filter(i=>i===a||i===b):[a,b].filter((i):i is string=>!!i).sort((x,y)=>recent(y)-recent(x));
      for(const id of ids){
        if(tried.has(id))continue;
        tried.add(id);
        for(const option of moves(id,q,d,s,plan,records,!single)){
          signal.throwIfAborted();
          const patch=preserveCuts(d,s,option.patch);
          const fix=patch.fixingSettings,core=fix?.structure,fastening=core?.fastening;
          if(access!=null&&fix&&core&&fastening&&plan.mounts.some(m=>m.id===id&&m.fastening)){
            patch.fixingSettings={...fix,structure:{...core,fastening:{...fastening,access,approved:undefined}}};
          }
          const next={...d,...patch};
          const preview=await previewAssembly(project,next,signal);
          if(preview.rows.some(r=>!sheet.rows.some(b=>b.id===r.id&&b.perUnit===r.perUnit))||sheet.rows.length!==preview.rows.length)continue;
          const result=inspect(next,preview);
          signal.throwIfAborted();
          if(alive(result).length>=current.length||result.some(p=>!ignored(p)&&(blocks(p)||p.fit||p.finding)&&!previous.has(signature(p))))continue;
          if(single&&result.some(p=>!ignored(p)&&signature(p)===signature(q)))continue;
          const updated=lineage(next,preview,records);
          if(single){
            const remaining=alive(result).map(signature);
            if(!options.some(o=>JSON.stringify(o.patch)===JSON.stringify(patch)))
              options.push({steps:[option],plan:updated,remaining,left:remaining.length,solved:initial-remaining.length,patch});
            if(options.length>=3)break;
            continue;
          }
          steps.push({...option,patch});d=next;s=preview;issues=result;plan=updated;
          accepted=true;break;
        }
        if(accepted)break;
      }
      if(accepted)break;
    }
    if(!accepted||single)break;
  }
  if(steps.length)options.push({steps,plan,remaining:alive(issues).map(signature),left:alive(issues).length,
    solved:initial-alive(issues).length,patch:Object.assign({},...steps.map(step=>step.patch)) as Partial<CabinetDraft>});
  return options.sort((a,b)=>b.solved-a.solved);
}
