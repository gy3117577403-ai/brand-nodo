import { useCallback, useEffect, useRef, useState, type SetStateAction } from "react";
import { saveModelDraft, type CabinetDraft, type CabinetDraftBase, type SavedCabinetDraft } from "./engineering-api";
import { explain } from "./selection-api";
import { registerAccountSwitchDraft } from "./preview-account-drafts";
import { DraftFailure, recoverable } from "./draft-journal";
import { useDraftRecovery } from "./draft-recovery";

type Backup = Pick<SavedCabinetDraft, "value"|"base"|"version">;

type SaveStatus = "idle" | "dirty" | "saving" | "saved" | "failed";

export function useCabinetDraft(id: string, incoming?: SavedCabinetDraft) {
  const [value, setValue] = useState<CabinetDraft | null>(null);
  const [base, setBase] = useState<CabinetDraftBase>();
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [error, setError] = useState("");
  const [editCount, recordEdit] = useState(0);
  const edit = useRef({ value: null as CabinetDraft | null, base: undefined as CabinetDraftBase | undefined, count: 0 });
  const retryable=useRef(false);
  const saved = useRef<{version:number; count:number; requiresChange?:boolean; changeSummary?:string}>({ version: -1, count: 0 });
  const writes = useRef<Promise<number | null>>(Promise.resolve(null));
  const emptyHistory=()=>({past:[] as CabinetDraft[],future:[] as CabinetDraft[],field:"",time:0});
  const history=useRef(emptyHistory());
  const [failures, retry]=useState(0);
  const recovery=useDraftRecovery<Backup>("cabinet",id,!!incoming,backup=>{
    if(!incoming||incoming.stale||edit.current.count!==saved.current.count)return false;
    if(backup.version!==incoming.version && JSON.stringify(backup.value)!==JSON.stringify(incoming.value))return false;
    if(backup.base.taskVersion!==incoming.base.taskVersion||backup.base.revision!==incoming.base.revision)return false;
    const count=edit.current.count+1;
    saved.current.version=incoming.version;
    edit.current={value:backup.value,base:backup.base,count};
    setValue(backup.value);setBase(backup.base);
    recordEdit(count);setStatus("dirty");
    return true;
  });
  const {ref:journal,report}=recovery;

  useEffect(() => {
    if (!incoming || incoming.version <= saved.current.version || edit.current.count !== saved.current.count) return;
    saved.current.version = incoming.version;
    saved.current.requiresChange = incoming.requiresChange;
    saved.current.changeSummary = incoming.changeSummary;
    history.current=emptyHistory();
    edit.current = { ...edit.current, value: incoming.value, base: incoming.base };
    setValue(incoming.value);
    setBase(incoming.base);
    setStatus(incoming.value ? "saved" : "idle");
    setError("");
  }, [incoming]);

  const setDraft = useCallback((update: SetStateAction<CabinetDraft | null>, nextBase?: CabinetDraftBase, replay=false) => {
    const previous = edit.current;
    const next = typeof update === "function" ? update(previous.value) : update;
    if (previous.value === next) return;
    const h=history.current, before=previous.value;
    if(!before||!next||nextBase)history.current=emptyHistory();
    else if(!replay){
      const keys=(Object.keys(next) as (keyof CabinetDraft)[]).filter(k=>before[k]!==next[k]);
      // A filter swap, committed offset or removal is already one complete
      // action. Never merge it with the next click as if it were typing.
      const oldVents=before.fixingSettings?.structure?.panels?.vents;
      const vents=next.fixingSettings?.structure?.panels?.vents;
      const filterEdit=oldVents!==vents&&(oldVents?.some((v,i)=>v.filterRow&&vents?.[i]!==v)||
        vents?.some((v,i)=>v.filterRow&&oldVents?.[i]!==v));
      const field=!filterEdit&&keys.length===1&&["dimensions","lockRules","hingeSettings","reason","fixingSettings"].includes(keys[0])
        ?keys[0]+(keys[0]==="dimensions"?Object.keys(next.dimensions).filter(k=>before.dimensions[k as keyof CabinetDraft["dimensions"]]!==next.dimensions[k as keyof CabinetDraft["dimensions"]]).join():""):"";
      const now=performance.now();
      if(!field||field!==h.field||now-h.time>460){
        h.past.push(before);
        if(h.past.length>40)h.past.shift();
      }
      h.future=[];h.field=field;h.time=now;
    }
    const count = previous.count + 1;
    edit.current = { value: next, base: nextBase ?? previous.base, count };
    if(edit.current.base)journal.current?.put({value:next,base:edit.current.base,version:saved.current.version});
    setValue(next);
    setBase(edit.current.base);
    setStatus("dirty");
    setError("");
    recordEdit(count);
  }, []);

  const flush = useCallback(() => {
    const pending = writes.current.then(async () => {
      const target = edit.current;
      if (target.count === saved.current.count) return saved.current.version;
      if (!target.base) return null;
      setStatus("saving");
      try {
        const result = await saveModelDraft(id, saved.current.version, target.base, target.value);
        saved.current = { version: result.version, count: target.count, requiresChange: result.requiresChange, changeSummary: result.changeSummary };
        retryable.current=false;
        retry(0);
        if (target.count === edit.current.count) {
          journal.current?.put(target.value?{value:target.value,base:target.base,version:result.version}:null,true);
          setStatus(target.value ? "saved" : "idle");
          setError("");
        } else if(edit.current.base){
          journal.current?.put({value:edit.current.value,base:edit.current.base,version:result.version});
        }
        return result.version;
      } catch (cause) {
        retryable.current=recoverable(cause);
        setStatus("failed");
        if(journal.current&&retryable.current){
          report("offline");retry(n=>n+1);setError("");
        }else{
          if(journal.current&&cause instanceof DraftFailure)report(cause.status===409?"conflict":"blocked");
          setError(explain(cause));
        }
        return null;
      }
    });
    writes.current = pending;
    return pending;
  }, [id]);

  useEffect(() => {
    if (editCount === saved.current.count) return;
    const timer = window.setTimeout(() => { void flush(); }, 450);
    return () => window.clearTimeout(timer);
  }, [editCount, flush]);

  useEffect(()=>{
    if(!journal.current||!failures||status!=="failed"||!retryable.current)return;
    const resume=()=>{clearTimeout(timer);void flush();};
    const timer=window.setTimeout(resume,Math.min(10000,1500*2**Math.min(3,failures-1)));
    window.addEventListener("online",resume,{once:true});
    return ()=>{clearTimeout(timer);window.removeEventListener("online",resume);};
  },[status,failures,flush,journal]);

  useEffect(() => () => {
    if (edit.current.count !== saved.current.count) void flush();
  }, [flush]);

  useEffect(() => registerAccountSwitchDraft({
    pending: () => edit.current.count !== saved.current.count,
    save: async () => await flush() !== null,
  }), [flush]);

  useEffect(() => {
    const leave = (event: BeforeUnloadEvent) => {
      if (edit.current.count === saved.current.count) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, []);

  function clearAfterSubmit() {
    journal.current?.put(null);
    retryable.current=false;retry(0);
    history.current=emptyHistory();
    edit.current.value = null;
    saved.current.count = edit.current.count;
    setValue(null);
    setStatus("idle");
    setError("");
  }

  const replay=useCallback((redo:boolean)=>{
    const h=history.current,current=edit.current.value;
    if(!current)return;
    const next=(redo?h.future:h.past).pop();
    if(!next)return;
    (redo?h.past:h.future).push(current);
    h.field="";
    setDraft(next,undefined,true);
  },[setDraft]);
  return { pending:()=>edit.current.count!==saved.current.count, retryable:retryable.current,
    requiresChange:()=>saved.current.requiresChange,
    changeSummary:()=>saved.current.changeSummary,
    recovery:recovery.notice,connection:recovery.state,
    draft: value, base, version: saved.current.version, status, error, setDraft, flush, clearAfterSubmit,
    replay,canUndo:!!history.current.past.length,canRedo:!!history.current.future.length };
}
