import {crossCodes} from "./crossbar-layout";
import {inner,innerAvailable,innerCodes} from "./inner-door-layout";
import {insideCodes} from "./interior-layout";
import {isRoof,outfitCodes} from "./outfit-layout";
import {wallCodes,eyeCode,plateCode} from "./fixing-layout";
import { isAE, trialId, type Definition } from "./fitting-layout";
import { Box, ChevronRight, Plus } from "lucide-react";
import { useImperativeHandle, useRef, useState, type Ref } from "react";
import { Button } from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Drawer, useDrawerItem } from "./arc/drawer/drawer";
import { CabinetSelection } from "./cabinet-selection-view";
import type { PickProject } from "./cabinet-selection";
import { Input } from "./arc/input/input";
import {previewAssembly,type CabinetDraft,type CabinetPart,type EngineeringTask} from "./engineering-api";
import {MountReviewLibrary} from "./mount-review-library";
import type {ProjectTrial} from "./mount-review";
import type {Changes} from "./review-pose";
import { modelKinds, type ModelKind, type PricePart, type PriceRecord } from "./price-library-api";
import { MaterialDrawer, type MaterialPicking } from "./quote-materials";
import { useCompatibility } from "./material-compatibility";
import { partLabels } from "./part-labels";

type StandardPart = EngineeringTask["parts"]["standard"][number];
type Selected = { part: CabinetPart } | { standard: StandardPart };
const partVersion = (version: number) => "V" + String(version).padStart(2, "0");

