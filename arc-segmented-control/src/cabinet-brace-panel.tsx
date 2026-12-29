import {useState} from "react";
import {usesBrace} from "./ae-assembly-policy";
import {RotateCcw} from "lucide-react";
import {Select} from "./arc/select/select";
import {engineeringSelectPopup} from "./engineering-project-picker";
import {PanelStage} from "./panel-stage";
import {layout} from "./panel-layout";
import {FittingStage} from "./fitting-stage";
import {activeHoles} from "./hole-policy";
import {braceMeasure,bracePosition,weights} from "./assembly-mass";
import {braceFitError,braceSideLabel,isBraceStayNote,braceVariant,braceVariants,doorBraces} from "./door-brace";
import {asDefault,selectedBrace,type BraceEdit,type BracePosition} from "./cabinet-brace";
import type {CheckView,TestInput} from "./cabinet-selection-check";

type Props={test:CheckView;input:TestInput;update:(edit:BraceEdit)=>void};
const mm=(v:number)=>Number(v.toFixed(6));
export function positionError(position:BracePosition|undefined,height:number,minLength:number,code?:string){
  const fit=braceFitError(code,height,position?.end);
  if(fit)return fit;
  if(!position)return "";
  if([position.inset,position.seam??position.inset].some(v=>!Number.isFinite(v)||v<26||v>500))return "弯角件边距应为 20–494 mm";
  if(!Number.isFinite(position.end)||position.end<20||position.end>500)return "距柜顶和柜底应为 20–500 mm";
  if(height-2*position.end<minLength)return "单根长度至少 "+minLength+" mm";
  return "";
}

export function BraceScene({test,input,update}:Props){
  const [face,view]=useState<"door"|"door_right"|"cabinet">("door");
  const [active,select]=useState("b0");
  const [open,setOpen]=useState(true);
  const {result,assets}=test;
  if(!result?.sheet.structurePlan?.panels||!test.ready&&!test.adjusting)
    return <div className="cp-empty" role="status">{test.error?"未能载入门板":result?"正在加载整柜模型…":"正在核对弯角件…"}</div>;
  const {sheet,plan}=result,core=sheet.structurePlan!,spec={...plan.spec,gauge:core.gauge.door,structure:core};
  const manual=activeHoles(input.source.draft);
  const dual=spec.model==="AE-202";
  const code=selectedBrace(input.entry.brace!,input.braceEdit);
  const cfg={...core.panels!.config,brace:input.braceEdit?.position??core.panels!.brace,braceVariant:code};
  const local=layout(spec,cfg,sheet,manual,plan.mounts);
  const locks=plan.mounts.filter(m=>m.profile==="lock"||m.direction);
  const modes=dual?["door","door_right","cabinet"] as const:["door","cabinet"] as const;
  return <div className="cp-scene auto-canvas">
    {face==="cabinet"?<FittingStage spec={spec} mounts={plan.mounts} assets={assets} open={open} setOpen={setOpen}
      select={()=>{}} linkage={sheet.linkage?.settings} linked={!!sheet.hingePlan} manualHoles={manual} compact automatic/>:
      <PanelStage spec={spec} cfg={cfg} plan={local} face={face} active={active} inside manual={manual}
        locks={locks} assets={assets} holes={false} spread={0} select={id=>{if(id.startsWith("b"))select(id);}}
        edit={next=>update({position:next.brace,variant:code??null})}/>}
    <div className="cp-view-actions" role="group" aria-label="弯角件试装视图">
      {modes.map(k=><button key={k} type="button" aria-pressed={face===k} onClick={()=>view(k)}>
        {k==="cabinet"?"整柜":dual?k==="door"?"左门":"右门":"门板内侧"}</button>)}
    </div>
  </div>;
}

