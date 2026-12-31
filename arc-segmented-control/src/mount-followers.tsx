import {ArrowDownUp,ArrowRight,CornerDownRight} from "lucide-react";
import Button from "./arc/button/button";
import Segments from "./arc/segmented-control/segmented-control";
import {NumberField} from "./arc/number-field/number-field";
import {ValueLine,type RuleSection} from "./rule-workspace";
import type {Trial} from "./mount-trial";
import {panelSize} from "./fitting-layout";
import {automaticRod,mm,pin,ranges,rodGuide,rodNote,rodProfile,rodReference,type DriveSettings,type FollowerRole} from "./ae-linkage";
import type {Subject} from "./mount-review";
import {familyOf} from "./welded-assemblies";
import "./mount-followers.css";

export function followerIssue(trial:Trial|undefined,id:string){
  if(!trial)return "";
  const {linkage:link}=trial.sheet,group=link?.followers;
  if(!group||group.parent!==id)return "未匹配唯一总成";
  if(group.issue||trial.sheet.followerCheck?.issue)return group.issue||trial.sheet.followerCheck!.issue;
  if(!link?.drive||link.drive.id!==id)return "需一把有效的竖装 MS821";
  const host=trial.pieces[0];
  if(trial.problem||trial.pieces.length!==1||mm(host.x)!==link.drive.x||mm(host.y)!==link.drive.y)
    return trial.problem||"锁体与传动轴基准不一致";
  for(const slot of group.slots){
    const list=trial.plan.mounts.filter(m=>m.material.id===slot.id);
    const m=list[0],error=trial.plan.checks.find(v=>v.row.id===slot.id)?.reason;
    const problem=slot.issue||error||m?.issue||m?.rod?.issue;
    if(problem)return slot.code+" · "+problem;
    const row=trial.sheet.rows.find(r=>!r.depth&&r.id===slot.id);
    if(!row||list.length!==1||m.rod?.side!==slot.role||m.hand!==host.hand)return slot.code+" · 安装实例不匹配";
    const match=rodReference(trial.sheet,row,m,panelSize(trial.plan.spec).height);
    if(typeof match==="string")return slot.code+" · "+match;
    if(m.hand!==match.hand||m.x!==match.x||m.y!==match.y||m.rotation!==match.rotation)return slot.code+" · 原位不符";
  }
  return "";
}

type Props={s:Subject;role?:FollowerRole;choose:(role?:FollowerRole)=>void;trial?:Trial;section:RuleSection;
  update:(patch:DriveSettings)=>void;select:(section:RuleSection)=>void;disabled:boolean;pending:boolean;visit:(key:string)=>void};

export function FollowerTabs({s,role,choose}:Pick<Props,"s"|"role"|"choose">){
  const family=familyOf(s.item)!;
  return <div className="drive-picker"><Segments fullWidth label="总成部件" value={role??"parent"}
    options={[{value:"parent",label:"锁体"},...family.slots.map(slot=>({value:slot.role,label:slot.name}))]}
    onValueChange={v=>choose(v==="parent"?undefined:v as FollowerRole)}/></div>;
}