export function CabinetParts({ pickerProject,localTrial,onTrial, onLocateFix, model, items, standard, standardLabel = "原单标配", editing, canRequest, disabled, meshParts,
  selectedPart, onSelect, onRequest, onChange, replaceRef }: {
  pickerProject?:PickProject & {apply:(patch:Partial<CabinetDraft>)=>void};
  localTrial?:PickProject;
  replaceRef?:Ref<(id:string)=>void>;
  onTrial:(id?:string)=>void;onLocateFix:(id:string)=>void;
  model: string;
  items: CabinetPart[];
  standard: StandardPart[];
  standardLabel?: string;
  editing: boolean;
  canRequest: boolean;
  disabled: boolean;
  meshParts: string[];
  selectedPart: string | null;
  onSelect: (part: string) => void;
  onRequest: () => void;
  onChange: (parts: CabinetPart[], releases?:Record<string,number>) => void;
}) {
  const compatibility = useCompatibility({ model }, items.filter(p=>!p.cabinetMount||p.cabinetMount.model!==model), editing);
  const [nonstandard,tryOn]=useState(false);
  const [selection, setSelection] = useState<Selected | null>(null);
  const [picking, setPicking] = useState<MaterialPicking & { replaceId?: string }>();
  const activePicker=useDrawerItem(picking);
  const sequence = useRef(0);
  const opener = useRef<HTMLElement>(null);
  useImperativeHandle(replaceRef,()=>id=>{
    const item=items.find(p=>p.id===id);
    if(!item||!editing||disabled)return;
    opener.current=document.activeElement as HTMLElement;
    openPicker(item.kind,item);
  });

  function openPicker(kind: ModelKind, replace?: CabinetPart) {
    setSelection(null);
    setPicking({ kind, replaceId: replace?.id, sequence: ++sequence.current, forCabinet: true });
  }

  function applyChoice(kind: ModelKind, choice: PricePart, fitting:Definition|undefined, catalog:PriceRecord[]) {
    const existing = items.find(item => item.id === choice.id && item.version === choice.version);
    const replacement: CabinetPart = existing ? { ...existing, kind, perUnit: choice.perUnit } : {
      id: choice.id, kind, code: choice.code, name: choice.name, specification: choice.specification,
      version: choice.version, unit: choice.unit, perUnit: choice.perUnit,
      origin: "engineering", state: "draft", partId: null, note: "",
    };
    const roof=isRoof(choice.code)?items.find(p=>isRoof(p.code)):undefined;
    const replaced = picking?.replaceId ?? roof?.id ?? choice.id;
    const target = items.findIndex(item => item.id === replaced);
    const next = items.flatMap((item, index) => index === target ? [replacement]
      : item.id === choice.id ? [] : [item]);
    const dropCover=items[target]?.code===outfitCodes.base&&choice.code!==outfitCodes.base;
    const chosen=(target >= 0 ? next : [...next, replacement]).filter(m=>
      !(dropCover&&m.code===outfitCodes.cover)&&!(isRoof(choice.code)&&isRoof(m.code)&&m.id!==choice.id));
    if(model==="AE-101"&&choice.code===inner.codes.leaf&&catalog.some(m=>m.id===choice.id&&innerAvailable(m))){
      for(const code of [inner.codes.post03,inner.codes.post0301]){
        if(chosen.some(m=>m.code===code))continue;
        const matches=catalog.filter(m=>m.code===code&&innerAvailable(m));
        if(matches.length!==1)continue;
        const {id,name,version,unit,specification}=matches[0];
        chosen.push({id,kind,code,name,version,unit,specification,perUnit:1,origin:"engineering",state:"draft",partId:null,note:""});
      }
    }
    // Pin each confirmed hand independently on a new pick only. A quantity
    // edit must never rebase an installed part or override a local adjustment.
    const picked=!existing&&(choice.code===outfitCodes.weld||choice.code==="30104000002")?catalog.find(row=>row.id===choice.id&&row.version===choice.version):undefined;
    const revisions=picked?.confirmedMounts;
    onChange(chosen,revisions?Object.fromEntries(Object.entries(revisions).map(([scope,rev])=>[scope+"|"+choice.id,rev])):undefined);
    if (isAE(model) && [...crossCodes,...innerCodes,...insideCodes,...wallCodes,eyeCode,plateCode,...Object.values(outfitCodes)].includes(choice.code)) onLocateFix(trialId(choice.id,0));
    else if (isAE(model) && fitting && Object.keys(fitting.rules).some(key=>key.split(":")[0]===model)) onTrial(choice.id);
    setPicking(undefined);
  }

  function row(item: StandardPart | CabinetPart, value: Selected) {
    const selected = "partId" in item && item.partId && selectedPart === item.partId;
    return <button type="button" className="eng-config-row" data-current={selected || undefined}
      onClick={event => { opener.current = event.currentTarget; setSelection(value); }}>
      <span><strong>{item.name}</strong>
        {"part" in value && value.part.cabinetMount&&<small>{"roofRevision" in value.part.cabinetMount?"随本柜尺寸调整":"仅本柜"}</small>}
        {"part" in value && value.part.cabinetMount?.model!==model && compatibility.invalid.includes(value.part.id) &&
          <strong className="mat-warning">不适用，请更换或移除</strong>}<small>{item.code || "—"}</small></span>
      <span>{item.perUnit} {item.unit || "件"}/台</span><ChevronRight size={14} aria-hidden="true" />
    </button>;
  }

  const part = selection && "part" in selection ? (items.find(item => item.id === selection.part.id) ?? selection.part) : null;
  const selectedStandard = selection && "standard" in selection ? selection.standard : null;
  const detail = part ?? selectedStandard;
  const canLocate = Boolean(part?.partId && meshParts.includes(part.partId));

  const roof=items.find(i=>i.code===outfitCodes.weld);
  function withRoof(i:PriceRecord,moves:Changes):CabinetPart[]{
    const next:CabinetPart={id:i.id,code:i.code,kind:i.kind as ModelKind,version:i.version??null,
      name:i.name,unit:i.unit,specification:i.specification,perUnit:1,origin:"engineering",
      note:"",state:"draft",partId:null,...roof,cabinetMount:{model,moves}};
    return roof?items.map(p=>p.id===roof.id?next:p):[...items,next];
  }
  const project:ProjectTrial|undefined=localTrial&&model==="AE-202"?{
    scope:model,itemId:roof?.id,initial:roof?.cabinetMount?.moves,
    dims:{width:Number(localTrial.draft.dimensions.width),height:Number(localTrial.draft.dimensions.height),
      depth:Number(localTrial.draft.dimensions.depth)},
    preview:async(i,moves,signal)=>{
      if(roof&&roof.version!==i.version)throw Error("本柜保留原模型版本，请先核对防雨顶版本。");
      if(items.some(p=>p.code===outfitCodes.slope))throw Error("本柜已有 FJD1，请先核对并移出原顶盖。");
      return previewAssembly(localTrial.project,{...localTrial.draft,parts:withRoof(i,moves)},signal);
    },
    apply:(i,moves)=>{
      onChange(withRoof(i,moves));tryOn(false);onLocateFix(trialId(i.id,0));
    },
  }:undefined;
  return <section className="engineering-card eng-assembly" aria-labelledby="eng-assembly-title">
    <header className="eng-assembly-header"><h2 id="eng-assembly-title">{isAE(model)?"手动选配":"装配"}</h2>
      {isAE(model) && editing && !!items.length && <Button type="button" size="sm" variant="secondary"
        disabled={disabled} onClick={()=>onTrial()}><Box size={15}/>试装</Button>}</header>
    {project&&editing&&<Button type="button" size="sm" variant="secondary" disabled={disabled}
      onClick={()=>tryOn(true)}><Box size={15}/>防雨顶试装</Button>}
    {nonstandard&&project&&editing&&<MountReviewLibrary open start={{project}} close={()=>tryOn(false)}/>}
    {compatibility.error && <p className="mat-warning" role="alert">{compatibility.error}</p>}
    {modelKinds.map(kind => {
      const rows = items.filter(item => item.kind === kind);
      const label = partLabels[kind];
      return <section key={kind} className="eng-assembly-group" aria-label={label}>
        <div className="eng-assembly-heading">
          <h3>{label}</h3>
          {editing && <Button type="button" size="sm" variant="ghost" disabled={disabled}
            onClick={event => { opener.current = event.currentTarget; openPicker(kind); }}><Plus size={14} />添加</Button>}
        </div>
        {rows.length ? <ul className="eng-config-rows">{rows.map(item => <li key={item.id}>{row(item, { part: item })}</li>)}</ul>
          : <p className="eng-assembly-empty">{isAE(model)?"未手动添加":"暂无"+label}</p>}
      </section>;
    })}
    {!!standard.length && <details className="eng-assembly-standard">
      <summary>{standardLabel} <span>{standard.length} 项</span></summary>
      <ul className="eng-config-rows">{standard.map((item, index) =>
        <li key={(item.code || item.name) + index}>{row(item, { standard: item })}</li>)}</ul>
    </details>}
    {detail && <Dialog open onOpenChange={open => { if (!open) setSelection(null); }}>
      <DialogContent className="arc-workbench-theme eng-theme eng-config-dialog"
        title={detail.name} description={detail.code || undefined}
        onCloseAutoFocus={event => { event.preventDefault(); opener.current?.focus({ preventScroll: true }); }}>
        <PartDetails key={part?.id ?? detail.name} detail={detail} part={part} editing={editing && Boolean(part)}
          disabled={disabled} canLocate={canLocate} canRequest={canRequest && Boolean(part)} onRequest={onRequest}
          onClose={() => setSelection(null)}
          onLocate={() => { if (part?.partId) onSelect(part.partId); setSelection(null); }}
          onReplace={() => { if (part) openPicker(part.kind, part); }}
          onRemove={() => {
            const group=part?.code===inner.codes.leaf&&items.some(m=>m.code!==part.code&&innerCodes.includes(m.code));
            if(group&&!window.confirm("同时移出内门板与两款立柱？"))return;
            onChange(items.filter(item=>item.id!==part?.id&&!(group&&innerCodes.includes(item.code))&&
              !(part?.code===outfitCodes.base&&item.code===outfitCodes.cover)));
            setSelection(null);
          }}
          onApply={next => { onChange(items.map(item => item.id === next.id ? next : item)); setSelection(null); }} />
      </DialogContent>
    </Dialog>}
    <Drawer open={Boolean(picking)} onOpenChange={open => { if (!open) setPicking(undefined); }}>
      {activePicker && pickerProject ?
        <CabinetSelection key={activePicker.sequence} source={localTrial??pickerProject} kind={activePicker.kind} replaceId={activePicker.replaceId}
          visible={!!picking} disabled={disabled} afterClose={()=>opener.current?.focus({preventScroll:true})}
          apply={(patch,id)=>{
            pickerProject.apply(patch);
            setPicking(undefined);
            onLocateFix(trialId(id,0));
          }}
          locate={id=>{setPicking(undefined);onLocateFix(trialId(id,0));}}/> :
        <MaterialDrawer context={{ model }} picking={picking} productUnit="台" addLabel="应用到变更"
          onAdd={applyChoice} afterClose={() => opener.current?.focus({ preventScroll: true })} />}
    </Drawer>
  </section>;
}

