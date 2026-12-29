import { useLayoutEffect, useRef } from "react";
import type { CameraState } from "./ae-workflow";
import type { CabinetView } from "./engineering-cabinet-views";
import type { PickPage } from "./cabinet-selection";
import type { ModelKind } from "./price-library-api";

type Views = {
  cabinet: { id:string; version:number; mode:CabinetView; specTab:string; doorsOpen:boolean;
    showDraftModel:boolean; part:string; camera?:CameraState; editPanel?:"options"|"holes";
    selectedRevision?:number|null; originalOpen?:boolean };
  picker: { id:string; kind:ModelKind; page:PickPage; group:string; query:string; replace?:string };
};
export type PickerResume = Views["picker"];
type Gate = { hold?:string; error?:string; view?:Views[keyof Views];
  verify?:(signal:AbortSignal)=>Promise<string | void> };
declare global {
  interface Window {
    nodoUpdate?: {
      take<K extends keyof Views>(name:K):Views[K] | undefined;
      register(name:string, read:()=>Gate):()=>void;
    };
  }
}

// Keep a single registration while the component rerenders and use only its
// latest committed state when the release coordinator rechecks after I/O.
export function useUpdateGuard(name:keyof Views, read:()=>Gate) {
  const current=useRef(read);
  useLayoutEffect(()=>{current.current=read;});
  useLayoutEffect(()=>window.nodoUpdate?.register(name,()=>current.current()),[name]);
}

export function restoreCabinet(id:string) {
  const state=window.nodoUpdate?.take("cabinet");
  if (state?.id!==id || !["cabinet","drawings","audit","holes"].includes(state.mode)) return;
  if (state.selectedRevision!=null && (!Number.isSafeInteger(state.selectedRevision)||state.selectedRevision<1)) delete state.selectedRevision;
  if (state.editPanel!=="options" && state.editPanel!=="holes") delete state.editPanel;
  if (state.camera) {
    const {az,pitch,zoom,x,y,z}=state.camera;
    if (![az,pitch,zoom,x,y,z].every(Number.isFinite)||zoom<=0) delete state.camera;
  }
  return state;
}
