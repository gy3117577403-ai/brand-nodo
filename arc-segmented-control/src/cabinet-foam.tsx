import {type FoamRule,trialPath,mm} from "./ae-linkage";
import {usesFoam} from "./ae-assembly-policy";
import type {CabinetDraft,CabinetPart} from "./engineering-api";
import type {CabinetEntry} from "./cabinet-selection";
import type {CheckView} from "./cabinet-selection-check";

export type FoamChoice={rule:FoamRule;manual:boolean;count:number};
export const foamId="foam";
const piece=(r:FoamRule,count:number)=>({id:foamId,code:r.code,name:r.name,unit:count===2&&r.meeting?.rightOpen?(r.meeting.leftOpen?"条":"道"):"圈",perUnit:count,
  version:r.revision,specification:"PU · 截面 R"+r.radius+" · 外角 R"+r.outer+(count===2&&r.meeting?r.meeting.leftOpen?" · 左右门各三边":r.meeting.rightOpen?" · 左圈 / 右三边":" · 联动搭边纵条":"")});

export function pickedFoam(model:string,revision?:number,r?:FoamRule):CabinetPart|undefined{
  if(!r||revision!==r.revision)return;
  return {...piece(r,model==="AE-202"?2:1),kind:"accessory",origin:"engineering",state:"placeable",
    partId:null,note:"随门发泡"};
}

export function foamChoice(rule:FoamRule|undefined,d:CabinetDraft,replace?:string):CabinetEntry|undefined{
  if(!rule||replace&&replace!==foamId)return;
  const scope=d.model==="AE-101"?d.model+":"+d.doorHinge:d.model;
  if(!rule.scopes.includes(scope))return;
  const count=d.model==="AE-202"?2:1,manual=!!d.assemblyOptions?.foamRevision;
  const {perUnit,...part}=piece(rule,count),category="柜门及配件";
  const p={...part,kind:"accessory" as const,modelCode:rule.code,category,measure:"",price:null,basis:"参考价" as const,
    note:"",revision:rule.revision,effectiveFrom:"",modelStatus:"",meshUrl:null,imageUrl:null,image2x:null,selectable:true,editable:false};
  const installed=d.assemblyOptions?.foam===false?undefined:{perUnit,unit:p.unit,version:p.version};
  return {p,category,caption:"密封条 PU 现场发泡 发泡条 门板内侧",sort:0,foam:{rule,manual,count},installed,
    state:manual?"已装配":installed?"已标配":"可试装",reason:""};
}

export function foamPatch(d:CabinetDraft,choice:FoamChoice,restore=false){
  const options={...d.assemblyOptions,foam:true};
  if(restore)delete options.foamRevision;
  else options.foamRevision=choice.rule.revision;
  return {assemblyOptions:options};
}

export function FoamReadout({rule:r,dual,width,height}:{rule:FoamRule;dual:boolean;width:number;height:number}){
  const {issue,length,pair}=trialPath(width,height,r,dual);
  const seam=dual?r.meeting:undefined;
  return <section className="stud-readout">
    <header><strong>{r.name} · R{r.radius}</strong><b>试装待核</b></header>
    <dl>
      <div><dt>直段距门边</dt><dd>{r.inset} mm</dd></div>
      <div><dt>外角</dt><dd>R{r.outer} · 端部距边 {r.edge} mm</dd></div>
      <div><dt>平滑过渡</dt><dd>{r.blend} mm</dd></div>
      {dual&&!seam?.leftOpen&&<div><dt>{seam?.rightOpen?"左门中缝转角":"中缝转角"}</dt><dd>R{r.seam}</dd></div>}
      {seam&&pair?<>{seam.rightOpen?<div><dt>{seam.leftOpen?"两扇横条距中缝门边":"右门横条距锁边"}</dt><dd>{seam.rightInset} mm · 直收</dd></div>:
        <div><dt>中缝距边 · 左 / 右</dt><dd>{r.inset} / {seam.rightInset} mm</dd></div>}
        <div><dt>{seam.leftOpen?"左三边 / 右三边":seam.rightOpen?"左圈 / 右三边":"左圈 / 右圈"}</dt><dd>{mm(length)} / {mm(pair.right)} mm</dd></div>
        <div><dt>左门搭边纵条 · R{seam.radius}</dt><dd>{mm(pair.strip)} mm</dd></div>
        <div><dt>纵条距柜顶 / 底</dt><dd>各 {mm(seam.end)} mm</dd></div></>:
        <div><dt>每扇一圈</dt><dd>{issue||length.toFixed(2)+" mm"}</dd></div>}
      {!issue&&<div><dt>本柜合计</dt><dd>{(pair?.total??length*(dual?2:1)).toFixed(2)} mm</dd></div>}
    </dl>
    <details><summary>规则依据 · V{seam?.revision??r.revision}</summary><p>{seam?.source??r.source}</p></details>
  </section>;
}

