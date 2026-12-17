import {useLayoutEffect,useRef,useState,type ReactNode} from "react";
import {ContextMenu} from "@base-ui/react/context-menu";
import * as Popover from "@radix-ui/react-popover";
import {AssemblyActions,type Operation} from "./assembly-actions";
import {InspectorSplit,LockChoice,PositionChooser} from "./assembly-inspector";
import {isLock,lockLabel,lockMode,removals,rootsOf,rowEdit,type CabinetEditor} from "./assembly-choices";
import type {BomRow,Sheet} from "./bom-data";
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
  adjust?:(m:Mount)=>void;linked:boolean;total:ReactNode;links:ReactNode;notices:ReactNode;
  settings:ReactNode;retry:ReactNode;alignLock?:()=>void;
};
type Entry={
  id:string;name:string;source:string;qty:string;risk?:string;row?:BomRow;parts:Mount[];
  related?:boolean;lock?:boolean;custom?:boolean;target:string;
};
type Action={label:string;run:()=>void;danger?:boolean};

function ConfigMenu({children}:{children:ReactNode}){
  const [open,setOpen]=useState(false);
  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger className="asm-config">组件设置</Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className="arc-workbench-theme eng-theme asm-menu" aria-label="组件设置"
        align="end" sideOffset={6} collisionPadding={10} onEscapeKeyDown={e=>e.stopPropagation()}
        onClick={e=>{if(e.target instanceof Element&&e.target.closest("button"))setOpen(false);}}>
        {children}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

function Line({entry,selected,choose,hover,actions}:{
  entry:Entry;selected:boolean;choose:()=>void;hover:Props["hover"];actions:Action[];
}){
  const {name,source,qty,risk,row,related}=entry;
  return <ContextMenu.Root onOpenChange={open=>{if(open){hover();if(!selected)choose();}}}>
    <ContextMenu.Trigger className="asm-row" data-selected={selected||undefined} data-risk={!!risk||undefined}
      data-child={related||undefined} onMouseEnter={()=>hover(entry.id)} onMouseLeave={()=>hover()}>
      <button type="button" className="asm-pick" aria-pressed={selected}
        title={[name,row?.specification,risk].filter(Boolean).join(" · ")} onClick={choose}
        onDoubleClick={actions.find(a=>a.label==="定位")?.run}
        onKeyDown={e=>{
          if(e.key!=="ContextMenu"&&!(e.key==="F10"&&e.shiftKey))return;
          e.preventDefault();
          const rect=e.currentTarget.getBoundingClientRect();
          e.currentTarget.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,button:2,
            clientX:rect.left+rect.width/2,clientY:rect.bottom}));
        }}>
        <span><b>{name}</b>{risk&&<small>待核对</small>}</span><span>{source}</span><span>{qty}</span>
      </button>
    </ContextMenu.Trigger>
    <ContextMenu.Portal>
      <ContextMenu.Positioner className="asm-menu-anchor" sideOffset={3} collisionPadding={8}>
        <ContextMenu.Popup className="arc-workbench-theme eng-theme asm-menu" aria-label={name+"操作"}
          onKeyDown={e=>{if(e.key==="Escape")e.stopPropagation();}}>
          {actions.map(a=><ContextMenu.Item key={a.label} data-danger={a.danger} onClick={a.run}>{a.label}</ContextMenu.Item>)}
        </ContextMenu.Popup>
      </ContextMenu.Positioner>
    </ContextMenu.Portal>
  </ContextMenu.Root>;
}

function describeEntry(row:BomRow,p:Props):Entry {
  const {mounts,editor,sheet}=p;
  const parts=mounts.filter(m=>m.material.id===row.id);
  const explicit=editor.draft?.parts.some(m=>m.id===row.id);
  const lock=isLock(row.code),rod=parts[0]?.direction;
  const related=!!(row.lockFollower||row.innerFollower||rod);
  const custom=!!(explicit||rowEdit(sheet,row)||lock&&lockMode(sheet)!=="stock");
  const source=related?"联动":explicit?"选配":custom?(row.source==="改量"&&!lock?"改量":row.source==="替换"?"已更换":"手动"):
    row.standard?"标配":row.source;
  const name=rod?(rod===1?"上锁杆":"下锁杆")+" "+row.code.slice(-3):row.name;
  return {id:row.id,name,source,qty:String(row.perUnit),row,parts,related,lock,custom,
    risk:p.issue(row.id),target:parts[0]?.id??"row/"+row.id};
}

