import {BookOpen,CheckCircle2,ChevronDown,CircleAlert,Focus,Layers3,MapPin,Ruler,ScanLine} from "lucide-react";
import {Dialog,DialogContent,DialogTrigger} from "./arc/dialog/dialog";
import {WallDirectionSwitch} from "./wall-direction";
import type {WallDirection} from "./fixing-layout";
import type {CheckView,TestInput} from "./cabinet-selection-check";
import type {RuleField,RoofRules} from "./cabinet-roof-rules";
import type {CabinetEntry} from "./cabinet-selection";
import {edgeText,rounded} from "./mount-parameter-data";
import "./cabinet-rule-panel.css";

type Pair=[string,string];
type Selection={field?:RuleField;measure:(key?:RuleField)=>void};
export function Facts({lines}:{lines:Pair[]}){
  return <dl className="cpr-facts">{lines.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}
function RuleSource({entry,rule}:{entry:CabinetEntry;rule:RoofRules}){
  const {values:v,record,params,scope,dims,drop}=rule;
  return <Dialog>
    <DialogTrigger asChild><button className="cpr-source" type="button"><BookOpen/>查看装配规则</button></DialogTrigger>
    <DialogContent title="焊接式防雨顶 · 装配规则" className="arc-workbench-theme eng-theme cpr-dialog"
      description={"三维装配规则 / PDF 试装规则 / 第 "+record.revision+" 版"} closeLabel="关闭装配规则">
      <div className="cpr-reference">
        <p>{entry.p.code}　·　{scope.replace(":left"," 左开").replace(":right"," 右开")}　·　{dims.width} × {dims.height} × {dims.depth} mm</p>
        <h4>本次计算采用的规则</h4>
        <div className="cpr-grid cpr-labels"><span>参数</span><span>计算规则</span><span>结果 (mm)</span></div>
        {rule.lines.map(line=><div className="cpr-grid" key={line.key}><span>{line.name}</span><span>{line.formula}</span><b>{line.value}</b></div>)}
        <h4>定位与配合</h4>
        <Facts lines={[
          ["安装基准","固定板带孔面贴柜顶 · 顶盖下沿下移 "+drop+" mm"],
          ["顶盖外伸","左右各 "+v.side+" mm，前沿齐平，后伸 "+v.rear+" mm"],
          ["排水方向","向后排水，高差 "+v.rise+" mm"],
          ["厚度","顶盖 "+v.steel+" mm，固定板 "+v.gauge+" mm"],
          ["固定板留位","前 "+v.frontGap+" mm，后 "+v.rearGap+" mm"],
          ["孔心距柜侧","左右各 "+v.inset+" mm"],
          ["后排孔心","距顶盖后沿 "+v.datum+" mm"],
          ["柜顶拟开孔",rule.top.points.length+" × Ø"+v.diameter+" mm"],
          ["固定板槽孔","横向 "+v.slotX+" × 纵向 "+v.slotY+" mm"],
          ["配套",params.kit+" × "+params.quantity+" 套"]
        ]}/>
        <p>{entry.roofMode==="fitted"?"当前工程已引用此版规则。":"应用后由当前工程引用此版规则。"}修改规则请到三维装配规则另存版本。</p>
      </div>
    </DialogContent>
  </Dialog>;
}

export function DimensionRows({lines,field,measure}:{lines:RoofRules["lines"]}&Selection){
  return <div className="cpr-metrics" role="group" aria-label="尺寸规则，点击在三维中查看">
    <div className="cpr-grid cpr-labels"><span>参数</span><span>计算规则</span><span>本柜 (mm)</span></div>
    {lines.map(({key,name,value,formula})=>
      <button className="cpr-grid" type="button" key={key} aria-pressed={key===field}
        aria-label={name+"，"+formula+"，"+value+" mm"} onClick={()=>measure(key===field?undefined:key)}>
        <span>{name}</span><span>{formula}</span><b>{value}</b><ScanLine aria-hidden="true"/>
      </button>)}
  </div>;
}

function Checks({test,rule}:{test:CheckView;rule:RoofRules}){
  const {problems,advice}=test.result!;
  const verified=test.ready&&!problems.length;
  return <section className="cpr-inspect"><h4><CheckCircle2/>装配检查</h4>
    <div className="cpr-checks">
      <span><CheckCircle2/>固定板贴合</span>
      <span><CheckCircle2/>四孔对齐</span>
      {verified&&<span><CheckCircle2/>未发现干涉</span>}
      <span data-notice><CircleAlert/>{rule.machining}</span>
    </div>
    {!!advice.length&&<div className="cp-advice">{advice.map(note=><p key={note}>{note}</p>)}</div>}
  </section>;
}

import {bottomLines} from "./cabinet-entry-standard";

export function AssemblyRulePanel({input,test,measure,field,setWallDirection}:{input:TestInput;test:CheckView;setWallDirection?:(v:WallDirection)=>void}&Selection){
  const {entry,source:{draft}}=input;
  const {p,roofMode}=entry;
  const {ready,result,error}=test;
  const rule=result?.roof;
  const blocked=!!result?.problems.length;
  const pending=!!result?.advice.length;
  const state=error?"检查失败":blocked?"装配受阻":!ready?"核对中":pending?"仍需核对":roofMode==="fitted"?"装配通过":"试装通过";
  if(entry.wall){
    const {part,rule:r}=entry.wall,{width,height}=draft.dimensions;
    const detail=result?.sheet.fixingPlan?.wallRule;
    return <div className="cpr-panel">
      <header><div><h3>{part.name}</h3><span className="cp-code">{part.code} · 试装 R{r.revision}</span></div>
        <span className="cp-status" data-tone={error||blocked?"red":"amber"}>{state}</span></header>
      {blocked&&<div className="cp-warn" role="alert">{result?.problems.join(" · ")}</div>}
      <section><h4><MapPin/>安装位置</h4><Facts lines={[
        ["背板四角",r.quantity+" 件"],["贴柜面",part.lip?"双孔面 · 靠外孔固定":"凸面 · 圆耳朝墙"],
        ["适用柜高","优先低于 "+r.preferredBelow+" mm"]]}/>
        <WallDirectionSwitch value={input.wallDirection??"vertical"} change={r.revision>=2?setWallDirection:undefined}/></section>
      <section><h4><ScanLine/>尺寸规则</h4><DimensionRows field={field} measure={measure} lines={[
        {key:"spanX",name:"横向孔距",formula:"W − "+2*r.edge,value:+width-2*r.edge},
        {key:"spanY",name:"纵向孔距",formula:"H − "+2*r.edge,value:+height-2*r.edge},
        {key:"seat",name:"离墙距离",formula:"背板外侧",value:part.gap}
      ]}/></section>
      <section><h4><Layers3/>孔位配合</h4><Facts lines={[["背板原孔","Ø"+r.bore+" · 距边 "+r.edge+" mm"],
        ["挂件孔","Ø"+part.bore+" mm"],["墙侧孔距柜边",part.pitch-r.edge+" mm"]]}/></section>
      <section className="cpr-inspect"><h4><CheckCircle2/>装配检查</h4>
        {ready&&!blocked&&<div className="cpr-checks"><span><CheckCircle2/>四孔同心</span></div>}
        {detail&&<div className="cp-advice">{detail.pending.join("、")}待核，仅供试装。</div>}</section>
    </div>;
  }
  if(entry.lift){
    const r=entry.lift, {width,depth}=draft.dimensions,corners=r.quantity===4;
    return <div className="cpr-panel">
      <header><div><h3>{r.name}</h3><span className="cp-code">{p.specification} · 试装 R{r.revision}</span></div>
        <span className="cp-status" data-tone={error||blocked?"red":"amber"}>{state}</span></header>
      {blocked&&<div className="cp-warn" role="alert">{result?.problems.join(" · ")}</div>}
      {entry.swap&&<div className="cp-advice">应用后移出本柜防雨顶，保留手工孔。</div>}
      <section><h4><MapPin/>安装位置</h4>
        <Facts lines={[[corners?"顶板四角":"顶板两侧",r.quantity+" 件 / 台"],
          r.revision===1?["适用柜高",r.minHeight+"–"+r.maxHeight+" mm"]:
            ["柜深 "+depth+" mm","＜ "+r.fourFromDepth+" 用 2 件，≥ "+r.fourFromDepth+" 用 4 件"],
          ["安装面","吊环朝上 · 加强板贴内侧"]]}/></section>
      <section><h4><ScanLine/>尺寸规则</h4>
        <DimensionRows field={field} measure={measure} lines={[
          {key:"seat",name:"距侧边",formula:"左右等距",value:r.side},
          {key:"pitchX",name:"左右孔距",formula:"W − "+2*r.side,value:+width-2*r.side},
          ...(corners?[
            {key:"front" as const,name:"距前后边",formula:"前后等距",value:r.side},
            {key:"pitchY" as const,name:"前后孔距",formula:"D − "+2*r.side,value:+depth-2*r.side}
          ]:[{key:"front" as const,name:"距柜前",formula:"(D + "+r.frontAllowance+") / 2",value:(+depth+r.frontAllowance)/2}])
        ]}/></section>
      <section><h4><Layers3/>连接及配套</h4>
        <Facts lines={[["顶板拟孔",r.quantity+" × Ø"+r.bore+" mm"],["加强板",r.quantity+" × Φ"+r.plateSize.join(" × ")+" mm"],
          ["互斥","焊接式、FJD1 防雨顶"]]}/></section>
      <section className="cpr-inspect"><h4><CheckCircle2/>装配检查</h4>
        {ready&&!blocked&&<div className="cpr-checks"><span><CheckCircle2/>{corners?"四处":"两处"}同轴</span><span><CheckCircle2/>未发现干涉</span></div>}
        <div className="cp-advice">{r.pending.join("、")}待核。仅供试装，不可吊装或加工。</div></section>
      <details><summary>技术资料</summary><Facts lines={[["采购件",r.code],["加强板",r.plate],["依据","AE 机箱结构流程图 · 箱体"]]}/></details>
    </div>;
  }
  if(entry.bottom){
    const data=result?.sheet.structurePlan?.entry,r=data?.rule,t=data?.standard;
    return <div className="cpr-panel">
      <header><div><h3>{p.name}</h3><span className="cp-code">{p.code}</span></div>
        <span className="cp-status" role="status" data-tone={error||blocked?"red":pending?"amber":"gray"}>{state}</span></header>
      {blocked&&<div className="cp-warn" role="alert">{result?.problems.join(" · ")}</div>}
      {r&&t&&data&&<>
        <section><h4><MapPin/>安装位置</h4>
          <Facts lines={[["底板",data.plates.length===2?"左右对称 · 两块":"居中 · 一块"],
            ["frameGap" in r?"盖板":"密封层","frameGap" in r?r.gauge+" mm · 贴底板外侧":r.gauge+" mm 盖板 + "+r.seal+" mm 垫片"],
            ["每块固定",t.offsets.length+" × "+r.thread+" · Ø"+r.bore+("pilot" in r?" / Ø"+r.pilot:" 盖板孔")]]}/></section>
        <section><h4><ScanLine/>装配尺寸</h4><DimensionRows lines={bottomLines(data)} field={field} measure={measure}/></section>
        <p className="cp-warn">{data.hold}</p>
      </>}
    </div>;
  }
  const removed=draft.parts.filter(v=>result?.change.parts&&!result.change.parts.some(i=>v.id===i.id));
  return <div className="cpr-panel">
    <header><div><h3>{p.name}</h3><span className="cp-code">{p.code}</span></div>
      <span className="cp-status" role="status" data-tone={error||blocked?"red":ready?pending?"amber":"green":"gray"}>{state}</span>
    </header>
    {blocked&&<div className="cp-warn" role="alert">{result?.problems.map(t=><div key={t}>{t}</div>)}</div>}
    {removed.map(v=><div key={v.id} className="cp-warn">换装将移出 {v.name} × {v.perUnit}</div>)}
    {!rule||error?<p className="cpr-note">{error?"未完成核对，保留本柜原有选配。":"正在读取装配规则和本柜位置…"}</p>:<>
      {roofMode==="compare"&&<div className="cpr-compare"><strong>试装新版，现装件未更改</strong>
        {rule.prior&&<span>纵向孔距　{rule.prior.pitchY} → {rule.top.pitchY} mm</span>}</div>}
      <section>
        <div className="cpr-heading"><h4><MapPin/>安装位置</h4><RuleSource entry={entry} rule={rule}/></div>
        <button type="button" className="cpr-seat" aria-pressed={field==="seat"} onClick={()=>measure(field==="seat"?undefined:"seat")}>
          <span>柜顶外侧 · 固定板带孔面贴合</span><Focus/></button>
        <Facts lines={[
          ["左右居中","两侧各"+edgeText(rule.edges.left)],
          ["前后定位","前沿"+edgeText(rule.edges.front)+"，后沿"+edgeText(rule.edges.back)],
          ["排水方向","前高后低，向后排水"]
        ]}/>
      </section>
      <section>
        <div className="cpr-heading"><h4><Ruler/>尺寸规则</h4><span>点选参数查看三维标注</span></div>
        <DimensionRows field={field} measure={measure} lines={rule.lines}/>
      </section>
      <section>
        <h4><Layers3/>连接及配套</h4>
        <button type="button" className="cpr-seat" aria-pressed={field==="support"} onClick={()=>measure(field==="support"?undefined:"support")}>
          <span>固定板　{rule.plates.length} 块 · 厚 {rule.values.gauge} mm</span><Focus/></button>
        <Facts lines={[
          ["固定板槽孔",rule.values.slotX+" × "+rule.values.slotY+" mm"],
          ["柜顶拟开孔",rule.top.points.length+" × Ø"+rule.values.diameter+" mm"],
          ["紧固与密封",rule.params.kit+" × "+rule.params.quantity+" 套"]
        ]}/>
      </section>
      <Checks test={test} rule={rule}/>
      <details><summary>技术资料<ChevronDown/></summary>
        <Facts lines={[
          ["原图规格",p.specification],["原模型版本","V"+p.version],
          ["装配规则","PDF 试装规则 · 第 "+rule.record.revision+" 版"],
          ["适用范围",roofMode==="fitted"?"本工程已引用":"应用后仅影响当前工程"],
          ["贴合基准","顶盖下沿低于柜顶 "+rule.drop+" mm"],
          ["高出柜顶","前 "+rounded(rule.top.height-rule.drop)+" mm，后 "+rounded(rule.top.low!-rule.drop)+" mm"],
          ["整柜总高",rule.totalHeight+" mm"]
        ]}/>
      </details>
    </>}
  </div>;
}
