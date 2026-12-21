import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Box, Check, ChevronDown, DoorOpen, Fan, FileText, Layers3, Lightbulb, Move, PanelTop, Plus, RotateCcw, X } from "lucide-react";
import {DefinitionStudio} from "./definition-studio";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { assetUrl, materialRequest, type ModelContext, type PriceRecord } from "./price-library-api";
import {ReviewStudio} from "./cabinet-review-studio";
import {StructureStudio} from "./structure-studio";
import {CrossbarStudio} from "./crossbar-studio";
import {crossModel} from "./crossbar-layout";
import {FasteningStudio} from "./fastening-studio";
import {InnerDoorStudio} from "./inner-door-studio";
import {innerModel} from "./inner-door-layout";
import {InteriorStudio} from "./interior-studio";
import {insideModel} from "./interior-layout";
import {OutfitStudio} from "./outfit-studio";
import {outfitKind} from "./outfit-layout";
import { FixingStudio } from "./fixing-studio";
import { LinkageStudio } from "./linkage-studio";
import { hardware } from "./assembly-layout";
import { FittingStage } from "./fitting-stage";
import { CabinetBar, MoreRules, Position, RestoreRules, LockSettings } from "./fitting-controls";
import { asTrial, label, useFittingData, useTrial, type Pending } from "./fitting-data";
import { eligible, flip, getSpec, initialRule, leftRight, ruleKey, trialId, type Adjustments,
  type Definition, type MeshData, type Rule, type Rules, type Source, type Spec, type TrialItem } from "./fitting-layout";
import policy from "./ae-standard.json";
import "./fitting-studio.css";

