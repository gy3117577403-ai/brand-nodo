import {useEffect,useMemo,useState} from "react";
import {ArrowRight,ArrowUpCircle,ChevronRight,LocateFixed,RotateCcw} from "lucide-react";
import Button from "./arc/button/button";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import Segments from "./arc/segmented-control/segmented-control";
import type {Sheet} from "./bom-data";
import {previewAssembly,type CabinetDraft} from "./engineering-api";
import type {CabinetEditor} from "./assembly-choices";
import type {PriceRecord} from "./price-library-api";
import {planAssembly} from "./assembly-layout";
import {FittingStage} from "./fitting-stage";
import {useAssemblyMeshes} from "./fitting-data";
import {changeText} from "./mount-trial";
import type {Changes} from "./review-pose";
import {errorText} from "./standard-config";
import {activeHoles} from "./hole-policy";
import type {Rule} from "./fitting-layout";
import "./mount-updates.css";

type Props={sheet:Sheet;editor:CabinetEditor;records:PriceRecord[]};
type Offer=NonNullable<Sheet["mountOffers"]>[number];
const describe=(changes:Changes)=>{
  const unique=new Set(Object.values(changes).map(changeText));
  return unique.size===1?Array.from(unique)[0]:Object.entries(changes).map(([i,c])=>Number(i)+1+" 号 "+changeText(c)).join("，")||"原位";
};
const itemKey=(o:Offer)=>o.key.slice(o.key.indexOf("|")+1);
function details(sheet:Sheet,key:string){
  const row=sheet.rows.find(r=>r.id===key&&!r.depth);
  const group=sheet.lockPlan?.find(l=>l.id===key+"/0");
  if(group)return [group.kind+" · 距锁边 "+group.edge+" mm · 距门底 "+group.y+" mm",
    ...sheet.rows.filter(r=>r.rod?.length).map(r=>r.name+" "+r.rod!.length+" mm"),
    group.rule.cut?"联动锁孔 "+group.holes.length+" 处":"锁孔未启用"];
  if(row?.code.startsWith("302090"))return ["铰链轴高 "+sheet.hingePlan?.levels.join(" / ")+" mm"];
  const points=sheet.fixingPlan?.outfit?.parts.find(p=>p.item===key)?.points??
    sheet.fixingPlan?.stations.filter(p=>p.item===key);
  if(points?.length)return [points.length+" 个固定点 · "+points.filter(p=>p.source!=="off").length+" 个关联孔"];
  const box=sheet.structurePlan?.fastening?.boxes.find(p=>p.option.id===key);
  return box?[box.points.length+" 个固定点 · "+(box.option.mode==="locate"?"仅定位":"跟随资料盒")]:[];
}

function Compare({sheet,records,draft,item}:{sheet:Sheet;records:PriceRecord[];draft:CabinetDraft;item:string}){
  const [opened,open]=useState<boolean>(),[focus,zoom]=useState(0);
  const plan=useMemo(()=>planAssembly(sheet,records,draft.parts,false,sheet.structurePlan?.gauge.door,
    sheet.linkage?.settings,undefined,activeHoles(draft),true),[sheet,records,draft]);
  const {assets,errors}=useAssemblyMeshes(plan.mounts);
  const m=plan.mounts.find(m=>m.material.id===item);
  const error=Object.values(errors)[0]||plan.checks.find(c=>c.row.id===item)?.reason;
  const [failed,fail]=useState(false);
  if(failed||error||!m)return <div className="mr-message" role="alert">{error||"未能显示本件，请核对定位。"}</div>;
  if(plan.mounts.some(m=>!assets[m.material.id]))return <div className="mr-message">正在加载模型…</div>;
  const camera=m.outfit?.face==="top"||m.hardware==="ring"?"top":m.hardware==="wall"?"rear":"auto";
  const ids=plan.mounts.filter(p=>p.material.id===item).map(p=>p.id);
  return <div className="mr-scene">
    <FittingStage spec={plan.spec} mounts={plan.mounts} selected={m} assets={assets} automatic
      reviewPose={{moves:{},camera,onError:()=>fail(true)}} select={()=>zoom(t=>t+1)}
      inspection={{ids,through:false,isolate:false,focus,locate:()=>zoom(t=>t+1)}}
      open={opened??!!(m.direction||m.rule.side==="inside"||m.hardware==="hinge"||m.hardware==="tube")}
      setOpen={open} linkage={sheet.linkage?.settings}/>
    <div className="mr-sights"><button type="button" onClick={()=>zoom(t=>t+1)}><LocateFixed/>定位</button></div>
  </div>;
}

