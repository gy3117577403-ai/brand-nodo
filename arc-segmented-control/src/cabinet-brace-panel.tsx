import {useState} from "react";
import {RotateCcw} from "lucide-react";
import {PanelStage} from "./panel-stage";
import {layout} from "./panel-layout";
import {FittingStage} from "./fitting-stage";
import {activeHoles} from "./hole-policy";
import {braceMeasure,bracePosition,weights} from "./assembly-mass";
import {doorBraces} from "./door-brace";
import {asDefault,type BraceEdit,type BracePosition} from "./cabinet-brace";
import type {CheckView,TestInput} from "./cabinet-selection-check";

type Props={test:CheckView;input:TestInput;update:(edit:BraceEdit)=>void};
const mm=(v:number)=>Number(v.toFixed(6));
export function positionError(position:BracePosition|undefined,height:number,minLength:number){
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
  const cfg={...core.panels!.config,brace:input.braceEdit?.position??core.panels!.brace};
  const local=layout(spec,cfg,sheet,manual,plan.mounts);
  const locks=plan.mounts.filter(m=>m.profile==="lock"||m.direction);
  const modes=dual?["door","door_right","cabinet"] as const:["door","cabinet"] as const;
  return <div className="cp-scene auto-canvas">
    {face==="cabinet"?<FittingStage spec={spec} mounts={plan.mounts} assets={assets} open={open} setOpen={setOpen}
      select={()=>{}} linkage={sheet.linkage?.settings} linked={!!sheet.hingePlan} manualHoles={manual} compact automatic/>:
      <PanelStage spec={spec} cfg={cfg} plan={local} face={face} active={active} inside manual={manual}
        locks={locks} assets={assets} holes={false} spread={0} select={id=>{if(id.startsWith("b"))select(id);}}
        edit={next=>update({position:next.brace})}/>}
    <div className="cp-view-actions" role="group" aria-label="弯角件试装视图">
      {modes.map(k=><button key={k} type="button" aria-pressed={face===k} onClick={()=>view(k)}>
        {k==="cabinet"?"整柜":dual?k==="door"?"左门":"右门":"门板内侧"}</button>)}
    </div>
  </div>;
}

export function BracePanel({input,test,update,edit}:Props&{edit?:BraceEdit}){
  const {rule,manual,position}=input.entry.brace!,draft=input.source.draft;
  const pos=edit?.position??position;
  const error=positionError(pos,+draft.dimensions.height,2*rule.minMargin),dual=draft.model==="AE-202";
  const b=doorBraces(+draft.dimensions.height,dual,rule,error?position:pos);
  const issues=error?[error]:test.error?[test.error]:test.adjusting?[]:test.result?.problems??[];
  const label=issues.length?"请调整":!test.ready?"核对中":edit?.restore?"恢复标配":manual?"手动选配":"已标配";
  const height=+draft.dimensions.height;
  const metric=braceMeasure(draft.sheetStock,rule,b);
  const field=(key:keyof BracePosition|"length",text:string,min:number)=>{
    const length=key==="length";
    const side=key==="inset"||key==="seam",offset=side?rule.width/2:0;
    const value=length?height-2*pos.end:(key==="seam"?pos.seam??pos.inset+(dual?rule.seamExtra:0):pos[key])-offset;
    return <label>
    <span>{text}</span>
    <span><input type="number" aria-label={text} min={min} max={length?height-40:500-offset} step={length?1:0.5} value={Number.isFinite(value)?mm(value):""}
      onChange={e=>update({position:length?{...pos,end:bracePosition(height,e.target.valueAsNumber)}:
          {...pos,...(side?{seam:pos.seam??pos.inset+(dual?rule.seamExtra:0)}:{}),[key]:e.target.valueAsNumber+offset}})}/>mm</span>
    </label>;
  };
  return <div className="cpr-panel">
    <header><div><h3>{rule.name}</h3><div className="cp-code">{rule.code}{!error&&"."+mm(b.length)} · V{rule.revision}</div></div>
      <span className="cp-status" data-tone={issues.length?"red":test.ready?"green":"gray"}>{label}</span></header>
    <section>
      <div className="cpr-heading"><h4>安装位置</h4><span>每扇 {rule.perLeaf} 根</span></div>
      <div className="cp-brace-edit">{field("length","单根长度",Math.max(2*rule.minMargin,height-1000))}
        {field("end","距柜顶 / 底",20)}{field("inset","铰链侧边距",20)}{field("seam",dual?"中缝侧边距":"锁侧边距",20)}</div>
      {issues.length>0&&<div className="cp-warn" role="alert">{issues.map(s=><div key={s}>{s}</div>)}</div>}
      {test.error&&<button type="button" onClick={test.retry}><RotateCcw size={14}/> 重新检查</button>}
    </section>
    <section>
      <div className="cpr-heading"><h4>用料与重量</h4><span>本柜 {b.perUnit} 根</span></div>
      <dl className="cpr-facts">
        <div><dt>材质</dt><dd>{metric.material}</dd></div>
        <div><dt>截面 / 板厚</dt><dd>{rule.width} × {rule.depth} / {metric.gauge}</dd></div>
        {(!error?weights(metric,b.perUnit):[["单重",""],["合计重量",""]]).map(([k,v])=>
          <div key={k}><dt>{k}</dt><dd title={v?"按成形净体积和材质密度计算":undefined}>{v}</dd></div>)}
      </dl>
    </section>
    {!error&&<section><div className="cpr-heading"><h4>装配规则</h4><span>随外门板焊接</span></div>
      <dl className="cpr-facts">
        <div><dt>长度 · H − {mm(2*b.end)}</dt><dd>{mm(b.length)} mm</dd></div>
        <div><dt>{dual?"铰链侧 / 中缝侧孔心":"铰链侧 / 锁侧孔心"}</dt><dd>{mm(b.hole)} / {mm(b.seamHole)} mm</dd></div>
        <div><dt>每根排孔</dt><dd>{b.count} × Ø{rule.bore} · 间距 {rule.pitch} mm</dd></div>
        <div><dt>首末孔距端</dt><dd>{b.count?mm(b.first)+" mm":""}</dd></div>
        <div><dt>两端孔</dt><dd>Ø{rule.endBore} · 距端 {rule.endInset} mm{rule.pending&&" · 试装待核"}</dd></div>
      </dl>
    </section>}
    {manual&&!edit?.restore?<button className="cp-brace-restore" type="button"
      onClick={()=>update({position:input.entry.brace!.standard??asDefault(rule),restore:true})}><RotateCcw size={15}/>恢复标配</button>:
      <p className="cp-code">{edit?.restore?"恢复后随门板自动配置。":"选用后接管现有 "+b.perUnit+" 根，数量不变。"}</p>}
  </div>;
}