export function AssemblyList(p:Props){
  const {editor,sheet,records,mounts,active,group,select,hover,mode,modeTo,locate,foam,adjust,linked,disabled,panels}=p;
  const [action,ask]=useState<Operation>();
  const [expanded,expand]=useState(false);
  const table=useRef<HTMLDivElement>(null);
  const d=editor.draft,roots=rootsOf(sheet);
  const removed=d?removals(sheet,d):[];
  const loops=sheet.spec.model==="AE-202"?2:1;
  const rowLock=roots.find(r=>isLock(r.code)),chosenLock=lockMode(sheet);
  const mayEdit=!!d&&!!sheet.structurePlan;
  const showLock=!!sheet.structurePlan&&!rowLock;
  const diagram=showLock&&chosenLock!=="none"&&chosenLock!=="stock";
  const summary=editor.notice;
  const firstIssue=sheet.warnings?.[0]||sheet.hingePlan?.issue;
  const missingLock=!rowLock&&(chosenLock!=="stock"||sheet.assemblyChanges?.some(e=>e.slot==="group:门锁"));

  const entries=roots.map(r=>describeEntry(r,p));
  const rods=entries.filter(v=>!v.lock&&(v.parts[0]?.direction||v.row?.lockFollower));
  if(rowLock&&rods.length){
    for(const rod of rods)entries.splice(entries.indexOf(rod),1);
    entries.splice(entries.findIndex(e=>e.lock)+1,0,...rods);
  }
  if(diagram)entries.unshift({id:"diagram",target:"diagram",name:lockLabel(sheet),source:"试装",qty:"1",lock:true,
    risk:sheet.structurePlan?.panels?.pending.length?"图纸孔组待核对":undefined,parts:[]});
  if(foam)entries.push({id:"foam",target:"foam",name:"发泡条 R"+sheet.linkage?.settings.radius,source:"随门",
    qty:loops+" 圈",risk:foam.issue,parts:[]});
  const entry=entries.find(e=>e.target===active||e.parts.some(m=>m.id===active));
  const current=entry?.parts.find(m=>m.id===active);
  const row=entry?.row;
  const rule=row&&!entry?.custom&&row.standard&&row.rule?.groups?.length?describeRule(row.rule,records):"";

  // Scroll only the list, never the page or the property form. A click on an already visible row stays put.
  useLayoutEffect(()=>{
    const parent=table.current,el=parent?.querySelector<HTMLElement>(".asm-row[data-selected]");
    if(!parent||!el)return;
    const r=el.getBoundingClientRect(),limit=parent.getBoundingClientRect();
    if(r.top<limit.top)parent.scrollTop+=r.top-limit.top;
    else if(r.bottom>limit.bottom)parent.scrollTop+=r.bottom-limit.bottom;
  },[entry?.id]);

  const tools:Action[]=[
    {label:"定位",run:locate},
    {label:mode==="through"?"还原":"透视",run:()=>modeTo(mode==="through"?"normal":"through")},
    {label:mode==="solo"?"还原":"隔离",run:()=>modeTo(mode==="solo"?"normal":"solo")}
  ];
  function viewActions(e:Entry){
    return e.parts.length||e.id==="diagram"||e.id==="foam"&&!e.risk?tools:[];
  }
  function editActions(e:Entry):Action[]{
    const result:Action[]=[];
    const add=(label:string,run:()=>void,danger?:boolean)=>result.push({label,run,danger});
    if(e.lock&&mayEdit)add("更换锁型",()=>ask({type:"lock"}));
    if(e.id==="foam"&&mayEdit)add("移除发泡条",()=>ask({type:"foam"}),true);
    if(e.id==="diagram"){
      add(mayEdit?"调整":"查看",panels);
      if(mayEdit)add("恢复标配",()=>ask({type:"stock"}));
    }
    const r=e.row;
    if(!d||!r)return result;
    const explicit=d.parts.some(p=>p.id===r.id);
    const edited=rowEdit(sheet,r);
    const available=r.group&&!e.lock&&!e.related&&!explicit?records.filter(m=>m.id!==r.id&&m.standard?.rules.some(rule=>
      rule.group===r.group&&(rule.target===sheet.spec.model||rule.target==="AE")&&(!rule.variant||rule.variant===sheet.spec.material))&&
      !roots.some(a=>a.id===m.id)):[];
    if(!e.lock&&!e.related){
      if(explicit)add("更换",()=>editor.replace(r.id));
      else if(available.length)add("更换",()=>ask({type:"replace",row:r,alternatives:available}));
      if(mayEdit||explicit)add("数量",()=>ask({type:"quantity",row:r}));
    }
    if(e.related&&rowLock&&e.parts[0]?.direction&&mayEdit)add("随大锁更换",()=>ask({type:"lock"}));
    if(mayEdit&&e.lock&&e.custom)add("恢复标配",()=>ask({type:"stock"}));
    if(mayEdit&&!e.lock&&!e.related&&edited)add("恢复标配",()=>ask({type:"restore",entry:edited}));
    if(!e.related&&(mayEdit||explicit))add("移除",()=>ask({type:"remove",row:r}),true);
    return result;
  }

  const edits=entry?editActions(entry).filter(a=>a.label!=="更换锁型"):[];
  if(adjust&&current&&d)edits.unshift({label:"调整位置",run:()=>adjust(current)});
  const showRule=rule||row?.standard||entry?.lock&&entry.custom||linked&&entry?.custom;
  const rodsForLock=entry?.lock?rods.filter(r=>r.parts[0]?.rod):[];
  const at=entry?.id==="foam"?mm(foam!.length)+" mm / 扇":current?.rod?
    (current.direction===1?"上杆":"下杆")+" · "+current.rod.length+" mm":
    current&&group&&entry&&entry.parts.length>1?(current.hardware==="hinge"&&loops===2?"每扇 "+entry.parts.length/2+" 个":
    "共 "+entry.parts.length+" 处"):current?assemblySide(current):entry?.id==="diagram"?"图纸试装":row?.specification;
  const list=<>
    <div className="asm-title"><strong>装配清单</strong>
      <div className="asm-count" role="status">{p.total}</div>
      {p.links&&<ConfigMenu>{p.links}</ConfigMenu>}
    </div>
    <div className="asm-columns"><span>名称</span><span>来源</span><span>数量</span></div>
    <div className="asm-scroll" ref={table} inert={disabled}>
      {summary&&<div className="asm-summary" role="status">
        <div><b>规格已更新</b>{editor.undo&&<button type="button" onClick={editor.undo}>撤销</button>}
          <button type="button" onClick={editor.dismiss}>收起</button></div>
        {summary.slice(0,expanded?undefined:3).map((v,i)=><small key={i}>{v}</small>)}
        {summary.length>3&&<button type="button" onClick={()=>expand(!expanded)}>{expanded?"收起明细":"全部 "+summary.length+" 项"}</button>}
      </div>}
      {firstIssue&&<div className="asm-risk" role="alert">{firstIssue}</div>}
      {p.notices}
      {showLock&&!diagram&&<div className="asm-no-lock"><span>本柜未装锁</span>
        {mayEdit&&<button type="button" onClick={()=>ask({type:"lock"})}>选择门锁</button>}</div>}
      {entries.map(e=>{
        const selected=e===entry;
        const actions=[...viewActions(e),...editActions(e)];
        if(selected&&adjust&&current&&d)actions.push({label:"调整位置",run:()=>adjust(current)});
        if(e.lock&&e.row&&rowLock&&rods.length)actions.push({label:"查看锁杆",run:()=>select(rods[0].target)});
        if(e.related&&rowLock&&e.parts[0]?.direction)actions.push({label:"查看门锁",run:()=>select(entries.find(a=>a.lock)!.target)});
        if(!actions.length)actions.push({label:"查看属性",run:()=>select(e.target,e.parts.length>1)});
        return <Line key={e.id} entry={e} selected={selected} hover={hover} actions={actions}
          choose={()=>select(e.target,e.parts.length>1)}/>;
      })}
      {!entries.length&&<p>当前柜体没有装配件</p>}
      {p.retry}
      {mayEdit&&(removed.length>0||!foam||missingLock)&&<details className="asm-removed">
        <summary>已移除或停用</summary>
        {removed.map(a=><div key={a.id}><span>{records.find(r=>r.id===a.id)?.name??a.label}</span>
          <button type="button" onClick={()=>ask({type:"restore",entry:a})}>恢复</button></div>)}
        {!foam&&<div><span>发泡条</span><button type="button" onClick={()=>ask({type:"foam"})}>恢复</button></div>}
        {missingLock&&<div><span>标配门锁</span><button type="button" onClick={()=>ask({type:"stock"})}>恢复</button></div>}
      </details>}
      {(mayEdit||editor.startEdit)&&<div className="asm-bottom">
        {mayEdit&&<button type="button" onClick={()=>ask({type:"reset"})}>恢复整柜标配</button>}
        {editor.startEdit&&<button type="button" onClick={editor.startEdit}>编辑本柜装配</button>}
        {linked&&<small>仅更新本柜</small>}
      </div>}
    </div>
  </>;
  const properties=<>
    <div className="asm-title">
      <strong>属性</strong><span className="asm-name" title={entry?.name}>{entry?.name}</span>
      {entry&&<div className="asm-views">{viewActions(entry).map((a,i)=>
        <button key={i} type="button" aria-pressed={i?a.label==="还原":undefined} onClick={a.run}>{a.label}</button>
      )}</div>}
    </div>
    {entry?<><div className="asm-content" key={entry.id}>
      {entry.risk&&<div className="asm-risk" role="status">{entry.risk}</div>}
      {entry.lock&&mayEdit&&<LockChoice value={lockLabel(sheet)} choose={variant=>ask({type:"lock",variant})}/>}
      {at&&<div className="asm-pair"><span>{entry.id==="foam"?"发泡长度":current?.rod?"锁杆长度":current?"安装位置":"规格"}</span>
        <span>{at}{p.alignLock&&<button type="button" onClick={p.alignLock}>对齐锁边</button>}</span></div>}
      {current&&entry.parts.length>1&&<PositionChooser parts={entry.parts} current={current} group={group} select={select}/>}
      {p.settings}
      {rodsForLock.map(r=><div className="asm-pair" key={r.id}>
        <button type="button" onClick={()=>select(r.target)}>{r.name}</button>
        <span>{r.parts[0].rod!.length} mm</span>
      </div>)}
      {row&&!entry.lock&&!current?.rod&&<div className="asm-pair"><span>本柜用量</span><span>{row.perUnit} {row.unit}</span></div>}
      {row?.specification&&at!==row.specification&&!entry.lock&&<div className="asm-pair"><span>规格</span><span>{row.specification}</span></div>}
      {row&&<details className="asm-basis"><summary>{showRule?"物料与标配依据":"物料信息"}</summary>
        <div>{row.name} · {row.code}</div>
        {row.specification&&<div>{row.specification}</div>}
        {rule&&<div>{rule}</div>}
        {entry.custom&&<div>本柜已手动调整</div>}
      </details>}
    </div>
    {edits.length>0&&<div className="asm-actions" inert={disabled}>{edits.map(a=>
      <button type="button" key={a.label} data-danger={a.danger} onClick={a.run}>{a.label==="数量"?"修改数量":a.label}</button>)}</div>}
    </>:<div className="asm-idle">在清单或三维中选择配件</div>}
  </>;
  return <div className="asm-list" aria-label="本柜装配清单">
    <InspectorSplit list={list} properties={properties}/>
    {action&&d&&<AssemblyActions editor={editor} action={action} sheet={sheet} select={select}
      close={()=>{ask(undefined);hover(undefined);}}/>}
  </div>;
}
