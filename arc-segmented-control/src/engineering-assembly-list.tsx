import {aeMountedPartName} from "./ae-kits";
import {useReplacementChoices} from "./mount-directory-data";
import {detach} from "./assembly-removal";
import {BaseSizeFields} from "./base-depth";
import {withBaseSize} from "./base-windows";
import {outfitCodes} from "./outfit-layout";
import {trialId} from "./fitting-layout";
import {automaticChild} from "./assembly-relations";
import {plateId} from "./cabinet-plate";
import {hostTitle} from "./mount-parents";
import {stayPositions,stayIds} from "./purchase-selection";
import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from "react";
import {ContextMenu} from "@base-ui/react/context-menu";
import * as Menu from "@radix-ui/react-dropdown-menu";
import {AssemblyFacts} from "./assembly-facts";
import {stripId,braceId,tubeId,structureGroup,structureSlot,type StructureItem} from "./assembly-structure";
import {braceFitError} from "./door-brace";
import {assemblyTree,branchView,assemblySection,assemblyCaption} from "./assembly-list-tree";
import {materialSections} from "./material-outline";
import {kitRows,equalUsage,kitWords} from "./assembly-kits";
import {blocks} from "./ae-issues";
import {ChevronRight,Search} from "lucide-react";
import * as Popover from "@radix-ui/react-popover";
import {AssemblyActions,type Operation} from "./assembly-actions";
import {lockOptions} from "./assembly-locks";
import {MountReviewLibrary} from "./mount-review-library";
import {MountUpdates} from "./mount-updates";
import {postDistance,positionPost,innerDirection} from "./inner-door-layout";
import {InspectorSplit,LockChoice,PositionChooser,Millimetres} from "./assembly-inspector";
import {trialCode} from "./door-lock-policy";
import {isLock,lockLabel,lockMode,removals,rootsOf,rowEdit,type CabinetEditor} from "./assembly-choices";
import type {BomRow,Sheet} from "./bom-data";
import {getSpec,type Mount} from "./fitting-layout";
import {specPin} from "./ae-layout-advice";
import {rails} from "./interior-layout";
import {drawings,faceName,isCabinetFilter,mirrored,physical,span,type Vent} from "./panel-layout";
import type {PriceRecord} from "./price-library-api";
import {assemblySide,localRoof} from "./assembly-layout";
import {mm} from "./ae-linkage";
import {describeRule} from "./standard-config";
import "./engineering-assembly-list.css";

export type Editor=CabinetEditor & {stock?:import("./engineering-api").CabinetStock;notice?:string[];dismiss:()=>void;revision?:number;frozen?:boolean};
type Props={
  spec:import("./fitting-layout").Spec;cabinet?:import("./fitting-layout").MeshData;
  assets:Record<string,import("./fitting-layout").MeshData>;
  fit:import("./fit-review").FitReview;
  structure:StructureItem[];panels:()=>void;disabled:boolean;minimized:boolean;toggle:()=>void;
  editor:Editor;sheet:Sheet;records:PriceRecord[];mounts:Mount[];
  active:string;group:boolean;select:(id:string,group?:boolean)=>void;hover:(id?:string)=>void;
  branches:{openBranches:ReadonlySet<string>;setOpenBranches:(value:ReadonlySet<string>)=>void;
    lastReveal:{current:string};pickRequest:number;locateRequest?:number};
  mode:"normal"|"through"|"solo";modeTo:(m:Props["mode"])=>void;locate:()=>void;
  issue:(id:string)=>string|undefined;foam?:{issue?:string;length:number};
  positioning?:boolean;adjust?:(m:Mount)=>void;linked:boolean;total:ReactNode;links:ReactNode;notices:ReactNode;
  settings:ReactNode;retry:ReactNode;alignLock?:()=>void;explosion?:ReactNode;
};
import {useWork} from "./ae-workflow";
import SegmentedControl from "./arc/segmented-control/segmented-control";
type Entry={
  guide?:Mount["guide"];
  id:string;name:string;source:string;qty:string;risk?:string;row?:BomRow;parts:Mount[];
  structure?:StructureItem;related?:boolean;lock?:boolean;custom?:boolean;target:string;vent?:Vent;ventIndex?:number;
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

function Line({entry,branches,selected,choose,hover,actions,parent,review,paused,secondary,branch,conflict}:{
  review?:()=>void;paused?:boolean;secondary?:boolean;
  branch?:{open:boolean;containsSelection:boolean;toggle:()=>void};conflict?:boolean;
  entry:Entry;branches:boolean[];selected:boolean;choose:()=>void;hover:Props["hover"];actions:Action[];parent?:Action;
}){
  const {name,source,qty,risk,row}=entry;
  const del=actions.find(a=>a.danger);
  const open=(show:boolean)=>{if(show){hover();if(!selected)choose();}};
  const flow=useWork();
  const menuClass="arc-workbench-theme eng-theme asm-menu";
  return <ContextMenu.Root onOpenChange={open}>
    <ContextMenu.Trigger className="asm-row" data-selected={selected||undefined} data-risk={!!risk||undefined}
      data-peer={secondary||undefined} data-paused={paused||undefined} data-child={!!parent||undefined} onMouseEnter={()=>hover(entry.id)} onMouseLeave={()=>hover()}>
      {branch&&<button type="button" className="asm-disclosure" aria-expanded={branch.open}
        aria-label={(branch.open?"收起":"展开")+name+"的配件"} title={branch.open?"收起配件":"展开配件"}
        style={{insetInlineStart:`calc(var(--asm-gap) + ${branches.length*14}px - 3px)`}}
        data-contains={branch.containsSelection||undefined} onClick={branch.toggle}>
        <ChevronRight aria-hidden="true"/>
      </button>}
      <button type="button" className="asm-pick" aria-pressed={selected}
        aria-keyshortcuts={del?"Delete Shift+F10":"Shift+F10"}
        title={[name,row?.specification,parent?.label,row&&localRoof(row)?"仅本柜试装":"",risk].filter(Boolean).join(" · ")}
        onClick={()=>{if(branch&&!branch.open)branch.toggle();choose();}}
        onDoubleClick={actions.find(a=>a.label==="定位")?.run}
        onKeyDown={e=>{
          if(e.key!=="ContextMenu"&&!(e.key==="F10"&&e.shiftKey))return;
          e.preventDefault();
          const rect=e.currentTarget.getBoundingClientRect();
          e.currentTarget.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,button:2,
            clientX:rect.left+rect.width/2,clientY:rect.bottom}));
        }}>
        <span style={{paddingInlineStart:branches.length*14+20}}>
          {branches.length>0&&<i className="asm-branches" aria-hidden="true">
            {branches.map((more,i)=><i key={i} data-more={more||undefined}/>)}
          </i>}
          <b>{name}</b>{review?<small className={conflict?"asm-conflict":undefined} onClick={e=>{e.stopPropagation();review();}} title="定位干涉">干涉</small>:paused?<small>已停用</small>:risk&&<small onClick={e=>{if(flow){e.stopPropagation();choose();flow.show();}}} title={risk}>待核对</small>}</span><span>{source}</span><span>{qty}</span>
      </button>
      <div className="asm-row-tools">
        {del?<button type="button" className="asm-delete" aria-label={"删除"+name} title={"从本柜删除"+name}
          onClick={()=>{if(!selected)choose();del.run();}}>删除</button>:parent&&
          <button type="button" className="asm-parent" aria-label={parent.label} title={parent.label}
            onClick={parent.run}>主件</button>}
        <Menu.Root onOpenChange={open} modal={false}>
          <Menu.Trigger className="asm-more" aria-label={name+"更多操作"} title="更多操作">···</Menu.Trigger>
          <Menu.Portal>
            <Menu.Content className={menuClass} aria-label={name+"更多操作"} sideOffset={3} align="end" collisionPadding={10} loop
              onEscapeKeyDown={e=>e.stopPropagation()}>
              {actions.map(a=><Menu.Item key={a.label} data-danger={a.danger} onSelect={a.run}>{a.label}</Menu.Item>)}
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
      </div>
    </ContextMenu.Trigger>
    <ContextMenu.Portal>
      <ContextMenu.Positioner className="asm-menu-anchor" sideOffset={3} collisionPadding={8}>
        <ContextMenu.Popup className={menuClass} aria-label={name+"操作"}
          onKeyDown={e=>{if(e.key==="Escape")e.stopPropagation();}}>
          {actions.map(a=><ContextMenu.Item key={a.label} data-danger={a.danger} onClick={a.run}>{a.label}</ContextMenu.Item>)}
        </ContextMenu.Popup>
      </ContextMenu.Positioner>
    </ContextMenu.Portal>
  </ContextMenu.Root>;
}