function UpdateDialog({sheet,records,editor,close,offers,rollback}:Props&{close:()=>void;offers:Offer[];rollback:boolean}){
  const draft=editor.draft!;
  const [keys,set]=useState(()=>offers.map(o=>o.key));
  const [active,pick]=useState(offers[0]);
  const [mode,choose]=useState("new");
  const [result,done]=useState<{key:string;updated?:Sheet;patch?:Partial<CabinetDraft>;problem?:string}>();
  const selected=offers.filter(o=>keys.includes(o.key));
  const key=JSON.stringify([editor.project,draft,selected]);
  useEffect(()=>{
    const request=new AbortController();
    if(!keys.length)return;
    const patch:Partial<CabinetDraft>={mountUpdates:{...draft.mountUpdates,...Object.fromEntries(selected.map(o=>[o.key,o.revision]))}};
    const timer=setTimeout(async()=>{
      try{
        let updated=await previewAssembly(editor.project,{...draft,...patch},request.signal);
        // A part whose only edit enabled machining is still at the library datum.
        // Carry cutting intent but never reuse an approval tied to a different position.
        function follow(item:string,old:Rule,index:number){
          if(!selected.some(o=>itemKey(o)===item))return;
          const part=draft.parts.find(p=>p.id===item);
          const scope=sheet.spec.model==="AE-101"?"AE-101:"+sheet.spec.hinge:sheet.spec.model;
          if(part?.placement||(part?.fitOverrides?.[scope]??part?.fitOverrides?.[sheet.spec.model])?.[index])return;
          const rule=(s:Sheet)=>{const rules=s.rows.find(r=>r.id===item&&!r.depth)?.fitting?.rules;
            const value=rules?.[scope]??rules?.[s.spec.model];
            if(value&&s.spec.model==="AE-202"&&index%2)return {...value,face:value.face==="left"?"right" as const:"left" as const};
            return value;
          };
          const a=rule(sheet),b=rule(updated);
          if(!a||!b||sheet.spec.model==="AE-202"&&a.face!==old.face)return;
          if((["across","x","y","vertical","turn","side"] as const).every(k=>a[k]===old[k]))return b;
        }
        for(const [id,old] of Object.entries(draft.lockRules??{})){
          const [item,index]=id.split("/");
          const b=follow(item,old.rule,Number(index));
          if(!b)continue;
          patch.lockRules={...draft.lockRules,...patch.lockRules,[id]:{rule:{...b,cut:old.rule.cut,allowance:old.rule.allowance}}};
        }
        const f=draft.fixingSettings,core=f?.structure,fastening=core?.fastening;
        if(f&&core&&fastening){
          const boxes=fastening.boxes.map(box=>{
            const rule=follow(box.id,box.rule,box.index);
            return rule?{...box,rule}:box;
          });
          if(boxes.some((b,i)=>b!==fastening.boxes[i]))patch.fixingSettings={...f,structure:{...core,
            fastening:{...fastening,boxes,approved:undefined}}};
        }
        if(patch.lockRules||patch.fixingSettings)updated=await previewAssembly(editor.project,{...draft,...patch},request.signal);
        if(!request.signal.aborted)done({key,updated,patch});
      }catch(e){if(!request.signal.aborted)done({key,problem:errorText(e)});}
    },120);
    return ()=>{request.abort();clearTimeout(timer);};
  },[key]);
  const ready=result?.key===key&&keys.length?result:undefined;
  const scene=mode==="new"&&keys.length?ready?.updated:sheet;
  const item=itemKey(active);
  const warnings=ready?.updated?.warnings.filter(t=>!sheet.warnings.includes(t))??[];
  if(ready?.updated?.structurePlan?.fastening?.pending)warnings.push("固定点已更新，请在本柜重新核对后加工。");
  if(ready?.updated?.fixingPlan?.outfit?.pending)warnings.push("安装孔已更新，请在本柜重新核对后加工。");
  if(ready?.updated?.lockPlan?.some(g=>g.check&&!g.confirmed))warnings.push("请重新核对锁扣与锁孔。");
  return <Dialog open onOpenChange={v=>{if(!v)close();}}>
    <DialogContent className="arc-workbench-theme fit-dialog mr-dialog mu-dialog" title={rollback?"仅回退本柜装配规则":"更新本柜装配规则"} closeLabel="取消更新">
      <div className="mr-body">
        <div className="mr-detailbar">
          <Segments label="版本对比" value={mode} onValueChange={choose}
            options={[{value:"old",label:"本柜原版"},{value:"new",label:rollback?"回退预览":"更新预览"}]}/>
          <span className="mr-spacer"/><small>{sheet.spec.model} · {sheet.spec.width} × {sheet.spec.height} × {sheet.spec.depth} mm</small>
        </div>
        <div className="mr-split">
          {scene?<Compare sheet={scene} draft={draft} records={records} item={item}/>:<div className="mr-message" role="status">{ready?.problem||"正在重算配套件与孔位…"}</div>}
          <div className="mr-right">
            <div className="mu-head"><b>{rollback?"选择要回退的物料":"选择要更新的物料"}</b><button onClick={()=>set(keys.length===offers.length?[]:offers.map(o=>o.key))}>{keys.length===offers.length?"取消全选":"全部选择"}</button></div>
            <div className="mr-editor">
              {offers.map(o=><div className="mu-item" data-selected={o.key===active.key||undefined} key={o.key}>
                <input type="checkbox" aria-label={"选择"+o.name} checked={keys.includes(o.key)} onChange={e=>{
                  set(e.target.checked?[...keys,o.key]:keys.filter(k=>k!==o.key));pick(o);choose("new");}}/>
                <button onClick={()=>pick(o)} type="button"><strong>{o.name} × {o.count}</strong>
                  <span>{keys.includes(o.key)?<>V{o.before} <ArrowRight size={14}/> V{o.after}</>:"保留 V"+o.before}</span>
                  <small>{describe(o.previous)} → {describe(o.moves)}</small></button>
              </div>)}
              {scene&&<div className="mr-effects"><b>{active.name}</b>{details(scene,item).map(line=><p key={line}>{line}</p>)}</div>}
              {warnings.map(w=><p className="mr-callout" key={w}>{w}</p>)}
            </div>
          </div>
        </div>
        <footer className="mr-foot"><span className="mr-footnote">{rollback?"仅回退所选物料，规则库和其他工程保持原样":"先试用到草稿，保留手动定位与原修订"}</span><span className="mr-spacer"/>
          <Button variant="ghost" onClick={close}>取消</Button>
          <Button disabled={!ready?.patch} onClick={()=>{if(ready?.patch){editor.apply(ready.patch);close();}}}>应用到草稿{keys.length?" · "+keys.length+" 项":""}</Button>
        </footer>
      </div>
    </DialogContent>
  </Dialog>;
}

