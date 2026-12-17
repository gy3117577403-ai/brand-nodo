import {useEffect,useRef,useState} from "react";
import {AlertCircle,Check,ChevronDown,Crosshair,Eye,Focus,LockKeyhole,RefreshCw,Trash2,Undo2,X} from "lucide-react";
import {AssemblyActions,type Operation} from "./assembly-actions";
import {isLock,lockLabel,lockMode,removals,rootsOf,rowEdit,type CabinetEditor} from "./assembly-choices";
import type {Sheet} from "./bom-data";
import type {Mount} from "./fitting-layout";
import type {PriceRecord} from "./price-library-api";
import {assemblySide} from "./assembly-layout";
import {mm} from "./ae-linkage";
import {describeRule} from "./standard-config";
import "./engineering-assembly-list.css";

export type Editor=CabinetEditor & {notice?:string[];dismiss:()=>void};
type Props={
  panels:()=>void;disabled:boolean;
  editor:Editor;sheet:Sheet;records:PriceRecord[];mounts:Mount[];
  active:string;group:boolean;select:(id:string,group?:boolean)=>void;hover:(id?:string)=>void;
  mode:"normal"|"through"|"solo";modeTo:(m:Props["mode"])=>void;locate:()=>void;
  issue:(id:string)=>string|undefined;foam?:{issue?:string;length:number};
  adjust?:(m:Mount)=>void;details?:string;linked:boolean;
};
export function AssemblyList({editor,sheet,records,mounts,active,group,select,hover,mode,modeTo,locate,issue,foam,adjust,details,linked,disabled,panels}:Props){
  const [action,ask]=useState<Operation>();
  const [expanded,expand]=useState(false);
  const node=useRef<HTMLDivElement>(null);
  const d=editor.draft,roots=rootsOf(sheet);
  const removed=d?removals(sheet,d):[];
  const loops=sheet.spec.model==="AE-202"?2:1;
  const rowLock=roots.find(r=>isLock(r.code)),chosenLock=lockMode(sheet);
  const activeItem=mounts.find(m=>m.id===active);
  const isGroup=group&&!!activeItem;
  const mayEdit=!!d&&!!sheet.structurePlan;
  const showLock=!!sheet.structurePlan&&!rowLock;
  const diagram=showLock&&chosenLock!=="none"&&chosenLock!=="stock";
  const summary=editor.notice;
  const locks=sheet.structurePlan?.panels;
  useEffect(()=>{
    const el=node.current?.querySelector<HTMLElement>(".asm-row[data-selected]");
    const parent=el?.closest(".auto-lines");
    if(!el||!parent)return;
    const r=el.getBoundingClientRect(),limit=parent.getBoundingClientRect();
    if(r.top<limit.top||r.bottom>limit.bottom)parent.scrollTop+=r.top-limit.top-6;
  },[active,isGroup]);
  const tools=(canLocate=true)=><div className="asm-tools">
    {canLocate&&<>
      <button type="button" onClick={locate} title="定位到当前配件"><Crosshair/>定位</button>
      <button type="button" aria-pressed={mode==="through"} onClick={()=>modeTo(mode==="through"?"normal":"through")}><Eye/>{mode==="through"?"还原":"透视"}</button>
      <button type="button" aria-pressed={mode==="solo"} onClick={()=>modeTo(mode==="solo"?"normal":"solo")}><Focus/>{mode==="solo"?"还原":"隔离"}</button>
    </>}
  </div>;
  const firstIssue=sheet.warnings?.[0]||sheet.hingePlan?.issue;
  const missingLock=!rowLock&&(chosenLock!=="stock"||sheet.assemblyChanges?.some(e=>e.slot==="group:门锁"));
  return <div className="asm-list" ref={node} inert={disabled} aria-label="本柜装配清单">
    {summary&&<div className="asm-summary" role="status">
      <div><b>规格已更新</b>{editor.undo&&<button type="button" onClick={editor.undo}><Undo2/>撤销</button>}
        <button type="button" onClick={editor.dismiss} aria-label="收起规格变化"><X/></button></div>
      {summary.slice(0,expanded?undefined:3).map((v,i)=><small key={i}>{v}</small>)}
      {summary.length>3&&<button type="button" onClick={()=>expand(!expanded)}>{expanded?"收起":"全部 "+summary.length+" 项"}</button>}
    </div>}
    {firstIssue&&<div className="asm-risk" role="alert">{firstIssue}</div>}
    {diagram&&<div className="asm-row" data-selected={active==="diagram"||undefined}
      onMouseEnter={()=>hover("diagram")} onMouseLeave={()=>hover(undefined)}>
      <button type="button" className="asm-pick" aria-pressed={active==="diagram"}
        onClick={()=>select("diagram")} onDoubleClick={locate}><LockKeyhole/>
        <span><b>{lockLabel(sheet)}</b><small>{locks?.pending?.length?"孔组待核":"图纸试装"}</small></span></button>
      {active==="diagram"&&<>{tools()}<div className="asm-tools asm-edit">
        {mayEdit&&<button type="button" onClick={()=>ask({type:"lock"})}>更换锁型</button>}
        <button type="button" onClick={panels}>{mayEdit?"调整":"查看"}</button>
        {mayEdit&&<button type="button" onClick={()=>ask({type:"stock"})}>恢复标配</button>}
      </div></>}
    </div>}
    {showLock&&!diagram&&<div className="asm-lock">
      <LockKeyhole/><b>{lockLabel(sheet)}</b>
      {mayEdit&&<button type="button" onClick={()=>ask({type:"lock"})}>选择门锁</button>}
      {locks?.pending?.length?<small>孔组待核</small>:null}
    </div>}
    {roots.map(row=>{
      const parts=mounts.filter(m=>m.material.id===row.id);
      const selected=parts.find(m=>m.id===active);
      const on=!!selected||active==="row/"+row.id;
      const explicit=d?.parts.find(p=>p.id===row.id);
      const lock=isLock(row.code);
      const related=row.lockFollower||row.innerFollower||!!parts[0]?.direction;
      const current=selected??parts[0];
      const risk=issue(row.id);
      const edit=rowEdit(sheet,row);
      const manual=explicit||edit||lock&&chosenLock!=="stock";
      const source=related?"联动":explicit?"选配":manual?(row.source==="改量"&&!lock?"改量":row.source==="替换"?"已更换":"手动"):row.standard?"标配":row.source;
      const rule=!manual&&row.standard&&row.rule?.groups?.length?describeRule(row.rule,records):"";
      const detail=current?.rod?(current.direction===1?"上杆":"下杆")+" "+current.rod.length+" mm":
        current?(parts.length>1&&(!on||isGroup)?row.code==="30209000001"?(loops===2?"每扇 "+parts.length/2+" 个":"沿铰链侧"):"共 "+parts.length+" 处":assemblySide(current)):
        "清单项";
      const available=row.group&&!lock&&!related&&!explicit?records.filter(r=>r.id!==row.id&&r.standard?.rules.some(rule=>
        rule.group===row.group&&(rule.target===sheet.spec.model||rule.target==="AE")&&(!rule.variant||rule.variant===sheet.spec.material))&&
        !roots.some(a=>a.id===r.id)):[];
      const choose=()=>select(parts[0]?.id??"row/"+row.id,parts.length>1);
      return <div className="asm-row" key={row.id} data-selected={on||undefined} data-risk={!!risk||undefined}
        onMouseEnter={()=>hover(row.id)} onMouseLeave={()=>hover(undefined)}>
        <button type="button" className="asm-pick" aria-pressed={on} title={row.name+" · "+row.specification}
          onClick={choose} onDoubleClick={()=>{if(parts.length)locate();}}>
          {risk?<AlertCircle/>:<Check/>}
          <span><b>{row.name}</b><small><i>{source}</i>{detail}</small></span><em>×{row.perUnit}</em>
        </button>
        {on&&<>
          {risk&&<div className="asm-risk">{risk}</div>}
          {rule&&<span className="asm-why">{rule}</span>}
          {parts.length>1&&<div className="asm-members" role="group" aria-label="选择装配位置">
            <button type="button" aria-pressed={isGroup} onClick={choose}>全部</button>
            {parts.map((m,i)=><button key={m.id} type="button" title={assemblySide(m)} aria-pressed={active===m.id&&!isGroup}
              onClick={()=>select(m.id)}>{i+1}</button>)}
          </div>}
          {tools(!!parts.length)}
          {d&&<div className="asm-tools asm-edit">
            {lock&&mayEdit&&<button type="button" onClick={()=>ask({type:"lock"})}>更换锁型</button>}
            {!lock&&!related&&(!!explicit||!!available.length)&&<button type="button"
              onClick={()=>explicit?editor.replace(row.id):ask({type:"replace",row,alternatives:available})}>更换</button>}
            {!lock&&!related&&(mayEdit||explicit)&&<button type="button" onClick={()=>ask({type:"quantity",row})}>数量</button>}
            {current&&adjust&&<button type="button" onClick={()=>adjust(current)}>{details??"调整"}</button>}
            {related&&rowLock&&parts[0]?.direction&&<button type="button" onClick={()=>ask({type:"lock"})}>随大锁更换</button>}
            {mayEdit&&(lock&&manual||!lock&&!related&&edit)&&<button type="button"
              onClick={()=>ask(lock?{type:"stock"}:{type:"restore",entry:edit!})}>恢复标配</button>}
            {!related&&(mayEdit||explicit)&&<button type="button" className="asm-remove" onClick={()=>ask({type:"remove",row})}><Trash2/>移除</button>}
          </div>}
        </>}
      </div>;
    })}
    {foam&&<div className="asm-row" data-selected={active==="foam"||undefined}
      onMouseEnter={()=>hover("foam")} onMouseLeave={()=>hover(undefined)}>
      <button type="button" className="asm-pick" aria-pressed={active==="foam"} onClick={()=>select("foam")} onDoubleClick={locate}>
        {foam.issue?<AlertCircle/>:<Check/>}
        <span><b>发泡条 R{sheet.linkage?.settings.radius}</b><small><i>随门</i>{foam.issue||mm(foam.length)+" mm / 扇"}</small></span><em>{loops} 圈</em>
      </button>
      {active==="foam"&&<>{tools(!foam.issue)}
        {mayEdit&&<div className="asm-tools asm-edit"><button className="asm-remove" type="button" onClick={()=>ask({type:"foam"})}><Trash2/>移除发泡条</button></div>}
      </>}
    </div>}
    {mayEdit&&(removed.length>0||!foam||missingLock)&&<details className="asm-removed">
      <summary><ChevronDown/>已移除或停用</summary>
      {removed.map(a=><div key={a.id}><span>{records.find(r=>r.id===a.id)?.name??a.label}</span>
        <button type="button" onClick={()=>ask({type:"restore",entry:a})}>恢复</button></div>)}
      {!foam&&<div><span>发泡条</span><button type="button" onClick={()=>ask({type:"foam"})}>恢复</button></div>}
      {missingLock&&<div><span>标配门锁</span><button type="button" onClick={()=>ask({type:"stock"})}>恢复</button></div>}
    </details>}
    <div className="asm-bottom">
      {mayEdit&&<button type="button" onClick={()=>ask({type:"reset"})}><RefreshCw/>恢复整柜标配</button>}
      {editor.startEdit&&<button type="button" onClick={editor.startEdit}>编辑本柜装配</button>}
      {linked&&<small>仅更新本柜</small>}
    </div>
    {action&&d&&<AssemblyActions editor={editor} action={action} sheet={sheet} select={select}
      close={()=>{ask(undefined);hover(undefined);}}/>}
  </div>;
}
