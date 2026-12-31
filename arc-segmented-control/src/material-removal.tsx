import { forwardRef, startTransition, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Check, CircleAlert, Undo2, X } from "lucide-react";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { materialRequest, PriceRequestError, type MaterialCatalog, type PriceRecord } from "./price-library-api";
import { notifyMaterialsChanged, notifyScopeChanged, type ScopeChange } from "./material-events";
import { cabinetGroup, distinctGroups, inZone, removalTarget } from "./material-zone";
import { errorText } from "./standard-config";
import type { Directory } from "./mount-directory-data";
import { outfitCodes } from "./outfit-layout";
import { interrupted } from "./material-network";
import { invalidateMaterialScopes } from "./workspace-snapshot";
import "./material-removal.css";

type Request = {action:"scope"; mode:"remove"; targets:string[]; ids:string[]; safeOnly?:boolean} | {action:"restore"; batch:number};
type Plan = {changes:ScopeChange[]; skipped:number; check:string; impact?:string};
type Prompt = {
  scope:string; target:string; label:string; multiple:boolean; input:Request;
  plan?:Plan; error?:string; retry?:()=>void;
};
type Receipt = {message:string; error?:boolean; batch?:number; ids?:string[]};
type Props = {
  region:RefObject<HTMLElement|null>; info:MaterialCatalog; scope:string;
  items:PriceRecord[]; directory?:Directory; safeOnly?:boolean; onRemoved:(ids:Set<string>)=>void;
};
export type RemovalHandle = {open:(rows:PriceRecord[],scope:string)=>void};

async function prepare(input:Request, ids:string[], signal?:AbortSignal) {
  const plan = await materialRequest<Plan>("preview",input,signal,{assignment:true});
  const requested = new Set(ids);
  if (!plan.check || !ids.length || plan.changes.length!==ids.length ||
      !plan.changes.every(c=>requested.delete(c.id) && c.after.version===c.before.version+1)) {
    throw new PriceRequestError("部分物料的柜型关联已变化，请重新选择。",409);
  }
  return plan;
}

// A detached row is already excluded by its new targets. Other doors and
// welded assemblies still need their own server-authorised match information.
function needsMatchSync(plan:Plan, items:PriceRecord[], directory?:Directory) {
  if (!directory || plan.impact) return true;
  const changed = new Set(plan.changes.map(change=>change.id));
  if (plan.changes.some(c=>c.after.targets.some(key=>key==="AE" || key==="AE-101" || key==="AE-202"))) return true;
  return items.some(p=>{
    if (!changed.has(p.id)) return false;
    const record=directory.adaptations?.[p.id];
    const doors=directory.materialAssembly?.[p.id]?.doors;
    const affectsOthers=doors&&Object.values(doors).some(c=>c.affectsOthers);
    return !!(affectsOthers || record?.linked || record?.control || record?.support || record?.structural ||
      p.code===outfitCodes.base || p.code===outfitCodes.weld);
  });
}

// Read only mounted rows. Keep the current scroll container, column sizes,
// virtual window and keyboard position across a committed assignment change.
function positions(root:HTMLElement) {
  const host = root.querySelector("table")?.parentElement ?? root.querySelector<HTMLElement>(".pc-scroll");
  if (!host) return;
  const frame = host.getBoundingClientRect();
  const edge = host.querySelector("thead")?.getBoundingClientRect().bottom ?? frame.top;
  const rows = new Map<string,{node:HTMLElement; x:number; y:number}>();
  for (const cell of host.querySelectorAll<HTMLElement>("[data-item]")) {
    const node = cell.closest<HTMLElement>("tr,.price-card");
    if (!node || !cell.dataset.item) continue;
    const rect = node.getBoundingClientRect();
    if (rect.bottom>edge && rect.top<frame.bottom)
      rows.set(cell.dataset.item,{node,x:rect.left,y:rect.top});
  }
  return {host,top:host.scrollTop,left:host.scrollLeft,rows};
}

