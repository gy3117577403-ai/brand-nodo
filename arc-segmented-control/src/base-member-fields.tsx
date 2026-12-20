import Segments from "./arc/segmented-control/segmented-control";
import Button from "./arc/button/button";
import {Copy,ChevronRight} from "lucide-react";
import {Line,Value} from "./base-rule-fields";
import {originalPair,mm,directions,pose,type BaseInput,type BaseCheck,type WeldPair,type WeldProfile,type Mode} from "./base-rule-data";
import {memberNames,type Member} from "./welded-assemblies";
import type {OutfitPart} from "./outfit-layout";

type Props={member:Member;tab:Mode;input:BaseInput;part?:OutfitPart;check?:BaseCheck;
  edit:(next:BaseInput)=>void;sample:()=>void;assembly:(tab:Mode)=>void};
const labels={flange:"翻边宽度",windowWidth:"窗口宽度",windowHeight:"窗口高度"};
const fields=Object.keys(labels) as (keyof WeldProfile)[];
const pairSize=(...ns:number[])=>ns.map(v=>+v.toFixed(3)).join(" × ")+" mm";

export function MemberFields({member,tab,input,part:p,check,edit,sample,assembly}:Props){
  const pair=input.baseRule.members??originalPair;
  const other=member==="one"?"two":"one",front=pair.front===member;
  const profile=pair[member],turn=pose(input)[5];
  const change=(patch:Partial<WeldPair>)=>edit({...input,baseRule:{...input.baseRule,members:{...pair,...patch}}});
  const update=(field:keyof WeldProfile,value:number)=>change({[member]:{...profile,[field]:value}});
  const local=front?"前长边 · 右侧边":"后长边 · 左侧边";
  const source=check?.memberSources[member]&&check.original;
  const different=fields.some(k=>profile[k]!==originalPair[member][k])||front!==(member==="one");
  if(tab==="place")return <>
    <section className="br-section">
      <h4>焊接定位 · 底座原向</h4>
      <Line name="所属总成"><button type="button" className="br-link" onClick={()=>assembly("place")}>底座<ChevronRight/></button></Line>
      <Line name="长边位置"><Segments label="长边位置" fullWidth value={front?"front":"back"}
        options={[{value:"front",label:"前侧"},{value:"back",label:"后侧"}]}
        onValueChange={v=>change({front:v==="front"?member:other})}/></Line>
      <Line name="侧边位置"><strong>{front?"右侧":"左侧"}</strong></Line>
      <Line name={memberNames[other]}><strong>{front?"后长边 · 左侧边":"前长边 · 右侧边"}</strong></Line>
    </section>
    <section className="br-section">
      <h4>总成基准</h4>
      <Line name="底座方向"><strong>{directions[turn]}</strong></Line>
      <Line name="安装面"><strong>底板外侧</strong></Line>
      <Line name="外形尺寸"><button type="button" className="br-link" onClick={()=>assembly("size")}>
        {p?pairSize(p.width,p.depth,p.height):"底座尺寸"}<ChevronRight/></button></Line>
    </section>
  </>;
  if(tab==="size")return <>
    <section className="br-section">
      <h4>随底座变化</h4>
      <Line name="长边 / 侧边净长"><strong>{p?pairSize(p.width,p.depth-4):"—"}</strong></Line>
      <Line name="高度 / 板厚"><strong>{p?pairSize(p.height,2):"—"}</strong></Line>
      <Line name="安装方孔"><button type="button" className="br-link" onClick={()=>assembly("size")}>随总成孔距<ChevronRight/></button></Line>
    </section>
    <section className="br-section">
      <div className="bm-head"><h4>翻边与检修窗</h4>
        <Button variant="ghost" size="sm" disabled={fields.every(k=>profile[k]===pair[other][k])}
          onClick={()=>change({[other]:{...profile}})}><Copy/>同步到焊件 {other==="one"?"1":"2"}</Button></div>
      {fields.map(k=><Line key={k} name={labels[k]}><Value label={labels[k]} min={.1} n={profile[k]} set={v=>update(k,v)}/></Line>)}
      <Line name="每窗固定孔"><strong>4 × Ø4.2 · 160 × 60 mm</strong></Line>
    </section>
  </>;
  return <>
    <section className="br-section">
      <h4>装配关系</h4>
      <Line name="本件原位"><strong>{local}</strong></Line>
      <Line name="组成"><strong>两片 L 形焊件 · 各 1 件</strong></Line>
      <Line name="孔心距外沿"><strong>{p?mm((p.depth-p.pitchY)/2):"—"}</strong></Line>
      <Line name="孔至翻边内沿"><strong>{p?mm(profile.flange-(p.depth-p.pitchY)/2-7):"—"}</strong></Line>
      <Line name="底座连接"><button type="button" className="br-link" onClick={()=>assembly("check")}>
        {p?pairSize(p.pitchX,p.pitchY):"查看孔位"}<ChevronRight/></button></Line>
    </section>
    <section className="br-section">
      <div className="bm-head"><h4>原件对照</h4><Button variant="ghost" size="sm" onClick={sample}>
        {check?.sample?"返回试装尺寸":"切到 500 × 250"}</Button></div>
      <Line name="焊件原模型"><strong>{!check?"—":source?"版本匹配":"缺少匹配资料"}</strong></Line>
      <Line name="原件外形"><strong>{source?"499 × 228 × 100 mm":"—"}</strong></Line>
      <Line name="试装外形"><strong>{p?pairSize(p.width,p.depth-2,p.height):"—"}</strong></Line>
      <Line name="定位与窗口"><strong>{!source?"待确认":different?"已自定义":"沿用原模型"}</strong></Line>
      {check?.differences?.pitchY!=null&&<Line name="总装图纵向孔距"><strong>{check.drawing?.pitchY} mm · 差 {mm(check.differences.pitchY)}</strong></Line>}
    </section>
  </>;
}
