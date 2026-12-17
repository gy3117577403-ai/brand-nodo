import {useEffect,useState} from "react";
import {Check,LockKeyhole,LockKeyholeOpen,RotateCcw,X} from "lucide-react";
import {FloatingButtonGroup} from "./arc/floating-button-group/floating-button-group";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import {previewAssembly,type CabinetDraft} from "./engineering-api";
import type {CabinetEditor} from "./assembly-choices";
import type {Sheet} from "./bom-data";
import {isJoint} from "./hinge-layout";
import {baseRule,positionRule,type Mount,type Spec,type Rule} from "./fitting-layout";
import {kindOf,recommended} from "./lock-pattern";
import {trialFixings} from "./fixing-layout";

type Patch=Partial<CabinetDraft>;
export const anchorKey=(m?:Mount)=>isJoint(m)?"hinge":m?.fix?.kind??m?.id??"";
export function preserveCuts(d:CabinetDraft,s:Sheet,patch:Patch):Patch{
  if(!patch.hingeSettings?.sides||d.hingeSettings?.sides||patch.lockRules)return patch;
  return {...patch,lockRules:{...Object.fromEntries((s.lockPlan??[]).filter(g=>g.rule).map(g=>[g.id,{rule:g.rule}])),...d.lockRules}};
}
export function boxRule(s:Sheet,d:CabinetDraft,m:Mount,rule:Rule){
  const f=d.fixingSettings??s.fixingPlan?.settings??trialFixings();
  const core=s.structurePlan!,c=core.fastening!;
  const boxes=c.boxes.map(b=>b.option.id===m.material.id&&b.option.index===m.index?{...b.option,rule}:b.option);
  return {...f,structure:{...core.config,fastening:{...c.config,boxes,approved:undefined}}};
}
export function usePlacement(editor:CabinetEditor|undefined,base:Sheet){
  const [patch,set]=useState<Patch>();
  const [check,show]=useState<{patch:Patch;sheet?:Sheet;error?:string}>();
  const draft=editor?.draft,tag=JSON.stringify(draft);
  useEffect(()=>{set(undefined);show(undefined);},[tag,editor?.project]);
  useEffect(()=>{
    if(!patch||!draft||!editor)return;
    const ac=new AbortController(),job={...draft,...preserveCuts(draft,base,patch)};
    const timer=setTimeout(()=>previewAssembly(editor.project,job,ac.signal)
      .then(sheet=>{if(!ac.signal.aborted)show({patch,sheet});})
      .catch(e=>{if(!ac.signal.aborted)show({patch,error:e.message});}),180);
    return ()=>{clearTimeout(timer);ac.abort();};
  },[patch,tag,editor?.project]);
  const write=(data:Patch)=>set(p=>({...p,...data}));
  const current=patch&&check?.patch===patch?check:undefined;
  const cancel=()=>set(undefined);
  return {active:!!patch,patch,write,cancel,sheet:current?.sheet??base,working:!!patch&&!current,
    draft:draft&&{...draft,...patch},error:current?.error,
    apply:()=>{if(editor&&draft&&patch&&current?.sheet){editor.apply(preserveCuts(draft,base,patch));cancel();}}};
}

export function PositionTools({session:t,m,spec,sheet,ruleChange,issue}:{
  session:ReturnType<typeof usePlacement>;m:Mount;spec:Spec;sheet:Sheet;ruleChange?:(r:Rule)=>void;issue?:string;
}){
  const d=t.draft!,id=anchorKey(m),pins=d.positionPins??[],pinned=pins.includes(id);
  const hp=sheet.hingePlan,fix=m.fix?.kind,lock=kindOf(m);
  const mode=m.rule.vertical==="ratio"?"ratio":m.rule.vertical==="center"?"center":"edge";
  function reset(){
    if(isJoint(m)&&hp){
      t.write({hingeSettings:{hingeTop:57.5,hingeBottom:57.5,sides:d.hingeSettings?.sides??hp.sides}});
    }else if(fix){
      const f=d.fixingSettings??sheet.fixingPlan?.settings??trialFixings();
      t.write({fixingSettings:{...f,[fix]:{...f[fix],points:trialFixings()[fix].points,sync:true}}});
    }else if(lock){
      const two=sheet.lockPlan?.length===2;
      ruleChange?.({...recommended(m,spec),vertical:two?"ratio":"center",y:two?m.index?25:75:0});
    }else if(m.material.fitting){
      const rule=baseRule(spec,m.material.fitting.rules,m.index);
      if(rule)ruleChange?.({...rule,side:"inside"});
    }
  }
  return <div className="ae-position">
    <div className="asm-pair"><strong>调整位置</strong><button type="button" aria-pressed={pinned}
      onClick={()=>t.write({positionPins:pinned?pins.filter(k=>k!==id):[...pins,id]})}>
      {pinned?<LockKeyhole size={14}/>:<LockKeyholeOpen size={14}/>}{pinned?"已锁定":"锁定位置"}</button></div>
    {ruleChange&&<SegmentedControl fullWidth label="柜体变更时的位置基准" value={mode}
      options={[{value:"center",label:"随中心"},{value:"edge",label:"固定边距"},{value:"ratio",label:"等比例"}]}
      onValueChange={value=>ruleChange(positionRule(spec,m,m.x,m.y,{...m.rule,across:lock?"latch":value==="edge"?"left":value as "center"|"ratio",
        vertical:value==="edge"?"bottom":value as "center"|"ratio"}))}/>}
    <small role="status">{t.error||issue||(t.working?"核对位置中…":pinned?"已排除自动调位，可手动修改":"拖动配件 · 方向键 1 mm · Shift 加速")}</small>
    <FloatingButtonGroup label="位置预览" size="sm" items={[
      {id:"reset",icon:<RotateCcw/>,label:"自动",onSelect:reset,disabled:pinned},
      {id:"cancel",icon:<X/>,label:"取消",onSelect:t.cancel},
      {id:"ok",icon:<Check/>,label:"应用位置",onSelect:t.apply,disabled:!!t.error||t.working}
    ]}/>
  </div>;
}
