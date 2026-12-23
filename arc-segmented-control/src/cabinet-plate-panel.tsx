import {useState} from "react";
import {RotateCcw} from "lucide-react";
import {MountControls,StudControls} from "./mount-controls";
import {StructureStage} from "./structure-stage";
import {Value,Switch} from "./fitting-controls";
import {structure,coreRanges,type Core} from "./structure-layout";
import type {Spec} from "./fitting-layout";
import {activeHoles} from "./hole-policy";
import {standard} from "./mount-layout";
import {boardMetal} from "./assembly-mass";
import {changePlate,editPlate,type PlateChoice} from "./cabinet-plate";
import type {CabinetDraft} from "./engineering-api";
import type {useCabinetCheck} from "./cabinet-selection-check";

export function PlatePanel({choice,draft,values,update,test}:{choice:PlateChoice;draft:CabinetDraft;values:Core;
  update:(v:Core)=>void;test:ReturnType<typeof useCabinetCheck>}){
  const [tab,select]=useState("plate");
  const {base,rule}=choice;
  const spec:Spec={model:draft.model==="AE-202"?"AE-202":"AE-101",hinge:draft.doorHinge==="right"?"right":"left",
    width:+draft.dimensions.width,height:+draft.dimensions.height,depth:+draft.dimensions.depth};
  const holes=activeHoles({...draft,...changePlate(draft,values)});
  const plan=structure(spec,values,base,values.pad??base.pad,holes);
  const scene:Spec={...spec,bodyCuts:holes,structure:plan,frameGauge:plan.wrap,gauge:plan.gauge.door};
  const edit=(v:Core)=>update({...v,mounting:{...v.mounting??{...standard,weld:"plate"},edition:rule.revision}});
  const error=test.error||plan.issues[0]||(!test.adjusting&&test.result?.problems[0]);
  const material=boardMetal(draft.sheetStock,"mount")||rule.material;
  const field=(k:"mount"|"lip",label:string,lock=false)=><label>{label}{lock?<b>{plan.gauge.mount}</b>:
    <Value label={label} value={k==="mount"?plan.gauge.mount:values.lip} min={coreRanges[k][0]} max={coreRanges[k][1]}
      change={v=>edit({...values,[k]:v})}/>}mm</label>;
  return <div className="cp-preview fit-layout inner-layout core-layout cp-plate" data-rules>
    <div className="cp-preview-stage">
      <StructureStage spec={scene} p={plan} detail={tab==="stud"?"stud":"plate"} pull={0} edit={edit}/>
    </div>
    <aside className="cp-facts fit-controls">
      <div className="mp-title"><strong>安装板</strong><span>{material} · {plan.gauge.mount} mm</span></div>
      <div className="core-spacing">{plan.width} × {plan.height} mm<b>{plan.studs.length} 根 M8 · {plan.studs.length} 处缺口</b></div>
      <Switch label="安装板参数" active={tab} pick={select} items={[["plate","板面参数"],["stud","螺柱与缺口"]]}/>
      {error&&<div role="alert">{error}{test.error&&<button type="button" onClick={test.retry}>重新核对</button>}</div>}
      <fieldset>
        {tab==="stud"?<StudControls spec={spec} plan={plan} edit={edit}/>:<>
          <MountControls spec={spec} plan={plan} holes={holes} edit={edit}/>
          <Switch label="安装板形式" active={String(values.fold)} pick={v=>edit({...values,fold:+v})}
            items={[["0","自动"],["1","平板"],["2","双折边"]]}/>
          {plan.folded&&field("lip","折边深度 · 待核")}
          {field("mount",plan.locked.includes("mount")?"工程板厚":"板厚",plan.locked.includes("mount"))}
        </>}
      </fieldset>
      <button type="button" className="core-auto" onClick={()=>update(editPlate(choice,true))}>
        <RotateCcw/>恢复标配</button>
    </aside>
  </div>;
}