function ventStatus(sheet:Sheet,index:number,v:Vent){
  const plan=sheet.structurePlan?.panels;
  // The panel planner appends one group per vent after the drawing-lock groups.
  const group=plan?.groups[plan.groups.length-plan.config.vents.length+index];
  const fresh=group?.ids.length??0,reused=group?.reused?.length??0;
  const pending=group&&plan?.pending.includes(group.name);
  const paused=v.cut&&(!fresh&&!reused||!!plan?.issues.length);
  const risk=group?.issue||(pending?"通风孔组待技术核对":paused?"孔组暂缓，请核对门板与通风设置":undefined);
  const holes=!v.cut?"已关":paused?"暂缓开孔":fresh?"自动 "+fresh+" 孔":"";
  const counts=[holes,v.cut&&reused?"复用 "+reused+" 孔":""].filter(Boolean).join(" · ");
  const review=!v.cut?"仅试装":paused||group?.issue?"暂缓开孔":
    pending?"待技术核对":plan?.check&&plan.check===plan.config.approved?"已核对":"未核对";
  return {group,risk,counts,review};
}
function VentFields({v,index,sheet}:{v:Vent;index:number;sheet:Sheet}){
  const spec=getSpec({model:sheet.spec.model,dimensions:sheet.spec,doorHinge:sheet.spec.hinge});
  const shape=span(spec,v.face),model=drawings.vents[v.model];
  const {group,counts,review}=ventStatus(sheet,index,v),marked=isCabinetFilter(v);
  const across=v.face.startsWith("door")?"距铰链边":v.face==="back"?(mirrored(spec)?"距右边":"距左边"):"距背板";
  const top=marked&&v.filterRow==="top",z=group?.at[1]??shape.height*v.z/100;
  const position=(n:number)=>marked?Math.round(n*1000)/1000:mm(n);
  return <>
    <div className="asm-pair"><span>安装面</span><span>{faceName(spec,v.face)}{marked&&(v.filterRow==="top"?" · 上排":" · 下排")}</span></div>
    {v.kit!=="fan"&&<div className="asm-pair"><span>滤网型号</span><span>{model.name}{marked&&" · 外侧示意"}</span></div>}
    {v.kit!=="filter"&&<div className="asm-pair"><span>风机型号</span><span>{model.fan}{marked&&" · 内侧示意"}</span></div>}
    <div className="asm-pair"><span>{across}</span><span>{position(group?.at[0]??shape.width*v.x/100)} mm</span></div>
    <div className="asm-pair"><span>{top?"中心距顶":"中心距底"}</span><span>{position(top?shape.height-z:z)} mm</span></div>
    <div className="asm-pair"><span>开孔情况</span><span>{counts}</span></div>
    {marked&&v.cut&&<div className="asm-pair"><span>方孔</span><span>{model.size} × {model.size} mm</span></div>}
    {marked&&v.cut&&<div className="asm-pair"><span>固定孔距</span><span>{model.pitch} × {model.pitch} mm</span></div>}
    {marked&&v.cut&&<div className="asm-pair"><span>孔组核对</span><span>Ø{v.bore} mm · {review}</span></div>}
    {marked&&<div className="asm-pair"><span>调整位置</span><span>左侧「围板」</span></div>}
  </>;
}

const doorLock = (row: BomRow) => isLock(row.code) || trialCode(row.code);

function describeEntry(row:BomRow,p:Props):Entry {
  const {mounts,editor,sheet}=p;
  const parts=mounts.filter(m=>m.material.id===row.id);
  const explicit=editor.draft?.parts.some(m=>m.id===row.id);
  const lock=doorLock(row),rod=parts[0]?.direction;
  const windows=parts[0]?.outfit?.kind==="cover"?sheet.fixingPlan?.settings.outfit?.windows:undefined;
  const linked=windows?.filter(q=>q.automatic).length??parts.filter(m=>m.interior?.linked).length;
  const related=!!(linked&&linked===row.perUnit||automaticChild(row)||rod);
  const custom=!!(explicit||rowEdit(sheet,row)||lock&&lockMode(sheet)!=="stock");
  const source=localRoof(row)?"仅本柜":related?"联动":linked?"混合":explicit?"选配":custom?(row.source==="改量"&&!lock?"改量":row.source==="替换"?"已更换":"手动"):
    row.standard?"标配":row.source;
  const name=aeMountedPartName(row,rod);
  return {id:row.id,name,source,qty:String(row.perUnit),row,parts,related,lock,custom,
    risk:p.issue(row.id),target:parts[0]?.id??"row/"+row.id};
}