export function FoamPanel({item,test,restore,toggle}:{item:FoamChoice;test:CheckView;restore:boolean;toggle:()=>void}){
  const {rule:r,count,manual}=item,sheet=test.result?.sheet,usage=sheet?.linkage?.foam;
  const applied=sheet&&usesFoam(sheet.spec,r)&&!usage?.issue&&usage?.perUnit!=null;
  const seam=count===2?r.meeting:undefined;
  const issues=test.error?[test.error]:test.result?.problems??[];
  return <div className="cpr-panel">
    <header><div><h3>{r.name}</h3><div className="cp-code">R{r.radius} · V{seam?.revision??r.revision}</div></div>
      <span className="cp-status" data-tone={issues.length?"red":!test.ready?"gray":applied?"green":"amber"}>
        {issues.length?"装配受阻":!test.ready?"核对中":applied?"正式装配":"试装待核"}</span></header>
    <section><div className="cpr-heading"><h4>门板内侧</h4><span>{seam?.leftOpen?"左右门各三边":seam?.rightOpen?"左门一圈 · 右门三边":seam?"两圈 + 左搭边纵条":"每扇一圈"}</span></div>
      <dl className="cpr-facts">
        <div><dt>直段距门边</dt><dd>{r.inset} mm</dd></div>
        <div><dt>外角 / 端部距边</dt><dd>R{r.outer} / {r.edge} mm</dd></div>
        <div><dt>平滑过渡</dt><dd>{r.blend} mm</dd></div>
        {seam?<>{seam.rightOpen?<div><dt>{seam.leftOpen?"两扇横条距中缝门边":"右门横条距锁边"}</dt><dd>{seam.rightInset} mm · 直收</dd></div>:
          <div><dt>中缝距边 · 左 / 右</dt><dd>{r.inset} / {seam.rightInset} mm</dd></div>}
          <div><dt>纵条 · 左搭边居中</dt><dd>R{seam.radius} · 朝外</dd></div>
          <div><dt>端部间距 · 上 / 下</dt><dd>{usage?.endGaps&&usage.endGaps.join(" / ")+" mm"}</dd></div></>:
          count===2&&<div><dt>中缝侧</dt><dd>R{r.seam} · 原轨迹</dd></div>}
      </dl>
      {!!issues.length&&<div className="cp-warn" role="alert">{issues.map(s=><div key={s}>{s}</div>)}</div>}
    </section>
    <section><div className="cpr-heading"><h4>用料与重量</h4><span>本柜 {seam?.leftOpen?"3 条":seam?.rightOpen?"1 圈 + 2 条":count+" 圈"+(seam?" + 1 条":"")}</span></div>
      <dl className="cpr-facts">
        <div><dt>材质 / 截面</dt><dd>PU / R{r.radius}</dd></div>
        {seam?<><div><dt>{seam.leftOpen?"左三边 / 右三边":seam.rightOpen?"左圈 / 右三边":"左圈 / 右圈"}</dt><dd>{usage?.left!=null&&usage.left+" / "+usage.right+" mm"}</dd></div>
          <div><dt>纵条长度</dt><dd>{usage?.strip!=null&&usage.strip+" mm"}</dd></div></>:
          <div><dt>单圈长度</dt><dd>{usage?.perDoor!=null&&usage.perDoor+" mm"}</dd></div>}
        <div><dt>合计长度</dt><dd>{usage?.perUnit!=null&&usage.perUnit+" mm"}</dd></div>
        <div><dt>单重</dt><dd/></div><div><dt>合计重量</dt><dd/></div>
      </dl>
    </section>
    {manual&&<button className="cp-brace-restore" type="button" onClick={toggle}>{restore?"保留自选":"恢复标配"}</button>}
  </div>;
}