type Props = {
  toBom?:import("./panel-studio").OpenBom;start?:string; preferLock?:boolean; close:()=>void; cabinet?:MeshData; context?:ModelContext; source?:Source;
  items?:TrialItem[]; apply?:(updates:Record<string,Adjustments>,id:string)=>void;
};
function Thumb({ m }:{m:PriceRecord}) {
  return m.imageUrl ? <img src={assetUrl(m.imageUrl)} alt=""/> : <Box/>;
}
function Tray({ choices,active,add,remove,more }: {
  choices:{ m:PriceRecord; id:string; name:string; inUse:boolean; unsaved:boolean }[]; active:string;
  add:(m:PriceRecord,id:string,extra:boolean)=>void; remove?:(m:PriceRecord)=>void; more?:PriceRecord[];
}) {
  return <div className="fit-tray" aria-label="试装零件">
    {choices.map(({ m,id,name,inUse,unsaved }) => <div key={id} data-active={active===id} data-in={inUse}>
      <button type="button" aria-pressed={active===id} onClick={()=>add(m,id,false)}>
        <Thumb m={m}/><span>{name}{unsaved && <i aria-label="未保存"/>}</span>
      </button>
      {remove && <button type="button" aria-label={(inUse ? "移出试装 " : "一起试装 ")+name} title={inUse ? "移出试装" : "一起试装"}
        disabled={inUse && choices.filter(c=>c.inUse).length===1}
        onClick={()=>inUse ? remove(m) : add(m,id,true)}>{inUse ? <X/> : <Plus/>}</button>}
    </div>)}
    {more && more.length>0 && <label className="fit-picker"><Plus/>更多<ChevronDown/>
      <select aria-label="更多物料" value="" onChange={e=>{
        const m = more.find(r=>r.id===e.target.value);
        if (m) add(m,trialId(m.id,0),true);
      }}><option value="" disabled>选择计件模型</option>
        {more.map(m=><option key={m.id} value={m.id}>{label(m)} · {m.specification || m.code}</option>)}
      </select>
    </label>}
  </div>;
}
function same(a:unknown,b:unknown) { return JSON.stringify(a)===JSON.stringify(b); }
const lockLimit = policy.parts.find(p=>p.code==="30102000002")!.maxHeight!;
const lockHint = (spec:Spec) => spec.height>lockLimit ? "高于 "+lockLimit+" mm，标配为 MS821 和两根锁杆" : "标配 MS813 × 1";
export function FitStudio({ toBom, start, preferLock, close, cabinet, context, source, items, apply }:Props) {
  const [audit,inspect]=useState(false);
  const auditEntry=useRef<HTMLButtonElement>(null);
  const [manageLink,setManageLink]=useState<"hinges"|"links">();
  const innerEntry=useRef<HTMLButtonElement>(null);
  const crossEntry=useRef<HTMLButtonElement>(null);
  const pointsEntry=useRef<HTMLButtonElement>(null);
  const [points,showPoints]=useState(false);
  const floorEntry=useRef<HTMLButtonElement>(null);
  const [floor,showFloor]=useState(false);
  const controlEntry=useRef<HTMLButtonElement>(null);
  const [controls,showControls]=useState(false);
  const panelEntry=useRef<HTMLButtonElement>(null);
  const [panels,showPanels]=useState(false);
  const coreEntry=useRef<HTMLButtonElement>(null);
  const [core,showCore]=useState(false);
  const returning=useRef<"audit"|"inner"|"cross"|"core"|"panels"|"controls"|"floor"|"points"|null>(null);
  const [cross,setCross]=useState<{start?:PriceRecord}>();
  const [inner,setInner]=useState<{start?:PriceRecord}>();
  const [inside,setInside]=useState<{start?:PriceRecord}>();
  const [outfit,setOutfit]=useState<{start?:PriceRecord}>();
  const [fixing,setFixing]=useState<{start?:PriceRecord}>();
  const [definition,define]=useState(false);
  const editing = !items;
  const viewOnly = !editing && !apply;
  const [spec,setSpec] = useState(()=>getSpec(source));
  const [pending,setPending] = useState<Pending>({});
  const [changes,setChanges] = useState<Record<string,Adjustments>>({});
  const [chosen,setChosen] = useState<string[]>([]);
  const [focus,setFocus] = useState("");
  const [open,setOpen] = useState<boolean>();
  const [saving,setSaving] = useState(false);
  const [notice,setNotice] = useState("");
  const [error,setError] = useState("");
  const [discard,setDiscard] = useState(false);
  const pane = useRef<HTMLDivElement>(null);
  const {records,status,setRecords} = useFittingData(items ? context ?? { model:spec.model } : undefined);
  useEffect(()=>{
    const m=editing&&records.find(v=>v.id===start);
    if(m&&crossModel(m))setCross({start:m});
    if(m&&innerModel(m))setInner({start:m});
    if(m&&insideModel(m))setInside({start:m});
    if(m&&outfitKind(m.code))setOutfit({start:m});
    if(m&&["wall","ring","plate"].includes(hardware(m)??""))setFixing({start:m});
  },[start,!!records.length,editing]);
  const samples = records.filter(r=>r.fitting!.template!=="panel").sort((a,b)=>a.modelCode.localeCompare(b.modelCode));
  const first = records.find(m=>m.id===start) ?? samples.find(m=>!m.fitting!.trialLock && m.fitting!.template === (preferLock?"lock":"box")) ?? samples[0] ?? records[0];
  const visible = chosen.length ? records.filter(m=>chosen.includes(m.id)) : first ? [first] : [];
  const rows:TrialItem[] = items ? items.map(p=>({...p,fitOverrides:changes[p.id]??p.fitOverrides})) : visible.map(asTrial);
  const { mounts,assets,failure,absent,loading } = useTrial(spec,records,rows,editing ? pending : undefined);
  const dirty = (m:PriceRecord)=>!!pending[m.id] && !same(pending[m.id],m.fitting!.rules);
  const hasChanges = records.some(dirty) || rows.some(p=>!same(p.fitOverrides ?? {},items?.find(i=>i.id===p.id)?.fitOverrides ?? {}));
  const tray = editing ? [...samples,...records.filter(m=>!samples.includes(m)&&(visible.includes(m)||dirty(m)))].map(m=>({
    m,id:trialId(m.id,0),name:label(m),inUse:visible.includes(m),unsaved:dirty(m)
  })) : mounts.map(p=>({ m:p.material, id:p.id, name:label(p.material)+(mounts.filter(q=>q.material===p.material).length>1 ? " "+(p.index+1) : ""),
    inUse:true,unsaved:false }));
  const target = tray.find(t=>t.inUse && t.id===(focus||(start?.includes("/") ? start : trialId(start??"",0)))) ?? tray.find(t=>t.inUse);
  const current = target?.m;
  const selected = mounts.find(m=>m.id===target?.id);
  const rules = current && (pending[current.id] ?? current.fitting!.rules) || {};
  const key = ruleKey(spec,rules);
  const r = rules[key];
  const localKey = spec.model==="AE-101" ? spec.model+":"+spec.hinge : spec.model;
  const isOpen = open ?? (selected?.rule.side !== "outside");
  const lastSpecs = useRef<Partial<Record<string,Spec>>>({});
  function preview(next:Spec) {
    lastSpecs.current[spec.model] = spec;
    setSpec(next.model===spec.model ? next : lastSpecs.current[next.model] ?? next);
    resetNotice(); setOpen(undefined);
  }
  const conflict = selected?.issue ? selected : mounts.find(m=>m.issue);
  const problem = conflict && (conflict===selected ? "" : label(conflict.material)+" · ") + conflict.issue;
  const invalid = (!!problem && (!editing || r?.enabled)) || !!failure || loading || !!status;
  const lock = current?.fitting!.template === "lock";
  const trialLock = current?.fitting?.trialLock;
  const manualLock = mounts.some(m=>m.profile==="lock") && spec.height>lockLimit;
  const incomplete = !!items && (["width","height","depth"] as const).some(d=>!(Number(source?.dimensions?.[d])>0));
  const hingeUnknown = !!items && spec.model==="AE-101" && !["left","right"].includes(source?.doorHinge??"");
  const resetNotice = () => { setError(""); setNotice(""); };
  function select(id:string) {
    if (id===target?.id) return;
    resetNotice(); setFocus(id); setOpen(undefined); pane.current?.scrollTo(0,0);
  }
  function pick(m:PriceRecord,id:string,extra:boolean) {
    if(editing&&crossModel(m)){setCross({start:m});return;}
    if(editing&&innerModel(m)){setInner({start:m});return;}
    if(editing&&insideModel(m)){setInside({start:m});return;}
    if(editing&&outfitKind(m.code)){setOutfit({start:m});return;}
    if(editing&&["wall","ring","plate"].includes(hardware(m)??"")){setFixing({start:m});return;}
    if (target?.id===id) setOpen(undefined);
    if (editing && !visible.includes(m)) setChosen([...(extra ? visible.map(p=>p.id) : []),m.id]);
    select(id);
  }
  function remove(m:PriceRecord) {
    const keep = visible.filter(p=>p!==m);
    if (keep.length) {
      setChosen(keep.map(p=>p.id));
      if (m===current) select(trialId(keep[0].id,0));
    }
  }
  function editRules(next:Rules,msg="") {
    if (!current || saving || !editing) return;
    setError(""); setNotice(msg); setPending(old=>({...old,[current.id]:next}));
  }
  function adjust(next:Rule|null) {
    if (!current || !selected || !apply) return;
    const entry = rows.find(p=>p.id===current.id);
    const overrides = {...entry?.fitOverrides};
    const slots = [...(overrides[ruleKey(spec,overrides)]??[])];
    while (slots.length<=selected.index) slots.push(null);
    slots[selected.index] = next;
    while (slots.length && !slots[slots.length-1]) slots.pop();
    if (slots.length) overrides[localKey]=slots;
    else delete overrides[localKey];
    setChanges({...changes,[current.id]:overrides});
    resetNotice();
  }
  const change = viewOnly || saving || editing&&current?.fitting?.datum ? undefined : (next:Rule)=>{
    if (next.side!==selected?.rule.side) setOpen(next.side==="inside");
    if (editing) editRules({...rules,[key]:next});
    else adjust(next);
  };
  async function save() {
    if (!current || invalid || saving) return;
    if (apply) { apply(changes,selected!.id); close(); return; }
    if (!editing) return;
    setSaving(true); resetNotice();
    try {
      const fitting = await materialRequest<Definition>("fitting",{action:"rules",id:current.id,version:current.version,
        revision:current.fitting!.revision,rules});
      setRecords(old=>old.map(m=>m.id===current.id ? {...m,fitting} : m));
      setPending(old=>{ const next={...old}; delete next[current.id]; return next; });
      setNotice("已保存 · "+label(current));
      window.dispatchEvent(new Event("nodo-materials-changed"));
    } catch (e) { setError(e instanceof Error ? e.message : "保存失败，请重试"); }
    finally { setSaving(false); }
  }
  function attemptClose() {
    if (saving) return;
    if (hasChanges) setDiscard(!discard); else close();
  }
  const message = error || failure || problem || (status && !loading ? status : "") ||
    (selected && r && (!r.enabled ? "当前规则已停用" : !eligible(r,spec) ? "超出适用范围" : "")) ||
    (incomplete ? "缺少柜体尺寸，当前为示例预览" : hingeUnknown ? "未选铰链，按右铰链预览" : "") ||
    (items && absent.length && !status ? absent.slice(0,2).join("、") : "");
  if(audit)return <ReviewStudio toBom={toBom} initial={spec} records={records} close={()=>{returning.current="audit";inspect(false);}}/>;
  if(points)return <FasteningStudio toBom={toBom} initial={spec} records={records} close={()=>{returning.current="points";showPoints(false);}}/>;
  if(floor)return <StructureStudio entry={0} toBom={toBom} initial={spec} records={records} close={()=>{returning.current="floor";showFloor(false);}}/>;
  if(controls)return <StructureStudio controls toBom={toBom} initial={spec} records={records} close={()=>{returning.current="controls";showControls(false);}}/>;
  if(panels)return <StructureStudio panels toBom={toBom} initial={spec} records={records} close={()=>{returning.current="panels";showPanels(false);}}/>;
  if(core)return <StructureStudio initial={spec} records={records} close={()=>{returning.current="core";showCore(false);}}/>;
  if(cross)return <CrossbarStudio initial={spec} start={cross.start} records={records} close={()=>{returning.current="cross";setCross(undefined);}}/>;
  if(inner)return <InnerDoorStudio initial={spec} start={inner.start} records={records} close={()=>{returning.current="inner";setInner(undefined);}}/>;
  if(inside)return <InteriorStudio initial={spec} start={inside.start} records={records} close={()=>setInside(undefined)}/>;
  if(outfit)return <OutfitStudio initial={spec} start={outfit.start} records={records} close={()=>setOutfit(undefined)}/>;
  if(fixing)return <FixingStudio initial={spec} start={fixing.start} records={records} close={()=>setFixing(undefined)}/>;
  if(manageLink)return <LinkageStudio initial={spec} records={records} hinges={manageLink==="hinges"} close={()=>setManageLink(undefined)}/>;
  const title = editing ? "安装规则与试装" : viewOnly ? "装配预览" : "工程试装";
  return <Dialog open onOpenChange={next=>{ if (!next) attemptClose(); }}>
    <DialogContent className="arc-workbench-theme fit-dialog" title={title} closeLabel="关闭试装"
      onOpenAutoFocus={e=>{
        e.preventDefault();
        const entry=returning.current==="audit"?auditEntry.current:returning.current==="points"?pointsEntry.current:returning.current==="floor"?floorEntry.current:returning.current==="controls"?controlEntry.current:returning.current==="panels"?panelEntry.current:returning.current==="core"?coreEntry.current:returning.current==="inner"?innerEntry.current:returning.current==="cross"?crossEntry.current:null;
        (entry??pane.current)?.focus({preventScroll:true});
        returning.current=null;
      }}>
      <div className="fit-layout">
        <section className="fit-main" aria-label="三维试装区">
          <CabinetBar spec={spec} update={editing ? preview : undefined}/>
          <div className="fit-work">
            <FittingStage {...{spec,cabinet,assets,mounts,selected,select,change,open:isOpen,setOpen}} manualHoles={source?.holes} focusField={axis=>
              pane.current?.querySelector<HTMLInputElement>('[data-axis="'+axis+'"]')?.focus()}/>
            <span className="fit-hint"><Move/>{viewOnly ? "拖动旋转 · 滚轮缩放" :
              lock ? "拖锁定位 · 方向键微调" : spec.model==="AE-202" ? "点门板换门 · 拖零件定位" : "拖零件定位 · 拖空白处旋转"}</span>
            {loading && <div className="fit-wait" role="status">加载模型…</div>}
          </div>
          <Tray choices={tray} active={target?.id??""} add={pick} remove={editing ? remove : undefined}
            more={editing ? records.filter(m=>!tray.some(t=>t.m===m)) : undefined}/>
        </section>
        <aside className="fit-side">
          <div className="fit-controls" tabIndex={-1} ref={pane}>
            {editing&&<div className="fit-links">
              <button type="button" ref={auditEntry} className="fit-create audit-launch" disabled={saving||!records.length} onClick={()=>inspect(true)}><Check/>整柜检查</button>
              <button type="button" ref={panelEntry} className="fit-create panels-entry" disabled={saving} onClick={()=>showPanels(true)}><Fan/>门板与通风</button>
              <button type="button" ref={controlEntry} className="fit-create controls-entry" disabled={saving} onClick={()=>showControls(true)}><Lightbulb/>门控与照明</button>
              <button type="button" ref={pointsEntry} className="fit-create mount-launch" disabled={saving} onClick={()=>showPoints(true)}><FileText/>内门与资料盒</button>
              <button type="button" ref={floorEntry} className="fit-create floor-entry" disabled={saving} onClick={()=>showFloor(true)}><Layers3/>底部进线</button>
              <button type="button" ref={coreEntry} className="fit-create core-entry" disabled={saving} onClick={()=>showCore(true)}><Box/>基础结构</button>
              <button type="button" ref={crossEntry} className="fit-create cross-entry" onClick={()=>setCross({})}
                disabled={saving||!records.some(crossModel)}><PanelTop/>1U 面板与支架</button>
              <button type="button" ref={innerEntry} className="fit-create inside-entry" onClick={()=>setInner({})}
                disabled={saving||!records.some(innerModel)}><DoorOpen/>内门组件</button>
              <button type="button" className="fit-create inside-entry" onClick={()=>setInside({})}
                disabled={saving||!records.some(insideModel)}><Box/>柜内安装</button>
              <button type="button" className="fit-create" onClick={()=>setOutfit({})}
                disabled={saving||!records.length}><Box/>底座与防雨</button>
              <button type="button" className="fit-create" onClick={()=>setFixing({})}
                disabled={saving||!records.length}><Box/>壁挂与吊装</button>
              <button type="button" className="fit-create" onClick={()=>setManageLink("hinges")}
                disabled={saving||!records.length}><Move/>铰链试装</button>
              <button type="button" className="fit-create" onClick={()=>setManageLink("links")}
                disabled={saving||!records.length} title="设置柜型默认的联动尺寸"><Move/>锁杆与密封</button>
            </div>}
            {current && <>
              <div className="fit-product"><Thumb m={current}/><div><strong>{current.name}</strong>
                <small>{trialLock ? current.specification : lock ? label(current) : current.code}</small></div></div>
              <div className="fit-tags"><span>{editing ? dirty(current) ? "未保存" : current.fitting!.revision ?
                "规则 V"+current.fitting!.revision : r ? "示例尺寸" : hardware(current) ? "整柜自动定位" : "待设置" : viewOnly ? "仅预览" : "仅本工程"}</span>
                {selected && <span>{trialLock ? "锁面 " : ""}{selected.w} × {selected.h} mm</span>}</div>
              {editing&&current.fitting?.datum?<><button type="button" className="fit-create" onClick={()=>define(true)}>编辑装配定义</button>
                {definition&&<DefinitionStudio kind={current.kind as "accessory"|"auxiliary"} item={current} close={()=>define(false)} saved={()=>{define(false);close();}}/>}</>:<>
              {selected && <>
                <Position spec={spec} m={selected} change={change}/>
                <LockSettings spec={spec} m={selected} change={change}/>
                {trialLock ? <span>仅试装定位，不开孔。{trialLock==="MS830" ? "背座与门厚、双门传动接口待核。" :
                  trialLock==="MS713-3A" ? "转轴和锁片位置待核。" : "锁舌尺寸和门板孔型待核。"}</span>
                  : (lock || manualLock) && <span className={manualLock?"fit-warning":""}>{lockHint(spec)}</span>}
                {editing && <MoreRules key={current.id+spec.model} rules={rules} spec={spec} apply={editRules}/>}
              </>}
              {editing && hardware(current) && <small>在 BOM 的「三维装配」中查看。保存门板规则将替代自动定位。</small>}
              {editing && !r && <button type="button" className="fit-create"
                onClick={()=>{editRules({...rules,[spec.model]:initialRule(current.fitting!.template,spec.model,current.modelCode)}); setOpen(undefined);}}>
                <Plus/>添加 {spec.model} 安装规则</button>}
              {editing && current.fitting!.revision>0 && <RestoreRules key={current.id+":"+current.fitting!.revision}
                material={current} apply={editRules}/>}</>}
            </>}
          </div>
          <div className="fit-actions">
            {discard ? <>
              <strong>放弃未保存的调整？</strong>
              <div><button type="button" className="fit-danger" onClick={close}>放弃修改</button>
                <button type="button" className="fit-primary" onClick={()=>setDiscard(false)}>继续编辑</button></div>
            </> : <>
              {message && !(lock&&!trialLock&&message===selected?.issue) ? <span className="fit-warning" role="alert"><AlertTriangle/>{message}
                {conflict && conflict!==selected && <button type="button" onClick={()=>select(conflict.id)}>定位</button>}
                {!lock && selected?.issue.includes("重叠") && spec.model==="AE-202" && change && <button type="button" onClick={()=>
                  change({...selected.rule,face:flip(selected.hand)})}>移至{leftRight(flip(selected.hand))}门</button>}</span>
              : notice ? <span className="fit-ok" role="status"><Check/>{notice}</span> : null}
              {viewOnly ? <div><button type="button" className="fit-primary" onClick={close}>完成预览</button></div> :
                <div>
                  <button type="button" disabled={saving || !current} title={editing?"恢复已保存的位置":"恢复物料默认位置"}
                    onClick={()=>{
                      if (editing && current) {
                        const saved = current.fitting!.rules;
                        const base = initialRule(current.fitting!.template,spec.model,current.modelCode);
                        const {x,y,turn,side,face,across,vertical} = saved[key] ?? saved[spec.model] ?? base;
                        editRules({...rules,[key]:{...(r??base),x,y,turn,side,face,across,vertical}});
                      } else adjust(null);
                      setOpen(undefined);
                    }}><RotateCcw/>重置位置</button>
                  <button type="button" className="fit-primary" disabled={invalid || saving || incomplete || hingeUnknown || !current || (editing && !r && !dirty(current))}
                    onClick={save}>{saving ? "保存中…" : editing ? (records.filter(dirty).length>1 ? "保存当前物料" : "保存规则") : "应用到工程"}</button>
                </div>}
            </>}
          </div>
        </aside>
      </div>
    </DialogContent>
  </Dialog>;
}
export function LiveTrial({items,source,cabinet,fallback,id,select,edit}:{
  items:TrialItem[];source:Source;cabinet?:MeshData;fallback:React.ReactNode;
  id:string;select:(id:string)=>void;edit:(id:string)=>void;
}) {
  const spec = getSpec(source);
  const {records} = useFittingData({model:spec.model});
  const {mounts,assets,failure} = useTrial(spec,records,items);
  const [open,setOpen] = useState<boolean>();
  const selected = mounts.find(m=>m.id===id)??mounts[0];
  useEffect(()=>{ setOpen(undefined); },[selected?.id,selected?.rule.side]);
  if (!selected || failure) return <>{fallback}</>;
  const issue = mounts.find(m=>m.issue)?.issue;
  return <div className="fit-live"><FittingStage {...{spec,mounts,assets,selected,cabinet,select,setOpen}}
    open={open??selected.rule.side==="inside"} compact focusField={()=>edit(selected.id)}/>
    {spec.height>lockLimit && mounts.some(m=>m.profile==="lock") &&
      <span className="fit-lock-hint">{lockHint(spec)}</span>}
    <button type="button" className="fit-hint" onClick={()=>edit(selected.id)}><Move size={14}/>
      {issue || "调整 · "+label(selected.material)}</button></div>;
}