export function AssemblyList(p:Props){
  const [reviewId,openRule]=useState("");
  const {editor,sheet,records,mounts,active,group,select,hover,mode,modeTo,locate,foam,adjust,linked,disabled,panels}=p;
  const [action,ask]=useState<Operation>();
  const [expanded,expand]=useState(false);
  const table=useRef<HTMLDivElement>(null);
  const pending=useRef<{sheet:Sheet;name:string}|undefined>(undefined);
  const [deleted,notify]=useState("");
  // Show Undo only after the preview containing the change has replaced the previous sheet.
  useEffect(()=>{
    const removal=pending.current;
    if(removal&&sheet===removal.sheet)return;
    pending.current=undefined;
    notify(removal?.name??"");
    if(!removal)return;
    const timer=window.setTimeout(()=>notify(""),6500);
    return ()=>window.clearTimeout(timer);
  },[sheet]);
  const d=editor.draft,roots=rootsOf(sheet);
  const removed=d?removals(sheet,d):[];
  const loops=sheet.spec.model==="AE-202"?2:1;
  const rowLock=roots.find(doorLock),chosenLock=lockMode(sheet);
  const mayEdit=!!d&&!!sheet.structurePlan;
  const scope=d?.model==="AE-101"?d.model+":"+d.doorHinge:d?.model==="AE-202"?d.model:"";
  const options=useReplacementChoices(records,scope);
  const showLock=!!sheet.structurePlan&&!rowLock;
  const diagram=showLock&&chosenLock!=="none"&&chosenLock!=="stock";
  const summary=editor.notice;
  const firstIssue=sheet.warnings?.[0]||sheet.hingePlan?.issue;
  const panelConfig=sheet.structurePlan?.panels?.config;
  const missingBrace=panelConfig?.braceDisabled;
  const braceWarning=missingBrace&&braceFitError(panelConfig.braceVariant,sheet.spec.height,panelConfig.brace.end);
  const missingLock=!rowLock&&(chosenLock!=="stock"||sheet.assemblyChanges?.some(e=>e.slot==="group:门锁"));

  const entries=roots.map(r=>describeEntry(r,p));
  const rods=entries.filter(v=>!v.lock&&(v.parts[0]?.direction||v.row?.lockFollower));
  if(diagram)entries.unshift({id:"diagram",target:"diagram",name:lockLabel(sheet),source:"试装",qty:"1",lock:true,
    risk:sheet.structurePlan?.panels?.pending.length?"图纸孔组待核对":undefined,parts:[]});
  const vents=sheet.structurePlan?.panels?.config.vents??[];
  vents.forEach((vent,i)=>{
    const id="panel/v"+i,model=drawings.vents[vent.model];
    const marked=isCabinetFilter(vent);
    const label=marked?model.name+" 滤网 + "+model.fan+" 风机":
      vent.kit==="fan"?model.fan+" 风机":model.name+(vent.kit==="pair"?" 风机滤网":" 滤网");
    const suffix=marked?" · "+(physical(p.spec,vent.face)==="left"?"左":"右")+(vent.filterRow==="top"?"上":"下"):
      vents.length>1?" · "+(i+1):"";
    const {risk}=ventStatus(sheet,i,vent);
    entries.push({id,target:id,name:label+suffix,source:marked?"示意":"试装",qty:"1 组",risk,
      parts:[],vent,ventIndex:i});
  });
  const bottom=sheet.structurePlan?.entry;
  if(bottom?.standard)entries.push({id:"entry",target:"entry",name:bottom.rule?.direction==="outside"?bottom.rule.name:"凸台底盖板 "+bottom.standard.no+" 号",
    source:"自选",qty:bottom.plates.length+" 块",risk:bottom.issues[0],parts:[]});
  const seal=sheet.linkage?.settings.foamRule,usage=sheet.linkage?.foam;
  const meeting=loops===2&&usage?.strip!=null?seal?.meeting:undefined;
  if(foam)entries.push({id:"foam",target:"foam",name:seal?.name??"发泡条 R"+sheet.linkage?.settings.radius,
    source:sheet.linkage?.foam?.manual?"自选":"随门",
    qty:meeting?.leftOpen?"2 条":meeting?.rightOpen?"1 圈 + 1 条":loops+" 圈",risk:foam.issue,parts:[]});
  if(foam&&meeting)entries.push({id:"foam-lap",target:"foam-lap",name:"左门搭边纵条",source:"联动",qty:"1 条",parts:[]});
  const fit=p.fit;
  const control=sheet.structurePlan?.controls?.config;
  const controls=new Set<string>();
  const positions=stayPositions(loops===2);
  const selectedStays=stayIds(control?.leaves);
  const stayLeaves=control?.leaves??d?.fixingSettings?.structure?.controls?.leaves??sheet.structurePlan?.config.controls?.leaves;
  const removedStays=stayLeaves?.some(l=>l.stopTop!=null||l.stopBottom!=null)?
    positions.filter(pos=>!selectedStays.includes(pos.id)):[];
  control?.leaves.forEach((leaf,i)=>{
    if(leaf.stopR1)for(const pos of positions)if(pos.index===i&&selectedStays.includes(pos.id))controls.add(pos.id);
    if(leaf.stop&&!leaf.stopR1)controls.add("control/stop/"+i);
    for(const kind of ["sensor","lift"] as const)if(leaf[kind])controls.add("control/"+kind+"/"+i);
  });
  if(control?.light.enabled)controls.add("control/light/0");
  for(const id of controls){
    const [,device,index]=id.split("/");
    const lifter=device==="lift"&&control?.leaves[+index]?.liftR1?sheet.liftRule:undefined;
    const stay=device==="stop"&&control?.leaves[+index]?.stopR1?sheet.stayRule:undefined;
    const guide=stay&&sheet.structurePlan?.controls?.innerGuide;
    const position=stay&&positions.find(pos=>pos.id===id);
    const label=lifter?.name??guide?.link??stay?.name??({sensor:"行程开关",stop:"门限位器",lift:"门提升器",light:"照明灯"} as Record<string,string>)[device];
    const role=device==="stop"?"stay":device==="light"?"lamp":device;
    const item=sheet.rows.find(r=>!r.depth&&r.assemblyRole===role);
    const source=item?(item.standard?"标配":"选配"):lifter||stay?"手动":"试装";
    if(label)entries.push({id,target:id,name:position?position.label+" · "+label:label+(control?.leaves.length===2&&device!=="light"?index==="0"?" · 右":" · 左":""),source,qty:item?"1 "+item.unit:lifter?"1 件":stay?"1 套":"1",parts:[]});
    const bracket=device==="sensor"&&(control?.leaves[+index]?.fit??"jp")==="jp";
    const holder=device==="light"&&!sheet.structurePlan?.controls?.support?.reuse?control?.light.mount:undefined;
    const support=bracket?"行程开关支架":holder==="strip"?"灯具安装条":holder==="weld"?"灯支架":"";
    if(support)entries.push({id:"support/"+id,target:id,name:support,source:"联动",qty:"1 件",parts:[],related:true});
    if(lifter?.hardware){
      const kit=lifter.hardware;
      for(const k of ["stud","sleeve","nut"] as const){
        const target="lift-kit/"+index+"/"+k;
        entries.push({id:target,target,name:kit[k].replace(/^门提升器\s*/,""),source:"联动",qty:kit.count+" 件",parts:[],related:true});
      }
    }
    if(guide&&position){
      const key=position.end==="bottom"?"stay-guide/bottom":"stay-guide";
      entries.push({id:key,target:key,name:position.label+" · "+guide.name,source:"联动",qty:"1 件",parts:[],related:true,risk:"试装定位待核"});
    }
  }
  for(const structure of p.structure){
    const {id,name,source,count,unit}=structure;
    entries.push({id,name,source,qty:count+" "+unit,target:id,parts:[],structure});
  }
  for(const m of mounts)if(m.guide){
    const guide=m.guide;
    entries.push({id:guide.id,target:guide.id,guide,name:(m.direction===1?"上":"下")+"锁杆导向块",
      source:"联动",qty:"1 件",parts:[],related:true});
  }
  for(const item of entries)Object.assign(item,assemblyCaption(item.id,item.name,item.qty,sheet));
  const tree=assemblyTree(entries,sheet.fixingPlan);
  const {parents}=tree;
  // Add read-only disclosures to the outline only. Actions and positioning
  // continue to resolve against the original physical parent.
  const outline=new Map(parents),children=new Map(tree.children);
  const kits=new Set<Entry>();
  const sections=new Set<Entry>();
  const groupRoots:Entry[]=[];
  for(const {entry:item} of tree.ordered){
    const owner=parents.get(item);
    // Panel ownership stays physical. Sales options remain visible when the panel group is collapsed.
    const section=assemblySection(item);
    if(!owner)groupRoots.push(item);
    else if(assemblySection(owner)==="structure"&&(section==="standard"||section==="optional")){
      groupRoots.push(item);
      const peers=children.get(owner)?.filter(child=>child!==item);
      if(peers?.length)children.set(owner,peers);else children.delete(owner);
    }
  }
  const ordered:typeof tree.ordered=[];
  const equipment=sheet.fixingPlan?.innerDoor?.kits;
  const member=(e:Entry)=>{
    if(e.row)return e.row;
    const kit=equipment?.find(k=>k.kind&&e.structure?.id==="structure/inner-panel/"+k.kind);
    return kit?.code?{id:e.id,code:kit.code,perUnit:kit.perUnit,unit:kit.unit}:undefined;
  };
  function append(e:Entry,branches:boolean[]){
    ordered.push({entry:e,branches});
    const members=children.get(e);
    if(!members)return;
    const groups=kitRows(members,member,()=>e.id,(a,b)=>a.row&&b.row?equalUsage(a.row,b.row):
      !a.row&&!b.row&&a.qty===b.qty&&Number.isInteger(a.structure?.count)&&!!a.structure?.count);
    groups.forEach(({row,pair},i)=>{
      const path=[...branches,i<groups.length-1];
      if(!pair){append(row,path);return;}
      const head:Entry={id:"kit/"+pair.key,name:pair.kit.name,target:"",parts:[],
        source:row.source,qty:member(row)!.perUnit+" 套",risk:pair.parts.find(v=>v.risk)?.risk};
      ordered.push({entry:head,branches:path});
      kits.add(head);outline.set(head,e);children.set(head,pair.parts);
      pair.parts.forEach((part,n)=>{outline.set(part,head);append(part,[...path,!n]);});
    });
  }
  for(const [key,name] of materialSections){
    const group=groupRoots.filter(item=>assemblySection(item)===key);
    if(!group.length)continue;
    const header:Entry={id:"section/"+key,name,target:"",parts:[],source:"",qty:String(group.length)};
    ordered.push({entry:header,branches:[]});
    children.set(header,group);
    sections.add(header);
    group.forEach((child,i)=>{outline.set(child,header);append(child,[i<group.length-1]);});
  }
  const entry=entries.find(e=>e.target===active||e.id==="foam"&&(active==="foam-left"||active==="foam-right")||e.structure?.id===structureGroup(active)||e.parts.some(m=>m.id===active));
  const {openBranches,setOpenBranches,lastReveal,pickRequest,locateRequest}=p.branches;
  const hits=new Map<Entry,typeof fit.pending[number]>();
  const conflicts=new Map<Entry,typeof fit.pending[number]>();
  for(const e of entries){
    const ids=e.parts.length?e.parts.map(m=>m.id):[e.target];
    for(const q of fit.pending){
      if(!ids.some(id=>q.fit.a===id||q.fit.b===id))continue;
      if(!hits.has(e))hits.set(e,q);
      if(blocks(q)){conflicts.set(e,q);break;}
    }
  }
  const [search,setSearch]=useState<string|null>(null);
  const query=search?.trim().toLowerCase()??"";
  const matched=new Set<Entry>();
  const opened=new Set(openBranches);
  if(query)for(const {entry:item} of ordered){
    if(sections.has(item))continue;
    const code=member(item)?.code??"";
    if(![item.name,item.row?.name,item.row?.specification,code,kitWords(code)].join(" ").toLowerCase().includes(query))continue;
    matched.add(item);
    for(let owner=outline.get(item);owner;owner=outline.get(owner)){
      matched.add(owner);
      opened.add(owner.id);
    }
  }
  const filtered=query?ordered.filter(item=>matched.has(item.entry)):ordered;
  const {visible,path,hiddenIssues}=branchView(filtered,outline,opened,entry,conflicts);
  const branchIds=Array.from(children.keys(),e=>e.id);
  const canExpand=branchIds.some(id=>!openBranches.has(id));
  const canFold=branchIds.some(id=>openBranches.has(id));
  function toggleBranch(id:string){
    const next=new Set(openBranches);
    if(next.has(id))next.delete(id);else next.add(id);
    setOpenBranches(next);
  }
  // Reveal on an explicit pick, including another pick of the same mesh. A
  // manual collapse or a camera change must not immediately undo itself.
  const revealKey=JSON.stringify([active,entry?.id,pickRequest,locateRequest,path]);
  useLayoutEffect(()=>{
    if(lastReveal.current===revealKey)return;
    lastReveal.current=revealKey;
    if(entry&&query&&!matched.has(entry))setSearch("");
    if(path.some(id=>!openBranches.has(id)))setOpenBranches(new Set([...openBranches,...path]));
  },[revealKey,lastReveal]);
  const liftLeaf=entry?.target.startsWith("control/lift/")?control?.leaves[+entry.target.split("/")[2]]:undefined;
  const lift=liftLeaf?.liftR1?sheet.liftRule:undefined;
  const detail=entry?.structure;
  const current=entry?.parts.find(m=>m.id===active);
  const row=entry?.row;
  const innerPlan=sheet.fixingPlan?.innerDoor;
  const innerPart=innerPlan?.parts.find(v=>v.item===row?.id);
  const postRule=innerPlan?.postRule;
  const innerRisk=innerPlan?.issues[0]||sheet.structurePlan?.controls?.sequence?.issue;
  const rule=row&&!entry?.custom&&row.standard&&row.rule?.groups?.length?describeRule(row.rule,records):"";

  const selectionVisible=!!entry&&visible.some(row=>row.entry===entry);
  // Scroll only the list, never the page or the property form. A click on an already visible row stays put.
  useLayoutEffect(()=>{
    const parent=table.current,el=parent?.querySelector<HTMLElement>(".asm-row[data-selected]");
    if(!parent||!el)return;
    const reveal=()=>{
      const r=el.getBoundingClientRect(),limit=parent.getBoundingClientRect();
      if(r.top<limit.top)parent.scrollTop+=r.top-limit.top;
      else if(r.bottom>limit.bottom)parent.scrollTop+=r.bottom-limit.bottom;
    };
    reveal();
    const observer=new ResizeObserver(reveal);
    observer.observe(parent);
    return ()=>observer.disconnect();
  },[entry?.id,active,pickRequest,locateRequest,selectionVisible]);

  const tools:Action[]=[
    {label:"定位",run:locate},
    {label:mode==="through"?"还原":"透视",run:()=>modeTo(mode==="through"?"normal":"through")},
    {label:mode==="solo"?"还原":"隔离",run:()=>modeTo(mode==="solo"?"normal":"solo")}
  ];
  function viewActions(e:Entry){
    if(e.id.startsWith("stay-guide"))return tools;
    return fit.active||e.structure||e.target.startsWith("lift-kit/")||e.target.startsWith("control/")||e.parts.length||e.vent||e.id==="diagram"||e.id==="foam-lap"||e.id==="foam"&&!e.risk?tools:[];
  }
  function editActions(e:Entry):Action[]{
    const result:Action[]=[];
    const add=(label:string,run:()=>void,danger?:boolean)=>result.push({label,run,danger});
    const removal=mayEdit&&d?detach(sheet,d,e.id,e.source,e.row):undefined;
    if(removal)add("删除",()=>ask({type:"detach",name:e.name,...removal}),true);
    if(e.id===tubeId&&sheet.hingePlan?.joint&&mayEdit){
      add("调整管长",()=>editor.replace(tubeId));
      if(sheet.hingePlan.joint.manual)add("恢复标配",()=>editor.replace(tubeId,true));
    }
    if(e.id===stripId&&mayEdit)add("调整安装条",()=>editor.replace(stripId));
    if((e.id===plateId||e.id===braceId)&&mayEdit){
      add("调整参数",()=>editor.replace(e.id));
      if(e.source==="自选")add("恢复标配",()=>editor.replace(e.id,true));
    }
    if(e.target.startsWith("control/lift/")&&control?.leaves[+e.target.split("/")[2]]?.liftR1){
      if(mayEdit&&control.leaves.length===2)add("调整门扇",()=>fit.edit(e.target));
      if(mayEdit)add("删除",()=>ask({type:"lifter",index:+e.target.split("/")[2],name:e.name}),true);
    }else if(e.target.startsWith("control/stop/")&&control?.leaves[+e.target.split("/")[2]]?.stopR1){
      const pos=positions.find(p=>p.id===e.id);
      if(mayEdit&&pos)add("删除",()=>ask({type:"stay",index:pos.index,end:pos.end,name:e.name}),true);
    }else if(e.target.startsWith("control/"))add(mayEdit?"调整位置":"查看设置",()=>fit.edit(e.target));
    if(e.lock&&mayEdit)add("更换锁型",()=>ask({type:"lock"}));
    if(e.ventIndex!=null){
      if(!e.vent||!isCabinetFilter(e.vent))add(mayEdit?"更换与定位":"查看通风件",panels);
      if(mayEdit)add("删除",()=>ask({type:"vent",index:e.ventIndex!,name:e.name}),true);
    }
    if(e.id==="foam"&&mayEdit){
      if(seal)add(e.source==="自选"?"恢复标配":"手动选配",()=>editor.replace("foam",e.source==="自选"));
      add("删除",()=>ask({type:"foam"}),true);
    }
    if(e.id==="diagram"){
      if(mayEdit)add("删除",()=>ask({type:"noLock"}),true);
      add(mayEdit?"调整位置":"查看",panels);
      if(mayEdit)add("恢复标配",()=>ask({type:"stock"}));
    }
    const r=e.row;
    if(!d||!r)return result;
    const explicit=d.parts.find(p=>p.id===r.id);
    if(rails[r.code]&&mayEdit){
      if(explicit)add("调整扩展轨",()=>editor.replace(r.id));
      const key=specPin(r.id),pins=d.positionPins??[],locked=pins.includes(key);
      add(locked?"解除规格锁定":"锁定规格",()=>editor.apply({positionPins:locked?pins.filter(p=>p!==key):[...pins,key]}));
    }
    const edited=rowEdit(sheet,r);
    const available=r.group&&!e.lock&&!e.related&&!explicit?options.filter(m=>m.id!==r.id&&m.standard?.rules.some(rule=>
      rule.group===r.group&&(rule.target===sheet.spec.model||rule.target==="AE")&&(!rule.variant||rule.variant===sheet.spec.material))&&
      !roots.some(a=>a.id===m.id)):[];
    if(!e.lock&&!e.related){
      if(explicit)add("更换",()=>editor.replace(r.id));
      else if(available.length)add("更换",()=>ask({type:"replace",row:r,alternatives:available}));
      if(!rails[r.code]&&(mayEdit||explicit)&&!explicit?.cabinetMount&&!e.parts.some(m=>m.outfit?.windows||m.outfit?.kind==="cover"&&sheet.fixingPlan?.settings.outfit?.windows)&&r.code!==sheet.fixingPlan?.liftingRule?.code&&r.code!==sheet.fixingPlan?.wallRule?.code)add("修改数量",()=>ask({type:"quantity",row:r}));
    }
    if(e.related&&rowLock&&e.parts[0]?.direction&&mayEdit)add("随大锁更换",()=>ask({type:"lock"}));
    if(mayEdit&&e.lock&&e.custom)add("恢复标配",()=>ask({type:"stock"}));
    if(mayEdit&&!e.lock&&!e.related&&edited)add("恢复标配",()=>ask({type:"restore",entry:edited}));
    if(!removal&&!e.related&&(mayEdit||explicit))add("删除",()=>ask({type:"remove",row:r}),true);
    return result;
  }

  const edits=entry?editActions(entry).filter(a=>a.label!=="更换锁型"):[];
  const variants=mayEdit&&(entry?.lock||action?.type==="lock")?lockOptions(sheet,options):[];
  const parent=entry&&parents.get(entry);
  const remove=!p.positioning&&edits.find(e=>e.danger);
  useEffect(()=>{
    if(!remove||disabled||action||!selectionVisible||fit.active)return;
    const keydown=(e:KeyboardEvent)=>{
      if(e.key!=="Delete"||e.defaultPrevented||e.repeat||e.isComposing||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||
        document.querySelector('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]'))return;
      const target=e.target;
      if(!(target instanceof Element)||target.closest('input,textarea,select,[role="spinbutton"],[role="combobox"],[contenteditable],.asm-disclosure,.asm-branch-actions'))return;
      if(target!==document.body&&!table.current?.closest(".auto-shell")?.contains(target))return;
      const line=target.closest(".asm-row");
      if(line&&!line.hasAttribute("data-selected"))return;
      e.preventDefault();remove.run();
    };
    window.addEventListener("keydown",keydown);
    return ()=>window.removeEventListener("keydown",keydown);
  },[remove,disabled,action,selectionVisible,fit.active]);
  if(adjust&&current&&d&&!current.interior?.linked)edits.unshift({label:"调整位置",run:()=>adjust(current)});
  const showRule=rule||row?.standard||entry?.lock&&entry.custom||linked&&entry?.custom;
  const rodsForLock=entry?.lock?rods.filter(r=>parents.get(r)===entry&&r.parts[0]?.rod):[];
  const multi=!!(current&&group&&entry&&entry.parts.length>1);
  const at=entry?.id==="foam"?(seal?undefined:mm(foam!.length)+" mm / 扇"):current?.rod?
    (current.direction===1?"上杆":"下杆")+" · "+(current.rod.length==null?"待核对":current.rod.length+" mm"):
    multi?(current.hardware==="hinge"&&loops===2?"每扇 "+entry.parts.length/2+" 个":
    "共 "+entry.parts.length+" 处"):current?assemblySide(current):entry?.id==="diagram"?"图纸试装":row?.specification;
  const list=<>
    {reviewId&&<MountReviewLibrary open start={{id:reviewId,scope:sheet.spec.model==="AE-101"?"AE-101:"+sheet.spec.hinge:sheet.spec.model,
      dims:{width:sheet.spec.width,height:sheet.spec.height,depth:sheet.spec.depth}}}
      close={()=>{openRule("");editor.refreshMounts?.();}}/>}
    <div className="asm-title"><strong>装配清单</strong>
      <div className="asm-count"><div className="asm-totals" role="status">{p.total}{vents.length>0&&<span>通风 {vents.length} 组</span>}</div>
        {branchIds.length>0&&<div className="asm-branch-actions">
          <button type="button" title="搜索装配清单" aria-label="搜索装配清单" aria-expanded={search!==null}
            onClick={()=>setSearch(search===null?"":null)}><Search size={14}/></button>
          <button type="button" disabled={!!query||!canExpand||disabled} onClick={()=>setOpenBranches(new Set(branchIds))}>全部展开</button>
          <button type="button" disabled={!!query||!canFold||disabled} onClick={()=>setOpenBranches(new Set())}>全部收起</button>
        </div>}
      </div>
      {p.explosion}
      {p.links&&<ConfigMenu>{d&&fit.mode&&<div className="fr-switch"><span>装配与开孔检查</span>
        <SegmentedControl label="装配检查模式" fullWidth value={fit.mode} onValueChange={v=>fit.changeMode?.(v as NonNullable<typeof fit.mode>)}
          options={[{value:"free",label:"自由设计"},{value:"smart",label:"智能检查"},{value:"release",label:"加工复核"}]}/></div>}{p.links}</ConfigMenu>}
    </div>
    {search!==null&&<input type="search" autoFocus className="asm-search" aria-label="搜索物料" placeholder="名称、规格或物料编码"
      value={search} onChange={event=>setSearch(event.target.value)}
      onKeyDown={event=>{if(event.key==="Escape"&&!event.nativeEvent.isComposing){event.stopPropagation();setSearch(null);}}}/>}
    {fit.top}
    <div className="asm-columns" onClick={()=>select("")}><span>名称</span><span>来源</span><span>数量</span><span>操作</span></div>
    <div className="asm-scroll" ref={table} inert={disabled} onClick={e=>{if(e.target===e.currentTarget)select("");}}>
      <MountUpdates sheet={sheet} editor={editor} records={records}/>
      {summary&&<div className="asm-summary" role="status">
        <div><b>规格已更新</b>{editor.undo&&<button type="button" onClick={editor.undo}>撤销</button>}
          <button type="button" onClick={editor.dismiss}>收起</button></div>
        {summary.slice(0,expanded?undefined:3).map((v,i)=><small key={i}>{v}</small>)}
        {summary.length>3&&<button type="button" onClick={()=>expand(!expanded)}>{expanded?"收起明细":"全部 "+summary.length+" 项"}</button>}
      </div>}
      {firstIssue&&!fit.choices.some(q=>q.title.endsWith(firstIssue.split(" · ").at(-1)!)||firstIssue.includes("与其他资料盒重叠")&&q.title.includes("资料盒")&&q.title.endsWith("重叠"))&&<div className="asm-risk" role="alert">{firstIssue}</div>}
      {p.notices}
      {query&&!visible.length&&<div role="status" className="asm-summary">没有匹配的物料</div>}
      {showLock&&!diagram&&<div className="asm-no-lock"><span>本柜未装锁</span>
        {mayEdit&&<button type="button" onClick={()=>ask({type:"lock"})}>选择门锁</button>}</div>}
      {visible.map(({entry:e,branches})=>{
        if(sections.has(e)){
          const count=children.get(e)?.filter(child=>!query||matched.has(child)).length;
          return <button type="button" className="asm-section" key={e.id} disabled={!!query}
            aria-expanded={opened.has(e.id)} onClick={()=>toggleBranch(e.id)}>
            <ChevronRight aria-hidden="true" size={14}/>{e.name}<small>{count}</small>{hiddenIssues.has(e)&&<small>干涉</small>}
          </button>;
        }
        if(kits.has(e)){
          const open=opened.has(e.id),hit=hiddenIssues.get(e);
          return <div key={e.id} className="asm-row" data-child data-risk={!!e.risk||!!hit||undefined}>
            <button className="asm-pick" type="button" aria-expanded={open} onClick={()=>toggleBranch(e.id)}
              title={children.get(e)?.map(m=>member(m)?.code).join(" / ")}>
              <span style={{paddingInlineStart:branches.length*14}}>
                <i className="asm-branches" aria-hidden="true">{branches.map((more,i)=><i key={i} data-more={more||undefined}/>)}</i>
                <ChevronRight size={13} style={{transform:open?"rotate(90deg)":undefined}}/>
                <b>{e.name}</b>{hit?<small>干涉</small>:e.risk&&<small>待核对</small>}
              </span><span>{e.source}</span><span>{e.qty}</span>
            </button>
          </div>;
        }
        const selected=e===entry;
        const actions=[...viewActions(e),...editActions(e)];
        const material=e.row?.id??e.parts[0]?.material.id;
        if(material)actions.push({label:"核对装配规则",run:()=>openRule(material)});
        if(selected&&adjust&&current&&d&&!current.interior?.linked)actions.push({label:"调整位置",run:()=>adjust(current)});
        const rod=e.lock&&rods.find(r=>parents.get(r)===e);
        if(rod)actions.push({label:"查看锁杆",run:()=>select(rod.target)});
        const master=parents.get(e);
        const parent=master?{label:"查看"+master.name,run:()=>select(master.target,master.parts.length>1)}:undefined;
        if(parent)actions.push(parent);
        if(!actions.length)actions.push({label:"查看属性",run:()=>select(e.target,e.parts.length>1)});
        const ids=e.parts.length?e.parts.map(m=>m.id):[e.target];
        const hit=conflicts.get(e)??hiddenIssues.get(e)??hits.get(e);
        const asleep=ids.find(id=>fit.paused.includes(id));
        if(hit)actions.unshift({label:"定位干涉",run:()=>fit.show(hit)});
        if(e.parts.length||e.vent||e.id==="diagram"||e.target.startsWith("control/"))
          actions.push({label:asleep?"恢复试装":"仅试装停用",run:()=>fit.toggle(asleep??(selected&&current?current.id:e.target))});
        return <Line key={e.id} branches={branches} review={hit?()=>fit.show(hit):undefined} paused={!!asleep} secondary={fit.active&&!selected&&ids.some(fit.related)} entry={e} selected={selected} hover={hover} actions={actions} parent={parent}
          branch={children.has(e)?{open:opened.has(e.id),containsSelection:path.includes(e.id),toggle:()=>toggleBranch(e.id)}:undefined}
          conflict={!!hit&&blocks(hit)}
          choose={()=>select(e.target,e.parts.length>1)}/>;
      })}
      {!entries.length&&<p>当前柜体没有装配件</p>}
      {p.retry}
      {mayEdit&&(removed.length>0||removedStays.length>0||!foam||missingLock||missingBrace)&&<details className="asm-removed">
        <summary>已删除或停用</summary>
        {removedStays.map(({id,index,end,label})=>{
          const name=label+" · 门限位器 2519.000";
          return <div key={id}><span>{name}</span><button type="button" aria-label={"恢复"+name}
            onClick={()=>ask({type:"stay",index,end,name,restore:true})}>恢复</button></div>;
        })}
        {removed.map(a=><div key={a.id}><span>{records.find(r=>r.id===a.id)?.name??a.label}</span>
          <button type="button" onClick={()=>ask({type:"restore",entry:a})}>恢复</button></div>)}
        {missingBrace&&<div><span>弯角件{braceWarning&&" · "+braceWarning}</span>
          {braceWarning?<button type="button" onClick={()=>editor.replace(braceId,true)}>恢复标配</button>:
            <button type="button" onClick={()=>ask({type:"brace"})}>恢复</button>}</div>}
        {!foam&&<div><span>发泡条</span><button type="button" onClick={()=>ask({type:"foam"})}>恢复</button></div>}
        {missingLock&&<div><span>标配门锁</span><button type="button" onClick={()=>ask({type:"stock"})}>恢复</button></div>}
      </details>}
      {(mayEdit||editor.startEdit)&&<div className="asm-bottom">
        {mayEdit&&<button type="button" onClick={()=>ask({type:"reset"})}>恢复整柜标配</button>}
        {editor.startEdit&&<button type="button" onClick={editor.startEdit}>编辑本柜装配</button>}
        {linked&&<small>仅更新本柜</small>}
      </div>}
    </div>
    {deleted&&<div className="asm-deleted" role="status">
      <span>已从本柜删除 {deleted}</span>
      {editor.undo&&<button type="button" disabled={disabled} onClick={()=>{notify("");editor.undo?.();}}>撤销删除</button>}
    </div>}
  </>;
  const views=(entry||fit.active)&&<div className="asm-views">{(entry?viewActions(entry):tools).map((a,i)=>
    <button key={i} type="button" aria-pressed={i?a.label==="还原":undefined} onClick={a.run}>{a.label}</button>
  )}</div>;
  const factsLast=!!entry?.parts.some(m=>m.fix?.wallSeat)||(mayEdit&&row?.code===outfitCodes.base);
  const facts=entry&&!(entry.vent&&isCabinetFilter(entry.vent))&&<AssemblyFacts entry={entry} active={active} sheet={sheet} stock={editor.stock} cabinet={p.cabinet} assets={p.assets} spec={p.spec}/>;
  const fields=entry&&<div key={String(p.positioning)+"-"+entry.id} className="ae-selection-fields">
      {meeting&&entry.id==="foam"&&<SegmentedControl className="asm-members" label="选择密封条位置" fullWidth
        options={[{label:"全部",value:"foam"},{label:meeting.leftOpen?"左三边":"左圈",value:"foam-left"},{label:meeting.rightOpen?"右三边":"右圈",value:"foam-right"}]}
        value={active} onValueChange={id=>select(id)}/>}
      {detail?.id===stripId&&detail.positions&&detail.positions.length>5?
        <select aria-label="选择门安装条位置" value={active} onChange={e=>select(e.target.value)}>
          <option value={stripId}>全部安装条</option>
          {detail.positions.map((title,i)=><option key={i} value={structureSlot(stripId,i)}>{i+1} · {title}</option>)}
        </select>:detail?.positions&&<SegmentedControl className={detail.positions.length===6?"asm-members asm-six-hinges":"asm-members"}
        label={"选择"+detail.name+"位置"} fullWidth
        options={[{label:"全部",value:detail.id},...detail.positions.map((title,i)=>({
          label:detail.labels?.[i]??title,title,value:structureSlot(detail.id,i)}))]}
        value={active} onValueChange={id=>select(id)}/>}
      {detail?.positions?.map((title,i)=>active===structureSlot(detail.id,i)&&
        <div className="asm-pair" key={i}><span>当前选中</span><span>{title}</span></div>)}
      {!factsLast&&facts}
      {/* Keep the size editable even when the current dimensions have no valid mount. */}
      {!current&&row?.code===outfitCodes.base&&d&&mayEdit&&!p.positioning&&d.fixingSettings?.outfit&&
        <BaseSizeFields cabinet={sheet.spec.depth} size={d.fixingSettings.outfit}
          change={v=>{
            editor.apply({fixingSettings:withBaseSize(d.fixingSettings!,v)});
            select(trialId(row.id,0));
          }}/>}
      {innerPart&&innerPlan&&postRule&&<>
        <div className="asm-pair"><span>内门开向</span><span>{innerDirection(innerPlan.config.hand)}</span></div>
        <Millimetres label="立柱距外门外表面" value={postDistance(innerPlan.config,postRule)}
          min={24+postRule.fold+postRule.gap} max={sheet.spec.depth-postRule.postDepth-27.5}
          change={mayEdit&&!disabled&&!p.positioning&&postRule.followOuter&&sheet.fixingPlan?v=>{
            const settings=d?.fixingSettings??sheet.fixingPlan!.settings;
            editor.apply({fixingSettings:{...settings,innerDoor:positionPost(innerPlan.config,v,postRule)}});
          }:undefined}/>
        {innerPart.kind!=="leaf"&&<div className="asm-pair"><span>焊点距柜前</span><span>{innerPart.studs[0]?.[1]} mm</span></div>}
        {innerRisk&&innerRisk!==entry.risk&&<div className="asm-risk" role="status">{innerRisk}</div>}
      </>}
      {detail?.fields.filter(([key])=>!["板厚","单扇尺寸","尺寸"].includes(key)).map(([name,value])=><div className="asm-pair" key={name}><span>{name}</span><span>{value}</span></div>)}
      {entry.id==="entry"&&bottom?.standard&&bottom.rule&&<>
        <div className="asm-pair"><span>盖板</span><span>{bottom.standard.code}</span></div>
        <div className="asm-pair"><span>净开口</span><span>{bottom.standard.opening.slice(0,2).join(" × ")} mm</span></div>
        {"frameGap" in bottom.rule?<><div className="asm-pair"><span>盖板贴合</span><span>底板外侧</span></div>
          <div className="asm-pair"><span>{bottom.frameWindow?"距后翻边内缘":"距底板后沿"}</span><span>{bottom.frameWindow?bottom.rule.frameGap:bottom.rule.rear} mm</span></div>
          <div className="asm-pair"><span>向柜外种焊</span><span>盖板孔 Ø{bottom.rule.bore} mm</span></div></>:<>
        <div className="asm-pair"><span>向柜内成形</span><span>总高 {bottom.rule.formedHeight} mm</span></div>
        <div className="asm-pair"><span>开口距底板后沿</span><span>{bottom.rule.rear} mm</span></div></>}
        <div className="asm-pair"><span>每块固定</span><span>{bottom.standard.offsets.length} × {bottom.rule.thread}</span></div>
        <div className="asm-risk">{bottom.hold}</div>
      </>}
      {entry.guide&&<>
        <div className="asm-pair"><span>固定位置</span><span>门板内侧 · {entry.guide.rule.code}</span></div>
        <div className="asm-pair"><span>距门端 / 中心距锁边</span><span>{entry.guide.rule.end} / {entry.guide.rule.edge} mm</span></div>
        <div className="asm-pair"><span>长 × 宽 × 高</span><span>{entry.guide.rule.length} × {entry.guide.rule.width} × {entry.guide.rule.depth} mm</span></div>
        <div className="asm-pair"><span>冷轧板厚</span><span>{entry.guide.rule.thickness} mm</span></div>
        <div className="asm-pair"><span>孔径 / 孔距</span><span>2 × Ø{entry.guide.rule.bore} / {entry.guide.rule.pitch} mm</span></div>
        {entry.guide.rule.stroke!=null&&<div className="asm-pair"><span>单杆解锁行程</span><span>{entry.guide.rule.stroke} mm</span></div>}
        {entry.guide.rule.fitPending!==false&&<div className="asm-pair"><span>滑块配合</span><span>待核</span></div>}
      </>}
      {entry.risk&&<div className="asm-risk" role="status">{entry.risk}</div>}
      {row&&localRoof(row)&&<div className="asm-pair"><span>装配范围</span><span>仅本柜试装</span></div>}
      {entry.id.startsWith("stay-guide")&&sheet.stayRule&&sheet.structurePlan?.controls?.innerGuide&&<div>
        <div className="asm-pair"><span>距铰链侧</span><span>{sheet.stayRule.side} mm</span></div>
        <div className="asm-pair"><span>座宽 × 深</span><span>{sheet.structurePlan.controls.innerGuide.width} × {sheet.structurePlan.controls.innerGuide.depth} mm</span></div>
        <div className="asm-pair"><span>固定与锁止</span><span>试装待核</span></div>
      </div>}
      {lift&&liftLeaf?<div>
        <div className="asm-pair"><span>物料号</span><span>{lift.code}</span></div>
        <div className="asm-pair"><span>中心距自由边</span><span>{liftLeaf.liftX} mm</span></div>
        <div className="asm-pair"><span>孔排距门底</span><span>{liftLeaf.rise} mm</span></div>
        <div className="asm-pair"><span>距门内面</span><span>{lift.standOff} mm · 试装</span></div>
        <div className="asm-pair"><span>固定板孔位</span><span>{lift.slot?lift.bore+" × "+lift.slot+" 长圆孔":"2 × Ø"+lift.bore} · 孔距 {lift.pitch} mm</span></div>
        <div className="asm-pair"><span>孔排至轮底</span><span>{lift.drop} mm</span></div>
        <div className="asm-pair"><span>{lift.review.join("、")}</span><span>待核</span></div>
      </div>:entry.target.startsWith("control/stop/")&&sheet.stayRule&&sheet.structurePlan?.controls?.config.leaves[+entry.target.split("/")[2]]?.stopR1?<div>
        <div className="asm-pair"><span>{entry.target.endsWith("/bottom")?"下框":"上框"}距铰链侧</span><span>{sheet.stayRule.side} mm</span></div>
        <div className="asm-pair"><span>开门限位</span><span>{sheet.stayRule.angle}°</span></div>
        <div className="asm-pair"><span>长槽 / 止位孔</span><span>{sheet.stayRule.slotWidth} / Ø{sheet.stayRule.detent} mm</span></div>
        <div className="asm-pair"><span>固定孔位、锁止配合</span><span>待核</span></div>
      </div>:entry.target.startsWith("control/")&&<div className="asm-pair"><span>安装设置</span><span>门控与照明</span></div>}
      {entry.vent&&entry.ventIndex!=null&&<VentFields v={entry.vent} index={entry.ventIndex} sheet={sheet}/>}
      {parent&&<div className="asm-pair"><span>{entry.related?"随主件联动":"装配主件"}</span>
        <button type="button" onClick={()=>select(parent.target,parent.parts.length>1)}>{parent.name}</button>
      </div>}
      {entry.lock&&mayEdit&&!p.positioning&&<LockChoice value={lockLabel(sheet)} variants={variants} choose={variant=>ask({type:"lock",variant})}/>}
      {entry.id==="foam"&&seal&&<>
        <div className="asm-pair"><span>外角 / 平滑过渡</span><span>R{seal.outer} / {seal.blend} mm</span></div>
        <div className="asm-pair"><span>直段 / 端部距边</span><span>{seal.inset} / {seal.edge} mm</span></div>
        {meeting?<>{meeting.rightOpen?<div className="asm-pair"><span>{meeting.leftOpen?"两扇横条距中缝门边":"右门横条距锁边"}</span><span>{meeting.rightInset} mm · 直收</span></div>:
          <div className="asm-pair"><span>中缝距边 · 左 / 右</span><span>{seal.inset} / {meeting.rightInset} mm</span></div>}
          <div className="asm-pair"><span>搭边纵条</span><button type="button" onClick={()=>select("foam-lap")}>定位纵条</button></div></>:
          loops===2&&<div className="asm-pair"><span>中缝侧</span><span>R{seal.seam} · 原轨迹</span></div>}
        <div className="asm-pair"><span>装配规则</span><span>V{meeting?.revision??seal.revision} · 试装待核</span></div>
      </>}
      {entry.id==="foam-lap"&&meeting&&<>
        <div className="asm-pair"><span>贴合面</span><span>左门搭边居中 · 朝外</span></div>
        <div className="asm-pair"><span>距柜顶 / 底</span><span>各 {mm(meeting.end)} mm</span></div>
        <div className="asm-pair"><span>端部间距 · 上 / 下</span><span>{usage?.endGaps&&usage.endGaps.join(" / ")+" mm"}</span></div>
        <div className="asm-pair"><span>衔接与压缩</span><span>试装待核</span></div>
      </>}
      {at&&<div className="asm-pair"><span>{entry.id==="foam"?"发泡长度":current?.rod?"锁杆长度":multi?"整组数量":current?"安装位置":"规格"}</span>
        <span>{at}{p.alignLock&&<button type="button" onClick={p.alignLock}>对齐锁边</button>}</span></div>}
      {current&&entry.parts.length>1&&<PositionChooser parts={entry.parts} current={current} group={group} select={select}/>}
      {current?.interior&&rails[current.interior.code]&&sheet.railRule&&!multi&&<>
        <div className="asm-pair"><span>来源</span><span>{current.interior.linked?"照明联动":"手动选配"}</span></div>
        <div className="asm-pair"><span>{["top","bottom"].includes(current.interior.position.face)?"中心距柜左":"中心距柜底"}</span><span>{current.interior.u} mm</span></div>
        <div className="asm-pair"><span>距柜前 / 后</span><span>{sheet.railRule.front} / {sheet.railRule.rear} mm</span></div>
        <div className="asm-risk">{sheet.railRule.pending.join("、")}待核</div>
      </>}
      {current?.profile==="box"&&!p.positioning&&!multi&&<>
        <div className="asm-pair"><span>中心距门左边</span><span>{mm(current.x)} mm</span></div>
        <div className="asm-pair"><span>中心距门底</span><span>{mm(current.y)} mm</span></div>
        {current.fastening&&<div className="asm-pair"><span>固定方式</span>
          <span>{{locate:"仅定位",weld:"种焊",screw:"螺钉固定"}[current.fastening.mode]}</span></div>}
      </>}
      {current?.rod?.stock!=null&&<>
        <div className="asm-pair"><span>原模型长度</span><span>{mm(current.rod.stock)} mm</span></div>
        <div className="asm-pair"><span>供货上限</span><span>{current.rod.supplyLimit==null?"":mm(current.rod.supplyLimit)+" mm"}</span></div>
      </>}
      {p.settings}
      {rodsForLock.length>0&&<details className="asm-basis"><summary>联动锁杆 · {rodsForLock.length} 根</summary>
        {rodsForLock.map(r=><div className="asm-pair" key={r.id}>
          <button type="button" onClick={()=>select(r.target)}>{r.name}</button>
          <span>{r.parts[0].rod!.length==null?"待核对":r.parts[0].rod!.length+" mm"}</span>
        </div>)}
      </details>}
      {factsLast&&facts}
      {row&&!multi&&!entry.lock&&!current?.rod&&<div className="asm-pair"><span>本柜用量</span><span>{row.perUnit} {row.unit}</span></div>}
      {row&&<details className="asm-basis"><summary>{showRule?"物料与标配依据":"物料信息"}</summary>
        <div>{entry.name} · {row.code}</div>
        {current?.site?<div>安装面 · {assemblySide(current)}{row.mountLink?.issue?" · "+row.mountLink.issue:""}</div>:
          row.mountEdition?.placement?.kind==="panel"&&row.mountEdition.placement.host&&<div>
          装于 {hostTitle(row.mountEdition.placement.host)}{row.mountLink?.issue?" · "+row.mountLink.issue:""}
        </div>}
        {row.specification&&<div>{row.specification}</div>}
        {rule&&<div>{rule}</div>}
        {entry.custom&&<div>本柜已手动调整</div>}
      </details>}
  </div>;
  const actions=!p.positioning&&edits.length>0&&<div className="asm-actions" inert={disabled}>{edits.map(a=>
    <button type="button" key={a.label} data-danger={a.danger} onClick={a.run}>{a.label}</button>)}</div>;
  return <div className="asm-list" aria-label="本柜装配清单">
    <InspectorSplit list={p.positioning?<div inert className="ae-paused">{list}</div>:list} name={fit.active?fit.activeName:entry?.name} views={views} fields={fit.active?<>{fit.fields}{p.positioning&&p.settings}</>:fields} actions={fit.active?fit.actions:actions}
      minimized={p.minimized} toggle={p.toggle} clear={()=>select("")}/>
    {action&&d&&<AssemblyActions editor={editor} action={action} sheet={sheet} records={records} variants={variants} select={select}
      restoreLockFocus={()=>{
        const root=table.current?.closest(".asm-list");
        const trigger=action.type==="lock"&&action.variant?".asm-select":".asm-row[data-selected] .asm-more";
        const button=root?.querySelector<HTMLElement>(trigger)??root?.querySelector<HTMLElement>(".asm-no-lock button, .asm-row[data-selected] .asm-pick");
        button?.focus({preventScroll:true});
      }}
      onDeleted={name=>{pending.current={sheet,name};}}
      close={()=>{ask(undefined);hover(undefined);}}/>}
  </div>;
}