export function MountUpdates(props:Props){
  const {sheet,editor}=props,[open,show]=useState<"upgrade"|"rollback">();
  const offers=sheet.mountOffers??[];
  const previous=sheet.mountPrevious??[];
  const options=open==="rollback"?previous:offers;
  const scope=sheet.spec.model==="AE-101"?"AE-101:"+sheet.spec.hinge:sheet.spec.model;
  const changed=(id:string)=>editor.draft?.mountUpdates?.[scope+"|"+id]!==undefined;
  const edited=sheet.rows.filter(r=>!r.depth&&(r.mountEdition||changed(r.id)));
  const applied=edited.filter(r=>changed(r.id)).length;
  if(!offers.length&&!edited.length&&!applied)return null;
  return <>
    {!!offers.length&&(editor.draft||editor.startEdit)&&<button className="mu-action" type="button" onClick={()=>editor.draft?show("upgrade"):editor.startEdit?.()}>
      <ArrowUpCircle size={15}/>{offers.length} 项规则可更新<span>{editor.draft?"对比":"编辑本柜"}</span><ChevronRight size={14}/></button>}
    {(!!edited.length||!!applied)&&<details className="mu-editions"><summary>{applied?"已应用到草稿":"本柜规则版本"} · {applied||edited.length} 项</summary>
      {edited.map(r=><div key={r.id}><span>{r.name}</span><b>{changed(r.id)?"草稿 · ":""}V{r.mountEdition?.number??1}</b></div>)}
      {previous.length>0&&editor.draft&&<button type="button" onClick={()=>show("rollback")}><RotateCcw size={13}/>仅回退本柜</button>}
      {applied>0&&editor.undo&&<button onClick={editor.undo}><RotateCcw size={13}/>撤销上一步</button>}
    </details>}
    {open&&!!options.length&&editor.draft&&<UpdateDialog {...props} offers={options} rollback={open==="rollback"} close={()=>show(undefined)}/>}
  </>;
}