const motion = () => typeof Element.prototype.animate==="function" &&
  !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function settle(before:ReturnType<typeof positions>,root:HTMLElement,ids:Set<string>) {
  if (!before || !before.host.isConnected || before.left!==before.host.scrollLeft) return;
  const after = positions(root);
  if (!after || after.host!==before.host || Math.abs(after.top-before.top)>1) return;
  const first = before.rows.keys().next().value;
  let correction = 0;
  if (first && before.top>0 && !ids.has(first) && after.rows.has(first)) {
    const shift = after.rows.get(first)!.y-before.rows.get(first)!.y;
    before.host.scrollTop += shift;
    correction = before.host.scrollTop-before.top;
  }
  if (!motion()) return;
  for (const [id,row] of after.rows) {
    const old = before.rows.get(id);
    const dx = old ? old.x-row.x : 0;
    const dy = old ? old.y-row.y+correction : 0;
    if (old && !dx && !dy) continue;
    row.node.animate([{opacity:old?1:0,transform:"translate("+dx+"px,"+dy+"px)"},
      {opacity:1,transform:"translate(0,0)"}],{duration:125,easing:"cubic-bezier(.2,.75,.25,1)"});
  }
}

function Feedback({value,undo,close,busy}:{value:Receipt;undo:()=>void;close:()=>void;busy:boolean}) {
  const [paused,pause] = useState(false);
  useEffect(()=>{
    if (paused || busy) return;
    const timer=window.setTimeout(close,value.batch?6000:value.error?6500:2500);
    return ()=>clearTimeout(timer);
  },[value,paused,busy]);
  return <div className="mh-detach-message" data-error={value.error||undefined}
    onPointerEnter={()=>pause(true)} onPointerLeave={()=>pause(false)}
    onFocus={()=>pause(true)} onBlur={()=>pause(false)}>
    {value.error?<CircleAlert size={16}/>:<Check size={16}/>}
    <span role={value.error?"alert":"status"}>{value.message}</span>
    {value.batch&&<button type="button" disabled={busy} onClick={undo}><Undo2 size={14}/>撤销</button>}
    <button type="button" aria-label="关闭提示" onClick={close}><X size={14}/></button>
  </div>;
}