function PartDetails({ detail, part, editing, disabled, canLocate, canRequest, onRequest, onLocate, onReplace, onRemove, onClose, onApply }: {
  detail: StandardPart | CabinetPart; part: CabinetPart | null; editing: boolean; disabled: boolean;
  canLocate: boolean; canRequest: boolean; onRequest: () => void; onLocate: () => void;
  onReplace: () => void; onRemove: () => void; onClose: () => void; onApply: (part: CabinetPart) => void;
}) {
  const [quantity, setQuantity] = useState(String(detail.perUnit));
  const [u, setU] = useState(String(part?.placement?.u ?? 0));
  const [v, setV] = useState(String(part?.placement?.v ?? 0));
  const hasDatum = part?.code === "JN-ATT-010" && part.state === "placeable" && !part.partId?.startsWith("fit_");
  const fixedRoof = part?.code===outfitCodes.weld && !!part.cabinetMount;
  const amount = Number(quantity);
  const valid = amount > 0 && amount <= 10000 && (detail.unit === "米" || Number.isInteger(amount))
    && (!hasDatum || [u, v].every(value => value.trim() && Math.abs(Number(value)) <= 1000));

  return <>
    <div className="eng-config-dialog-body">
      <dl className="eng-config-facts">
        {detail.specification && <div><dt>{fixedRoof?"原规格":"规格"}</dt><dd>{detail.specification}</dd></div>}
        {part?.version && <div><dt>模型版次</dt><dd>{partVersion(part.version)}</dd></div>}
        {(!editing||fixedRoof) && <div><dt>每台用量</dt><dd>{detail.perUnit} {detail.unit || "件"}{fixedRoof?" · 每柜固定一套":""}</dd></div>}
        {part?.note && <div><dt>{hasDatum ? "安装位置" : "安装依据"}</dt><dd>{part.note}</dd></div>}
        {!editing && part?.placement && <div><dt>安装偏移</dt><dd>{part.placement.u} / {part.placement.v} mm</dd></div>}
      </dl>
      {editing && <>
        {!fixedRoof && <Input label={"每台用量（" + (detail.unit || "件") + "）"} type="number" min={0.001}
          step={detail.unit === "米" ? ".001" : "1"} value={quantity} onChange={event => setQuantity(event.target.value)} />}
        {hasDatum && <div className="eng-config-two">
          <Input label="横向偏移（mm）" type="number" value={u} onChange={event => setU(event.target.value)} />
          <Input label="纵向偏移（mm）" type="number" value={v} onChange={event => setV(event.target.value)} />
        </div>}
        <div className="eng-config-inline">
          <Button variant="secondary" size="sm" onClick={onReplace}>更换型号</Button>
          <Button variant="danger" size="sm" onClick={onRemove}>移出变更清单</Button>
        </div>
      </>}
    </div>
    <div className="eng-config-dialog-actions">
      {canLocate && <Button variant="ghost" size="sm" onClick={onLocate}>定位三维</Button>}
      <Button variant="secondary" size="sm" onClick={onClose}>{editing && !fixedRoof ? "取消" : "关闭"}</Button>
      {editing && part && !fixedRoof ? <Button variant="primary" size="sm" className="eng-primary-action" disabled={disabled || !valid}
        onClick={() => onApply({
          ...part, perUnit: amount, placement: hasDatum && (Number(u) || Number(v)) ? { u: Number(u), v: Number(v) } : undefined,
        })}>应用到变更</Button>
        : !editing && canRequest && <Button variant="primary" size="sm" onClick={onRequest}>申请变更</Button>}
    </div>
  </>;
}