export function DriveFields({s,role,trial,section,choose,update,select,disabled,pending,visit}:Props){
  const sheet=trial?.sheet,link=sheet?.linkage,c=link?.settings,group=link?.followers;
  if(!c||!group||!sheet||!trial)return null;
  const shaft=link.drive?.shaft,slots=group.slots,slot=slots.find(t=>t.role===role);
  const row=sheet.rows.find(r=>!r.depth&&r.id===slot?.id),rod=row?.rod;
  const title=(side:string)=>side==="top"?"上锁杆":"下锁杆";
  const issue=followerIssue(trial,s.item.id);
  const check=section==="check";
  const pair=<div className="br-section drive-pair">
    <h4>{check?"跟随件核对":"锁杆（MS821）"}<small>{group.local?"本柜调整":"随锁轴"}</small></h4>
    {check&&<>
      <ValueLine title="位置与杆长">{pending?"":issue||"规则一致"}</ValueLine>
      <ValueLine title="啮合与实际行程">待确认</ValueLine>
    </>}
    {slots.map(v=>{
      const r=sheet.rows.find(p=>!p.depth&&p.id===v.id)?.rod;
      return <button key={v.role} type="button" aria-pressed={role===v.role}
        onClick={()=>{choose(v.role);if(!check)select("size");}}>
        <CornerDownRight size={15}/><span>{title(v.role)} <small>{v.code.slice(-3)}</small></span>
        <strong>{v.issue||r?.issue||(r?.length!=null?r.length+" mm":"")}</strong><ArrowRight size={15}/>
      </button>;
    })}
  </div>;
  if(!role)return section==="place"?null:pair;
  const upper=role==="top",side=upper?"门顶":"门底";
  const span=shaft==null?undefined:upper?sheet.spec.height-6-shaft:shaft;
  const actual=span==null||!rod?.length?undefined:mm(span+pin-rod.length);
  const automatic=automaticRod(c,role),lengthKey=`${role}Length` as const;
  const field=(label:string,name:keyof typeof ranges)=>{
    const [min,max]=ranges[name];
    return <ValueLine title={label}><div className="roof-number">
      <NumberField label={label} value={c[name]} min={min} max={max} step={.1} largeStep={1} disabled={disabled}
        size="sm" suffix=" mm" limitHint={false} formatOptions={{maximumFractionDigits:2}}
        onValueChange={n=>update({[name]:mm(n)})}/>
    </div></ValueLine>;
  };
  const message=slot?.issue||rodNote(rod);
  const model=slot&&rodProfile(slot.code);
  return <div className="drive-fields" key={role}>
    <div className="drive-head"><span>{title(role)} · {slot?.code.slice(-3)}</span>
      <strong>{rod?.length!=null&&<>{rod.length} <small>mm</small></>}</strong></div>
    {message&&<p className="mr-callout">{message}</p>}
    {section==="place"?<div className="br-section">
      <h4>安装基准</h4>
      <ValueLine title="跟随部件"><Button size="sm" variant="ghost" onClick={()=>choose()}>MS821 大锁<ArrowRight/></Button></ValueLine>
      <ValueLine title="所在门板">{s.scope==="AE-202"?(trial.pieces[0].hand==="right"?"右门板":"左门板"):"门板"}内侧</ValueLine>
      <ValueLine title="传动轴距门底">{shaft==null?"":shaft+" mm"}</ValueLine>
      <ValueLine title="伸出方向">{upper?"向上":"向下"} · 至{side}</ValueLine>
      <ValueLine title="配套物料"><Button size="sm" variant="secondary" disabled={disabled}
        onClick={()=>update({reverse:!c.reverse})}><ArrowDownUp/>互换上下杆</Button></ValueLine>
      <Button size="sm" variant="secondary" onClick={()=>select("size")}>调整杆长与边距<ArrowRight/></Button>
    </div>:section==="size"?<>
      <div className="br-section">
        <h4>杆长规则</h4>
        <Segments label="杆长规则" fullWidth value={automatic?"auto":"fixed"}
          options={[{label:"随门高与锁位",value:"auto",disabled},{label:"固定长度",value:"fixed",disabled}]}
          onValueChange={v=>{if((v==="auto")!==automatic)update({[`${role}Automatic`]:v==="auto",
            ...(v==="fixed"?{[lengthKey]:rod?.length??c[lengthKey]}:{})});}}/>
        {automatic?<>{field("距"+side,`${role}Gap`)}{field("长度补偿",`${role}Extra`)}</>:field("固定杆长",lengthKey)}
        <ValueLine title={"锁闭距"+side}>{actual==null?"":actual+" mm"}</ValueLine>
        {!automatic&&<ValueLine title="随动参考长度">{rod?.target==null?"":rod.target+" mm"}</ValueLine>}
      </div>
      <div className="br-section">
        <h4>原件尺寸 <small>mm</small></h4>
        <ValueLine title="原模型长度">{model?.stock}</ValueLine>
        <ValueLine title="供货上限">{model?.supplyLimit??""}</ValueLine>
        <ValueLine title="扁杆宽 × 厚">{rodGuide.strapWidth} × {rodGuide.strapThickness}</ValueLine>
        <ValueLine title="折弯偏移">{rodGuide.bend}</ValueLine>
        <ValueLine title="变长部位">中间直杆段</ValueLine>
      </div></>:<>
      <div className="br-section">
        <ValueLine title="锁杆编码">{slot?.code}</ValueLine>
        <ValueLine title={"锁闭距"+side}>{actual==null?"":actual+" mm"}</ValueLine>
        <ValueLine title="杆长方式">{automatic?"随动":"固定"}</ValueLine>
        <ValueLine title="试装行程">{rodGuide.stroke} mm</ValueLine>
      </div>
      {pair}
      <div className="drive-links">
        <Button size="sm" variant="secondary" onClick={()=>choose()}>总成核对<ArrowRight/></Button>
        {slot?.id&&<Button variant="ghost" size="sm" onClick={()=>visit(slot.id+"@"+s.scope)}>锁杆原记录<ArrowRight/></Button>}
      </div>
    </>}
  </div>;
}