export const MaterialRemoval = forwardRef<RemovalHandle,Props>(function MaterialRemoval(
  {region,info,scope,items,directory,safeOnly,onRemoved},ref
) {
  const [dialog,show] = useState<Prompt>();
  const [open,setOpen] = useState(false);
  const [notices,setNotices] = useState<Receipt[]>([]);
  const [saving,setSaving] = useState(false);
  const reading = useRef<AbortController|null>(null);
  const writing = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const view = useRef(scope);
  const fades = useRef<Animation[]>([]);
  function releaseRows() {
    for (const fade of fades.current) fade.cancel();
    fades.current=[];
  }
  const change = useRef<{before:ReturnType<typeof positions>; ids:Set<string>; scope:string} | null>(null);
  const origin = useRef<HTMLElement|null>(null);
  const tell = (notice:Receipt)=>setNotices(old=>[
    ...old.filter(n=>n.batch || n.message!==notice.message),notice,
  ]);
  const dismiss = (notice:Receipt)=>setNotices(old=>old.filter(item=>item!==notice));

  function close() {
    reading.current?.abort();
    reading.current=null;
    setOpen(false);
  }
  useEffect(()=>()=>{reading.current?.abort();releaseRows();},[]);
  useLayoutEffect(()=>{
    view.current=scope;
    releaseRows();
    if (dialog && scope!==dialog.scope && open) close();
  },[scope]);
  useLayoutEffect(()=>{
    const update=change.current;
    if (!update) return;
    change.current=null;
    releaseRows();
    if (region.current && update.scope===scope) settle(update.before,region.current,update.ids);
  },[items]);

  useImperativeHandle(ref,()=>({
    open(rows,key) {
      const cabinet=info.cabinetIndex[key];
      if (reading.current || writing.current || !cabinet?.active || !rows.length || key!==scope) return;
      // Only the changed members are expected in the receipt. Siblings outside
      // this cabinet are checked by the server but should not be touched by undo.
      const groups=distinctGroups(rows);
      const selected=new Set(groups.map(cabinetGroup));
      const members=items.filter(p=>selected.has(cabinetGroup(p))&&inZone(p,info,key));
      // A batch must never submit only the unprotected subset.
      for(const p of members){
        const entry=directory?.materialAssembly?.[p.id];
        if(!entry||entry.version!==(p.managementVersion??0))continue;
        const guard=Object.entries(entry.doors).find(([door,cell])=>cell.guard&&
          (key==="AE"||door.split(":")[0]===key))?.[1].guard;
        if(guard){tell({message:"「"+p.name+"」"+guard+"，已保留整组。",error:true});return;}
      }
      const controller=new AbortController();
      reading.current=controller;
      const expectedIds=members.map(p=>p.id);
      const ids=groups.map(row=>row.id);
      const input:Request={action:"scope",mode:"remove",targets:[key],ids,...(safeOnly?{safeOnly:true}:{})};
      const prompt:Prompt={input,scope:key,target:removalTarget(cabinet),multiple:groups.length>1,
        label:groups.length===1?(groups[0].name||groups[0].code):groups.length+" 项物料"};
      const row=Array.from(region.current?.querySelectorAll<HTMLElement>("[data-item]")??[])
        .find(el=>el.dataset.item===ids[0])?.closest("tr,.price-card");
      origin.current=row?.querySelector<HTMLElement>(".pc-more button,.price-card-target")??null;
      setOpen(true);
      let checking=false;
      function check() {
        if (checking || controller.signal.aborted) return;
        checking=true;
        show(prompt);
        prepare(input,expectedIds,controller.signal).then(plan=>{
          if (controller.signal.aborted) return;
          const expected=new Map(members.map(item=>[item.id,item.managementVersion??0]));
          if (plan.changes.some(c=>expected.get(c.id)!==c.before.version))
            throw new PriceRequestError("物料关联已更新，请按最新范围重新选择。",409);
          // Some welded components are not separately selectable in the price
          // library. Only surface a follow-on effect for a live match in this scope.
          const follower=members.find(item=>{
            const record=directory?.adaptations?.[item.id];
            return record?.linked && record.managementVersion===(item.managementVersion??0) &&
              record.scopes.some(door=>key===door.split(":")[0]||info.cabinetIndex[door.split(":")[0]]?.parent===key);
          });
          if (follower && !plan.impact) plan.impact="「"+follower.name+"」随主件装配，移出将影响新选型。";
          show({...prompt,plan});
        }).catch(error=>{
          if (controller.signal.aborted) return;
          const retryable=interrupted(error);
          show({...prompt,error:retryable?"移出前核对未完成，请检查网络。":errorText(error),
            retry:retryable?check:undefined});
          if (error instanceof PriceRequestError && error.status===409) notifyMaterialsChanged();
        }).finally(()=>{checking=false;});
      }
      check();
    },
  }));

  async function commit(input:Request,ids:string[],prompt?:Prompt,notice?:Receipt) {
    if (writing.current || (prompt && (!reading.current || !prompt.plan || prompt.scope!==view.current))) return;
    writing.current=true;
    setSaving(true);
    close();
    if (notice) dismiss(notice);
    let applying=false;
    try {
      const plan=prompt?.plan??await prepare(input,ids);
      applying=true;
      const result=await materialRequest<{id:number;count:number}>("apply",{...input,check:plan.check},undefined,{assignment:true});
      if (result.count!==ids.length || !Number.isSafeInteger(result.id)) {
        throw new Error("柜型关联保存结果需要同步。");
      }
      applying=false;
      tell(prompt ? {message:"已将"+(prompt.multiple?prompt.label:"「"+prompt.label+"」")+"移出 "+prompt.target,
        batch:result.id,ids} : {message:"已恢复原柜型关联"});
      const affected=new Set(input.action==="scope"?[...ids,...input.ids]:ids);
      const key=view.current;
      // Never hold a committed write on a suspended tab or a cancelled animation.
      if (region.current && (!prompt || key===prompt.scope) && !document.hidden) {
        try {
          const before=positions(region.current);
          if (prompt && motion() && before) {
            fades.current=Array.from(before.rows).filter(([id])=>affected.has(id))
              .map(([,row])=>row.node.animate([{opacity:1},{opacity:0}],{duration:85,fill:"forwards"}));
            if (fades.current.length) {
              const batch=fades.current;
              await Promise.race([Promise.allSettled(batch.map(f=>f.finished)),new Promise(r=>setTimeout(r,110))]);
              setTimeout(()=>{if (fades.current===batch) releaseRows();},300);
            }
          }
          change.current={before,ids:affected,scope:key};
        } catch { releaseRows(); }
      }
      startTransition(()=>{
        if (!region.current || !region.current.isConnected) { notifyMaterialsChanged(); return; }
        notifyScopeChanged(plan.changes,!prompt || needsMatchSync(plan,items,directory),result.id);
        if (prompt && prompt.scope===view.current) onRemoved(affected);
      });
    } catch(error) {
      // A lost response can hide a successful write. Reconcile through the
      // authorized read path; never blindly send the same apply a second time.
      const uncertain=applying && interrupted(error);
      if (uncertain) invalidateMaterialScopes();
      if (uncertain || (error instanceof PriceRequestError && error.status===409)) notifyMaterialsChanged();
      const message=errorText(error).replace("预览后资料有更新，请重新预览再确认。","资料已更新，本次未修改，请重新选择。");
      if (notice && !applying && interrupted(error)) tell(notice);
      tell({message:uncertain?"未收到保存回执，正在核对列表，请勿重复提交。":message,error:true});
    } finally {
      writing.current=false;
      setSaving(false);
    }
  }

  return <>
    <Dialog open={open} onOpenChange={value=>{if (!value) close();}}>
      {dialog&&<DialogContent className="arc-workbench-theme mh-detach" title={"移出 "+dialog.target+"？"}
        description={dialog.label} closeLabel="取消移出"
        onOpenAutoFocus={e=>{e.preventDefault();cancel.current?.focus({preventScroll:true});}}
        onCloseAutoFocus={e=>{
          e.preventDefault();
          const next=region.current?.querySelector<HTMLElement>(".md-name,.price-card-target");
          (origin.current?.isConnected?origin.current:next)?.focus({preventScroll:true});
        }}>
        <p>整组移出，所有规格仍保留在总库中。</p>
        {dialog.scope==="AE-101"&&<p className="mh-detach-impact">同时影响左单门和右单门。</p>}
        {dialog.plan?.impact&&<p className="mh-detach-impact">{dialog.plan.impact}</p>}
        {dialog.error&&<p role="alert">{dialog.error}</p>}
        <footer>
          <Button ref={cancel} variant="secondary" size="sm" type="button" onClick={close}>取消</Button>
          {dialog.retry&&<Button type="button" size="sm" onClick={dialog.retry}>重新核对</Button>}
          {!dialog.error&&<Button size="sm" type="button" disabled={!dialog.plan||saving} loading={!dialog.plan}
            onClick={()=>{if(dialog.plan) void commit(dialog.input,dialog.plan.changes.map(c=>c.id),dialog);}}>确认移出</Button>}
        </footer>
      </DialogContent>}
    </Dialog>
    {(notices.length>0||saving)&&createPortal(<div className="arc-workbench-theme mh-detach-stack">
      {notices.map(n=><Feedback key={n.batch??n.message} value={n} busy={saving} close={()=>dismiss(n)}
        undo={()=>{if(n.batch&&n.ids)void commit({action:"restore",batch:n.batch},n.ids,undefined,n);}}/>)}
      {saving&&<span className="mh-detach-saving" role="status">正在保存…</span>}
    </div>,document.body)}
  </>;
});