export function BracePanel({input,test,update,edit}:Props&{edit?:BraceEdit}){
  const {rule,manual,position}=input.entry.brace!,draft=input.source.draft;
  const pos=edit?.position??position;
  const code=selectedBrace(input.entry.brace!,edit),v=braceVariant(code),section=v??rule;
  const height=+draft.dimensions.height,dual=draft.model==="AE-202";
  const error=positionError(pos,height,2*rule.minMargin,code);
  const b=doorBraces(height,dual,rule,error?position:pos,code);
  const applied=usesBrace({model:draft.model,hinge:draft.doorHinge},rule,b,code);
  const issues=error?[error]:test.error?[test.error]:test.adjusting?[]:test.result?.problems??[];
  const label=issues.length?"请调整":!test.ready?"核对中":edit?.restore?"恢复标配":manual||edit?"手动选配":"已标配";
  const metric=braceMeasure(draft.sheetStock,rule,b,code);
  const options=[{value:"adjustable",label:"可调弯角件",disabled:false},...braceVariants.map(item=>({
    value:item.code,label:item.code+" · "+item.thickness+" mm",disabled:!!braceFitError(item.code,height)
  }))];
  const choose=(value:string)=>{
    const chosen=braceVariant(value);
    if(chosen&&braceFitError(value,height))return;
    const end=chosen?bracePosition(height,chosen.length):input.entry.brace!.variant?rule.end:position.end;
    update({position:{...pos,end},variant:chosen?.code??null});
  };
  const field=(key:keyof BracePosition|"length",text:string,min:number)=>{
    const length=key==="length";
    const side=key==="inset"||key==="seam",offset=side?rule.width/2:0;
    const value=length?v?.length??height-2*pos.end:(key==="seam"?pos.seam??pos.inset+(dual?rule.seamExtra:0):pos[key])-offset;
    return <label>
    <span>{text}</span>
    <span><input type="number" aria-label={text} readOnly={!!v&&!side} min={min} max={length?height-40:500-offset} step={length?1:0.5} value={Number.isFinite(value)?mm(value):""}
      onChange={e=>update({variant:code??null,position:length?{...pos,end:bracePosition(height,e.target.valueAsNumber)}:
          {...pos,...(side?{seam:pos.seam??pos.inset+(dual?rule.seamExtra:0)}:{}),[key]:e.target.valueAsNumber+offset}})}/>mm</span>
    </label>;
  };
  return <div className="cpr-panel">
    <header><div><h3>{rule.name}</h3><div className="cp-code">{v?.code??(rule.code+(error?"":"."+mm(b.length)))} · V{rule.revision}</div></div>
      <span className="cp-status" data-tone={issues.length?"red":test.ready?"green":"gray"}>{label}</span></header>
    <div className="cp-brace-model">
      <Select label="弯角件型号" className="cp-brace-select" popupClassName={engineeringSelectPopup}
        value={code??"adjustable"} options={options} onValueChange={choose}
        description={v?"固定长度，随柜高居中。试装件，加工待核。":
          options.some(o=>o.disabled)?"940 mm 固定款适用柜高 980–1940 mm。":undefined}/>
    </div>
    <section>
      <div className="cpr-heading"><h4>安装位置</h4><span>每扇 {rule.perLeaf} 根</span></div>
      <div className="cp-brace-edit">{field("length","单根长度",Math.max(2*rule.minMargin,height-1000))}
        {field("end","距柜顶 / 底",20)}{field("inset",braceSideLabel(v,"铰链侧"),20)}{field("seam",braceSideLabel(v,dual?"中缝侧":"锁侧"),20)}</div>
      {v?.profile==="Z"&&<p className="cp-code">沿用原门板孔线，基准边距加 {rule.width/2+rule.holeOffset} mm 为孔心距门边。</p>}
      {v&&!test.adjusting&&test.result?.advice.filter(isBraceStayNote).map(note=><p key={note} className="cp-advice">{note}</p>)}
      {issues.length>0&&<div className="cp-warn" role="alert">{issues.map(s=><div key={s}>{s}</div>)}</div>}
      {test.error&&<button type="button" onClick={test.retry}><RotateCcw size={14}/> 重新检查</button>}
    </section>
    <section>
      <div className="cpr-heading"><h4>用料与重量</h4><span>本柜 {b.perUnit} 根</span></div>
      <dl className="cpr-facts">
        <div><dt>材质</dt><dd>{metric.material}</dd></div>
        <div><dt>截面 / 板厚</dt><dd>{v&&v.profile+" 型 · "}{section.width} × {section.depth} / {metric.gauge}</dd></div>
        {(!error?weights(metric,b.perUnit):[["单重",""],["合计重量",""]]).map(([k,value])=>
          <div key={k}><dt>{k}</dt><dd title={value?v?"按弯角件图签":"按成形净体积和材质密度计算":undefined}>{value}</dd></div>)}
      </dl>
    </section>
    {!error&&<section><div className="cpr-heading"><h4>装配规则</h4><span>随外门板焊接</span></div>
      <dl className="cpr-facts">
        <div><dt>长度 · H − {mm(2*b.end)}</dt><dd>{mm(b.length)} mm</dd></div>
        <div><dt>{dual?"铰链侧 / 中缝侧孔心":"铰链侧 / 锁侧孔心"}</dt><dd>{mm(b.hole)} / {mm(b.seamHole)} mm</dd></div>
        <div><dt>每根排孔</dt><dd>{b.count} × Ø{section.bore} · 间距 {section.pitch} mm</dd></div>
        <div><dt>首末孔距端</dt><dd>{b.count?mm(b.first)+" mm":""}</dd></div>
        <div><dt>{v?"排孔面端孔":"两端孔"}</dt><dd>Ø{section.endBore} · 距端 {section.endInset} mm{!v&&!applied&&rule.pending&&" · 试装待核"}</dd></div>
        {v&&<div><dt>背面孔</dt><dd>{v.backCount} × Ø{v.backBore} · 端距 {v.backInset} mm</dd></div>}
      </dl>
    </section>}
    {manual&&!edit?.restore?<button className="cp-brace-restore" type="button"
      onClick={()=>update({position:input.entry.brace!.standard??asDefault(rule),restore:true})}><RotateCcw size={15}/>恢复标配</button>:
      <p className="cp-code">{edit?.restore?"恢复后随门板自动配置。":"选用后接管现有 "+b.perUnit+" 根，数量不变。"}</p>}
  </div>;
}
